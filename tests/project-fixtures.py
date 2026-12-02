"""Create sample originals for the project-workflow desktop qualification."""
from pathlib import Path
import io, sys, zipfile

root=Path(sys.argv[1])
root.mkdir(parents=True,exist_ok=False)
project=root/"project"
(project/"one").mkdir(parents=True)
(project/"two").mkdir()
(project/"one"/"game.js").write_text("first copy\n",encoding="utf8",newline="\n")
(project/"two"/"game.js").write_text("second copy\nline two\n",encoding="utf8",newline="\n")
(project/"index.html").write_text('<!doctype html><title>Fixture game</title><button onclick="this.textContent=\'Played\'">Play</button>',encoding="utf8",newline="\n")
(project/"check.cjs").write_text("const fs=require('node:fs');if(!fs.readFileSync('two/game.js','utf8').includes('fixed')){console.error('two/game.js:2:1: expected fixed');process.exit(1)}console.log('passed')",encoding="utf8",newline="\n")
parts=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
stream=b'BT /F1 12 Tf 30 200 Td (Orrery PDF fixture) Tj ET'
parts.append(b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream')
pdf=bytearray(b'%PDF-1.4\n');offsets=[]
for i,obj in enumerate(parts,1):
    offsets.append(len(pdf));pdf.extend(f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n')
xref=len(pdf);pdf.extend(f'xref\n0 {len(parts)+1}\n0000000000 65535 f \n'.encode())
for pos in offsets:pdf.extend(f'{pos:010d} 00000 n \n'.encode())
pdf.extend(f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode())
(project/'paper.pdf').write_bytes(pdf)
doc=io.BytesIO()
with zipfile.ZipFile(doc,'w') as z:z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Orrery DOCX fixture</w:t></w:r></w:p></w:body></w:document>')
(project/'paper.docx').write_bytes(doc.getvalue())
with zipfile.ZipFile(root/'corpus.zip','w') as z:
    z.writestr('one/paper.docx',doc.getvalue());z.writestr('two/paper.pdf',pdf)
    with z.open('large.txt','w') as out:
        for _ in range(91):out.write(b'x'*(1024*1024))
with open(root/'large-source.txt','wb') as out:
    for _ in range(256):out.write(b'x'*(1024*1024))
    out.write(b'\nENDING FIXTURE')
