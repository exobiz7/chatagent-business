import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {chmodSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {RUNTIME_HEALTH_PRODUCT,ESSENTIALS_RUNTIME_VERSION,assertRuntimeHealthUrl,
  createRuntimeHealth,probeRuntimeHealth} from '../runtime/runtime-health.mjs';
import {loadBusinessV11OperatorConfig} from '../ops/business-v11-operator-config.mjs';
import {createBusinessV11OperatorFromConfig,createBusinessV11RuntimeProbe} from '../ops/business-v11-ops-cli.mjs';

const instanceId='91000000-0000-4000-8000-000000000001';
const health={product:'ChatAgent Business',version:'1.1.0-essentials',instanceId,ready:true,fixture:false};
const expected={expectedVersion:health.version,expectedInstanceId:instanceId};

async function withServer(handler,run){
  const server=createServer(handler);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url=`http://127.0.0.1:${server.address().port}/healthz`;
  try{return await run(url);}
  finally{
    const closed=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    server.closeAllConnections();
    await closed;
  }
}

test('health builder requires explicit boolean readiness and a runtime UUID',()=>{
  assert.equal(RUNTIME_HEALTH_PRODUCT,health.product);
  assert.equal(ESSENTIALS_RUNTIME_VERSION,health.version);
  assert.deepEqual(createRuntimeHealth({instanceId,ready:true}),health);
  assert.deepEqual(createRuntimeHealth({instanceId,ready:false}),{...health,ready:false});
  for(const ready of [undefined,null,'true',1])
    assert.throws(()=>createRuntimeHealth({instanceId,ready}),/BUSINESS_RUNTIME_HEALTH_READY_INVALID/);
  for(const invalidId of [undefined,'',null,'runtime-a'])
    assert.throws(()=>createRuntimeHealth({instanceId:invalidId,ready:true}),/BUSINESS_RUNTIME_HEALTH_IDENTITY_INVALID/);
});

test('HTTP 200 only becomes READY for the configured real runtime',async()=>{
  let response=health;
  const cases=[
    ['matching ready runtime',health,'READY'],
    ['runtime explicitly not ready',{...health,ready:false},'RUNTIME_NOT_READY'],
    ['live status cannot override false',{...health,ready:false,status:'live'},'RUNTIME_NOT_READY'],
    ['old ready:false body',{ready:false},'RUNTIME_HEALTH_FIXTURE_REJECTED'],
    ['old live fixture body',{status:'live'},'RUNTIME_HEALTH_BODY_INVALID'],
    ['fixture marked true',{...health,fixture:true},'RUNTIME_HEALTH_FIXTURE_REJECTED'],
    ['fixture field missing',{...health,fixture:undefined},'RUNTIME_HEALTH_FIXTURE_REJECTED'],
    ['probe fixture',{...health,probe:true},'RUNTIME_HEALTH_FIXTURE_REJECTED'],
    ['no-effect fixture',{...health,noEffect:true},'RUNTIME_HEALTH_FIXTURE_REJECTED'],
    ['wrong product',{...health,product:'Other Product'},'RUNTIME_HEALTH_PRODUCT_MISMATCH'],
    ['wrong version',{...health,version:'0.0.0'},'RUNTIME_HEALTH_VERSION_MISMATCH'],
    ['wrong instance',{...health,instanceId:'91000000-0000-4000-8000-000000000002'},'RUNTIME_HEALTH_INSTANCE_MISMATCH'],
    ['string ready',{...health,ready:'true'},'RUNTIME_HEALTH_BODY_INVALID'],
    ['array body',[],'RUNTIME_HEALTH_BODY_INVALID'],
    ['null body',null,'RUNTIME_HEALTH_BODY_INVALID']
  ];
  await withServer((_req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(response));},async url=>{
    const runtimeProbe=createBusinessV11RuntimeProbe({runtimeHealthUrl:url,
      expectedRuntimeVersion:health.version,expectedRuntimeInstanceId:instanceId});
    for(const [name,body,status] of cases){
      response=body;
      assert.deepEqual(await runtimeProbe(),{ready:status==='READY',status},name);
    }
  });
});

