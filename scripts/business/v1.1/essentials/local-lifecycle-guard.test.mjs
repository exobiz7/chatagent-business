import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {describeLocalLifecycleDecision} from './local-lifecycle-guard.mjs';

test('local lifecycle decisions never authorize start or stop from observations',()=>{
  const cases=[
    [undefined,'BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED'],
    [{localIdentity:'VALIDATED',observation:'MATCHING_INSTANCE_RESPONDED',reason:'READY'},'BUSINESS_LOCAL_START_INSTANCE_OBSERVED'],
    [{localIdentity:'VALIDATED',observation:'MATCHING_INSTANCE_RESPONDED',reason:'RUNTIME_NOT_READY'},'BUSINESS_LOCAL_START_INSTANCE_OBSERVED'],
    [{localIdentity:'VALIDATED',reason:'RUNTIME_HEALTH_UNAVAILABLE'},'BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED'],
    [{localIdentity:'VALIDATED',reason:'RUNTIME_HEALTH_INSTANCE_MISMATCH'},'BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED'],
    [{observation:'MATCHING_INSTANCE_RESPONDED',reason:'BUSINESS_NODE_IDENTITY_UNCONFIRMED'},'BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED'],
    [{reason:'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE'},'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE'],
    [{localIdentity:'VALIDATED',observation:'MATCHING_INSTANCE_RESPONDED',processOwnership:'CONFIRMED',ready:true,productRuntimeReady:true},'BUSINESS_LOCAL_START_INSTANCE_OBSERVED']
  ];
  for(const [status,startReason] of cases){
    for(const command of ['start','stop']){
      const result=describeLocalLifecycleDecision(command,status);
      assert.equal(result.reason,command==='start'?startReason:
        status?.reason==='BUSINESS_NATIVE_ADAPTER_UNAVAILABLE'?'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE':'BUSINESS_LOCAL_PROCESS_OWNERSHIP_UNCONFIRMED');
      assert.equal(result.command,command);
      assert.equal(result.allowed,false);
      assert.equal(result.executionState,'UNCONFIRMED');
      assert.equal(result.processOwnership,'UNCONFIRMED');
      assert.equal(result.ready,false);
      assert.equal(result.productRuntimeReady,false);
      assert.ok(Object.isFrozen(result));
    }
  }
  assert.throws(()=>describeLocalLifecycleDecision('restart'),{message:'BUSINESS_LOCAL_LIFECYCLE_ARGUMENTS_INVALID'});
});

test('explicit lifecycle CLI branches block before application construction using only synthetic observations',()=>{
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const status=new URL('./local-runtime-status.mjs',import.meta.url);
  const app=new URL('./application.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const script=[
    "import assert from 'node:assert/strict';import {mock} from 'node:test';",
    "const forbidden=()=>assert.fail('UNEXPECTED_EFFECT');globalThis.fetch=forbidden;",
    "let calls=0,observation;const observe=async()=>{calls++;return observation;};",
    "mock.module("+JSON.stringify(status.href)+",{cache:true,exports:{describeLocalRuntimeStatus:observe}});",
    "mock.module("+JSON.stringify(app.href)+",{cache:true,exports:{loadEssentialsConfig:forbidden,createEssentialsApplication:forbidden,manageEssentialsNode:forbidden}});",
    "assert.equal((await import("+JSON.stringify(status.href)+")).describeLocalRuntimeStatus,observe);",
    "for(const [i,command] of ['start','stop','start','stop'].entries()){observation=i<2?{localIdentity:'VALIDATED',observation:'MATCHING_INSTANCE_RESPONDED',reason:'READY'}:{reason:'RUNTIME_HEALTH_UNAVAILABLE'};process.argv=[process.execPath,'synthetic-entry',command];process.exitCode=undefined;await import("+JSON.stringify(entry.href)+"+'?guard-'+i);assert.equal(process.exitCode,2);}",
    "assert.equal(calls,4);process.exitCode=0;"
  ].join('\n');
  const run=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--experimental-test-module-mocks','--input-type=module','-e',script],{env:{},encoding:'utf8',timeout:5000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr);
  const results=run.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(results.length,4);
  assert.deepEqual(results.map(r=>r.reason),['BUSINESS_LOCAL_START_INSTANCE_OBSERVED','BUSINESS_LOCAL_PROCESS_OWNERSHIP_UNCONFIRMED','BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED','BUSINESS_LOCAL_PROCESS_OWNERSHIP_UNCONFIRMED']);
  for(const r of results){
    assert.equal(r.event,'business_essentials_lifecycle_blocked');
    assert.equal(r.allowed,false);assert.equal(r.ready,false);assert.equal(r.productRuntimeReady,false);
    assert.equal(r.executionState,'UNCONFIRMED');assert.equal(r.processOwnership,'UNCONFIRMED');
  }
});
