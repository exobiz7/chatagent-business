import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash,createHmac} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {parseEssentialsConfig,assembleEssentialsApplicationRuntime} from './application.mjs';

// The actual application parser and local assembly path, with only disposable
// state. Never invoke createEssentialsApplication, initialize, effects or listen.
const nodeId='10000000-0000-4000-8000-000000000001';
const actor='synthetic-assembly-member';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixture(t,selected){
  const dir=realpathSync.native(mkdtempSync(join(tmpdir(),'application-assembly-')));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const map=join(dir,'mapping'),audit=join(dir,'audit'),bindings=join(dir,'bindings'),workspace=join(dir,'workspace');
  for(const p of [map,audit,bindings,workspace])mkdirSync(p,{mode:0o700});
  const files=[];
  function put(p,bytes){
    writeFileSync(p,bytes,{flag:'wx',mode:0o600});files.push(p);
  }
  const nodePath=join(dir,'node.json');
  put(nodePath,JSON.stringify({schemaVersion:1,nodeId,nodeName:'Synthetic assembly only',platform:'macos',createdAt:1}));
  put(join(map,'workspace-mappings.json'),JSON.stringify({schemaVersion:1,nodeId,revision:0,nextMappingRevision:1,mappings:[],operations:[]}));
  // Deliberately public dummy test bytes, never an actual audit key or credential.
  const dummyKey=Buffer.alloc(32,0x41);
  put(join(audit,'local-effect-audit.key'),dummyKey);
  put(join(audit,'local-effect-audit.jsonl'),'');
  const payload={schemaVersion:1,revision:0,records:[]};
  put(join(bindings,'business-isolated-process-bindings.key'),dummyKey);
  put(join(bindings,'business-isolated-process-bindings.json'),JSON.stringify({payload,
    mac:createHmac('sha256',dummyKey).update(JSON.stringify(payload)).digest('hex')}));
  const helpers=join(dir,'nonexistent-helpers');
  const config={schemaVersion:1,instanceId:'88000000-0000-4000-8000-000000000001',
    supabaseUrl:'https://essentials-test.supabase.co',publishableKey:'sb_publishable_'+'a'.repeat(24),
    resource:'https://mcp.example.test/mcp',clientIds:['test-client'],port:31871,
    localRuntime:{nodeIdentityPath:nodePath,mappingStateDir:map,auditStateDir:audit,bindingStateDir:bindings,
      workspaceRoots:[{workspaceRootId:'fixture',path:workspace,label:'Synthetic fixture'}],
      nativeConfig:{nativeCreateBinary:join(helpers,'create'),nativeCreateSha256:'b'.repeat(64),
        nativeReplaceBinary:join(helpers,'replace'),nativeReplaceSha256:'b'.repeat(64),
        nativeMkdirBinary:join(helpers,'mkdir'),nativeMkdirSha256:'b'.repeat(64)},
      exec:{dockerBinary:join(helpers,'docker'),dockerSha256:'d'.repeat(64),imageRef:'synthetic-fixture:local',
        imageId:'sha256:'+'e'.repeat(64)},
      ...(selected?{readProvider:{binary:join(helpers,'read'),expectedBinarySha256:'a'.repeat(64)}}:{})
    }};
  const snapshot=()=>files.map(p=>{const st=lstatSync(p);return {sha256:sha(readFileSync(p)),
    mode:st.mode,size:st.size,ino:st.ino,mtimeMs:st.mtimeMs,ctimeMs:st.ctimeMs};});
  const before=snapshot();
  return {config,assertPreserved(){assert.deepEqual(snapshot(),before);assert.equal(existsSync(helpers),false);}};
}
function legacy(assembly){
  assert.deepEqual(Object.keys(assembly).sort(),['localRuntime','productRuntimeReady','readProvider']);
  assert.equal(assembly.productRuntimeReady,false);
  const runtime=assembly.localRuntime;
  assert.ok(runtime);
  assert.deepEqual(Object.keys(runtime).sort(),['close','forSession','getReadiness','initialize']);
  const ready=runtime.getReadiness();
  assert.equal(ready.ready,false);assert.equal(ready.state,'NEW');assert.equal(ready.platform,'macos');
  assert.deepEqual(ready.capabilities,{mapping:{ready:false,status:'NOT_INITIALIZED'},
    files:{ready:false,status:'NOT_INITIALIZED',read:false,write:false},
    isolatedProcesses:{ready:false,status:'NOT_INITIALIZED'}});
  let calls=0;
  const unexpected=()=>{calls++;assert.fail('Synthetic assembly must not perform authority/effect callbacks');};
  const control={authenticatedMemberKey:actor,authorizeProject:unexpected,runtimeRegistry:{status:unexpected}};
  const session=runtime.forSession(control,{authenticatedMemberKey:actor});
  assert.deepEqual(Object.keys(session),['files','mapping','processes','augmentNodes']);
  assert.deepEqual(Object.keys(session.files),['listDirectory','getPathInfo','readFile','getFileHash',
    'createDirectory','createFile','replaceFile','patchFile']);
  assert.deepEqual(Object.keys(session.mapping),['mapProject','unmapProject']);
  assert.deepEqual(Object.keys(session.processes),['startIsolated','getStatus','readOutput','terminateJob']);
  assert.equal(typeof session.augmentNodes,'function');
  assert.equal(calls,0);
  assert.deepEqual(runtime.getReadiness(),ready);
}
test('actual application: absent optional setting preserves legacy runtime and adds no provider',t=>{
  const f=fixture(t,false),parsed=parseEssentialsConfig(f.config);
  assert.deepEqual(parsed,f.config);
  assert.equal(Object.hasOwn(parsed.localRuntime,'readProvider'),false);
  const assembly=assembleEssentialsApplicationRuntime(parsed);
  assert.equal(assembly.readProvider,null);
  legacy(assembly);f.assertPreserved();
});
test('actual application: one explicit synthetic setting adds exactly one dormant read provider',t=>{
  const f=fixture(t,true),parsed=parseEssentialsConfig(f.config);
  assert.deepEqual(parsed,f.config);
  const assembly=assembleEssentialsApplicationRuntime(parsed);
  legacy(assembly);
  const provider=assembly.readProvider;
  assert.ok(provider);assert.notEqual(provider,assembly.localRuntime);assert.ok(Object.isFrozen(provider));
  assert.deepEqual(Object.keys(provider).sort(),['close','forSession','getReadiness','initialize']);
  assert.deepEqual(provider.getReadiness(),{state:'CONFIGURED',lifecycle:'NEW',ready:false,
    productRuntimeReady:false,files:{read:false,write:false},mutations:false,credentials:false,remoteDevices:false});
  for(const name of ['files','mapping','processes','augmentNodes','createFile','startIsolated'])
    assert.equal(Object.hasOwn(provider,name),false);
  f.assertPreserved();
});
