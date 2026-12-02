import {spawn} from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import {projectRows} from './project-state.mjs';
import {digest} from './integrity.mjs';

const need=(ok,msg)=>{if(!ok)throw new Error(msg);};
const repoName=value=>{need(typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(value)&&!value.endsWith('/.')&&!value.endsWith('/..'),'Use a GitHub owner/repository.');return value;};
const branchName=value=>{need(typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(value)&&!value.includes('..')&&!value.includes('//')&&!value.endsWith('/')&&!value.endsWith('.lock')&&!value.split('/').some(p=>p.startsWith('.')),'Choose an ordinary branch name.');return value;};
function fromRemote(remote){
  const m=remote.trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:)([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/i);
  return m?repoName(m[1]):null;
}
const cleanError=s=>String(s).replace(/(https?:\/\/)[^/\s@]+@/gi,'$1[redacted]@').replace(/(?:gh[pousr]_|github_pat_)[\w-]+/g,'[redacted]');
function exec(program,args,cwd,body=''){
  const env={...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never',GH_PROMPT_DISABLED:'1',GH_PAGER:'',GH_HOST:'github.com',GIT_PAGER:'cat',LC_ALL:'C'};
  for(const k of Object.keys(env))if(/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG(_COUNT|_KEY_\d+|_VALUE_\d+)?)$/i.test(k))delete env[k];
  if(program==='git')args=['-c','core.hooksPath=NUL','-c','core.fsmonitor=false','-c','submodule.recurse=false','-c','protocol.file.allow=never',...args];
  return new Promise((resolve,reject)=>{
    const p=spawn(program,args,{cwd,env,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});let out='',err='',truncated=false;
    const collect=(old,chunk)=>{const s=old+chunk;if(s.length>400000){truncated=true;return s.slice(0,400000);}return s;};
    const hash=crypto.createHash('sha256');p.stdout.setEncoding('utf8');p.stderr.setEncoding('utf8');
    p.stdout.on('data',c=>{hash.update(c);out=collect(out,c);});p.stderr.on('data',c=>{err=collect(err,c);});
    p.once('error',e=>reject(new Error(e.code==='ENOENT'?'Install '+(program==='git'?'Git for Windows':'GitHub CLI and sign in with gh auth login')+' to use this action.':e.message)));
    p.once('close',code=>{if(code!==0)reject(new Error(cleanError(err.trim()||out.trim()||'Git action failed.').slice(0,1500)));else resolve({text:out.trimEnd(),truncated,sha256:hash.digest('hex')});});p.stdin.on('error',()=>{});p.stdin.end(body);
  });
}
const locks=new Set();
export async function projectGit(projects,input){
  const {chatId,action}=input;const binding=projects.folder(chatId);need(binding,'Open a project folder.');
  const cwd=binding.root.path;await projects.pc.native({mode:'inspect',path:cwd,directory:true}).then(s=>need(s.identity===binding.root.identity,'The project folder changed.'));
  const remoteExec=projects.gitTransport??exec;
  const git=async(...args)=>(await exec('git',args,cwd)).text;
  async function inspect(){
    let top;
    try{top=await git('rev-parse','--show-toplevel');}catch(e){if(/not a git repository/i.test(e.message))return {repository:null,initialized:false};throw e;}
    need(path.resolve(top).toLowerCase()===path.resolve(cwd).toLowerCase(),'Select the repository root itself.');
    const branch=await git('branch','--show-current'),head=await git('rev-parse','--verify','HEAD').catch(()=>null);
    const repo=fromRemote(await git('remote','get-url','origin').catch(()=>''));
    const changes=await git('status','--short','--untracked-files=all');
    const rows=await exec('git',['status','--porcelain=v1','-z','--no-renames','--untracked-files=all'],cwd);
    need(!rows.truncated,'Choose a smaller working change to review.');
    const paths=rows.text.split('\0').filter(Boolean).map(row=>({status:row.slice(0,2),file:row.slice(3)}));
    const staged=await exec('git',['diff','--cached','--no-ext-diff','--no-textconv','--','.'],cwd);
    const index=await exec('git',['ls-files','--stage','-z'],cwd);
    const pushRepository=fromRemote(await git('remote','get-url','--push','origin').catch(()=>''));
    const diff=await exec('git',['diff','--no-ext-diff','--no-textconv',...(head?['HEAD']:[]),'--','.'],cwd);
    return {initialized:true,repository:repo,pushRepository,branch,head,changes,paths,staged:staged.text,stagedRevision:index.sha256,stagedTruncated:staged.truncated,diff:diff.text,truncated:diff.truncated,branches:(await git('branch','--format=%(refname:short)')).split('\n').filter(Boolean)};
  }
  if(action==='inspect')return inspect();
  if(action==='account')return {login:(await remoteExec('gh',['api','user','--jq','.login'],cwd)).text};
  need(typeof input.requestId==='string'&&/^[\w-]{12,100}$/.test(input.requestId),'Choose an explicit Git action.');
  need(!locks.has(cwd),'Another Git action is running for this project.');
  const already=projectRows(projects.store.state,chatId,'git').findLast(r=>r.requestId===input.requestId);
  if(already)return already;
  locks.add(cwd);
  try{
    const state=await inspect(),repo=repoName(input.repository);
    if(action!=='clone')need(state.initialized&&state.repository?.toLowerCase()===repo.toLowerCase(),'The selected project must match this GitHub origin.');
    if(!['clone','switch','new-branch','stage','commit','push','claim','submit'].includes(action))throw new Error('Unknown repository action.');
    need(binding.settings.write&&binding.root.write,'Enable project writes before using repository actions.');
    if(action!=='clone')need(input.head===state.head&&input.currentBranch===state.branch,'The working branch or commit changed. Review the project again.');
    let args,program='git',body='';
    if(action==='clone'){need(!state.initialized,'Choose an empty folder.');args=['clone','--no-recurse-submodules','--','https://github.com/'+repo+'.git','.'];}
    if(action==='switch'||action==='new-branch'){need(!state.changes||action==='new-branch','Commit or set aside local changes before switching branch.');args=['switch',...(action==='new-branch'?['-c']:[]),branchName(input.branch)];}
    if(action==='stage'){
      const inputs=await projects.revision(chatId);need(input.revision===digest(inputs),'Project files changed since review.');
      need(Array.isArray(input.files)&&input.files.length&&input.files.length<=150,'Select files for this commit.');
      for(const file of input.files){
        need(typeof file==='string'&&state.paths.some(x=>x.file===file)&&!file.startsWith('-'),'Select current changes from the review.');
        const permitted=projects.request(chatId,'fingerprint',file);
        const absolute=path.resolve(cwd,file).toLowerCase();
        need(!permitted.denied.some(d=>absolute===d.path.toLowerCase()||absolute.startsWith(d.path.toLowerCase()+'\\')),'This path is excluded.');
        need(inputs.some(f=>f.path.replaceAll('\\','/')===file)||state.paths.some(x=>x.file===file&&x.status.includes('D')),'This file is outside the reviewed source revision.');
      }
      args=['--literal-pathspecs','add','--',...input.files];
    }
    if(action==='commit'){need(typeof input.title==='string'&&input.title.trim()&&input.title.length<=200&&state.staged&&input.stagedRevision===state.stagedRevision,'Review the current staged diff and enter a commit message.');args=['commit','-m',input.title];}
    if(action==='push'){need(state.pushRepository?.toLowerCase()===repo.toLowerCase(),'The push destination differs from the selected repository.');need(state.head&&state.branch,'Choose a local branch and commit.');args=['push','origin',state.head+':refs/heads/'+branchName(state.branch)];}
    if(action==='claim'||action==='submit'){
      need(typeof input.body==='string'&&input.body.trim()&&input.body.length<=24000,'Enter the text to submit.');
      program='gh';body=input.body;const target=repoName(input.targetRepository||repo);
      if(action==='claim'){need(Number.isSafeInteger(input.issue)&&input.issue>0,'Choose a GitHub issue number.');args=['issue','comment',String(input.issue),'--repo',target,'--body-file','-'];}
      else{need(typeof input.title==='string'&&input.title.trim()&&input.title.length<=200&&state.branch&&(target.toLowerCase()!==repo.toLowerCase()||input.base!==state.branch),'Choose distinct head and base branches and a title.');const remote=(await remoteExec('git',['ls-remote','--heads','origin','refs/heads/'+branchName(state.branch)],cwd)).text;need(remote.split(/\s+/)[0]===state.head,'Push the reviewed commit before submitting.');args=['pr','create','--repo',target,'--base',branchName(input.base),'--head',target.toLowerCase()===repo.toLowerCase()?state.branch:repo.split('/')[0]+':'+state.branch,'--title',input.title,'--body-file','-'];}
    }
    const trail={action,repository:repo,targetRepository:input.targetRepository||repo,branch:state.branch??input.branch??null,head:state.head??null,requestId:input.requestId,folderId:binding.root.id};
    await projects.record(chatId,'git',{...trail,status:'requested'});
    try{
      if(action==='commit')need((await exec('git',['ls-files','--stage','-z'],cwd)).sha256===input.stagedRevision,'Staged files changed before commit.');
      const execute=program==='gh'||action==='push'||action==='clone'?remoteExec:exec;
      const completed=await execute(program,args,cwd,body);
      return await projects.record(chatId,'git',{...trail,status:'completed',result:cleanError(completed.text).slice(-1200)});
    }catch(e){await projects.record(chatId,'git',{...trail,status:'check remote or working tree',result:cleanError(e.message).slice(0,1500)});throw e;}
  }finally{locks.delete(cwd);}
}
export async function gitReview(projects,chatId){
  const result=await projectGit(projects,{action:'inspect',chatId});
  if(result.initialized){const files=await projects.revision(chatId);result.revision=digest(files);result.files=files.map(f=>f.path.replaceAll('\\','/'));result.changedFiles=result.paths.filter(r=>r.status.includes('D')||result.files.includes(r.file)).map(r=>r.file);
    for(const item of result.paths.filter(r=>r.status==='??'&&result.files.includes(r.file))){
      if(result.diff.length>400000){result.truncated=true;break;}
      let sample;try{sample=await projects.pc.native(projects.request(chatId,'read',item.file,{offset:0}));}catch{}
      result.diff+='\n+++ '+item.file+'\n'+(sample?sample.text.split('\n').map(l=>'+'+l).join('\n')+(sample.nextOffset!=null?'\n[More in Files]':''):'[Binary or large file · see exact revision]');
    }}
  return result;
}
