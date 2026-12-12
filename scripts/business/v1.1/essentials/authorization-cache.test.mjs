import assert from 'node:assert/strict';
import test from 'node:test';
import {BusinessProjectAuthorizationCache} from '../runtime/business-project-authorization-cache.mjs';

const request={authenticatedMemberKey:'test-member-alpha',projectId:'test-project'};
const allow=(profile='STANDARD',projectId=request.projectId)=>({
  projectId,authorized:true,projectProfile:profile,organizationId:'test-org'
});
const denied={message:'BUSINESS_PROJECT_AUTHORIZATION_DENIED'};
const unavailable={message:'BUSINESS_BACKEND_UNAVAILABLE'};
const expired={message:'BUSINESS_PROJECT_AUTH_LEASE_EXPIRED'};
const outage=()=>{throw Error(unavailable.message);};
const deferred=()=>{
  let resolve,reject;
  const promise=new Promise((ok,fail)=>{resolve=ok;reject=fail;});
  return {promise,resolve,reject};
};

test('explicit denial or other authority error discards an earlier allow before outage',async()=>{
  for(const code of [denied.message,'BUSINESS_MEMBER_DISABLED','AUTH_TOKEN_REJECTED']){
    let mode='allow';
    const cache=new BusinessProjectAuthorizationCache({loadFresh:async()=>{
      if(mode==='deny')throw Error(code);
      if(mode==='offline')return outage();
      return allow();
    }});
    assert.equal((await cache.authorize(request)).authorizationSource,'CONTROL_PLANE');
    mode='deny';await assert.rejects(()=>cache.authorize(request),{message:code});
    assert.deepEqual(cache.snapshot(),[]);
    mode='offline';await assert.rejects(()=>cache.authorize(request),expired);
  }
});

test('malformed successful responses are denials and cannot leave cached authority',async()=>{
  const malformed=[null,[],{},allow('ADMIN'),{...allow(),authorized:false},
    {...allow(),projectId:'another-project'},{...allow(),organizationId:' '},
    {...allow(),organizationId:'test\norg'}];
  for(const result of malformed){
    let mode='allow';
    const cache=new BusinessProjectAuthorizationCache({loadFresh:async()=>{
      if(mode==='malformed')return result;
      if(mode==='offline')return outage();
      return allow();
    }});
    await cache.authorize(request);mode='malformed';
    await assert.rejects(()=>cache.authorize(request),denied);
    assert.deepEqual(cache.snapshot(),[]);
    mode='offline';await assert.rejects(()=>cache.authorize(request),expired);
  }
});

test('an in-flight allow cannot authorize or refill the cache after a denial',async()=>{
  const pending=deferred();let mode='allow';
  const cache=new BusinessProjectAuthorizationCache({loadFresh:async()=>{
    if(mode==='pending')return pending.promise;
    if(mode==='deny')throw Error(denied.message);
    if(mode==='offline')return outage();
    return allow();
  }});
  await cache.authorize(request);mode='pending';
  const oldAllow=cache.authorize(request),rejected=assert.rejects(oldAllow,denied);
  mode='deny';await assert.rejects(()=>cache.authorize(request),denied);
  pending.resolve(allow());await rejected;
  assert.deepEqual(cache.snapshot(),[]);
  mode='offline';await assert.rejects(()=>cache.authorize(request),expired);
});

test('explicit invalidation fences an in-flight allow even when no cache entry exists',async()=>{
  const pending=deferred();let mode='pending';
  const cache=new BusinessProjectAuthorizationCache({loadFresh:async()=>mode==='pending'?pending.promise:allow('SAFE')});
  const oldAllow=cache.authorize(request),rejected=assert.rejects(oldAllow,denied);
  assert.equal(cache.invalidate(request),false);
  pending.resolve(allow());await rejected;
  assert.deepEqual(cache.snapshot(),[]);
  mode='allow';assert.equal((await cache.authorize(request)).projectProfile,'SAFE');
});

