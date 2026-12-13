// Evidence-only runner for the recovered f0a7659 native read chain.
// Run from the persistent DEV at the pinned baseline, with this runner as
// the sole untracked file. No product bootstrap, dispatcher or old suites.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,
  realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createReadOnlyRuntimeLifecycle} from '../../../scripts/business/v1.1/platform/file-read/runtime-read-lifecycle.mjs';
import {createReadOnlyRuntimeBridge} from '../../../scripts/business/v1.1/platform/file-read/runtime-read-bridge.mjs';
import {FILE_READ_METHODS} from '../../../scripts/business/v1.1/platform/file-read/read-contract.mjs';

const commit='f0a76598c67127fabdb17591550265334f061dd3';
const tree='73fff62d91cd101852d06b6ae07691802b475092';
const branch='work/business-essentials-recovery-20261213';
const runner='docs/verification/v1.1/E3_NATIVE_READ_CHAIN_RECOVERY_20261213.mjs';
const root=realpathSync.native(fileURLToPath(new URL('../../../',import.meta.url)));
const source='scripts/business/v1.1/platform/file-read/native/user-file-read-posix.c';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const env={PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C',GIT_OPTIONAL_LOCKS:'0'};
const git=(...argv)=>{
  const result=spawnSync('/usr/bin/git',['--no-optional-locks',...argv],
    {cwd:root,env,shell:false,encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024});
  if(result.error||result.status!==0)throw Error('NATIVE_CHAIN_GIT_READ_FAILED');
  return result.stdout;
};
function fileEvidence(path){
  const st=lstatSync(path);
  assert.ok(st.isFile()&&!st.isSymbolicLink(),'Expected existing regular file');
  const data=readFileSync(path);
  return {sha256:digest(data),bytes:data.length,mode:(st.mode&0o7777).toString(8),
    uid:st.uid,gid:st.gid,ino:st.ino,dev:st.dev,mtimeMs:st.mtimeMs,ctimeMs:st.ctimeMs};
}
function sourceSnapshot(){
  assert.equal(git('rev-parse','HEAD','HEAD^{tree}','@{upstream}').trim(),
    [commit,tree,commit].join('\n'),'Pinned source/upstream required');
  assert.equal(git('branch','--show-current').trim(),branch);
  assert.equal(git('status','--porcelain=v1','--untracked-files=all').trimEnd(),
    '?? '+runner,'Only the new evidence runner may be untracked');
  const rows=git('ls-tree','-rz','--full-tree','HEAD').split('\0').filter(Boolean);
  assert.ok(rows.length>0);
  const records=[];
  for(const row of rows){
    const match=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/s.exec(row);
    assert.ok(match,'Expected only tracked regular files');
    const [,mode,blob,path]=match;
    assert.ok(!path.startsWith('/')&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'&&p!=='.git'));
    const full=join(root,path);
    const evidence=fileEvidence(full);
    const raw=readFileSync(full);
    assert.equal(createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex'),blob,
      'Tracked bytes must equal the pinned tree');
    assert.equal(digest(raw),evidence.sha256);
    assert.equal((parseInt(evidence.mode,8)&0o100)!==0,mode==='100755');
    records.push({path,mode,blob,...evidence});
  }
  return {commit,tree,branch,trackedFiles:records.length,
    trackedBytes:records.reduce((n,r)=>n+r.bytes,0),
    trackedContentModeIdentitySha256:digest(JSON.stringify(records)),
    indexSha256:digest(readFileSync(join(root,'.git','index'))),
    runnerSha256:digest(readFileSync(join(root,runner))),
    nativeSourceSha256:digest(readFileSync(join(root,source)))};
}
const report={schemaVersion:1,scope:'ONE_SYNTHETIC_NATIVE_READ_CHAIN',
  baselineCommit:commit,baselineTree:tree,platform:process.platform,arch:process.arch,node:process.version,
  status:'NOT_EXECUTED',phase:'PREFLIGHT',counts:{compileAttempts:0,initialize:0,sessions:0,
    readAttempts:0,successfulReads:0,close:0,postCloseReadAttempts:0,postCloseNewSessionAttempts:0,
    authorize:0,nodeStatus:0,mapping:0},authority:'SYNTHETIC_READ_ONLY_ONLY',
  readiness:[],actualDispatcherExecuted:false,productBootstrapExecuted:false,
  productSourceChanged:false,productRuntimeReady:false,physicalDeviceAcceptance:false,
  actualAccountsUsed:false,dependenciesInstalled:false,dependencySubstitution:false,
  historicalSuitesExecuted:0,modeChangesAfterCreation:0,osOrServiceSettingsChanged:false,
  verificationMethod:'Pinned source and static call-path inspection, actual returned read, callback counts and before/after file evidence; no syscall tracing'};
let temp=null,before=null;
const safeError=error=>{
  const value=String(error?.message??error);
  return value.replaceAll(root,'[DEV]').replaceAll(temp??'[NO_TEMP]','[TEMP]').slice(0,2000);
};
function readiness(value,lifecycle){
  assert.deepEqual(value,{state:'CONFIGURED',lifecycle,ready:false,productRuntimeReady:false,
    files:{read:lifecycle==='INITIALIZED',write:false},mutations:false,credentials:false,remoteDevices:false});
  report.readiness.push(value);
}
try{
  assert.equal(process.argv.length,2);
  assert.equal(realpathSync.native(process.cwd()),root);
  assert.equal(process.platform,'darwin');
  assert.equal(process.arch,'arm64');
  assert.ok(process.getuid()>0);
  before=sourceSnapshot();report.sourceBefore=before;

  report.phase='COMPILE';
  temp=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-native-chain-')));
  assert.equal(lstatSync(temp).mode&0o777,0o700);
  const build=join(temp,'build'),projectRoot=join(temp,'project');
  mkdirSync(build,{mode:0o700});mkdirSync(projectRoot,{mode:0o700});
  const binary=join(build,'user-file-read');
  report.counts.compileAttempts++;
  const compiled=spawnSync('/usr/bin/clang',[
    '-std=c11','-O2','-Wall','-Wextra','-Werror',join(root,source),'-o',binary],
    {cwd:build,env:{...env,TMPDIR:temp},shell:false,encoding:'utf8',
      timeout:60000,maxBuffer:1024*1024});
  report.compile={compiler:'/usr/bin/clang',exitCode:compiled.status,signal:compiled.signal,
    stdoutBytes:Buffer.byteLength(compiled.stdout??''),stderrBytes:Buffer.byteLength(compiled.stderr??''),
    errorCode:compiled.error?.code??null};
  if(compiled.error||compiled.status!==0){
    report.compile.diagnostic=safeError(compiled.stderr||compiled.error||'Compiler failed');
    throw Error('NATIVE_CHAIN_COMPILE_FAILED');
  }
  assert.equal(realpathSync.native(binary),binary);
  const binaryBefore=fileEvidence(binary);
  assert.equal(binaryBefore.uid,process.getuid());
  assert.equal(parseInt(binaryBefore.mode,8)&0o022,0);
  assert.notEqual(parseInt(binaryBefore.mode,8)&0o100,0);
  assert.equal(lstatSync(build).mode&0o777,0o700);
  report.helperBefore=binaryBefore;

  report.phase='FIXTURE';
  const projectId='native-chain-fixture';
  const nodeId='10000000-0000-4000-8000-000000000001';
  const actor='synthetic-native-chain-member';
  const filename='approved.txt';
  const approved=join(projectRoot,filename);
  const payload=Buffer.from('Synthetic approved native read.\n','utf8');
  writeFileSync(approved,payload,{flag:'wx',mode:0o600});
  report.fixture={projectId,relativePath:filename,before:fileEvidence(approved),after:null};
  assert.equal(report.fixture.before.mode,'600');
  assert.equal(report.fixture.before.sha256,digest(payload));
  assert.equal(report.fixture.before.bytes,payload.length);
  const control=Object.freeze({
    authenticatedMemberKey:actor,
    async authorizeProject(args){
      report.counts.authorize++;
      assert.deepEqual(args,{authenticatedMemberKey:actor,projectId});
      return {projectId,authorized:true,projectProfile:'READ_ONLY',organizationId:'synthetic-org',
        authorizationSource:'CONTROL_PLANE'};
    },
    runtimeRegistry:Object.freeze({async status(requested){
      report.counts.nodeStatus++;
      assert.equal(requested,nodeId);
      return {nodeId,nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',
        ownedByCaller:true,sharedHostPowerEnabled:false};
    }})
  });
  const bridge=createReadOnlyRuntimeBridge({
    nodeIdentity:{nodeId,platform:'macos'},
    workspaceRegistry:{nodeId,resolveProject(requested){
      report.counts.mapping++;
      assert.equal(requested,projectId);
      return {projectId,runtimeNodeId:nodeId,platform:'macos',
        mappingRevision:1,canonicalPath:projectRoot};
    }},
    helperConfig:{binary,expectedBinarySha256:binaryBefore.sha256}
  });
  assert.deepEqual(bridge.getReadiness(),{state:'CONFIGURED',ready:false,productRuntimeReady:false,
    files:{read:true,write:false},mutations:false,credentials:false,remoteDevices:false});
  report.bridgeReadiness=bridge.getReadiness();
  const runtime=createReadOnlyRuntimeLifecycle({bridge});
  const options=Object.freeze({authenticatedMemberKey:actor});
  readiness(runtime.getReadiness(),'NEW');

  report.phase='INITIALIZE';
  report.counts.initialize++;
  readiness(await runtime.initialize(),'INITIALIZED');
  report.counts.sessions++;
  const session=runtime.forSession(control,options);
  assert.deepEqual(Object.keys(session),['files']);
  assert.deepEqual(Object.keys(session.files),FILE_READ_METHODS);
  const args=Object.freeze({projectId,relativePath:filename,runtimeNodeId:nodeId,
    authenticatedMemberKey:actor,offset:0,maxBytes:payload.length});
  const read=session.files.readFile;

  report.phase='READ';
  report.counts.readAttempts++;
  const value=await read(args);
  assert.deepEqual(value,{projectId,relativePath:filename,offset:0,
    bytes:payload.length,size:payload.length,content:payload.toString('utf8'),hasMore:false});
  report.counts.successfulReads++;
  report.readResult={...value,contentSha256:digest(Buffer.from(value.content,'utf8'))};
  assert.deepEqual([report.counts.authorize,report.counts.nodeStatus,report.counts.mapping],[1,1,1]);

  report.phase='CLOSE';
  report.counts.close++;
  readiness(await runtime.close(),'CLOSED');
  report.phase='POST_CLOSE';
  report.counts.postCloseReadAttempts++;
  await assert.rejects(()=>read(args),{message:'BUSINESS_FILE_READ_LIFECYCLE_CLOSED'});
  report.postCloseReadCode='BUSINESS_FILE_READ_LIFECYCLE_CLOSED';
  report.counts.postCloseNewSessionAttempts++;
  assert.throws(()=>runtime.forSession(control,options),{message:'BUSINESS_FILE_READ_LIFECYCLE_CLOSED'});
  report.postCloseNewSessionCode='BUSINESS_FILE_READ_LIFECYCLE_CLOSED';
  assert.deepEqual([report.counts.authorize,report.counts.nodeStatus,report.counts.mapping],[1,1,1]);

  report.phase='PRESERVATION';
  report.fixture.after=fileEvidence(approved);
  assert.deepEqual(report.fixture.after,report.fixture.before);
  report.fixture.unchanged=true;
  report.helperAfter=fileEvidence(binary);
  assert.deepEqual(report.helperAfter,binaryBefore);
  report.helperUnchanged=true;
  report.status='PASS';
}catch(error){
  report.status='FAIL';report.error={phase:report.phase,name:error?.name??'Error',
    code:error?.code??null,message:safeError(error)};
}finally{
  if(temp!==null){
    try{rmSync(temp,{recursive:true,force:false});report.ownedTemporaryRemoved=!existsSync(temp);
      assert.equal(report.ownedTemporaryRemoved,true);}
    catch(error){report.status='FAIL';report.cleanupError=safeError(error);}
  }
  if(before!==null){
    try{report.sourceAfter=sourceSnapshot();assert.deepEqual(report.sourceAfter,before);
      report.trackedSourceUnchanged=true;}
    catch(error){report.status='FAIL';report.preservationError=safeError(error);}
  }
  if(report.status==='PASS')report.phase='COMPLETE';
  console.log(JSON.stringify(report));
  if(report.status!=='PASS')process.exitCode=1;
}
