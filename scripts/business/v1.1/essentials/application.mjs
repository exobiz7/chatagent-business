import {constants,openSync,fstatSync,readFileSync,closeSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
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
import {parseOptionalReadProviderConfig,assembleOptionalReadProvider} from './optional-read-assembly.mjs';

const path=z.string().min(1).max(4096).refine(isAbsolute);
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const slug=z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
const nativeConfig=z.strictObject({
  nativeCreateBinary:path,nativeCreateSha256:sha,nativeReplaceBinary:path,nativeReplaceSha256:sha,
  nativeMkdirBinary:path,nativeMkdirSha256:sha
});
const schema=z.strictObject({
  schemaVersion:z.literal(1),instanceId:z.string().uuid(),
  // The public resource and OAuth registration must be real, explicit values.
  supabaseUrl:z.string().url().max(2048),publishableKey:z.string().max(512),
  resource:z.string().url().max(2048),clientIds:z.array(z.string().min(1).max(256)).min(1).max(64),
  port:z.number().int().min(1024).max(65535),
  allowedOrigins:z.array(z.string().url().max(2048)).max(8).optional(),
  localRuntime:z.strictObject({
    nodeIdentityPath:path,mappingStateDir:path,auditStateDir:path,bindingStateDir:path,
    workspaceRoots:z.array(z.strictObject({workspaceRootId:slug,path,label:z.string().max(128).optional()})).min(1).max(32),
    nativeConfig,
    readProvider:z.strictObject({binary:path,expectedBinarySha256:sha}).refine(value=>{
      try{parseOptionalReadProviderConfig(value);return true;}catch{return false;}
    }).optional(),
    exec:z.strictObject({dockerBinary:path,dockerSha256:sha,imageRef:z.string().min(1).max(512),
      imageId:z.string().regex(/^sha256:[a-f0-9]{64}$/)}).optional()
  }).optional()
});

export function parseEssentialsConfig(value){
  const parsed=schema.safeParse(value);
  if(!parsed.success)throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  return parsed.data;
}

// Public configuration only. Tokens/refresh tokens/service-role credentials are
// absent from this schema; user OAuth credentials live only in request closures.
export function loadEssentialsConfig(filename){
  if(typeof filename!=='string'||!isAbsolute(filename))throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  let fd;
  try{
    fd=openSync(filename,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1||stat.size>65536||
      (typeof process.getuid==='function'&&(stat.uid!==process.getuid()||(stat.mode&0o022)!==0)))
      throw Error('BUSINESS_ESSENTIALS_CONFIG_UNSAFE');
    return parseEssentialsConfig(JSON.parse(readFileSync(fd,'utf8')));
  }catch(error){
    if(/^BUSINESS_ESSENTIALS_CONFIG_/.test(error?.message??''))throw error;
    throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  }finally{if(fd!==undefined)closeSync(fd);}
}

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
