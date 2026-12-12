import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chmodSync,mkdtempSync,mkdirSync,readFileSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createEssentialsLocalRuntime} from './local-runtime.mjs';
import {LocalWorkspaceRegistry} from '../runtime/local-workspace-registry.mjs';
import {BusinessLocalEffectAudit} from '../runtime/business-local-effect-audit.mjs';
import {BusinessIsolatedProcessRegistry} from '../runtime/business-isolated-process-registry.mjs';

const nodeId='10000000-0000-4000-8000-000000000001';
const otherNodeId='10000000-0000-4000-8000-000000000002';
const memberA='https://issuer.example|member-a',memberB='https://issuer.example|member-b';
const posixFixtures={skip:typeof process.getuid!=='function'?'POSIX permission fixtures unavailable; Windows adapter remains unavailable':false};
const digest=value=>createHash('sha256').update(value).digest('hex');
function platform(t,value){
  const original=Object.getOwnPropertyDescriptor(process,'platform');
  Object.defineProperty(process,'platform',{value});
  t.after(()=>Object.defineProperty(process,'platform',original));
}
function fixture(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'chatagent-local-runtime-')));chmodSync(root,0o700);
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const dirs=Object.fromEntries(['workspace','mapping','audit','bindings','bin'].map(name=>[name,join(root,name)]));
  for(const path of Object.values(dirs))mkdirSync(path,{mode:0o700});
  for(const name of ['alpha','beta']){mkdirSync(join(dirs.workspace,name));writeFileSync(join(dirs.workspace,name,'existing.txt'),'UNCHANGED\n');}
  const workspaceRegistry=new LocalWorkspaceRegistry({stateDir:dirs.mapping,nodeId,initialize:true,
    workspaceRoots:[{workspaceRootId:'approved-root',path:dirs.workspace,label:'Approved workspace'}]});
  for(const projectId of ['alpha','beta'])workspaceRegistry.mapProject({projectId,runtimeNodeId:nodeId,
    workspaceRootId:'approved-root',workspaceRelativePath:projectId,operationId:randomUUID()});
  const nativeConfig={};
  for(const kind of ['Create','Replace','Mkdir']){
    const path=join(dirs.bin,kind),content=Buffer.from('PRECHECK FIXTURE ONLY - NEVER EXECUTED '+kind);
    writeFileSync(path,content,{mode:0o700});nativeConfig['native'+kind+'Binary']=path;nativeConfig['native'+kind+'Sha256']=digest(content);
  }
  return {root,dirs,nativeConfig,workspaceRegistry,
    nodeIdentity:{schemaVersion:1,nodeId,nodeName:'Local runtime fixture',platform:'macos',createdAt:Date.now()},
    audit:new BusinessLocalEffectAudit({stateDir:dirs.audit,initialize:true}),
    bindings:new BusinessIsolatedProcessRegistry({stateDir:dirs.bindings,initialize:true})};
}
function control({member=memberA,label='a',profile='STANDARD',node={},trace=[],authorizeHook,statusHook}={}){
  return Object.freeze({authenticatedMemberKey:member,
    authorizeProject:async args=>{
      assert.equal(args.authenticatedMemberKey,member);trace.push({label,stage:'authorize',projectId:args.projectId});
      await authorizeHook?.(args);
      return {projectId:args.projectId,authorized:true,projectProfile:profile,organizationId:'fixture-org'};
    },
    runtimeRegistry:{status:async requested=>{
      assert.equal(requested,nodeId);trace.push({label,stage:'status'});await statusHook?.();
      return {nodeId,nodeName:'Local fixture',nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',ownedByCaller:true,sharedHostPowerEnabled:false,...node};
    }}
  });
}
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function execFixture({initializeHook}={}){
  const calls={factory:0,initialize:0,close:0,starts:[]},sessions=new Map();let healthy=true,next=0;
  const factory=registry=>{
    calls.factory++;
    return {
      initialize:async()=>{calls.initialize++;await initializeHook?.();return {ready:true};},
      healthy:()=>healthy,
      start:async args=>{
        const route=registry.resolve(args.projectId);calls.starts.push({projectId:args.projectId,hostRoot:route.hostRoot});
        const value={sessionId:'xexec_'+(++next).toString(16).padStart(32,'0'),state:'running',startedAt:1,
          outputBase64:Buffer.from('MOCK OUTPUT').toString('base64'),nextSeq:1};
        sessions.set(value.sessionId,{...value,projectId:args.projectId});return value;
      },
      status:({projectId,sessionId})=>{const value=sessions.get(sessionId);assert.equal(value?.projectId,projectId);return value;},
      read:async({projectId,sessionId})=>{const value=sessions.get(sessionId);assert.equal(value?.projectId,projectId);return value;},
      terminate:async({projectId,sessionId})=>{const value=sessions.get(sessionId);assert.equal(value?.projectId,projectId);value.state='terminated';return value;},
      close:async()=>{calls.close++;healthy=false;}
    };
  };
  return {calls,factory};
}
const session=(runtime,options)=>{
  const c=control(options);return runtime.forSession(c,{authenticatedMemberKey:c.authenticatedMemberKey});
};

await test('local runtime composition (platform/exec mocks; no native end-to-end)',async t=>{
  await t.test('unsupported hosts cannot invoke local capabilities or initialize an exec manager',async t=>{
    platform(t,'linux');const exec=execFixture(),runtime=createEssentialsLocalRuntime({
      nodeIdentity:{schemaVersion:1,nodeId,nodeName:'Off-platform fixture',platform:'macos',createdAt:Date.now()},
      workspaceRegistry:{nodeId,read(){},mapProject(){},unmapProject(){},resolveProject(){},listMappings(){return [];},listWorkspaceRoots(){return [];}},
      audit:{append(){},verify(){}},bindings:{bind(){},lookupForActor(){},snapshot(){return [];}},execManagerFactory:exec.factory});
    assert.equal(runtime.getReadiness().ready,false);
    const result=await runtime.initialize();assert.equal(result.ready,false);assert.equal(result.state,'UNAVAILABLE');
    assert.equal(result.platform,'linux');assert.equal(exec.calls.factory,0);
    await assert.rejects(session(runtime).files.readFile({projectId:'alpha',relativePath:'existing.txt'}),{message:'BUSINESS_ESSENTIALS_PLATFORM_UNAVAILABLE'});
    await Promise.all([runtime.close(),runtime.close()]);assert.equal(exec.calls.close,0);
  });

  await t.test('missing exec preserves real mapped reads and profile enforcement without claiming product readiness',posixFixtures,async t=>{
    platform(t,'darwin');const f=fixture(t),runtime=createEssentialsLocalRuntime(f);
    const view=session(runtime,{profile:'READ_ONLY'});
    await assert.rejects(view.files.readFile({projectId:'alpha',relativePath:'existing.txt'}),{message:'BUSINESS_LOCAL_RUNTIME_NOT_INITIALIZED'});
    const result=await runtime.initialize();assert.equal(result.ready,false);assert.equal(result.capabilities.mapping.ready,true);
    assert.equal(result.capabilities.files.read,true);assert.equal(result.capabilities.files.write,true);
    assert.equal(result.capabilities.isolatedProcesses.status,'NOT_CONFIGURED');
    const args={projectId:'alpha',relativePath:'existing.txt'};
    assert.equal((await view.files.readFile(args)).content,'UNCHANGED\n');
    assert.equal((await view.files.getFileHash(args)).sha256,digest('UNCHANGED\n'));
    await assert.rejects(view.files.createFile({...args,relativePath:'denied.txt',content:'DENIED'}),{message:'BUSINESS_PROFILE_DENIED'});
    assert.equal(readFileSync(join(f.dirs.workspace,'alpha','existing.txt'),'utf8'),'UNCHANGED\n');
    assert.equal(f.audit.readRecent(1)[0].effectOutcome,'NONE');
    await assert.rejects(view.processes.startIsolated({projectId:'alpha',command:'never-run'}),{message:'BUSINESS_ISOLATED_PROCESS_UNAVAILABLE'});
    await runtime.close();
  });

  await t.test('native preflight rejects non-executable, mismatched and symlinked helpers without running them',posixFixtures,async t=>{
    platform(t,'darwin');
    for(const kind of ['mode','hash','symlink']){
      const f=fixture(t);
      if(kind==='mode')chmodSync(f.nativeConfig.nativeCreateBinary,0o600);
      if(kind==='hash')f.nativeConfig.nativeCreateSha256='0'.repeat(64);
      if(kind==='symlink'){
        const target=f.nativeConfig.nativeCreateBinary;f.nativeConfig.nativeCreateBinary=join(f.dirs.bin,'linked-create');
        symlinkSync(target,f.nativeConfig.nativeCreateBinary);
      }
      const runtime=createEssentialsLocalRuntime(f),result=await runtime.initialize();
      assert.equal(result.ready,false);assert.equal(result.capabilities.files.read,true);assert.equal(result.capabilities.files.write,false);
      assert.match(result.capabilities.files.status,/BUSINESS_NATIVE_FILE_HELPER_(?:UNSAFE|HASH_MISMATCH)/);
      const view=session(runtime);await assert.rejects(view.files.createFile({projectId:'alpha',relativePath:'denied.txt',content:'DENIED'}),{message:'BUSINESS_FILE_WRITE_UNAVAILABLE'});
      assert.equal(f.audit.readRecent().length,0);await runtime.close();
    }
  });

  await t.test('shared process lifecycle retains bindings across requests and isolates concurrent session callbacks',posixFixtures,async t=>{
    platform(t,'darwin');const f=fixture(t),gate=deferred(),exec=execFixture({initializeHook:()=>gate.promise});
    const runtime=createEssentialsLocalRuntime({...f,execManagerFactory:exec.factory});
    const firstInit=runtime.initialize(),secondInit=runtime.initialize();assert.equal(runtime.getReadiness().ready,false);
    gate.resolve();await Promise.all([firstInit,secondInit]);assert.equal(runtime.getReadiness().ready,true);
    assert.equal(exec.calls.factory,1);assert.equal(exec.calls.initialize,1);
    assert.throws(()=>runtime.forSession(control(),{authenticatedMemberKey:memberB}),{message:'BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID'});
    const aEntered=deferred(),releaseA=deferred(),bEntered=deferred(),releaseB=deferred(),trace=[];
    const a=session(runtime,{label:'token-a',trace,authorizeHook:async()=>{aEntered.resolve();await releaseA.promise;}});
    const b=session(runtime,{member:memberB,label:'token-b',trace,node:{ownedByCaller:false},authorizeHook:async()=>{bEntered.resolve();await releaseB.promise;}});
    const startA=a.processes.startIsolated({projectId:'alpha',command:'mock-a'});
    const startB=b.processes.startIsolated({projectId:'beta',command:'mock-b'});
    const outcomes=Promise.allSettled([startA,startB]);
    await Promise.all([aEntered.promise,bEntered.promise]);releaseB.resolve();releaseA.resolve();
    const [resultA,resultB]=await outcomes;
    assert.equal(resultA.status,'fulfilled');assert.equal(resultB.status,'rejected');
    assert.equal(resultB.reason.message,'BUSINESS_PERSONAL_NODE_OWNER_MISMATCH');
    assert.deepEqual(trace.filter(x=>x.stage==='status').map(x=>x.label).sort(),['token-a','token-b']);
    assert.deepEqual(exec.calls.starts,[{projectId:'alpha',hostRoot:join(f.dirs.workspace,'alpha')}]);
    const processId=resultA.value.processId,newRequest=session(runtime,{label:'refreshed-token-a',trace});
    assert.equal((await newRequest.processes.getStatus({processId})).state,'RUNNING');
    assert.equal((await newRequest.processes.readOutput({processId})).content,'MOCK OUTPUT');
    await assert.rejects(session(runtime,{member:memberB}).processes.getStatus({processId}),{message:'BUSINESS_PROCESS_NOT_OWNED'});
    await assert.rejects(newRequest.processes.getStatus({processId,authenticatedMemberKey:memberB}),{message:'BUSINESS_AUTHENTICATED_MEMBER_INVALID'});
    await assert.rejects(session(runtime,{statusHook:()=>{throw Error('BUSINESS_BACKEND_UNAVAILABLE');}}).processes.getStatus({processId}),{message:'BUSINESS_BACKEND_UNAVAILABLE'});
    assert.equal((await newRequest.processes.terminateJob({processId})).state,'TERMINATED');
    assert.equal(exec.calls.factory,1);assert.equal(exec.calls.initialize,1);
    await Promise.all([runtime.close(),runtime.close()]);assert.equal(exec.calls.close,1);assert.equal(runtime.getReadiness().ready,false);
    await assert.rejects(newRequest.processes.getStatus({processId}),{message:'BUSINESS_LOCAL_RUNTIME_CLOSED'});
  });

  await t.test('local routing rejects other nodes, shared nodes and Git options and returns only public mappings',posixFixtures,async t=>{
    platform(t,'darwin');const f=fixture(t),runtime=createEssentialsLocalRuntime(f);await runtime.initialize();
    const trace=[],view=session(runtime,{trace});
    await assert.rejects(view.files.readFile({projectId:'alpha',runtimeNodeId:otherNodeId,relativePath:'existing.txt'}),{message:'BUSINESS_RUNTIME_NODE_MISMATCH'});
    const mapArgs={projectId:'gamma',runtimeNodeId:nodeId,workspaceRootId:'approved-root',workspaceRelativePath:'beta',operationId:randomUUID()};
    await assert.rejects(view.mapping.mapProject({...mapArgs,expectedGitRemoteUrl:undefined}),{message:'BUSINESS_ESSENTIALS_GIT_UNAVAILABLE'});
    assert.equal(trace.length,0);
    await assert.rejects(session(runtime,{node:{nodeType:'SHARED_NODE'}}).files.readFile({projectId:'alpha',relativePath:'existing.txt'}),{message:'BUSINESS_ESSENTIALS_PERSONAL_NODE_REQUIRED'});
    await assert.rejects(session(runtime,{node:{lifecycle:'REVOKED'}}).files.readFile({projectId:'alpha',relativePath:'existing.txt'}),{message:'BUSINESS_RUNTIME_NODE_REVOKED'});
    const mapped=await view.mapping.mapProject(mapArgs);assert.equal(mapped.mapped,true);assert.equal(Object.hasOwn(mapped,'canonicalPath'),false);
    const node={nodeId,nodeName:'Local fixture',nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',ownedByCaller:true,sharedHostPowerEnabled:false,canonicalPath:f.root};
    const publicNodes=view.augmentNodes({count:2,nodes:[node,{...node,nodeId:otherNodeId,mappedProjects:[{canonicalPath:f.root}]}]});
    assert.equal(publicNodes.nodes[0].mappedProjects.length,3);assert.equal(publicNodes.nodes[1].mappedProjects,undefined);
    assert.equal(JSON.stringify(publicNodes).includes(f.root),false);assert.equal(JSON.stringify(runtime.getReadiness()).includes(f.root),false);
    const receipt=await view.mapping.unmapProject({projectId:'gamma',runtimeNodeId:nodeId,expectedMappingRevision:mapped.mappingRevision,operationId:randomUUID()});
    assert.deepEqual(receipt,{projectId:'gamma',runtimeNodeId:nodeId,mappingRevision:mapped.mappingRevision,unmapped:true});
    await runtime.close();
  });

  await t.test('failed initialize is never retried or followed by owner-wide cleanup',posixFixtures,async t=>{
    platform(t,'darwin');const f=fixture(t),exec=execFixture({initializeHook:()=>{throw Error('EXEC_DOCKER_FAILED');}});
    const runtime=createEssentialsLocalRuntime({...f,execManagerFactory:exec.factory});
    await Promise.all([runtime.initialize(),runtime.initialize()]);assert.equal(runtime.getReadiness().ready,false);
    assert.equal(runtime.getReadiness().capabilities.files.read,true);assert.equal(exec.calls.initialize,1);
    await assert.rejects(session(runtime).processes.startIsolated({projectId:'alpha',command:'never-run'}),{message:'BUSINESS_ISOLATED_PROCESS_UNAVAILABLE'});
    await runtime.close();assert.equal(exec.calls.close,0);
  });

  await t.test('close during initialize blocks work immediately and closes a successful manager once',posixFixtures,async t=>{
    platform(t,'darwin');const f=fixture(t),gate=deferred(),entered=deferred(),exec=execFixture({initializeHook:()=>{entered.resolve();return gate.promise;}});
    const runtime=createEssentialsLocalRuntime({...f,execManagerFactory:exec.factory}),view=session(runtime);
    const init=runtime.initialize();await entered.promise;const closing=runtime.close();
    await assert.rejects(view.files.readFile({projectId:'alpha',relativePath:'existing.txt'}),{message:'BUSINESS_LOCAL_RUNTIME_CLOSED'});
    gate.resolve();await Promise.all([init,closing]);assert.equal(exec.calls.initialize,1);assert.equal(exec.calls.close,1);
    assert.equal(runtime.getReadiness().state,'CLOSED');assert.equal(runtime.getReadiness().ready,false);
    await assert.rejects(runtime.initialize(),{message:'BUSINESS_LOCAL_RUNTIME_CLOSED'});
  });
});
