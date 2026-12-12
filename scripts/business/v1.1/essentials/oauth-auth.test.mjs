import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPair, SignJWT} from 'jose';
import {createEssentialsTokenVerifier, EssentialsAuthError} from './oauth-auth.mjs';

const NOW=Date.UTC(2026,11,12,3);
const issuer='https://auth.example.test/auth/v1';
const resource='https://business.example.test/mcp';
const clientId='20000000-0000-4000-8000-000000000001';
const subject='20000000-0000-4000-8000-000000000002';
const sessionId='20000000-0000-4000-8000-000000000003';
const organizationId='20000000-0000-4000-8000-000000000004';
const [ec,rsa,other]=await Promise.all([
  generateKeyPair('ES256'),generateKeyPair('RS256'),generateKeyPair('ES256')
]);
const claims=()=>({
  iss:issuer,aud:resource,sub:subject,session_id:sessionId,client_id:clientId,
  role:'authenticated',is_anonymous:false,iat:NOW/1000-30,exp:NOW/1000+300
});
const active=()=>({
  active:true,subject,sessionId,clientId,organizationId,
  organizationSlug:'test-business',memberRole:'MEMBER'
});
const sign=(overrides={},key=ec.privateKey,alg='ES256',header={})=>
  new SignJWT({...claims(),...overrides}).setProtectedHeader({alg,...header}).sign(key);
const verifier=(overrides={})=>createEssentialsTokenVerifier({
  issuer,resource,clientIds:[clientId],verificationKey:ec.publicKey,
  now:()=>NOW,resolveActiveSession:async()=>active(),...overrides
});
const rejectsAuth=(operation,status,code)=>assert.rejects(operation,error=>{
  assert.ok(error instanceof EssentialsAuthError);
  assert.equal(error.status,status);
  if(code)assert.equal(error.code,code);
  assert.equal(error.message,error.code);
  assert.equal(error.cause,undefined);
  return true;
});

test('signed exact-resource tokens succeed without custom resource or scope claims; bearer stays private',async()=>{
  const token=await sign();let calls=0;
  const guard=verifier({resolveActiveSession:async input=>{
    calls++;
    assert.equal(input.accessToken,token);
    assert.equal(input.subject,subject);
    assert.equal(input.sessionId,sessionId);
    assert.equal(input.clientId,clientId);
    assert.ok(input.signal instanceof AbortSignal);
    return {...active(),untrustedExtra:token};
  }});
  const result=await guard.verifyAccessToken(token);
  assert.equal(calls,1);
  assert.equal(result.resource.href,resource);
  assert.equal(result.clientId,clientId);
  assert.equal(result.expiresAt,claims().exp);
  assert.deepEqual(result.scopes,[]);
  assert.deepEqual(result.extra,{
    subject,sessionId,organizationId,organizationSlug:'test-business',memberRole:'MEMBER'
  });
  assert.equal(result.token,undefined);
  assert.equal(JSON.stringify(result).includes(token),false);
  assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.extra));
});

test('RS256 and a trusted injected key resolver are supported; token key URLs are not followed',async()=>{
  const token=await sign({},rsa.privateKey,'RS256',{jku:'https://untrusted.example.test/keys'});
  let lookups=0;
  const guard=verifier({verificationKey:async()=>{lookups++;return rsa.publicKey;}});
  assert.equal((await guard.verifyAccessToken(token)).resource.href,resource);
  assert.equal(lookups,1);
});

test('wrong issuer, generic/multiple audiences, client and signature fail before any authority lookup',async()=>{
  let lookups=0;
  const guard=verifier({resolveActiveSession:async()=>{lookups++;return active();}});
  const tokens=await Promise.all([
    sign({iss:'https://other.example.test/auth/v1'}),sign({aud:'authenticated'}),
    sign({aud:'https://another.example.test/mcp'}),sign({aud:['authenticated',resource]}),
    sign({client_id:'different-client'}),sign({},other.privateKey),
    sign({},new Uint8Array(32),'HS256')
  ]);
  for(const token of tokens)await rejectsAuth(()=>guard.verifyAccessToken(token),401);
  assert.equal(lookups,0);
});

test('required identity and time claims reject absent, malformed, anonymous and not-yet-valid tokens',async()=>{
  const invalid=[
    {exp:NOW/1000-10},{iat:NOW/1000+60},{iat:NOW/1000+301},
    {nbf:NOW/1000+60},{sub:'not-a-user-uuid'},{session_id:'not-a-session-uuid'},
    {role:'service_role'},{is_anonymous:true},{exp:NOW/1000+0.5}
  ];
  for(const name of ['iss','aud','exp','iat','sub','session_id','client_id','role','is_anonymous'])
    invalid.push({[name]:undefined});
  const guard=verifier();
  for(const value of invalid)await rejectsAuth(()=>sign(value).then(token=>guard.verifyAccessToken(token)),401);
});

