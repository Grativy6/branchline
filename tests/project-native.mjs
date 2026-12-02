import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fixture,input,until,callTool,finish} from './desk-helpers.mjs';
import sharp from 'sharp';
import {sketchDestination} from '../public/sketch-format.js';

const [native,python,root,node,receipt]=process.argv.slice(2);
assert(native&&python&&root&&node&&receipt,'Supply native host, Python, new fixture folder, Node and receipt.');
execFileSync(python,['-I','tests/project-fixtures.py',root]);
const project=path.join(root,'project'),passes=[];
let rootId,editBase,bigSource,epoch=0,webCalls=0,remoteHead='';
const network=[];const gitTransport=async(program,args,cwd,body='')=>{network.push({program,args,body});return {text:args[0]==='ls-remote'?remoteHead+'\trefs/heads/review-game':'Fixture accepted',truncated:false};};
const f=await fixture({modelOptions:{pcFilesOptions:{executable:native},documentOptions:{python},projectOptions:{python,gitTransport,pageReader:async url=>{webCalls++;return {url,text:'Recovered page fixture.'};}}},
 reply:q=>{
    if(epoch===3&&!q.body.messages.some(m=>m.role==='tool'))callTool(q,'create_pc_text',{root:rootId,path:'from-builder.txt',text:'Disposable creation.'});
    else if(epoch===2&&!q.body.messages.some(m=>m.role==='tool'))callTool(q,'read_desk_record',{id:bigSource.id,revision:bigSource.material,offset:256*1024*1024});
    else if(epoch===1&&q.body.model==='hearthline'&&!q.body.messages.some(m=>m.role==='tool')){
      callTool(q,'edit_pc_text',{root:rootId,path:'two\\game.js',sha256:editBase.original,identity:editBase.origin.fileIdentity,old_text:'line two',text:'fixed'});
    }else finish(q,'Done.');
 }});
