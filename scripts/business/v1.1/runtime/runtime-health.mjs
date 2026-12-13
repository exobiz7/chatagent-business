import {getRuntimePlatform} from '../platform/runtime-platform.mjs';

// Shared loopback health contract. Matching a configured instance is a readiness
// check, not authentication of a remote device or authorization to execute work.
export const RUNTIME_HEALTH_PRODUCT='ChatAgent Business';
export const ESSENTIALS_RUNTIME_VERSION='1.1.0-essentials';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION=/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?(?:\+[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/;
const MAX_BODY_BYTES=8192;
const notReady=status=>({ready:false,status});

// Read-only status for a common-server-only process. Host metadata describes
// this server, never the calling member's or a remote node's device.
// Configuration/metadata does not establish an installed native adapter.
export function describeUnconfiguredLocalRuntime(options){
  let hostPlatform=null,hostArch=null,nativeAdapterStatus;
  try{
    const {platform,arch}=getRuntimePlatform(options);
    hostPlatform=platform;hostArch=arch;
    nativeAdapterStatus=platform==='macos'?'LOCAL_RUNTIME_NOT_CONFIGURED':'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE';
  }catch(error){
    if(!['BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED','BUSINESS_RUNTIME_ARCH_UNSUPPORTED'].includes(error?.message))throw error;
    nativeAdapterStatus=error.message;
  }
  return Object.freeze({ready:false,state:'LOCAL_RUNTIME_NOT_CONFIGURED',
    hostPlatform,hostArch,nativeAdapterStatus,productRuntimeReady:false,
    capabilities:Object.freeze({mapping:false,files:false,isolatedProcesses:false})});
}

export function assertRuntimeHealthIdentity({version,instanceId}={}){
  if(typeof version!=='string'||version.length>80||!VERSION.test(version)||
     typeof instanceId!=='string'||!UUID.test(instanceId))
    throw Error('BUSINESS_RUNTIME_HEALTH_IDENTITY_INVALID');
}

export function assertRuntimeHealthUrl(value){
  if(typeof value!=='string'||value.length>512||value!==value.trim()||/[\0\r\n]/.test(value))
    throw Error('BUSINESS_RUNTIME_HEALTH_URL_INVALID');
  let u;try{u=new URL(value);}catch{throw Error('BUSINESS_RUNTIME_HEALTH_URL_INVALID');}
  if(u.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||
     !u.port||Number(u.port)<1||u.pathname!=='/healthz'||u.search||u.hash||u.username||u.password)
    throw Error('BUSINESS_RUNTIME_HEALTH_URL_INVALID');
}

export function createRuntimeHealth({instanceId,ready,version=ESSENTIALS_RUNTIME_VERSION}={}){
  assertRuntimeHealthIdentity({version,instanceId});
  if(typeof ready!=='boolean')throw Error('BUSINESS_RUNTIME_HEALTH_READY_INVALID');
  return Object.freeze({product:RUNTIME_HEALTH_PRODUCT,version,instanceId,ready,fixture:false});
}

function classifyHealth(body,expectedVersion,expectedInstanceId){
  if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.ready!=='boolean')
    return notReady('RUNTIME_HEALTH_BODY_INVALID');
  if(body.fixture!==false||body.probe===true||body.noEffect===true)
    return notReady('RUNTIME_HEALTH_FIXTURE_REJECTED');
  if(body.product!==RUNTIME_HEALTH_PRODUCT)return notReady('RUNTIME_HEALTH_PRODUCT_MISMATCH');
  if(body.version!==expectedVersion)return notReady('RUNTIME_HEALTH_VERSION_MISMATCH');
  if(body.instanceId!==expectedInstanceId)return notReady('RUNTIME_HEALTH_INSTANCE_MISMATCH');
  return body.ready===true?{ready:true,status:'READY'}:notReady('RUNTIME_NOT_READY');
}

export async function probeRuntimeHealth({url,expectedVersion,expectedInstanceId,timeoutMs=1200}={}){
  // A legacy operator config remains usable for backup/restore, but cannot
  // identify a runtime. Do not even contact its configured health URL.
  if(expectedVersion===undefined&&expectedInstanceId===undefined)
    return notReady('RUNTIME_IDENTITY_NOT_CONFIGURED');
  try{assertRuntimeHealthIdentity({version:expectedVersion,instanceId:expectedInstanceId});}
  catch{return notReady('RUNTIME_HEALTH_IDENTITY_CONFIG_INVALID');}
  try{assertRuntimeHealthUrl(url);}catch{return notReady('RUNTIME_HEALTH_URL_INVALID');}
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)
    return notReady('RUNTIME_HEALTH_TIMEOUT_CONFIG_INVALID');

  const controller=new AbortController();
  let timedOut=false,reader;
  // Keep the same deadline through header receipt, every body chunk and parsing.
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},timeoutMs);
  try{
    const response=await fetch(url,{method:'GET',redirect:'error',signal:controller.signal,
      headers:{accept:'application/json'},cache:'no-store'});
    if(response.redirected||response.status!==200)return notReady('RUNTIME_HEALTH_HTTP_STATUS');
    if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))
      return notReady('RUNTIME_HEALTH_CONTENT_TYPE_INVALID');
    const declaredLength=response.headers.get('content-length');
    if(declaredLength!==null&&(!/^[0-9]+$/.test(declaredLength)||Number(declaredLength)>MAX_BODY_BYTES))
      return notReady('RUNTIME_HEALTH_BODY_TOO_LARGE');
    if(!response.body)return notReady('RUNTIME_HEALTH_BODY_INVALID');
    reader=response.body.getReader();
    const chunks=[];
    let received=0;
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      received+=value.byteLength;
      if(received>MAX_BODY_BYTES)return notReady('RUNTIME_HEALTH_BODY_TOO_LARGE');
      chunks.push(value);
    }
    let body;
    try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,received)));}
    catch{return notReady('RUNTIME_HEALTH_BODY_INVALID');}
    return classifyHealth(body,expectedVersion,expectedInstanceId);
  }catch{
    return notReady(timedOut?'RUNTIME_HEALTH_TIMEOUT':'RUNTIME_HEALTH_UNAVAILABLE');
  }finally{
    clearTimeout(timer);
    controller.abort();
    if(reader)reader.releaseLock();
  }
}
