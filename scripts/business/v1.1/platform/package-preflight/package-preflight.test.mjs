import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {createHash} from 'node:crypto';
import {
  mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPackagePreflight} from './preflight.mjs';
import {validatePackageManifest} from './package-contract.mjs';

// Only these fixed, non-sensitive text artifacts are created. They are never
// executed, extracted, installed, signed or imported as product code.
const artifactSources=new Map([
  ['build-info.txt',Buffer.from('ChatAgent Business synthetic build fixture.\n')],
  ['feature-notes.txt',Buffer.from('Synthetic package metadata contract only.\n')]
]);
const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
const arch=process.arch;
assert.ok(platform,'This contract suite requires macOS, Windows or Linux');
assert.ok(['x64','arm64'].includes(arch),'This contract suite requires x64 or arm64');
const version='1.1.0-fixture.1';
const executedOn={platform,arch,nodeVersion:process.version};
const temporary=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-package-preflight-')));
after(()=>rmSync(temporary,{recursive:true,force:true}));
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
let fixtureNumber=0;

function manifest(){
  return {schemaVersion:1,product:'chatagent-business',scope:'synthetic-build-artifact',
    version,platform,arch,files:[...artifactSources].map(([path,bytes])=>({
      path,bytes:bytes.length,sha256:sha256(bytes)
    }))};
}
function fixture({manifestValue=manifest(),manifestBytes,manifestPresent=true,rootPresent=true,
  omitArtifact=null,artifactOverrides={},extraFiles={},expectedOverrides={}}={}){
  // The expected pin comes from source fixture bytes BEFORE any package write.
  // No checker output or filesystem readback is used to derive this expectation.
  const sourceBytes=manifestBytes??Buffer.from(JSON.stringify(manifestValue)+'\n');
  const expected={product:'chatagent-business',version,platform,arch,
    manifestSha256:sha256(sourceBytes),...expectedOverrides};
  const packageRoot=join(temporary,'package-'+(++fixtureNumber));
  if(rootPresent){
    mkdirSync(packageRoot,{mode:0o700});
    if(manifestPresent)writeFileSync(join(packageRoot,'manifest.json'),sourceBytes,{mode:0o600});
    for(const [name,bytes] of artifactSources)
      if(name!==omitArtifact)writeFileSync(join(packageRoot,name),artifactOverrides[name]??bytes,{mode:0o600});
    for(const [name,bytes] of Object.entries(extraFiles))
      writeFileSync(join(packageRoot,name),bytes,{mode:0o600});
  }
  return {packageRoot,expected,configuration:{packageRoot,expected},manifestValue};
}
const untouchedChecks=Object.freeze({manifestHash:'NOT_CHECKED',manifestSchema:'NOT_CHECKED',
  target:'NOT_CHECKED',inventory:'NOT_CHECKED',files:'NOT_CHECKED'});
const targetFailure={manifestHash:'PASS',manifestSchema:'PASS',target:'FAIL',
  inventory:'NOT_CHECKED',files:'NOT_CHECKED'};
const inventoryFailure={manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'FAIL',files:'NOT_CHECKED'};
const fileFailure={manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'PASS',files:'FAIL'};
const publicExpected=expected=>expected===null?null:
  {platform:expected.platform,arch:expected.arch,version:expected.version};

function assertReport(report,{expected=null,status,code,checks}){
  assert.deepEqual(Object.keys(report).sort(),[
    'schemaVersion','scope','status','code','executedOn','expected','observed','checks','verifiedFileCount','verifiedBytes',
    'installationAllowed','installationEntry','installationGuidance','packageExecuted',
    'signingTrustEstablished','packageTrustVerified','ready','productRuntimeReady'
  ].sort());
  assert.equal(report.schemaVersion,1);
  assert.equal(report.scope,'SYNTHETIC_PACKAGE_PREFLIGHT');
  assert.equal(report.status,status);
  assert.equal(report.code,'BUSINESS_PACKAGE_'+code);
  assert.deepEqual(report.executedOn,executedOn);
  assert.deepEqual(report.expected,publicExpected(expected));
  if(report.observed!==null){
    assert.deepEqual(Object.keys(report.observed).sort(),['arch','platform','version']);
    for(const value of Object.values(report.observed))assert.equal(typeof value,'string');
  }
  assert.deepEqual(report.checks,checks);
  for(const field of ['installationAllowed','packageExecuted','signingTrustEstablished',
    'packageTrustVerified','ready','productRuntimeReady'])assert.equal(report[field],false,field);
  assert.equal(report.installationEntry,null);
  assert.deepEqual(report.installationGuidance,[]);
  if(status!=='PASS'){
    assert.equal(report.verifiedFileCount,null);
    assert.equal(report.verifiedBytes,null);
  }
  const values=[report];
  while(values.length){
    const value=values.pop();
    if(typeof value==='string')assert.equal(value.includes(temporary),false,'Reports must not expose fixture paths');
    else if(value&&typeof value==='object')values.push(...Object.values(value));
  }
}
async function blocked(f,code,checks){
  const report=await createPackagePreflight(f.configuration).inspect();
  assertReport(report,{expected:f.expected,status:'BLOCKED',code,checks});
  return report;
}
function snapshot(root){
  return readdirSync(root).sort().map(name=>[name,readFileSync(join(root,name))]);
}

