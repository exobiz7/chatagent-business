import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join} from 'node:path';
import {createEssentialsDispatcher} from '../../essentials/dispatch.mjs';
import {createReadOnlyRuntimeBridge} from './runtime-read-bridge.mjs';

// Only these supplied native helper artifacts and owned synthetic projects are
// used. This suite does not initialize a product runtime, server or account.
const binary=process.env.BUSINESS_FILE_READ_TEST_BINARY;
const expectedBinarySha256=process.env.BUSINESS_FILE_READ_TEST_SHA256;
assert.ok(typeof binary==='string'&&isAbsolute(binary),
  'BUSINESS_FILE_READ_TEST_BINARY must identify the prebuilt helper');
assert.match(expectedBinarySha256??'',/^[a-f0-9]{64}$/,
  'BUSINESS_FILE_READ_TEST_SHA256 must pin the prebuilt helper');
const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
assert.ok(platform,'This native bridge suite requires macOS, Windows or Linux');
const helperConfig={binary,expectedBinarySha256};
const nodeId='10000000-0000-4000-8000-000000000001';
const otherNodeId='10000000-0000-4000-8000-000000000002';
const actor='synthetic-member-alpha';
const otherActor='synthetic-member-beta';
const nodeIdentity={nodeId,platform};
const methods=['listDirectory','getPathInfo','readFile','getFileHash'];
const toolNames={listDirectory:'fs_list_directory',getPathInfo:'fs_get_path_info',
  readFile:'fs_read_file',getFileHash:'fs_get_file_hash'};
const temporary=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-read-bridge-')));
after(()=>rmSync(temporary,{recursive:true,force:true}));
const roots={};
for(const [name,content] of [['alpha','abc'],['beta','xyz'],['alpha-next','next document\n']]){
  const root=join(temporary,name);
  mkdirSync(root,{mode:0o700});
  mkdirSync(join(root,'docs'),{mode:0o700});
  writeFileSync(join(root,'alpha.txt'),content,{mode:0o600});
  writeFileSync(join(root,'docs','document.txt'),'Synthetic '+name+' document.\n',{mode:0o600});
  roots[name]=root;
}

function control({authorization='allow',label='first',nodeState='APPROVED'}={}){
  const calls={authorize:[],status:[]};
  const session={
    authenticatedMemberKey:actor,
    async authorizeProject(args){
      assert.deepEqual(Object.keys(args).sort(),['authenticatedMemberKey','projectId']);
      assert.equal(args.authenticatedMemberKey,actor);
      calls.authorize.push({label,...args});
      if(authorization==='unavailable')throw Error('BUSINESS_BACKEND_UNAVAILABLE');
      return {projectId:args.projectId,authorized:authorization==='allow',
        projectProfile:'READ_ONLY',organizationId:'synthetic-org',authorizationSource:'CONTROL_PLANE'};
    },
    runtimeRegistry:{async status(requested){
      assert.equal(requested,nodeId);
      calls.status.push(requested);
      return {nodeId,nodeType:'PERSONAL_NODE',lifecycle:nodeState,
        ownedByCaller:true,sharedHostPowerEnabled:false};
    }}
  };
  return {session,calls};
}
function fixture(options={}){
  const mappings=new Map([
    ['alpha',{projectId:'alpha',runtimeNodeId:nodeId,platform,mappingRevision:1,canonicalPath:roots.alpha}],
    ['beta',{projectId:'beta',runtimeNodeId:nodeId,platform,mappingRevision:1,canonicalPath:roots.beta}]
  ]);
  const mappingCalls=[];
  const workspaceRegistry={nodeId,resolveProject(projectId){
    mappingCalls.push(projectId);
    if(!mappings.has(projectId))throw Error('BUSINESS_PROJECT_NOT_MAPPED');
    return {...mappings.get(projectId)};
  }};
  const config={nodeIdentity,workspaceRegistry,helperConfig};
  const bridge=createReadOnlyRuntimeBridge(config);
  const {session,calls}=control(options);
  const runtime=bridge.forSession(session,{authenticatedMemberKey:actor});
  const dispatch=createEssentialsDispatcher({control:session,runtime});
  return {config,bridge,session,calls,runtime,dispatch,mappings,mappingCalls};
}
function readiness(bridge,state){
  const value=bridge.getReadiness();
  assert.equal(value.state,state);
  assert.equal(value.ready,false);
  assert.equal(value.productRuntimeReady,false);
  assert.equal(value.files.read,state==='CONFIGURED');
  assert.equal(value.files.write,false);
  for(const key of ['mutations','credentials','remoteDevices'])assert.equal(value[key],false);
}
const rejects=(operation,code)=>assert.rejects(operation,{message:code});
const readArgs={projectId:'alpha',relativePath:'alpha.txt'};