test('legacy and incomplete expected identity never contact the configured endpoint',async()=>{
  let requests=0;
  await withServer((_req,res)=>{requests++;res.end(JSON.stringify(health));},async url=>{
    assert.deepEqual(await createBusinessV11RuntimeProbe({runtimeHealthUrl:url})(),
      {ready:false,status:'RUNTIME_IDENTITY_NOT_CONFIGURED'});
    assert.deepEqual(await probeRuntimeHealth({url,expectedVersion:health.version}),
      {ready:false,status:'RUNTIME_HEALTH_IDENTITY_CONFIG_INVALID'});
    assert.deepEqual(await probeRuntimeHealth({url,expectedVersion:health.version,expectedInstanceId:'not-a-uuid'}),
      {ready:false,status:'RUNTIME_HEALTH_IDENTITY_CONFIG_INVALID'});
    assert.equal(requests,0);
  });
});

test('health endpoint is restricted to a credential-free loopback /healthz URL',async()=>{
  for(const url of ['http://127.0.0.1:3000/healthz','http://localhost:3000/healthz','http://[::1]:3000/healthz'])
    assert.doesNotThrow(()=>assertRuntimeHealthUrl(url));
  for(const url of ['https://127.0.0.1:3000/healthz','http://example.com:3000/healthz',
    'http://127.0.0.1:3000/other','http://127.0.0.1:3000/healthz?secret=value',
    'http://127.0.0.1:3000/healthz#fragment','http://user:pass@127.0.0.1:3000/healthz',
    'http://127.0.0.1:0/healthz','file:///healthz']){
    assert.throws(()=>assertRuntimeHealthUrl(url),/BUSINESS_RUNTIME_HEALTH_URL_INVALID/);
    assert.deepEqual(await probeRuntimeHealth({url,...expected}),{ready:false,status:'RUNTIME_HEALTH_URL_INVALID'});
  }
});

test('non-200, redirects, non-JSON, invalid JSON and oversized bodies fail closed',async()=>{
  let mode='redirect',followedRedirect=0;
  await withServer((req,res)=>{
    if(req.url==='/redirected'){followedRedirect++;res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(health));return;}
    if(mode==='redirect'){res.writeHead(302,{location:'/redirected'});res.end();return;}
    if(mode==='http-status'){res.writeHead(201,{'content-type':'application/json'});res.end(JSON.stringify(health));return;}
    if(mode==='content-type'){res.writeHead(200,{'content-type':'text/html'});res.end(JSON.stringify(health));return;}
    if(mode==='invalid-json'){res.writeHead(200,{'content-type':'application/json'});res.end('{');return;}
    if(mode==='content-length'){res.writeHead(200,{'content-type':'application/json','content-length':'9000'});res.flushHeaders();return;}
    if(mode==='chunked-size'){
      res.writeHead(200,{'content-type':'application/json','transfer-encoding':'chunked'});
      res.write('{"padding":"');res.write('x'.repeat(8192));res.end('"}');
    }
  },async url=>{
    for(const [next,status] of [
      ['redirect','RUNTIME_HEALTH_UNAVAILABLE'],['http-status','RUNTIME_HEALTH_HTTP_STATUS'],
      ['content-type','RUNTIME_HEALTH_CONTENT_TYPE_INVALID'],['invalid-json','RUNTIME_HEALTH_BODY_INVALID'],
      ['content-length','RUNTIME_HEALTH_BODY_TOO_LARGE'],['chunked-size','RUNTIME_HEALTH_BODY_TOO_LARGE']
    ]){
      mode=next;
      assert.deepEqual(await probeRuntimeHealth({url,...expected}),{ready:false,status},mode);
    }
    assert.equal(followedRedirect,0);
  });
});

test('one timeout covers both unresponsive headers and a stalled response body',async()=>{
  for(const sendHeaders of [false,true]){
    let bodyStarted=false;
    await withServer((_req,res)=>{
      if(sendHeaders){res.writeHead(200,{'content-type':'application/json'});res.write('{"ready":');bodyStarted=true;}
    },async url=>{
      assert.deepEqual(await probeRuntimeHealth({url,...expected,timeoutMs:150}),
        {ready:false,status:'RUNTIME_HEALTH_TIMEOUT'});
      if(sendHeaders)assert.equal(bodyStarted,true);
    });
  }
});

