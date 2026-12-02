"""Read a locally selected, immutable original. Archive names never become disk paths."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET

WHEEL_HASH = "553e2d42f5bb3bb2a785a7d3de8ef90bb7df74b5413eff5a7b4388007ea9254b"
MAX_MEMBER = 512 * 1024 * 1024

def pdf_reader():
    wheel = Path(__file__).with_name("pypdf-6.21.1-py3-none-any.whl")
    if hashlib.sha256(wheel.read_bytes()).hexdigest() != WHEEL_HASH:
        raise ValueError("The packaged PDF reader changed.")
    sys.path.insert(0, str(wheel))
    from pypdf import PdfReader
    return PdfReader

def members(archive):
    rows = archive.infolist()
    if len(rows) > 100000:
        raise ValueError("Archive directory exceeds 100,000 entries.")
    result = {}
    for row in rows:
        if row.is_dir():
            continue
        name = row.filename
        parts = name.split("/")
        if (not name or "\\" in name or ":" in name or any(p in ("", ".", "..") for p in parts)
                or any(ord(c) < 32 for c in name) or name in result):
            raise ValueError("Archive contains an ambiguous member name.")
        if (row.external_attr >> 16) & 0o170000 == 0o120000:
            continue
        result[name] = row
    return result

def project_text(src, name, dst):
    suffix = PurePosixPath(name).suffix.lower()
    if suffix == ".pdf":
        doc = pdf_reader()(src, strict=False)
        if doc.is_encrypted:
            raise ValueError("Select an unencrypted PDF.")
        for number, page in enumerate(doc.pages, 1):
            dst.write(("\n[Page %d]\n%s\n" % (number, page.extract_text() or "[No extractable page text]")).encode())
            if dst.tell() > MAX_MEMBER:
                raise ValueError("Extracted text exceeds 512 MiB.")
        return {"format":"pdf","pages":len(doc.pages)}
    if suffix == ".docx":
        with zipfile.ZipFile(src) as office:
            row = members(office).get("word/document.xml")
            if not row or row.file_size > MAX_MEMBER:
                raise ValueError("Missing or oversized main document.")
            # Reject entity declarations even when split across read boundaries.
            with office.open(row) as xml:
                tail = b""
                while chunk := xml.read(65536):
                    sample = tail + chunk
                    if b"<!DOCTYPE" in sample.upper() or b"<!ENTITY" in sample.upper() or b"\x00" in sample:
                        raise ValueError("Unsupported document XML.")
                    tail = sample[-10:]
            ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
            count = 0
            with office.open(row) as xml:
                for _, node in ET.iterparse(xml, events=("end",)):
                    if node.tag == ns+"p":
                        count += 1
                        text = "".join((elem.text or "") if elem.tag == ns+"t" else "\t" if elem.tag == ns+"tab" else "\n" for elem in node.iter() if elem.tag in (ns+"t", ns+"tab", ns+"br"))
                        dst.write(("[Paragraph %d] %s\n" % (count, text)).encode())
                        node.clear()
                        if dst.tell() > MAX_MEMBER:
                            raise ValueError("Extracted text exceeds 512 MiB.")
            return {"format":"docx","paragraphs":count}
    import codecs
    decoder=codecs.getincrementaldecoder("utf-8")("strict")
    while chunk := src.read(256*1024):
        if b"\x00" in chunk:
            raise ValueError("Choose a UTF-8 text member, PDF or DOCX.")
        decoder.decode(chunk, final=False)
        dst.write(chunk)
    decoder.decode(b"", final=True)
    return {"format":"text"}

def main():
    request = json.load(sys.stdin)
    with open(request["input"], "rb") as original:
        if request["action"] == "list":
            with zipfile.ZipFile(original) as archive:
                entries = members(archive)
                query = request.get("query","").casefold()
                names = sorted(n for n in entries if query in n.casefold())
                start = request.get("offset",0)
                return {"items":[{"name":n,"bytes":entries[n].file_size} for n in names[start:start+100]],"total":len(names),"nextOffset":start+100 if start+100<len(names) else None}
        with open(request["output"], "xb") as out:
            member = request.get("member")
            if member:
                with zipfile.ZipFile(original) as archive:
                    row = members(archive).get(member)
                    if row is None or row.flag_bits & 1 or row.file_size > MAX_MEMBER:
                        raise ValueError("Unavailable, encrypted or oversized member.")
                    with archive.open(row) as source, tempfile.SpooledTemporaryFile(max_size=8*1024*1024) as tmp:
                        shutil.copyfileobj(source,tmp,256*1024)
                        if tmp.tell()!=row.file_size:
                            raise ValueError("Incomplete member.")
                        tmp.seek(0)
                        return project_text(tmp, member, out)
            return project_text(original,request["name"],out)

if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=True))
    except Exception as error:
        print(json.dumps({"error":str(error)[:400]}, ensure_ascii=True))
        sys.exit(1)
