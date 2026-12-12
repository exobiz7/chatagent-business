import {isAbsolute} from 'node:path';
import {getRuntimePlatform} from '../runtime-platform.mjs';
import {resolveBusinessRuntimeRoute} from '../../runtime/business-runtime-router.mjs';
import {createReadOnlyFileAdapter} from './read-only-files.mjs';
import {FILE_READ_CONTRACT,FILE_READ_METHODS,parseFileReadInput} from './read-contract.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA=/^[a-f0-9]{64}$/;
const PLATFORMS=new Set(['macos','windows','linux']);
const PROFILES=new Set(['READ_ONLY','SAFE','STANDARD']);
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const configInvalid=()=>fail('BUSINESS_FILE_READ_BRIDGE_CONFIG_INVALID');
const safeError=(error,fallback)=>{
  const message=typeof error?.message==='string'?error.message:'';
  return Error(/^BUSINESS_[A-Z0-9_]{3,80}$/.test(message)?message:fallback);
};

function member(value){
  if(typeof value!=='string'||value.length<8||value.length>512||/[\0\r\n]/.test(value))
    fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
  return value;
}
async function contextCall(call,fallback){
  try{return await call();}catch(error){throw safeError(error,fallback);}
}
function authorization(value,projectId){
  if(!record(value)||value.projectId!==projectId||value.authorized!==true||
    value.authorizationSource!=='CONTROL_PLANE'||!PROFILES.has(value.projectProfile)||
    typeof value.organizationId!=='string'||!value.organizationId||value.organizationId.length>128||
    value.organizationId.trim()!==value.organizationId||/[\x00-\x1f\x7f]/.test(value.organizationId)||
    (value.expiresAt!==undefined&&(!Number.isSafeInteger(value.expiresAt)||value.expiresAt<=Date.now())))
    fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
  return Object.freeze({projectId,projectProfile:value.projectProfile,organizationId:value.organizationId});
}
function localNode(value,nodeId){
  if(!record(value)||value.nodeId!==nodeId||!['PERSONAL_NODE','SHARED_NODE'].includes(value.nodeType)||
    !['PENDING','APPROVED','REVOKED'].includes(value.lifecycle)||typeof value.ownedByCaller!=='boolean'||
    typeof value.sharedHostPowerEnabled!=='boolean')fail('BUSINESS_RUNTIME_NODE_DENIED');
  if(value.nodeType!=='PERSONAL_NODE')fail('BUSINESS_ESSENTIALS_PERSONAL_NODE_REQUIRED');
  if(value.ownedByCaller!==true)fail('BUSINESS_PERSONAL_NODE_OWNER_MISMATCH');
  if(value.lifecycle!=='APPROVED')
    fail(value.lifecycle==='REVOKED'?'BUSINESS_RUNTIME_NODE_REVOKED':'BUSINESS_RUNTIME_NODE_PENDING');
  return Object.freeze({nodeId,nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',ownedByCaller:true,
    sharedHostPowerEnabled:value.sharedHostPowerEnabled});
}
function localMapping(value,{projectId,nodeId,platform}){
  if(!record(value)||value.projectId!==projectId||value.runtimeNodeId!==nodeId||
    !(value.platform===platform||(value.platform===undefined&&platform!=='windows'))||
    !Number.isSafeInteger(value.mappingRevision)||value.mappingRevision<1||typeof value.canonicalPath!=='string')
    fail('BUSINESS_RUNTIME_MAPPING_INVALID');
  return Object.freeze({projectId,runtimeNodeId:nodeId,platform,mappingRevision:value.mappingRevision,
    canonicalPath:value.canonicalPath});
}

