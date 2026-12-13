import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {inspectBinaryHeader,BINARY_HEADER_LIMIT} from './binary-header.mjs';
import {createPackagePreflight} from './preflight.mjs';

// Fixed header bytes only: no code, sections, executable permission or loader.
const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
const arch=process.arch;
const target={platform,arch};
const formats={macos:'MACHO64_LE',windows:'PE32_PLUS',linux:'ELF64_LE'};
const otherArch=arch==='x64'?'arm64':'x64';
const otherPlatform=platform==='linux'?'macos':'linux';
const selected='binary-header.fixture',other='build-note.txt';
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const version='1.1.0-fixture.1';
function header(os,cpu){
  if(os==='macos'){
    const b=Buffer.alloc(32);b.writeUInt32LE(0xfeedfacf);
    b.writeUInt32LE(cpu==='x64'?0x01000007:0x0100000c,4);return b;
  }
  if(os==='windows'){
    const b=Buffer.alloc(64+24+112);b.write('MZ',0,'ascii');
    b.writeUInt32LE(64,60);b.writeUInt32LE(0x4550,64);
    b.writeUInt16LE(cpu==='x64'?0x8664:0xaa64,68);
    b.writeUInt16LE(112,84);b.writeUInt16LE(0x20b,88);return b;
  }
  const b=Buffer.alloc(64);Buffer.from([0x7f,0x45,0x4c,0x46,2,1,1]).copy(b);
  b.writeUInt16LE(cpu==='x64'?62:183,18);
  b.writeUInt32LE(1,20);b.writeUInt16LE(64,52);return b;
}
function fixture(t,{bytes=header(platform,arch),versionOverride=version,
  manifestPin,otherBytes=Buffer.from('Synthetic note.\n'),
  writtenOther=otherBytes,omitSelected=false}={}){
  const root=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-binary-preflight-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const sources=[[selected,bytes],[other,otherBytes]];
  const manifest={schemaVersion:1,product:'chatagent-business',scope:'synthetic-build-artifact',
    version:versionOverride,platform,arch,files:sources.map(([path,b])=>({path,bytes:b.length,sha256:sha256(b)}))};
  const manifestBytes=Buffer.from(JSON.stringify(manifest)+'\n');
  const expected={product:'chatagent-business',version,platform,arch,
    manifestSha256:manifestPin??sha256(manifestBytes)};
  writeFileSync(join(root,'manifest.json'),manifestBytes,{flag:'wx',mode:0o600});
  if(!omitSelected)writeFileSync(join(root,selected),bytes,{flag:'wx',mode:0o600});
  writeFileSync(join(root,other),writtenOther,{flag:'wx',mode:0o600});
  return {packageRoot:root,expected,binaryArtifact:selected};
}
const initial={manifestHash:'NOT_CHECKED',manifestSchema:'NOT_CHECKED',
  target:'NOT_CHECKED',inventory:'NOT_CHECKED',files:'NOT_CHECKED',binaryHeader:'NOT_CHECKED'};