test('a stale allow cannot replace a new fresh grant issued after denial',async()=>{
  const pending=deferred();let mode='pending';
  const cache=new BusinessProjectAuthorizationCache({loadFresh:async()=>{
    if(mode==='pending')return pending.promise;
    if(mode==='deny')throw Error(denied.message);
    if(mode==='offline')return outage();
    return allow('READ_ONLY');
  }});
  const oldAllow=cache.authorize(request),rejected=assert.rejects(oldAllow,denied);
  mode='deny';await assert.rejects(()=>cache.authorize(request),denied);
  mode='new';await cache.authorize(request);
  pending.resolve(allow('STANDARD'));await rejected;
  mode='offline';const retained=await cache.authorize(request);
  assert.equal(retained.authorizationSource,'CACHED_LEASE');
  assert.equal(retained.projectProfile,'READ_ONLY');
});

test('Essentials requireFresh never returns cached authority during an outage',async()=>{
  let offline=false;
  const cache=new BusinessProjectAuthorizationCache({requireFresh:true,loadFresh:async()=>offline?outage():allow()});
  await cache.authorize(request);assert.equal(cache.snapshot().length,1);
  offline=true;await assert.rejects(()=>cache.authorize(request),unavailable);
});

test('requireFresh configuration accepts booleans only',()=>{
  for(const requireFresh of [null,0,1,'true','false',[],{}]){
    assert.throws(()=>new BusinessProjectAuthorizationCache({requireFresh,loadFresh:async()=>allow()}),
      {message:'BUSINESS_PROJECT_AUTH_CACHE_CONFIG_INVALID'});
  }
  for(const requireFresh of [true,false]){
    assert.doesNotThrow(()=>new BusinessProjectAuthorizationCache({requireFresh,loadFresh:async()=>allow()}));
  }
});

test('legacy outage cache retains its original TTL and expires while a load is pending',async()=>{
  let now=1000,mode='allow';const pending=deferred();
  const cache=new BusinessProjectAuthorizationCache({ttlMs:30000,now:()=>now,loadFresh:async()=>{
    if(mode==='pending')return pending.promise;
    if(mode==='offline')return outage();
    return allow();
  }});
  const initial=await cache.authorize(request);
  mode='offline';now=2000;
  const cached=await cache.authorize(request);
  assert.equal(cached.authorizationSource,'CACHED_LEASE');
  assert.equal(cached.expiresAt,initial.expiresAt);
  mode='pending';const lateOutage=cache.authorize(request),rejected=assert.rejects(lateOutage,expired);
  now=initial.expiresAt;pending.reject(Error(unavailable.message));await rejected;
  assert.deepEqual(cache.snapshot(),[]);
});

test('a load taking longer than the lease cannot publish an already expired allow',async()=>{
  let now=1000;const pending=deferred();
  const cache=new BusinessProjectAuthorizationCache({ttlMs:30000,now:()=>now,loadFresh:()=>pending.promise});
  const result=cache.authorize(request),rejected=assert.rejects(result,expired);
  now+=30000;pending.resolve(allow());await rejected;
  assert.deepEqual(cache.snapshot(),[]);
});

test('denial invalidates only the corresponding member and project',async()=>{
  const other={...request,authenticatedMemberKey:'test-member-bravo'};
  let mode='allow';
  const cache=new BusinessProjectAuthorizationCache({loadFresh:async({authenticatedMemberKey})=>{
    if(mode==='deny'&&authenticatedMemberKey===request.authenticatedMemberKey)throw Error(denied.message);
    if(mode==='offline')return outage();
    return allow();
  }});
  await cache.authorize(request);await cache.authorize(other);
  mode='deny';await assert.rejects(()=>cache.authorize(request),denied);
  mode='offline';await assert.rejects(()=>cache.authorize(request),expired);
  assert.equal((await cache.authorize(other)).authorizationSource,'CACHED_LEASE');
});
