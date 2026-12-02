import {recordedChairId} from './chair-roster.js';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button = (label,action,value='') => '<button type="button" class="text-button" data-action="return-workshop-'+action+'" data-id="'+esc(value)+'">'+esc(label)+'</button>';
const text = value => value ? '<p>'+esc(value)+'</p>' : '';
const code = value => '<pre class="return-text">'+esc(value)+'</pre>';
const link = (row,label) => row?.source ? button(label??row.title??row.source,'source',row.source)
  +(row.standing??[]).map(c=>c.source?' · '+button(c.status,'source',c.source):'').join('') : '';
const rows = values => values.filter(Boolean).map(v=>'<div>'+v+'</div>').join('');
const group = (label,content) => '<section class="arrival-section"><h3>'+label+'</h3>'+content+'</section>';
const field = (label,name,value='',long=false) => '<label class="form-field">'+label+(long?'<textarea name="'+name+'" rows="2" maxlength="4000">'+esc(value)+'</textarea>':'<input name="'+name+'" maxlength="4000" value="'+esc(value)+'">')+'</label>';

function firstPage(page,live,recorded={}) {
  const {name,orientation,desk,receipts}=page.sections;
  const hat=name.hat,decision=desk.decision,goal=desk.goal,checked=receipts.fileRevisions;
  const hatIntro=live?.hatIntro??recorded.hatIntro;
  const nameDetails=hatIntro?'<details><summary>Hat introduction</summary>'+code(hatIntro)+'</details>':'';
  const details=[name.model,name.generation].filter(Boolean).join(' · ');
  return group('Name','<strong>'+esc(name.chair)+'</strong>'+text(details)
    +(hat?'<p>'+link(hat,hat.name)+(live?' · '+button('Character history','hat'):'')+'</p>'+nameDetails:'')
    +(name.personalContinuity?text('Personal continuity · '+name.personalContinuity.name+' · '+name.personalContinuity.revision):''))
    +group('Orientation','<strong>'+esc(orientation.coat)+'</strong>'+
      (live?text(live.orientation||'Use the base conversation instructions.')+(live.pockets.length?'<details><summary>Coat pockets</summary>'+text(live.pockets.join(' · '))+'</details>':''):text(recorded.orientation)))
    +group('Desk','<strong>'+esc(desk.name)+' / '+esc(desk.branch)+'</strong>'+text(desk.state)
      +(decision?'<p><strong>'+esc(decision.chosenBy)+'</strong> · '+esc(decision.next)+'</p>'+text(decision.reason)+text(decision.stop&&'Stop or change course when '+decision.stop)+link(decision,'Decision record'):'')
      +(goal?text('Goal · '+goal.status+' · '+goal.text)+text(goal.reason)+text(goal.condition)+link(goal,'Goal revision'):'')
      +(desk.assignment?text(desk.assignment.owner+' · '+desk.assignment.text)+link(desk.assignment,'Assignment'):'')
      +(desk.returnPoint?text(desk.returnPoint.next)+link(desk.returnPoint,'Chair’s return point'):'')
      +(desk.unresolved?text(desk.unresolved.question)+text(desk.unresolved.condition)+link(desk.unresolved,'Unresolved thread'):'')
      +link(desk.sinceLastInput,desk.sinceLastInput && 'Since the last input · '+desk.sinceLastInput.kind)
      +(desk.drawerReturn?text(desk.drawerReturn.text??[desk.drawerReturn.opening,desk.drawerReturn.ending].join(' … '))+link(desk.drawerReturn,'Drawer return note'):'')
      +(desk.previousReply?text(desk.previousReply.text??[desk.previousReply.opening,desk.previousReply.ending].join(' … '))+link(desk.previousReply,'Earlier reply'):'')
      +link(desk.handoff,'Active handoff')+link(desk.afterHandoff,desk.afterHandoff && 'Since handoff · '+desk.afterHandoff.title)+(live?.pending?text('Prepared handoff · awaiting use')+link(live.pending,'Inspect preparation'):'')
      +(live?'<div class="return-actions">'+button('Open desk map','desk')+button('Set next move','decision')+'</div>':''))
    +group('Receipts',rows([link(receipts.artifact),link(receipts.original),link(receipts.lastEdit),link(receipts.check,receipts.check?.title+' · '+receipts.check?.status),
      checked?text(checked.file)+text('Tested revision · '+checked.tested)+text('Last saved by a chair · '+checked.lastRecordedEdit):'',
      ...(receipts.standing??[]).map(c=>link(c,c.status))])+(live?button('Browse receipts','browse'):''));
}