const passed={manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'PASS',files:'PASS',binaryHeader:'PASS'};
function disabled(r){
  for(const k of ['installationAllowed','packageExecuted','signingTrustEstablished',
    'packageTrustVerified','ready','productRuntimeReady'])assert.equal(r[k],false,k);
  assert.equal(r.installationEntry,null);assert.deepEqual(r.installationGuidance,[]);
}
function report(r,status,code,checks){
  assert.equal(r.schemaVersion,2);assert.equal(r.binaryInspection,'HEADER_ONLY');
  assert.equal(r.status,status);assert.equal(r.code,'BUSINESS_PACKAGE_'+code);
  assert.deepEqual(r.checks,checks);disabled(r);
  if(status!=='PASS'){assert.equal(r.verifiedFileCount,null);assert.equal(r.verifiedBytes,null);}
}
async function blocked(t,options,code,checks){
  const r=await createPackagePreflight(fixture(t,options)).inspect();
  report(r,'BLOCKED',code,checks);return r;
}
test('six inert header combinations classify only declared format and architecture',()=>{
  for(const os of Object.keys(formats))for(const cpu of ['x64','arm64']){
    const r=inspectBinaryHeader(header(os,cpu),{platform:os,arch:cpu});
    assert.deepEqual(r,{status:'PASS',code:'BUSINESS_PACKAGE_BINARY_HEADER_MATCHED',
      observed:{format:formats[os],arch:cpu}});
  }
});
test('ordinary unsupported text, 32-bit and other header formats are not classified as matching',()=>{
  const elf=header('linux','x64');elf[4]=1;
  const pe=header('windows','x64');pe.writeUInt16LE(0x10b,88);
  for(const b of [Buffer.from('text fixture'),Buffer.from([0xca,0xfe,0xba,0xbe]),
    Buffer.from([0xce,0xfa,0xed,0xfe]),elf,pe])
    assert.equal(inspectBinaryHeader(b,target).status,'UNSUPPORTED');
});
test('short recognized headers are invalid',()=>{
  for(const os of Object.keys(formats))
    assert.equal(inspectBinaryHeader(header(os,arch).subarray(0,8),target).status,'INVALID');
});
test('unsupported machine type remains unsupported',()=>{
  const b=header('linux','x64');b.writeUInt16LE(3,18);
  assert.equal(inspectBinaryHeader(b,target).code,'BUSINESS_PACKAGE_BINARY_ARCH_UNSUPPORTED');
});
test('a header outside the bounded PE prefix remains unsupported',()=>{
  const b=Buffer.alloc(64);b.write('MZ',0,'ascii');b.writeUInt32LE(BINARY_HEADER_LIMIT,60);
  assert.equal(inspectBinaryHeader(b,target).code,'BUSINESS_PACKAGE_BINARY_HEADER_RANGE_UNSUPPORTED');
});
test('host synthetic header matches after all hashes, bounded prefix and bytes preserved',async t=>{
  const bytes=Buffer.concat([header(platform,arch),Buffer.alloc(BINARY_HEADER_LIMIT,0)]);
  const f=fixture(t,{bytes}),checker=createPackagePreflight(f);
  disabled(checker.getCapabilities());
  const r=await checker.inspect();report(r,'PASS','PREFLIGHT_PASSED',passed);
  assert.deepEqual(r.observedBinary,{format:formats[platform],arch});
  assert.equal(r.verifiedFileCount,2);
  assert.equal(r.verifiedBytes,bytes.length+Buffer.byteLength('Synthetic note.\n'));
  assert.deepEqual(readFileSync(join(f.packageRoot,selected)),bytes);
});
test('hash-only configuration keeps the exact legacy report shape and accepts text',async t=>{
  const {binaryArtifact,...f}=fixture(t,{bytes:Buffer.from('plain synthetic note')});
  const r=await createPackagePreflight(f).inspect();
  assert.equal(r.schemaVersion,1);assert.equal(r.status,'PASS');disabled(r);
  assert.deepEqual(Object.keys(r).sort(),[
    'schemaVersion','scope','status','code','executedOn','expected','observed','checks','verifiedFileCount','verifiedBytes',
    'installationAllowed','installationEntry','installationGuidance','packageExecuted','signingTrustEstablished',
    'packageTrustVerified','ready','productRuntimeReady'].sort());
  const {binaryHeader,...v1}=passed;assert.deepEqual(r.checks,v1);
});
test('correctly hashed foreign format is blocked after hashes pass',async t=>{
  const r=await blocked(t,{bytes:header(otherPlatform,arch)},'BINARY_FORMAT_MISMATCH',{...passed,binaryHeader:'FAIL'});
  assert.deepEqual(r.observedBinary,{format:formats[otherPlatform],arch});
});
test('correctly hashed other architecture is blocked after hashes pass',async t=>{
  const r=await blocked(t,{bytes:header(platform,otherArch)},'BINARY_ARCH_MISMATCH',{...passed,binaryHeader:'FAIL'});
  assert.equal(r.observedBinary.arch,otherArch);
});
test('explicit binary selection must be declared and present; incomplete config fails',async t=>{
  const f=fixture(t);assert.throws(()=>createPackagePreflight({binaryArtifact:selected}),{message:'BUSINESS_PACKAGE_CONFIG_INVALID'});
  assert.throws(()=>createPackagePreflight({...f,binaryArtifact:42}),{message:'BUSINESS_PACKAGE_CONFIG_INVALID'});
  const r=await createPackagePreflight({...f,binaryArtifact:'not-declared.fixture'}).inspect();
  report(r,'BLOCKED','BINARY_ARTIFACT_UNDECLARED',{...initial,manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'FAIL'});
  const missing=await blocked(t,{omitSelected:true},'ARTIFACT_MISSING',{...initial,manifestHash:'PASS',manifestSchema:'PASS',target:'PASS',inventory:'FAIL'});
  assert.equal(missing.observedBinary,null);
});
test('independent manifest pin failure stops header inspection',async t=>{
  const r=await blocked(t,{manifestPin:'0'.repeat(64)},'MANIFEST_HASH_MISMATCH',{...initial,manifestHash:'FAIL'});
  assert.equal(r.observedBinary,null);
});
test('version mismatch stops header inspection',async t=>{
  const r=await blocked(t,{versionOverride:'1.1.1-fixture.1'},'VERSION_MISMATCH',{...initial,manifestHash:'PASS',manifestSchema:'PASS',target:'FAIL'});
  assert.equal(r.observedBinary,null);
});
test('a later plain artifact hash mismatch stops header inspection despite a correct selected hash',async t=>{
  const r=await blocked(t,{otherBytes:Buffer.from('note A'),writtenOther:Buffer.from('note B')},
    'ARTIFACT_HASH_MISMATCH',{...passed,files:'FAIL',binaryHeader:'NOT_CHECKED'});
  assert.equal(r.observedBinary,null);
});