// An optional, isolated session bridge. CONFIGURED means that the read contract
// can be attempted; it is not installation validation or product readiness.
// No product runtime registers this bridge, and no macOS path is replaced.
export function createReadOnlyRuntimeBridge(config={}){
  if(!record(config)||Object.keys(config).some(key=>!['support','nodeIdentity','workspaceRegistry','helperConfig'].includes(key)))
    configInvalid();
  const {support='SUPPORTED',nodeIdentity,workspaceRegistry,helperConfig}=config;
  if(!['SUPPORTED','UNSUPPORTED'].includes(support))configInvalid();
  let identity=null,helper=null;
  if(nodeIdentity!==undefined){
    if(!record(nodeIdentity)||!UUID.test(nodeIdentity.nodeId??'')||!PLATFORMS.has(nodeIdentity.platform))configInvalid();
    identity=Object.freeze({nodeId:nodeIdentity.nodeId,platform:nodeIdentity.platform});
  }
  if(workspaceRegistry!==undefined&&(!record(workspaceRegistry)||!UUID.test(workspaceRegistry.nodeId??'')||
    typeof workspaceRegistry.resolveProject!=='function'||(identity&&workspaceRegistry.nodeId!==identity.nodeId)))
    configInvalid();
  if(helperConfig!==undefined&&helperConfig!==null){
    if(!record(helperConfig)||Object.keys(helperConfig).some(key=>!['binary','expectedBinarySha256'].includes(key))||
      typeof helperConfig.binary!=='string'||!isAbsolute(helperConfig.binary)||helperConfig.binary.length>4096||
      /[\x00-\x1f\x7f]/.test(helperConfig.binary)||!SHA.test(helperConfig.expectedBinarySha256??''))configInvalid();
    helper=Object.freeze({binary:helperConfig.binary,expectedBinarySha256:helperConfig.expectedBinarySha256});
  }
  if((identity===null)!==(workspaceRegistry===undefined)||
    (helper!==null&&(identity===null||workspaceRegistry===undefined)))configInvalid();
  let platform=null;
  try{platform=getRuntimePlatform().platform;}
  catch(error){
    if(!['BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED','BUSINESS_RUNTIME_ARCH_UNSUPPORTED'].includes(error?.message))configInvalid();
  }
  const unsupported=support==='UNSUPPORTED'||platform===null||(identity!==null&&identity.platform!==platform);
  const state=unsupported?'UNSUPPORTED':helper===null?'UNCONFIGURED':'CONFIGURED';
  if(state==='CONFIGURED'&&(!identity||!workspaceRegistry))configInvalid();
  const resolveProject=state==='CONFIGURED'?workspaceRegistry.resolveProject.bind(workspaceRegistry):null;
  const readiness=Object.freeze({state,ready:false,productRuntimeReady:false,
    files:Object.freeze({read:state==='CONFIGURED',write:false}),mutations:false,credentials:false,remoteDevices:false});

  function forSession(controlSession,options={}){
    if(!record(options)||Object.keys(options).some(key=>key!=='authenticatedMemberKey'))
      fail('BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID');
    const authenticatedMemberKey=member(options.authenticatedMemberKey);
    if(!record(controlSession)||controlSession.authenticatedMemberKey!==authenticatedMemberKey||
      (state==='CONFIGURED'&&(typeof controlSession.authorizeProject!=='function'||
        typeof controlSession.runtimeRegistry?.status!=='function')))
      fail('BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID');
    const authorizeProject=state==='CONFIGURED'?controlSession.authorizeProject.bind(controlSession):null;
    const status=state==='CONFIGURED'?controlSession.runtimeRegistry.status.bind(controlSession.runtimeRegistry):null;

    const files=Object.freeze(Object.fromEntries(FILE_READ_METHODS.map(method=>[method,async(value={})=>{
      try{
        if(!record(value))fail('BUSINESS_FILE_READ_INPUT_INVALID');
        if(value.authenticatedMemberKey!==undefined&&value.authenticatedMemberKey!==authenticatedMemberKey)
          fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
        if(identity&&value.runtimeNodeId!==undefined&&value.runtimeNodeId!==identity.nodeId)
          fail('BUSINESS_RUNTIME_NODE_MISMATCH');
        if(state!=='CONFIGURED')fail(state==='UNCONFIGURED'?'BUSINESS_FILE_READ_UNCONFIGURED':'BUSINESS_FILE_READ_UNSUPPORTED');
        // Only these validated internal fields are removed. Every other field
        // reaches the shared strict parser, including root/helper/OS overrides.
        const pure={...value};delete pure.authenticatedMemberKey;delete pure.runtimeNodeId;
        const args=parseFileReadInput(method,pure),projectId=args.projectId;
        const auth=authorization(await contextCall(()=>authorizeProject({authenticatedMemberKey,projectId}),
          'BUSINESS_PROJECT_AUTHORIZATION_DENIED'),projectId);
        const node=localNode(await contextCall(()=>status(identity.nodeId),'BUSINESS_RUNTIME_NODE_DENIED'),identity.nodeId);
        const mapping=localMapping(await contextCall(()=>resolveProject(projectId),'BUSINESS_RUNTIME_MAPPING_INVALID'),
          {projectId,nodeId:identity.nodeId,platform});
        // One exact local route, with a fresh successful node response above.
        // Cached leases and implicit selection of another node are never used.
        const route=resolveBusinessRuntimeRoute({projectId,runtimeNodeId:identity.nodeId,
          toolName:FILE_READ_CONTRACT[method].toolName,routes:[{node,mapping}],controlReachable:true});
        const project=Object.freeze({projectId,displayName:projectId,hostRoot:route.localProjectRoot,
          profile:auth.projectProfile,enabled:true,rootAvailable:true});
        const organization=Object.freeze({organizationId:auth.organizationId});
        const registry=Object.freeze({organization:()=>organization,resolve:requested=>{
          if(requested!==projectId)fail('BUSINESS_PROJECT_UNKNOWN');
          return project;
        }});
        const adapter=createReadOnlyFileAdapter({registry,...helper});
        return await adapter[method](args);
      }catch(error){throw safeError(error,'BUSINESS_FILE_READ_FAILED');}
    }])));
    return Object.freeze({files});
  }
  return Object.freeze({getReadiness:()=>readiness,forSession});
}
