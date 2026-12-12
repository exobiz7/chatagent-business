import {promises as fs,constants as C} from 'node:fs';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {dirname,isAbsolute,resolve} from 'node:path';
import {homedir} from 'node:os';
import {authorizeProjectTool} from '../../../business-core.mjs';
import {assertNodeLocalPathShape,getRuntimePlatform} from '../runtime-platform.mjs';

const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const PROJECT=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA=/^[a-f0-9]{64}$/;
const PROFILES=new Set(['READ_ONLY','SAFE','STANDARD']);
const DEVICE=/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3]|CONIN\$|CONOUT\$|CLOCK\$)(?:\.|$)/i;
const OPS=Object.freeze({listDirectory:'list_directory',getPathInfo:'stat_path',readFile:'read_file',getFileHash:'hash_file'});
export const FILE_READ_LIMITS=Object.freeze({readBytes:65536,listPage:250,directoryEntries:4096,
  hashBytes:64*1024*1024,headerBytes:1024*1024,helperBytes:16*1024*1024,timeoutMs:10000});

function relative(value,{root=false}={}){
  if(typeof value!=='string'||value.length>4096||/[\x00-\x1f\x7f\\]/.test(value))fail('BUSINESS_RELATIVE_PATH_INVALID');
  if(value===''&&root)return value;
  const parts=value.split('/');
  if(parts.some(x=>x.toLowerCase()==='.git'))fail('BUSINESS_GIT_PATH_DENIED');
  if(!value||parts.some(x=>!x||x==='.'||x==='..'||/[<>:"|?*]/.test(x)||/[. ]$/.test(x)||DEVICE.test(x)))
    fail('BUSINESS_RELATIVE_PATH_INVALID');
  return value;
}
function input(value,keys,{root=false}={}){
  if(!record(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('BUSINESS_FILE_READ_INPUT_INVALID');
  if(typeof value.projectId!=='string'||!PROJECT.test(value.projectId))fail('BUSINESS_PROJECT_ID_INVALID');
  return {...value,relativePath:relative(value.relativePath===undefined&&root?'':value.relativePath,{root})};
}
function bounded(value,min,max,code){if(!Number.isSafeInteger(value)||value<min||value>max)fail(code);return value;}
function identity(st){return [st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].map(String).join(':');}

// The helper is an explicit, trusted installation input, never a tool argument.
// Hash checks do not replace the pending Windows installer/DACL boundary. This
// independent adapter is deliberately not wired into product runtime readiness.
async function verifyHelper(binary,expected,platform){
  let handle;
  try{
    if(await fs.realpath(binary)!==binary||await fs.realpath(dirname(binary))!==dirname(binary))
      fail('BUSINESS_FILE_READ_HELPER_UNSAFE');
    const parent=await fs.lstat(dirname(binary));
    if(!parent.isDirectory()||parent.isSymbolicLink())fail('BUSINESS_FILE_READ_HELPER_UNSAFE');
    if(platform!=='windows'&&((parent.mode&0o077)!==0||parent.uid!==process.getuid()))
      fail('BUSINESS_FILE_READ_HELPER_UNSAFE');
    handle=await fs.open(binary,C.O_RDONLY|(platform==='windows'?0:C.O_NOFOLLOW));
    const before=await handle.stat();
    if(!before.isFile()||before.nlink!==1||before.size>FILE_READ_LIMITS.helperBytes||
      (platform!=='windows'&&(before.uid!==process.getuid()||(before.mode&0o022)!==0||(before.mode&0o100)===0)))
      fail('BUSINESS_FILE_READ_HELPER_UNSAFE');
    const digest=createHash('sha256').update(await handle.readFile()).digest('hex');
    if(identity(before)!==identity(await handle.stat())||digest!==expected)fail('BUSINESS_FILE_READ_HELPER_HASH_MISMATCH');
    await fs.access(binary,C.X_OK);
  }catch(error){
    if(/^BUSINESS_[A-Z_]+$/.test(error?.message??''))throw error;
    fail('BUSINESS_FILE_READ_HELPER_UNAVAILABLE');
  }finally{if(handle)await handle.close();}
}

function header(value,operation,platform){
  if(!record(value)||value.version!==1||value.operation!==operation)fail('BUSINESS_FILE_READ_PROTOCOL_INVALID');
  if(operation==='list'){
    if(!Array.isArray(value.entries)||value.entries.length>FILE_READ_LIMITS.directoryEntries)
      fail('BUSINESS_FILE_READ_PROTOCOL_INVALID');
    for(const entry of value.entries){
      if(!record(entry)||typeof entry.name!=='string'||!entry.name||entry.name==='.'||entry.name==='..'||
        entry.name.includes('/')||entry.name.includes('\0')||!['file','directory','symlink','other'].includes(entry.type))
        fail('BUSINESS_FILE_READ_PROTOCOL_INVALID');
    }
  }else{
    if(!['file','directory'].includes(value.kind)||!Number.isSafeInteger(value.size)||value.size<0||
      !Number.isSafeInteger(value.modifiedAtMs)||!Number.isFinite(new Date(value.modifiedAtMs).getTime())||
      (platform==='windows'?value.mode!==null:typeof value.mode!=='string'||!/^[0-7]{1,3}$/.test(value.mode)))
      fail('BUSINESS_FILE_READ_PROTOCOL_INVALID');
    if(operation!=='stat'&&(value.kind!=='file'||!Number.isSafeInteger(value.bytes)||value.bytes<0))
      fail('BUSINESS_FILE_READ_PROTOCOL_INVALID');
  }
  return value;
}

async function invoke({binary,expectedBinarySha256,platform,root,operation,relativePath,offset=0,limit=0}){
  await verifyHelper(binary,expectedBinarySha256,platform);
  return new Promise((resolveResult,reject)=>{
    let child;
    try{child=spawn(binary,[operation,root,relativePath,String(offset),String(limit)],{
      shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],
      // No project-controlled search path, loader settings or credentials.
      env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows'}:{LANG:'C',LC_ALL:'C'}
    });}catch{return reject(Error('BUSINESS_FILE_READ_HELPER_UNAVAILABLE'));}
    let prefix=[],prefixBytes=0,meta=null,readChunks=[],received=0,stderr='',failure=null,settled=false;
    const digest=operation==='hash'?createHash('sha256'):null;
    const stop=code=>{if(!failure){failure=Error(code);child.kill();}};
    const timer=setTimeout(()=>stop('BUSINESS_FILE_READ_TIMEOUT'),FILE_READ_LIMITS.timeoutMs);
    timer.unref();
    const consume=chunk=>{
      if(failure||chunk.length===0)return;
      if(!meta){
        const newline=chunk.indexOf(10),part=newline<0?chunk:chunk.subarray(0,newline);
        prefixBytes+=part.length;
        if(prefixBytes>FILE_READ_LIMITS.headerBytes)return stop('BUSINESS_FILE_READ_OUTPUT_LIMIT');
        prefix.push(part);
        if(newline<0)return;
        try{meta=header(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(prefix,prefixBytes))),operation,platform);}
        catch{return stop('BUSINESS_FILE_READ_PROTOCOL_INVALID');}
        prefix=[];
        if(operation==='read'&&meta.bytes!==Math.min(limit,Math.max(0,meta.size-offset)))return stop('BUSINESS_FILE_READ_PROTOCOL_INVALID');
        if(operation==='hash'&&(meta.bytes!==meta.size||meta.size>FILE_READ_LIMITS.hashBytes))return stop('BUSINESS_FILE_READ_PROTOCOL_INVALID');
        chunk=chunk.subarray(newline+1);
      }
      received+=chunk.length;
      if(received>(operation==='read'?limit:operation==='hash'?FILE_READ_LIMITS.hashBytes:0)||
        received>(meta.bytes??0))return stop('BUSINESS_FILE_READ_OUTPUT_LIMIT');
      if(operation==='read')readChunks.push(chunk);
      else if(operation==='hash')digest.update(chunk);
    };
    child.stdout.on('data',consume);
    child.stderr.on('data',chunk=>{
      if(stderr.length+chunk.length>512)return stop('BUSINESS_FILE_READ_OUTPUT_LIMIT');
      stderr+=chunk.toString('utf8');
    });
    child.once('error',()=>{failure??=Error('BUSINESS_FILE_READ_HELPER_UNAVAILABLE');});
    child.once('close',code=>{
      if(settled)return;settled=true;clearTimeout(timer);
      if(failure)return reject(failure);
      if(code!==0){const reason=stderr.trim();return reject(Error(/^BUSINESS_[A-Z0-9_]{3,80}$/.test(reason)?reason:'BUSINESS_FILE_READ_FAILED'));}
      if(stderr||!meta||received!==(meta.bytes??0))return reject(Error('BUSINESS_FILE_READ_PROTOCOL_INVALID'));
      resolveResult({meta,content:operation==='read'?Buffer.concat(readChunks,received).toString('utf8'):undefined,
        sha256:digest?.digest('hex')});
    });
  });
}

export function createReadOnlyFileAdapter(config={}){
  if(!record(config)||Object.keys(config).some(k=>!['registry','binary','expectedBinarySha256'].includes(k)))
    fail('BUSINESS_FILE_READ_CONFIG_INVALID');
  const {registry,binary,expectedBinarySha256}=config;
  if(!registry||typeof registry.resolve!=='function'||typeof registry.organization!=='function'||
    typeof binary!=='string'||!isAbsolute(binary)||binary.length>4096||/[\x00-\x1f\x7f]/.test(binary)||
    !SHA.test(expectedBinarySha256??''))fail('BUSINESS_FILE_READ_CONFIG_INVALID');
  const {platform}=getRuntimePlatform();
  function scope(projectId,method){
    const project=registry.resolve(projectId);
    if(!record(project)||project.projectId!==projectId||!PROFILES.has(project.profile))fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
    if(project.enabled!==true)fail('BUSINESS_PROJECT_DISABLED');
    if(project.rootAvailable!==true)fail('BUSINESS_PROJECT_ROOT_UNAVAILABLE');
    assertNodeLocalPathShape(project.hostRoot,{platform});
    const pathKey=value=>platform==='windows'?resolve(value).toLowerCase():resolve(value);
    if(pathKey(project.hostRoot)===pathKey(homedir()))fail('BUSINESS_PROJECT_ROOT_TOO_BROAD');
    const organization=registry.organization();
    if(!record(organization)||typeof organization.organizationId!=='string'||!organization.organizationId)
      fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
    return authorizeProjectTool({resolve:()=>project,organization:()=>organization},{projectId,tool:OPS[method]});
  }
  const run=(args,method,operation,offset=0,limit=0)=>{
    const {hostRoot}=scope(args.projectId,method);
    return invoke({binary,expectedBinarySha256,platform,root:hostRoot,operation,
      relativePath:args.relativePath,offset,limit});
  };
  return Object.freeze({
    getCapabilities:()=>Object.freeze({adapter:'USER_SCOPE_FILE_READ',platform,
      operations:Object.freeze(Object.keys(OPS)),productRuntimeReady:false,mutations:false,credentials:false,remoteDevices:false}),
    async listDirectory(value={}){
      const args=input(value,['projectId','relativePath','offset','limit'],{root:true});
      const offset=bounded(args.offset===undefined?0:args.offset,0,Number.MAX_SAFE_INTEGER,'BUSINESS_PAGINATION_INVALID');
      const limit=bounded(args.limit===undefined?100:args.limit,1,FILE_READ_LIMITS.listPage,'BUSINESS_PAGINATION_INVALID');
      const {meta}=await run(args,'listDirectory','list');
      const entries=meta.entries.map(({name,type})=>({name,type})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
      return {projectId:args.projectId,relativePath:args.relativePath,total:entries.length,offset,entries:entries.slice(offset,offset+limit)};
    },
    async getPathInfo(value={}){
      const args=input(value,['projectId','relativePath']);
      const {meta}=await run(args,'getPathInfo','stat');
      return {projectId:args.projectId,relativePath:args.relativePath,kind:meta.kind,bytes:meta.size,
        modifiedAt:new Date(meta.modifiedAtMs).toISOString(),mode:meta.mode};
    },
    async readFile(value={}){
      const args=input(value,['projectId','relativePath','offset','maxBytes']);
      const offset=bounded(args.offset===undefined?0:args.offset,0,Number.MAX_SAFE_INTEGER,'BUSINESS_READ_BOUNDS_INVALID');
      const maxBytes=bounded(args.maxBytes===undefined?FILE_READ_LIMITS.readBytes:args.maxBytes,1,FILE_READ_LIMITS.readBytes,'BUSINESS_READ_BOUNDS_INVALID');
      const {meta,content}=await run(args,'readFile','read',offset,maxBytes);
      return {projectId:args.projectId,relativePath:args.relativePath,offset,bytes:meta.bytes,size:meta.size,
        content,hasMore:offset+meta.bytes<meta.size};
    },
    async getFileHash(value={}){
      const args=input(value,['projectId','relativePath']);
      const {meta,sha256}=await run(args,'getFileHash','hash');
      return {projectId:args.projectId,relativePath:args.relativePath,bytes:meta.bytes,sha256};
    }
  });
}
