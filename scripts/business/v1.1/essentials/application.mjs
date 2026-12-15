import {createHash} from 'node:crypto';
import {BusinessExecManager} from '../../business-exec.mjs';
import {parseNonRootContainerUser} from '../platform/container-user.mjs';
import {loadRuntimeNodeIdentity} from '../control/runtime-node-identity.mjs';
import {LocalWorkspaceRegistry} from '../runtime/local-workspace-registry.mjs';
import {BusinessLocalEffectAudit} from '../runtime/business-local-effect-audit.mjs';
import {BusinessIsolatedProcessRegistry} from '../runtime/business-isolated-process-registry.mjs';
import {createEssentialsControlPlane} from './control-plane.mjs';
import {createEssentialsTokenVerifier} from './oauth-auth.mjs';
import {createEssentialsLocalAuthSession} from './local-auth-session.mjs';
import {createEssentialsLocalRuntime} from './local-runtime.mjs';
import {createEssentialsMcpServer} from './mcp-server.mjs';
import {assembleOptionalReadProvider} from './optional-read-assembly.mjs';
import {parseEssentialsConfig,loadEssentialsConfig} from './public-config.mjs';
export {parseEssentialsConfig,loadEssentialsConfig};

// The actual application's shared local assembly path, callable independently
// of auth/control-plane/server construction for bounded DEV verification.
// All legacy macOS constructors and their initialization flags are preserved.
export function assembleEssentialsApplicationRuntime(value){
  const config=parseEssentialsConfig(value);
  if(typeof process.getuid==='function'&&process.getuid()===0)throw Error('BUSINESS_USER_SESSION_REQUIRED');
  if(config.localRuntime){
    // Keep the proven native boundary closed until each other OS adapter lands.
    // The common MCP/auth/continuity service itself is portable.
    if(process.platform!=='darwin')throw Error('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
    const local=config.localRuntime,nodeIdentity=loadRuntimeNodeIdentity(local.nodeIdentityPath);
    if(local.exec)parseNonRootContainerUser(`${process.getuid()}:${process.getgid()}`);
    const workspaceRegistry=new LocalWorkspaceRegistry({stateDir:local.mappingStateDir,nodeId:nodeIdentity.nodeId,
      workspaceRoots:local.workspaceRoots,initialize:false});
    const audit=new BusinessLocalEffectAudit({stateDir:local.auditStateDir,initialize:false});
    const bindings=new BusinessIsolatedProcessRegistry({stateDir:local.bindingStateDir,initialize:false});
    // Separate ownership from legacy fixtures and every other configured endpoint.
    const ownerId=createHash('sha256').update(JSON.stringify(['essentials',nodeIdentity.nodeId,
      config.instanceId,config.port])).digest('hex').slice(0,24);
    const localRuntime=createEssentialsLocalRuntime({nodeIdentity,workspaceRegistry,audit,bindings,nativeConfig:local.nativeConfig,
      ...(local.exec?{execManagerFactory:registry=>new BusinessExecManager(registry,{
        ...local.exec,ownerId,instanceId:config.instanceId
      })}:{})});
    return assembleOptionalReadProvider({localRuntime,readProviderConfig:local.readProvider,
      nodeIdentity,workspaceRegistry});
  }
  return assembleOptionalReadProvider();
}

export function createEssentialsApplication(value){
  const config=parseEssentialsConfig(value);
  if(typeof process.getuid==='function'&&process.getuid()===0)throw Error('BUSINESS_USER_SESSION_REQUIRED');
  // Reject the dormant provider before constructing any startup component.
  if(config.localRuntime?.readProvider!==undefined)throw Error('BUSINESS_OPTIONAL_READ_PROVIDER_NOT_ACTIVATED');
  const supabaseUrl=config.supabaseUrl.replace(/\/$/,''),issuer=supabaseUrl+'/auth/v1';
  const authConfig={supabaseUrl,publishableKey:config.publishableKey,issuer,
    resource:config.resource,clientIds:config.clientIds};
  const controlPlane=createEssentialsControlPlane(authConfig);
  const verifier=createEssentialsTokenVerifier({...authConfig,resolveActiveSession:controlPlane.resolveActiveSession});
  const assembly=assembleEssentialsApplicationRuntime(config);
  // The provider is assembled but not routed/initialized by the server yet.
  // Do not silently accept an enabled configuration into a running product.
  if(assembly.readProvider!==null)throw Error('BUSINESS_OPTIONAL_READ_PROVIDER_NOT_ACTIVATED');
  return createEssentialsMcpServer({issuer,resource:config.resource,instanceId:config.instanceId,
    verifier,controlPlane,localRuntime:assembly.localRuntime,port:config.port,allowedOrigins:config.allowedOrigins});
}

// Explicit local enrollment/status command. Uses the same exact-resource
// verifier as the MCP server; no server or runtime is constructed.
export async function manageEssentialsNode(value,{command,organizationSlug,operationId,accessToken}={}){
  const config=parseEssentialsConfig(value);
  if(process.platform!=='darwin'||typeof process.getuid!=='function')
    throw Error('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
  if(process.getuid()===0)throw Error('BUSINESS_USER_SESSION_REQUIRED');
  if(!config.localRuntime)throw Error('BUSINESS_LOCAL_SETUP_REQUIRED');
  if(config.localRuntime.readProvider!==undefined)throw Error('BUSINESS_OPTIONAL_READ_PROVIDER_NOT_ACTIVATED');
  if(!['enroll','node-status'].includes(command)||typeof organizationSlug!=='string'||
    !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(organizationSlug)||
    (command==='enroll'?(typeof operationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId)):operationId!==undefined))
    throw Error('BUSINESS_NODE_COMMAND_ARGUMENTS_INVALID');
  const nodeIdentity=loadRuntimeNodeIdentity(config.localRuntime.nodeIdentityPath);
  const supabaseUrl=config.supabaseUrl.replace(/\/$/,''),issuer=supabaseUrl+'/auth/v1';
  const authConfig={supabaseUrl,publishableKey:config.publishableKey,issuer,
    resource:config.resource,clientIds:config.clientIds};
  const controlPlane=createEssentialsControlPlane(authConfig);
  const verifier=createEssentialsTokenVerifier({...authConfig,resolveActiveSession:controlPlane.resolveActiveSession});
  const session=createEssentialsLocalAuthSession({verifier,controlPlane,accessToken});
  const input={nodeId:nodeIdentity.nodeId,nodeName:nodeIdentity.nodeName,organizationSlug};
  try{return await session.runNodeCommand(command,command==='enroll'?{...input,operationId}:input);}
  finally{session.logout();}
}
