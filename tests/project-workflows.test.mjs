import test from 'node:test';
import assert from 'node:assert/strict';
import {toolEvidence} from '../server/conversation-tools.mjs';
import {projectDiagnostics,diffLines} from '../server/projects.mjs';
import {contextBreakdown} from '../server/project-routes.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {fixture,until,input,callTool,finish} from './desk-helpers.mjs';

test('retry reopens exactly the failed, explicitly approved public URL',async()=>{
  const urls=['https://example.org/one','https://example.org/two','https://example.org/three'],visits=[];
  let selected=urls[0];
  const reader=async url=>{visits.push(url);if(url===urls[1]&&visits.filter(v=>v===url).length===1)throw Error('Fixture transfer interrupted.');return {url,text:'Page returned.'};};
  const f=await fixture({modelOptions:{pageReader:reader,projectOptions:{pageReader:reader}},reply:q=>{
    if(q.body.messages.some(m=>m.role==='tool'))finish(q,'Read attempt recorded.');
    else callTool(q,'fetch_public_page',{url:selected,reason:'Read the selected fixture.'});
  }});
  try{
    await new Promise(r=>f.app.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+f.app.address().port,headers={'x-branchline-session':f.app.sessionToken,'content-type':'application/json'};
    const request=async(route,body)=>{const res=await fetch(origin+route,{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{})});const v=await res.json();assert.ok(res.ok,v.error);return v;};
    for(const [n,url] of urls.entries()){
      selected=url;
      const {taskIds}=await f.app.deskTasks.admit({...input(f,'@hearthline Read '+url,'read_fixture_'+n),toolsEnabled:true});
      let pending;for(let i=0;i<100&&!pending;i++){pending=(await request('/api/tools/pending'))[0];if(!pending)await delay(25);}
      assert.equal(pending?.url,url);await request('/api/tools/answer',{id:pending.id,decision:'allow'});
      await until(()=>f.app.store.state.deskWork.tasks.find(t=>t.id===taskIds[0])?.status==='completed','fixture read completed');
    }
    const {web}=await request('/api/project/status?chatId='+f.chatId);assert.equal(web.failed.length,1);assert.equal(web.failed[0].url,urls[1]);
    const retried=await request('/api/project/retry',{chatId:f.chatId,id:web.failed[0].id,url:urls[1]});
    assert.equal(retried.ok,true);assert.equal(retried.originalId,web.failed[0].id);assert.deepEqual(visits,[...urls,urls[1]]);
  }finally{await f.close();}
});

test('project diagnostics retain duplicate basenames and both sides of an edit',()=>{
  const files=[{path:'one\\game.js',sha256:'first'},{path:'two\\game.js',sha256:'second'}];
  assert.deepEqual(projectDiagnostics('two/game.js:9:3: syntax error',files,'D:\\fixture'),[{path:'two\\game.js',line:9,column:3,sha256:'second'}]);
  assert.deepEqual(diffLines('same\nold\nend','same\nnew\nend'),{line:2,removed:'old',added:'new'});
});
test('earlier large tool output becomes a stable source route or a bounded tools-off passage',()=>{
  const value='kept evidence '.repeat(1000);
  const state={handoffs:{records:[{id:'r1',taskId:'e',kind:'operation.result',detail:{tool:'read_pc_text',toolProfile:'tools',result:{ok:true,value}}}]}};
  const on=toolEvidence(state,'e',{sourceId:'M2',canReopen:true})[0].content;
  const off=toolEvidence(state,'e',{sourceId:'M2',canReopen:false})[0].content;
  assert.match(on,/read_chat_source/);assert.match(off,/kept evidence/);assert.ok(on.length<1000&&off.length<1600);assert.equal(state.handoffs.records[0].detail.result.value,value);
});
test('project peer request keeps references and deliverable attached to the receiving chair; meter uses saved inputs',async()=>{
  let peer;
  const f=await fixture({reply:q=>{
    if(q.body.model==='hearthline'&&!q.body.messages.some(m=>m.role==='tool'))callTool(q,'send_chair_message',{chair_id:peer,message:'Try the saved game.',references:['game/index.html','earlier audit'],deliverable:'Report whether Launch works.',request_reply:true});
    else finish(q,'Recorded.');
  }});
  try{
    peer=f.app.store.state.chats[0].seating.visitors[0].id;
    await f.app.deskTasks.admit({...input(f,'@hearthline Ask the tester.'),toolsEnabled:true});
    await until(()=>f.app.store.state.deskWork.tasks.length===2&&f.app.store.state.deskWork.tasks.every(t=>t.status==='completed'),'peer assignment');
    const child=f.app.store.state.deskWork.tasks.find(t=>t.originTaskId);
    assert.equal(child.chairId,peer);assert.match(child.content,/Expected deliverable: Report whether Launch works/);assert.match(child.content,/Background references/);
    const rows=contextBreakdown(f.app.store,f.chatId);assert.equal(rows.length,2);
    for(const r of rows){assert.ok(r.total>0);assert.equal(Object.values(r.groups).reduce((a,b)=>a+b,0),r.total);assert.ok(r.receipt);}
  }finally{await f.close();}
});
