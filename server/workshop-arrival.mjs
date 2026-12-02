import {chairView} from '../public/chair-roster.js';
import {hatHead,activeThreads,threadHead} from '../public/hats.js';
import {harnessSnapshot} from './harnesses.mjs';
import {currentGoal, goalRevision, goalState, goalEvents, latestGoalReport} from './desk-goals.mjs';
import {selectedContext, contextAllowed} from './personal-context.mjs';
import {digest} from './integrity.mjs';

export const ARRIVAL_PROFILE = 'branchline.workshop-arrival/1';
export const ARRIVAL_MARKER = '[Workshop arrival map · Branchline records]';
const compact = (text,limit=360) => text && text.length > limit ? text.slice(0,limit-1) + '…' : text;
const ref = (row) => row && {source:row.source,title:compact(row.title,120),revision:row.revision || undefined,status:row.status || undefined};
const eventRoute = event => 'return_event:' + event.id;
const sectionNames = ['name','orientation','desk','receipts'];

export function arrivalPage(state, ctx, selection, map, project, options={}) {
  const {chat,root,chair,hat,model} = ctx, {slots} = map;
  const view = chairView(state,chat.id,chair?.id);
  const seat = selection?.seat ?? (chat.seating?.desk.id === chair?.id ? 'personal' : 'visiting');
  const coat = options.coat ?? harnessSnapshot(view,chat.id,seat);
  const personal = options.personal === false ? null : selectedContext(view,chat.id,seat);
  const current = state.deskWork?.tasks.find(t => slots.task.source === 'task:' + chat.id + ':' + t.id);
  const goal = current?.goalId ? state.deskWork.goals.find(g=>g.id===current.goalId)
    : options.goalId === null || (current && !current.goalId) ? null : currentGoal(state,chat.id);
  const goalChange = goal && goalEvents(state,goal.id).findLast(e=>e.kind==='goal.state');
  const report = goal && latestGoalReport(state,goal.id,chair?.id);
  const events = state.returnRecords?.events ?? [];
  const decisions = events.filter(e=>e.kind==='workshop.decision' && e.chatId===chat.id && e.detail.chairId===chair?.id
    && (!e.detail.goalId || e.detail.goalId===goal?.id) && (!e.detail.taskId || e.detail.taskId===current?.id));
  const byScope = new Map();
  for(const event of decisions) byScope.set(event.detail.taskId || event.detail.goalId || 'branch',event);
  const chosen = [current?.id,goal?.id,'branch'].map(scope=>byScope.get(scope)).find(e=>e && !e.detail.retired);
  const open=activeThreads(state,chat.id);
  const relevant=open.findLast(t=>[...threadHead(t).sources,...threadHead(t).watch].some(r=>r===slots.task.source||r===slots.task.goal))
    ?? open.findLast(t=>t.ownerChairId===chair?.id)
    ?? (open.length===1 && !open[0].ownerChairId?open[0]:null);
  const thread=relevant && threadHead(relevant);
  const desk = {name:root?.name,branch:chat.title};
  if (current) desk.assignment = {owner:chair.name,text:compact(current.content),source:slots.task.source};
  if (goal) desk.goal = {text:compact(goalRevision(goal).text),status:goalState(state,goal.id),
    condition:compact(goalRevision(goal).criteria),reason:compact(goalChange?.detail.reason),
    source:'goal:' + chat.id + ':' + goal.id + ':' + goalRevision(goal).id};
  if (chosen) desk.decision = {chosenBy:chosen.author.name,next:chosen.detail.next,reason:chosen.detail.reason || undefined,
    stop:chosen.detail.stop || undefined,source:eventRoute(chosen)};
  else if (report && report.detail.goalRevisionId===goalRevision(goal).id)
    desk.returnPoint = {owner:chair.name,next:compact(report.detail.next_step),observed:report.detail.status,source:'desk_event:'+chat.id+':'+report.id};
  if (thread) desk.unresolved = {question:compact(thread.question||thread.title),condition:compact(thread.criterion),source:'thread:'+chat.id+':'+relevant.id+':'+thread.id};
  const changed=slots.changes.items.findLast(e=>/^(artifact\.|chair\.message|goal\.(state|assignment)|thread\.|source\.corrected|hat\.note)/.test(e.kind));
  if(slots.changes.sinceInput && changed)desk.sinceLastInput={kind:changed.kind,at:changed.at,source:changed.source};
  if (slots.handoff) {
    desk.handoff={source:slots.handoff.source,activeSince:slots.handoff.at};
    const chairNote=slots.ownWork.drawer.returnNote,reply=slots.ownWork.lastReply;
    if(chairNote)desk.drawerReturn=chairNote;
    if(reply)desk.previousReply=reply;
  }
  if (!desk.assignment && !desk.goal && !desk.decision && !desk.unresolved && !desk.handoff) desk.state = 'Ready for conversation';
  if (slots.handoff && project.length) {
    const changed=project.findLast(row=>row.at>slots.handoff.at);
    if(changed)desk.afterHandoff={at:changed.at,...ref(changed)};
  }
  desk.open={tool:'read_return_map',query:'',offset:0};
  const latestEdit = project.findLast(r=>r.kind==='project_edit'), check = project.findLast(r=>r.kind==='project_check');
  const receipts = {};
  if (latestEdit) receipts.lastEdit = ref(latestEdit);
  if (check) {
    receipts.check = ref(check);
    const tested = latestEdit && check.project.inputs.find(f=>f.path.toLowerCase()===latestEdit.record.path.toLowerCase());
    if (tested && tested.sha256 !== latestEdit.record.after)
      receipts.fileRevisions = {file:latestEdit.record.path,tested:tested.sha256,lastRecordedEdit:latestEdit.record.after};
  }
  const artifact = slots.task.artifacts.routes.at(-1);
  if (artifact) receipts.artifact = ref(artifact);
  const selectedSource=project.findLast(r=>r.kind==='project_source');
  if(selectedSource)receipts.original=ref(selectedSource);
  if (map.standing.count) receipts.standing = map.standing.items.map(c=>({source:c.source,status:c.status}));
  receipts.browse = {tool:'read_return_map',query:'',offset:0};
  const head = hatHead(hat);
  const name = {chair:chair?.name ?? selection?.displayName ?? 'Desk Model'};
  if (head) name.hat = {name:slots.hat.name,revision:head.id,source:slots.hat.source,history:{tool:'read_return_map',kind:'hat_note',query:'',offset:0}};
  if (personal && model && contextAllowed(state,personal.profileId,model)) name.personalContinuity = {name:personal.view.name,revision:personal.view.revision,profileId:personal.profileId};
  name.model = model?.name ?? selection?.modelSnapshot?.name;
  if (selection?.generationId) name.generation = selection.generationId;
  return {profile:ARRIVAL_PROFILE,sections:{name,orientation:{coat:coat.preset.name,ref:coat.ref,
    instructionRole:'system',hash:coat.hash},desk,receipts},sinceInput:slots.changes.sinceInput,positions:map.positions};
}

export function workshopInput(messages, receipt) {
  if (!receipt) return null;
  const index = receipt.messageIndex;
  const message = Number.isInteger(index) ? messages[index] : messages.find(m=>typeof m.content==='string' && m.content.startsWith('[Return map:'));
  if (typeof message?.content !== 'string') return null;
  try {
    const page = JSON.parse(message.content.slice(message.content.indexOf('\n')+1));
    if (digest(page)!==receipt.mapHash) return null;
    if (page.profile===ARRIVAL_PROFILE && sectionNames.every(key=>page.sections?.[key])) return page;
    return page.slots ? page : null;
  } catch { return null; }
}

export function deliveryState(state, exchange) {
  const result = state.handoffs?.records.findLast(r=>r.taskId===exchange.id && r.kind==='model.to_record');
  if (result?.detail.dispatched === true) return 'Dispatched · ' + exchange.status;
  if (result?.detail.dispatched === false) return 'Prepared · dispatch did not occur';
  return 'Prepared · ' + exchange.status + ' · dispatch unconfirmed';
}
