import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';

// Fixed test-process mocks only. Never create a real HTTP server, socket,
// authentication session, dispatcher, runtime, or native process.
test('listener close rejection attempts existing runtime cleanup once and preserves the original error',async t=>{
  const events=[];
  const unexpected=()=>assert.fail('Unexpected real effect or request boundary');
  const listenerError=new Error('SYNTHETIC_LISTENER_CLOSE_FAILURE');
  const address=Object.freeze({address:'127.0.0.1',family:'IPv4',port:31872});
  const listener=new EventEmitter();
  let finishClose;
  listener.listen=(port,host)=>{
    assert.equal(port,address.port);assert.equal(host,address.address);
    events.push('fake-listen');listener.emit('listening');return listener;
  };
  listener.address=()=>address;
  listener.close=callback=>{
    assert.equal(typeof callback,'function');
    assert.equal(finishClose,undefined);
    events.push('listener-close');finishClose=callback;return listener;
  };
  listener.closeIdleConnections=()=>{events.push('idle-close');};
  const fakeCreateServer=(options,handler)=>{
    assert.equal(options.maxHeaderSize,24576);
    assert.equal(typeof handler,'function');
    events.push('fake-create');return listener; // handler never invoked
  };
  // Node's test mock defines named exports on this test-only default object.
  const fakeHttp={createServer:fakeCreateServer};
  const Forbidden=class{constructor(){unexpected();}};
  const fixed=(specifier,exports)=>t.mock.module(specifier,{cache:true,exports});
  fixed('node:http',{default:fakeHttp,createServer:fakeCreateServer});
  fixed('@modelcontextprotocol/sdk/server/mcp.js',{McpServer:Forbidden});
  fixed('@modelcontextprotocol/sdk/server/streamableHttp.js',{StreamableHTTPServerTransport:Forbidden});
  fixed('@modelcontextprotocol/sdk/types.js',{ListToolsRequestSchema:Object.freeze({})});
  fixed(new URL('./tool-catalog.mjs',import.meta.url).href,
    {essentialsTools:Object.freeze([]),essentialsWireTools:unexpected});
  fixed(new URL('./dispatch.mjs',import.meta.url).href,
    {createEssentialsDispatcher:unexpected,safeToolFailure:unexpected});
  t.mock.method(globalThis,'fetch',unexpected);
  // Verify the exact transport substitution before importing the factory.
  assert.equal((await import('node:http')).default,fakeHttp);
  const {createEssentialsMcpServer}=await import('./mcp-server.mjs');
  const runtime=Object.freeze({
    async initialize(){events.push('fake-runtime-initialize');},
    async close(){events.push('runtime-close');},
    forSession:unexpected,getReadiness:()=>Object.freeze({ready:false,productRuntimeReady:false})
  });
  const app=createEssentialsMcpServer({
    issuer:'https://synthetic.example.test/auth/v1',
    resource:'https://synthetic.example.test/mcp',
    instanceId:'88000000-0000-4000-8000-000000000001',
    verifier:Object.freeze({verifyAccessToken:unexpected}),
    controlPlane:Object.freeze({forSession:unexpected}),
    localRuntime:runtime,port:address.port
  });
  assert.equal(app.server,listener);
  assert.deepEqual(await app.listen(),address); // fake bind only
  const first=app.close();
  const rejected=assert.rejects(first,error=>error===listenerError);
  assert.deepEqual(events,['fake-create','fake-listen','fake-runtime-initialize','listener-close','idle-close']);
  assert.equal(await app.close(),undefined); // preserve repeat while first close pending
  finishClose(listenerError);
  await rejected;
  assert.equal(await app.close(),undefined); // preserve repeat after first rejection
  assert.deepEqual(events,['fake-create','fake-listen','fake-runtime-initialize','listener-close','idle-close','runtime-close']);
});
