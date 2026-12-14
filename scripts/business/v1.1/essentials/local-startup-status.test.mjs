import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {describeLocalStartupStatus} from './local-startup-status.mjs';
test('first-run status is reachable without public configuration or server dependencies',()=>{
  const entry=fileURLToPath(new URL('../business-v11-server.mjs',import.meta.url));
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows'}:{};
  const run=(args)=>spawnSync(process.execPath,['--permission','--allow-fs-read='+root,entry,...args],
    {env,encoding:'utf8',timeout:5000});
  const status=run(['local-status']);
  assert.ifError(status.error);assert.equal(status.status,0,status.stderr);
  assert.equal(status.stderr,'');
  assert.deepEqual(JSON.parse(status.stdout),{event:'business_essentials_local_status',
    ...describeLocalStartupStatus()});
  const missing=run([]);
  assert.ifError(missing.error);assert.equal(missing.status,1);
  assert.equal(missing.stdout,'');
  const failure=JSON.parse(missing.stderr);
  assert.equal(failure.error,'BUSINESS_ESSENTIALS_CONFIG_INVALID');
  assert.equal(failure.nextCommand,'npm run --silent start:business:essentials -- local-status');
  assert.equal(failure.productRuntimeReady,false);
  for(const nodePlatform of ['win32','linux']){
    const result=describeLocalStartupStatus({nodePlatform,arch:'x64',configurationProvided:true});
    assert.equal(result.hostPlatform,nodePlatform==='win32'?'windows':'linux');
    assert.equal(result.configurationState,'PROVIDED_NOT_VALIDATED');
    assert.equal(result.nativeAdapterStatus,'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
    assert.equal(result.ready,false);assert.equal(result.productRuntimeReady,false);
  }
});

test('offline doctor distinguishes prepared local state from blockers without starting',
  {skip:process.platform!=='darwin'||process.getuid()===0},()=>{
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const app=new URL('./application.mjs',import.meta.url);
  const identity=new URL('../control/runtime-node-identity.mjs',import.meta.url);
  const mapping=new URL('../runtime/local-workspace-registry.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const script=[
    "import assert from 'node:assert/strict';import {mock} from 'node:test';",
    "const localRuntime={nodeIdentityPath:'/synthetic/node.json',mappingStateDir:'/synthetic/mapping',workspaceRoots:[{workspaceRootId:'dev',path:'/synthetic/workspace'}]};",
    "const id='91000000-0000-4000-8000-000000000101';let mode;const calls={config:0,identity:0,mapping:0};",
    "const forbidden=()=>assert.fail('UNEXPECTED_EFFECT');",
    "const loadEssentialsConfig=p=>{assert.equal(p,'synthetic-public-config');calls.config++;if(mode==='unsafe-config')throw Error('BUSINESS_ESSENTIALS_CONFIG_UNSAFE');return {localRuntime};};",
    "const loadRuntimeNodeIdentity=p=>{assert.equal(p,localRuntime.nodeIdentityPath);calls.identity++;if(mode==='missing-identity')throw Error('BUSINESS_NODE_NOT_ENROLLED');return {nodeId:id};};",
    "class LocalWorkspaceRegistry{constructor(options){assert.deepEqual(options,{stateDir:localRuntime.mappingStateDir,nodeId:id,workspaceRoots:localRuntime.workspaceRoots,initialize:false});calls.mapping++;}read(){if(mode==='missing-mapping')throw Error('BUSINESS_LOCAL_STATE_NOT_INITIALIZED');return {};}}",
    "mock.module("+JSON.stringify(app.href)+",{cache:true,exports:{loadEssentialsConfig,createEssentialsApplication:forbidden,manageEssentialsNode:forbidden}});",
    "mock.module("+JSON.stringify(identity.href)+",{cache:true,exports:{loadRuntimeNodeIdentity}});",
    "mock.module("+JSON.stringify(mapping.href)+",{cache:true,exports:{LocalWorkspaceRegistry}});",
    "assert.equal((await import("+JSON.stringify(app.href)+")).loadEssentialsConfig,loadEssentialsConfig);",
    "assert.equal((await import("+JSON.stringify(identity.href)+")).loadRuntimeNodeIdentity,loadRuntimeNodeIdentity);",
    "assert.equal((await import("+JSON.stringify(mapping.href)+")).LocalWorkspaceRegistry,LocalWorkspaceRegistry);",
    "globalThis.fetch=forbidden;process.argv=[process.execPath,'synthetic-entry','doctor'];",
    "for(const step of ['missing-config','unsafe-config','missing-identity','missing-mapping','prepared']){mode=step;if(step==='missing-config')delete process.env.BUSINESS_ESSENTIALS_CONFIG;else process.env.BUSINESS_ESSENTIALS_CONFIG='synthetic-public-config';process.exitCode=undefined;await import("+JSON.stringify(entry.href)+"+'?doctor-'+step);assert.equal(process.exitCode,2);}",
    "assert.deepEqual(calls,{config:4,identity:3,mapping:2});process.exitCode=0;"
  ].join('\n');
  const run=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--experimental-test-module-mocks','--input-type=module','-e',script],
    {env:{},encoding:'utf8',timeout:5000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr);
  const results=run.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(results.length,5);
  const expected=[
    ['BUSINESS_ESSENTIALS_CONFIG_INVALID','NOT_PROVIDED','NOT_PROVIDED','NOT_CHECKED','NOT_CHECKED'],
    ['BUSINESS_ESSENTIALS_CONFIG_UNSAFE','UNSAFE','BUSINESS_ESSENTIALS_CONFIG_UNSAFE','NOT_CHECKED','NOT_CHECKED'],
    ['BUSINESS_NODE_NOT_ENROLLED','VALIDATED','VALIDATED','BUSINESS_NODE_NOT_ENROLLED','NOT_CHECKED'],
    ['BUSINESS_LOCAL_STATE_NOT_INITIALIZED','VALIDATED','VALIDATED','VALIDATED','BUSINESS_LOCAL_STATE_NOT_INITIALIZED'],
    ['BUSINESS_RUNTIME_PREREQUISITES_UNVERIFIED','VALIDATED','VALIDATED','VALIDATED','VALIDATED']
  ];
  for(const [i,r] of results.entries()){
    assert.equal(r.event,'business_essentials_doctor');assert.equal(r.state,'LOCAL_DOCTOR_INCOMPLETE');
    assert.deepEqual([r.blocker,r.configurationState,r.checks.configuration,r.checks.nodeIdentity,r.checks.workspaceMapping],expected[i]);
    assert.equal(r.ready,false);assert.equal(r.productRuntimeReady,false);assert.ok(r.nextAction);
    for(const key of ['auditAndBindingIntegrity','nativeHelpers','isolatedExecution','authenticationAndApproval','connection'])
      assert.equal(r.checks[key],'NOT_CHECKED');
  }
  for(const value of ['/synthetic','synthetic-public-config','91000000-0000-4000-8000-000000000101'])
    assert.ok(!run.stdout.includes(value));
});
