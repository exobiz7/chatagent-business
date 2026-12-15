import {constants,lstatSync,realpathSync,openSync,fstatSync,readSync,closeSync,
  mkdirSync,writeSync,fsyncSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {userInfo} from 'node:os';
import {dirname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertNodeLocalPathShape,getRuntimePlatform} from '../platform/runtime-platform.mjs';

// First internal macOS install only. An independently approved normal-program
// inventory and its external digest are prerequisites, not generated here.
// No setup, update, rollback, runtime activation, credential or project effects.
const fail=code=>{throw Error(code);};
const sha=/^[a-f0-9]{64}$/;
const commit=/^[a-f0-9]{40}$/;
const entry='scripts/business/v1.1/business-v11-server.mjs';
const maxManifest=4*1024*1024,maxFile=64*1024*1024,maxTotal=256*1024*1024,maxFiles=10000;
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const fields=(x,keys)=>record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

function absolute(path){
  try{assertNodeLocalPathShape(path,{platform:'macos'});}
  catch{fail('BUSINESS_INSTALL_PATH_INVALID');}
  if(resolve(path)!==path)fail('BUSINESS_INSTALL_PATH_INVALID');
  return path;
}
function optionalStat(path){
  try{return lstatSync(path);}
  catch(error){if(error.code==='ENOENT')return null;throw error;}
}
// Reject aliases rather than treating a lexical comparison as filesystem proof.
// For a prospective path check the nearest existing ancestor, without creating it.
function canonical(path){
  absolute(path);
  let current=path;
  while(true){
    const st=optionalStat(current);
    if(st){
      if(st.isSymbolicLink()||realpathSync(current)!==current)
        fail('BUSINESS_INSTALL_PATH_UNCONFIRMED');
      if(current!==path&&!st.isDirectory())fail('BUSINESS_INSTALL_PATH_UNCONFIRMED');
      return path;
    }
    const parent=dirname(current);
    if(parent===current)fail('BUSINESS_INSTALL_PATH_UNCONFIRMED');
    current=parent;
  }
}
const folded=path=>path.normalize('NFC').toLowerCase();
const overlaps=(a,b)=>{
  a=folded(a);b=folded(b);
  return a===b||a.startsWith(b+sep)||b.startsWith(a+sep);
};
function separated(path,others){
  if(others.some(other=>overlaps(path,other)))fail('BUSINESS_INSTALL_PROTECTED_PATH_OVERLAP');
}
function ownedDirectory(path,uid,privateOnly=false){
  canonical(path);
  const st=optionalStat(path);
  if(!st?.isDirectory()||st.uid!==uid||(st.mode&(privateOnly?0o077:0o022))!==0)
    fail('BUSINESS_INSTALL_DIRECTORY_UNSAFE');
}
function readPinned(path,uid,{maximum,bytes,expectedSha256}){
  canonical(path);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const st=fstatSync(fd);
    if(!st.isFile()||st.nlink!==1||st.uid!==uid||(st.mode&0o022)!==0||
      st.size>maximum||(bytes!==undefined&&st.size!==bytes))
      fail('BUSINESS_INSTALL_FILE_UNSAFE');
    const body=Buffer.alloc(st.size);
    let at=0;
    while(at<body.length){
      const n=readSync(fd,body,at,body.length-at,null);
      if(n<=0)fail('BUSINESS_INSTALL_SOURCE_CHANGED');
      at+=n;
    }
    const after=fstatSync(fd);
    if(after.dev!==st.dev||after.ino!==st.ino||after.size!==st.size||
      after.mtimeMs!==st.mtimeMs||after.ctimeMs!==st.ctimeMs||
      after.nlink!==1||digest(body)!==expectedSha256)
      fail('BUSINESS_INSTALL_SOURCE_CHANGED');
    return body;
  }finally{closeSync(fd);}
}
function decodeInventory(body,arch){
  let value;
  try{value=JSON.parse(body.toString('utf8'));}
  catch{fail('BUSINESS_INSTALL_INVENTORY_INVALID');}
  if(!fields(value,['product','scope','version','platform','arch','files'])||
    value.product!=='chatagent-business-essentials'||value.scope!=='normal-program'||
    typeof value.version!=='string'||!commit.test(value.version)||value.platform!=='macos'||
    value.arch!==arch||!Array.isArray(value.files)||value.files.length<1||value.files.length>maxFiles)
    fail('BUSINESS_INSTALL_INVENTORY_INVALID');
  let total=0;
  const files=new Set(),names=new Map();
  for(const f of value.files){
    if(!fields(f,['path','bytes','sha256','executable'])||typeof f.path!=='string'||
      f.path.length>4096||typeof f.sha256!=='string'||!sha.test(f.sha256)||
      !Number.isSafeInteger(f.bytes)||f.bytes<0||f.bytes>maxFile||typeof f.executable!=='boolean')
      fail('BUSINESS_INSTALL_INVENTORY_INVALID');
    const parts=f.path.split('/');
    if(parts.some(p=>!p||p==='.'||p==='..'||/[\\:\x00-\x1f\x7f]/.test(p)))
      fail('BUSINESS_INSTALL_INVENTORY_INVALID');
    const key=folded(f.path);
    if(files.has(key))fail('BUSINESS_INSTALL_INVENTORY_INVALID');
    files.add(key);
    for(let i=1;i<=parts.length;i++){
      const prefix=parts.slice(0,i).join('/'),fold=folded(prefix);
      if(names.has(fold)&&names.get(fold)!==prefix)fail('BUSINESS_INSTALL_INVENTORY_INVALID');
      names.set(fold,prefix);
    }
    total+=f.bytes;
    if(total>maxTotal)fail('BUSINESS_INSTALL_INVENTORY_INVALID');
  }
  for(const f of value.files){
    const parts=f.path.split('/');
    for(let i=1;i<parts.length;i++)if(files.has(folded(parts.slice(0,i).join('/'))))
      fail('BUSINESS_INSTALL_INVENTORY_INVALID');
  }
  if(!value.files.some(f=>f.path===entry))fail('BUSINESS_INSTALL_ENTRY_MISSING');
  return value;
}

