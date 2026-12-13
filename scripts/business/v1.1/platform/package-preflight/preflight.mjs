import {promises as fs,constants as C} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {assertNodeLocalPathShape,getRuntimePlatform} from '../runtime-platform.mjs';
import {PACKAGE_LIMITS,decodePackageManifest,validateExpectedPackage,isPackageArtifactName} from './package-contract.mjs';
import {BINARY_HEADER_LIMIT,inspectBinaryHeader} from './binary-header.mjs';

const MANIFEST='manifest.json';
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const identity=st=>[st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].map(String).join(':');
const noFollow=()=>process.platform==='win32'?0:C.O_NOFOLLOW;
const DISABLED=Object.freeze({installationAllowed:false,installationEntry:null,
  installationGuidance:Object.freeze([]),packageExecuted:false,signingTrustEstablished:false,
  packageTrustVerified:false,ready:false,productRuntimeReady:false});

async function readFileEvidence(root,name,{maximum,expectedBytes=null,collect=false,prefixLimit=0,missingCode,sizeCode}){
  const path=join(root,name);
  let before;
  try{before=await fs.lstat(path);}catch(error){if(error.code==='ENOENT')fail(missingCode);throw error;}
  if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1)fail('BUSINESS_PACKAGE_ENTRY_UNSUPPORTED');
  if(before.size>maximum||(expectedBytes!==null&&before.size!==expectedBytes))fail(sizeCode);
  let handle;
  try{
    handle=await fs.open(path,C.O_RDONLY|noFollow());
    const opened=await handle.stat();
    if(!opened.isFile()||opened.nlink!==1||identity(before)!==identity(opened))fail('BUSINESS_PACKAGE_CHANGED');
    const bound=(expectedBytes??maximum)+1;
    const buffer=Buffer.alloc(Math.min(65536,bound));
    const digest=createHash('sha256'),chunks=[];
    let bytes=0;
    while(bytes<bound){
      const result=await handle.read(buffer,0,Math.min(buffer.length,bound-bytes),bytes);
      if(result.bytesRead===0)break;
      bytes+=result.bytesRead;
      if(bytes>maximum||(expectedBytes!==null&&bytes>expectedBytes))fail(sizeCode);
      const part=buffer.subarray(0,result.bytesRead);
      digest.update(part);
      if(collect)chunks.push(Buffer.from(part));
      else if(prefixLimit>bytes-result.bytesRead){
        const remaining=prefixLimit-(bytes-result.bytesRead);
        chunks.push(Buffer.from(part.subarray(0,remaining)));
      }
    }
    if(expectedBytes!==null&&bytes!==expectedBytes)fail(sizeCode);
    if(identity(opened)!==identity(await handle.stat()))fail('BUSINESS_PACKAGE_CHANGED');
    return {bytes,sha256:digest.digest('hex'),buffer:collect?Buffer.concat(chunks,bytes):prefixLimit?Buffer.concat(chunks):undefined};
  }finally{if(handle)await handle.close();}
}

async function inventory(root,files){
  const expected=new Set([MANIFEST,...files.map(file=>file.path)]),seen=new Set();
  // A flat package makes the complete inventory bounded. No recursion, archive
  // extraction or reading the content of an undeclared entry is performed.
  const directory=await fs.opendir(root,{bufferSize:PACKAGE_LIMITS.files+2});
  for await(const entry of directory){
    if(seen.size>=PACKAGE_LIMITS.files+1||!expected.has(entry.name))fail('BUSINESS_PACKAGE_UNDECLARED_ENTRY');
    if(!entry.isFile())fail('BUSINESS_PACKAGE_ENTRY_UNSUPPORTED');
    seen.add(entry.name);
  }
  if(!seen.has(MANIFEST))fail('BUSINESS_PACKAGE_MANIFEST_MISSING');
  for(const file of files)if(!seen.has(file.path))fail('BUSINESS_PACKAGE_ARTIFACT_MISSING');
}