await new Promise(resolve=>f.app.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+f.app.address().port, headers={'x-branchline-session':f.app.sessionToken};
async function post(route,body={},get=false){
 const res=await fetch(origin+route+(get?'?'+new URLSearchParams(body):''),{method:get?'GET':'POST',headers:{...headers,'content-type':'application/json'},...(get?{}:{body:JSON.stringify(body)})});
 const v=await res.json();if(!res.ok)throw new Error(v.error);return v;
}
const api=(action,value={},get=false)=>post('/api/project/'+action,{chatId:f.chatId,...value},get);
async function upload(name){
 const res=await fetch(origin+'/api/project/upload?'+new URLSearchParams({chatId:f.chatId,name}),{method:'POST',headers,body:createReadStream(path.join(root,name)),duplex:'half'});const result=await res.json();assert.equal(res.status,201,result.error);return result;
}
try{
 const models=f.app.store.state.models;
 let info=await api('bind',{folder:project,baseRevision:null,modelIds:models.map(m=>m.id),modelSnapshots:models.map(sketchDestination),writers:[models[0].id]});
 rootId=info.root.id;assert.equal(info.chairs[0].write,true);assert.equal(info.chairs[1].write,false);assert.equal(info.chairs[1].read,true);
 const p1=await api('capture',{relative:'one/game.js'});editBase=await api('capture',{relative:'two/game.js'});
 assert.notEqual(p1.original,editBase.original);assert.equal((await api('select',{id:editBase.id})).text,'second copy\nline two\n');
 assert.equal((await api('line',{id:editBase.id,line:2},true)).offset,12);passes.push('project selection, readers/writer and two exact relative files');
 for(const [file,marker] of [['paper.pdf','Orrery PDF fixture'],['paper.docx','Orrery DOCX fixture']]){
   const source=await api('capture',{relative:file});
   assert.ok((await api('page',{id:source.id},true)).text.includes(marker));
   const doc=await post('/api/documents/prepare',{chatId:f.chatId,name:file,base64:(await fs.readFile(path.join(project,file))).toString('base64')});
   assert.ok(Buffer.from(doc.base64,'base64').toString().includes(marker));
 }passes.push('PDF and DOCX through the project reader and attachment route');
 const archive=await upload('corpus.zip');assert.ok(archive.bytes>=94100418);const listing=await api('members',{id:archive.id},true);
 assert.ok(listing.items.some(m=>m.name==='two/paper.pdf'));
 for(const [member,marker] of [['one/paper.docx','DOCX'],['two/paper.pdf','PDF']]){
   const item=await api('member',{id:archive.id,member});assert.equal(item.original,archive.original);assert.ok((await api('page',{id:item.id},true)).text.includes(marker));
 }
 const big=await upload('large-source.txt');const tail=await api('page',{id:big.id,offset:256*1024*1024},true);
 assert.equal(tail.text,'\nENDING FIXTURE');assert.equal(tail.nextOffset,null);passes.push('95 MB ZIP, archive members and 256 MiB text reopened by byte offset');
 bigSource=big;epoch=2;
 await f.app.deskTasks.admit({...input(f,'@hearthline Read the saved source. @qwen Read the same source.','read_large_fixture'),toolsEnabled:true});
 await until(()=>f.app.store.state.deskWork.tasks.length===2&&f.app.store.state.deskWork.tasks.every(t=>t.status==='completed'),'both chairs read one large original',15000);
 const materialReads=f.app.store.state.handoffs.records.filter(r=>r.kind==='operation.result'&&r.detail.tool==='read_desk_record'&&r.detail.result?.value?.text?.includes('ENDING FIXTURE'));
 assert.equal(materialReads.length,2);epoch=0;passes.push('two addressed chairs retrieved the same immutable 256 MiB original');
 info=await api('command',{name:'Fixture check',executable:node,args:['check.cjs'],seconds:30});
 const commandId=info.commands[0].id,failResult=await api('check',{commandId,requestId:crypto.randomUUID()});
 assert.equal(failResult.status,'failed');assert.equal(failResult.diagnostics[0].path,'two\\game.js');assert.equal(failResult.diagnostics[0].line,2);
 await f.command('harness.create',{content:{name:'Project tester',description:'Fixture',instructions:'Use the supplied project.',pockets:{profile:'branchline.coat-pockets/1',selected:['read_pc_text','edit_pc_text','create_pc_text'].map(tool=>({tool,provider:'branchline.builtin/1'}))}}});
 const roster=f.app.store.state.chats[0].seating;
 await f.command('table.roster.chair',{chatId:f.chatId,baseRevisionId:roster.revisionId,chairId:roster.desk.id,name:'Hearthline',modelId:models[0].id,personalId:null,coat:{id:f.app.store.state.customHarnesses.at(-1).id,version:1}});
 epoch=1;await f.app.deskTasks.admit({...input(f,'@hearthline Edit the supplied file.'),toolsEnabled:true});
 await until(()=>f.app.store.state.deskWork.tasks.every(t=>t.status==='completed'),'file-edit task',15000);
 const edits=(await api('status',{},true)).edits;assert.equal(edits.length,1,JSON.stringify(f.app.store.state.handoffs.records.filter(r=>r.kind==='operation.result').map(r=>r.detail.result)));
 const change=edits[0];assert.equal(change.author,'Hearthline');let review=await api('edit',{id:change.id},true);assert.equal(review.canUndo,true);assert.equal(review.diff.added,'fixed');
 const passed=await api('check',{commandId,previous:failResult.checkId,requestId:crypto.randomUUID()});
 assert.equal(passed.status,'passed');assert.equal(passed.inputsChanged,false);assert.notDeepEqual((await api('output',{id:passed.checkId},true)).check.inputs,(await api('output',{id:failResult.checkId},true)).check.inputs);
 await fs.writeFile(path.join(project,'two/game.js'),'A peer changed this.');
 await assert.rejects(api('undo',{id:change.id}),/differs|changed/);assert.equal(await fs.readFile(path.join(project,'two/game.js'),'utf8'),'A peer changed this.');
 await fs.writeFile(path.join(project,'two/game.js'),'second copy\nfixed\n');await api('undo',{id:change.id});
 assert.equal(await fs.readFile(path.join(project,'two/game.js'),'utf8'),'second copy\nline two\n');passes.push('declared command, failed and passing revisions, diagnostic, attributed edit, conflict and undo');
 epoch=3;const {taskIds:creation}=await f.app.deskTasks.admit({...input(f,'@hearthline Create the test file.','create_for_undo'),toolsEnabled:true});
 await until(()=>f.app.store.state.deskWork.tasks.find(t=>t.id===creation[0])?.status==='completed','creation completed');
 const created=(await api('status',{},true)).edits.find(r=>r.created&&r.path==='from-builder.txt');assert.ok(created);await api('undo',{id:created.id});
 await assert.rejects(fs.access(path.join(project,'from-builder.txt')));passes.push('Undo of an exact newly created file');
 await fs.writeFile(path.join(project,'slow.cjs'),"setTimeout(()=>console.log('checked'),1600)");
 const configured=await api('command',{name:'Changing inputs',executable:node,args:['slow.cjs'],seconds:30});
 const other=configured.commands.find(r=>r.name==='Changing inputs');
 const running=api('check',{commandId:other.id,requestId:crypto.randomUUID()});await until(()=>f.app.store.state.projectWork.records.some(r=>r.kind==='check'&&r.commandId===other.id&&r.status==='running'),'initial revision recorded');
 await fs.writeFile(path.join(project,'one/game.js'),'changed while running\n');
 assert.equal((await running).inputsChanged,true);passes.push('inputs changed during an approved check');
 const local=(...args)=>execFileSync('git',args,{cwd:project,encoding:'utf8',windowsHide:true});
 local('init','-b','main');local('config','user.name','Workflow Fixture');local('config','user.email','fixture@example.invalid');local('remote','add','origin','https://github.com/example/project-fixture.git');local('add','.');local('commit','-m','Fixture');
 let git=await api('git',{},true);
 const act=(action,extra={})=>api('git',{action,repository:git.repository,currentBranch:git.branch,head:git.head,revision:git.revision,requestId:crypto.randomUUID(),...extra});
 await act('new-branch',{branch:'review-game'});await fs.appendFile(path.join(project,'one/game.js'),'// reviewed change\n');git=await api('git',{},true);
 assert.match(git.diff,/reviewed change/);await act('stage',{files:['one/game.js']});git=await api('git',{},true);assert.match(git.staged,/reviewed change/);await act('commit',{title:'Review the change',stagedRevision:git.stagedRevision});git=await api('git',{},true);
 assert.equal(git.branch,'review-game');assert.equal(git.changes,'');passes.push('selected GitHub origin, local checkout, exact working diff and explicit commit');
 remoteHead=git.head;
 await act('push');await act('claim',{issue:4,body:'I will check the play control.'});await act('submit',{base:'main',title:'Play control',body:'Review the tested change.'});
 assert.ok(network.some(x=>x.program==='git'&&x.args[0]==='push'&&x.args[2]===git.head+':refs/heads/review-game'));
 assert.ok(network.some(x=>x.program==='gh'&&x.args.includes('comment')&&x.body==='I will check the play control.'));
 assert.ok(network.some(x=>x.program==='gh'&&x.args.includes('create')&&x.body==='Review the tested change.'));
 passes.push('explicit push, claim and pull request target/arguments exercised with isolated remote transport');
 const png=await sharp(crypto.randomBytes(3456*3456*3),{raw:{width:3456,height:3456,channels:3}}).png({compressionLevel:0}).toBuffer();
 assert.ok(png.length>=32*1024*1024);
 const image=await post('/api/images/select',{chatId:f.chatId,image:{name:'large.png',origin:'pick',base64:png.toString('base64')}});
 assert.equal(image.image.original.byteLength,png.length);assert.ok(image.image.view.width<=1024);passes.push('32 MiB picture retained with a resized model view');
 const saved=await post('/api/storage/backup',{});assert.ok(saved.backup.id);
 const verified=await post('/api/storage/verify',{id:saved.backup.id});
 assert.ok(JSON.stringify(verified).includes('"valid":true'));
 const restored=await post('/api/storage/restore-copy',{id:saved.backup.id});assert.ok(JSON.stringify(restored).includes('restoredPath'));
 passes.push('verified backup includes project originals and reversible edit bytes');
 const summary={status:'PASS',checks:passes,originalBytes:archive.bytes,largeBytes:big.bytes,native,modelCalls:'synthetic provider',webCalls,backupAttempted:!!saved};
 await fs.writeFile(receipt,JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary));
}finally{await f.close();}