test('malformed and oversized bearer tokens never reach cryptographic or backend callbacks',async()=>{
  let calls=0;
  const guard=verifier({verificationKey:async()=>{calls++;return ec.publicKey;},
    resolveActiveSession:async()=>{calls++;return active();}});
  for(const token of [undefined,null,42,'','not.jwt','a.b.c\n','a'.repeat(16385)])
    await rejectsAuth(()=>guard.verifyAccessToken(token),401);
  assert.equal(calls,0);
});

test('missing, revoked, cross-user, cross-session or mismatched member contexts are forbidden',async()=>{
  const token=await sign();
  const invalid=[null,{},[],{...active(),active:false},
    {...active(),subject:organizationId},{...active(),sessionId:organizationId},
    {...active(),clientId:'another-client'},{...active(),organizationId:'unknown'},
    {...active(),organizationSlug:'bad slug'},{...active(),memberRole:'OWNER'}];
  for(const context of invalid){
    const guard=verifier({resolveActiveSession:async()=>context});
    await rejectsAuth(()=>guard.verifyAccessToken(token),403,'ESSENTIALS_AUTH_FORBIDDEN');
  }
});

test('every request checks authority afresh; earlier success cannot survive revocation or an outage',async()=>{
  const token=await sign();let calls=0;
  const guard=verifier({resolveActiveSession:async()=>{
    calls++;
    if(calls===1)return active();
    if(calls===2)return {active:false};
    throw Error('backend included secret '+token);
  }});
  await guard.verifyAccessToken(token);
  await rejectsAuth(()=>guard.verifyAccessToken(token),403);
  await rejectsAuth(()=>guard.verifyAccessToken(token),503,'ESSENTIALS_AUTH_UNAVAILABLE');
  assert.equal(calls,3);
});

test('authority timeout aborts the request and never returns stale authentication',async()=>{
  const token=await sign();let signal;
  const guard=verifier({requestTimeoutMs:30,resolveActiveSession:input=>{
    signal=input.signal;
    return new Promise(()=>{});
  }});
  await rejectsAuth(()=>guard.verifyAccessToken(token),503);
  assert.equal(signal.aborted,true);
});

test('key lookup failures and callback errors are sanitized',async()=>{
  const token=await sign();
  for(const options of [
    {verificationKey:async()=>{throw Error(token);}},
    {resolveActiveSession:async()=>{throw Error(token);}}
  ]){
    await assert.rejects(()=>verifier(options).verifyAccessToken(token),error=>{
      assert.equal(error.status,503);
      assert.equal(String(error).includes(token),false);
      assert.equal(JSON.stringify(error).includes(token),false);
      return true;
    });
  }
});

test('authentication cannot complete after its token expired during a fresh lookup',async()=>{
  const token=await sign();let now=NOW;
  const guard=verifier({now:()=>now,resolveActiveSession:async()=>{
    now=(claims().exp+6)*1000;
    return active();
  }});
  await rejectsAuth(()=>guard.verifyAccessToken(token),401);
});

test('factory rejects missing authority, untrusted URLs and ambiguous key sources without network calls',()=>{
  const invalid=[
    {resolveActiveSession:undefined},{clientIds:[]},{clientIds:['bad client']},
    {issuer:'http://auth.example.test/auth/v1'},
    {issuer:'https://user:password@auth.example.test/auth/v1'},
    {resource:resource+'?token=hidden'},{resource:resource+'#fragment'},
    {resource:'https://business.example.test/a/../mcp'},
    {verificationKey:undefined,jwks:'https://other.example.test/auth/v1/.well-known/jwks.json'},
    {verificationKey:undefined,jwks:issuer+'/other-keys'},
    {jwks:issuer+'/.well-known/jwks.json'},
    {requestTimeoutMs:0},{clockToleranceSeconds:61}
  ];
  for(const options of invalid)assert.throws(()=>verifier(options),error=>
    error instanceof EssentialsAuthError&&error.code==='ESSENTIALS_AUTH_CONFIG_INVALID');
  assert.doesNotThrow(()=>verifier({verificationKey:undefined}));
  assert.doesNotThrow(()=>verifier({verificationKey:undefined,jwks:issuer+'/.well-known/jwks.json'}));
});
