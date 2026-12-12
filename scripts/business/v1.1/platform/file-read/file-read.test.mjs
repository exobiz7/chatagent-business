import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {createHash} from 'node:crypto';
import {
  chmodSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,
  rmSync,statSync,writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {createReadOnlyFileAdapter} from './read-only-files.mjs';

// These are explicitly supplied, prebuilt test-helper artifacts. Missing native
// coverage is a failure in this suite, never a platform-dependent success/skip.
const binary=process.env.BUSINESS_FILE_READ_TEST_BINARY;
const expectedBinarySha256=process.env.BUSINESS_FILE_READ_TEST_SHA256;
assert.ok(typeof binary==='string'&&isAbsolute(binary),
  'BUSINESS_FILE_READ_TEST_BINARY must identify the prebuilt helper');
assert.match(expectedBinarySha256??'',/^[a-f0-9]{64}$/,
  'BUSINESS_FILE_READ_TEST_SHA256 must pin the prebuilt helper');
const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
assert.ok(platform,'This native contract suite requires macOS, Windows or Linux');

const projectId='synthetic-project';
const root=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-file-read-contract-')));
after(()=>rmSync(root,{recursive:true,force:true}));
if(process.platform!=='win32')chmodSync(root,0o700);
mkdirSync(join(root,'nested'),{mode:0o700});
if(process.platform!=='win32')chmodSync(join(root,'nested'),0o700);
const fixture=new Map([
  ['alpha.txt',Buffer.from('abc')],
  ['big.txt',Buffer.alloc(65537,0x61)],
  ['bytes.bin',Buffer.from([0x00,0xff,0x80,0x0a])],
  ['chunk.txt',Buffer.from('0123456789')],
  ['crlf.txt',Buffer.from('first\r\nsecond\r\n')],
  ['empty.txt',Buffer.alloc(0)],
  ['nested/문서 파일.txt',Buffer.from('안녕\n')]
]);
for(const [relativePath,content] of fixture){
  const absolute=join(root,...relativePath.split('/'));
  writeFileSync(absolute,content,{mode:0o600});
  if(process.platform!=='win32')chmodSync(absolute,0o600);
}
const rootNames=['alpha.txt','big.txt','bytes.bin','chunk.txt','crlf.txt','empty.txt','nested'];
const before=new Map([...fixture.keys()].map(relativePath=>{
  const value=statSync(join(root,...relativePath.split('/')));
  return [relativePath,{mtimeMs:value.mtimeMs,mode:value.mode}];
}));
const registry=(overrides={})=>({
  organization(){return {organizationId:'synthetic'};},
  resolve(requested){
    if(requested!==projectId)throw Error('BUSINESS_PROJECT_UNKNOWN');
    return {projectId,hostRoot:root,profile:'READ_ONLY',enabled:true,rootAvailable:true,...overrides};
  }
});
const adapter=(overrides={})=>createReadOnlyFileAdapter({
  registry:registry(),binary,expectedBinarySha256,...overrides
});
const files=adapter();
const input=(relativePath,extra={})=>({projectId,relativePath,...extra});
const safeResult=value=>{
  const pending=[value];
  while(pending.length){
    const item=pending.pop();
    if(typeof item==='string'){
      assert.equal(item.includes(root),false,'Results must not expose the absolute project root');
      assert.equal(item.includes(binary),false,'Results must not expose helper configuration');
    }else if(item&&typeof item==='object')pending.push(...Object.values(item));
  }
  return value;
};
const rejected=async(operation,{inputError=false,projectError=false,code}={})=>{
  await assert.rejects(operation,error=>{
    assert.ok(error instanceof Error);
    assert.match(error.message,/^BUSINESS_[A-Z0-9_]+$/,'Errors must have a stable sanitized code');
    if(inputError)assert.match(error.message,/INVALID|DENIED|UNSUPPORTED/);
    if(projectError)assert.match(error.message,/PROJECT|PROFILE/);
    if(code)assert.equal(error.message,code);
    assert.equal(String(error).includes(root),false);
    assert.equal(String(error).includes(binary),false);
    return true;
  });
};

test('standalone capabilities describe only local read operations',()=>{
  assert.deepEqual(files.getCapabilities(),{
    adapter:'USER_SCOPE_FILE_READ',platform,
    operations:['listDirectory','getPathInfo','readFile','getFileHash'],
    productRuntimeReady:false,mutations:false,credentials:false,remoteDevices:false
  });
});

test('list preserves the common result shape, ordering and pagination',async()=>{
  const all=safeResult(await files.listDirectory({projectId}));
  assert.deepEqual(all,{
    projectId,relativePath:'',total:rootNames.length,offset:0,
    entries:rootNames.map(name=>({name,type:name==='nested'?'directory':'file'}))
  });
  const page=safeResult(await files.listDirectory(input('',{offset:2,limit:2})));
  assert.deepEqual(page,{...all,offset:2,entries:all.entries.slice(2,4)});
  const end=await files.listDirectory(input('',{offset:100,limit:250}));
  assert.deepEqual(end,{...all,offset:100,entries:[]});
  assert.deepEqual(await files.listDirectory(input('nested')),
    {projectId,relativePath:'nested',total:1,offset:0,entries:[{name:'문서 파일.txt',type:'file'}]});
});

test('path info distinguishes a file and directory without inventing Windows permissions',async()=>{
  for(const [relativePath,kind] of [['alpha.txt','file'],['nested','directory']]){
    const info=safeResult(await files.getPathInfo(input(relativePath)));
    assert.deepEqual(Object.keys(info).sort(),
      ['projectId','relativePath','kind','bytes','modifiedAt','mode'].sort());
    assert.equal(info.projectId,projectId);
    assert.equal(info.relativePath,relativePath);
    assert.equal(info.kind,kind);
    assert.ok(Number.isSafeInteger(info.bytes)&&info.bytes>=0);
    if(kind==='file')assert.equal(info.bytes,3);
    assert.equal(typeof info.modifiedAt,'string');
    assert.ok(Number.isFinite(Date.parse(info.modifiedAt)));
    if(process.platform==='win32')assert.equal(info.mode,null);
    else{
      assert.match(info.mode,/^[0-7]{1,4}$/);
      assert.equal(parseInt(info.mode,8)&0o777,kind==='file'?0o600:0o700);
    }
  }
});

test('full reads preserve UTF-8 text and existing line endings',async()=>{
  for(const relativePath of ['alpha.txt','crlf.txt','nested/문서 파일.txt']){
    const content=fixture.get(relativePath);
    assert.deepEqual(safeResult(await files.readFile(input(relativePath))),{
      projectId,relativePath,offset:0,bytes:content.length,size:content.length,
      content:content.toString('utf8'),hasMore:false
    });
  }
});

test('read offsets and byte limits agree at partial reads and EOF',async()=>{
  const base={projectId,relativePath:'chunk.txt',size:10};
  assert.deepEqual(await files.readFile(input('chunk.txt',{offset:3,maxBytes:4})),
    {...base,offset:3,bytes:4,content:'3456',hasMore:true});
  assert.deepEqual(await files.readFile(input('chunk.txt',{offset:8,maxBytes:4})),
    {...base,offset:8,bytes:2,content:'89',hasMore:false});
  for(const offset of [10,20])
    assert.deepEqual(await files.readFile(input('chunk.txt',{offset,maxBytes:4})),
      {...base,offset,bytes:0,content:'',hasMore:false});
  assert.deepEqual(await files.readFile(input('empty.txt')),
    {projectId,relativePath:'empty.txt',offset:0,bytes:0,size:0,content:'',hasMore:false});
});

test('default reads stop at 65536 bytes and report remaining content',async()=>{
  const read=safeResult(await files.readFile(input('big.txt')));
  assert.deepEqual(read,{projectId,relativePath:'big.txt',offset:0,bytes:65536,size:65537,
    content:'a'.repeat(65536),hasMore:true});
});

test('SHA-256 reports exact bytes and known digests without returning content',async()=>{
  const hashes=new Map([
    ['alpha.txt','ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['empty.txt','e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['bytes.bin',createHash('sha256').update(fixture.get('bytes.bin')).digest('hex')],
    ['nested/문서 파일.txt',createHash('sha256').update(fixture.get('nested/문서 파일.txt')).digest('hex')]
  ]);
  for(const [relativePath,sha256] of hashes)
    assert.deepEqual(safeResult(await files.getFileHash(input(relativePath))),
      {projectId,relativePath,bytes:fixture.get(relativePath).length,sha256});
});

test('ordinary missing paths and wrong entry kinds return bounded errors',async()=>{
  for(const method of ['getPathInfo','readFile','getFileHash'])
    await rejected(()=>files[method](input('missing.txt')),{code:'BUSINESS_PATH_NOT_FOUND'});
  await rejected(()=>files.listDirectory(input('alpha.txt')),{code:'BUSINESS_NOT_DIRECTORY'});
  await rejected(()=>files.readFile(input('nested')),{code:'BUSINESS_NOT_REGULAR_FILE'});
  await rejected(()=>files.getFileHash(input('nested')),{code:'BUSINESS_NOT_REGULAR_FILE'});
});

test('invalid paging and read bounds are rejected as input errors',async()=>{
  for(const invalid of [
    {offset:-1},{offset:0.5},{offset:'0'},{offset:null},
    {limit:0},{limit:251},{limit:1.5},{limit:null}
  ])
    await rejected(()=>files.listDirectory(input('',invalid)),{inputError:true});
  for(const invalid of [
    {offset:-1},{offset:0.5},{offset:'0'},{offset:null},{offset:Number.MAX_SAFE_INTEGER+1},
    {maxBytes:0},{maxBytes:65537},{maxBytes:1.5},{maxBytes:'1'},{maxBytes:null}
  ])await rejected(()=>files.readFile(input('alpha.txt',invalid)),{inputError:true});
});

test('shared relative-path syntax rejects ordinary unsupported inputs',async()=>{
  for(const relativePath of [
    null,42,'.','..','nested/../alpha.txt','nested//file.txt','nested/./file.txt',
    '/alpha.txt','C:/alpha.txt','C:alpha.txt','nested\\file.txt',
    'notes:part.txt','CON','NUL.txt','CLOCK$','trailing.','trailing ','.git/config','.GIT/config',
    'line\nname.txt','nul\0name.txt'
  ])await rejected(()=>files.getPathInfo(input(relativePath)),{inputError:true});
  for(const method of ['getPathInfo','readFile','getFileHash'])
    await rejected(()=>files[method](input('')),{inputError:true});
});

test('unknown, disabled, unavailable and unsupported-profile projects are denied',async()=>{
  await rejected(()=>files.readFile({...input('alpha.txt'),projectId:'unknown-project'}),{projectError:true});
  for(const overrides of [
    {enabled:false},{rootAvailable:false},{profile:'UNSUPPORTED'},{profile:undefined},
    {projectId:'another-project'}
  ]){
    const denied=adapter({registry:registry(overrides)});
    await rejected(()=>denied.readFile(input('alpha.txt')),{projectError:true});
  }
});

test('all established project profiles can use the same read contract',async()=>{
  for(const profile of ['READ_ONLY','SAFE','STANDARD']){
    const scoped=adapter({registry:registry({profile})});
    assert.equal((await scoped.readFile(input('alpha.txt'))).content,'abc');
  }
});

test('operation inputs cannot replace trusted root, actor or helper configuration',async()=>{
  const overrides={
    root,hostRoot:root,actor:'synthetic-member',authenticatedMemberKey:'synthetic-member',
    binary,expectedBinarySha256,helper:binary,platform
  };
  for(const method of ['listDirectory','getPathInfo','readFile','getFileHash']){
    const relativePath=method==='listDirectory'?'':'alpha.txt';
    for(const [key,value] of Object.entries(overrides))
      await rejected(()=>files[method](input(relativePath,{[key]:value})),{inputError:true});
  }
});

test('reading leaves fixture contents and directory entries unchanged',()=>{
  assert.deepEqual(readdirSync(root).sort(),rootNames);
  assert.deepEqual(readdirSync(join(root,'nested')),['문서 파일.txt']);
  for(const [relativePath,content] of fixture){
    const absolute=join(root,...relativePath.split('/'));
    assert.deepEqual(readFileSync(absolute),content);
    const current=statSync(absolute),original=before.get(relativePath);
    assert.equal(current.mtimeMs,original.mtimeMs);
    if(process.platform!=='win32')assert.equal(current.mode,original.mode);
  }
  // Access-time changes caused by the OS are not a content or configuration write.
});
