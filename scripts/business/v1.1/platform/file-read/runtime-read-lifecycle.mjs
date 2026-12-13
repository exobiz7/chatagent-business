import {FILE_READ_METHODS} from './read-contract.mjs';

// A small lifecycle wrapper around a trusted optional read-only bridge.
// It is not registered by the product application and does not initialize
// or replace the existing macOS runtime. It owns no process, transport,
// registry or credential resources. Normal shutdown follows completed reads.
const fail=code=>{throw Error(code);};
const invalid=()=>fail('BUSINESS_FILE_READ_LIFECYCLE_CONFIG_INVALID');
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const configurations=new Set(['CONFIGURED','UNCONFIGURED','UNSUPPORTED']);

export function createReadOnlyRuntimeLifecycle({bridge}={}){
  if(!record(bridge)||typeof bridge.forSession!=='function'||
    typeof bridge.getReadiness!=='function')invalid();
  // Bind the trusted bridge once. Construction does not consult authority
  // or the native helper. The underlying bridge's configuration is fixed.
  const openSession=bridge.forSession.bind(bridge);
  const config=bridge.getReadiness();
  if(!record(config)||!configurations.has(config.state)||config.ready!==false||
    config.productRuntimeReady!==false||config.files?.read!==(config.state==='CONFIGURED')||
    config.files?.write!==false||config.mutations!==false||
    config.credentials!==false||config.remoteDevices!==false)invalid();
  const configurationState=config.state;
  let lifecycle='NEW';

  function getReadiness(){
    return Object.freeze({state:configurationState,lifecycle,ready:false,
      productRuntimeReady:false,
      files:Object.freeze({read:lifecycle==='INITIALIZED'&&configurationState==='CONFIGURED',write:false}),
      mutations:false,credentials:false,remoteDevices:false});
  }
  function assertInitialized(){
    if(lifecycle==='CLOSED')fail('BUSINESS_FILE_READ_LIFECYCLE_CLOSED');
    if(lifecycle!=='INITIALIZED')fail('BUSINESS_FILE_READ_LIFECYCLE_NOT_INITIALIZED');
  }
  async function initialize(){
    if(lifecycle==='CLOSED')fail('BUSINESS_FILE_READ_LIFECYCLE_CLOSED');
    lifecycle='INITIALIZED';
    return getReadiness();
  }
  async function close(){
    // No claim to cancel/drain in-flight helper work. The server owner must
    // stop admission and await outstanding requests before normal close.
    lifecycle='CLOSED';
    return getReadiness();
  }
  function forSession(controlSession,options){
    assertInitialized();
    const session=openSession(controlSession,options);
    if(!record(session)||!record(session.files)||
      FILE_READ_METHODS.some(method=>typeof session.files[method]!=='function'))invalid();
    // Do not expose other methods or the original session, even if the
    // underlying trusted object contains unrelated capabilities.
    const files=Object.freeze(Object.fromEntries(FILE_READ_METHODS.map(method=>{
      const read=session.files[method].bind(session.files);
      return [method,async args=>{
        assertInitialized(); // also applies to already-issued session methods
        return await read(args);
      }];
    })));
    return Object.freeze({files});
  }
  return Object.freeze({initialize,close,forSession,getReadiness});
}
