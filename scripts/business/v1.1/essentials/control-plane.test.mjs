import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {createEssentialsControlPlane} from './control-plane.mjs';

const supabaseUrl='https://'+'a'.repeat(20)+'.supabase.co';
const publishableKey='sb_publishable_'+'a'.repeat(24);
const issuer=supabaseUrl+'/auth/v1';
const resource='https://business.example.test/mcp';
const clientId='essentials-approved-client';
const uuid=n=>'91000000-0000-4000-8000-'+String(n).padStart(12,'0');
const json=(body,status=200)=>Response.json(body,{status});
const makeToken=claims=>Buffer.from(JSON.stringify({alg:'ES256'})).toString('base64url')+'.'+
  Buffer.from(JSON.stringify(claims)).toString('base64url')+'.c2ln';

// These are trusted verifier outputs at this adapter boundary. Cryptographic
// signature verification is exercised by oauth-auth.test.mjs, not bypassed by
// an option in production code.
function principal(n){
  const seconds=Math.floor(Date.now()/1000),subject=uuid(n),sessionId=uuid(n+10);
  const claims={iss:issuer,aud:resource,sub:subject,session_id:sessionId,client_id:clientId,
    role:'authenticated',is_anonymous:false,iat:seconds-1,exp:seconds+3600};
  const extra={subject,sessionId,organizationId:uuid(n+20),organizationSlug:'organization-'+n,memberRole:'MEMBER'};
  return {claims,token:makeToken(claims),authInfo:{clientId,scopes:[],expiresAt:claims.exp,resource:new URL(resource),extra},
    active:{active:true,clientId,...extra}};
}
const alice=principal(1),bob=principal(2);
const create=(fetchImpl,other={})=>createEssentialsControlPlane({supabaseUrl,publishableKey,issuer,resource,
  clientIds:[clientId],fetchImpl,...other});
const schema=p=>({schema:'private_business_control',schemaVersion:1,contractVersion:1,organizationInitialized:true,
  organizationSlug:p.authInfo.extra.organizationSlug,role:p.authInfo.extra.memberRole,tableCount:9});
const profile=p=>({id:'prf_'+createHash('sha256').update(p.authInfo.extra.organizationSlug+'\0'+p.authInfo.extra.subject)
  .digest('hex').slice(0,32),name:'Member '+p.authInfo.extra.organizationSlug});
const project=(projectId='alpha',projectProfile='STANDARD')=>({projectId,projectProfile,collaborationMode:'TEAM',
  integrityVerified:true,contextSeq:0,tasks:[]});

test('trusted project, publishable key, issuer, resource and client config are fixed',()=>{
  const fetchImpl=()=>{throw Error('must not fetch');};
  for(const invalid of [
    {supabaseUrl:'https://attacker.example.test'}, {supabaseUrl:supabaseUrl+'/extra'},
    {supabaseUrl:'https://user:pass@'+'a'.repeat(20)+'.supabase.co'},
    {publishableKey:alice.token},{publishableKey:'sb_secret_'+'a'.repeat(24)},
    {issuer:'https://other.supabase.co/auth/v1'},{resource:'authenticated'},
    {resource:'http://business.example.test/mcp'},{clientIds:[]}
  ])assert.throws(()=>create(fetchImpl,invalid),/BUSINESS_CONTROL_CONFIG_INVALID/);
});