test('UNCONFIGURED exposes unavailable reads without consulting authority',async()=>{
  const {session,calls}=control();
  const workspaceRegistry={nodeId,resolveProject(){assert.fail('An unconfigured bridge must not resolve mappings');}};
  for(const config of [{},{nodeIdentity,workspaceRegistry,helperConfig:null}]){
    const bridge=createReadOnlyRuntimeBridge(config);
    readiness(bridge,'UNCONFIGURED');
    const runtime=bridge.forSession(session,{authenticatedMemberKey:actor});
    const dispatch=createEssentialsDispatcher({control:session,runtime});
    assert.deepEqual(Object.keys(runtime.files),methods);
    for(const method of methods)
      await rejects(()=>dispatch(toolNames[method],method==='listDirectory'?{projectId:'alpha'}:readArgs),
        'BUSINESS_FILE_READ_UNCONFIGURED');
  }
  assert.deepEqual(calls,{authorize:[],status:[]});
});

test('UNSUPPORTED is distinct from missing configuration and never consults authority',async()=>{
  const bridge=createReadOnlyRuntimeBridge({support:'UNSUPPORTED'});
  const {session,calls}=control();
  readiness(bridge,'UNSUPPORTED');
  const runtime=bridge.forSession(session,{authenticatedMemberKey:actor});
  const dispatch=createEssentialsDispatcher({control:session,runtime});
  assert.deepEqual(Object.keys(runtime.files),methods);
  for(const method of methods)
    await rejects(()=>dispatch(toolNames[method],method==='listDirectory'?{projectId:'alpha'}:readArgs),
      'BUSINESS_FILE_READ_UNSUPPORTED');
  assert.deepEqual(calls,{authorize:[],status:[]});
});

test('partial helper settings and invalid trusted configuration are rejected',()=>{
  const {config}=fixture();
  for(const invalid of [
    {nodeIdentity},
    {workspaceRegistry:config.workspaceRegistry},
    {helperConfig:{binary}},
    {helperConfig:{expectedBinarySha256}},
    {helperConfig},
    {support:'UNSUPPORTED',helperConfig},
    {...config,helperConfig:{}},
    {...config,nodeIdentity:{nodeId:'invalid',platform}},
    {...config,workspaceRegistry:{...config.workspaceRegistry,nodeId:otherNodeId}},
    {...config,support:'UNKNOWN'}
  ])assert.throws(()=>createReadOnlyRuntimeBridge(invalid),{message:'BUSINESS_FILE_READ_BRIDGE_CONFIG_INVALID'});
});

test('CONFIGURED dispatcher list reaches the native reader with common defaults',async()=>{
  const f=fixture();
  readiness(f.bridge,'CONFIGURED');
  assert.deepEqual(Object.keys(f.runtime),['files']);
  assert.deepEqual(Object.keys(f.runtime.files),methods);
  assert.deepEqual(await f.dispatch('fs_list_directory',{projectId:'alpha',runtimeNodeId:nodeId}),{
    projectId:'alpha',relativePath:'',total:2,offset:0,
    entries:[{name:'alpha.txt',type:'file'},{name:'docs',type:'directory'}]
  });
  assert.equal(f.calls.authorize.length,1);
  assert.deepEqual(f.mappingCalls,['alpha']);
});

test('CONFIGURED dispatcher path info preserves native metadata semantics',async()=>{
  const f=fixture();
  const info=await f.dispatch('fs_get_path_info',readArgs);
  assert.deepEqual(Object.keys(info).sort(),['projectId','relativePath','kind','bytes','modifiedAt','mode'].sort());
  assert.equal(info.projectId,'alpha');
  assert.equal(info.relativePath,'alpha.txt');
  assert.equal(info.kind,'file');
  assert.equal(info.bytes,3);
  assert.ok(Number.isFinite(Date.parse(info.modifiedAt)));
  if(platform==='windows')assert.equal(info.mode,null);
  else assert.match(info.mode,/^[0-7]{1,3}$/);
  readiness(f.bridge,'CONFIGURED');
});

test('CONFIGURED dispatcher read preserves content and default byte fields',async()=>{
  const f=fixture();
  assert.deepEqual(await f.dispatch('fs_read_file',readArgs),{
    projectId:'alpha',relativePath:'alpha.txt',offset:0,bytes:3,size:3,content:'abc',hasMore:false
  });
  readiness(f.bridge,'CONFIGURED');
});

test('CONFIGURED dispatcher hash returns the known digest without content',async()=>{
  const f=fixture();
  assert.deepEqual(await f.dispatch('fs_get_file_hash',readArgs),{
    projectId:'alpha',relativePath:'alpha.txt',bytes:3,
    sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  });
  readiness(f.bridge,'CONFIGURED');
});

