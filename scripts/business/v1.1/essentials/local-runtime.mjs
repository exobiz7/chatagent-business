import {AsyncLocalStorage} from 'node:async_hooks';
import {promises as fs,constants as C} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,isAbsolute,win32} from 'node:path';
import {BusinessSafeFileService} from '../runtime/business-safe-file-service.mjs';
import {BusinessRuntimeMappingService} from '../runtime/business-runtime-mapping-service.mjs';
import {BusinessIsolatedProcessService} from '../runtime/business-isolated-process-service.mjs';
import {assertRuntimeAuthorization} from '../control/runtime-authorization-lease.mjs';
import {getRuntimePlatform} from '../platform/runtime-platform.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA=/^[a-f0-9]{64}$/;
const FILE_METHODS=['listDirectory','getPathInfo','readFile','getFileHash','createDirectory','createFile','replaceFile','patchFile'];
const WRITE_METHODS=new Set(['createDirectory','createFile','replaceFile','patchFile']);
const PROCESS_METHODS=['startIsolated','getStatus','readOutput','terminateJob'];
const NATIVE_KINDS=['Create','Replace','Mkdir'];
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const capability=(ready,status)=>({ready,status});
const safeCode=(error,fallback)=>/^BUSINESS_[A-Z0-9_]{3,80}$/.test(error?.message??'')?error.message:fallback;
const actor=value=>{
  if(typeof value!=='string'||value.length<8||value.length>512||/[\0\r\n]/.test(value))fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
  return value;
};

// Startup checks only. The existing native wrappers recheck before every effect.
// Their validators are private, so no helper is spawned to probe its readiness.
async function verifyNativeHelpers(config){
  for(const kind of NATIVE_KINDS){
    const binary=config['native'+kind+'Binary'],expected=config['native'+kind+'Sha256'];
    if(typeof binary!=='string'||!isAbsolute(binary)||!SHA.test(expected??''))fail('BUSINESS_NATIVE_FILE_HELPER_CONFIG_INVALID');
    const parent=dirname(binary);
    if(await fs.realpath(binary)!==binary||await fs.realpath(parent)!==parent)fail('BUSINESS_NATIVE_FILE_HELPER_UNSAFE');
    const ps=await fs.lstat(parent),uid=process.getuid();
    if(!ps.isDirectory()||ps.isSymbolicLink()||(ps.mode&0o077)!==0||ps.uid!==uid)fail('BUSINESS_NATIVE_FILE_HELPER_UNSAFE');
    const fd=await fs.open(binary,C.O_RDONLY|C.O_NOFOLLOW);
    try{
      const st=await fd.stat();
      if(!st.isFile()||st.nlink!==1||(st.mode&0o077)!==0||(st.mode&0o100)===0||st.uid!==uid)
        fail('BUSINESS_NATIVE_FILE_HELPER_UNSAFE');
      if(createHash('sha256').update(await fd.readFile()).digest('hex')!==expected)
        fail('BUSINESS_NATIVE_FILE_HELPER_HASH_MISMATCH');
    }finally{await fd.close();}
    await fs.access(binary,C.X_OK);
  }
}