test('fresh active session resolution uses only the pinned user-scoped RPC',async()=>{
  const requests=[];
  let response=alice.active,status=200;
  const control=create(async(url,init)=>{
    const request=new Request(url,init);requests.push(request);
    assert.equal(url,supabaseUrl+'/rest/v1/rpc/bc_auth_session_context');
    assert.equal(init.redirect,'error');assert.equal(init.method,'POST');assert.ok(init.signal instanceof AbortSignal);
    assert.equal(request.headers.get('apikey'),publishableKey);
    assert.equal(request.headers.get('authorization'),'Bearer '+alice.token);
    assert.deepEqual(JSON.parse(init.body),{});
    return json(response,status);
  });
  const input={accessToken:alice.token,subject:alice.claims.sub,sessionId:alice.claims.session_id,clientId};
  assert.deepEqual(await control.resolveActiveSession(input),alice.active);
  assert.deepEqual(await control.resolveActiveSession(input),alice.active);
  assert.equal(requests.length,2,'active state must not be cached across authentications');
  response={...alice.active,subject:bob.claims.sub};
  assert.deepEqual(await control.resolveActiveSession(input),{active:false});
  response={message:'BUSINESS_AUTH_SESSION_REVOKED'};status=403;
  assert.deepEqual(await control.resolveActiveSession(input),{active:false});
  response={message:'BUSINESS_MEMBER_REVOKED'};status=400;
  assert.deepEqual(await control.resolveActiveSession(input),{active:false});
  response={message:'dependency failed'};status=503;
  await assert.rejects(()=>control.resolveActiveSession(input),/BUSINESS_BACKEND_UNAVAILABLE/);
});

test('authInfo and bearer tuple mismatches never reach the backend',async()=>{
  let calls=0;
  const control=create(async()=>{calls++;return json({});});
  assert.throws(()=>control.forSession(alice.authInfo,bob.token),/BUSINESS_AUTH_REQUIRED/);
  for(const authInfo of [
    {...alice.authInfo,clientId:'other-client'},
    {...alice.authInfo,resource:new URL('https://other.example.test/mcp')},
    {...alice.authInfo,expiresAt:alice.claims.exp+1},
    {...alice.authInfo,extra:{...alice.authInfo.extra,sessionId:bob.claims.session_id}}
  ])assert.throws(()=>control.forSession(authInfo,alice.token),/BUSINESS_AUTH_REQUIRED/);
  for(const override of [{iss:'https://other.supabase.co/auth/v1'},{aud:'authenticated'},
    {aud:[resource]},{role:'service_role'},{is_anonymous:true},{client_id:'other-client'},
    {exp:1},{sub:bob.claims.sub}])
    assert.throws(()=>control.forSession(alice.authInfo,makeToken({...alice.claims,...override})),/BUSINESS_AUTH_REQUIRED/);
  assert.equal(calls,0);
});

test('concurrent request contexts keep user tokens, organizations and actors isolated',async()=>{
  const requests=[];
  const control=create(async(url,init)=>{
    const p=init.headers.authorization==='Bearer '+alice.token?alice:bob;
    assert.equal(init.headers.authorization,'Bearer '+p.token);
    const name=url.split('/').at(-1);requests.push({name,subject:p.claims.sub});
    await Promise.resolve();
    if(name==='bc_schema_status')return json(schema(p));
    if(name==='bc_project_context')return json(project());
    if(name==='bc_member_profile')return json({...profile(p),unexpectedToken:p.token});
    throw Error('unexpected request');
  });
  const a=control.forSession(alice.authInfo,alice.token),b=control.forSession(bob.authInfo,bob.token);
  assert.equal(a.authenticatedMemberKey,issuer+'|'+alice.claims.sub);
  assert.equal(b.authenticatedMemberKey,issuer+'|'+bob.claims.sub);
  const results=await Promise.all([a,b].map(async session=>({
    authorization:await session.authorizeProject({authenticatedMemberKey:session.authenticatedMemberKey,projectId:'alpha'}),
    profile:await session.getProfile(),status:await session.getStatus(),proof:await session.authSession.ensureSession()
  })));
  assert.equal(results[0].authorization.organizationId,'organization-1');
  assert.equal(results[1].authorization.organizationId,'organization-2');
  assert.deepEqual(results[0].profile,profile(alice));assert.deepEqual(results[1].profile,profile(bob));
  assert.deepEqual(results[0].proof,{active:true});
  assert.equal(results[0].status.organizationId,alice.authInfo.extra.organizationId);
  assert.equal(requests.filter(x=>x.name==='bc_schema_status').length,2,'one schema read per request context');
  for(const value of [a,b,results]){
    const serialized=JSON.stringify(value);
    assert.equal(serialized.includes(alice.token),false);assert.equal(serialized.includes(bob.token),false);
  }
  const before=requests.length;
  await assert.rejects(()=>a.authorizeProject({authenticatedMemberKey:b.authenticatedMemberKey,projectId:'alpha'}),
    /BUSINESS_PROJECT_AUTHORIZATION_DENIED/);
  assert.equal(requests.length,before);
});