test('current-host synthetic package passes inspection without installing or changing bytes',async()=>{
  const f=fixture(),before=snapshot(f.packageRoot);
  const checker=createPackagePreflight(f.configuration);
  assert.deepEqual(Object.keys(checker).sort(),['getCapabilities','inspect']);
  assert.deepEqual(checker.getCapabilities(),{state:'CONFIGURED',inspectionOnly:true,
    installationAllowed:false,installationEntry:null,installationGuidance:[],
    packageExecuted:false,signingTrustEstablished:false,
    packageTrustVerified:false,ready:false,productRuntimeReady:false});
  const report=await checker.inspect();
  assertReport(report,{expected:f.expected,status:'PASS',code:'PREFLIGHT_PASSED',
    checks:{manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'PASS',files:'PASS'}});
  assert.deepEqual(report.observed,{platform,arch,version});
  assert.equal(report.verifiedFileCount,2);
  assert.equal(report.verifiedBytes,[...artifactSources.values()].reduce((total,bytes)=>total+bytes.length,0));
  assert.deepEqual(snapshot(f.packageRoot),before);
});

test('missing owned package root produces a bounded report with no installation guidance',async()=>{
  const f=fixture({rootPresent:false});
  const report=await blocked(f,'ROOT_MISSING',{...untouchedChecks});
  assert.equal(report.observed,null);
});

test('missing manifest stops before schema, target, inventory and artifact checks',async()=>{
  const f=fixture({manifestPresent:false});
  const report=await blocked(f,'MANIFEST_MISSING',{...untouchedChecks,manifestHash:'FAIL'});
  assert.equal(report.observed,null);
});

test('missing declared text artifact fails inventory without fabricated verified counts',async()=>{
  const f=fixture({omitArtifact:'feature-notes.txt'});
  await blocked(f,'ARTIFACT_MISSING',inventoryFailure);
});

test('a correctly pinned different package version cannot authorize installation',async()=>{
  const f=fixture({manifestValue:{...manifest(),version:'1.1.1-fixture.1'}});
  const report=await blocked(f,'VERSION_MISMATCH',targetFailure);
  assert.deepEqual(report.observed,{platform,arch,version:'1.1.1-fixture.1'});
});

test('OS mismatch distinguishes manifest metadata from the actual execution host',async()=>{
  const otherPlatform=platform==='linux'?'windows':'linux';
  const f=fixture({manifestValue:{...manifest(),platform:otherPlatform}});
  const report=await blocked(f,'TARGET_OS_MISMATCH',targetFailure);
  assert.equal(report.observed.platform,otherPlatform);
  const foreignExpectation=fixture({expectedOverrides:{platform:otherPlatform}});
  const foreignReport=await blocked(foreignExpectation,'TARGET_OS_MISMATCH',
    {...untouchedChecks,target:'FAIL'});
  assert.equal(foreignReport.observed,null);
});

test('architecture mismatch cannot override the actual execution architecture',async()=>{
  const otherArch=arch==='x64'?'arm64':'x64';
  const f=fixture({manifestValue:{...manifest(),arch:otherArch}});
  const report=await blocked(f,'TARGET_ARCH_MISMATCH',targetFailure);
  assert.equal(report.observed.arch,otherArch);
  const foreignExpectation=fixture({expectedOverrides:{arch:otherArch}});
  const foreignReport=await blocked(foreignExpectation,'TARGET_ARCH_MISMATCH',
    {...untouchedChecks,target:'FAIL'});
  assert.equal(foreignReport.observed,null);
});

