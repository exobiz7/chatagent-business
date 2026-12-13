import http from 'node:http';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {ListToolsRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {essentialsTools,essentialsWireTools} from './tool-catalog.mjs';
import {createEssentialsDispatcher,safeToolFailure} from './dispatch.mjs';
import {createRuntimeHealth,ESSENTIALS_RUNTIME_VERSION} from '../runtime/runtime-health.mjs';

export const ESSENTIALS_HTTP_LIMITS=Object.freeze({
  bodyBytes:2*1024*1024,toolInputElements:4096,jsonDepth:32,
  bodyTimeoutMs:10000,concurrentRequests:32,
  rejectedBodyDrainBytes:4*1024*1024,rejectedBodyDrainTimeoutMs:1000
});
const fail=code=>{throw Error(code);};
const result=value=>({content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value});
const json=(res,status,body,headers={})=>{
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store',
    'x-content-type-options':'nosniff',...headers});
  res.end(JSON.stringify(body));
};
const rejectBody=async(res,status,error,req)=>{
  if(res.destroyed)return;
  // Drain a bounded tail before completing the rejection. Ending a Connection:
  // close response during upload can reset Windows sockets before 413 is read.
  // Discard only within a byte/time budget; never buffer or parse rejected data.
  await new Promise(resolve=>{
    if(req.readableEnded||req.destroyed)return resolve();
    let bytes=0,done=false;
    const finish=()=>{
      if(done)return;done=true;clearTimeout(timer);
      req.off('data',onData);req.off('end',finish);req.off('close',finish);
      req.off('error',finish);res.off('close',finish);
      req.pause();resolve();
    };
    const onData=chunk=>{
      bytes+=chunk.length;
      if(bytes>=ESSENTIALS_HTTP_LIMITS.rejectedBodyDrainBytes)finish();
    };
    const timer=setTimeout(finish,ESSENTIALS_HTTP_LIMITS.rejectedBodyDrainTimeoutMs);
    timer.unref();
    req.on('data',onData);req.once('end',finish);req.once('close',finish);
    req.once('error',finish);res.once('close',finish);req.resume();
  });
  if(!res.destroyed&&!res.writableEnded)json(res,status,{error},{connection:'close'});
};
function trustedUrl(value){
  let url;try{url=new URL(value);}catch{fail('BUSINESS_SERVER_CONFIG_INVALID');}
  if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search||url.href!==value)
    fail('BUSINESS_SERVER_CONFIG_INVALID');
  return url;
}
function bearer(req){
  let count=0;
  for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()==='authorization')count++;
  const value=req.headers.authorization;
  if(count!==1||typeof value!=='string'||value.length>16391)return null;
  return /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(value)?.[1]??null;
}
function readBody(req,limits){
  return new Promise((resolve,reject)=>{
    const chunks=[];let size=0;
    const finish=(error,value)=>{
      clearTimeout(timer);
      req.off('data',onData);req.off('end',onEnd);req.off('error',onError);req.off('aborted',onAbort);
      if(error){req.pause();reject(error);}else resolve(value);
    };
    const onError=()=>finish(Error('BUSINESS_BODY_INVALID'));
    const onAbort=()=>finish(Error('BUSINESS_BODY_INVALID'));
    const onData=chunk=>{
      size+=chunk.length;
      if(size>limits.bodyBytes)return finish(Error('BUSINESS_BODY_LIMIT'));
      chunks.push(chunk);
    };
    const onEnd=()=>{
      try{
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size));
        finish(null,JSON.parse(raw));
      }catch{finish(Error('BUSINESS_BODY_INVALID'));}
    };
    const timer=setTimeout(()=>finish(Error('BUSINESS_BODY_TIMEOUT')),limits.bodyTimeoutMs);
    timer.unref();
    req.on('data',onData);req.once('end',onEnd);req.once('error',onError);req.once('aborted',onAbort);
  });
}
function assertBoundedRpc(body,limits){
  if(!body||typeof body!=='object'||Array.isArray(body)||body.jsonrpc!=='2.0')fail('BUSINESS_RPC_INVALID');
  const pending=[{value:body,depth:0}];let elements=1;
  while(pending.length){
    const {value,depth}=pending.pop();
    if(depth>limits.jsonDepth)fail('BUSINESS_INPUT_LIMIT');
    if(value&&typeof value==='object')for(const key in value){
      if(!Object.hasOwn(value,key))continue;
      if(++elements>limits.toolInputElements)fail('BUSINESS_INPUT_LIMIT');
      pending.push({value:value[key],depth:depth+1});
    }
  }
}

