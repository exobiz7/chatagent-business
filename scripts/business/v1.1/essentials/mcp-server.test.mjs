import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import net from 'node:net';
import {generateKeyPair,SignJWT,decodeJwt} from 'jose';
import {createHash} from 'node:crypto';
import {LATEST_PROTOCOL_VERSION} from '@modelcontextprotocol/sdk/types.js';
import {candidateTools} from '../bs0-tool-catalog.mjs';
import {essentialsTools,essentialsWireTools,getEssentialsTool} from './tool-catalog.mjs';
import {createEssentialsDispatcher,safeToolFailure} from './dispatch.mjs';
import {createEssentialsMcpServer,ESSENTIALS_HTTP_LIMITS} from './mcp-server.mjs';
import {createEssentialsTokenVerifier} from './oauth-auth.mjs';
import {createEssentialsControlPlane} from './control-plane.mjs';

const issuer='https://essentials-test.supabase.co/auth/v1';
const resource='https://mcp.example.test/mcp';
const clientId='chatagent-business-test-client';
const subjectA='81000000-0000-4000-8000-000000000001';
const subjectB='81000000-0000-4000-8000-000000000002';
const sessionId='82000000-0000-4000-8000-000000000001';
const organizationId='83000000-0000-4000-8000-000000000001';
const instanceId='84000000-0000-4000-8000-000000000001';
const nodeId='85000000-0000-4000-8000-000000000001';
const operationId='86000000-0000-4000-8000-000000000001';
const actor=issuer+'|'+subjectA;
const {privateKey,publicKey}=await generateKeyPair('ES256');
async function token(sub=subjectA,aud=resource){
  return new SignJWT({session_id:sessionId,client_id:clientId,role:'authenticated',is_anonymous:false})
    .setProtectedHeader({alg:'ES256'}).setIssuer(issuer).setAudience(aud).setSubject(sub)
    .setIssuedAt().setExpirationTime('5m').sign(privateKey);
}
async function fixture(t){
  const calls=[],authCalls=[];let allowed=true,initialized=0,closed=0;
  const verifier=createEssentialsTokenVerifier({issuer,resource,clientIds:[clientId],verificationKey:publicKey,
    resolveActiveSession:async value=>{
      authCalls.push(value.subject);
      return {active:allowed,subject:value.subject,sessionId:value.sessionId,clientId:value.clientId,
        organizationId,organizationSlug:'test-org',memberRole:'MEMBER'};
    }});
  const controlPlane={forSession(auth,accessToken){
    assert.ok(accessToken.length>20);
    return {authenticatedMemberKey:issuer+'|'+auth.extra.subject,
      getProfile:async()=>({id:'prf_'+(auth.extra.subject===subjectA?'a':'b').repeat(32)}),
      getStatus:async()=>({product:'ChatAgent Business'}),
      listNodes:async()=>({nodes:[],count:0})};
  }};
  const localRuntime={
    initialize:async()=>{initialized++;},close:async()=>{closed++;},
    getReadiness:()=>({ready:false,state:'TEST_ADAPTERS_ONLY',capabilities:{mapping:false,files:false,isolatedProcesses:false}}),
    forSession(control){return {files:{async readFile(args){
      await Promise.resolve();
      assert.equal(args.authenticatedMemberKey,control.authenticatedMemberKey);
      calls.push(args);
      return {content:'request-specific result',actor:args.authenticatedMemberKey};
    }}};}
  };
  const app=createEssentialsMcpServer({issuer,resource,instanceId,verifier,controlPlane,localRuntime});
  const address=await app.listen(),base=`http://127.0.0.1:${address.port}`;
  t.after(()=>app.close());
  const request=async(body,{bearer=undefined,headers={},path='/mcp',method='POST',raw=false}={})=>{
    const response=await fetch(base+path,{method,headers:{'content-type':'application/json',
      accept:'application/json, text/event-stream','mcp-protocol-version':LATEST_PROTOCOL_VERSION,
      ...(bearer?{authorization:'Bearer '+bearer}:{}),...headers},
      ...(method==='POST'?{body:raw?body:JSON.stringify(body)}:{})});
    return {status:response.status,headers:response.headers,body:await response.json()};
  };
  return {app,request,base,calls,authCalls,deny:()=>{allowed=false;},
    counts:()=>({initialized,closed})};
}
const rpc=(method,params={},id=1)=>({jsonrpc:'2.0',id,method,params});