test('unsupported manifest schema versions are not migrated or interpreted as usable packages',async()=>{
  const f=fixture({manifestValue:{...manifest(),schemaVersion:2}});
  const report=await blocked(f,'MANIFEST_VERSION_UNSUPPORTED',
    {...untouchedChecks,manifestHash:'PASS',manifestSchema:'FAIL'});
  assert.equal(report.observed,null);
});

test('ordinary manifest JSON and schema mistakes return stable inspection failures',async()=>{
  const missingVersion=manifest();delete missingVersion.version;
  const duplicate=manifest();duplicate.files[1]={...duplicate.files[0]};
  const wrongBytes=manifest();wrongBytes.files[0]={...wrongBytes.files[0],bytes:'43'};
  const fixtures=[{manifestBytes:Buffer.from('{unfinished JSON')},
    ...[missingVersion,duplicate,wrongBytes,{...manifest(),unexpected:true}].map(manifestValue=>({manifestValue}))];
  for(const options of fixtures){
    const f=fixture(options);
    const report=await blocked(f,'MANIFEST_INVALID',
      {...untouchedChecks,manifestHash:'PASS',manifestSchema:'FAIL'});
    assert.equal(report.observed,null);
  }
});

test('the independent manifest pin is checked before trusting package metadata',async()=>{
  const f=fixture({expectedOverrides:{manifestSha256:'0'.repeat(64)}});
  const report=await blocked(f,'MANIFEST_HASH_MISMATCH',{...untouchedChecks,manifestHash:'FAIL'});
  assert.equal(report.observed,null);
});

test('ordinary text hash and size mismatches fail without executing or replacing artifacts',async()=>{
  const source=artifactSources.get('build-info.txt');
  const changed=Buffer.from(source.toString('utf8').replace('ChatAgent','Synthetic'));
  assert.equal(changed.length,source.length);
  const changedFixture=fixture({artifactOverrides:{'build-info.txt':changed}});
  const before=snapshot(changedFixture.packageRoot);
  await blocked(changedFixture,'ARTIFACT_HASH_MISMATCH',fileFailure);
  assert.deepEqual(snapshot(changedFixture.packageRoot),before);
  const longerFixture=fixture({artifactOverrides:{'build-info.txt':Buffer.concat([source,Buffer.from('Extra text.\n')])}});
  await blocked(longerFixture,'ARTIFACT_SIZE_MISMATCH',fileFailure);
});

test('six target combinations are metadata validation only, not six executed platforms',()=>{
  for(const targetPlatform of ['macos','windows','linux'])for(const targetArch of ['x64','arm64']){
    const value={...manifest(),platform:targetPlatform,arch:targetArch};
    const validated=validatePackageManifest(value);
    assert.deepEqual(validated,value);
    assert.notEqual(validated,value);
  }
  assert.deepEqual(executedOn,{platform,arch,nodeVersion:process.version});
});

test('unconfigured inspection and malformed configuration never expose an installation entry',async()=>{
  const empty=createPackagePreflight();
  assert.equal(empty.getCapabilities().state,'UNCONFIGURED');
  assert.equal(empty.getCapabilities().installationAllowed,false);
  assert.equal(empty.getCapabilities().ready,false);
  assert.equal(empty.getCapabilities().productRuntimeReady,false);
  const report=await empty.inspect();
  assertReport(report,{status:'UNCONFIGURED',code:'UNCONFIGURED',checks:{...untouchedChecks}});
  assert.equal(report.observed,null);
  const f=fixture();
  for(const invalid of [null,{packageRoot:f.packageRoot},{expected:f.expected},
    {...f.configuration,packageRoot:'relative-package'},
    {...f.configuration,expected:{...f.expected,manifestSha256:'invalid'}},
    {...f.configuration,expected:{...f.expected,product:'other-product'}},
    {...f.configuration,platform:'windows'}])
    assert.throws(()=>createPackagePreflight(invalid),{message:'BUSINESS_PACKAGE_CONFIG_INVALID'});
  await assert.rejects(()=>createPackagePreflight(f.configuration).inspect({platform:'windows'}),
    {message:'BUSINESS_PACKAGE_INPUT_INVALID'});
});

test('an undeclared extra plain text file is reported without package activation',async()=>{
  const f=fixture({extraFiles:{'extra-note.txt':Buffer.from('Undeclared synthetic note.\n')}});
  await blocked(f,'UNDECLARED_ENTRY',inventoryFailure);
});
