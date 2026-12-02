import {chairRoster,chairView,recordedChairId} from '../public/chair-roster.js';
import {harnessSnapshot} from './harnesses.mjs';
import {workshopView,readReturnSource,resolveReturnSource,searchReturnSources,chairSourceOptions,assertReturnDisclosure} from './return-map.mjs';
import {workshopInput,deliveryState} from './workshop-arrival.mjs';
import {HAT_OPENING} from '../public/hats.js';

export async function returnInspection(store, url, projects) {
  const s=store.state,p=Object.fromEntries(url.searchParams),chat=s.chats.find(c=>c.id===p.chatId);
  if(!chat)throw new Error('Conversation not found.');
  if(url.pathname==='/api/return-source' && !p.chairId)
    return readReturnSource(s,chat.id,null,{source:p.source,offset:Number(p.offset??0)},{human:true,store});
  const roster=chairRoster(s,chat),chair=p.chairId?[roster.desk,...roster.visitors].find(c=>c.id===p.chairId):roster.desk;
  const historical=s.exchanges.findLast(ex=>ex.chatId===chat.id && recordedChairId(ex)===p.chairId);
  if(!chair && !(p.view==='recorded' && historical))throw new Error('That chair is no longer seated here. Its saved inputs are under Recorded input.');
  const selectedChair=chair??historical.speaker?.chairSnapshot??{id:p.chairId};
  const seat=chair===roster.desk?'personal':'visiting',model=s.models.find(m=>m.id===selectedChair.modelId);
  const selection={chairId:selectedChair.id,chairSnapshot:selectedChair,seat,modelId:model?.id,
    generationId:s.personalParticipants?.find(person=>person.id===selectedChair.personalId)?.currentGenerationId};
  const options=chairSourceOptions(s,store,model);
  if(model && p.view!=='recorded'){
    try{assertReturnDisclosure(s,chat.id,model,selection,store.workspaceId,store.dataDir);}
    catch(error){if(url.pathname==='/api/return-source'||p.view==='sources')throw error;return {blocked:error.message};}
  }
  if(url.pathname==='/api/return-source'){
    const args={source:p.source,offset:Number(p.offset??0)};
    if(p.original!=='1'&&!p.edition)return readReturnSource(s,chat.id,selection,args,options);
    const row=resolveReturnSource(s,chat.id,selection,p.source,options);
    if(!p.edition && row.kind!=='project_source')throw new Error('Choose a saved original.');
    const page=p.edition?await projects.editPassage(row,p.edition,args.offset):await projects.sources.page(chat.id,row.id,args.offset);
    const now=store.state,rosterNow=chairRoster(now,now.chats.find(c=>c.id===chat.id)),current=[rosterNow.desk,...rosterNow.visitors].find(c=>c.id===chair.id);
    if(!current||current.modelId!==model?.id)throw new Error('The selected chair changed. Reopen the source.');
    resolveReturnSource(now,chat.id,{...selection,chairSnapshot:current},p.source,chairSourceOptions(now,store,now.models.find(m=>m.id===current.modelId)));
    return page;
  }
  const offset=Number(p.offset??0);
  if(!Number.isSafeInteger(offset)||offset<0)throw new Error('Choose a valid page.');
  if(p.view==='sources')return searchReturnSources(s,chat.id,selection,{...p,offset},false,options);
  if(p.view==='recorded'){
    const supplies=new Map((s.returnRecords?.supplies??[]).filter(r=>r.chatId===chat.id&&r.chairId===selectedChair.id).map(r=>[r.exchangeId,r]));
    const exchanges=new Map(s.exchanges.filter(ex=>ex.chatId===chat.id&&recordedChairId(ex)===selectedChair.id).map(ex=>[ex.id,ex]));
    const receipts=(s.handoffs?.records??[]).filter(r=>r.kind==='context.to_model'&&exchanges.has(r.taskId)).reverse()
      .map(r=>supplies.get(r.taskId)??{id:r.id,exchangeId:r.taskId,handoffRecordId:r.id,at:r.at});
    const summaries=receipts.slice(offset,offset+12).map(r=>({id:r.id,at:r.at,exchangeId:r.exchangeId,delivery:deliveryState(s,exchanges.get(r.exchangeId))}));
    if(!p.receipt)return {rows:summaries,total:receipts.length,nextOffset:offset+12<receipts.length?offset+12:null};
    const receipt=receipts.find(r=>r.id===p.receipt);
    if(!receipt)throw new Error('This input belongs to a different chair or conversation.');
    const record=s.handoffs?.records.find(r=>r.id===receipt.handoffRecordId&&r.taskId===receipt.exchangeId&&r.kind==='context.to_model');
    if(!record)throw new Error('The saved input record is unavailable.');
    const value=record.detail.inputMessages,messages=Array.isArray(value)?value:store.inputs.read(value);
    const exchange=exchanges.get(receipt.exchangeId),page=workshopInput(messages,receipt);
    const doorway=messages[receipt.messageIndex+1],coat=exchange.harness;
    const hatIntro=page?.sections?.name.hat && doorway?.role==='user' && doorway.content?.startsWith(HAT_OPENING+'\n\n')?doorway.content:null;
    const orientation=coat && page?.sections?.orientation.hash===coat.hash && (!coat.preset.instructions ||
      messages.some(m=>m.role==='system'&&m.content.includes('[Coat: '+coat.preset.name+']\n'+coat.preset.instructions)))?coat.preset.instructions:null;
    return {page,hatIntro,orientation,delivery:deliveryState(s,exchange),at:receipt.at,
      exchangeId:receipt.exchangeId,inputId:record.id,model:exchange.modelLabel,roles:messages.map(m=>m.role)};
  }
  const coat=harnessSnapshot(chairView(s,chat.id,chair.id),chat.id,seat);
  const {page,map,hatIntro}=workshopView(s,chat.id,selection,{...options,coat});
  const decisions=new Map();
  for(const ev of s.returnRecords?.events??[])if(ev.kind==='workshop.decision'&&ev.chatId===chat.id&&ev.detail.chairId===chair.id)
    decisions.set(ev.detail.taskId||ev.detail.goalId||'branch',ev);
  const pending=s.contextCarry?.records.find(r=>r.id===s.contextCarry?.ready?.[chat.id]&&r.id!==s.contextCarry?.active?.[chat.id]);
  return {page,slots:map.slots,standing:map.standing,hatIntro,orientation:coat.preset.instructions,pockets:coat.preset.pockets?.selected?.map(p=>p.tool)??[],
    ...(!p.view?{map,search:searchReturnSources(s,chat.id,selection,{query:p.query??'',offset},false,options)}:{}),
    pending:pending?{source:'handoff:'+chat.id+':'+pending.id,at:pending.createdAt}:null,
    decisions:[...decisions.values()],
    goalId:s.deskWork?.goals?.findLast(g=>g.chatId===chat.id)?.id??'',taskId:map.slots.task.source?.split(':').at(-1)??''};
}
