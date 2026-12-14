import {createHash} from 'node:crypto';
import {SupabaseBusinessContinuityStore} from '../continuity/supabase-business-continuity-store.mjs';
import {BusinessRuntimeRegistry} from '../control/business-runtime-registry.mjs';
import {BusinessProjectAuthorizationCache} from '../runtime/business-project-authorization-cache.mjs';
import {RUNTIME_HEALTH_PRODUCT,ESSENTIALS_RUNTIME_VERSION} from '../runtime/runtime-health.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const CLIENT=/^[\x21-\x7e]{1,256}$/;
const ROLES=new Set(['ADMIN','PM','MEMBER']);
const PROFILES=new Set(['READ_ONLY','SAFE','STANDARD']);
const RPCS=new Set([
  'bc_auth_session_context','bc_schema_status','bc_member_profile','bc_runtime_list','bc_runtime_status',
  'bc_task_start','bc_checkpoint_append','bc_task_get','bc_task_complete',
  'bc_project_context','bc_history_search','bc_export_snapshot'
]);
const AUTH_DENIALS=new Set(['BUSINESS_AUTH_REQUIRED','BUSINESS_AUTH_SESSION_REVOKED',
  'BUSINESS_MEMBER_NOT_FOUND','BUSINESS_MEMBER_REVOKED']);
const MAX_RESPONSE_BYTES=1024*1024;
const MAX_REQUEST_BYTES=256*1024;
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const failure=message=>({data:null,error:{message}});
const safeCode=value=>typeof value==='string'&&/^BUSINESS_[A-Z0-9_]{3,80}$/.test(value)
  ?value:'BUSINESS_BACKEND_UNAVAILABLE';