test('fixed 23-tool product catalog excludes every removed effect and unsafe mapping input',()=>{
  assert.equal(essentialsTools.length,23);
  const names=new Set(essentialsTools.map(x=>x.name));
  const removed=candidateTools.filter(x=>!names.has(x.name));
  assert.equal(removed.length,16);
  assert.ok(removed.every(x=>/^(git_|github_|process_start_host$|fs_move_path$|fs_delete_path$)/.test(x.name)));
  for(const t of essentialsWireTools()){
    assert.equal(t.inputSchema.additionalProperties,false);
    assert.deepEqual(t.securitySchemes,t._meta.securitySchemes);
  }
  const mapArgs={projectId:'demo',runtimeNodeId:nodeId,workspaceRootId:'work',workspaceRelativePath:'demo',operationId};
  assert.equal(getEssentialsTool('runtime_map_project').inputSchema.safeParse(mapArgs).success,true);
  assert.equal(getEssentialsTool('runtime_map_project').inputSchema.safeParse({...mapArgs,expectedGitRemoteUrl:'https://example.com/r.git'}).success,false);
  assert.equal(getEssentialsTool('runtime_unmap_project').inputSchema.safeParse({projectId:'demo',runtimeNodeId:nodeId,operationId,expectedMappingRevision:0}).success,false);
  assert.equal(getEssentialsTool('process_get_status').inputSchema.safeParse({processId:'host_process_123'}).success,false);
});

test('dispatcher rejects hidden tools, spoofed actors and missing adapters before effects',async()=>{
  let reached=0;
  const dispatch=createEssentialsDispatcher({control:{authenticatedMemberKey:actor},runtime:{files:{
    readFile:async args=>{reached++;return args;}
  }}});
  for(const name of ['process_start_host','fs_delete_path','git_get_status','constructor','__proto__'])
    await assert.rejects(dispatch(name,{}),{message:'BUSINESS_TOOL_UNAVAILABLE'});
  await assert.rejects(dispatch('fs_read_file',{projectId:'demo',relativePath:'a',authenticatedMemberKey:'another-user'}),
    {message:'BUSINESS_TOOL_INPUT_INVALID'});
  await assert.rejects(dispatch('process_get_status',{processId:'xexec_'+'a'.repeat(32)}),{message:'BUSINESS_CAPABILITY_UNAVAILABLE'});
  assert.equal(reached,0);
  assert.equal((await dispatch('fs_read_file',{projectId:'demo',relativePath:'a'})).authenticatedMemberKey,actor);
  assert.equal(reached,1);
});

test('effect uncertainty and committed-audit failure remain non-retryable without raw errors',()=>{
  const e=Error('BUSINESS_LOCAL_AUDIT_UNCERTAIN');e.effect='COMMITTED';e.audit='UNCERTAIN';
  assert.deepEqual(safeToolFailure(e),{error:'BUSINESS_LOCAL_AUDIT_UNCERTAIN',effectOutcome:'COMMITTED',audit:'UNCERTAIN',retryable:false});
  assert.deepEqual(safeToolFailure(Error('/private/token-should-not-leak')),{error:'BUSINESS_OPERATION_FAILED',retryable:false});
});

