const PROJECT=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const PROFILES=new Set(['READ_ONLY','SAFE','STANDARD']);
const fail=code=>{throw Error(code);};

function member(value){
  if(typeof value!=='string'||value.length<8||value.length>512||/[\0\r\n]/.test(value))
    fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
  return value;
}
function project(value){if(typeof value!=='string'||!PROJECT.test(value))fail('BUSINESS_PROJECT_ID_INVALID');return value;}
function fresh(value,projectId){
  if(!value||typeof value!=='object'||Array.isArray(value)||value.projectId!==projectId||value.authorized!==true||
     !PROFILES.has(value.projectProfile)||typeof value.organizationId!=='string'||!value.organizationId||value.organizationId.length>128||
     value.organizationId.trim()!==value.organizationId||/[\x00-\x1f\x7f]/.test(value.organizationId))
    fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
  return {projectId,authorized:true,projectProfile:value.projectProfile,organizationId:value.organizationId};
}
const backendUnavailable=error=>String(error?.message??'')==='BUSINESS_BACKEND_UNAVAILABLE';

export class BusinessProjectAuthorizationCache{
  #inFlight=new Map();
  constructor({loadFresh,ttlMs=300000,maxEntries=256,now=()=>Date.now(),requireFresh=false}={}){
    if(typeof loadFresh!=='function'||!Number.isInteger(ttlMs)||ttlMs<30000||ttlMs>3600000||
       !Number.isInteger(maxEntries)||maxEntries<1||maxEntries>4096||typeof now!=='function'||typeof requireFresh!=='boolean')
      fail('BUSINESS_PROJECT_AUTH_CACHE_CONFIG_INVALID');
    this.loadFresh=loadFresh;this.ttlMs=ttlMs;this.maxEntries=maxEntries;this.now=now;this.cache=new Map();
    this.requireFresh=requireFresh;
  }
  #key(authenticatedMemberKey,projectId){return authenticatedMemberKey+'\0'+projectId;}
  #invalidateKey(key){
    const pending=this.#inFlight.get(key);
    if(pending)pending.generation=Symbol();
    return this.cache.delete(key);
  }
  #prune(nowMs){
    for(const [key,value] of this.cache)if(value.expiresAt<=nowMs)this.cache.delete(key);
    while(this.cache.size>this.maxEntries)this.cache.delete(this.cache.keys().next().value);
  }
  snapshot(){
    const nowMs=this.now();this.#prune(nowMs);
    return [...this.cache.values()].map(x=>({projectId:x.projectId,projectProfile:x.projectProfile,
      organizationId:x.organizationId,expiresAt:x.expiresAt}));
  }
  invalidate({authenticatedMemberKey,projectId}={}){
    authenticatedMemberKey=member(authenticatedMemberKey);projectId=project(projectId);
    return this.#invalidateKey(this.#key(authenticatedMemberKey,projectId));
  }
  async authorize({authenticatedMemberKey,projectId}={}){
    authenticatedMemberKey=member(authenticatedMemberKey);projectId=project(projectId);
    const key=this.#key(authenticatedMemberKey,projectId),nowMs=this.now();this.#prune(nowMs);
    // Retain a generation only while requests are pending. Invalidating an
    // arbitrary cache miss creates no tombstone or unbounded key history.
    let pending=this.#inFlight.get(key);
    if(!pending){pending={generation:Symbol(),count:0};this.#inFlight.set(key,pending);}
    const generation=pending.generation;pending.count++;
    try{
      let loaded;
      try{loaded=await this.loadFresh({authenticatedMemberKey,projectId});}
      catch(error){
        if(!backendUnavailable(error)){this.#invalidateKey(key);throw error;}
        if(pending.generation!==generation)fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
        if(this.requireFresh)throw error;
        const observedAt=this.now();this.#prune(observedAt);
        const cached=this.cache.get(key);
        if(!cached||cached.expiresAt<=observedAt){this.cache.delete(key);fail('BUSINESS_PROJECT_AUTH_LEASE_EXPIRED');}
        return Object.freeze({projectId:cached.projectId,authorized:true,projectProfile:cached.projectProfile,
          organizationId:cached.organizationId,authorizationSource:'CACHED_LEASE',expiresAt:cached.expiresAt});
      }
      let value;
      try{value=fresh(loaded,projectId);}
      catch{this.#invalidateKey(key);fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');}
      // A late allow must neither authorize its caller nor repopulate a cache
      // invalidated by a denial or explicit revoke while this request waited.
      if(pending.generation!==generation)fail('BUSINESS_PROJECT_AUTHORIZATION_DENIED');
      const observedAt=this.now();this.#prune(observedAt);
      const cached=Object.freeze({...value,authorizationSource:'CONTROL_PLANE',expiresAt:nowMs+this.ttlMs});
      if(cached.expiresAt<=observedAt)fail('BUSINESS_PROJECT_AUTH_LEASE_EXPIRED');
      this.cache.delete(key);this.cache.set(key,cached);this.#prune(observedAt);
      return cached;
    }finally{if(--pending.count===0)this.#inFlight.delete(key);}
  }
}
