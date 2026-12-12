import {promises as fs,constants as C} from 'node:fs';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {dirname,isAbsolute,resolve} from 'node:path';
import {homedir} from 'node:os';
import {authorizeProjectTool} from '../../../business-core.mjs';
import {assertNodeLocalPathShape,getRuntimePlatform} from '../runtime-platform.mjs';
import {FILE_READ_CONTRACT,FILE_READ_METHODS,FILE_READ_LIMITS,parseFileReadInput} from './read-contract.mjs';
export {FILE_READ_LIMITS} from './read-contract.mjs';

const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const SHA=/^[a-f0-9]{64}$/;
const PROFILES=new Set(['READ_ONLY','SAFE','STANDARD']);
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
    return authorizeProjectTool({resolve:()=>project,organization:()=>organization},{projectId,tool:FILE_READ_CONTRACT[method].authorizationTool});
  }
  const run=(args,method,offset=0,limit=0)=>{
    const {hostRoot}=scope(args.projectId,method);
    const operation=FILE_READ_CONTRACT[method].nativeOperation;
    return invoke({binary,expectedBinarySha256,platform,root:hostRoot,operation,
      relativePath:args.relativePath,offset,limit});
  };
  return Object.freeze({
    getCapabilities:()=>Object.freeze({adapter:'USER_SCOPE_FILE_READ',platform,
      operations:FILE_READ_METHODS,productRuntimeReady:false,mutations:false,credentials:false,remoteDevices:false}),
    async listDirectory(value={}){
      const args=parseFileReadInput('listDirectory',value),{offset,limit}=args;
      const {meta}=await run(args,'listDirectory');
      const entries=meta.entries.map(({name,type})=>({name,type})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
      return {projectId:args.projectId,relativePath:args.relativePath,total:entries.length,offset,entries:entries.slice(offset,offset+limit)};
    },
    async getPathInfo(value={}){
      const args=parseFileReadInput('getPathInfo',value);
      const {meta}=await run(args,'getPathInfo');
      return {projectId:args.projectId,relativePath:args.relativePath,kind:meta.kind,bytes:meta.size,
        modifiedAt:new Date(meta.modifiedAtMs).toISOString(),mode:meta.mode};
    },
    async readFile(value={}){
      const args=parseFileReadInput('readFile',value),{offset,maxBytes}=args;
      const {meta,content}=await run(args,'readFile',offset,maxBytes);
      return {projectId:args.projectId,relativePath:args.relativePath,offset,bytes:meta.bytes,size:meta.size,
        content,hasMore:offset+meta.bytes<meta.size};
    },
    async getFileHash(value={}){
      const args=parseFileReadInput('getFileHash',value);
      const {meta,sha256}=await run(args,'getFileHash');
      return {projectId:args.projectId,relativePath:args.relativePath,bytes:meta.bytes,sha256};
    }
  });
}