test('real HTTP MCP initializes, lists only Essentials and dispatches request-specific callers',async t=>{
  const f=await fixture(t),a=await token(),b=await token(subjectB);
  const init=await f.request(rpc('initialize',{protocolVersion:LATEST_PROTOCOL_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}),{bearer:a});
  assert.equal(init.status,200);assert.equal(init.body.result.serverInfo.name,'chatagent-business');
  const list=await f.request(rpc('tools/list'),{bearer:a});
  assert.equal(list.status,200);assert.equal(list.body.result.tools.length,23);
  const [one,two]=await Promise.all([
    f.request(rpc('tools/call',{name:'fs_read_file',arguments:{projectId:'demo',relativePath:'a.txt'}},2),{bearer:a}),
    f.request(rpc('tools/call',{name:'fs_read_file',arguments:{projectId:'demo',relativePath:'b.txt'}},3),{bearer:b})
  ]);
  assert.equal(one.body.result.structuredContent.actor,issuer+'|'+subjectA);
  assert.equal(two.body.result.structuredContent.actor,issuer+'|'+subjectB);
  assert.equal(f.calls.length,2);assert.equal(f.counts().initialized,1);assert.equal(f.counts().closed,0);
  await f.app.close();assert.equal(f.counts().closed,1);
});

test('anonymous, wrong-resource and revoked-member HTTP requests cannot reach a tool',async t=>{
  const f=await fixture(t),call=rpc('tools/call',{name:'fs_read_file',arguments:{projectId:'demo',relativePath:'a'}});
  const anonymous=await f.request('invalid JSON even before parsing',{raw:true});
  assert.equal(anonymous.status,401);assert.match(anonymous.headers.get('www-authenticate'),/oauth-protected-resource\/mcp/);
  assert.equal((await f.request(call,{bearer:await token(subjectA,'authenticated')})).status,401);
  assert.equal(f.authCalls.length,0);
  const valid=await token();assert.equal((await f.request(call,{bearer:valid})).status,200);
  f.deny();assert.equal((await f.request(call,{bearer:valid})).status,403);
  assert.equal(f.calls.length,1);assert.equal(f.authCalls.length,2);
});

test('excluded tool names and actor injection are rejected by the actual MCP boundary',async t=>{
  const f=await fixture(t),a=await token();
  for(const name of ['process_start_host','git_get_status','fs_move_path','fs_delete_path']){
    const response=await f.request(rpc('tools/call',{name,arguments:{}}),{bearer:a});
    assert.equal(response.status,200);assert.ok(response.body.error||response.body.result?.isError);
  }
  const response=await f.request(rpc('tools/call',{name:'fs_read_file',arguments:{projectId:'demo',relativePath:'a',authenticatedMemberKey:subjectB}}),{bearer:a});
  assert.ok(response.body.error||response.body.result?.isError);
  assert.equal(f.calls.length,0);
});

test('body, batch, element and depth limits reject before dispatch',async t=>{
  const f=await fixture(t),a=await token();
  const batch=await f.request([rpc('tools/list')],{bearer:a});assert.equal(batch.status,400);
  let large;
  await assert.doesNotReject(async()=>{
    large=await f.request(' '.repeat(ESSENTIALS_HTTP_LIMITS.bodyBytes+1),{bearer:a,raw:true});
  },'declared oversized upload must receive an HTTP response');
  assert.equal(large.status,413);
  const chunked=await new Promise((resolve,reject)=>{
    const request=http.request(f.base+'/mcp',{method:'POST',headers:{authorization:'Bearer '+a,
      'content-type':'application/json','transfer-encoding':'chunked'}},response=>{
      const chunks=[];response.on('data',chunk=>chunks.push(chunk));
      response.once('end',()=>resolve({status:response.statusCode,body:JSON.parse(Buffer.concat(chunks))}));
    });
    request.once('error',reject);
    const chunk=Buffer.alloc(65536,32);
    for(let i=0;i<32;i++)request.write(chunk);
    request.end(' ');
  });
  assert.equal(chunked.status,413);assert.equal(chunked.body.error,'BUSINESS_BODY_LIMIT');
  const elements=await f.request(rpc('tools/call',{name:'fs_read_file',arguments:{values:Array(5000).fill(0)}}),{bearer:a});
  assert.equal(elements.status,400);assert.equal(elements.body.error,'BUSINESS_INPUT_LIMIT');
  let nested={};for(let i=0;i<40;i++)nested={nested};
  const depth=await f.request(rpc('tools/call',{name:'fs_read_file',arguments:nested}),{bearer:a});
  assert.equal(depth.status,400);assert.equal(depth.body.error,'BUSINESS_INPUT_LIMIT');
  const encoding=await f.request(Buffer.from([0xff]),{bearer:a,raw:true});assert.equal(encoding.status,400);
  assert.equal(f.calls.length,0);
});

