import {lstatSync,realpathSync,mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,isAbsolute,join,resolve,sep} from 'node:path';
import {loadOrCreateRuntimeNodeIdentity} from '../control/runtime-node-identity.mjs';
import {LocalWorkspaceRegistry} from '../runtime/local-workspace-registry.mjs';
import {BusinessLocalEffectAudit} from '../runtime/business-local-effect-audit.mjs';
import {BusinessIsolatedProcessRegistry} from '../runtime/business-isolated-process-registry.mjs';

const fail=code=>{throw Error(code);};
const within=(child,parent)=>child===parent||child.startsWith(parent+sep);
const absolute=value=>typeof value==='string'&&value.length<=4096&&isAbsolute(value)&&
  resolve(value)===value&&!/[\x00-\x1f\x7f]/.test(value);

// Explicit first-run state provisioning only. The CLI passes parsed public
// configuration. Never start a server, enroll/approve a node, install helpers,
// alter existing permissions, or repair/recreate an existing installation.
export function setupEssentialsLocalState(local,{nodeName}={}){
  if(process.platform!=='darwin'||typeof process.getuid!=='function')
    fail('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
  const uid=process.getuid();
  if(uid===0)fail('BUSINESS_USER_SESSION_REQUIRED');
  if(!local||typeof local!=='object'||local.readProvider!==undefined||
    typeof nodeName!=='string'||!nodeName.trim()||nodeName.trim().length>128||
    /[\x00-\x1f\x7f]/.test(nodeName))fail('BUSINESS_LOCAL_SETUP_CONFIG_INVALID');
  const {nodeIdentityPath,mappingStateDir,auditStateDir,bindingStateDir,workspaceRoots}=local;
  if(![nodeIdentityPath,mappingStateDir,auditStateDir,bindingStateDir].every(absolute))
    fail('BUSINESS_LOCAL_SETUP_CONFIG_INVALID');
  const root=dirname(nodeIdentityPath),parent=dirname(root);
  // A single new private directory is the ownership/creation boundary.
  if(root===sep||root===resolve(homedir())||nodeIdentityPath!==join(root,'node-identity.json')||
    mappingStateDir!==join(root,'mapping')||auditStateDir!==join(root,'audit')||
    bindingStateDir!==join(root,'bindings'))fail('BUSINESS_LOCAL_SETUP_LAYOUT_INVALID');
  let ps;
  try{ps=lstatSync(parent);}
  catch{fail('BUSINESS_LOCAL_SETUP_PARENT_UNAVAILABLE');}
  if(!ps.isDirectory()||ps.isSymbolicLink()||ps.uid!==uid||(ps.mode&0o022)!==0||
    realpathSync(parent)!==parent)fail('BUSINESS_LOCAL_SETUP_PARENT_UNSAFE');
  // Validate all roots before any creation; never provision inside a project
  // workspace or create a workspace as an incidental setup effect.
  if(!Array.isArray(workspaceRoots)||workspaceRoots.length<1||workspaceRoots.length>32)
    fail('BUSINESS_WORKSPACE_ROOT_CONFIG_INVALID');
  const ids=new Set();
  for(const item of workspaceRoots){
    if(!item||typeof item!=='object'||typeof item.workspaceRootId!=='string'||
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(item.workspaceRootId)||ids.has(item.workspaceRootId)||
      !absolute(item.path))fail('BUSINESS_WORKSPACE_ROOT_CONFIG_INVALID');
    ids.add(item.workspaceRootId);
    let st,canonical;
    try{st=lstatSync(item.path);canonical=realpathSync(item.path);}
    catch{fail('BUSINESS_WORKSPACE_ROOT_UNAVAILABLE');}
    if(!st.isDirectory()||st.isSymbolicLink()||canonical!==item.path||
      canonical===sep||canonical===resolve(homedir()))fail('BUSINESS_WORKSPACE_ROOT_UNSAFE');
    if(within(root,canonical)||within(canonical,root))fail('BUSINESS_WORKSPACE_ROOT_STATE_OVERLAP');
  }
  try{mkdirSync(root,{mode:0o700});}
  catch(error){
    if(error.code==='EEXIST')fail('BUSINESS_LOCAL_SETUP_ALREADY_EXISTS');
    fail('BUSINESS_LOCAL_SETUP_CREATE_FAILED');
  }
  // After creation, any failure is a partial setup. Do not remove or retry
  // automatically: preserving identity and integrity state is mandatory.
  try{
    const identity=loadOrCreateRuntimeNodeIdentity(nodeIdentityPath,{nodeName:nodeName.trim(),platform:'macos'});
    new LocalWorkspaceRegistry({stateDir:mappingStateDir,nodeId:identity.nodeId,workspaceRoots,initialize:true});
    mkdirSync(auditStateDir,{mode:0o700});
    new BusinessLocalEffectAudit({stateDir:auditStateDir,initialize:true});
    mkdirSync(bindingStateDir,{mode:0o700});
    new BusinessIsolatedProcessRegistry({stateDir:bindingStateDir,initialize:true});
    return Object.freeze({stateInitialized:true,nodeId:identity.nodeId,platform:identity.platform,
      enrollmentRequired:true,ready:false,productRuntimeReady:false});
  }catch{
    fail('BUSINESS_LOCAL_SETUP_INCOMPLETE');
  }
}
