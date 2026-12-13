import assert from 'node:assert/strict';
import test from 'node:test';
import {resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {getRuntimePlatform} from '../platform/runtime-platform.mjs';
import {parseOptionalReadProviderConfig,assembleOptionalReadProvider} from './optional-read-assembly.mjs';

// Only a memory representation of the existing macOS runtime interface is
// used. No actual runtime, dispatcher, helper, account or service is started.
const lifecycleMethods=['close','forSession','getReadiness','initialize'];
function legacyFixture(){
  const counts={sessions:0,effects:0,mapping:0};
  const effect=()=>{counts.effects++;assert.fail('Legacy effect must not run');};
  const session=Object.freeze({
    files:Object.freeze(Object.fromEntries([
      'listDirectory','getPathInfo','readFile','getFileHash',
      'createDirectory','createFile','replaceFile','patchFile'].map(k=>[k,effect]))),
    mapping:Object.freeze({mapProject:effect,unmapProject:effect}),
    processes:Object.freeze({startIsolated:effect,getStatus:effect,
      readOutput:effect,terminateJob:effect}),
    augmentNodes:effect
  });
  const localRuntime=Object.freeze({
    initialize:effect,close:effect,getReadiness:effect,
    forSession(){counts.sessions++;return session;}
  });
  return {localRuntime,session,counts};
}
function preserved(assembly,f){
  assert.deepEqual(Object.keys(assembly).sort(),['localRuntime','productRuntimeReady','readProvider']);
  assert.ok(Object.isFrozen(assembly));
  assert.equal(assembly.productRuntimeReady,false);
  assert.equal(assembly.localRuntime,f.localRuntime);
  for(const name of lifecycleMethods)assert.equal(assembly.localRuntime[name],f.localRuntime[name]);
  assert.deepEqual(f.counts,{sessions:0,effects:0,mapping:0});
  // Observe only the sentinel session, never invoke its file/process/mapping methods.
  const selected=assembly.localRuntime.forSession();
  assert.equal(selected,f.session);
  for(const name of ['files','mapping','processes','augmentNodes'])assert.equal(selected[name],f.session[name]);
  assert.deepEqual(f.counts,{sessions:1,effects:0,mapping:0});
}

test('absent read settings keep the existing macOS runtime by identity without creating a provider',()=>{
  const f=legacyFixture();
  assert.equal(parseOptionalReadProviderConfig(undefined),undefined);
  const assembly=assembleOptionalReadProvider({localRuntime:f.localRuntime});
  assert.equal(assembly.readProvider,null);
  preserved(assembly,f);
});

test('one explicit synthetic read configuration assembles one dormant provider beside the unchanged legacy runtime',()=>{
  const f=legacyFixture();
  const {platform}=getRuntimePlatform();
  // This is path-shaped configuration data only; no file is created or opened.
  const config=Object.freeze({binary:resolve(tmpdir(),'chatagent-synthetic-optional-read-helper'),
    expectedBinarySha256:'a'.repeat(64)});
  const normalized=parseOptionalReadProviderConfig(config);
  assert.deepEqual(normalized,config);
  assert.notEqual(normalized,config);
  assert.ok(Object.isFrozen(normalized));
  const nodeId='10000000-0000-4000-8000-000000000001';
  const assembly=assembleOptionalReadProvider({localRuntime:f.localRuntime,
    readProviderConfig:config,nodeIdentity:{nodeId,platform},
    workspaceRegistry:{nodeId,resolveProject(){f.counts.mapping++;assert.fail('No mapping lookup during assembly');}}});
  const provider=assembly.readProvider;
  assert.ok(provider);
  assert.notEqual(provider,f.localRuntime);
  assert.ok(Object.isFrozen(provider));
  assert.deepEqual(Object.keys(provider).sort(),lifecycleMethods);
  assert.deepEqual(provider.getReadiness(),{state:'CONFIGURED',lifecycle:'NEW',
    ready:false,productRuntimeReady:false,files:{read:false,write:false},
    mutations:false,credentials:false,remoteDevices:false});
  // No composed session or automatic provider activation; all legacy
  // capabilities remain exclusively on the original runtime/session.
  for(const name of ['files','mapping','processes','augmentNodes','createFile','startIsolated'])
    assert.equal(Object.hasOwn(provider,name),false);
  preserved(assembly,f);
});
