// Independent assembly seam for the optional local read provider.
// The application assembles this dormant component; the server does not own it yet.
// No config file, identity state, helper or network is opened here.
import {parseOptionalReadProviderConfig} from './optional-read-config.mjs';
export {parseOptionalReadProviderConfig};
import {createReadOnlyRuntimeBridge} from '../platform/file-read/runtime-read-bridge.mjs';
import {createReadOnlyRuntimeLifecycle} from '../platform/file-read/runtime-read-lifecycle.mjs';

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
