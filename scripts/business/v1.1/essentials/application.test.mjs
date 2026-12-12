import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,writeFileSync,rmSync,chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parseEssentialsConfig,loadEssentialsConfig} from './application.mjs';

const config={schemaVersion:1,instanceId:'88000000-0000-4000-8000-000000000001',
  supabaseUrl:'https://essentials-test.supabase.co',publishableKey:'sb_publishable_'+'a'.repeat(24),
  resource:'https://mcp.example.test/mcp',clientIds:['test-client'],port:31871};

test('bootstrap requires explicit public configuration and excludes credentials and privilege options',()=>{
  assert.deepEqual(parseEssentialsConfig(config),config);
  for(const change of [{accessToken:'should-never-be-stored'},{refreshToken:'should-never-be-stored'},
    {serviceRoleKey:'not-allowed'},{bindHost:'0.0.0.0'},{hostUser:true},{port:0},{port:80},{clientIds:[]}])
    assert.throws(()=>parseEssentialsConfig({...config,...change}),/BUSINESS_ESSENTIALS_CONFIG_INVALID/);
  const partial={...config};delete partial.resource;
  assert.throws(()=>parseEssentialsConfig(partial),/BUSINESS_ESSENTIALS_CONFIG_INVALID/);
});

test('public config loader bounds the file and rejects unsafe write permissions on POSIX',t=>{
  const dir=mkdtempSync(join(tmpdir(),'chatagent-config-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'runtime.json');writeFileSync(file,JSON.stringify(config),{mode:0o600});
  assert.deepEqual(loadEssentialsConfig(file),config);
  if(typeof process.getuid==='function'){
    chmodSync(file,0o666);assert.throws(()=>loadEssentialsConfig(file),/BUSINESS_ESSENTIALS_CONFIG_UNSAFE/);
    chmodSync(file,0o600);
  }
  writeFileSync(file,' '.repeat(65537));assert.throws(()=>loadEssentialsConfig(file),/BUSINESS_ESSENTIALS_CONFIG_UNSAFE/);
});

test('real entrypoint exits without listening when operator configuration is absent',()=>{
  const env={...process.env};delete env.BUSINESS_ESSENTIALS_CONFIG;
  const child=spawnSync(process.execPath,[fileURLToPath(new URL('../business-v11-server.mjs',import.meta.url))],
    {env,encoding:'utf8',timeout:10000});
  assert.equal(child.status,1);assert.equal(child.stdout,'');
  const failure=JSON.parse(child.stderr.trim());
  assert.deepEqual(failure,{event:'business_essentials_start_failed',error:'BUSINESS_ESSENTIALS_CONFIG_INVALID'});
});
