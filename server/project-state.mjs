import crypto from 'node:crypto';
import {digest} from './integrity.mjs';

const hashPattern = /^[a-f0-9]{64}$/;
export const projectId = () => 'project_' + crypto.randomUUID();
export const projectHash = value => hashPattern.test(value ?? '');
export function projectChat(state, chatId) {
  const chat = state.chats.find(c => c.id === chatId && !c.archivedAt);
  if (!chat) throw new Error('Choose an active conversation.');
  return chat;
}
export function projectRows(state, chatId, kind) {
  const rootId = projectChat(state, chatId).rootId;
  return (state.projectWork?.records ?? []).filter(r => r.rootId === rootId && (!kind || r.kind === kind));
}
export function projectRecord(state, chatId, kind, data) {
  const chat=state.chats.find(c=>c.id===chatId);
  if(!chat)throw new Error('The project conversation is unavailable.');
  const rootId=chat.rootId;
  const row = {id:projectId(), rootId, chatId, at:new Date().toISOString(), kind, ...data};
  (state.projectWork ??= {version:1,records:[]}).records.push(row);
  return row;
}
export function validateProjectWork(state) {
  if (!state.projectWork) return;
  const {version,records} = state.projectWork;
  if (version !== 1 || !Array.isArray(records)) throw new Error('Invalid project history.');
  const ids = new Set(), chats = new Map(state.chats.map(c=>[c.id,c.rootId]));
  for (const row of records) {
    if (!/^project_[a-z0-9-]{36}$/.test(row.id) || ids.has(row.id) || chats.get(row.chatId)!==row.rootId ||
        !['binding','source','check','edit','undo','web','git','assignment'].includes(row.kind) || !Number.isFinite(Date.parse(row.at)))
      throw new Error('Invalid project record.');
    ids.add(row.id);
    if (row.kind==='source' && (!projectHash(row.original) || (row.material && !projectHash(row.material)))) throw new Error('Invalid project source.');
    if (row.kind==='edit' && (!/^[a-f0-9]{32}$/.test(row.operationId) || !projectHash(row.after) || (row.before && !projectHash(row.before)))) throw new Error('Invalid project revision.');
  }
}
export function preserveProjectWork(before, after) {
  const a=before.projectWork?.records ?? [], b=after.projectWork?.records ?? [];
  if (a.length>b.length || a.some((r,i)=>r!==b[i] && digest(r)!==digest(b[i]))) throw new Error('A project receipt was rewritten.');
}
export function projectFiles(state) {
  const files=new Set();
  for (const row of state.projectWork?.records ?? []) {
    if (row.kind==='source') for (const sha of [row.original,row.material]) if (sha && projectHash(sha)) files.add('project-objects/'+sha);
    if (row.kind==='edit' && /^[a-f0-9]{32}$/.test(row.operationId)) {
      files.add('pc-recovery/'+row.operationId+'.after');
      if (row.before) files.add('pc-recovery/'+row.operationId+'.original');
    }
  }
  return [...files].sort();
}
export const validProjectFile = name => /^(project-objects\/[a-f0-9]{64}|pc-recovery\/[a-f0-9]{32}\.(original|after))$/.test(name);
