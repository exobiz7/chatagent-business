import assert from 'node:assert/strict';
import test from 'node:test';
import {existsSync,lstatSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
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

test('Windows setup blocks unverified user-private state before config or writes',()=>{
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows'}:{};
  // Synthetic platform discriminator only in this disposable test process.
  // No native Windows API, config, credential, directory lookup or write.
  const script="Object.defineProperty(process,'platform',{value:'win32'});"+
    "process.argv=[process.execPath,'synthetic-entry','setup','Synthetic Windows'];"+
    "await import("+JSON.stringify(entry.href)+");";
  const r=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--input-type=module','-e',script],{env,encoding:'utf8',timeout:5000});
  assert.ifError(r.error);assert.equal(r.status,1,r.stderr);
  assert.equal(r.stdout,'');
  const result=JSON.parse(r.stderr);
  assert.equal(result.event,'business_essentials_setup_failed');
  assert.equal(result.error,'BUSINESS_WINDOWS_STATE_OWNERSHIP_UNVERIFIED');
  assert.equal(result.state,'UNSUPPORTED');
  assert.equal(result.stateInitialized,false);assert.equal(result.productStateWrites,false);
  for(const key of ['ready','productRuntimeReady','userFileWrites','credentials','remoteDevices'])
    assert.equal(result[key],false);
  assert.match(result.nextAction,/ownership and access restrictions are not verified/);
  assert.ok(!r.stderr.includes('Synthetic Windows'));
});

test('Linux setup reports XDG metadata only and never authorizes writes',async()=>{
  const {inspectLinuxStateLayout}=await import('../platform/user-state/local-state-store.mjs');
  const uid=1001,homeDirectory='/synthetic/home',base={homeDirectory,uid,environment:{}};
  const roots=new Map([['/',0],['/synthetic',0],[homeDirectory,uid],
    [homeDirectory+'/.config',uid],[homeDirectory+'/.local',uid],[homeDirectory+'/.local/state',uid],
    [homeDirectory+'/.config/chatagent-business',uid],[homeDirectory+'/.local/state/chatagent-business',uid]]);
  const seen=[];
  const readMetadata=async path=>{
    seen.push(path);if(!roots.has(path))return null;
    return {directory:true,symbolicLink:false,canonical:path,uid:roots.get(path),
      mode:path.endsWith('/chatagent-business')?0o700:0o755};
  };
  const check=async (overrides={})=>{
    const value=await inspectLinuxStateLayout({...base,readMetadata,...overrides});
    for(const key of ['stateInitialized','productStateWrites','ready','productRuntimeReady','credentials','remoteDevices'])
      assert.equal(value[key],false);
    assert.equal(value.state,'UNSUPPORTED');return value;
  };
  let value=await check();
  assert.equal(value.settingsState,'POSIX_METADATA_MATCHED');assert.equal(value.persistentState,'POSIX_METADATA_MATCHED');
  assert.ok(seen.every(path=>roots.has(path)));assert.ok(!JSON.stringify(value).includes(homeDirectory));
  roots.delete(homeDirectory+'/.config/chatagent-business');
  value=await check();assert.equal(value.settingsState,'PRODUCT_DIRECTORY_MISSING');
  roots.set(homeDirectory+'/.config',2000);
  value=await check();assert.equal(value.settingsState,'DIRECTORY_UNSAFE');
  roots.set(homeDirectory+'/.config',uid);
  value=await check({readMetadata:async path=>({...await readMetadata(path),mode:0o777})});
  assert.equal(value.settingsState,'DIRECTORY_UNSAFE');
  value=await check({readMetadata:async path=>{const m=await readMetadata(path);return path===homeDirectory?{...m,symbolicLink:true}:m;}});
  assert.equal(value.settingsState,'DIRECTORY_UNSAFE');
  value=await check({readMetadata:async()=>{throw Error('synthetic I/O unavailable');}});
  assert.equal(value.settingsState,'METADATA_UNCONFIRMED');
  const before=seen.length;
  value=await check({environment:{XDG_CONFIG_HOME:'/outside/config'}});
  assert.equal(value.settingsState,'LAYOUT_UNCONFIRMED');assert.equal(seen.length,before);
  value=await check({uid:0});assert.equal(value.settingsState,'USER_CONTEXT_UNCONFIRMED');assert.equal(seen.length,before);

  // Existing entrypoint with synthetic Linux/root discriminator. No actual
  // user lookup or directory metadata read occurs in this child.
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows'}:{};
  const script="Object.defineProperty(process,'platform',{value:'linux'});"+
    "Object.defineProperty(process,'getuid',{value:()=>0});"+
    "Object.defineProperty(process,'geteuid',{value:()=>0});"+
    "process.argv=[process.execPath,'synthetic-entry','setup','Synthetic Linux'];"+
    "await import("+JSON.stringify(entry.href)+");";
  const r=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--input-type=module','-e',script],{env,encoding:'utf8',timeout:5000});
  assert.ifError(r.error);assert.equal(r.status,1,r.stderr);assert.equal(r.stdout,'');
  const response=JSON.parse(r.stderr);
  assert.equal(response.error,'BUSINESS_LINUX_STATE_INITIALIZATION_UNVERIFIED');
  assert.equal(response.settingsState,'USER_CONTEXT_UNCONFIRMED');
  assert.equal(response.persistentState,'USER_CONTEXT_UNCONFIRMED');
  assert.equal(response.stateInitialized,false);assert.equal(response.productStateWrites,false);
  assert.equal(response.productRuntimeReady,false);assert.ok(!r.stderr.includes('Synthetic Linux'));
});

test('macOS setup success exposes the existing enrollment and approval status commands',
  {skip:process.platform!=='darwin'},()=>{
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const application=new URL('./application.mjs',import.meta.url);
  const setupModule=new URL('./setup-local-state.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const fixture={stateInitialized:true,nodeId:'91000000-0000-4000-8000-000000000101',
    platform:'macos',enrollmentRequired:true,ready:false,productRuntimeReady:false};
  const script=[
    "import assert from 'node:assert/strict';import {mock} from 'node:test';",
    "const config={localRuntime:Object.freeze({})},fixture="+JSON.stringify(fixture)+";",
    "let loads=0,setups=0;const forbidden=()=>assert.fail('UNEXPECTED_EFFECT');",
    "const loadEssentialsConfig=value=>{assert.equal(value,'synthetic-config');loads++;return config;};",
    "const setupEssentialsLocalState=(value,options)=>{assert.equal(value,config.localRuntime);assert.deepEqual(options,{nodeName:'Synthetic Mac'});setups++;return fixture;};",
    "mock.module("+JSON.stringify(application.href)+",{cache:true,exports:{loadEssentialsConfig,createEssentialsApplication:forbidden,manageEssentialsNode:forbidden}});",
    "mock.module("+JSON.stringify(setupModule.href)+",{cache:true,exports:{setupEssentialsLocalState}});",
    "assert.equal((await import("+JSON.stringify(application.href)+")).loadEssentialsConfig,loadEssentialsConfig);",
    "assert.equal((await import("+JSON.stringify(setupModule.href)+")).setupEssentialsLocalState,setupEssentialsLocalState);",
    "globalThis.fetch=forbidden;process.argv=[process.execPath,'synthetic-entry','setup','Synthetic Mac'];",
    "await import("+JSON.stringify(entry.href)+");assert.equal(loads,1);assert.equal(setups,1);"
  ].join('\n');
  const run=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--experimental-test-module-mocks','--input-type=module','-e',script],
    {env:{BUSINESS_ESSENTIALS_CONFIG:'synthetic-config'},encoding:'utf8',timeout:5000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr);
  const response=JSON.parse(run.stdout);
  assert.deepEqual(response,{event:'business_essentials_setup_complete',...fixture,
    nextAction:'Use the same public configuration and the approved client for this resource. Request personal-node enrollment, then check administrator approval with node-status. Preserve the enrollment operation UUID; do not repeat setup.',
    nextCommandTemplate:'npm run --silent start:business:essentials -- enroll <organization-slug> <operation-uuid>',
    statusCommandTemplate:'npm run --silent start:business:essentials -- node-status <organization-slug>',
    nextCommandInput:'Replace the placeholders with your authorized organization and an explicit operation UUID where required. Supply the current session through the existing approved-client stdin flow. Run commands explicitly.',
    automaticEnrollment:false});
  assert.ok(!run.stdout.includes('synthetic-config'));
});

test('setup failure reports preserved local state and offline Doctor guidance without retry',
  {skip:process.platform!=='darwin'},()=>{
  const entry=new URL('../business-v11-server.mjs',import.meta.url);
  const application=new URL('./application.mjs',import.meta.url);
  const setupModule=new URL('./setup-local-state.mjs',import.meta.url);
  const root=fileURLToPath(new URL('../../../../',import.meta.url));
  const script=[
    "import assert from 'node:assert/strict';import {mock} from 'node:test';",
    "const config={localRuntime:Object.freeze({})};let error,loads=0,setups=0;",
    "const forbidden=()=>assert.fail('UNEXPECTED_EFFECT');globalThis.fetch=forbidden;",
    "const loadEssentialsConfig=p=>{assert.equal(p,'synthetic-config');loads++;return config;};",
    "const setupEssentialsLocalState=(value,options)=>{assert.equal(value,config.localRuntime);assert.deepEqual(options,{nodeName:'Synthetic Mac'});setups++;throw Error(error);};",
    "mock.module("+JSON.stringify(application.href)+",{cache:true,exports:{loadEssentialsConfig,createEssentialsApplication:forbidden,manageEssentialsNode:forbidden}});",
    "mock.module("+JSON.stringify(setupModule.href)+",{cache:true,exports:{setupEssentialsLocalState}});",
    "assert.equal((await import("+JSON.stringify(application.href)+")).loadEssentialsConfig,loadEssentialsConfig);",
    "assert.equal((await import("+JSON.stringify(setupModule.href)+")).setupEssentialsLocalState,setupEssentialsLocalState);",
    "process.argv=[process.execPath,'synthetic-entry','setup','Synthetic Mac'];",
    "for(const [i,code] of ['BUSINESS_LOCAL_SETUP_INCOMPLETE','BUSINESS_LOCAL_SETUP_ALREADY_EXISTS','BUSINESS_LOCAL_SETUP_PARENT_UNSAFE'].entries()){error=code;process.exitCode=undefined;await import("+JSON.stringify(entry.href)+"+'?setup-failure-'+i);assert.equal(process.exitCode,1);}",
    "assert.equal(loads,3);assert.equal(setups,3);process.exitCode=0;"
  ].join('\n');
  const run=spawnSync(process.execPath,['--permission','--allow-fs-read='+root,
    '--experimental-test-module-mocks','--input-type=module','-e',script],
    {env:{BUSINESS_ESSENTIALS_CONFIG:'synthetic-config'},encoding:'utf8',timeout:5000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr);
  assert.equal(run.stdout,'');
  const reports=run.stderr.trim().split('\n').filter(line=>line.startsWith('{')).map(line=>JSON.parse(line));
  assert.equal(reports.length,3);
  for(const [i,state] of ['PARTIAL_SETUP_REPORTED','EXISTING_STATE_UNVERIFIED'].entries()){
    assert.deepEqual(reports[i],{event:'business_essentials_setup_failed',
      error:i===0?'BUSINESS_LOCAL_SETUP_INCOMPLETE':'BUSINESS_LOCAL_SETUP_ALREADY_EXISTS',
      localState:state,stateInitialized:null,automaticRetry:false,ready:false,productRuntimeReady:false,
      nextAction:'Preserve existing local state and identity. Do not repeat setup, delete state or regenerate identity. Use the same public configuration for the offline Doctor; initialization and recovery readiness remain unverified.',
      nextCommand:'npm run --silent start:business:essentials -- doctor'});
  }
  assert.deepEqual(reports[2],{event:'business_essentials_setup_failed',error:'BUSINESS_LOCAL_SETUP_PARENT_UNSAFE'});
  assert.ok(!run.stderr.includes('synthetic-config'));assert.ok(!run.stderr.includes('Synthetic Mac'));
});
