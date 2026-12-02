import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {fixture,input,until,callTool,finish} from './desk-helpers.mjs';
import {resolveSpeaker} from '../server/table.mjs';
import {workshopView,searchReturnSources,readReturnSource} from '../server/return-map.mjs';
import {returnInspection} from '../server/return-inspection.mjs';
import {projectRecord} from '../server/project-state.mjs';
import {Projects} from '../server/projects.mjs';
import {saveSourceCorrection} from '../server/return-records.mjs';
import {pcDestination} from '../server/pc-permissions.mjs';
import {digest} from '../server/integrity.mjs';
import {ARRIVAL_MARKER,workshopInput} from '../server/workshop-arrival.mjs';
import {HAT_OPENING} from '../public/hats.js';

const stored = (store,id) => {
  const data=store.state.handoffs.records.find(r=>r.id===id).detail.inputMessages;
  return Array.isArray(data)?data:store.inputs.read(data);
};
const choose = (f,chairId,overrides={}) => f.command('return.workshop.decision',{
  chatId:f.chatId,chairId,goalId:'',taskId:'',base:'',retired:false,next:'Monitor until 50 merges.',
  reason:'The owner chose to watch.',stop:'Rest at 50.',origin:'Prompter',suggestion:'Contribute until 50, then rest.',
  messageId:'',carriedFrom:'',...overrides});

test('a named chair receives the chosen decision once with tools off, and earlier inputs survive corrections and a Hat, Coat or model change',async()=>{
  const f=await fixture({hold:false});
  try {
    const store=f.app.store,seat=store.state.chats[0].seating.desk,other=store.state.chats[0].seating.visitors[0];
    await f.command('return.hat.create',{name:'Garden Notebook',intro:'Remember the first playtest.',allowChairIntro:false});
    const hat=store.state.returnRecords.hats[0];
    const wear=(hatId,coat,modelId)=>f.command('table.roster.chair',{chatId:f.chatId,baseRevisionId:store.state.chats[0].seating.revisionId,
      chairId:seat.id,name:'Rowan',modelId,personalId:null,coat,hatId,hatNotesAllowed:true});
    await wear(hat.id,{id:'game-designer',version:1},seat.modelId);
    await choose(f,seat.id);
    const decision=store.state.returnRecords.events.at(-1);
    const inspect=params=>returnInspection(store,new URL('http://localhost/api/return-map?'+new URLSearchParams({chatId:f.chatId,chairId:seat.id,...params})));
    const preview=await inspect({});
    assert.equal(f.requests.length,0);assert.deepEqual(Object.keys(preview.page.sections),['name','orientation','desk','receipts']);
    const own=preview.page.sections;assert.equal(own.name.chair,'Rowan');assert.equal(own.name.hat.name,'Garden Notebook');
    assert.equal(own.orientation.coat,'Game Designer');assert.equal(own.desk.decision.next,'Monitor until 50 merges.');
    assert(!JSON.stringify(own).includes('Contribute until 50'));
    const quote=await readReturnSource(store.state,f.chatId,{chairId:seat.id},{source:own.desk.decision.source});
    assert(quote.text.includes('Prompter'));assert(quote.text.includes('Contribute until 50'));
    assert(!searchReturnSources(store.state,f.chatId,{chairId:other.id},{query:'Monitor until 50'}).rows.some(r=>r.source===own.desk.decision.source));
    await f.app.deskTasks.admit(input(f,ARRIVAL_MARKER+'\n{"pasted":true}'));
    await until(()=>store.state.deskWork.tasks[0].status==='completed','arrived');
    assert.equal(f.requests.length,1);
    const messages=f.requests[0].body.messages;
    assert.equal(messages.filter(m=>m.content===HAT_OPENING+'\n\nRemember the first playtest.').length,1);
    assert.equal(messages.map(m=>m.content).join('\n').split('You are a game designer leading a prototyping crew.').length,2);
    const receipt=store.state.returnRecords.supplies[0],frozen=await inspect({view:'recorded',receipt:receipt.id});
    assert.equal(frozen.delivery,'Dispatched · completed');assert.equal(frozen.page.sections.orientation.coat,'Game Designer');
    assert.deepEqual(stored(store,receipt.handoffRecordId),messages);
    await choose(f,seat.id,{base:decision.id,next:'Contribute until 50 merges.',reason:'The owner clarified the work mode.'});
    await assert.rejects(choose(f,seat.id,{base:decision.id}),/changed/);
    await wear(null,null,other.modelId);
    const next=(await inspect({})).page.sections;assert.equal(next.name.hat,undefined);assert.notEqual(next.orientation.coat,'Game Designer');
    assert.equal(next.desk.decision.next,'Contribute until 50 merges.');
    assert.deepEqual((await inspect({view:'recorded',receipt:receipt.id})).page,frozen.page);
    const legacy={profile:'branchline.return-map/1',slots:{hat:null},positions:{}};
    assert.deepEqual(workshopInput([{role:'user',content:'[Return map: earlier format]\n'+JSON.stringify(legacy)}],{mapHash:digest(legacy)}),legacy);
    assert.equal(workshopInput(messages,{...receipt,mapHash:'wrong'}),null);
  }finally{await f.close();}
});

