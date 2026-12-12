import {promises as fs,constants as C} from 'node:fs';
import {join,relative,sep,posix,win32} from 'node:path';
import {randomUUID} from 'node:crypto';
import {assertNodeLocalPathShape,getRuntimePlatform} from '../runtime-platform.mjs';
import {STATE_LIMITS,STATE_RECORDS,validateStateRecord,parseStateBytes,encodeStateRecord} from './state-contract.mjs';

const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const configInvalid=()=>fail('BUSINESS_PRODUCT_STATE_CONFIG_INVALID');
const noFollow=()=>process.platform==='win32'?0:C.O_NOFOLLOW;
const identity=st=>[st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].map(String).join(':');
const safeError=error=>Error(/^BUSINESS_[A-Z0-9_]{3,80}$/.test(error?.message??'')?
  error.message:'BUSINESS_PRODUCT_STATE_IO_FAILED');

function checkedLocations(value){
  const keys=['schemaVersion','product','platform','configBase','stateBase','settingsDirectory','stateDirectory'];
  if(!record(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(k=>!keys.includes(k))||
    value.schemaVersion!==1||value.product!=='chatagent-business'||!['macos','windows','linux'].includes(value.platform))
    configInvalid();
  for(const key of ['configBase','stateBase','settingsDirectory','stateDirectory']){
    try{assertNodeLocalPathShape(value[key],{platform:value.platform});}catch{configInvalid();}
  }
  const paths=value.platform==='windows'?win32:posix;
  const settings=paths.join(value.configBase,'chatagent-business',...(value.platform==='linux'?[]:['config']));
  const state=paths.join(value.stateBase,'chatagent-business',...(value.platform==='linux'?[]:['state']));
  if(value.settingsDirectory!==settings||value.stateDirectory!==state||
    (value.platform!=='linux'&&value.configBase!==value.stateBase))configInvalid();
  return Object.freeze(Object.fromEntries(keys.map(key=>[key,value[key]])));
}

// Only trusted product directory metadata enters this constructor. It never
// discovers a real user directory or performs I/O at construction time. Product
// bootstrap and existing macOS state paths do not import this independent store.
export function createProductLocalStateStore(config={}){
  if(!record(config)||Object.keys(config).some(k=>!['locations','support'].includes(k)))configInvalid();
  const {locations=null,support='SUPPORTED'}=config;
  if(!['SUPPORTED','UNSUPPORTED'].includes(support))configInvalid();
  const layout=locations===null?null:checkedLocations(locations);
  let platform=null;
  try{platform=getRuntimePlatform().platform;}catch{}
  const unsupported=support==='UNSUPPORTED'||platform===null||(layout!==null&&layout.platform!==platform);
  const state=unsupported?'UNSUPPORTED':layout===null?'UNCONFIGURED':'CONFIGURED';
  const capabilities=Object.freeze({state,ready:false,productRuntimeReady:false,
    productStateWrites:state==='CONFIGURED',userFileWrites:false,credentials:false,remoteDevices:false,
    multiWriter:false,automaticTaskResume:false,powerLossRecovery:false});
  let active=false;

  const privateOwner=(st,product)=>platform==='windows'||
    (typeof process.getuid==='function'&&st.uid===process.getuid()&&(st.mode&(product?0o077:0o022))===0);

  async function inspectDirectory(path,{product=false,missing=false}={}){
    let st;
    try{st=await fs.lstat(path);}catch(error){if(missing&&error.code==='ENOENT')return false;throw error;}
    if(!st.isDirectory()||st.isSymbolicLink()||!privateOwner(st,product)||await fs.realpath(path)!==path)
      fail('BUSINESS_PRODUCT_STATE_DIRECTORY_UNSAFE');
    return true;
  }

  async function directoryFor(kind,{create=false}={}){
    const base=kind==='settings'?layout.configBase:layout.stateBase;
    const target=kind==='settings'?layout.settingsDirectory:layout.stateDirectory;
    // Existing base directories belong to the platform/user. Never create,
    // chmod, repair or migrate them. A missing base is unavailable for save.
    if(!await inspectDirectory(base,{missing:true})){
      if(create)fail('BUSINESS_PRODUCT_STATE_BASE_UNAVAILABLE');
      return null;
    }
    let current=base;
    for(const part of relative(base,target).split(sep)){
      current=join(current,part);
      if(!await inspectDirectory(current,{product:true,missing:true})){
        if(!create)return null;
        try{await fs.mkdir(current,{mode:0o700});}catch(error){if(error.code!=='EEXIST')throw error;}
        await inspectDirectory(current,{product:true});
      }
    }
    return target;
  }

  function fileMetadata(st){
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||!privateOwner(st,true))
      fail('BUSINESS_PRODUCT_STATE_FILE_UNSAFE');
    if(st.size>STATE_LIMITS.recordBytes)fail('BUSINESS_PRODUCT_STATE_TOO_LARGE');
  }

  async function readRecord(directory,kind){
    const file=join(directory,STATE_RECORDS[kind].fileName);
    let before;
    try{before=await fs.lstat(file);}catch(error){if(error.code==='ENOENT')return null;throw error;}
    fileMetadata(before);
    let handle;
    try{
      handle=await fs.open(file,C.O_RDONLY|noFollow());
      const opened=await handle.stat();fileMetadata(opened);
      if(identity(before)!==identity(opened))fail('BUSINESS_PRODUCT_STATE_CHANGED');
      const buffer=Buffer.alloc(STATE_LIMITS.recordBytes+1);
      let bytes=0;
      while(bytes<buffer.length){
        const next=await handle.read(buffer,bytes,buffer.length-bytes,bytes);
        if(next.bytesRead===0)break;
        bytes+=next.bytesRead;
      }
      if(bytes>STATE_LIMITS.recordBytes)fail('BUSINESS_PRODUCT_STATE_TOO_LARGE');
      if(identity(opened)!==identity(await handle.stat()))fail('BUSINESS_PRODUCT_STATE_CHANGED');
      return parseStateBytes(kind,buffer.subarray(0,bytes));
    }finally{if(handle)await handle.close();}
  }

  async function saveRecord(kind,value){
    // Validate before even creating a product directory. Existing corrupt or
    // newer-version records are preserved; save is not a repair/reset endpoint.
    const normalized=validateStateRecord(kind,value);
    const bytes=encodeStateRecord(kind,normalized);
    const directory=await directoryFor(kind,{create:true});
    await readRecord(directory,kind);
    const target=join(directory,STATE_RECORDS[kind].fileName);
    const temp=join(directory,STATE_RECORDS[kind].fileName+'.tmp-'+randomUUID());
    let handle=null,created=false,renameAttempted=false;
    try{
      handle=await fs.open(temp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|noFollow(),0o600);created=true;
      let at=0;
      while(at<bytes.length){
        const written=await handle.write(bytes,at,bytes.length-at,at);
        if(written.bytesWritten<=0)fail('BUSINESS_PRODUCT_STATE_IO_FAILED');
        at+=written.bytesWritten;
      }
      await handle.sync();await handle.close();handle=null;
      renameAttempted=true;
      await fs.rename(temp,target);
      created=false;
      if(platform!=='windows'){
        const parent=await fs.open(directory,C.O_RDONLY|C.O_DIRECTORY|noFollow());
        try{await parent.sync();}finally{await parent.close();}
      }
      return normalized;
    }catch(error){
      if(renameAttempted){
        const uncertain=Error('BUSINESS_PRODUCT_STATE_SAVE_UNCERTAIN');
        uncertain.effectOutcome='UNCERTAIN';uncertain.retryable=false;
        throw uncertain;
      }
      throw error;
    }finally{
      if(handle)await handle.close().catch(()=>{});
      // Remove only a temporary file created by this invocation. Never scan or
      // recover orphan files, delete a committed record, or retry a failed save.
      if(created)await fs.unlink(temp).catch(()=>{});
    }
  }

  async function operation(kind,write,args){
    if(state!=='CONFIGURED')fail(state==='UNCONFIGURED'?'BUSINESS_PRODUCT_STATE_UNCONFIGURED':'BUSINESS_PRODUCT_STATE_UNSUPPORTED');
    if(args.length!==(write?1:0))fail('BUSINESS_PRODUCT_STATE_INPUT_INVALID');
    if(active)fail('BUSINESS_PRODUCT_STATE_BUSY');
    active=true;
    try{
      if(write)return await saveRecord(kind,args[0]);
      const directory=await directoryFor(kind);
      return directory===null?null:await readRecord(directory,kind);
    }catch(error){
      if(error?.message==='BUSINESS_PRODUCT_STATE_SAVE_UNCERTAIN')throw error;
      throw safeError(error);
    }finally{active=false;}
  }
  return Object.freeze({getCapabilities:()=>capabilities,
    readSettings:(...args)=>operation('settings',false,args),
    saveSettings:(...args)=>operation('settings',true,args),
    readTaskState:(...args)=>operation('taskState',false,args),
    saveTaskState:(...args)=>operation('taskState',true,args)});
}
