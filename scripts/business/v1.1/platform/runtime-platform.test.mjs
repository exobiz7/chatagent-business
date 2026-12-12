import assert from 'node:assert/strict';
import {assertNodeLocalPathShape,getRuntimePlatform} from './runtime-platform.mjs';
import {publicRuntimeRoute,resolveBusinessRuntimeRoute} from '../runtime/business-runtime-router.mjs';

for(const [nodePlatform,platform] of [['darwin','macos'],['win32','windows'],['linux','linux']]){
  for(const arch of ['x64','arm64']){
    const value=getRuntimePlatform({nodePlatform,arch});
    assert.deepEqual(value,{platform,arch});
    assert.equal(Object.isFrozen(value),true);
    assert.equal('ready' in value,false);
  }
}
for(const nodePlatform of ['freebsd','macos','windows','toString','',null])
  assert.throws(()=>getRuntimePlatform({nodePlatform,arch:'x64'}),/BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED/);
for(const arch of ['ia32','arm','mips','',null])
  assert.throws(()=>getRuntimePlatform({nodePlatform:'linux',arch}),/BUSINESS_RUNTIME_ARCH_UNSUPPORTED/);

for(const value of ['/workspace/project','/Volumes/SSD 4T/project','/home/member/프로젝트']){
  for(const platform of [undefined,'macos','linux'])
    assert.equal(assertNodeLocalPathShape(value,{platform}),value);
}
for(const value of [String.raw`C:\Work\project`,String.raw`d:\Team Files\프로젝트`,'E:/workspace/project'])
  assert.equal(assertNodeLocalPathShape(value,{platform:'windows'}),value);

const invalidWindows=[
  'C:project','C:','C:\\','C:/','\\project','/project',
  String.raw`\\server\share\project`,'//server/share/project',
  String.raw`\\?\C:\work\project`,String.raw`\\.\C:\work\project`,
  String.raw`C:\work\..\project`,String.raw`C:\work\.\project`,'C:/work/../project',
  String.raw`C:\work\\project`,String.raw`C:\work\file:stream`,
  String.raw`C:\work\NUL`,String.raw`C:\work\con.txt`,String.raw`C:\COM1\project`,
  String.raw`C:\work\lpt9.log`,String.raw`C:\work\COM¹.log`,String.raw`C:\work\CONIN$`,
  String.raw`C:\work\trailing.`,String.raw`C:\work\trailing `,
  String.raw`C:\work\wild*card`,String.raw`C:\work\bad?name`,'C:\\work\\nul\0byte'
];
for(const value of invalidWindows)
  assert.throws(()=>assertNodeLocalPathShape(value,{platform:'windows'}),/BUSINESS_RUNTIME_PATH_INVALID/,value);
for(const value of ['',null,12,'/','//server/share','/work/../project','/work/./project','/work//project',
  '/work/nul\0byte',String.raw`C:\work\project`])
  assert.throws(()=>assertNodeLocalPathShape(value),/BUSINESS_RUNTIME_PATH_INVALID/);
for(const platform of [null,'','win32','darwin','freebsd',{},[]])
  assert.throws(()=>assertNodeLocalPathShape('/work/project',{platform}),/BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED/);

const nodeId='30000000-0000-4000-8000-000000000011';
const anotherNodeId='30000000-0000-4000-8000-000000000012';
const node={nodeId,nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',ownedByCaller:true,sharedHostPowerEnabled:false};
const windowsPath=String.raw`C:\Team Files\project`;
const mapping={runtimeNodeId:nodeId,projectId:'backend',mappingRevision:1,
  canonicalPath:windowsPath,platform:'windows',workspaceRootId:'main',workspaceRelativePath:'project'};
const entry={node,mapping};
const routed=overrides=>resolveBusinessRuntimeRoute({projectId:'backend',runtimeNodeId:nodeId,
  toolName:'process_start_isolated',routes:[entry],...overrides});

// This must preserve a Windows node's path on a POSIX gateway, and vice versa.
const route=routed({});
assert.equal(route.localProjectRoot,windowsPath);
assert.equal(route.platform,'windows');
assert.equal('localProjectRoot' in publicRuntimeRoute(route),false);
assert.equal('platform' in publicRuntimeRoute(route),false,'internal mapping metadata is not a new public authority field');
assert.equal(routed({routes:[{node,mapping:{...mapping,canonicalPath:'/work/project',platform:'linux'}}]}).localProjectRoot,'/work/project');
const {platform:ignored,...legacyMapping}=mapping;
const legacy=routed({routes:[{node,mapping:{...legacyMapping,canonicalPath:'/work/project'}}]});
assert.equal(legacy.localProjectRoot,'/work/project');
assert.equal('platform' in legacy,false);
assert.throws(()=>routed({routes:[{node,mapping:legacyMapping}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/,
  'Windows mapping must not infer platform from path or gateway');
for(const platform of [null,'','win32','unknown'])
  assert.throws(()=>routed({routes:[{node,mapping:{...mapping,platform}}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/);
for(const canonicalPath of invalidWindows)
  assert.throws(()=>routed({routes:[{node,mapping:{...mapping,canonicalPath}}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/);
assert.throws(()=>routed({routes:[{node:{...node,ownedByCaller:false},mapping}]}),/BUSINESS_PERSONAL_NODE_OWNER_MISMATCH/);
assert.throws(()=>routed({routes:[{node:{...node,lifecycle:'REVOKED'},mapping}]}),/BUSINESS_RUNTIME_NODE_REVOKED/);
assert.throws(()=>routed({routes:[{node:{...node,lifecycle:'PENDING'},mapping}]}),/BUSINESS_RUNTIME_NODE_PENDING/);
assert.throws(()=>routed({routes:[{node,mapping:{...mapping,mappingRevision:0}}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/);
assert.throws(()=>routed({routes:[{node,mapping:{...mapping,runtimeNodeId:anotherNodeId}}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/);
assert.throws(()=>routed({routes:[{node,mapping:{...mapping,projectId:'other'}}]}),/BUSINESS_RUNTIME_MAPPING_INVALID/);
assert.throws(()=>routed({runtimeNodeId:null,routes:[]}),/BUSINESS_RUNTIME_NODE_UNAVAILABLE/);
assert.throws(()=>routed({runtimeNodeId:null,routes:[entry,
  {node:{...node,nodeId:anotherNodeId},mapping:{...mapping,runtimeNodeId:anotherNodeId}}]}),/BUSINESS_RUNTIME_NODE_REQUIRED/);

console.log('PASS explicit OS/architecture metadata has no execution-readiness claim');
console.log('PASS node-local path shapes reject ambiguous, traversal, device, UNC, ADS and reserved names');
console.log('PASS cross-platform routing preserves approved path text and existing ownership/revision boundaries');
console.log('BUSINESS_RUNTIME_PLATFORM_FOUNDATION=PASS');
