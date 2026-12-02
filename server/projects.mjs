import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import {pcSettings,pcDestination,pcUnder,pcSnapshot,recordPcExposure,assertPcDisclosure} from './pc-permissions.mjs';
import {workSettings} from './work-access.mjs';
import {projectChat,projectRows,projectRecord} from './project-state.mjs';
import {ProjectSources} from './project-sources.mjs';
import {digest} from './integrity.mjs';
import {chairRoster,chairView} from '../public/chair-roster.js';
import {harnessSnapshot} from './harnesses.mjs';
import {fetchPublicPage} from './public-page.mjs';

const need=(ok,why)=>{if(!ok)throw new Error(why);};
const norm=s=>path.win32.normalize(s).toLowerCase().replace(/\\$/,'');
const same=(a,b)=>digest(a)===digest(b);
const stamp=()=>crypto.randomUUID().replaceAll('-','');
export function relativeFile(value,allowRoot=false){
  need(typeof value==='string'&&value.length<=180,'Choose a project-relative file.');
  if(!value&&allowRoot)return '';
  const parts=value.replaceAll('/','\\').split('\\');
  need(parts.every(x=>x&&x!=='.'&&x!=='..'&&!/[<>:"|?*\x00-\x1f]/u.test(x)&&!/[. ]$/.test(x)),'Choose a file inside the selected project.');
  return parts.join('\\');
}
function rosterFor(state,chatId){
  const roster=chairRoster(state,projectChat(state,chatId));
  return roster?[roster.desk,...roster.visitors].filter(c=>c.modelId):[];
}
export function projectDiagnostics(output,files,cwd){
  const byName=new Map(files.map(f=>[norm(f.path),f]));
  const results=[];
  for(const line of String(output).split(/\r?\n/)){
    const found=line.match(/(?:^|\s|\()((?:[A-Za-z]:[\\/])?[^():\r\n]+?\.[\w-]+)(?:\((\d+)(?:,(\d+))?\)|:(\d+)(?::(\d+))?)/);
    if(!found)continue;
    let name=found[1].trim().replace(/^file:\/\/\//,'');
    if(path.win32.isAbsolute(name))name=path.win32.relative(cwd,name);
    let file=byName.get(norm(name));
    if(!file){const tail=[...byName].filter(([k])=>norm(name).endsWith('\\'+k)||norm(name).endsWith(' '+k));if(tail.length===1)file=tail[0][1];}
    if(file)results.push({path:file.path,line:Number(found[2]??found[4]),column:Number(found[3]??found[5]??1),sha256:file.sha256});
    if(results.length===100)break;
  }
  return results;
}
export function diffLines(before,after){
  const a=before.split('\n'),b=after.split('\n');let start=0,tail=0;
  while(start<a.length&&start<b.length&&a[start]===b[start])start++;
  while(tail<a.length-start&&tail<b.length-start&&a[a.length-1-tail]===b[b.length-1-tail])tail++;
  return {line:start+1,removed:a.slice(start,a.length-tail).join('\n'),added:b.slice(start,b.length-tail).join('\n')};
}
export class Projects {
  constructor(store,{pcFiles,workTools,python=null,pageReader=fetchPublicPage,gitTransport=null}){
    this.store=store;this.pc=pcFiles;this.work=workTools;this.sources=new ProjectSources(store,{python});this.pageReader=pageReader;
    this.gitTransport=gitTransport;
    this.runs=new Map();this.undoing=new Set();
  }
  folder(chatId){
    const s=this.store.state,choice=projectRows(s,chatId,'binding').at(-1),settings=pcSettings(s);
    const root=settings?.roots.find(r=>r.id===choice?.folderId&&r.identity===choice?.identity&&!r.frontDoor);
    if(!root||!settings?.read||settings.workspaceId!==this.store.workspaceId||settings.workspacePath!==this.store.dataDir)return null;
    return {root,settings};
  }
  request(chatId,mode,relative='',extra={}){
    const selected=this.folder(chatId);need(selected,'Open a permitted project folder first.');
    return {mode,root:selected.root.path,rootIdentity:selected.root.identity,path:relativeFile(relative,true),
      denied:[...selected.settings.denied,...this.pc.protectedPaths.map(path=>({path}))],...extra};
  }
  async bind(input){
    const {chatId,modelIds,modelSnapshots,writers,baseRevision}=input,s=this.store.state;
    const raw=input.folder;
    need(typeof raw==='string'&&/^[A-Za-z]:[\\/]/.test(raw.trim())&&!raw.trim().split(/[\\/]/).some(p=>p==='..'||p==='.'),'Choose an absolute local project folder.');
    const folder=path.win32.normalize(raw.trim());
    projectChat(s,chatId);
    need(typeof folder==='string'&&path.win32.isAbsolute(folder)&&Array.isArray(modelIds)&&Array.isArray(writers)&&writers.every(x=>modelIds.includes(x)),'Choose a folder, its readers and writers.');
    const destinations=modelIds.map(id=>{const m=s.models.find(m=>m.id===id);need(m,'The model connection changed.');return pcDestination(m);});
    need(same(destinations,modelSnapshots),'Review the current model connections.');
    let prev=pcSettings(s);need((prev?.id??null)===baseRevision,'Folder access changed. Reopen the project.');
    let root=prev?.roots.find(r=>norm(r.path)===norm(folder)&&!r.frontDoor);
    need(!prev?.denied.some(d=>pcUnder(folder,d.path)),'This folder is excluded in Agents settings.');
    if(!root||!prev.read||!same(root.destinations,destinations)||!same((root.writeDestinations??(root.write?root.destinations:[])).map(d=>d.id),writers)){
      const roots=(prev?.roots??[]).filter(r=>r!==root).map(r=>({id:r.id,path:r.path,label:r.label,write:r.write,modelIds:r.destinations.map(d=>d.id),modelSnapshots:r.destinations,...(r.frontDoor?{frontDoor:true}:{}),...(r.writeDestinations?{writeModelIds:r.writeDestinations.map(d=>d.id)}:{})}));
      roots.push({id:root?.id??null,path:folder,label:path.win32.basename(folder)||folder,write:writers.length>0,modelIds,modelSnapshots,writeModelIds:writers});
      const result=await this.pc.configure({baseRevision,read:true,write:!!prev?.write||writers.length>0,roots,denied:(prev?.denied??[]).map(({id,path,directory})=>({id,path,directory})),removeDenied:[],...(prev?.nav?{nav:prev.nav}:{})});
      prev=result.settings;root=prev.roots.find(r=>norm(r.path)===norm(folder)&&!r.frontDoor);
    }
    await this.store.transact(state=>{need(pcSettings(state)?.id===prev.id,'Project permissions changed.');projectRecord(state,chatId,'binding',{folderId:root.id,identity:root.identity,name:root.label});return state;});
    return this.status(chatId);
  }
  status(chatId){
    const state=this.store.state,selected=this.folder(chatId),root=selected?.root,settings=pcSettings(state),work=workSettings(state);
    const records=projectRows(state,chatId);
    return {includedNode:process.execPath,root:root??null,baseRevision:settings?.id??null,available:this.pc.available(),
      folders:(settings?.roots??[]).filter(r=>!r.frontDoor).map(r=>({id:r.id,path:r.path,label:r.label,readers:r.destinations.map(d=>d.id),writers:(r.writeDestinations??(r.write?r.destinations:[])).map(d=>d.id)})),
      chairs:rosterFor(state,chatId).map(c=>{const model=state.models.find(m=>m.id===c.modelId),access=model&&pcSnapshot(state,model,this.store.workspaceId,true,this.store.dataDir)?.roots.find(r=>r.id===root?.id);const which=c.id===state.chats.find(x=>x.id===chatId)?.seating?.desk.id?'personal':'visiting';const pockets=harnessSnapshot(chairView(state,chatId,c.id),chatId,which).preset.pockets?.selected;
        const has=key=>!pockets||pockets.some(p=>p.tool===key);
        return {id:c.id,name:c.name,modelId:c.modelId,read:!!access&&has('read_pc_text'),write:!!access?.write&&(has('edit_pc_text')||has('create_pc_text')),folderRead:!!access,folderWrite:!!access?.write};}),
      workRecipients:work?.destinations?.map(d=>({id:d.id,name:state.models.find(m=>m.id===d.id)?.name??d.model}))??null,
      commands:(work?.commands??[]).filter(c=>root&&c.approved&&norm(c.cwd)===norm(root.path)&&c.cwdIdentity===root.identity).map(({id,name,args,executable})=>({id,name,args,executable})),
      checks:records.filter(r=>r.kind==='check'&&r.folderId===root?.id).slice(-50).reverse().map(({inputs,...r})=>({...r,inputCount:r.inputCount??inputs?.length??0})),
      edits:records.filter(r=>r.kind==='edit'&&r.folderId===root?.id).slice(-100).reverse().map(r=>({...r,undone:records.some(u=>u.kind==='undo'&&u.editId===r.id&&u.status==='restored')})),
      sources:records.filter(r=>r.kind==='source'&&r.chatId===chatId).slice(-60).reverse(),web:this.webReads(chatId),git:records.filter(r=>r.kind==='git').slice(-12).reverse()};
  }
  async list({chatId,relative='',offset=0}){need(Number.isSafeInteger(offset)&&offset>=0,'Choose a folder page.');return this.pc.native(this.request(chatId,'list',relative,{offset}));}
  async capture({chatId,relative}){
    const req=this.request(chatId,'snapshot',relative),{root}=this.folder(chatId),op=stamp();
    const dir=await this.sources.directory(),temp=path.join(dir,op+'.source');
    try{
      const held=await this.pc.native({...req,recovery:await fs.realpath(dir),operationId:op});
      const hash=await this.sources.keep(temp,held.sha256);
      return await this.sources.prepare(chatId,path.win32.basename(req.path),hash,{kind:'project_file',folderId:root.id,folderIdentity:root.identity,fileIdentity:held.identity,path:req.path});
    }finally{await fs.unlink(temp).catch(()=>{});}
  }
  async expose(chatId,id,{model=null,taskId=null}={}){
    const row=this.sources.get(chatId,id),origin=row.origin;
    if(origin.kind!=='project_file')return;
    await this.store.transact(s=>{
      const settings=pcSettings(s),root=settings?.roots.find(r=>r.id===origin.folderId&&r.identity===origin.folderIdentity);
      const absolute=root&&path.win32.join(root.path,origin.path);
      need(settings?.workspacePath===this.store.dataDir&&settings.workspaceId===this.store.workspaceId&&settings.read&&root&&!root.frontDoor&&!settings.denied.some(d=>pcUnder(absolute,d.path)),'Review the original project folder access.');
      if(model)need(root.destinations.some(d=>same(d,pcDestination(model))),'This chair does not have access to the original file.');
      const carried=(s.pcAccess?.artifacts??[]).filter(a=>a.identity===origin.fileIdentity&&a.sha256===row.original).flatMap(a=>a.sources);
      recordPcExposure(s,{chatId,taskId:taskId??row.id,root,path:absolute,sources:carried});
      if(model)assertPcDisclosure(s,chatId,model,this.store.workspaceId,this.store.dataDir);
      return s;
    });
  }
  async readForChair(task,args){
    let source=this.sources.get(task.chatId,args.id);
    need(args.revision===''||args.revision===(source.material??source.original),'The source revision differs.');
    await this.expose(task.chatId,source.id,{model:task.model,taskId:task.id});
    if(args.member)source=await this.sources.member(task.chatId,source.id,args.member);
    const result=await this.sources.page(task.chatId,source.id,args.offset??0);
    await this.expose(task.chatId,source.id,{model:task.model,taskId:task.id});
    return result;
  }
  matches(chatId,command){const scope=this.folder(chatId);return !!scope&&norm(scope.root.path)===norm(command.cwd)&&scope.root.identity===command.cwdIdentity;}
  async revision(chatId){return (await this.pc.native(this.request(chatId,'project-map'))).files;}
  async record(chatId,kind,data){let row;await this.store.transact(s=>{row=projectRecord(s,chatId,kind,data);return s;});return row;}
  async trackCheck(command,context,execute){
    const {chatId,taskId,requestId=crypto.randomUUID(),previous=null,guard=()=>{}}=context;
    if(!this.matches(chatId,command))return execute();
    const cached=projectRows(this.store.state,chatId,'check').findLast(r=>r.requestId===requestId);
    if(cached){need(cached.commandHash===digest(command)&&cached.previous===previous,'This request already names a different check.');return {...cached,checkId:cached.id};}
    const {root}=this.folder(chatId),inputs=await this.revision(chatId);guard();
    const actor=this.store.state.deskWork?.tasks.find(t=>t.exchangeId===taskId||t.id===taskId);
    const spec={author:actor?.selection.displayName??(context.operator?'You':'Chair'),commandId:command.id,commandHash:digest(command),name:command.name,executable:command.executable,args:command.args,cwd:command.cwd,folderId:root.id,requestId,previous,taskId};
    const start=await this.record(chatId,'check',{...spec,status:'running',inputs});
    let value,error;
    try{value=await execute();}catch(e){error=e;}
    let current=null;try{if(this.matches(chatId,command))current=await this.revision(chatId);}catch{}
    const artifactId=value?.artifactId??error?.partial?.artifactId;
    const artifact=artifactId&&this.store.state.workAccess?.artifacts.find(a=>a.id===artifactId);
    const exact=artifact?JSON.parse(artifact.text):value??error?.partial??{};
    const status=error?(context.signal?.aborted?'stopped':'failed'):exact.completed?(exact.exitCode===0?'passed':'failed'):'stopped';
    const end=await this.record(chatId,'check',{...spec,status,startId:start.id,inputCount:inputs.length,inputsChanged:current?same(inputs,current)===false:null,
      exitCode:exact.exitCode??null,artifactId:artifact?.id??null,problem:error?.message??exact.problem??null,
      diagnostics:projectDiagnostics((exact.stdout??'')+'\n'+(exact.stderr??''),inputs,command.cwd)});
    if(error)throw error;return {...value,checkId:end.id,status,inputsChanged:end.inputsChanged,diagnostics:end.diagnostics};
  }
  async runCheck({chatId,commandId,previous=null,requestId}){
    need(typeof requestId==='string'&&requestId.length<=120&&requestId,'A check request ID is required.');
    const key=chatId+':'+requestId;if(this.runs.has(key))return this.runs.get(key);
    const work=workSettings(this.store.state),cmd=work?.commands.find(c=>c.id===commandId&&c.approved);
    need(work?.workspaceId===this.store.workspaceId&&work.workspacePath===this.store.dataDir&&cmd&&this.matches(chatId,cmd),'Choose an approved command saved for this project.');
    if(previous){const r=projectRows(this.store.state,chatId,'check').find(r=>r.id===previous);need(r&&r.commandHash===digest(cmd),'The saved check changed. Choose it as a new check.');}
    const controller=new AbortController(),guard=()=>{controller.signal.throwIfAborted();need(workSettings(this.store.state)?.id===work.id&&this.matches(chatId,cmd),'The saved project or command changed.');};
    const job=this.work.runSaved(cmd,{chatId,taskId:'user_'+requestId,settingsId:work.id,operator:true,signal:controller.signal,guard,prepared:async()=>{},requestId,previous}).finally(()=>this.runs.delete(key));
    job.controller=controller;this.runs.set(key,job);return job;
  }
  async savedEditText(edit,side){
    need(['before','after'].includes(side) && /^[a-f0-9]{32}$/.test(edit.operationId),'Choose a recorded edit revision.');
    if(side==='before' && !edit.before)return '';
    const file=path.join(this.pc.recovery,edit.operationId+(side==='before'?'.original':'.after'));
    const bytes=await fs.readFile(file);
    need(crypto.createHash('sha256').update(bytes).digest('hex')===edit[side],'Recovery revision changed.');
    return bytes.toString('utf8');
  }
  async editPassage(row,side,offset=0){
    need(row.kind==='project_edit' && ['before','after'].includes(side) && row.record[side],'This edit has no such saved revision.');
    need(Number.isSafeInteger(offset)&&offset>=0,'Choose a valid character offset.');
    const body=await this.savedEditText(row.record,side);
    return {source:row.source,title:row.title,revision:row.record[side],edition:side,offset,text:body.slice(offset,offset+6000),
      nextOffset:offset+6000<body.length?offset+6000:null,totalCharacters:body.length};
  }
  async editReview(chatId,id){
    const edit=projectRows(this.store.state,chatId,'edit').find(r=>r.id===id);
    need(edit&&edit.folderId===this.folder(chatId)?.root.id,'Select a change in the open project.');
    const before=await this.savedEditText(edit,'before'),after=await this.savedEditText(edit,'after');
    let current=null;try{current=await this.pc.native(this.request(chatId,'fingerprint',edit.path));}catch{}
    return {edit,diff:diffLines(before,after),current,canUndo:!!this.folder(chatId)?.root.write&&current?.sha256===edit.after&&current?.identity===edit.identity&&!projectRows(this.store.state,chatId,'undo').some(u=>u.editId===id&&u.status==='restored')};
  }
  async undo({chatId,id}){
    need(!this.undoing.has(id),'Undo is already in progress.');this.undoing.add(id);
    try{
      const {edit,canUndo}=await this.editReview(chatId,id);need(canUndo,'The current file differs, or this revision was already undone. Review the current file.');
      const grant=this.folder(chatId).settings.id;
      const req=this.request(chatId,edit.created?'undo-create':'undo-edit',edit.path,{operationId:edit.operationId,identity:edit.identity,sha256:edit.after,before:edit.before??'',recovery:await fs.realpath(this.pc.recovery)});
      await this.pc.native(req,{beforeCommit:async()=>{need(this.folder(chatId)?.settings.id===grant&&this.folder(chatId)?.root.write&&this.folder(chatId).root.identity===edit.folderIdentity,'Project permission changed.');await this.record(chatId,'undo',{editId:id,status:'prepared'});}});
      return this.record(chatId,'undo',{editId:id,status:'restored'});
    }finally{this.undoing.delete(id);}
  }
  webReads(chatId){
    const receipts=(this.store.state.handoffs?.records??[]).filter(r=>r.scope?.chatId===chatId&&r.detail.tool==='fetch_public_page'),result=[];
    for(const r of receipts.filter(r=>r.kind==='operation.result'&&r.detail.result?.ok===false)){
      const req=receipts.find(q=>q.kind==='operation.request'&&q.taskId===r.taskId&&q.detail.callId===r.detail.callId);
      if(req?.detail.arguments?.url)result.push({id:r.id,url:req.detail.arguments.url,error:r.detail.result.error});
    }
    return {failed:result.slice(-30).reverse(),attempts:projectRows(this.store.state,chatId,'web').filter(r=>r.chatId===chatId).slice(-30).reverse()};
  }
  async retry({chatId,id,url}){
    const first=this.webReads(chatId).failed.find(r=>r.id===id);
    need(first&&first.url===url,'Choose the recorded URL and approve this read.');
    let value,problem;
    try{value=await this.pageReader(url,AbortSignal.timeout(60000));}catch(e){problem=e.message;}
    return this.record(chatId,'web',{originalId:id,url,ok:!problem,problem:problem??null,value:value??null});
  }
  async recover(){
    const open=new Map();
    for(const r of this.store.state.projectWork?.records??[]){if(r.kind!=='check')continue;if(r.status==='running')open.set(r.id,r);else open.delete(r.startId);}
    for(const r of open.values()){const {id,kind,at,inputs,...rest}=r;await this.record(r.chatId,'check',{...rest,inputCount:inputs?.length??0,status:'interrupted',startId:id,problem:'Restarted before the result was recorded.',exitCode:null,inputsChanged:null,diagnostics:[]});}
  }
  async close(){for(const job of this.runs.values())job.controller.abort();await Promise.allSettled(this.runs.values());}
}
