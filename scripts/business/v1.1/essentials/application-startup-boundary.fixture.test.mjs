import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {getRuntimePlatform} from '../platform/runtime-platform.mjs';

// Fixed ESM mocks in this test process only. The real application is imported
// only after all effectful startup dependencies are replaced. No new product
// factory, config option, loader entrypoint or listener is exposed.
test('actual startup factory: early explicit-selection guard and absent-setting argument preservation',async t=>{
  assert.equal(process.platform,'darwin');
  assert.ok(process.getuid()>0);
  assert.equal(typeof t.mock.module,'function');
  const events=[];
  const unexpected=()=>assert.fail('No effect or listener is allowed');
  const nodeIdentity=Object.freeze({nodeId:'10000000-0000-4000-8000-000000000001',platform:'macos'});
  const resolveActiveSession=unexpected;
  const controlPlane=Object.freeze({resolveActiveSession,forSession:unexpected});
  const verifier=Object.freeze({verifyAccessToken:unexpected});
  const legacyRuntime=Object.freeze({initialize:unexpected,close:unexpected,forSession:unexpected,
    getReadiness:()=>({ready:false,state:'NEW'})});
  const fakeServer=Object.freeze({listen:unexpected,close:unexpected});
  let workspaceRegistry,audit,bindings;
  function mock(spec,namedExports){
    // Specifiers are fixed local modules; never derived from config or user input.
    t.mock.module(new URL(spec,import.meta.url).href,{namedExports});
  }
  function call(name,args,result){events.push({name,args});return result;}
  mock('../../business-exec.mjs',{BusinessExecManager:class{constructor(){unexpected();}}});
  mock('../control/runtime-node-identity.mjs',{loadRuntimeNodeIdentity:path=>call('identity',path,nodeIdentity)});
  mock('../runtime/local-workspace-registry.mjs',{LocalWorkspaceRegistry:class{
    constructor(args){workspaceRegistry=this;call('mapping',args,this);}
  }});
  mock('../runtime/business-local-effect-audit.mjs',{BusinessLocalEffectAudit:class{
    constructor(args){audit=this;call('audit',args,this);}
  }});
  mock('../runtime/business-isolated-process-registry.mjs',{BusinessIsolatedProcessRegistry:class{
    constructor(args){bindings=this;call('bindings',args,this);}
  }});
  mock('./control-plane.mjs',{createEssentialsControlPlane:args=>call('control',args,controlPlane)});
  mock('./oauth-auth.mjs',{createEssentialsTokenVerifier:args=>call('verifier',args,verifier)});
  mock('./local-runtime.mjs',{createEssentialsLocalRuntime:args=>call('runtime',args,legacyRuntime)});
  mock('./mcp-server.mjs',{createEssentialsMcpServer:args=>call('server',args,fakeServer)});
  // Real parser, assembly and optional-read contract; no top-level server script.
  const {createEssentialsApplication}=await import('./application.mjs');
  const root='/synthetic-startup-boundary-not-a-real-resource';
  const config={schemaVersion:1,instanceId:'88000000-0000-4000-8000-000000000001',
    supabaseUrl:'https://essentials-test.supabase.co/',publishableKey:'sb_publishable_'+'a'.repeat(24),
    resource:'https://mcp.example.test/mcp',clientIds:['test-client'],port:31871,
    allowedOrigins:['https://client.example.test'],
    localRuntime:{nodeIdentityPath:join(root,'node.json'),mappingStateDir:join(root,'mapping'),
      auditStateDir:join(root,'audit'),bindingStateDir:join(root,'bindings'),
      workspaceRoots:[{workspaceRootId:'fixture',path:join(root,'workspace'),label:'Synthetic fixture'}],
      nativeConfig:{nativeCreateBinary:join(root,'create'),nativeCreateSha256:'b'.repeat(64),
        nativeReplaceBinary:join(root,'replace'),nativeReplaceSha256:'b'.repeat(64),
        nativeMkdirBinary:join(root,'mkdir'),nativeMkdirSha256:'b'.repeat(64)},
      exec:{dockerBinary:join(root,'docker'),dockerSha256:'d'.repeat(64),imageRef:'synthetic-fixture:local',
        imageId:'sha256:'+'e'.repeat(64)}}};
  const before=JSON.stringify(config);
  const explicit={...config,localRuntime:{...config.localRuntime,
    readProvider:{binary:join(root,'read'),expectedBinarySha256:'a'.repeat(64)}}};
  const explicitBefore=JSON.stringify(explicit);
  assert.throws(()=>createEssentialsApplication(explicit),
    {message:'BUSINESS_OPTIONAL_READ_PROVIDER_NOT_ACTIVATED'});
  assert.deepEqual(events,[]);
  assert.equal(JSON.stringify(explicit),explicitBefore);
  const result=createEssentialsApplication(config);
  assert.equal(result,fakeServer);
  const local=config.localRuntime,issuer='https://essentials-test.supabase.co/auth/v1';
  const auth={supabaseUrl:'https://essentials-test.supabase.co',publishableKey:config.publishableKey,
    issuer,resource:config.resource,clientIds:config.clientIds};
  assert.deepEqual(events.map(e=>e.name),['control','verifier','identity','mapping','audit','bindings','runtime','server']);
  assert.deepEqual(events[0].args,auth);
  assert.deepEqual(events[1].args,{...auth,resolveActiveSession});
  assert.equal(events[2].args,local.nodeIdentityPath);
  assert.deepEqual(events[3].args,{stateDir:local.mappingStateDir,nodeId:nodeIdentity.nodeId,
    workspaceRoots:local.workspaceRoots,initialize:false});
  assert.deepEqual(events[4].args,{stateDir:local.auditStateDir,initialize:false});
  assert.deepEqual(events[5].args,{stateDir:local.bindingStateDir,initialize:false});
  const {execManagerFactory,...runtimeArgs}=events[6].args;
  assert.equal(typeof execManagerFactory,'function'); // never invoke
  assert.deepEqual(runtimeArgs,{nodeIdentity,workspaceRegistry,audit,bindings,nativeConfig:local.nativeConfig});
  assert.deepEqual(events[7].args,{issuer,resource:config.resource,instanceId:config.instanceId,
    verifier,controlPlane,localRuntime:legacyRuntime,port:config.port,allowedOrigins:config.allowedOrigins});
  assert.equal(JSON.stringify(config),before);
  assert.equal(legacyRuntime.getReadiness().ready,false);
  assert.equal(getRuntimePlatform().platform,'macos');
});
