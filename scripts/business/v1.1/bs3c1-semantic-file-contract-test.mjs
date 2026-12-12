import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {candidateTools} from './bs0-tool-catalog.mjs';
import {BusinessSafeFileService} from './runtime/business-safe-file-service.mjs';
import {BusinessSemanticFileService} from './runtime/business-semantic-file-service.mjs';

const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const safeService=read('./runtime/business-safe-file-service.mjs');
const broadService=read('./runtime/business-semantic-file-service.mjs');
const service=safeService+'\n'+broadService;
const audit=read('./runtime/business-local-effect-audit.mjs');
const wrappers=read('./runtime/business-native-path-effects.mjs');
const move=read('./native/native-move-excl.c');
const del=read('./native/native-delete-bounded.c');
const names=['fs_list_directory','fs_get_path_info','fs_read_file','fs_get_file_hash','fs_create_directory','fs_create_file','fs_replace_file','fs_patch_file','fs_move_path','fs_delete_path'];
const tools=new Map(candidateTools.filter(x=>names.includes(x.name)).map(x=>[x.name,x]));
assert.equal(tools.size,names.length);
for(const name of names){
  const t=tools.get(name);assert.equal(t.localEffect,true,`${name} must remain a local semantic effect`);
  assert.equal(t.powerTool,false,`${name} must not become a power tool`);
  assert.equal(t.annotations.openWorldHint,false,`${name} must remain closed-world`);
}
for(const name of ['fs_list_directory','fs_get_path_info','fs_read_file','fs_get_file_hash'])
  assert.equal(tools.get(name).annotations.readOnlyHint,true);
for(const name of ['fs_create_directory','fs_create_file','fs_move_path'])
  assert.equal(tools.get(name).annotations.destructiveHint,false);
for(const name of ['fs_replace_file','fs_patch_file','fs_delete_path'])
  assert.equal(tools.get(name).annotations.destructiveHint,true);
assert.match(tools.get('fs_create_file').description,/never overwrites/i);
assert.match(tools.get('fs_replace_file').description,/expectedSha256/i);
assert.match(tools.get('fs_delete_path').description,/does not recursively delete/i);
assert.equal(tools.get('fs_delete_path').inputSchema.shape.expectedKind.options.includes('empty_directory'),true);
assert.match(candidateTools.find(x=>x.name==='process_start_host').description,/Prefer focused filesystem\/Git tools/i);