test('operator schema 2 preserves legacy backup configuration and validates the optional identity pair',
  {skip:process.platform==='win32'?'Existing operator config permission checks require the pending Windows ACL adapter':false},async()=>{
  const root=mkdtempSync(join(tmpdir(),'business-runtime-health-'));
  chmodSync(root,0o700);
  const configPath=join(root,'operator.json');
  const base={schemaVersion:2,authConfigPath:join(root,'auth.json'),backupKeyService:'runtime-health-backup',
    backupsDir:join(root,'backups'),expectedNodeVersion:'v24.24.0',maintenanceDatabaseUrlEnv:'BUSINESS_MAINTENANCE_DATABASE_URL',
    nodeBinary:process.execPath,organizationId:'runtime-health-test',repoRoot:root,runtimeHealthUrl:'http://127.0.0.1:3000/healthz'};
  const save=cfg=>writeFileSync(configPath,JSON.stringify(cfg),{mode:0o600});
  try{
    save(base);
    const legacy=loadBusinessV11OperatorConfig(configPath);
    assert.equal(legacy.schemaVersion,2);assert.equal(legacy.backupKeyService,base.backupKeyService);
    assert.deepEqual(await createBusinessV11RuntimeProbe(legacy)(),{ready:false,status:'RUNTIME_IDENTITY_NOT_CONFIGURED'});
    const identified={...base,expectedRuntimeVersion:health.version,expectedRuntimeInstanceId:instanceId};
    save(identified);
    assert.equal(loadBusinessV11OperatorConfig(configPath).expectedRuntimeInstanceId,instanceId);
    for(const invalid of [
      {...base,expectedRuntimeVersion:health.version},{...base,expectedRuntimeInstanceId:instanceId},
      {...identified,expectedRuntimeInstanceId:'invalid'},{...identified,expectedRuntimeVersion:null}
    ]){save(invalid);assert.throws(()=>loadBusinessV11OperatorConfig(configPath),/BUSINESS_V11_RUNTIME_IDENTITY_CONFIG_INVALID/);}
    save({...identified,unknown:true});
    assert.throws(()=>loadBusinessV11OperatorConfig(configPath),/BUSINESS_V11_OPS_CONFIG_INVALID/);
    save({...identified,nodeBinary:undefined});
    assert.throws(()=>loadBusinessV11OperatorConfig(configPath),/BUSINESS_V11_OPS_CONFIG_INVALID/);
    save({...identified,runtimeHealthUrl:'http://name:secret@127.0.0.1:3000/healthz'});
    assert.throws(()=>loadBusinessV11OperatorConfig(configPath),/BUSINESS_V11_OPS_CONFIG_INVALID/);

    // Only constructor validation runs: this temporary file is never executed,
    // and no Keychain, Supabase, database, or runtime service is contacted.
    const helper=join(root,'unused-constructor-helper');
    const helperContent='constructor validation only';
    writeFileSync(helper,helperContent,{mode:0o600});
    writeFileSync(base.authConfigPath,JSON.stringify({schemaVersion:1,expectedSchemaVersion:1,
      keychainHelper:helper,keychainHelperSha256:createHash('sha256').update(helperContent).digest('hex'),
      keychainService:'runtime-health-auth',projectRef:'a'.repeat(20),publishableKey:'sb_publishable_'+'a'.repeat(20),
      url:'https://'+'a'.repeat(20)+'.supabase.co'}),{mode:0o600});
    save(base);
    const operator=createBusinessV11OperatorFromConfig(configPath);
    assert.equal(operator.keyStore.store.account,base.organizationId);
    assert.equal(operator.keyStore.store.service,base.backupKeyService);
    assert.deepEqual(await operator.runtimeProbe(),{ready:false,status:'RUNTIME_IDENTITY_NOT_CONFIGURED'});

    chmodSync(configPath,0o666);
    assert.throws(()=>loadBusinessV11OperatorConfig(configPath),/BUSINESS_V11_OPS_CONFIG_UNSAFE/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