function trustedResource(value){
  if(typeof value!=='string'||value.length>2048||/[\s\\?#]/.test(value))fail('BUSINESS_CONTROL_CONFIG_INVALID');
  let url;try{url=new URL(value);}catch{fail('BUSINESS_CONTROL_CONFIG_INVALID');}
  if(url.protocol!=='https:'||url.username||url.password||
     (url.href!==value&&!(url.pathname==='/'&&url.href===value+'/')))
    fail('BUSINESS_CONTROL_CONFIG_INVALID');
  return url.href;
}

async function readJson(response,aborted){
  if(!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''))
    fail('BUSINESS_CONTROL_RESPONSE_INVALID');
  const declared=response.headers.get('content-length');
  if(declared!==null&&(!/^[0-9]+$/.test(declared)||Number(declared)>MAX_RESPONSE_BYTES))
    fail('BUSINESS_CONTROL_RESPONSE_TOO_LARGE');
  if(!response.body)fail('BUSINESS_CONTROL_RESPONSE_INVALID');
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await Promise.race([reader.read(),aborted]);
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_RESPONSE_BYTES)fail('BUSINESS_CONTROL_RESPONSE_TOO_LARGE');
      chunks.push(value);
    }
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));}
    catch{fail('BUSINESS_CONTROL_RESPONSE_INVALID');}
  }finally{
    // Cancel without waiting for an untrusted body producer to finish cleanup.
    void reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

/**
 * Production control-plane composition for one fixed Supabase project.
 * forSession MUST be called only after createEssentialsTokenVerifier succeeds,
 * and its result is scoped to that verified HTTP request. JWT decoding below
 * binds the supplied bearer to authInfo; it does not verify its signature.
 * No token is returned by this adapter or stored in a shared member/token map.
 */
export function createEssentialsControlPlane({
  supabaseUrl,publishableKey,issuer,resource,clientIds,fetchImpl=globalThis.fetch,timeoutMs=5000
}={}){
  if(typeof supabaseUrl!=='string'||supabaseUrl.length>256||!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(supabaseUrl)||
     typeof publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]{16,512}$/.test(publishableKey)||
     typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<10||timeoutMs>30000||
     !Array.isArray(clientIds)||clientIds.length<1||clientIds.length>64||
     clientIds.some(value=>typeof value!=='string'||!CLIENT.test(value)))
    fail('BUSINESS_CONTROL_CONFIG_INVALID');
  const base=supabaseUrl.replace(/\/$/,''),resourceHref=trustedResource(resource),clients=new Set(clientIds);
  if(issuer!==base+'/auth/v1')fail('BUSINESS_CONTROL_CONFIG_INVALID');

  function tokenClaims(accessToken,expected){
    if(typeof accessToken!=='string'||accessToken.length>16384||
       !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(accessToken))fail('BUSINESS_AUTH_REQUIRED');
    let claims;
    try{claims=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(accessToken.split('.')[1],'base64url')));}
    catch{fail('BUSINESS_AUTH_REQUIRED');}
    if(!record(claims)||claims.iss!==issuer||claims.aud!==resource||!clients.has(claims.client_id)||
       !UUID.test(claims.sub??'')||!UUID.test(claims.session_id??'')||
       claims.role!=='authenticated'||claims.is_anonymous!==false||
       !Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(claims.iat)||claims.exp<=claims.iat||
       claims.exp<=Math.floor(Date.now()/1000)||claims.sub!==expected.subject||
       claims.session_id!==expected.sessionId||claims.client_id!==expected.clientId||
       (expected.expiresAt!==undefined&&claims.exp!==expected.expiresAt))fail('BUSINESS_AUTH_REQUIRED');
    return claims;
  }

  async function rpc(accessToken,name,args={},externalSignal,personalEnrollment=false){
    if(!RPCS.has(name)&&!(personalEnrollment&&name==='bc_runtime_enroll'))return failure('BUSINESS_RPC_NAME_INVALID');
    if(!record(args))return failure('BUSINESS_RPC_INPUT_INVALID');
    let requestBody;
    try{requestBody=JSON.stringify(args);}catch{return failure('BUSINESS_RPC_INPUT_INVALID');}
    if(typeof requestBody!=='string'||Buffer.byteLength(requestBody)>MAX_REQUEST_BYTES)return failure('BUSINESS_RPC_INPUT_INVALID');
    const controller=new AbortController();
    const signal=externalSignal?AbortSignal.any([controller.signal,externalSignal]):controller.signal;
    let abort;
    const aborted=new Promise((_,reject)=>{
      abort=()=>reject(Error('BUSINESS_BACKEND_UNAVAILABLE'));
      signal.addEventListener('abort',abort,{once:true});
    });
    const timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      if(signal.aborted)fail('BUSINESS_BACKEND_UNAVAILABLE');
      const response=await Promise.race([
        Promise.resolve().then(()=>fetchImpl(`${base}/rest/v1/rpc/${name}`,{
          method:'POST',redirect:'error',signal,headers:{'content-type':'application/json',accept:'application/json',
            apikey:publishableKey,authorization:`Bearer ${accessToken}`},body:requestBody
        })),aborted
      ]);
      if(response.redirected||response.status>=300&&response.status<400||response.status>=500||response.status===429)
        fail('BUSINESS_BACKEND_UNAVAILABLE');
      const body=await readJson(response,aborted);
      if(response.status!==200){
        if(AUTH_DENIALS.has(body?.message))return failure(body.message);
        if(response.status===401||response.status===403)return failure('BUSINESS_AUTH_REQUIRED');
        return failure(safeCode(body?.message));
      }
      if(!record(body))return failure('BUSINESS_CONTROL_RESPONSE_INVALID');
      return {data:body,error:null};
    }catch(error){return failure(safeCode(error?.message));}
    finally{
      clearTimeout(timer);signal.removeEventListener('abort',abort);controller.abort();
    }
  }

  async function resolveActiveSession({accessToken,subject,sessionId,clientId,signal}={}){
    try{tokenClaims(accessToken,{subject,sessionId,clientId});}
    catch{return {active:false};}
    const {data,error}=await rpc(accessToken,'bc_auth_session_context',{},signal);
    if(error){if(AUTH_DENIALS.has(error.message))return {active:false};fail(error.message);}
    if(data.active!==true||data.subject!==subject||data.sessionId!==sessionId||data.clientId!==clientId||
       !UUID.test(data.organizationId??'')||!SLUG.test(data.organizationSlug??'')||!ROLES.has(data.memberRole))
      return {active:false};
    return Object.freeze({active:true,subject,sessionId,clientId,organizationId:data.organizationId,
      organizationSlug:data.organizationSlug,memberRole:data.memberRole});
  }

  function forSession(authInfo,accessToken){
    const extra=authInfo?.extra;
    if(!record(authInfo)||!record(extra)||!clients.has(authInfo.clientId)||
       !(authInfo.resource instanceof URL)||authInfo.resource.href!==resourceHref||
       !UUID.test(extra.subject??'')||!UUID.test(extra.sessionId??'')||!UUID.test(extra.organizationId??'')||
       !SLUG.test(extra.organizationSlug??'')||!ROLES.has(extra.memberRole)||!Number.isSafeInteger(authInfo.expiresAt))
      fail('BUSINESS_AUTH_REQUIRED');
    const claims=tokenClaims(accessToken,{subject:extra.subject,sessionId:extra.sessionId,
      clientId:authInfo.clientId,expiresAt:authInfo.expiresAt});
    const identity=Object.freeze({subject:extra.subject,organizationId:extra.organizationId,
      organizationSlug:extra.organizationSlug,memberRole:extra.memberRole});
    const authenticatedMemberKey=issuer+'|'+identity.subject;
    const assertActive=()=>{if(Math.floor(Date.now()/1000)>=claims.exp)fail('BUSINESS_AUTH_REQUIRED');};
    let schemaPromise=null;
    async function schemaStatus(){
      assertActive();
      if(!schemaPromise)schemaPromise=(async()=>{
        const {data,error}=await rpc(accessToken,'bc_schema_status');
        if(error)fail(error.message);
        if(data.schema!=='private_business_control'||data.organizationInitialized!==true||
           data.organizationSlug!==identity.organizationSlug||data.role!==identity.memberRole)
          fail('BUSINESS_CONTROL_CONTEXT_MISMATCH');
        if(data.schemaVersion!==1||data.contractVersion!==1)fail('BUSINESS_CONTROL_SCHEMA_UNSUPPORTED');
        return Object.freeze({schema:data.schema,schemaVersion:data.schemaVersion,contractVersion:data.contractVersion,
          organizationInitialized:true,organizationSlug:data.organizationSlug,role:data.role});
      })().catch(error=>{schemaPromise=null;throw error;});
      return schemaPromise;
    }
    const authSession=Object.freeze({
      async ensureSession(){assertActive();return Object.freeze({active:true});},
      async rpc(name,args={}){
        try{
          assertActive();
          if(name==='bc_schema_status'){
            if(!record(args)||Object.keys(args).length)return failure('BUSINESS_RPC_INPUT_INVALID');
            return {data:await schemaStatus(),error:null};
          }
          return await rpc(accessToken,name,args);
        }catch(error){return failure(safeCode(error?.message));}
      }
    });
    const continuity=new SupabaseBusinessContinuityStore({authSession});
    const runtimeRegistry=new BusinessRuntimeRegistry({authSession});
    const authorization=new BusinessProjectAuthorizationCache({requireFresh:true,
      loadFresh:async({authenticatedMemberKey:actor,projectId})=>{
        if(actor!==authenticatedMemberKey)fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
        const [context,status]=await Promise.all([continuity.projectContext({projectId,limit:1}),schemaStatus()]);
        if(context.projectId!==projectId||!PROFILES.has(context.projectProfile)||
           !['TEAM','PRIVATE'].includes(context.collaborationMode)||typeof context.integrityVerified!=='boolean')
          fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
        return {projectId,authorized:true,projectProfile:context.projectProfile,organizationId:status.organizationSlug};
      }
    });
    async function getProfile(){
      assertActive();
      const {data,error}=await authSession.rpc('bc_member_profile');
      if(error)fail(error.message);
      const expectedId='prf_'+createHash('sha256').update(identity.organizationSlug+'\0'+identity.subject).digest('hex').slice(0,32);
      if(data.id!==expectedId)fail('BUSINESS_PROFILE_RPC_INVALID_RESPONSE');
      const profile={id:data.id};
      for(const key of ['name','email','nickname']){
        if(data[key]===undefined||data[key]===null)continue;
        if(typeof data[key]!=='string'||!data[key].trim()||data[key].length>(key==='email'?320:256)||
           /[\x00-\x1f\x7f]/.test(data[key])||(key==='email'&&!data[key].includes('@')))
          fail('BUSINESS_PROFILE_RPC_INVALID_RESPONSE');
        profile[key]=data[key];
      }
      return Object.freeze(profile);
    }
    async function listNodes(args={}){
      if(!record(args)||Object.keys(args).some(key=>key!=='limit'))fail('BUSINESS_RUNTIME_LIST_INPUT_INVALID');
      const limit=args.limit??50;
      if(!Number.isSafeInteger(limit)||limit<1||limit>50)fail('BUSINESS_RUNTIME_LIST_INPUT_INVALID');
      const data=await runtimeRegistry.list();
      if(!Array.isArray(data.nodes)||!Number.isSafeInteger(data.count)||data.count!==data.nodes.length)
        fail('BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE');
      const nodes=data.nodes.slice(0,limit).map(node=>{
        if(!record(node)||!UUID.test(node.nodeId??'')||typeof node.nodeName!=='string'||!node.nodeName.trim()||
           node.nodeName.length>128||/[\x00-\x1f\x7f]/.test(node.nodeName)||
           !['PERSONAL_NODE','SHARED_NODE'].includes(node.nodeType)||node.lifecycle!=='APPROVED'||
           typeof node.ownedByCaller!=='boolean'||typeof node.sharedHostPowerEnabled!=='boolean'||
           (node.nodeType==='PERSONAL_NODE'&&!node.ownedByCaller))fail('BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE');
        const clean={nodeId:node.nodeId,nodeName:node.nodeName,nodeType:node.nodeType,lifecycle:node.lifecycle,
          ownedByCaller:node.ownedByCaller,sharedHostPowerEnabled:node.sharedHostPowerEnabled};
        for(const key of ['lastSeenAt','leaseExpiresAt']){
          if(node[key]===undefined||node[key]===null)continue;
          if(typeof node[key]!=='string'||node[key].length>64||!Number.isFinite(Date.parse(node[key])))
            fail('BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE');
          clean[key]=node[key];
        }
        return Object.freeze(clean);
      });
      return Object.freeze({nodes:Object.freeze(nodes),count:nodes.length,totalCount:data.count});
    }
    // Local enrollment command only; never exposed as a generic MCP RPC.
    function validatePersonalNode({nodeId,nodeName,organizationSlug}={}){
      assertActive();
      if(organizationSlug!==identity.organizationSlug)fail('BUSINESS_CONTROL_CONTEXT_MISMATCH');
      if(typeof nodeId!=='string'||!UUID.test(nodeId)||typeof nodeName!=='string'||
        !nodeName.trim()||nodeName!==nodeName.trim()||nodeName.length>128||
        /[\x00-\x1f\x7f]/.test(nodeName))fail('BUSINESS_RUNTIME_INPUT_INVALID');
    }
    function personalNodeResult(data,{nodeId,nodeName}){
      if(!record(data)||data.nodeId!==nodeId||data.nodeName!==nodeName||
        data.nodeType!=='PERSONAL_NODE'||data.ownedByCaller!==true||
        data.sharedHostPowerEnabled!==false||!['PENDING','APPROVED','REVOKED'].includes(data.lifecycle))
        fail('BUSINESS_RUNTIME_NODE_DENIED');
      return Object.freeze({nodeId,nodeName,nodeType:'PERSONAL_NODE',lifecycle:data.lifecycle,
        ownedByCaller:true,sharedHostPowerEnabled:false,approvalRequired:data.lifecycle==='PENDING',
        transportConnected:false,ready:false,productRuntimeReady:false});
    }
    async function personalNodeStatus(input){
      validatePersonalNode(input);
      await schemaStatus();
      return personalNodeResult(await runtimeRegistry.status(input.nodeId),input);
    }
    async function enrollPersonalNode(input){
      validatePersonalNode(input);
      if(typeof input.operationId!=='string'||!UUID.test(input.operationId))fail('BUSINESS_RUNTIME_INPUT_INVALID');
      await schemaStatus();
      assertActive();
      const {data,error}=await rpc(accessToken,'bc_runtime_enroll',{
        p_node_id:input.nodeId,p_node_name:input.nodeName,p_node_type:'PERSONAL_NODE',
        p_operation_id:input.operationId,p_approve:false,p_shared_host_power_enabled:false
      },undefined,true);
      if(error)fail(['BUSINESS_BACKEND_UNAVAILABLE','BUSINESS_CONTROL_RESPONSE_INVALID',
        'BUSINESS_CONTROL_RESPONSE_TOO_LARGE'].includes(error.message)?
        'BUSINESS_NODE_ENROLLMENT_UNCERTAIN':error.message);
      // Idempotency receipts can predate approval/revocation. Read fresh status.
      try{
        personalNodeResult(data,input);
        return await personalNodeStatus(input);
      }catch{fail('BUSINESS_NODE_ENROLLMENT_STATUS_UNCONFIRMED');}
    }
    async function getStatus(){
      const status=await schemaStatus();
      return Object.freeze({product:RUNTIME_HEALTH_PRODUCT,version:ESSENTIALS_RUNTIME_VERSION,
        organizationId:identity.organizationId,organizationSlug:status.organizationSlug,memberRole:status.role,
        schemaVersion:status.schemaVersion,contractVersion:status.contractVersion,
        controlPlaneStatus:'AUTHENTICATED_RPC_READY',
        capabilities:Object.freeze({continuity:'CONFIGURED',runtimeRegistry:'CONFIGURED'})});
    }
    return Object.freeze({authenticatedMemberKey,authSession,continuity,runtimeRegistry,getProfile,listNodes,getStatus,personalNodeStatus,enrollPersonalNode,
      authorizeProject:args=>authorization.authorize(args)});
  }
  return Object.freeze({resolveActiveSession,forSession});
}
