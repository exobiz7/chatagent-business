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