test('project checks land on tested inputs and available originals, while replacing the destination or revoking a path hides records, titles and counts',async()=>{
  const f=await fixture({hold:false});
  try{
    const state=structuredClone(f.app.store.state),{selection,model}=resolveSpeaker(state,f.chatId,'personal'),store=f.app.store;
    const folder='C:\\WorkshopFixture',root={id:'folder',identity:'fixture-folder',path:folder,destinations:[pcDestination(model)]};
    state.pcAccess={settings:[{workspaceId:store.workspaceId,workspacePath:store.dataDir,read:true,roots:[root],denied:[]}],artifacts:[],exposures:[]};
    state.workAccess={settings:[{workspaceId:store.workspaceId,workspacePath:store.dataDir,destinations:root.destinations}],artifacts:[],exposures:[]};
    const put=(kind,data)=>projectRecord(state,f.chatId,kind,data);
    const a='a'.repeat(64),b='b'.repeat(64);
    put('binding',{folderId:root.id,identity:root.identity,name:'Garden'});
    const source=put('source',{name:'garden.js',origin:{kind:'project_file',folderId:root.id,folderIdentity:root.identity,path:'garden.js'},original:a,material:a});
    const spec={name:'First control',cwd:folder,author:'Tester',folderId:root.id};
    const start=put('check',{...spec,status:'running',inputs:[{path:'garden.js',sha256:a}]});
    put('check',{...spec,status:'passed',startId:start.id,exitCode:0});
    put('edit',{path:'garden.js',folderId:root.id,folderIdentity:root.identity,after:b,before:a,author:'Builder'});
    const page=()=>workshopView(state,f.chatId,selection,{store}).page;
    const rows=()=>searchReturnSources(state,f.chatId,selection,{kind:'project_check',query:'First control'},false,{store});
    const evidence=page().sections.receipts;
    assert.deepEqual(evidence.fileRevisions,{file:'garden.js',tested:a,lastRecordedEdit:b});assert.equal(rows().total,2);
    const result=readReturnSource(state,f.chatId,selection,{source:evidence.check.source},{store});
    assert(result.text.includes(a)&&!result.text.includes(b));assert(result.sources.some(s=>s.endsWith(source.id)));
    saveSourceCorrection(state,{chatId:f.chatId,target:'project:'+f.chatId+':'+source.id,status:'contested',reason:'This original has a pending review.'});
    assert(page().sections.receipts.check.standing.some(c=>c.status==='contested'&&c.relation==='depends_on'));
    state.pcAccess.settings[0].denied=[{path:folder+'\\garden.js'}];
    assert.equal(rows().total,0);assert(!JSON.stringify(page()).includes('garden.js'));
    assert.equal(searchReturnSources(state,f.chatId,selection,{kind:'correction'},false,{store}).total,0);
    assert.throws(()=>readReturnSource(state,f.chatId,selection,{source:evidence.check.source},{store}),/outside/);
    state.pcAccess.settings[0].denied=[];root.destinations=[];
    assert.equal(rows().total,0);assert(!JSON.stringify(page()).includes('First control'));
  }finally{await f.close();}
});

test('a source listing during a pending turn is scoped, recorded separately, and can lead to an exact read',async()=>{
  const f=await fixture();try{
    const store=f.app.store;await f.command('message.note',{chatId:f.chatId,content:'The original dated sample.'});
    await f.app.deskTasks.admit({...input(f,'Open the sample.'),toolsEnabled:true});
    await until(()=>f.requests.length===1,'request');
    callTool(f.requests[0],'read_return_map',{query:'sample',offset:0,kind:'message'},'list');
    await until(()=>f.requests.length===2,'listing');
    const listed=store.state.returnRecords.events.find(e=>e.kind==='source.listed');assert(listed?.detail.sources.length);
    assert(!store.state.returnRecords.events.some(e=>e.kind==='source.read'));
    callTool(f.requests[1],'read_return_source',{source:listed.detail.sources[0],offset:0},'read');
    await until(()=>f.requests.length===3,'reading');finish(f.requests[2]);await until(()=>store.state.deskWork.tasks[0].status==='completed','complete');
    assert(store.state.returnRecords.events.some(e=>e.kind==='source.read' && e.detail.source===listed.detail.sources[0]));
  }finally{await f.close();}
});

test('a project edit reopens its two hash-checked saved versions even after the live file moves on',async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'branchline-edit-passage-'));
  try{
    const operationId='1'.repeat(32),before='Original controls',after='Updated controls\n'+'x'.repeat(6050);
    const sha=text=>crypto.createHash('sha256').update(text).digest('hex');
    const row={kind:'project_edit',source:'project:desk:edit',title:'Controls',record:{operationId,before:sha(before),after:sha(after)}};
    await fs.writeFile(path.join(directory,operationId+'.original'),before);await fs.writeFile(path.join(directory,operationId+'.after'),after);
    const reader=Object.create(Projects.prototype);reader.pc={recovery:directory};
    assert.equal((await reader.editPassage(row,'before')).text,before);
    const first=await reader.editPassage(row,'after');assert.equal(first.revision,sha(after));assert.equal(first.nextOffset,6000);
    assert.equal(first.text+(await reader.editPassage(row,'after',first.nextOffset)).text,after);
    await fs.writeFile(path.join(directory,operationId+'.after'),'Different bytes');
    await assert.rejects(reader.editPassage(row,'after'),/changed/);
  }finally{
    for(const file of await fs.readdir(directory))await fs.unlink(path.join(directory,file));
    await fs.rmdir(directory);
  }
});