test('project authorization always reads fresh policy and never falls back to a lease',async()=>{
  let mode='allow',projectCalls=0,schemaCalls=0;
  const session=create(async(url)=>{
    const name=url.split('/').at(-1);
    if(name==='bc_schema_status'){schemaCalls++;return json(schema(alice));}
    assert.equal(name,'bc_project_context');projectCalls++;
    if(mode==='deny')return json({message:'BUSINESS_PRIVATE_PROJECT_DENIED'},400);
    if(mode==='outage')throw Error('untrusted error must not escape');
    return json({...project('alpha',mode==='readonly'?'READ_ONLY':'STANDARD'),integrityVerified:mode!=='unverified'});
  }).forSession(alice.authInfo,alice.token);
  const args={authenticatedMemberKey:session.authenticatedMemberKey,projectId:'alpha'};
  assert.equal((await session.authorizeProject(args)).projectProfile,'STANDARD');
  mode='readonly';assert.equal((await session.authorizeProject(args)).projectProfile,'READ_ONLY');
  mode='outage';await assert.rejects(()=>session.authorizeProject(args),/BUSINESS_BACKEND_UNAVAILABLE/);
  mode='deny';await assert.rejects(()=>session.authorizeProject(args),/BUSINESS_PRIVATE_PROJECT_DENIED/);
  // Continuity integrity is not project execution authority. The fresh RLS
  // policy still determines access; continuity readers mark its data unverified.
  mode='unverified';assert.equal((await session.authorizeProject(args)).authorizationSource,'CONTROL_PLANE');
  assert.equal(projectCalls,5);assert.equal(schemaCalls,1);
});

test('existing continuity and runtime APIs use an exact Essentials RPC allowlist',async()=>{
  const requests=[];
  const session=create(async(url,init)=>{requests.push({url,body:JSON.parse(init.body)});return json({accepted:true});})
    .forSession(alice.authInfo,alice.token);
  const operationId=uuid(100),nodeId=uuid(101);
  assert.deepEqual(await session.continuity.taskStart({projectId:'alpha',objective:'Implement feature',operationId}),{accepted:true});
  assert.equal(requests[0].url,supabaseUrl+'/rest/v1/rpc/bc_task_start');
  assert.deepEqual(requests[0].body,{p_project_key:'alpha',p_objective:'Implement feature',p_operation_id:operationId,
    p_assigned_to_user_id:null,p_tags:[]});
  await session.runtimeRegistry.status(nodeId);
  assert.deepEqual(requests[1].body,{p_node_id:nodeId});
  for(const name of ['bc_runtime_revoke','bc_runtime_enroll','bc_project_register','bc_any_future_admin','../bc_schema_status'])
    assert.deepEqual(await session.authSession.rpc(name,{}),{data:null,error:{message:'BUSINESS_RPC_NAME_INVALID'}});
  assert.deepEqual(await session.authSession.rpc('bc_task_start',{padding:'x'.repeat(256*1024)}),
    {data:null,error:{message:'BUSINESS_RPC_INPUT_INVALID'}});
  assert.equal(requests.length,2);
});

