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
