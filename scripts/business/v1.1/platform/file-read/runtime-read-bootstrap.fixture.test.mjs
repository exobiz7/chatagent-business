import assert from 'node:assert/strict';
import test from 'node:test';
import {FILE_READ_METHODS} from './read-contract.mjs';
import {createReadOnlyRuntimeBridge} from './runtime-read-bridge.mjs';
import {createReadOnlyRuntimeLifecycle} from './runtime-read-lifecycle.mjs';

// No server, native process, network, product configuration or external
// dependencies. These two fixtures validate only the recovered lifecycle delta.
const actor='synthetic-lifecycle-member';
const options=Object.freeze({authenticatedMemberKey:actor});
const readArgs=Object.freeze({projectId:'alpha',relativePath:'approved.txt'});
const payload='Synthetic lifecycle read.\n';
function checkReadiness(runtime,state,lifecycle){
  const result=runtime.getReadiness();
  assert.deepEqual(result,{state,lifecycle,ready:false,productRuntimeReady:false,
    files:{read:state==='CONFIGURED'&&lifecycle==='INITIALIZED',write:false},
    mutations:false,credentials:false,remoteDevices:false});
  return result;
}

test('configured memory bridge: one normal read, completed close, no retained-session access',async()=>{
  const control=Object.freeze({authenticatedMemberKey:actor});
  let sessions=0,reads=0;
  const bridge=Object.freeze({
    getReadiness:()=>({state:'CONFIGURED',ready:false,productRuntimeReady:false,
      files:{read:true,write:false},mutations:false,credentials:false,remoteDevices:false}),
    forSession(session,suppliedOptions){
      assert.equal(session,control);
      assert.equal(suppliedOptions,options);
      sessions++;
      const files=Object.fromEntries(FILE_READ_METHODS.map(method=>[method,async args=>{
        assert.equal(method,'readFile');
        assert.equal(args,readArgs);
        reads++;
        return {projectId:args.projectId,relativePath:args.relativePath,offset:0,
          bytes:Buffer.byteLength(payload),size:Buffer.byteLength(payload),content:payload,hasMore:false};
      }]));
      return {files};
    }
  });
  const runtime=createReadOnlyRuntimeLifecycle({bridge});
  assert.deepEqual(Object.keys(runtime).sort(),['close','forSession','getReadiness','initialize']);
  checkReadiness(runtime,'CONFIGURED','NEW');
  assert.throws(()=>runtime.forSession(control,options),
    {message:'BUSINESS_FILE_READ_LIFECYCLE_NOT_INITIALIZED'});
  assert.equal(sessions,0);
  assert.deepEqual(await runtime.initialize(),checkReadiness(runtime,'CONFIGURED','INITIALIZED'));
  const session=runtime.forSession(control,options);
  assert.deepEqual(Object.keys(session),['files']);
  assert.deepEqual(Object.keys(session.files),FILE_READ_METHODS);
  const read=session.files.readFile;
  const response=await read(readArgs);
  assert.equal(response.content,payload);
  assert.equal(response.bytes,Buffer.byteLength(payload));
  assert.equal(response.hasMore,false);
  assert.deepEqual(await runtime.close(),checkReadiness(runtime,'CONFIGURED','CLOSED'));
  await assert.rejects(()=>read(readArgs),{message:'BUSINESS_FILE_READ_LIFECYCLE_CLOSED'});
  assert.throws(()=>runtime.forSession(control,options),{message:'BUSINESS_FILE_READ_LIFECYCLE_CLOSED'});
  await assert.rejects(()=>runtime.initialize(),{message:'BUSINESS_FILE_READ_LIFECYCLE_CLOSED'});
  assert.equal(sessions,1);
  assert.equal(reads,1);
});

test('actual unconfigured bridge: initialize, unchanged unavailable result, close without authority calls',async()=>{
  let authorizations=0,nodeQueries=0;
  const control={
    authenticatedMemberKey:actor,
    async authorizeProject(){authorizations++;assert.fail('Unexpected authority callback');},
    runtimeRegistry:{async status(){nodeQueries++;assert.fail('Unexpected node callback');}}
  };
  const bridge=createReadOnlyRuntimeBridge();
  const runtime=createReadOnlyRuntimeLifecycle({bridge});
  checkReadiness(runtime,'UNCONFIGURED','NEW');
  assert.deepEqual(await runtime.initialize(),checkReadiness(runtime,'UNCONFIGURED','INITIALIZED'));
  const session=runtime.forSession(control,options);
  assert.deepEqual(Object.keys(session),['files']);
  assert.deepEqual(Object.keys(session.files),FILE_READ_METHODS);
  await assert.rejects(()=>session.files.readFile(readArgs),{message:'BUSINESS_FILE_READ_UNCONFIGURED'});
  assert.deepEqual(await runtime.close(),checkReadiness(runtime,'UNCONFIGURED','CLOSED'));
  assert.equal(authorizations,0);
  assert.equal(nodeQueries,0);
});