test('bounded profile/node results reject foreign identities and unsupported filters',async()=>{
  let mode='profile',calls=0;
  const node={nodeId:uuid(40),nodeName:'Personal runtime',nodeType:'PERSONAL_NODE',lifecycle:'APPROVED',
    ownedByCaller:true,sharedHostPowerEnabled:false,lastSeenAt:'2026-12-12T00:00:00Z',unexpectedPrivatePath:'/private/path'};
  const session=create(async()=>{
    calls++;
    if(mode==='profile')return json(profile(alice));
    if(mode==='foreign-profile')return json(profile(bob));
    return json({nodes:[node,{...node,nodeId:uuid(41)}],count:2});
  }).forSession(alice.authInfo,alice.token);
  assert.deepEqual(await session.getProfile(),profile(alice));
  mode='foreign-profile';await assert.rejects(()=>session.getProfile(),/BUSINESS_PROFILE_RPC_INVALID_RESPONSE/);
  mode='nodes';const list=await session.listNodes({limit:1});
  assert.equal(list.count,1);assert.equal(list.totalCount,2);assert.equal(list.nodes.length,1);
  assert.equal(Object.hasOwn(list.nodes[0],'unexpectedPrivatePath'),false);
  const before=calls;
  await assert.rejects(()=>session.listNodes({projectId:'alpha'}),/BUSINESS_RUNTIME_LIST_INPUT_INVALID/);
  await assert.rejects(()=>session.listNodes({limit:51}),/BUSINESS_RUNTIME_LIST_INPUT_INVALID/);
  assert.equal(calls,before);
  node.ownedByCaller=false;
  await assert.rejects(()=>session.listNodes(),/BUSINESS_RUNTIME_LIST_RPC_INVALID_RESPONSE/);
});

test('schema mismatch fails closed and failed schema reads are not cached',async()=>{
  let mode='wrong-org',calls=0;
  const session=create(async()=>{
    calls++;
    if(mode==='wrong-org')return json(schema(bob));
    if(mode==='unsupported')return json({...schema(alice),contractVersion:2});
    return json(schema(alice));
  }).forSession(alice.authInfo,alice.token);
  await assert.rejects(()=>session.getStatus(),/BUSINESS_CONTROL_CONTEXT_MISMATCH/);
  mode='unsupported';await assert.rejects(()=>session.getStatus(),/BUSINESS_CONTROL_SCHEMA_UNSUPPORTED/);
  mode='valid';const status=await session.getStatus();
  assert.equal(status.controlPlaneStatus,'AUTHENTICATED_RPC_READY');
  assert.deepEqual(status.capabilities,{continuity:'CONFIGURED',runtimeRegistry:'CONFIGURED'});
  assert.equal(Object.hasOwn(status,'ready'),false);
  await session.authSession.rpc('bc_schema_status');
  assert.equal(calls,3);
});

test('redirect, malformed body, declared size and streamed size errors are bounded',async()=>{
  for(const [name,response,code] of [
    ['redirect',()=>Response.redirect('https://attacker.example.test/rpc',302),'BUSINESS_BACKEND_UNAVAILABLE'],
    ['non-json',()=>new Response('<html>',{headers:{'content-type':'text/html'}}),'BUSINESS_CONTROL_RESPONSE_INVALID'],
    ['invalid-json',()=>new Response('{',{headers:{'content-type':'application/json'}}),'BUSINESS_CONTROL_RESPONSE_INVALID'],
    ['declared-size',()=>new Response('{}',{headers:{'content-type':'application/json','content-length':String(1024*1024+1)}}),
      'BUSINESS_CONTROL_RESPONSE_TOO_LARGE'],
    ['streamed-size',()=>new Response(new ReadableStream({start(controller){controller.enqueue(new Uint8Array(1024*1024+1));controller.close();}}),
      {headers:{'content-type':'application/json'}}),'BUSINESS_CONTROL_RESPONSE_TOO_LARGE'],
    ['error-redaction',()=>json({message:'Bearer '+alice.token},400),'BUSINESS_BACKEND_UNAVAILABLE']
  ]){
    let calls=0;
    const session=create(async(url,init)=>{
      calls++;assert.ok(url.startsWith(supabaseUrl+'/rest/v1/rpc/'));assert.equal(init.redirect,'error');return response();
    }).forSession(alice.authInfo,alice.token);
    assert.deepEqual(await session.authSession.rpc('bc_member_profile'),{data:null,error:{message:code}},name);
    assert.equal(calls,1,name);
  }
});

