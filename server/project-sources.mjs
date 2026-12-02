import fs from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readRuntime} from './runtime-paths.mjs';
import {workEnvironment} from './work-native.mjs';
import {projectChat,projectHash,projectRecord} from './project-state.mjs';

const worker=fileURLToPath(new URL('../tools/project_source.py',import.meta.url));
export const LARGE_SOURCE_BYTES=512*1024*1024;
const sha=()=>crypto.createHash('sha256');
export const contentHash=async file=>{const hash=sha();for await(const c of createReadStream(file))hash.update(c);return hash.digest('hex');};
export function safeSourceName(s){if(typeof s!=='string'||s.length>170||!s.trim()||s==='.'||s==='..'||/[\\/:<>"|?*\x00-\x1f]/u.test(s))throw new Error('Choose an ordinary source filename.');return s;}
export async function writeProjectExport(root,files,write) {
  for(const [index,name] of files.entries()){
    const file=path.join(root,name),st=await fs.lstat(file);
    if(!st.isFile()||st.isSymbolicLink())throw new Error('Project export source is unavailable.');
    const hash=sha();let tail=Buffer.alloc(0);
    await write((index?',':'')+'{"path":'+JSON.stringify(name)+',"base64":"');
    for await(const chunk of createReadStream(file)){
      hash.update(chunk);const bytes=tail.length?Buffer.concat([tail,chunk]):chunk,end=bytes.length-bytes.length%3;
      if(end)await write(bytes.subarray(0,end).toString('base64'));tail=bytes.subarray(end);
    }
    if(tail.length)await write(tail.toString('base64'));
    const sum=hash.digest('hex');if(name.startsWith('project-objects/')&&sum!==path.basename(file))throw new Error('Project object changed.');
    await write('","sha256":"'+sum+'"}');
  }
}
export class ProjectSources {
  constructor(store,{python=null}={}){this.store=store;this.root=path.join(store.dataDir,'project-objects');this.python=python;this.verified=new Map();}
  async directory(){
    await fs.mkdir(this.root,{recursive:true});
    const st=await fs.lstat(this.root);if(!st.isDirectory()||st.isSymbolicLink())throw new Error('Project object storage changed.');
    return this.root;
  }
  async object(hash){
    if(!projectHash(hash))throw new Error('Invalid source handle.');
    await this.directory();const file=path.join(this.root,hash),stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>LARGE_SOURCE_BYTES*2)throw new Error('Saved source unavailable.');
    const version=[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
    if(this.verified.get(hash)!==version){
      if(await contentHash(file)!==hash)throw new Error('Stored project source failed its integrity check.');
      this.verified.set(hash,version);
    }
    return file;
  }
  async keep(temp,expected=null){
    const hash=await contentHash(temp);if(expected&&hash!==expected)throw new Error('Source changed before storage.');
    const file=path.join(await this.directory(),hash);
    try{await fs.link(temp,file);}catch(e){if(e.code!=='EEXIST')throw e;if(await contentHash(await this.object(hash))!==hash)throw new Error('Stored source failed verification.');}
    return hash;
  }
  async pythonCall(request){
    let python=this.python;
    if(!python){const cfg=await readRuntime('home-runtime.json');if(await contentHash(cfg.python)!==cfg.pythonSha256)throw new Error('The packaged document reader changed.');python=cfg.python;}
    return new Promise((resolve,reject)=>{
      const p=spawn(python,['-I',worker],{windowsHide:true,shell:false,env:workEnvironment(),stdio:['pipe','pipe','pipe']});
      const chunks=[];let count=0;p.stdout.on('data',c=>{count+=c.length;if(count>2*1024*1024)p.kill();else chunks.push(c);});
      p.stderr.resume();p.once('error',reject);p.stdin.on('error',()=>{});
      p.once('close',code=>{try{const result=JSON.parse(Buffer.concat(chunks));if(code!==0||result.error)throw new Error(result.error||'Source reading stopped.');resolve(result);}catch(e){reject(e);}});
      p.stdin.end(JSON.stringify(request));
    });
  }
  async prepare(chatId,name,original,origin,member=null){
    projectChat(this.store.state,chatId);const input=await this.object(original), bytes=(await fs.stat(input)).size;
    const archive=!member && name.toLowerCase().endsWith('.zip');
    let material=null,info={format:'zip'};
    if(!archive){
      const actual=member||name, plain=!/\.(pdf|docx)$/i.test(actual);
      if(plain&&!member){material=original;info={format:'text'};await this.pageHash(material,0);}
      else {
        const out=path.join(this.root,'read-'+crypto.randomUUID()+'.tmp');
        try{info=await this.pythonCall({input,output:out,action:'extract',name,member});material=await this.keep(out);}finally{await fs.unlink(out).catch(()=>{});}
      }
    } else await this.pythonCall({input,action:'list',offset:0});
    let record;await this.store.transact(s=>{
      record=s.projectWork?.records.find(r=>r.kind==='source'&&r.chatId===chatId&&r.original===original&&r.name===name&&r.member===member&&JSON.stringify(r.origin)===JSON.stringify(origin))
        ??projectRecord(s,chatId,'source',{name,original,material,bytes,member,origin,info});
      return s;
    });
    return record;
  }
  async upload(chatId,name,stream){
    projectChat(this.store.state,chatId);safeSourceName(name);
    const temp=path.join(await this.directory(),'upload-'+crypto.randomUUID()+'.tmp');let bytes=0;
    try{
      const limit=new Transform({transform(chunk,_encoding,cb){bytes+=chunk.length;cb(bytes>LARGE_SOURCE_BYTES?new Error('Choose a source up to 512 MiB.'):null,chunk);}});
      await pipeline(stream,limit,createWriteStream(temp,{flags:'wx'}));
      if(!bytes)throw new Error('Choose a nonempty source.');
      return await this.prepare(chatId,name,await this.keep(temp),{kind:'selected_upload'});
    }finally{await fs.unlink(temp).catch(()=>{});}
  }
  get(chatId,id){
    const source=this.store.state.projectWork?.records.find(r=>r.kind==='source'&&r.id===id&&r.chatId===chatId);
    if(!source)throw new Error('Choose a saved source in this conversation.');return source;
  }
  async members(chatId,id,offset=0,query=''){
    const src=this.get(chatId,id);
    if(src.info.format!=='zip'||!Number.isSafeInteger(offset)||offset<0||typeof query!=='string'||query.length>200)throw new Error('Choose a valid archive page.');
    return this.pythonCall({action:'list',input:await this.object(src.original),offset,query});
  }
  async member(chatId,id,member){
    const src=this.get(chatId,id);
    if(src.info.format!=='zip'||typeof member!=='string'||!member||member.length>2048)throw new Error('Choose a named archive member.');
    return this.prepare(chatId,src.name,src.original,src.origin,member);
  }
  async pageHash(hash,offset){
    if(!Number.isSafeInteger(offset)||offset<0)throw new Error('Invalid source byte offset.');
    const file=await this.object(hash),h=await fs.open(file,'r');
    try{
      const size=(await h.stat()).size;if(offset>size)throw new Error('Offset exceeds this source.');
      const b=Buffer.alloc(Math.min(size-offset,4000));const {bytesRead}=await h.read(b,0,b.length,offset);
      let end=bytesRead;
      if(offset+end<size && end){let i=end-1;while(i>0&&(b[i]&192)===128)i--;const lead=b[i],need=lead<128?1:lead<224?2:lead<240?3:4;if(i+need>end)end=i;}
      const text=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,end));
      if(text.includes('\0'))throw new Error('This source is not readable UTF-8 text.');
      return {text,offset,nextOffset:offset+end<size?offset+end:null,totalBytes:size};
    }finally{await h.close();}
  }
  async line(chatId,id,number){
    const source=this.get(chatId,id);
    if(!source.material||!Number.isSafeInteger(number)||number<1)throw new Error('Choose a source line.');
    let offset=0,line=1;
    if(number===1)return {offset:0};
    for await(const chunk of createReadStream(await this.object(source.material))){
      for(let i=0;i<chunk.length;i++)if(chunk[i]===10&&++line===number)return {offset:offset+i+1};
      offset+=chunk.length;
    }
    return {offset:0,missing:true};
  }
  async page(chatId,id,offset=0){
    const r=this.get(chatId,id);
    if(!r.material) return {id:r.id,revision:r.original,archive:true,...await this.members(chatId,id,offset)};
    return {id:r.id,revision:r.material,original:r.original,name:r.name,member:r.member,source:r.info,...await this.pageHash(r.material,offset)};
  }
}