// This is an offline evidence contract for owned synthetic package fixtures.
// Configuration is trusted caller input, never a package-provided expected pin.
// There is no installer, execution callback, signature/ACL probe or product import.
export function createPackagePreflight(config={}){
  if(!record(config)||Object.keys(config).some(k=>!['packageRoot','expected','binaryArtifact'].includes(k)))
    fail('BUSINESS_PACKAGE_CONFIG_INVALID');
  const binaryArtifact=config.binaryArtifact;
  const inspectBinary=binaryArtifact!==undefined;
  if(inspectBinary&&!isPackageArtifactName(binaryArtifact))fail('BUSINESS_PACKAGE_CONFIG_INVALID');
  const empty=config.packageRoot===undefined&&config.expected===undefined&&!inspectBinary;
  let root=null,expected=null,host=null;
  try{host=getRuntimePlatform();}catch{}
  if(!empty){
    if(typeof config.packageRoot!=='string'||!isAbsolute(config.packageRoot)||config.expected===undefined)
      fail('BUSINESS_PACKAGE_CONFIG_INVALID');
    try{assertNodeLocalPathShape(config.packageRoot,{platform:host?.platform});}
    catch{fail('BUSINESS_PACKAGE_CONFIG_INVALID');}
    root=config.packageRoot;expected=validateExpectedPackage(config.expected);
  }
  const state=host===null?'UNSUPPORTED':empty?'UNCONFIGURED':'CONFIGURED';
  const executedOn=Object.freeze({platform:host?.platform??null,arch:process.arch,nodeVersion:process.version});
  const publicExpected=expected===null?null:Object.freeze({platform:expected.platform,arch:expected.arch,version:expected.version});
  const capabilities=Object.freeze({state,inspectionOnly:true,...DISABLED});

  async function inspect(...args){
    if(args.length)fail('BUSINESS_PACKAGE_INPUT_INVALID');
    const checks={manifestHash:'NOT_CHECKED',manifestSchema:'NOT_CHECKED',target:'NOT_CHECKED',
      inventory:'NOT_CHECKED',files:'NOT_CHECKED'};
    if(inspectBinary)checks.binaryHeader='NOT_CHECKED';
    let observed=null,observedBinary=null,verifiedFileCount=null,verifiedBytes=null,stage=null;
    const result=(status,code)=>Object.freeze({schemaVersion:inspectBinary?2:1,scope:'SYNTHETIC_PACKAGE_PREFLIGHT',status,code,
      executedOn,expected:publicExpected,observed,checks:Object.freeze({...checks}),
      ...(inspectBinary?{binaryInspection:'HEADER_ONLY',observedBinary}:{}),
      verifiedFileCount,verifiedBytes,...DISABLED});
    if(state==='UNCONFIGURED')return result(state,'BUSINESS_PACKAGE_UNCONFIGURED');
    if(state==='UNSUPPORTED')return result(state,'BUSINESS_PACKAGE_PLATFORM_UNSUPPORTED');
    // A caller cannot turn a foreign target into evidence of host compatibility.
    if(expected.platform!==host.platform||expected.arch!==host.arch){
      checks.target='FAIL';
      return result('BLOCKED',expected.platform!==host.platform?
        'BUSINESS_PACKAGE_TARGET_OS_MISMATCH':'BUSINESS_PACKAGE_TARGET_ARCH_MISMATCH');
    }
    try{
      let directory;
      try{directory=await fs.lstat(root);}catch(error){if(error.code==='ENOENT')fail('BUSINESS_PACKAGE_ROOT_MISSING');throw error;}
      if(!directory.isDirectory()||directory.isSymbolicLink()||await fs.realpath(root)!==root)
        fail('BUSINESS_PACKAGE_ROOT_UNSUPPORTED');

      stage='manifestHash';
      const manifestBytes=await readFileEvidence(root,MANIFEST,{maximum:PACKAGE_LIMITS.manifestBytes,collect:true,
        missingCode:'BUSINESS_PACKAGE_MANIFEST_MISSING',sizeCode:'BUSINESS_PACKAGE_MANIFEST_TOO_LARGE'});
      if(manifestBytes.sha256!==expected.manifestSha256)fail('BUSINESS_PACKAGE_MANIFEST_HASH_MISMATCH');
      checks.manifestHash='PASS';

      stage='manifestSchema';
      const manifest=decodePackageManifest(manifestBytes.buffer);
      checks.manifestSchema='PASS';
      observed=Object.freeze({platform:manifest.platform,arch:manifest.arch,version:manifest.version});

      stage='target';
      if(manifest.version!==expected.version)fail('BUSINESS_PACKAGE_VERSION_MISMATCH');
      if(manifest.platform!==expected.platform)fail('BUSINESS_PACKAGE_TARGET_OS_MISMATCH');
      if(manifest.arch!==expected.arch)fail('BUSINESS_PACKAGE_TARGET_ARCH_MISMATCH');
      checks.target='PASS';

      stage='inventory';
      if(inspectBinary&&!manifest.files.some(file=>file.path===binaryArtifact))
        fail('BUSINESS_PACKAGE_BINARY_ARTIFACT_UNDECLARED');
      await inventory(root,manifest.files);
      checks.inventory='PASS';

      stage='files';
      let bytes=0,binaryPrefix=null;
      for(const file of manifest.files){
        const selected=inspectBinary&&file.path===binaryArtifact;
        const evidence=await readFileEvidence(root,file.path,{maximum:PACKAGE_LIMITS.fileBytes,expectedBytes:file.bytes,
          prefixLimit:selected?BINARY_HEADER_LIMIT:0,missingCode:'BUSINESS_PACKAGE_ARTIFACT_MISSING',sizeCode:'BUSINESS_PACKAGE_ARTIFACT_SIZE_MISMATCH'});
        if(evidence.sha256!==file.sha256)fail('BUSINESS_PACKAGE_ARTIFACT_HASH_MISMATCH');
        if(selected)binaryPrefix=evidence.buffer;
        bytes+=evidence.bytes;
      }
      checks.files='PASS';
      // Only classify bytes collected from the same descriptor during hashing,
      // after the complete inventory and every artifact hash have passed.
      if(inspectBinary){
        stage='binaryHeader';
        const header=inspectBinaryHeader(binaryPrefix,{platform:expected.platform,arch:expected.arch});
        observedBinary=header.observed;
        if(header.status!=='PASS')fail(header.code);
        checks.binaryHeader='PASS';
      }
      verifiedFileCount=manifest.files.length;verifiedBytes=bytes;
      return result('PASS','BUSINESS_PACKAGE_PREFLIGHT_PASSED');
    }catch(error){
      if(stage!==null)checks[stage]='FAIL';
      const code=/^BUSINESS_PACKAGE_[A-Z0-9_]{3,80}$/.test(error?.message??'')?
        error.message:'BUSINESS_PACKAGE_IO_UNAVAILABLE';
      return result('BLOCKED',code);
    }
  }
  return Object.freeze({getCapabilities:()=>capabilities,inspect});
}
