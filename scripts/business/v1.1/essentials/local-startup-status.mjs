import {getRuntimePlatform} from '../platform/runtime-platform.mjs';

// First-run status only. Never load configuration, credentials or adapters.
// Host metadata is not an attestation of an installed/approved execution node.
export function describeLocalStartupStatus({configurationProvided=false,nodePlatform=process.platform,arch=process.arch}={}){
  let hostPlatform=null,hostArch=null,nativeAdapterStatus,nextAction;
  try{
    const host=getRuntimePlatform({nodePlatform,arch});
    hostPlatform=host.platform;hostArch=host.arch;
    nativeAdapterStatus=hostPlatform==='macos'?'MACOS_BOOTSTRAP_NOT_CHECKED':'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE';
    nextAction=hostPlatform==='macos'?
      'Prepare the documented public configuration and native prerequisites before running setup.':
      'Local native setup is not available on this host in the current build. Do not bypass the adapter boundary.';
  }catch(error){
    if(!['BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED','BUSINESS_RUNTIME_ARCH_UNSUPPORTED'].includes(error?.message))throw error;
    nativeAdapterStatus=error.message;
    nextAction='Use a supported host platform and architecture; native installation is not verified.';
  }
  return Object.freeze({state:'LOCAL_PREREQUISITES_NOT_VERIFIED',hostPlatform,hostArch,
    configurationState:configurationProvided?'PROVIDED_NOT_VALIDATED':'NOT_PROVIDED',
    nativeAdapterStatus,nextAction,ready:false,productRuntimeReady:false});
}

// Offline first-run diagnostic; this does not assemble or initialize a runtime.
// Reuse the public config and local state readers, never audit/binding keys,
// credential stores, native helper execution, network or process management.
export async function describeLocalDoctor({configurationPath}={}){
  const status=describeLocalStartupStatus({configurationProvided:!!configurationPath});
  const checks={configuration:'NOT_CHECKED',nodeIdentity:'NOT_CHECKED',workspaceMapping:'NOT_CHECKED',
    auditAndBindingIntegrity:'NOT_CHECKED',nativeHelpers:'NOT_CHECKED',isolatedExecution:'NOT_CHECKED',
    authenticationAndApproval:'NOT_CHECKED',connection:'NOT_CHECKED'};
  const report=(blocker,nextAction)=>Object.freeze({...status,state:'LOCAL_DOCTOR_INCOMPLETE',
    configurationState:checks.configuration==='VALIDATED'?'VALIDATED':
      checks.configuration==='BUSINESS_ESSENTIALS_CONFIG_UNSAFE'?'UNSAFE':
      checks.configuration==='BUSINESS_ESSENTIALS_CONFIG_INVALID'?'INVALID':status.configurationState,
    checks:Object.freeze({...checks}),blocker,nextAction,ready:false,productRuntimeReady:false});
  if(status.hostPlatform!=='macos'||process.platform!=='darwin')
    return report(status.nativeAdapterStatus,'Local initialization remains unavailable on this platform; do not bypass the adapter boundary.');
  if(typeof process.getuid!=='function'||process.getuid()<=0)
    return report('BUSINESS_USER_SESSION_REQUIRED','Run the product in an ordinary user session.');
  if(!configurationPath){
    checks.configuration='NOT_PROVIDED';
    return report('BUSINESS_ESSENTIALS_CONFIG_INVALID','Prepare the documented public configuration.');
  }
  let loadEssentialsConfig;
  try{({loadEssentialsConfig}=await import('./public-config.mjs'));}
  catch{return report('BUSINESS_DOCTOR_DEPENDENCIES_UNAVAILABLE','Check the installed product dependencies; no installation or repair was attempted.');}
  let config;
  try{config=loadEssentialsConfig(configurationPath);checks.configuration='VALIDATED';}
  catch(error){
    const code=error?.message==='BUSINESS_ESSENTIALS_CONFIG_UNSAFE'?
      'BUSINESS_ESSENTIALS_CONFIG_UNSAFE':'BUSINESS_ESSENTIALS_CONFIG_INVALID';
    checks.configuration=code;
    return report(code,'Review the documented public configuration; no configuration was changed.');
  }
  if(!config.localRuntime)return report('BUSINESS_LOCAL_SETUP_REQUIRED','Configure the documented local runtime before setup.');
  if(config.localRuntime.readProvider!==undefined)
    return report('BUSINESS_OPTIONAL_READ_PROVIDER_NOT_ACTIVATED','The optional read provider is not activated in this build; do not bypass this boundary.');
  const local=config.localRuntime;
  let identity;
  try{
    const {loadRuntimeNodeIdentity}=await import('../control/runtime-node-identity.mjs');
    identity=loadRuntimeNodeIdentity(local.nodeIdentityPath);checks.nodeIdentity='VALIDATED';
  }catch(error){
    const known=['BUSINESS_NODE_PARENT_MISSING','BUSINESS_NODE_PARENT_UNSAFE','BUSINESS_NODE_NOT_ENROLLED',
      'BUSINESS_NODE_FILE_UNSAFE','BUSINESS_NODE_FILE_INVALID','BUSINESS_NODE_PATH_INVALID'];
    const code=known.includes(error?.message)?error.message:'BUSINESS_NODE_IDENTITY_UNCONFIRMED';
    checks.nodeIdentity=code;
    return report(code,'Check the existing local setup. Preserve any existing identity; do not rerun setup to repair partial state.');
  }
  try{
    const {LocalWorkspaceRegistry}=await import('../runtime/local-workspace-registry.mjs');
    const registry=new LocalWorkspaceRegistry({stateDir:local.mappingStateDir,nodeId:identity.nodeId,
      workspaceRoots:local.workspaceRoots,initialize:false});
    registry.read();checks.workspaceMapping='VALIDATED';
  }catch(error){
    const known=['BUSINESS_LOCAL_STATE_NOT_INITIALIZED','BUSINESS_LOCAL_STATE_UNSAFE','BUSINESS_LOCAL_STATE_FILE_UNSAFE',
      'BUSINESS_LOCAL_MAPPING_STATE_INVALID','BUSINESS_WORKSPACE_ROOT_CONFIG_INVALID',
      'BUSINESS_WORKSPACE_ROOT_UNAVAILABLE','BUSINESS_WORKSPACE_ROOT_UNSAFE','BUSINESS_WORKSPACE_ROOT_STATE_OVERLAP',
      'BUSINESS_WORKSPACE_ROOT_TOO_BROAD'];
    const code=known.includes(error?.message)?error.message:'BUSINESS_LOCAL_MAPPING_UNCONFIRMED';
    checks.workspaceMapping=code;
    return report(code,'Review existing mapping state and approved workspace roots; no state was repaired.');
  }
  return report('BUSINESS_RUNTIME_PREREQUISITES_UNVERIFIED',
    'Public configuration, local identity and mapping passed the existing readers. Audit/binding integrity, native helpers, isolated execution, authentication, approval and connection remain unchecked. This is not permission to start or evidence of readiness.');
}
