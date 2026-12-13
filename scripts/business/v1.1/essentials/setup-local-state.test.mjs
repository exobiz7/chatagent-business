import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setupEssentialsLocalState} from './setup-local-state.mjs';
import {loadRuntimeNodeIdentity} from '../control/runtime-node-identity.mjs';
import {LocalWorkspaceRegistry} from '../runtime/local-workspace-registry.mjs';
import {BusinessLocalEffectAudit} from '../runtime/business-local-effect-audit.mjs';
import {BusinessIsolatedProcessRegistry} from '../runtime/business-isolated-process-registry.mjs';

test('explicit setup provisions private first-run state usable by existing runtime; never replaces it',
  {skip:process.platform!=='darwin'||process.getuid?.()===0},t=>{
  const parent=realpathSync(mkdtempSync(join(tmpdir(),'chatagent-essentials-setup-')));
  t.after(()=>rmSync(parent,{recursive:true,force:true}));
  const workspace=join(parent,'workspace'),root=join(parent,'installation');
  mkdirSync(workspace,{mode:0o700});
  const layout=state=>({nodeIdentityPath:join(state,'node-identity.json'),
    mappingStateDir:join(state,'mapping'),auditStateDir:join(state,'audit'),
    bindingStateDir:join(state,'bindings'),workspaceRoots:[{workspaceRootId:'dev',path:workspace}]});
  const local=layout(root);
  const overlapping=layout(join(workspace,'installation'));
  assert.throws(()=>setupEssentialsLocalState(overlapping,{nodeName:'test-node'}),/BUSINESS_WORKSPACE_ROOT_STATE_OVERLAP/);
  assert.equal(existsSync(join(workspace,'installation')),false);
  const result=setupEssentialsLocalState(local,{nodeName:'test-node'});
  const identity=loadRuntimeNodeIdentity(local.nodeIdentityPath);
  assert.deepEqual(result,{stateInitialized:true,nodeId:identity.nodeId,platform:'macos',
    enrollmentRequired:true,ready:false,productRuntimeReady:false});
  assert.equal(identity.nodeName,'test-node');
  for(const dir of [root,local.mappingStateDir,local.auditStateDir,local.bindingStateDir]){
    const st=lstatSync(dir);assert.equal(st.uid,process.getuid());assert.equal(st.mode&0o777,0o700);
  }
  const mapping=new LocalWorkspaceRegistry({stateDir:local.mappingStateDir,nodeId:identity.nodeId,
    workspaceRoots:local.workspaceRoots,initialize:false});
  assert.deepEqual(mapping.listMappings(),[]);
  assert.deepEqual(new BusinessLocalEffectAudit({stateDir:local.auditStateDir}).verify(),[]);
  assert.deepEqual(new BusinessIsolatedProcessRegistry({stateDir:local.bindingStateDir}).snapshot(),[]);
  const original=readFileSync(local.nodeIdentityPath);
  assert.throws(()=>setupEssentialsLocalState(local,{nodeName:'different-name'}),/BUSINESS_LOCAL_SETUP_ALREADY_EXISTS/);
  assert.deepEqual(readFileSync(local.nodeIdentityPath),original);
});
