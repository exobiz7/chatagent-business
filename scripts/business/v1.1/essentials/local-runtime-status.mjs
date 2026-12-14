import {ESSENTIALS_RUNTIME_VERSION,probeRuntimeHealth} from '../runtime/runtime-health.mjs';

// Observe only the configured local instance. A matching HTTP response is
// not OS process ownership, remote device authentication or permission to stop.
export async function describeLocalRuntimeStatus({configurationPath}={}){
  const report=(reason,observation='UNCONFIRMED',localIdentity='NOT_CHECKED')=>Object.freeze({
    executionState:'UNCONFIRMED',observation,reason,localIdentity,
    processOwnership:'UNCONFIRMED',ready:false,productRuntimeReady:false});
  if(process.platform!=='darwin')
    return report('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
  if(typeof process.getuid!=='function'||typeof process.geteuid!=='function'||
    process.getuid()<=0||process.getuid()!==process.geteuid())
    return report('BUSINESS_USER_SESSION_REQUIRED');
  if(!configurationPath)return report('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  let config;
  try{
    const {loadEssentialsConfig}=await import('./application.mjs');
    config=loadEssentialsConfig(configurationPath);
  }catch{return report('BUSINESS_RUNTIME_CONFIG_UNCONFIRMED');}
  if(!config.localRuntime||config.localRuntime.readProvider!==undefined)
    return report('BUSINESS_LOCAL_RUNTIME_NOT_CONFIGURED');
  try{
    const {loadRuntimeNodeIdentity}=await import('../control/runtime-node-identity.mjs');
    loadRuntimeNodeIdentity(config.localRuntime.nodeIdentityPath);
  }catch{return report('BUSINESS_NODE_IDENTITY_UNCONFIRMED');}
  // One bounded, uncached loopback request; no persisted or reused status.
  const health=await probeRuntimeHealth({url:'http://127.0.0.1:'+config.port+'/healthz',
    expectedVersion:ESSENTIALS_RUNTIME_VERSION,expectedInstanceId:config.instanceId});
  if(health.status==='READY'||health.status==='RUNTIME_NOT_READY')
    return report(health.status,'MATCHING_INSTANCE_RESPONDED','VALIDATED');
  return report(health.status,'UNCONFIRMED','VALIDATED');
}