test('session, call actor and selected node must match the trusted binding',async()=>{
  const f=fixture();
  assert.throws(()=>f.bridge.forSession(f.session,{authenticatedMemberKey:'tiny'}),
    {message:'BUSINESS_AUTHENTICATED_MEMBER_INVALID'});
  assert.throws(()=>f.bridge.forSession(f.session,{authenticatedMemberKey:otherActor}),
    {message:'BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID'});
  assert.throws(()=>f.bridge.forSession({authenticatedMemberKey:actor},{authenticatedMemberKey:actor}),
    {message:'BUSINESS_ESSENTIALS_CONTROL_SESSION_INVALID'});
  await rejects(()=>f.runtime.files.readFile({...readArgs,authenticatedMemberKey:otherActor}),
    'BUSINESS_AUTHENTICATED_MEMBER_INVALID');
  await rejects(()=>f.dispatch('fs_read_file',{...readArgs,runtimeNodeId:otherNodeId}),
    'BUSINESS_RUNTIME_NODE_MISMATCH');
  await rejects(()=>f.dispatch('fs_read_file',{...readArgs,authenticatedMemberKey:actor}),
    'BUSINESS_TOOL_INPUT_INVALID');
  await rejects(()=>f.dispatch('fs_read_file',{...readArgs,actor}),
    'BUSINESS_TOOL_INPUT_INVALID');
  await rejects(()=>f.dispatch('fs_read_file',{...readArgs,root:roots.alpha}),
    'BUSINESS_TOOL_INPUT_INVALID');
  assert.deepEqual(f.calls,{authorize:[],status:[]});
  assert.deepEqual(f.mappingCalls,[]);
  const pending=fixture({nodeState:'PENDING'});
  await rejects(()=>pending.dispatch('fs_read_file',readArgs),'BUSINESS_RUNTIME_NODE_PENDING');
  assert.equal(pending.calls.authorize.length,1);
  assert.deepEqual(pending.calls.status,[nodeId]);
  assert.deepEqual(pending.mappingCalls,[]);
});

test('two normal reads each obtain fresh project, node and mapping context',async()=>{
  const f=fixture();
  for(let i=0;i<2;i++)assert.equal((await f.dispatch('fs_read_file',readArgs)).content,'abc');
  assert.equal(f.calls.authorize.length,2);
  assert.deepEqual(f.calls.status,[nodeId,nodeId]);
  assert.deepEqual(f.mappingCalls,['alpha','alpha']);
});

test('an independent denied project lookup stops before node or mapping reads',async()=>{
  const f=fixture({authorization:'deny'});
  await rejects(()=>f.dispatch('fs_read_file',readArgs),'BUSINESS_PROJECT_AUTHORIZATION_DENIED');
  assert.equal(f.calls.authorize.length,1);
  assert.deepEqual(f.calls.status,[]);
  assert.deepEqual(f.mappingCalls,[]);
});

test('an independent unavailable authority returns its bounded failure',async()=>{
  const f=fixture({authorization:'unavailable'});
  await rejects(()=>f.dispatch('fs_read_file',readArgs),'BUSINESS_BACKEND_UNAVAILABLE');
  assert.equal(f.calls.authorize.length,1);
  assert.deepEqual(f.calls.status,[]);
  assert.deepEqual(f.mappingCalls,[]);
});

test('a normal subsequent read uses the current approved mapping revision',async()=>{
  const f=fixture();
  if(platform!=='windows'){
    const {platform:unused,...legacy}=f.mappings.get('alpha');
    f.mappings.set('alpha',legacy);
  }
  assert.equal((await f.dispatch('fs_read_file',readArgs)).content,'abc');
  // Both roots were created above. Only this synthetic registry's normal current
  // mapping is updated; no filesystem replacement or concurrent action occurs.
  f.mappings.set('alpha',{...f.mappings.get('alpha'),mappingRevision:2,canonicalPath:roots['alpha-next']});
  assert.equal((await f.dispatch('fs_read_file',readArgs)).content,'next document\n');
  assert.deepEqual(f.mappingCalls,['alpha','alpha']);
  assert.equal(f.calls.authorize.length,2);
  const current=f.mappings.get('alpha');
  if(platform==='windows'){
    const {platform:unused,...missing}=current;
    f.mappings.set('alpha',missing);
    await rejects(()=>f.dispatch('fs_read_file',readArgs),'BUSINESS_RUNTIME_MAPPING_INVALID');
  }
  f.mappings.set('alpha',{...current,platform:platform==='windows'?'linux':'windows'});
  await rejects(()=>f.dispatch('fs_read_file',readArgs),'BUSINESS_RUNTIME_MAPPING_INVALID');
});

test('two normal synthetic sessions retain their own authority callbacks',async()=>{
  const f=fixture({label:'first'});
  const second=control({label:'second'});
  const secondRuntime=f.bridge.forSession(second.session,{authenticatedMemberKey:actor});
  const secondDispatch=createEssentialsDispatcher({control:second.session,runtime:secondRuntime});
  const document=projectId=>({projectId,relativePath:'docs/document.txt'});
  assert.equal((await f.dispatch('fs_read_file',document('alpha'))).content,'Synthetic alpha document.\n');
  assert.equal((await secondDispatch('fs_read_file',document('beta'))).content,'Synthetic beta document.\n');
  assert.equal((await f.dispatch('fs_read_file',document('alpha'))).content,'Synthetic alpha document.\n');
  assert.deepEqual(f.calls.authorize.map(value=>value.label),['first','first']);
  assert.deepEqual(second.calls.authorize.map(value=>value.label),['second']);
  assert.deepEqual(f.mappingCalls,['alpha','beta','alpha']);
  readiness(f.bridge,'CONFIGURED');
});
