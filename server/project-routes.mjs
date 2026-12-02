import {projectGit,gitReview} from './project-git.mjs';
import {projectChat,projectRows} from './project-state.mjs';
import {workSettings} from './work-access.mjs';
import {pcDestination} from './pc-permissions.mjs';

export function contextBreakdown(store,chatId){
  projectChat(store.state,chatId);
  const records=(store.state.handoffs?.records??[]).filter(r=>r.kind==='context.to_model'&&r.scope.chatId===chatId);
  const latest=new Map();
  for(const row of records){
    const speaker=row.detail.contextView?.speaker,task=store.state.deskWork?.tasks.find(t=>t.exchangeId===row.taskId||t.id===row.taskId);
    const id=speaker?.chairId??task?.chairId??row.detail.contextView?.model?.id??'model';
    latest.set(id,{row,name:speaker?.displayName??task?.selection.displayName??speaker?.seat??store.state.models.find(m=>m.id===id)?.name??id});
  }
  return [...latest.entries()].map(([chairId,{row,name}])=>{
    const messages=Array.isArray(row.detail.inputMessages)?row.detail.inputMessages:store.inputs.read(row.detail.inputMessages);
    const groups={conversation:0,sources:0,guidance:0,toolOutput:0};let total=0;
    for(const m of messages){
      const content=typeof m.content==='string'?m.content:JSON.stringify(m.content??'');
      const key=m.role==='tool'||/^\[(?:Earlier tool receipts|Branchline tool result|Recorded tool evidence)/.test(content)?'toolOutput':m.role==='system'?'guidance':/^\[(?:Attached|Selected|Source|Home|Branchline (?:return|carried|project)|Earlier message|Previously selected|Saved image)/i.test(content)?'sources':'conversation';
      groups[key]+=content.length;total+=content.length;
    }
    return {chairId,name,receipt:row.id,at:row.at,groups,total,unit:'UTF-16 content characters',messages:messages.length};
  });
}
export async function projectRoute({projects,store,request,response,url,method,json,readBody}){
  const action=url.pathname.slice('/api/project/'.length);
  if(action==='upload'&&method==='POST')return json(response,201,await projects.sources.upload(url.searchParams.get('chatId'),url.searchParams.get('name'),request));
  const p=method==='GET'?Object.fromEntries(url.searchParams):method==='POST'?await readBody(request,256*1024):null;
  if(!p)throw new Error('Unsupported project request.');
  projectChat(store.state,p.chatId);
  const read={
    status:()=>projects.status(p.chatId),files:()=>projects.list({...p,offset:Number(p.offset??0)}),
    line:()=>projects.sources.line(p.chatId,p.id,Number(p.line)),
    page:()=>projects.sources.page(p.chatId,p.id,Number(p.offset??0)),
    members:()=>projects.sources.members(p.chatId,p.id,Number(p.offset??0),p.query??''),
    edit:()=>projects.editReview(p.chatId,p.id),context:()=>contextBreakdown(store,p.chatId),
    git:()=>gitReview(projects,p.chatId),
    output:()=>{const check=projectRows(store.state,p.chatId,'check').find(r=>r.id===p.id);if(!check)throw new Error('Unknown project result.');
      const inputs=check.inputs??projectRows(store.state,p.chatId,'check').find(r=>r.id===check.startId)?.inputs??[];
      return {check:{...check,inputs},output:store.state.workAccess?.artifacts.find(a=>a.id===check.artifactId)?.text??check.problem??''};}
  };
  const write={
    bind:()=>projects.bind(p),capture:()=>projects.capture(p),member:()=>projects.sources.member(p.chatId,p.id,p.member),
    select:async()=>{await projects.expose(p.chatId,p.id);return projects.sources.page(p.chatId,p.id,Number(p.offset??0));},
    check:()=>projects.runCheck(p),undo:()=>projects.undo(p),retry:()=>projects.retry(p),git:()=>projectGit(projects,p),
    stop:()=>{const job=projects.runs.get(p.chatId+':'+p.requestId);if(job)job.controller.abort();return {stopped:!!job};},
    play:()=>{if(!/\.html?$/i.test(p.relative))throw new Error('Choose a saved HTML game.');return projects.pc.native(projects.request(p.chatId,'open-game',p.relative));},
    command:async()=>{
      const chosen=projects.folder(p.chatId);if(!chosen)throw new Error('Open a project before saving a check.');
      const s=workSettings(store.state),models=store.state.models.filter(m=>chosen.root.destinations.some(d=>d.id===m.id));
      const requested=p.modelIds??[],reviewed=p.modelSnapshots??[];
      if(!Array.isArray(requested)||!Array.isArray(reviewed)||!requested.every(id=>models.some(m=>m.id===id)))throw new Error('Choose project connections for this saved command.');
      const dest=s?.destinations??requested.map(id=>pcDestination(models.find(m=>m.id===id)));
      if(!s&&JSON.stringify(dest)!==JSON.stringify(reviewed))throw new Error('Review the current model connections.');
      // Existing work-tool grants are independent of the selected project.
      const commands=(s?.commands??[]).map(({id,name,executable,args,cwd,seconds,approved})=>({id,name,executable,args,cwd,seconds,approved}));
      commands.push({id:null,name:p.name,executable:p.executable,args:p.args,cwd:chosen.root.path,seconds:p.seconds??120,approved:true});
      await projects.work.configure({baseRevision:s?.id??null,commands,window:s?.window??null,browser:s?.browser??null,pictures:s?.pictures??null,modelIds:dest.map(d=>d.id),modelSnapshots:dest});
      return projects.status(p.chatId);
    }
  };
  const handlers=method==='GET'?read:write;
  if(!Object.hasOwn(handlers,action))throw new Error('Unknown project action.');
  return json(response,200,await handlers[action]());
}
