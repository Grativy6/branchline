import {win32 as paths} from 'node:path';
import {pcSettings, pcDestination, pcUnder, recordPcExposure} from './pc-permissions.mjs';
import {workSettings, workAllowed, workExposure} from './work-access.mjs';
import {digest} from './integrity.mjs';

const route = row => 'project:' + row.chatId + ':' + row.id;
const samePath = (a, b) => typeof a==='string' && typeof b==='string' && paths.normalize(a).toLowerCase() === paths.normalize(b).toLowerCase();
const sharedUploads=new WeakMap();
function uploadSelections(messages){
  let selected=sharedUploads.get(messages);
  if(selected)return selected;
  selected=new Set();
  for(const m of messages){
    if(m.role!=='user')continue;
    for(const match of m.content.matchAll(/(?:\[Selected source |Background source: [^\n]*? · )(project_[\w-]+) · (?:revision )?([a-f0-9]{64})/g))
      selected.add(m.chatId+':'+match[1]+':'+match[2]);
  }
  if(Object.isFrozen(messages))sharedUploads.set(messages,selected);
  return selected;
}

// Project records pin revisions. A check's completed receipt and its tested file list
// live in two records, and an edit retains its own independent after-image.
export function projectCatalogue(records) {
  const byId = new Map(records.map(row => [row.id, row]));
  const originals = new Map(),images=new Map();
  const originalKey = (r,identity,file,hash) => [r.chatId,identity,paths.normalize(file).toLowerCase(),hash].join('|');
  for (const r of records) if (r.kind==='source' && r.origin?.kind==='project_file' && typeof r.origin.path==='string' && !r.member)
    originals.set(originalKey(r,r.origin.folderIdentity,r.origin.path,r.original),r);
  for(const r of records)if(r.kind==='edit' && typeof r.path==='string')
    for(const edition of ['before','after'])if(r[edition])images.set(originalKey(r,r.folderIdentity,r.path,r[edition]),{source:route(r),edition});
  const bindings = new Map();
  const result = [];
  for (const row of records) {
    if (row.kind === 'binding') { bindings.set(row.rootId, row); continue; }
    if (!['check','edit','source','web','undo','assignment'].includes(row.kind)) continue;
    const start = byId.get(row.startId), edit = byId.get(row.editId);
    const folderId = row.folderId ?? row.origin?.folderId ?? edit?.folderId;
    const binding = bindings.get(row.rootId);
    const identity = row.folderIdentity ?? row.origin?.folderIdentity ?? edit?.folderIdentity
      ?? (folderId === binding?.folderId ? binding?.identity : null);
    const inputs = row.inputs ?? start?.inputs ?? [];
    if(!Array.isArray(inputs)||inputs.some(f=>typeof f?.path!=='string'||typeof f.sha256!=='string'))continue;
    const relative = row.path ?? row.origin?.path ?? edit?.path;
    const parents = [start, edit, byId.get(row.previous)].filter(Boolean).map(route);
    if (row.kind === 'web') parents.push('receipt:' + row.chatId + ':' + row.originalId);
    const title = row.name ?? relative ?? (row.kind === 'web' ? row.url : row.kind === 'assignment' ? 'Peer assignment' : 'Project change');
    const inputLinks=[];
    for(const input of inputs){
      const key=originalKey(row,identity,input.path,input.sha256),original=originals.get(key);
      const read=original?{source:route(original)}:images.get(key);
      if(read)inputLinks.push({path:input.path,sha256:input.sha256,...read});
    }
    result.push({kind:'project_' + row.kind, source:route(row), title, at:row.at,
      chatId:row.chatId, rootId:row.rootId, chairId:row.chairId, id:row.id,
      revision:row.after ?? row.material ?? row.original ?? row.id, status:row.status ?? (row.kind === 'web' ? (row.ok ? 'retrieved' : 'failed') : ''),
      author:row.author ?? (row.kind === 'web' ? 'Branchline' : 'Recorded project'), sources:[...parents,...inputLinks.filter(f=>!f.edition).map(f=>f.source)],
      record:row, project:{folderId,identity,relative,inputs,inputLinks}});
  }
  return result;
}

export function canReadProject(state, row, ctx) {
  if (row.chatId !== ctx.chat?.id || !ctx.model || !ctx.store) return false;
  const record = row.record, meta = row.project, pc = pcSettings(state), work = workSettings(state);
  if (record.kind === 'web')
    return true; // An explicit retry of a public page in this conversation.
  if (record.kind === 'assignment') return true;
  if (record.kind === 'source' && record.origin?.kind === 'selected_upload'){
    ctx.uploads??=uploadSelections(state.messages);
    return ctx.uploads.has(row.chatId+':'+row.id+':'+row.revision);
  }
  if (!pc?.read || pc.workspaceId !== ctx.store.workspaceId || pc.workspacePath !== ctx.store.dataDir) return false;
  const root = pc.roots.find(r => !r.frontDoor && r.id === meta.folderId && r.identity === meta.identity);
  if (!root?.destinations.some(d => digest(d) === digest(pcDestination(ctx.model)))) return false;
  const inspectable = relative => {
    const absolute = paths.resolve(root.path, relative || '.');
    return pcUnder(absolute, root.path) && !pc.denied.some(d => pcUnder(absolute,d.path)||pcUnder(d.path,absolute));
  };
  if ((meta.relative || !meta.inputs.length) && !inspectable(meta.relative)) return false;
  if (!meta.inputs.every(input => inspectable(input.path))) return false;
  if (record.kind !== 'check') return true;
  return work?.workspaceId === ctx.store.workspaceId && work.workspacePath === ctx.store.dataDir && workAllowed(state,ctx.model)
    && samePath(record.cwd, root.path);
}

export function recordProjectDisclosure(state, rows, chatId, taskId) {
  for (const row of rows) {
    const meta = row.project, root = pcSettings(state)?.roots.find(r => r.id === meta.folderId && r.identity === meta.identity);
    if (!root) continue;
    const sources = meta.inputs.map(input => ({rootPath:root.path, rootIdentity:root.identity, path:paths.resolve(root.path,input.path)}));
    recordPcExposure(state,{chatId,taskId,root,path:paths.resolve(root.path,meta.relative || meta.inputs[0]?.path || '.'),sources});
    if (row.record.kind === 'check') workExposure(state,{chatId,taskId,settingsId:workSettings(state).id,kind:'command'});
  }
}

export function projectDetails(state, row) {
  const r = row.record;
  if (r.kind === 'check') {
    const result = state.workAccess?.artifacts.find(a => a.id === r.artifactId);
    return {name:r.name, status:r.status, author:row.author, taskId:r.taskId, recorded:r.at, exitCode:r.exitCode,
      inputsChangedDuringRun:r.inputsChanged, testedInputs:row.project.inputs, savedOriginals:row.project.inputLinks,
      output:result?.text ?? r.problem ?? null, references:row.sources};
  }
  if (r.kind === 'edit') return {file:r.path,author:r.author,taskId:r.taskId,before:r.before,after:r.after,created:r.created,at:r.at,
    read:{tool:'read_return_source',source:row.source,edition:'after',offset:0}};
  if (r.kind === 'source') return {name:r.name,original:r.original,revision:row.revision,bytes:r.bytes,member:r.member,
    open:{tool:'read_desk_record',id:r.id,revision:row.revision,offset:0},at:r.at};
  return r;
}