function createRequestMcp({control,runtime,readiness}){
  const dispatch=createEssentialsDispatcher({control,runtime});
  const mcp=new McpServer({name:'chatagent-business',version:ESSENTIALS_RUNTIME_VERSION},
    {maxToolInputElements:ESSENTIALS_HTTP_LIMITS.toolInputElements});
  for(const tool of essentialsTools){
    const config={title:tool.title,description:tool.description,inputSchema:tool.inputSchema,
      annotations:tool.annotations,_meta:tool._meta,...(tool.outputSchema?{outputSchema:tool.outputSchema}:{})};
    mcp.registerTool(tool.name,config,async args=>{
      try{
        const value=await dispatch(tool.name,args);
        if(tool.name==='business_get_status')return result({...value,mode:'ESSENTIALS',
          toolCount:essentialsTools.length,localRuntime:readiness()});
        return result(value);
      }catch(error){return {...result(safeToolFailure(error)),isError:true};}
    });
  }
  mcp.server.setRequestHandler(ListToolsRequestSchema,()=>({tools:essentialsWireTools()}));
  return mcp;
}

// Loopback only. A configured outbound HTTPS tunnel/proxy may expose /mcp;
// incoming identity is always verified here, never inferred from that tunnel.
export function createEssentialsMcpServer({
  issuer,resource,instanceId,verifier,controlPlane,localRuntime=null,
  port=0,allowedOrigins=[]
}={}){
  const resourceUrl=trustedUrl(resource),issuerUrl=trustedUrl(issuer);
  if(resourceUrl.pathname!=='/mcp'||!Number.isInteger(port)||port<0||port>65535||
    typeof verifier?.verifyAccessToken!=='function'||typeof controlPlane?.forSession!=='function'||
    !Array.isArray(allowedOrigins)||allowedOrigins.length>8)
    fail('BUSINESS_SERVER_CONFIG_INVALID');
  createRuntimeHealth({instanceId,ready:false});
  const origins=new Set([resourceUrl.origin]);
  for(const origin of allowedOrigins){
    const parsed=trustedUrl(origin+'/');
    if(parsed.origin!==origin)fail('BUSINESS_SERVER_CONFIG_INVALID');
    origins.add(origin);
  }
  if(localRuntime&&['initialize','close','forSession','getReadiness'].some(key=>typeof localRuntime[key]!=='function'))
    fail('BUSINESS_SERVER_CONFIG_INVALID');
  const metadataUrl=resourceUrl.origin+'/.well-known/oauth-protected-resource/mcp';
  const challenge=`Bearer resource_metadata="${metadataUrl}"`;
  const limits=ESSENTIALS_HTTP_LIMITS;
  let inFlight=0,listening=false,starting=false,bound=false,closed=false;
  const readiness=()=>localRuntime?.getReadiness()??{
    ready:false,state:'LOCAL_RUNTIME_NOT_CONFIGURED',
    capabilities:{mapping:false,files:false,isolatedProcesses:false}
  };
  const server=http.createServer({maxHeaderSize:24576,requestTimeout:15000,headersTimeout:12000},async(req,res)=>{
    const address=server.address();
    const hosts=new Set([resourceUrl.host,`127.0.0.1:${address?.port}`,`localhost:${address?.port}`]);
    if(!hosts.has(req.headers.host))return json(res,403,{error:'BUSINESS_HOST_DENIED'});
    const origin=req.headers.origin;
    if(origin!==undefined&&(typeof origin!=='string'||!origins.has(origin)))return json(res,403,{error:'BUSINESS_ORIGIN_DENIED'});
    if(origin){res.setHeader('access-control-allow-origin',origin);res.setHeader('vary','Origin');}
    if(req.method==='OPTIONS'&&req.url==='/mcp'){
      res.writeHead(204,{'access-control-allow-methods':'POST',
        'access-control-allow-headers':'authorization,content-type,mcp-protocol-version',
        'cache-control':'no-store'});return res.end();
    }
    if(req.method==='GET'&&['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp'].includes(req.url))
      return json(res,200,{resource:resourceUrl.href,authorization_servers:[issuerUrl.href],
        scopes_supported:['openid','email','profile'],bearer_methods_supported:['header']});
    if(req.method==='GET'&&req.url==='/healthz')
      return json(res,200,createRuntimeHealth({instanceId,ready:readiness().ready===true&&!closed}));
    if(req.url!=='/mcp')return json(res,404,{error:'NOT_FOUND'});
    if(req.method!=='POST')return json(res,405,{error:'METHOD_NOT_ALLOWED'},{allow:'POST'});
    if(inFlight>=limits.concurrentRequests||closed||!listening)return json(res,503,{error:'BUSINESS_SERVER_BUSY'});
    inFlight++;
    let mcp;
    try{
      // Authentication completes before reading/parsing the attacker-controlled body.
      const token=bearer(req);
      if(!token)return json(res,401,{error:'BUSINESS_AUTH_REQUIRED'},{'www-authenticate':challenge});
      let auth;
      try{
        auth=await verifier.verifyAccessToken(token);
        if(auth?.resource?.href!==resourceUrl.href)fail('BUSINESS_AUTH_RESOURCE_INVALID');
      }catch(error){
        const status=[401,403,503].includes(error?.status)?error.status:401;
        return json(res,status,{error:status===503?'BUSINESS_AUTH_UNAVAILABLE':'BUSINESS_AUTH_DENIED'},
          {'www-authenticate':challenge});
      }
      if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'')||
        (req.headers['content-encoding']??'identity')!=='identity')
        return await rejectBody(res,415,'BUSINESS_CONTENT_TYPE_INVALID',req);
      const length=req.headers['content-length'];
      if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>limits.bodyBytes))
        return await rejectBody(res,413,'BUSINESS_BODY_LIMIT',req);
      let body;
      try{body=await readBody(req,limits);assertBoundedRpc(body,limits);}
      catch(error){
        const code=String(error?.message);
        return await rejectBody(res,code==='BUSINESS_BODY_TIMEOUT'?408:code==='BUSINESS_BODY_LIMIT'?413:400,
          /^BUSINESS_[A-Z_]+$/.test(code)?code:'BUSINESS_BODY_INVALID',req);
      }
      const control=controlPlane.forSession(auth,token);
      const runtime=localRuntime?.forSession(control,{authenticatedMemberKey:control.authenticatedMemberKey})??null;
      mcp=createRequestMcp({control,runtime,readiness});
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true,
        maxRequestBodySize:limits.bodyBytes});
      await mcp.connect(transport);
      await transport.handleRequest(req,res,body);
    }catch(error){
      if(!res.headersSent&&error?.message==='BUSINESS_AUTH_REQUIRED')
        json(res,401,{error:'BUSINESS_AUTH_DENIED'},{'www-authenticate':challenge});
      else if(!res.headersSent)json(res,500,{error:'BUSINESS_REQUEST_FAILED'});
      else if(!res.writableEnded)res.end();
    }finally{
      if(mcp)try{await mcp.close();}catch{}
      inFlight--;
    }
  });
  server.maxHeadersCount=64;
  server.maxConnections=64;
  return Object.freeze({
    server,
    async listen(){
      if(starting||listening||closed)fail('BUSINESS_SERVER_STATE_INVALID');
      starting=true;
      try{
        // Claim the configured endpoint before initializing the owned container
        // plane. A duplicate process cannot clean up the running instance's jobs.
        await new Promise((resolve,reject)=>{
          const error=e=>{server.off('listening',started);reject(e);};
          const started=()=>{server.off('error',error);resolve();};
          server.once('error',error);server.once('listening',started);server.listen(port,'127.0.0.1');
        });
        bound=true;
        if(localRuntime)await localRuntime.initialize();
        listening=true;return server.address();
      }catch(error){
        if(bound){await new Promise(resolve=>server.close(resolve));bound=false;}
        throw error;
      }finally{starting=false;}
    },
    async close(){
      if(closed)return;closed=true;
      try{
        if(bound){
          const stopped=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
          server.closeIdleConnections();await stopped;
        }
      }catch(error){
        // Attempt existing runtime cleanup once; preserve the primary listener failure.
        if(localRuntime)try{await localRuntime.close();}catch{}
        throw error;
      }
      if(localRuntime)await localRuntime.close();
    }
  });
}