test('rejected unfinished upload receives its error and cannot retain a connection indefinitely',{timeout:5000},async t=>{
  const f=await fixture(t),a=await token();
  const socket=net.createConnection({host:'127.0.0.1',port:f.app.server.address().port});
  t.after(()=>socket.destroy());
  let response='',receivedBeforeClose=false;
  const closed=new Promise((resolve,reject)=>{
    socket.once('error',reject);socket.once('close',resolve);
    socket.on('data',chunk=>{
      response+=chunk.toString('utf8');
      assert.ok(response.length<4096);
      if(response.includes('{"error":"BUSINESS_BODY_LIMIT"}'))receivedBeforeClose=!socket.destroyed;
    });
    socket.once('connect',()=>socket.write([
      'POST /mcp HTTP/1.1',`Host: 127.0.0.1:${f.app.server.address().port}`,
      'Authorization: Bearer '+a,'Content-Type: application/json',
      `Content-Length: ${ESSENTIALS_HTTP_LIMITS.bodyBytes+1}`,'',''
    ].join('\r\n')));
  });
  await closed;
  assert.match(response,/^HTTP\/1\.1 413 /);
  assert.match(response,/\{"error":"BUSINESS_BODY_LIMIT"\}/);
  assert.equal(receivedBeforeClose,true);
  assert.equal(f.calls.length,0);
});

test('host/origin and unsupported content encoding are denied; health stays honest',async t=>{
  const f=await fixture(t),a=await token();
  // fetch deliberately normalizes Host, so exercise the wire header with HTTP.
  const deniedHost=await new Promise((resolve,reject)=>{
    const request=http.request(f.base+'/mcp',{method:'POST',headers:{host:'untrusted.example'}},response=>{
      response.resume();response.once('end',()=>resolve(response.statusCode));
    });
    request.once('error',reject);request.end('{}');
  });
  assert.equal(deniedHost,403);
  assert.equal((await f.request(rpc('tools/list'),{bearer:a,headers:{origin:'https://untrusted.example'}})).status,403);
  assert.equal((await f.request(rpc('tools/list'),{bearer:a,headers:{'content-encoding':'gzip'}})).status,415);
  const health=await f.request(undefined,{path:'/healthz',method:'GET'});
  assert.equal(health.body.ready,false);assert.equal(health.body.fixture,false);assert.equal(health.body.instanceId,instanceId);
  const metadata=await f.request(undefined,{path:'/.well-known/oauth-protected-resource/mcp',method:'GET'});
  assert.equal(metadata.body.resource,resource);assert.deepEqual(metadata.body.authorization_servers,[issuer]);
  assert.equal((await f.request(undefined,{method:'GET'})).status,405);
  assert.equal(f.calls.length,0);
});

test('duplicate endpoint fails before a second runtime is initialized',async t=>{
  const f=await fixture(t);let starts=0;
  const second=createEssentialsMcpServer({issuer,resource,instanceId,port:f.app.server.address().port,
    verifier:{verifyAccessToken:async()=>{}},controlPlane:{forSession:()=>{}},
    localRuntime:{initialize:async()=>{starts++;},close:async()=>{},forSession:()=>{},getReadiness:()=>({ready:false})}});
  t.after(()=>second.close());
  await assert.rejects(second.listen(),{code:'EADDRINUSE'});assert.equal(starts,0);
});

