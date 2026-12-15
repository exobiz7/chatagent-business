import {isAbsolute} from 'node:path';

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