export function createWorkshopMap({api,state,context,command,openDialog,rosterFor}) {
  let desk,chair,view,live,filters={},offset=0,trail=[],epoch=0,recordId='';
  const header = () => {
    const roster=rosterFor(state(),desk);
    const saved=new Map([roster.desk,...roster.visitors].map(c=>[c.id,c.name]));
    for(const x of state().exchanges??[])if(x.chatId===desk.id && !saved.has(recordedChairId(x)))
      saved.set(recordedChairId(x),(x.speaker?.displayName||x.modelLabel||'Earlier model')+' · earlier seat');
    return '<label class="form-field">Chair<select data-workshop-chair>'+[...saved].map(([id,name])=>
      '<option value="'+esc(id)+'" '+(id===chair?'selected':'')+'>'+esc(name)+'</option>').join('')+
      '</select></label><div class="return-actions">'+([roster.desk,...roster.visitors].some(c=>c.id===chair)?button('Next map','next'):'')+button('Recorded input','records')+'</div>';
  };
  const search = () => '<form id="return-search-form" class="arrival-search"><label class="form-field">Search recorded sources<input name="query" value="'+esc(filters.query)+'"></label><button type="submit" class="quiet-button">Search</button></form>';
  const back = () => button('Back','back');
  const go = async (next,id='',remember=true,pageOffset,selectedFilters) => {
    if(remember && view)trail.push({view,id:recordId,offset,filters:{...filters}});
    if(pageOffset!==undefined)offset=pageOffset;
    else if(remember)offset=0;
    if(selectedFilters)filters=selectedFilters;
    view=next;recordId=id;const token=++epoch;
    const get=(extra={})=>api.returnMap({chatId:desk.id,chairId:chair,...extra});
    let content='',title='Return map';
    if(view==='next'||view==='desk'||view==='decision'){
      live=await get({view:'next'});
      if(live.blocked){if(token===epoch)openDialog(title,header()+text(live.blocked));return;}
      if(view==='next')content=header()+firstPage(live.page,live)+search();
      if(view==='desk'){
        title=live.page.sections.desk.name+' / '+live.page.sections.desk.branch;
        const {ownWork,task,memory,changes}=live.slots;
        content=back()+group('Current work',rows([link(live.slots.handoff,'Active handoff'),link(live.pending,'Prepared handoff'),...task.artifacts.routes.map(r=>link(r)),
          ...ownWork.threads.items.map(t=>link(t,t.title+' · '+t.status))]))+
          group('Drawer',rows([...ownWork.drawer.routes.map(r=>link(r)),link(ownWork.lastReply,'Previous reply')]))+
          (memory.enabled?group('Desk MEMORY',link(memory,'Read desk MEMORY')+rows(memory.selectedPassages.map(source=>link({source})))):'')+
          group('Changes since the last ordinary input',text(changes.sinceInput?'Since '+changes.sinceInput:'First visit')+
            rows(changes.items.map(r=>link(r,r.kind)))+text(changes.otherDeskChanges+' other desk changes'))+
          button('Browse receipts','browse');
      }
      if(view==='decision'){title='Set next move';content=decisionForm('branch')+button('Paste carried decision','paste');}
    }else if(view==='records'){
      const data=await get({view:'recorded',offset});
      content=header()+group('Recorded input',data.rows.length?rows(data.rows.map(r=>button(r.at+' · '+r.delivery,'record',r.id))):text('This chair has no saved input here yet.'))+
        (offset?button('Previous inputs','previous'):'')+(data.nextOffset!=null?button('More inputs','more'):'');
    }else if(view==='record'){
      const data=await get({view:'recorded',receipt:id});
      content=back()+text(data.at+' · '+data.model+' · '+data.delivery)+
        (data.page?.sections?firstPage(data.page,null,data):data.page?code(JSON.stringify(data.page.slots,null,2)):text('Open the saved input for the original messages.'))+
        button('Exact messages and roles','exact',data.inputId);
    }else if(view==='exact'){
      const data=await api.historyInput(id);title='Exact recorded input';
      content=back()+data.messages.map((m,i)=>'<details><summary>'+esc((i+1)+' · '+m.role)+'</summary>'+code(typeof m.content==='string'?m.content:JSON.stringify(m.content,null,2))+'</details>').join('');
    }else if(view==='source'){
      const data=await api.returnSource({chatId:desk.id,chairId:chair,source:id,offset});
      title=data.title;const decision=data.decision;
      content=back()+text(data.author+' · '+data.kind+' · '+data.at)+
        (decision?group('Chosen by '+esc(decision.chosenBy),text(decision.next)+text(decision.reason)+text(decision.stop&&'Stop or change course when '+decision.stop))+
          (decision.suggestion?group('Original suggestion',text(decision.origin||'Origin unknown')+text(decision.suggestion)):'')+text(decision.carriedFrom&&'Carried from '+decision.carriedFrom):'')+
        rows(data.standing.map(c=>text(c.status+' · '+c.reason)))+code(data.text)+rows(data.sources.map(source=>link({source})))+
        (offset?button('Previous passage','previous'):'')+(data.nextOffset!=null?button('Next passage','more'):'');
      if(data.kind==='project_source')content+=button('Open original','original',id);
      for(const edition of data.editions??[])content+=button(edition==='before'?'Before this edit':'After this edit',edition,id);
      if(data.testedOriginals?.length)content+=group('Tested originals',rows(data.testedOriginals.map(f=>button(f.path,f.edition??'original',f.source))));
    }else if(['original','before','after'].includes(view)){
      const data=await api.returnSource({chatId:desk.id,chairId:chair,source:id,offset,...(view==='original'?{original:'1'}:{edition:view})});
      title=view==='original'?'Selected original':view==='before'?'Before this edit':'After this edit';content=back()+text(data.revision)+code(data.text??(data.items??[]).map(i=>i.name).join('\n'))+
        (data.nextOffset!=null?button('Next passage','original-next',String(data.nextOffset)):'');
    }else{
      const data=await get({view:'sources',...filters,offset});
      content=back()+search()+'<form id="workshop-filters">'+field('Author','author',filters.author)+
        '<label class="form-field">Source type<select name="kind">'+['','receipt','project_check','project_edit','project_source','project_web','task','artifact','drawer','hat_note','memory','thread','goal','message','return_event'].map(k=>'<option value="'+k+'" '+(k===filters.kind?'selected':'')+'>'+esc(k||'All sources')+'</option>').join('')+
        '</select></label><label class="form-field">Date (UTC)<input type="date" name="date" value="'+esc(filters.date)+'"></label><button>Apply filters</button></form>'+
        text(data.total+' matching source revisions')+rows(data.rows.map(r=>link(r)+' <small>'+esc(r.author)+' · '+esc(r.kind)+' '+esc(r.standing.map(c=>c.status).join(', '))+'</small>'))+
        (offset?button('Previous sources','previous'):'')+(data.nextOffset!=null?button('Next sources','more'):'');
    }
    if(token===epoch)openDialog(title,'<div class="workshop-map">'+content+'</div>');
  };
  function decisionForm(scope,carried=null){
    const goalId=scope==='goal'?live.goalId:'',taskId=scope==='task'?live.taskId:'';
    const old=live.decisions.find(e=>e.detail.goalId===goalId&&e.detail.taskId===taskId);
    const previous=old?.detail??{}, v=carried??previous;
    const msgs=state().messages.filter(m=>m.chatId===desk.id);
    return back()+(carried&&old?text('Current decision in this scope · '+previous.next):'')+'<form id="workshop-decision" data-base="'+esc(old?.id)+'" data-origin="'+esc(v.carriedFrom)+'">'+
      '<label class="form-field">Applies to this chair in<select name="scope" data-workshop-scope>'+
      [['branch','This branch'],...(live.goalId?[['goal','This goal']]:[]),...(live.taskId?[['task','This assignment']]:[])].map(([k,n])=>'<option value="'+k+'" '+(k===scope?'selected':'')+'>'+n+'</option>').join('')+'</select></label>'+
      field('Chosen next move','next',v.next,true)+field('Why','reason',v.reason)+field('Stop or change course when','stop',v.stop)+
      '<details><summary>Attribution and source</summary>'+field('Suggested by','origin',v.origin)+field('Original suggestion','suggestion',v.suggestion,true)+
      '<label class="form-field">Source message ID<input name="messageId" list="workshop-messages" value="'+esc(v.messageId)+'"></label><datalist id="workshop-messages">'+
      msgs.slice(-24).reverse().map(m=>'<option value="'+esc(m.id)+'">'+esc(m.createdAt+' · '+(m.modelLabel??m.role)+' · '+m.content.slice(0,70))+'</option>').join('')+'</datalist></details>'+
      (old?'<label><input type="checkbox" name="retired" '+(previous.retired?'checked':'')+'> Retire this decision</label>':'')+
      '<div class="dialog-footer"><button class="primary-button">Save decision</button></div></form>'+
      (old?button('Copy decision to another branch','carry',old.id):'');
  }
  function reviewCarry(raw){
    let item;
    try{item=JSON.parse(raw);}catch{throw new Error('Paste the text from Copy decision to another branch.');}
    if(item?.format!=='branchline.workshop-decision/1'||!['from','branch','next','reason','stop','origin','suggestion'].every(k=>typeof item[k]==='string'&&item[k].length<=4000))
      throw new Error('Choose a saved Branchline decision.');
    const provenance=[item.branch,item.chair,item.scope,item.chosenBy,item.from].filter(v=>typeof v==='string'&&v).join(' · ');
    if(provenance.length>4000)throw new Error('This decision has an invalid source description.');
    openDialog('Review carried decision',text('From '+provenance)+decisionForm('branch',{...item,carriedFrom:provenance}));
  }
  return {
    async open(id){desk=context().chat;const r=rosterFor(state(),desk);chair=id??(r.speaker==='personal'?r.desk.id:r.selectedVisitorId)??r.desk.id;filters={};offset=0;trail=[];view='';await go('next');},
    async click(action,id){
      if(!action.startsWith('return-workshop-'))return false;
      const cmd=action.slice(16);
      if(cmd==='exchange'){
        const ex=state().exchanges.find(x=>x.id===id),record=state().handoffs?.records.find(r=>r.taskId===id&&r.kind==='context.to_model');
        if(!ex||!record)throw new Error('The exact input for this turn is unavailable.');
        desk=state().chats.find(c=>c.id===ex.chatId);chair=recordedChairId(ex);filters={};offset=0;
        trail=[{view:'records',id:'',offset:0,filters:{}}];
        await go('record',state().returnRecords?.supplies.find(s=>s.exchangeId===id)?.id??record.id,false);
      }else if(cmd==='back'){const last=trail.pop();if(last){offset=last.offset;filters=last.filters;await go(last.view,last.id,false);}else await this.open(chair);}
      else if(cmd==='more'||cmd==='previous'){offset=Math.max(0,offset+(cmd==='more'?1:-1)*(view==='source'?6000:12));await go(view,recordId,false);}
      else if(cmd==='original-next'){offset=Number(id);await go(view,recordId,false);}
      else if(cmd==='carry'){
        const event=live.decisions.find(e=>e.id===id);
        const payload={format:'branchline.workshop-decision/1',from:event.id,branch:desk.title,chair:live.page.sections.name.chair,
          scope:event.detail.taskId||event.detail.goalId||'This branch',chosenBy:event.author.name,
          next:event.detail.next,reason:event.detail.reason,stop:event.detail.stop,origin:event.detail.origin,suggestion:event.detail.suggestion};
        const raw=JSON.stringify(payload);
        try{await navigator.clipboard.writeText(raw);openDialog('Decision copied',text('In another branch, open Set next move and choose Paste carried decision.')+back());}
        catch{openDialog('Copy carried decision','<label class="form-field">Select and copy this text<textarea readonly>'+esc(raw)+'</textarea></label>'+back());}
      }else if(cmd==='paste'){
        let raw;try{raw=await navigator.clipboard.readText();}catch{}
        if(raw?.includes('branchline.workshop-decision/1'))reviewCarry(raw);
        else openDialog('Paste carried decision','<form id="workshop-carry"><label class="form-field">Paste copied decision<textarea name="record" required></textarea></label><button>Review decision</button></form>'+back());
      }else{
        await go(cmd==='hat'?'browse':cmd,id,true,0,cmd==='hat'?{kind:'hat_note'}:cmd==='browse'?{}:null);
      }
      return true;
    },
    async submit(form){
      if(!['return-search-form','workshop-filters','workshop-decision','workshop-carry'].includes(form.id))return false;
      const d=Object.fromEntries(new FormData(form));
      if(form.id==='workshop-carry'){reviewCarry(d.record);return true;}
      if(form.id==='workshop-decision'){
        await command('return.workshop.decision',{chatId:desk.id,chairId:chair,goalId:d.scope==='goal'?live.goalId:'',taskId:d.scope==='task'?live.taskId:'',
          base:form.dataset.base,next:d.next,reason:d.reason,stop:d.stop,origin:d.origin,suggestion:d.suggestion,messageId:d.messageId,retired:d.retired==='on',carriedFrom:form.dataset.origin},{renderNow:false});
        await go('next','',false);
      }else await go('browse','',view!=='browse',0,{...filters,...d});
      return true;
    },
    async change(target){
      if(target.hasAttribute('data-workshop-chair')){
        chair=target.value;offset=0;trail=[];filters={};const r=rosterFor(state(),desk);await go(view==='records'||![r.desk,...r.visitors].some(c=>c.id===chair)?'records':'next','',false);
      }else if(target.hasAttribute('data-workshop-scope')){
        const form=target.form,changed=[...form.querySelectorAll('textarea,input:not([type="checkbox"])')].some(el=>el.value!==el.defaultValue);
        const draft=changed||form.dataset.origin?{...Object.fromEntries(new FormData(form)),carriedFrom:form.dataset.origin}:null;
        openDialog('Set next move',decisionForm(target.value,draft)+button('Paste carried decision','paste'));
      }
    }
  };
}