test('HTTP authentication and real control/continuity adapters compose with user-scoped RPCs',async t=>{
  const observed=[],organizationSlug='test-org';
  const controlPlane=createEssentialsControlPlane({supabaseUrl:issuer.slice(0,-8),
    publishableKey:'sb_publishable_'+'a'.repeat(24),issuer,resource,clientIds:[clientId],
    fetchImpl:async(url,init)=>{
      assert.equal(init.redirect,'error');
      const claims=decodeJwt(init.headers.authorization.slice(7)),name=url.split('/').at(-1);
      observed.push({name,subject:claims.sub});
      if(name==='bc_auth_session_context')return Response.json({active:true,subject:claims.sub,
        sessionId:claims.session_id,clientId:claims.client_id,organizationId,organizationSlug,memberRole:'MEMBER'});
      if(name==='bc_schema_status')return Response.json({schema:'private_business_control',schemaVersion:1,
        contractVersion:1,organizationInitialized:true,organizationSlug,role:'MEMBER'});
      if(name==='bc_member_profile')return Response.json({id:'prf_'+createHash('sha256')
        .update(organizationSlug+'\0'+claims.sub).digest('hex').slice(0,32)});
      if(name==='bc_runtime_list')return Response.json({nodes:[],count:0});
      if(name==='bc_project_context')return Response.json({projectId:'demo',projectProfile:'SAFE',
        collaborationMode:'TEAM',integrityVerified:true,contextSeq:0,tasks:[]});
      throw Error('unexpected RPC');
    }});
  const verifier=createEssentialsTokenVerifier({issuer,resource,clientIds:[clientId],verificationKey:publicKey,
    resolveActiveSession:controlPlane.resolveActiveSession});
  const app=createEssentialsMcpServer({issuer,resource,instanceId,verifier,controlPlane});
  const address=await app.listen();t.after(()=>app.close());
  const accessToken=await token();
  for(const [name,args] of [['business_get_status',{}],['member_get_profile',{}],
    ['runtime_list_nodes',{limit:1}],['continuity_get_context',{projectId:'demo'}]]){
    const response=await fetch(`http://127.0.0.1:${address.port}/mcp`,{method:'POST',
      headers:{authorization:'Bearer '+accessToken,'content-type':'application/json',
        accept:'application/json, text/event-stream','mcp-protocol-version':LATEST_PROTOCOL_VERSION},
      body:JSON.stringify(rpc('tools/call',{name,arguments:args}))});
    assert.equal(response.status,200);
    const value=await response.json();assert.equal(value.result?.isError,undefined,JSON.stringify(value));
    assert.ok(value.result?.structuredContent);
    assert.equal(JSON.stringify(value).includes(accessToken),false);
  }
  assert.equal(observed.filter(x=>x.name==='bc_auth_session_context').length,4);
  assert.ok(observed.some(x=>x.name==='bc_runtime_list'));
  assert.ok(observed.some(x=>x.name==='bc_project_context'));
  assert.ok(observed.every(x=>x.subject===subjectA));
});

test('expiry detected after the authenticated body read returns an auth challenge',async t=>{
  let reached=0;
  const app=createEssentialsMcpServer({issuer,resource,instanceId,
    verifier:{verifyAccessToken:async()=>({resource:new URL(resource)})},
    controlPlane:{forSession(){reached++;throw Error('BUSINESS_AUTH_REQUIRED');}}});
  const address=await app.listen();t.after(()=>app.close());
  const response=await fetch(`http://127.0.0.1:${address.port}/mcp`,{method:'POST',
    headers:{authorization:'Bearer '+await token(),'content-type':'application/json',
      accept:'application/json, text/event-stream'},body:JSON.stringify(rpc('tools/list'))});
  assert.equal(response.status,401);assert.equal(reached,1);
  assert.match(response.headers.get('www-authenticate'),/resource_metadata/);
});