test('deadline covers unresponsive fetch and streamed bodies, including external abort',async()=>{
  const hanging=create(()=>new Promise(()=>{}),{timeoutMs:30}).forSession(alice.authInfo,alice.token);
  assert.deepEqual(await hanging.authSession.rpc('bc_member_profile'),
    {data:null,error:{message:'BUSINESS_BACKEND_UNAVAILABLE'}});
  let cancelled=false;
  const body=create(async()=>new Response(new ReadableStream({
    start(controller){controller.enqueue(new TextEncoder().encode('{'));},cancel(){cancelled=true;}
  }),{headers:{'content-type':'application/json'}}),{timeoutMs:30}).forSession(alice.authInfo,alice.token);
  assert.deepEqual(await body.authSession.rpc('bc_member_profile'),
    {data:null,error:{message:'BUSINESS_BACKEND_UNAVAILABLE'}});
  assert.equal(cancelled,true);
  let calls=0;
  const control=create(async()=>{calls++;return json(alice.active);});
  await assert.rejects(()=>control.resolveActiveSession({accessToken:alice.token,subject:alice.claims.sub,
    sessionId:alice.claims.session_id,clientId,signal:AbortSignal.abort()}),/BUSINESS_BACKEND_UNAVAILABLE/);
  assert.equal(calls,0);
});

test('explicit personal node enrollment keeps approval and transport separate',async()=>{
  const nodeId=uuid(101),operationId=uuid(100),nodeName='Personal runtime';
  const input={nodeId,nodeName,operationId,organizationSlug:alice.authInfo.extra.organizationSlug};
  const node={nodeId,nodeName,nodeType:'PERSONAL_NODE',ownedByCaller:true,sharedHostPowerEnabled:false,lifecycle:'PENDING'};
  const requests=[];let lifecycle='PENDING',foreign=false,outage=false;
  const session=create(async(url,init)=>{
    const name=url.split('/').at(-1),args=JSON.parse(init.body);
    requests.push(name);
    assert.equal(init.headers.authorization,'Bearer '+alice.token);
    assert.equal(init.redirect,'error');
    if(name==='bc_schema_status')return json(schema(alice));
    if(name==='bc_runtime_enroll'){
      assert.deepEqual(args,{p_node_id:nodeId,p_node_name:nodeName,p_node_type:'PERSONAL_NODE',
        p_operation_id:operationId,p_approve:false,p_shared_host_power_enabled:false});
      return outage?json({message:'dependency unavailable'},503):json({...node,unexpectedToken:alice.token});
    }
    assert.equal(name,'bc_runtime_status');assert.deepEqual(args,{p_node_id:nodeId});
    return json({...node,lifecycle,ownedByCaller:!foreign,unexpectedToken:alice.token});
  }).forSession(alice.authInfo,alice.token);
  await assert.rejects(()=>session.enrollPersonalNode({...input,organizationSlug:'wrong-org'}),/BUSINESS_CONTROL_CONTEXT_MISMATCH/);
  assert.deepEqual(await session.authSession.rpc('bc_runtime_enroll',{}),{data:null,error:{message:'BUSINESS_RPC_NAME_INVALID'}});
  assert.equal(requests.length,0);
  const expected={...node,approvalRequired:true,transportConnected:false,ready:false,productRuntimeReady:false};
  assert.deepEqual(await session.enrollPersonalNode(input),expected);
  assert.deepEqual(requests,['bc_schema_status','bc_runtime_enroll','bc_runtime_status']);
  lifecycle='APPROVED';
  assert.deepEqual(await session.enrollPersonalNode(input),{...expected,lifecycle,approvalRequired:false});
  assert.deepEqual(requests.slice(-2),['bc_runtime_enroll','bc_runtime_status']);
  lifecycle='REVOKED';
  assert.deepEqual(await session.personalNodeStatus(input),{...expected,lifecycle,approvalRequired:false});
  foreign=true;await assert.rejects(()=>session.personalNodeStatus(input),/BUSINESS_RUNTIME_NODE_DENIED/);
  outage=true;const before=requests.length;
  await assert.rejects(()=>session.enrollPersonalNode(input),/BUSINESS_NODE_ENROLLMENT_UNCERTAIN/);
  assert.deepEqual(requests.slice(before),['bc_runtime_enroll']);
});