export async function installEssentialsProgram({sourceDirectory,inventoryPath,inventorySha256,configurationPath}={}){
  if(process.platform!=='darwin'||typeof process.getuid!=='function'||typeof process.geteuid!=='function')
    fail('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
  const uid=process.getuid();
  if(uid<=0||uid!==process.geteuid())fail('BUSINESS_USER_SESSION_REQUIRED');
  const user=userInfo();
  if(user.uid!==uid)fail('BUSINESS_USER_SESSION_REQUIRED');
  const version=/^24\.(\d+)\.\d+$/.exec(process.versions.node);
  if(!version||Number(version[1])<15)fail('BUSINESS_INSTALL_NODE_VERSION_UNSUPPORTED');
  const {arch}=getRuntimePlatform();
  if(typeof inventorySha256!=='string'||!sha.test(inventorySha256))
    fail('BUSINESS_INSTALL_INVENTORY_PIN_REQUIRED');
  const parent=canonical(join(absolute(user.homedir),'Library','Application Support'));
  ownedDirectory(parent,uid);
  const programRoot=canonical(join(parent,'chatagent-business-programs'));
  const checkout=canonical(resolve(fileURLToPath(new URL('../../../../',import.meta.url))));
  const source=canonical(sourceDirectory),inventory=canonical(inventoryPath),configPath=canonical(configurationPath);
  // The first install must own a genuinely new root. No existing version,
  // state or external directory is adopted, replaced, migrated or removed.
  separated(programRoot,[checkout,source,inventory,configPath]);
  separated(source,[checkout,inventory,configPath]);
  if(optionalStat(programRoot))fail('BUSINESS_INSTALL_ROOT_ALREADY_EXISTS');
  const {loadEssentialsConfig}=await import('./public-config.mjs');
  const config=loadEssentialsConfig(configPath);
  if(!config.localRuntime||config.localRuntime.readProvider!==undefined)
    fail('BUSINESS_INSTALL_LOCAL_CONFIG_REQUIRED');
  const local=config.localRuntime;
  const protectedPaths=[dirname(absolute(local.nodeIdentityPath)),local.mappingStateDir,
    local.auditStateDir,local.bindingStateDir,...local.workspaceRoots.map(root=>root.path)].map(canonical);
  // The configured state and project paths are inspected as path metadata only.
  // Do not open identity/mapping/audit/binding records or credential stores.
  separated(programRoot,protectedPaths);
  separated(source,protectedPaths);
  separated(inventory,protectedPaths);
  ownedDirectory(source,uid);
  const approved=decodeInventory(readPinned(inventory,uid,{maximum:maxManifest,
    expectedSha256:inventorySha256}),arch);
  const destination=join(programRoot,approved.version);
  // Verify each independently approved source file before the first creation.
  // No directory crawl, unlisted source copy, dependency install or execution.
  const verified=approved.files.map(f=>{
    const parts=f.path.split('/');
    for(let i=1;i<parts.length;i++)ownedDirectory(join(source,...parts.slice(0,i)),uid);
    const path=join(source,...parts);
    return {file:f,body:readPinned(path,uid,{maximum:maxFile,bytes:f.bytes,expectedSha256:f.sha256})};
  });
  // Recheck namespace boundaries before creating anything. The trusted local
  // operator must keep the installation parent exclusive during installation.
  // Path checks are not a native dirfd race-resistance attestation.
  ownedDirectory(parent,uid);
  canonical(programRoot);
  separated(programRoot,[checkout,source,inventory,configPath,...protectedPaths.map(canonical)]);
  try{mkdirSync(programRoot,{mode:0o700});}
  catch(error){
    if(error.code==='EEXIST')fail('BUSINESS_INSTALL_ROOT_ALREADY_EXISTS');
    fail('BUSINESS_INSTALL_CREATE_FAILED');
  }
  try{
    ownedDirectory(programRoot,uid,true);
    mkdirSync(destination,{mode:0o700});
    const created=new Set([destination]);
    for(const {file,body} of verified){
      const parts=file.path.split('/');
      let directory=destination;
      for(const part of parts.slice(0,-1)){
        ownedDirectory(directory,uid,true);
        directory=join(directory,part);
        if(!created.has(directory)){
          mkdirSync(directory,{mode:0o700});
          created.add(directory);
        }
      }
      ownedDirectory(directory,uid,true);
      const path=join(directory,parts.at(-1));
      const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,
        file.executable?0o700:0o600);
      try{
        let at=0;
        while(at<body.length){
          const n=writeSync(fd,body,at,body.length-at);
          if(n<=0)fail('BUSINESS_INSTALL_WRITE_UNCERTAIN');
          at+=n;
        }
        fsyncSync(fd);
      }finally{closeSync(fd);}
    }
    // Verify the actual new file bytes and executable modes; no runtime import.
    for(const {file} of verified){
      const path=join(destination,...file.path.split('/'));
      readPinned(path,uid,{maximum:maxFile,bytes:file.bytes,expectedSha256:file.sha256});
      if((lstatSync(path).mode&0o777)!==(file.executable?0o700:0o600))
        fail('BUSINESS_INSTALL_MODE_MISMATCH');
    }
    // No activation pointer, upgrade, automatic cleanup or replay. Directory
    // durability, native containment and actual installed runtime acceptance
    // remain separate verification requirements.
    return Object.freeze({status:'PROGRAM_FILES_CREATED',version:approved.version,
      installedFileCount:verified.length,inventorySha256,activationPerformed:false,
      stateInitialized:false,ready:false,productRuntimeReady:false});
  }catch{
    fail('BUSINESS_INSTALL_INCOMPLETE_PRESERVE_NO_RETRY');
  }
}
