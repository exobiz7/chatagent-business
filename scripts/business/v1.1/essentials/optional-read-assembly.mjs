// Independent assembly seam for the optional local read provider.
// The application assembles this dormant component; the server does not own it yet.
// No config file, identity state, helper or network is opened here.
import {isAbsolute} from 'node:path';
import {createReadOnlyRuntimeBridge} from '../platform/file-read/runtime-read-bridge.mjs';
import {createReadOnlyRuntimeLifecycle} from '../platform/file-read/runtime-read-lifecycle.mjs';

const invalid=()=>{throw Error('BUSINESS_OPTIONAL_READ_CONFIG_INVALID');};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

// Trusted bootstrap configuration only, not MCP input. Undefined means
// absent. Null, partial settings and additional keys are not defaults.
export function parseOptionalReadProviderConfig(value){
  if(value===undefined)return undefined;
  if(!record(value)||Reflect.ownKeys(value).length!==2||
    !Object.hasOwn(value,'binary')||!Object.hasOwn(value,'expectedBinarySha256'))
    invalid();
  const {binary,expectedBinarySha256}=value;
  if(typeof binary!=='string'||!isAbsolute(binary)||binary.length>4096||
    /[\x00-\x1f\x7f]/.test(binary)||typeof expectedBinarySha256!=='string'||
    !/^[a-f0-9]{64}$/.test(expectedBinarySha256))invalid();
  return Object.freeze({binary,expectedBinarySha256});
}

// Keep the existing local runtime by identity. The separate readProvider
// slot is a candidate component, not a replacement runtime/session.
// The caller owns trusted identity and registry construction; they are
// neither created nor resolved here. No provider is initialized, and no
// routing, capability merging, fallback or server readiness is introduced.
export function assembleOptionalReadProvider({localRuntime=null,readProviderConfig,
  nodeIdentity,workspaceRegistry}={}){
  const helperConfig=parseOptionalReadProviderConfig(readProviderConfig);
  let readProvider=null;
  if(helperConfig!==undefined){
    const bridge=createReadOnlyRuntimeBridge({nodeIdentity,workspaceRegistry,helperConfig});
    readProvider=createReadOnlyRuntimeLifecycle({bridge});
  }
  return Object.freeze({localRuntime,readProvider,productRuntimeReady:false});
}
