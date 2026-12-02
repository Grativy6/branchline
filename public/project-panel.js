import {api} from './api.js';
import {sessionFetch} from './session.js';
import {sketchDestination} from './sketch-format.js';
import {chairMention} from './chair-mentions.js';

const esc=(x='')=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(a,name,v='')=>'<button type="button" class="quiet-button" data-project="'+a+'" data-value="'+esc(v)+'">'+esc(name)+'</button>';
const field=(label,name,value='',type='text')=>'<label class="form-field">'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'"></label>';
const txt=(label,name,value='')=>'<label class="form-field">'+label+'<textarea name="'+name+'" rows="3">'+esc(value)+'</textarea></label>';
const section=(name,html)=>'<section><h3>'+name+'</h3>'+html+'</section>';
export async function uploadOriginal(chatId,file){
  const url='/api/project/upload?'+new URLSearchParams({chatId,name:file.name});
  const res=await sessionFetch(url,{method:'POST',headers:{'content-type':'application/octet-stream'},body:file});
  const out=await res.json();if(!res.ok)throw new Error(out.error??'Source upload failed.');return out;
}
export function sourceMessage(source,page){
  const title=source.member?source.name+' / '+source.member:source.name;
  const route='#'+(source.origin?.path??title)+'\n[Selected source '+source.id+' · revision '+(source.material??source.original)+']';
  if(page.archive)return route+'\nArchive members: '+page.items.slice(0,20).map(i=>i.name).join(', ')+'. Use read_desk_record with the source id, revision, offset and chosen member.';
  return route+'\n'+page.text+(page.nextOffset!==null?'\n[More from byte '+page.nextOffset+' via read_desk_record.]':'');
}
export function createProjectUI({state,selection,openDialog,closeDialog,reportError,refresh,insertDraft}){
  let chatId,tab='Files',status,relative='',offset=0,source,page,archivePage,query='',git,revisionView,checkedOutput,diagnostic,epoch=0;
  let reviewedConnections=new Map();
  const req=(action,data={},post=false)=>api.project(action,{chatId,...data},post);
  const panels=['Files','Checks','Changes','Sources','GitHub'];
  const box=()=>document.getElementById('project-body');
  const bindingForm=()=>{
    const readers=new Set(status.root?.destinations.map(d=>d.id)??status.chairs.map(c=>c.modelId));
    const writers=new Set((status.root?.writeDestinations??(status.root?.write?status.root.destinations:[])).map(d=>d.id));
    return '<form data-form="bind">'+field('Project folder','folder',status.root?.path??'').replace('<input ','<input list="known-project-folders" required ')+
      '<datalist id="known-project-folders">'+status.folders.map(f=>'<option value="'+esc(f.path)+'">').join('')+'</datalist>'+button('browse','Browse…')+
      '<fieldset><legend>Connections allowed to use this folder</legend>'+state().models.filter(m=>!m.archivedAt).map(m=>'<div class="project-grant"><span>'+esc(m.name)+'<small>'+esc(m.runtime==='codex'||m.runtime==='openai'?'OpenAI · '+m.model:m.model+' · '+m.baseUrl)+'</small></span><label><input type="checkbox" name="read" value="'+esc(m.id)+'" '+(readers.has(m.id)?'checked':'')+'> Read</label><label><input type="checkbox" name="write" value="'+esc(m.id)+'" '+(writers.has(m.id)?'checked':'')+'> Edit</label></div>').join('')+'</fieldset><button class="primary-button" type="submit">Use project</button></form>';
  };
  const checkPanel=()=>section('Project checks',status.commands.map(c=>'<div class="project-row"><span><strong>'+esc(c.name)+'</strong><small>'+esc(c.executable+' '+c.args.join(' '))+'</small></span>'+button('run','Run check',c.id)+'</div>').join('')+
    '<details><summary>Save a named check</summary><form data-form="command">'+field('Name','name')+field('Executable','executable',status.includedNode??'')+txt('Arguments, one per line','args')+field('Maximum seconds','seconds',120,'number')+(status.workRecipients?'<p>Work tools connections · '+esc(status.workRecipients.map(m=>m.name).join(', ')||'human only')+'</p>':'<fieldset><legend>Connections allowed to run this check</legend>'+state().models.filter(m=>status.root.destinations.some(d=>d.id===m.id)).map(m=>'<label><input type="checkbox" name="runner" value="'+esc(m.id)+'"> '+esc(m.name)+'</label>').join('')+'</fieldset>')+'<p>Runs in '+esc(status.root?.path)+' with your Windows account. Review the program and its fixed arguments.</p><button class="primary-button">Save approved check</button></form></details>'+
    status.checks.filter(r=>r.status!=='running'||!status.checks.some(n=>n.startId===r.id)).map(r=>'<div class="project-row"><span><strong>'+esc(r.name)+'</strong> · '+esc(r.status)+(r.exitCode!=null?' · exit '+esc(r.exitCode):'')+'<small>'+esc(r.author??'Chair')+' · '+esc(r.at)+' · '+esc(r.inputCount??0)+' input files'+(r.inputsChanged===true?' · inputs changed during run':r.inputsChanged===null?' · final revision unconfirmed':'')+'</small></span>'+button('result','Open result',r.id)+(r.status==='running'?button('stop','Stop',r.requestId):button('rerun','Run again',r.id))+'</div>').join(''));
  const changesPanel=()=>section('Chair edits',status.edits.length?status.edits.map(r=>'<div class="project-row"><span><strong>'+esc(r.author)+'</strong> · '+esc(r.path)+'<small>'+esc(r.at)+' · '+(r.undone?'Restored':r.created?'Created':'Edited')+'</small></span>'+button('diff','Review edit',r.id)+'</div>').join(''):'<p>Chair file edits will appear here.</p>');
  function sourcePanel(){
    return section('Saved originals','<label class="quiet-button">Add original<input class="sr-only" type="file" data-original></label>'+status.sources.map(r=>'<div class="project-row"><span>'+esc(r.member?r.name+' / '+r.member:r.name)+'<small>'+esc(r.bytes.toLocaleString())+' original bytes</small></span>'+button('source','Open source',r.id)+'</div>').join(''))+
      section('Public reads',status.web.failed.map(r=>'<div class="project-row"><span>'+esc(r.url)+'<small>'+esc(r.error)+'</small></span>'+button('retry','Approve retry',r.id)+'</div>').join('')+
        status.web.attempts.map(r=>'<details><summary>'+esc(r.url)+' · '+(r.ok?'read':'failed')+'</summary><pre>'+esc(r.ok?JSON.stringify(r.value,null,2):r.problem)+'</pre>'+(r.ok?button('use-web','Use result',r.id):'')+'</details>').join('')||'<p>No interrupted reads.</p>');
  }
  function gitPanel(){
    if(!git?.initialized)return section('GitHub project','<form data-form="clone">'+field('GitHub owner/repository','repository')+'<p>Clone into the empty selected project folder.</p><button>Clone repository</button></form>');
    const repo=git.repository;
    return section('Repository',button('account','Check GitHub account')+'<strong>'+esc(repo??'Local repository')+'</strong> · '+esc(git.branch||'detached')+'<small>'+esc(git.head)+'</small><pre>'+esc(git.changes||'Clean working tree')+'</pre>'+
      '<details><summary>Review working diff</summary><pre>'+esc(git.diff||'No tracked changes')+'</pre>'+(git.truncated?'<p>Diff display truncated. Open the file to review it.</p>':'')+'</details>'+
      (repo?'<form data-form="branch">'+field('Branch','branch')+'<button name="act" value="switch">Check out branch</button> <button name="act" value="new-branch">Create branch</button></form>'+
      '<details><summary>Stage selected files</summary><form data-form="stage">'+(git.changedFiles??git.files).map(f=>'<label><input type="checkbox" name="files" value="'+esc(f)+'"> '+esc(f)+'</label>').join('')+ '<button>Stage these files</button></form></details><details><summary>Review staged diff and commit</summary><pre>'+esc(git.staged||'No staged changes')+'</pre><form data-form="commit">'+field('Commit message','title')+'<button>Commit reviewed changes</button></form></details>'+
      '<details><summary>Publish to GitHub</summary><p>'+esc(repo)+' · '+esc(git.branch)+' · '+esc(git.head)+'</p>'+button('push','Push this commit')+'<form data-form="claim">'+field('Claim repository','targetRepository',repo)+field('Issue number','issue','','number')+txt('Claim text','body')+'<button>Post claim</button></form><form data-form="submit">'+field('Pull request repository','targetRepository',repo)+field('Base branch','base','main')+field('Pull request title','title')+txt('Pull request body','body')+'<button>Submit pull request</button></form></details>':'<p>Choose a repository with a GitHub origin for publication.</p>')+
      status.git.slice(0,5).map(r=>'<p>'+esc(r.action)+' · '+esc(r.status)+' '+esc(r.result??'')+'</p>').join(''));
  }
  async function render(){
    const ticket=++epoch,s=await req('status');if(ticket!==epoch||selection().chat?.id!==chatId)return;status=s;
    reviewedConnections=new Map(state().models.map(m=>[m.id,sketchDestination(m)]));
    let html='';
    if(tab==='Folder'||(!s.root&&tab==='Files'))html=bindingForm();
    else if(tab==='Files'){
      const listing=await req('files',{relative,offset});
      html='<p>'+esc(s.root.label)+' / '+esc(relative)+'</p><div>'+button('folder','Change project')+(relative?button('parent','Up one folder'):'')+'</div>'+
        listing.items.map(i=>{const name=[relative,i.name].filter(Boolean).join('\\');return '<div class="project-row"><span>'+esc(i.name)+'</span>'+button(i.directory?'dir':'capture',i.directory?'Open folder':'#file',name)+(!i.directory&&/\.html?$/i.test(name)?button('play','Open game',name):'')+'</div>';}).join('')+
        (offset?button('prev','Previous files'):'')+(listing.nextOffset!=null?button('next','More files',listing.nextOffset):'')+
        '<details><summary>Chair access</summary>'+s.chairs.map(c=>'<p>'+esc(c.name)+' · '+(c.write?(c.read?'Read and edit':'File changes'):c.read?'Read':c.folderRead?'Folder granted · file pockets off':'No folder access')+'</p>').join('')+'</details>';
    }else if(tab==='Checks')html=s.root?checkPanel():bindingForm();
    else if(tab==='Changes')html=changesPanel();
    else if(tab==='Sources')html=sourcePanel();
    else if(tab==='GitHub'){if(!s.root)html=bindingForm();else{git=await req('git');html=gitPanel();}}
    if(ticket!==epoch||selection().chat?.id!==chatId)return;
    openDialog('Project', '<nav class="project-tabs">'+panels.map(t=>'<button type="button" class="quiet-button" data-project="tab" data-value="'+t+'" aria-pressed="'+(t===tab)+'">'+t+'</button>').join('')+'</nav><div id="project-body">'+html+'</div>','settings-dialog project-dialog');
  }
  async function showSource(row,at=0){
    const ticket=++epoch;const result=await req('page',{id:row.id,offset:at});if(ticket!==epoch||selection().chat?.id!==row.chatId)return;source=row;page=result;
    if(page.archive){archivePage=await req('members',{id:row.id,query,offset:at});showArchive();return;}
    const warning=diagnostic&&row.material!==diagnostic.sha256?'<p class="notice">The current revision differs from the tested file.</p>':'';
    openDialog(row.member??row.name,'<div id="project-body">'+warning+'<div class="project-tabs">'+button('tab','Back',tab)+button('use','Use passage in message')+button('handoff','Assign to a chair')+'</div><p>'+esc(row.origin?.path??row.name)+(row.member?' / '+esc(row.member):'')+' · '+esc(page.totalBytes.toLocaleString())+' text bytes</p><pre>'+esc(page.text)+'</pre>'+(page.offset?button('first-page','First passage'):'')+(page.nextOffset!=null?button('page','Next passage',page.nextOffset):'')+'</div>','settings-dialog project-dialog');
    diagnostic=null;
  }
  function showArchive(){
    openDialog(source.name,'<div id="project-body">'+button('tab','Back to sources','Sources')+'<form data-form="search-archive">'+field('Find archive member','query',query)+'<button>Find</button></form>'+archivePage.items.map(i=>'<div class="project-row">'+esc(i.name)+button('member','Open',i.name)+'</div>').join('')+(archivePage.nextOffset!=null?button('archive-next','More members',archivePage.nextOffset):'')+'</div>','settings-dialog project-dialog');
  }
  async function capture(relativePath){
    const row=await req('capture',{relative:relativePath},true);query='';await showSource(row);
  }
  function addToDraft(t){if(selection().chat?.id!==chatId)throw new Error('Return to the original conversation before inserting this source.');closeDialog();insertDraft(t);}
  async function invokeGit(action,values){
    const params={...values,action,repository:values.repository??git?.repository,head:git?.head??null,currentBranch:git?.branch??null,revision:git?.revision??null,stagedRevision:git?.stagedRevision??null,requestId:crypto.randomUUID()};
    await req('git',params,true);await render();
  }
  async function click(a,v){
    if(a==='tab'){tab=v;return render();}
    if(a==='folder'){tab='Folder';return render();}
    if(a==='browse'){window.chrome?.webview?.postMessage({type:'project-folder'});return;}
    if(a==='dir'||a==='parent'){relative=a==='parent'?relative.split('\\').slice(0,-1).join('\\'):v;offset=0;return render();}
    if(a==='next'||a==='prev'){offset=a==='next'?Number(v):Math.max(0,offset-48);return render();}
    if(a==='capture')return capture(v);
    if(a==='play')return req('play',{relative:v},true);
    if(a==='source'){query='';return showSource(status.sources.find(s=>s.id===v));}
    if(a==='member')return showSource(await req('member',{id:source.id,member:v},true));
    if(a==='archive-next'){archivePage=await req('members',{id:source.id,offset:Number(v),query});return showArchive();}
    if(a==='first-page'||a==='page')return showSource(source,Number(v||0));
    if(a==='use'){const selected=await req('select',{id:source.id,offset:page.offset??0},true);return addToDraft(sourceMessage(source,selected));}
    if(a==='handoff'){
      openDialog('Assign project work','<div id="project-body"><form data-form="handoff"><label class="form-field">Chair<select name="chair">'+status.chairs.map(c=>'<option>'+esc(c.name)+'</option>').join('')+'</select></label>'+txt('Assignment','assignment')+field('Expected deliverable','deliverable')+'<p>Background source · '+esc(source.member??source.name)+'</p><button>Put assignment in composer</button></form></div>','settings-dialog');return;
    }
    if(a==='run'||a==='rerun'){
      const prior=a==='rerun'?status.checks.find(r=>r.id===v):null;
      const requestId=crypto.randomUUID(),currentChat=chatId;
      const pending=req('check',{commandId:prior?.commandId??v,previous:prior?.id??null,requestId},true);
      openDialog('Running project check','<div id="project-body" data-run="'+requestId+'">'+button('stop','Stop check',requestId)+'</div>','settings-dialog');
      try{await pending;}finally{if(chatId===currentChat&&box()?.dataset.run===requestId&&document.getElementById('dialog').open)await render();}return;
    }
    if(a==='stop'){await req('stop',{requestId:v},true);return render();}
    if(a==='result'){
      checkedOutput=await req('output',{id:v});const {check,output}=checkedOutput;
      openDialog(check.name,'<div id="project-body">'+button('tab','Back to checks','Checks') +button('use-check','Use result in message')+'<p>'+esc(check.status)+' · '+esc(check.executable)+' '+esc(check.args.join(' '))+'</p><pre>'+esc(output)+'</pre>'+check.diagnostics?.map((d,i)=>button('diagnostic',d.path+':'+d.line,i)).join('')+'<details><summary>Tested revisions</summary>'+check.inputs.map(f=>'<p>'+esc(f.path)+' · '+esc(f.sha256)+'</p>').join('')+'</details></div>','settings-dialog project-dialog');return;
    }
    if(a==='use-check'){const {check,output}=checkedOutput;return addToDraft('[Project check · '+check.name+' · '+check.status+' · '+(check.artifactId??check.id)+']\n'+output.slice(0,2400));}
    if(a==='diagnostic'){diagnostic=checkedOutput.check.diagnostics[Number(v)];const row=await req('capture',{relative:diagnostic.path},true);const loc=await req('line',{id:row.id,line:diagnostic.line});return showSource(row,loc.offset);}
    if(a==='diff'){revisionView=await req('edit',{id:v});const d=revisionView.diff;
      openDialog('Review '+revisionView.edit.path,'<div id="project-body">'+button('tab','Back to changes','Changes')+'<p>'+esc(revisionView.edit.author)+' · line '+d.line+'</p><h3>Before</h3><pre>'+esc(d.removed)+'</pre><h3>After</h3><pre>'+esc(d.added)+'</pre>'+(revisionView.canUndo?button('undo',revisionView.edit.created?'Undo this creation':'Undo this edit',v):'<p>The current file differs or the change was already restored.</p>')+'</div>','settings-dialog project-dialog');return;
    }
    if(a==='undo'){await req('undo',{id:v},true);return render();}
    if(a==='retry'){const row=status.web.failed.find(r=>r.id===v);await req('retry',{id:v,url:row.url},true);return render();}
    if(a==='use-web'){const row=status.web.attempts.find(r=>r.id===v);return addToDraft('[Public source · '+row.url+']\n'+(row.value.text??JSON.stringify(row.value)).slice(0,4000));}
    if(a==='account'){const account=await req('git',{action:'account'},true);const p=document.createElement('p');p.textContent='Signed in as '+account.login;box().prepend(p);return;}
    if(a==='push')return invokeGit('push',{});
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-project]');if(!b)return;e.preventDefault();b.disabled=true;
    Promise.resolve(click(b.dataset.project,b.dataset.value)).catch(err=>reportError(err.message)).finally(()=>{b.disabled=false;});
  });
  document.addEventListener('submit',e=>{
    const form=e.target.closest('#project-body form[data-form]');if(!form)return;e.preventDefault();
    const f=new FormData(form),values=Object.fromEntries(f),action=form.dataset.form,submit=e.submitter;
    if(submit)submit.disabled=true;
    (async()=>{
      if(action==='bind'){
        const writers=f.getAll('write'),modelIds=[...new Set([...f.getAll('read'),...writers])];
        await req('bind',{folder:values.folder,modelIds,writers,modelSnapshots:modelIds.map(id=>reviewedConnections.get(id)),baseRevision:status.baseRevision},true);
        relative='';offset=0;tab='Files';await refresh();return render();
      }
      if(action==='command'){const modelIds=f.getAll('runner');await req('command',{modelIds,modelSnapshots:modelIds.map(id=>reviewedConnections.get(id)),name:values.name,executable:values.executable,args:values.args.split(/\r?\n/).filter(Boolean),seconds:Number(values.seconds)},true);return render();}
      if(action==='handoff'){await req('select',{id:source.id,offset:0},true);return addToDraft(chairMention(values.chair)+' '+values.assignment+'\nExpected deliverable: '+values.deliverable+'\nBackground source: '+source.name+' · '+source.id+' · '+(source.material??source.original));}
      if(action==='search-archive'){query=values.query;archivePage=await req('members',{id:source.id,query,offset:0});return showArchive();}
      if(action==='stage')values.files=f.getAll('files');
      if(action==='claim')values.issue=Number(values.issue);
      return invokeGit(action==='branch'?submit.value:action,values);
    })().catch(err=>reportError(err.message)).finally(()=>{if(submit)submit.disabled=false;});
  });
  document.addEventListener('change',e=>{
    if(e.target.matches('#project-body [name="folder"]')){
      const known=status.folders.find(r=>r.path.replaceAll('/','\\').toLowerCase()===e.target.value.trim().replaceAll('/','\\').toLowerCase());
      if(known)for(const input of box().querySelectorAll('input[name="read"],input[name="write"]'))input.checked=(input.name==='read'?known.readers:known.writers).includes(input.value);
      return;
    }
    if(!e.target.matches('#project-body [data-original]')||!e.target.files.length)return;
    uploadOriginal(chatId,e.target.files[0]).then(row=>{query='';return showSource(row);}).catch(err=>reportError(err.message));
  });
  window.chrome?.webview?.addEventListener('message',e=>{const field=box()?.querySelector('[name="folder"]');if(field&&e.data?.type==='project-folder'&&e.data.path){field.value=e.data.path;field.dispatchEvent(new Event('change',{bubbles:true}));}});
  return {async open(initial='Files'){chatId=selection().chat?.id;if(!chatId)throw new Error('Open a desk conversation first.');relative='';offset=0;tab=initial;await render();},
    async context(){const chat=selection().chat;if(!chat)return;const rows=await api.project('context',{chatId:chat.id});
      openDialog('Recorded input by chair',rows.length?rows.map(r=>section(esc(r.name),'<p>'+esc(r.at)+' · '+r.total.toLocaleString()+' content characters</p><dl>'+Object.entries(r.groups).map(([k,v])=>'<dt>'+esc(({toolOutput:'Tool output',conversation:'Conversation',sources:'Sources',guidance:'Guidance'})[k])+'</dt><dd>'+v.toLocaleString()+'</dd>').join('')+'</dl>')).join(''):'<p>Send a message to record the first chair input.</p>','settings-dialog');}};
}