assert.match(service,/resolveBusinessRuntimeRoute/);
assert.match(service,/BusinessFileOps/);
assert.match(service,/projectProfile/);
assert.match(service,/BUSINESS_PROFILE_DENIED/);
assert.match(service,/BusinessLocalEffectAudit|audit\.append/);
assert.doesNotMatch(service,/spawn\(|exec\(|process_start_host/,'semantic file service must not tunnel file work through host exec');
assert.doesNotMatch(safeService,/business-native-path-effects|nativeMove|nativeDelete|fs_move_path|fs_delete_path/,
  'safe file service must not import or configure path removal helpers');
assert.match(broadService,/extends BusinessSafeFileService/);
assert.match(move,/RENAME_EXCL/);
assert.match(move,/RENAME_NOFOLLOW_ANY/);
assert.match(move,/MOVE_DESTINATION_EXISTS/);
assert.match(move,/MOVE_PRECONDITION_MISMATCH/);
assert.match(del,/AT_REMOVEDIR/);
assert.match(del,/DELETE_PRECONDITION_REQUIRED/);
assert.match(del,/DELETE_DIRECTORY_NOT_EMPTY/);
assert.doesNotMatch(del,/FTS_PHYSICAL|nftw\(|system\(.*rm|exec.*rm/i,'bounded delete must not gain recursive traversal or shell deletion');
assert.match(wrappers,/BUSINESS_MOVE_UNCERTAIN/);
assert.match(wrappers,/BUSINESS_DELETE_UNCERTAIN/);
assert.match(audit,/createHmac\('sha256'/);
assert.match(audit,/actorDigest/);
assert.match(audit,/prevMac/);
assert.doesNotMatch(audit,/content|oldText|newText|argv/i,'local audit schema must not persist content or command payloads');

// Native binaries deliberately do not exist: READ_ONLY must reject before invoking them.
const root=realpathSync(mkdtempSync(join(tmpdir(),'chatagent-safe-file-contract-')));
try{
  const nativeConfig=Object.fromEntries(['Create','Replace','Mkdir'].flatMap(kind=>[
    ['native'+kind+'Binary',join(root,'unavailable-'+kind)],['native'+kind+'Sha256','0'.repeat(64)]
  ]));
  const nodeId='10000000-0000-4000-8000-000000000001',records=[];
  const options={
    authorizeProject:async({projectId})=>({projectId,authorized:true,projectProfile:'READ_ONLY',organizationId:'contract'}),
    loadRoutes:async({projectId})=>[{node:{nodeId,nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',ownedByCaller:true,sharedHostPowerEnabled:false},
      mapping:{runtimeNodeId:nodeId,projectId,mappingRevision:1,canonicalPath:root,...(process.platform==='win32'?{platform:'windows'}:{})}}],
    audit:{append:record=>records.push(record)},nativeConfig
  };
  const safe=new BusinessSafeFileService(options);
  assert.equal(typeof safe.movePath,'undefined');assert.equal(typeof safe.deletePath,'undefined');
  assert.throws(()=>new BusinessSemanticFileService(options),/BUSINESS_SEMANTIC_FILE_SERVICE_CONFIG_INVALID/);
  const broad=new BusinessSemanticFileService({...options,nativeConfig:{...nativeConfig,
    nativeMoveBinary:join(root,'unavailable-Move'),nativeMoveSha256:'0'.repeat(64),
    nativeDeleteBinary:join(root,'unavailable-Delete'),nativeDeleteSha256:'0'.repeat(64)}});
  for(const name of ['listDirectory','getPathInfo','readFile','getFileHash','createDirectory','createFile','replaceFile','patchFile'])
    assert.equal(broad[name],safe[name],`${name} must use the same shared implementation`);
  const content='READ ONLY\n',expectedSha256=createHash('sha256').update(content).digest('hex');
  writeFileSync(join(root,'existing.txt'),content);
  const args={authenticatedMemberKey:'contract-member',projectId:'fixture',runtimeNodeId:nodeId,relativePath:'existing.txt'};
  assert.deepEqual((await safe.listDirectory({...args,relativePath:''})).entries.map(x=>x.name),['existing.txt']);
  assert.equal((await safe.getPathInfo(args)).kind,'file');
  assert.equal((await safe.readFile(args)).content,content);
  assert.equal((await safe.getFileHash(args)).sha256,expectedSha256);
  for(const [method,mutationArgs] of [
    ['createDirectory',{relativePath:'new-directory'}],['createFile',{relativePath:'new.txt',content:'DENIED'}],
    ['replaceFile',{content:'DENIED',expectedSha256}],['patchFile',{oldText:'READ ONLY',newText:'DENIED',expectedSha256}]
  ])await assert.rejects(safe[method]({...args,...mutationArgs}),{message:'BUSINESS_PROFILE_DENIED'});
  assert.deepEqual(readdirSync(root),['existing.txt']);assert.equal(readFileSync(join(root,'existing.txt'),'utf8'),content);
  assert.deepEqual(records.map(x=>x.stage),['ISSUED','FAILED','ISSUED','FAILED','ISSUED','FAILED','ISSUED','FAILED']);
  assert.equal(records.filter(x=>x.stage==='FAILED').every(x=>x.resultCode==='BUSINESS_PROFILE_DENIED'&&x.effectOutcome==='NONE'),true);
}finally{rmSync(root,{recursive:true,force:true});}

console.log('PASS canonical 10-tool filesystem surface and risk annotations remain truthful');
console.log('PASS semantic file service reuses mapped routing + v1 safe file primitives rather than host exec');
console.log('PASS safe file service requires only create/replace/mkdir helpers and shares all 8 methods with the legacy service');
console.log('PASS safe file reads work and READ_ONLY mutations are audited and denied before unavailable native helpers');
console.log('PASS move is descriptor-bound destination-exclusive and delete is SHA/empty-dir bounded non-recursive');
console.log('PASS local effect audit is owner-private HMAC chained and content-free by contract');
console.log('BUSINESS_S3C1_SEMANTIC_FILE_CONTRACT=PASS');
