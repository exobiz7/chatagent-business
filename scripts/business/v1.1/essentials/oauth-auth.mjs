import {createRemoteJWKSet, jwtVerify, errors} from 'jose';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT=/^[\x21-\x7e]{1,256}$/;
const SLUG=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const ROLES=new Set(['ADMIN','PM','MEMBER']);
const MAX_TOKEN_LENGTH=16384;
const REQUIRED_CLAIMS=['iss','aud','exp','iat','sub','session_id','client_id','role','is_anonymous'];

export class EssentialsAuthError extends Error {
  constructor(code,status){
    super(code);
    this.name='EssentialsAuthError';
    this.code=code;
    this.status=status;
  }
}
const fail=(code,status)=>{throw new EssentialsAuthError(code,status);};
const configError=()=>fail('ESSENTIALS_AUTH_CONFIG_INVALID',500);
const invalidToken=()=>fail('ESSENTIALS_AUTH_INVALID_TOKEN',401);
const unavailable=()=>new EssentialsAuthError('ESSENTIALS_AUTH_UNAVAILABLE',503);

function trustedUrl(value){
  if(typeof value!=='string'||value.length>2048||/[\s\\?#]/.test(value))configError();
  let url;
  try{url=new URL(value);}catch{configError();}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
    (url.href!==value&&!(url.pathname==='/'&&url.href===value+'/')))configError();
  return url;
}

async function bounded(operation,timeoutMs){
  const controller=new AbortController();
  let timer;
  try{
    return await Promise.race([
      Promise.resolve().then(()=>operation(controller.signal)),
      new Promise((_,reject)=>{
        timer=setTimeout(()=>{
          controller.abort();
          reject(unavailable());
        },timeoutMs);
      })
    ]);
  }finally{clearTimeout(timer);}
}

/**
 * Exact-resource OAuth verifier. No access/refresh token is returned or cached.
 * resolveActiveSession must perform a fresh authenticated lookup on every call.
 * Its input contains the bearer only for the fixed, trusted same-project RPC.
 * The returned context is suitable for request authInfo; its token field is
 * intentionally absent. Downstream code keeps the bearer in a private closure.
 */
export function createEssentialsTokenVerifier({
  issuer,resource,clientIds,resolveActiveSession,verificationKey,jwks,
  requestTimeoutMs=5000,clockToleranceSeconds=5,now=()=>Date.now()
}={}){
  const issuerUrl=trustedUrl(issuer);
  trustedUrl(resource);
  if(!Array.isArray(clientIds)||clientIds.length<1||clientIds.length>64||
    clientIds.some(value=>typeof value!=='string'||!CLIENT.test(value))||
    typeof resolveActiveSession!=='function'||typeof now!=='function'||
    !Number.isInteger(requestTimeoutMs)||requestTimeoutMs<10||requestTimeoutMs>30000||
    !Number.isInteger(clockToleranceSeconds)||clockToleranceSeconds<0||clockToleranceSeconds>60)
    configError();
  const clients=new Set(clientIds);
  const jwksUrl=new URL(issuer.replace(/\/$/,'')+'/.well-known/jwks.json');
  if(jwks!==undefined){
    const configured=trustedUrl(jwks instanceof URL?jwks.href:jwks);
    if(configured.origin!==issuerUrl.origin||configured.href!==jwksUrl.href)configError();
  }
  if(verificationKey!==undefined&&
    (jwks!==undefined||!(typeof verificationKey==='function'||
      (verificationKey!==null&&typeof verificationKey==='object'&&verificationKey.type==='public'))))
    configError();
  // The key URL comes only from trusted configuration; token jku/x5u are unused.
  const key=verificationKey??createRemoteJWKSet(jwksUrl,{
    timeoutDuration:requestTimeoutMs,cooldownDuration:30000,cacheMaxAge:600000
  });
  const currentDate=()=>{
    let milliseconds;
    try{milliseconds=now();}catch{throw unavailable();}
    if(!Number.isSafeInteger(milliseconds))throw unavailable();
    const date=new Date(milliseconds);
    if(!Number.isFinite(date.getTime()))throw unavailable();
    return date;
  };

  return Object.freeze({
    async verifyAccessToken(token){
      if(typeof token!=='string'||token.length>MAX_TOKEN_LENGTH||
        !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))invalidToken();
      let payload;
      try{
        ({payload}=await bounded(()=>jwtVerify(token,key,{
          issuer,audience:resource,algorithms:['RS256','ES256'],
          requiredClaims:REQUIRED_CLAIMS,clockTolerance:clockToleranceSeconds,
          currentDate:currentDate()
        }),requestTimeoutMs));
      }catch(error){
        if(error instanceof errors.JOSEError&&error.code!=='ERR_JWKS_TIMEOUT')invalidToken();
        throw unavailable();
      }
      const seconds=Math.floor(currentDate().getTime()/1000);
      if(payload.aud!==resource||!clients.has(payload.client_id)||
        typeof payload.sub!=='string'||!UUID.test(payload.sub)||
        typeof payload.session_id!=='string'||!UUID.test(payload.session_id)||
        payload.role!=='authenticated'||payload.is_anonymous!==false||
        !Number.isSafeInteger(payload.exp)||!Number.isSafeInteger(payload.iat)||
        payload.exp<=payload.iat||payload.iat>seconds+clockToleranceSeconds)invalidToken();

      let context;
      try{
        context=await bounded(signal=>resolveActiveSession({
          accessToken:token,subject:payload.sub,sessionId:payload.session_id,
          clientId:payload.client_id,signal
        }),requestTimeoutMs);
      }catch{throw unavailable();}
      if(!context||typeof context!=='object'||Array.isArray(context)||context.active!==true||
        context.subject!==payload.sub||context.sessionId!==payload.session_id||
        context.clientId!==payload.client_id||typeof context.organizationId!=='string'||
        !UUID.test(context.organizationId)||typeof context.organizationSlug!=='string'||
        !SLUG.test(context.organizationSlug)||!ROLES.has(context.memberRole))
        fail('ESSENTIALS_AUTH_FORBIDDEN',403);
      // A slow authority lookup cannot publish a token that expired meanwhile.
      if(Math.floor(currentDate().getTime()/1000)>=payload.exp+clockToleranceSeconds)invalidToken();

      return Object.freeze({
        clientId:payload.client_id,scopes:Object.freeze([]),expiresAt:payload.exp,
        resource:new URL(resource),
        extra:Object.freeze({
          subject:payload.sub,sessionId:payload.session_id,
          organizationId:context.organizationId,organizationSlug:context.organizationSlug,
          memberRole:context.memberRole
        })
      });
    }
  });
}