function publicMapping(value,{projectId,runtimeNodeId,unmapped=false}={}){
  if(!record(value)||value.projectId!==projectId||value.runtimeNodeId!==runtimeNodeId||
     !SLUG.test(projectId??'')||!Number.isSafeInteger(value.mappingRevision)||value.mappingRevision<1)
    fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
  const out={projectId,runtimeNodeId,mappingRevision:value.mappingRevision};
  if(unmapped){if(value.unmapped!==true)fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');return {...out,unmapped:true};}
  const relative=value.workspaceRelativePath;
  if(!SLUG.test(value.workspaceRootId??'')||typeof relative!=='string'||relative.length>4096||
     isAbsolute(relative)||win32.isAbsolute(relative)||/[\x00-\x1f\x7f\\]/.test(relative)||
     (relative!==''&&relative.split('/').some(x=>!x||x==='.'||x==='..')))
    fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
  return {...out,workspaceRootId:value.workspaceRootId,workspaceRelativePath:relative,
    ...(value.mapped===true?{mapped:true}:{})};
}

export function createEssentialsLocalRuntime({nodeIdentity,workspaceRegistry,audit,bindings,nativeConfig,execManagerFactory}={}){
  if(!record(nodeIdentity)||nodeIdentity.schemaVersion!==1||!UUID.test(nodeIdentity.nodeId??'')||
     typeof nodeIdentity.nodeName!=='string'||nodeIdentity.nodeName.length<1||nodeIdentity.nodeName.length>128||
     !Number.isSafeInteger(nodeIdentity.createdAt)||nodeIdentity.createdAt<=0||
     !['macos','windows','linux'].includes(nodeIdentity.platform)||
     !workspaceRegistry||workspaceRegistry.nodeId!==nodeIdentity.nodeId||
     ['read','mapProject','unmapProject','resolveProject','listMappings','listWorkspaceRoots'].some(k=>typeof workspaceRegistry[k]!=='function')||
     !audit||typeof audit.append!=='function'||typeof audit.verify!=='function'||
     !(execManagerFactory===undefined||typeof execManagerFactory==='function')||
     (execManagerFactory&&(!bindings||['bind','lookupForActor','snapshot'].some(k=>typeof bindings[k]!=='function'))))
    fail('BUSINESS_ESSENTIALS_LOCAL_RUNTIME_CONFIG_INVALID');
  const nodeId=nodeIdentity.nodeId,nodePlatform=nodeIdentity.platform;
  let platform;try{platform=getRuntimePlatform().platform;}catch{platform='unsupported';}
  const supported=platform==='macos'&&process.platform==='darwin'&&nodePlatform==='macos'&&typeof process.getuid==='function';
  const keys=NATIVE_KINDS.flatMap(kind=>['native'+kind+'Binary','native'+kind+'Sha256']);
  const configured=record(nativeConfig)&&keys.every(k=>typeof nativeConfig[k]==='string'&&nativeConfig[k]);
  const safeNativeConfig=configured?Object.freeze(Object.fromEntries(keys.map(k=>[k,nativeConfig[k]]))):null;
  const context=new AsyncLocalStorage();
  let state='NEW',initializePromise=null,closePromise=null,isolated=null,execInitialized=false;
  let mapping=capability(false,'NOT_INITIALIZED'),files={...capability(false,'NOT_INITIALIZED'),read:false,write:false};
  let processes=capability(false,execManagerFactory?'NOT_INITIALIZED':'NOT_CONFIGURED');

  function execHealthy(){
    try{return processes.ready&&(!isolated?.exec?.healthy||isolated.exec.healthy()===true);}
    catch{return false;}
  }
  function getReadiness(){
    const active=state==='INITIALIZED',processReady=active&&execHealthy();
    const ready=active&&supported&&mapping.ready&&files.ready&&processReady;
    return Object.freeze({ready,state:active?(ready?'READY':'DEGRADED'):state,platform,nodePlatform,
      capabilities:Object.freeze({
        mapping:Object.freeze({...mapping,ready:active&&mapping.ready}),
        files:Object.freeze({...files,ready:active&&files.ready,read:active&&files.read,write:active&&files.write}),
        isolatedProcesses:Object.freeze({...processes,ready:processReady,
          ...(processes.ready&&!processReady&&active?{status:'BUSINESS_ISOLATED_PROCESS_UNAVAILABLE'}:{})})
      })});
  }
  function assertActive(){
    if(state==='CLOSING'||state==='CLOSED')fail('BUSINESS_LOCAL_RUNTIME_CLOSED');
    if(!supported)fail('BUSINESS_ESSENTIALS_PLATFORM_UNAVAILABLE');
    if(state!=='INITIALIZED')fail('BUSINESS_LOCAL_RUNTIME_NOT_INITIALIZED');
  }
  async function initialize(){
    if(state==='CLOSING'||state==='CLOSED')fail('BUSINESS_LOCAL_RUNTIME_CLOSED');
    if(initializePromise)return initializePromise;
    state='INITIALIZING';
    initializePromise=(async()=>{
      if(!supported){
        mapping=capability(false,'BUSINESS_ESSENTIALS_PLATFORM_UNAVAILABLE');
        files={...mapping,read:false,write:false};processes={...mapping};
        state='UNAVAILABLE';return getReadiness();
      }
      try{workspaceRegistry.read();mapping=capability(true,'READY');}
      catch(error){mapping=capability(false,safeCode(error,'BUSINESS_LOCAL_MAPPING_STATE_INVALID'));}
      let auditReady=false;
      try{audit.verify();auditReady=true;}catch{}
      files={...capability(false,configured?'BUSINESS_NATIVE_FILE_HELPER_UNAVAILABLE':'NOT_CONFIGURED'),read:mapping.ready&&configured,write:false};
      if(files.read&&auditReady){
        try{await verifyNativeHelpers(safeNativeConfig);files={...capability(true,'READY'),read:true,write:true};}
        catch(error){files.status=safeCode(error,'BUSINESS_NATIVE_FILE_HELPER_UNAVAILABLE');}
      }else if(!auditReady)files.status='BUSINESS_LOCAL_AUDIT_UNAVAILABLE';
      if(state==='CLOSING')return getReadiness();
      if(execManagerFactory&&mapping.ready&&auditReady){
        try{
          bindings.snapshot();
          isolated=new BusinessIsolatedProcessService({registry:bindings,audit,execManagerFactory,
            authorizeProject:args=>{
              const scope=context.getStore();if(!scope)fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
              return scope.authorizeProject(args);
            },
            loadRoutes:args=>{
              const scope=context.getStore();if(!scope)fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
              return scope.loadRoutes(args);
            }});
          const result=await isolated.initialize();
          if(result?.ready!==true)fail('BUSINESS_ISOLATED_PROCESS_UNAVAILABLE');
          execInitialized=true;
          processes=capability(true,'READY');
        }catch(error){processes=capability(false,safeCode(error,'BUSINESS_ISOLATED_PROCESS_UNAVAILABLE'));}
      }else if(execManagerFactory)processes=capability(false,auditReady?'BUSINESS_LOCAL_MAPPING_STATE_INVALID':'BUSINESS_LOCAL_AUDIT_UNAVAILABLE');
      if(state!=='CLOSING')state='INITIALIZED';
      return getReadiness();
    })();
    return initializePromise;
  }
  async function close(){
    if(closePromise)return closePromise;
    state='CLOSING';
    closePromise=(async()=>{
      try{if(initializePromise)await initializePromise;}
      finally{
        try{if(execInitialized)await isolated.close();}
        finally{state='CLOSED';context.disable();}
      }
      return getReadiness();
    })();
    return closePromise;
  }

  function forSession(controlSession,{authenticatedMemberKey}={}){
    authenticatedMemberKey=actor(authenticatedMemberKey);
    if(!record(controlSession)||controlSession.authenticatedMemberKey!==authenticatedMemberKey||
       typeof controlSession.authorizeProject!=='function'||typeof controlSession.runtimeRegistry?.status!=='function')
      fail('BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID');
    if(state==='CLOSING'||state==='CLOSED')fail('BUSINESS_LOCAL_RUNTIME_CLOSED');
    const checkedArgs=(args={},requireNode=false)=>{
      if(!record(args))fail('BUSINESS_TOOL_INPUT_INVALID');
      if(args.authenticatedMemberKey!==undefined&&args.authenticatedMemberKey!==authenticatedMemberKey)fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
      if(requireNode&&args.runtimeNodeId===undefined)fail('BUSINESS_RUNTIME_NODE_REQUIRED');
      if(args.runtimeNodeId!==undefined&&args.runtimeNodeId!==nodeId)fail('BUSINESS_RUNTIME_NODE_MISMATCH');
      return {...args,authenticatedMemberKey,runtimeNodeId:nodeId};
    };
    const authorizeProject=async args=>{
      if(args.authenticatedMemberKey!==authenticatedMemberKey)fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
      return controlSession.authorizeProject({authenticatedMemberKey,projectId:args.projectId});
    };
    const runtimeRegistry={status:async requested=>{
      if(requested!==nodeId)fail('BUSINESS_RUNTIME_NODE_MISMATCH');
      const node=await controlSession.runtimeRegistry.status(nodeId);
      if(!record(node)||node.nodeId!==nodeId||typeof node.sharedHostPowerEnabled!=='boolean')fail('BUSINESS_RUNTIME_NODE_DENIED');
      if(node.nodeType!=='PERSONAL_NODE')fail('BUSINESS_ESSENTIALS_PERSONAL_NODE_REQUIRED');
      assertRuntimeAuthorization({node,controlReachable:true});
      return node;
    }};
    const loadRoutes=async args=>{
      if(args.authenticatedMemberKey!==authenticatedMemberKey)fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
      const node=await runtimeRegistry.status(nodeId),localMapping=workspaceRegistry.resolveProject(args.projectId);
      if(localMapping?.runtimeNodeId!==nodeId||localMapping?.projectId!==args.projectId)fail('BUSINESS_RUNTIME_NODE_MISMATCH');
      return {routes:[{node,mapping:localMapping}],controlReachable:true};
    };
    const scope=Object.freeze({authorizeProject,loadRoutes});
    const fileService=safeNativeConfig?new BusinessSafeFileService({authorizeProject,loadRoutes,audit,nativeConfig:safeNativeConfig}):null;
    const mappingService=new BusinessRuntimeMappingService({workspaceRegistry,runtimeRegistry,
      authorizeProject:projectId=>authorizeProject({authenticatedMemberKey,projectId})});
    const sessionFiles=Object.freeze(Object.fromEntries(FILE_METHODS.map(method=>[method,async(args={})=>{
      const input=checkedArgs(args);assertActive();
      if(!files.read||!fileService)fail('BUSINESS_FILE_SERVICE_UNAVAILABLE');
      if(WRITE_METHODS.has(method)&&!files.write)fail('BUSINESS_FILE_WRITE_UNAVAILABLE');
      return fileService[method](input);
    }])));
    const sessionMapping=Object.freeze({
      mapProject:async(args={})=>{
        const input=checkedArgs(args,true);assertActive();
        if(Object.hasOwn(input,'expectedGitRemoteUrl'))fail('BUSINESS_ESSENTIALS_GIT_UNAVAILABLE');
        if(!mapping.ready)fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
        const value=await mappingService.mapProject(input);
        if(value?.mapped!==true)fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
        return publicMapping(value,{projectId:input.projectId,runtimeNodeId:nodeId});
      },
      unmapProject:async(args={})=>{
        const input=checkedArgs(args,true);assertActive();
        if(Object.hasOwn(input,'expectedGitRemoteUrl'))fail('BUSINESS_ESSENTIALS_GIT_UNAVAILABLE');
        if(!mapping.ready)fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
        const value=await mappingService.unmapProject(input);
        return publicMapping(value,{projectId:input.projectId,runtimeNodeId:nodeId,unmapped:true});
      }
    });
    const sessionProcesses=Object.freeze(Object.fromEntries(PROCESS_METHODS.map(method=>[method,async(args={})=>{
      const input=checkedArgs(args);assertActive();
      if(!isolated||!execHealthy())fail('BUSINESS_ISOLATED_PROCESS_UNAVAILABLE');
      return context.run(scope,()=>isolated[method](input));
    }])));
    const augmentNodes=raw=>{
      if(!record(raw)||!Array.isArray(raw.nodes))fail('BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE');
      const nodes=raw.nodes.map(node=>{
        if(!record(node)||!UUID.test(node.nodeId??'')||typeof node.nodeName!=='string'||node.nodeName.length>128||
           !['PERSONAL_NODE','SHARED_NODE'].includes(node.nodeType)||!['PENDING','APPROVED','REVOKED'].includes(node.lifecycle)||
           typeof node.ownedByCaller!=='boolean'||typeof node.sharedHostPowerEnabled!=='boolean'||
           (node.lastSeenAt!==undefined&&typeof node.lastSeenAt!=='string')||
           (node.leaseExpiresAt!==undefined&&typeof node.leaseExpiresAt!=='string'))
          fail('BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE');
        const out=Object.fromEntries(['nodeId','nodeName','nodeType','lifecycle','ownedByCaller','sharedHostPowerEnabled','lastSeenAt','leaseExpiresAt']
          .filter(k=>Object.hasOwn(node,k)).map(k=>[k,node[k]]));
        if(state==='INITIALIZED'&&mapping.ready&&node.nodeId===nodeId&&node.nodeType==='PERSONAL_NODE'&&node.ownedByCaller===true&&node.lifecycle==='APPROVED'){
          out.mappedProjects=workspaceRegistry.listMappings().map(m=>publicMapping(m,{projectId:m.projectId,runtimeNodeId:nodeId}));
          out.workspaceRoots=workspaceRegistry.listWorkspaceRoots().map(root=>{
            if(!record(root)||!SLUG.test(root.workspaceRootId??'')||typeof root.label!=='string'||root.label.length>128)
              fail('BUSINESS_LOCAL_MAPPING_STATE_INVALID');
            return {workspaceRootId:root.workspaceRootId,label:root.label};
          });
          out.localRuntimeReady=getReadiness().ready;
        }
        return out;
      });
      return {count:nodes.length,nodes,...(Number.isSafeInteger(raw.totalCount)&&raw.totalCount>=nodes.length?{totalCount:raw.totalCount}:{})};
    };
    return Object.freeze({files:sessionFiles,mapping:sessionMapping,processes:sessionProcesses,augmentNodes});
  }
  return Object.freeze({initialize,close,forSession,getReadiness});
}
