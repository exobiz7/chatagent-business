import {posix,win32} from 'node:path';

const PLATFORM_BY_NODE=Object.freeze({darwin:'macos',win32:'windows',linux:'linux'});
const PLATFORMS=new Set(Object.values(PLATFORM_BY_NODE));
const ARCHITECTURES=new Set(['x64','arm64']);
const WINDOWS_DEVICE=/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3]|CONIN\$|CONOUT\$)(?:\.|$)/i;
const fail=code=>{throw Error(code);};

// Platform metadata only: this does not attest that any OS adapter is installed,
// that local storage is protected, or that the runtime is ready to execute work.
export function getRuntimePlatform({nodePlatform=process.platform,arch=process.arch}={}){
  if(!Object.hasOwn(PLATFORM_BY_NODE,nodePlatform))fail('BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED');
  if(!ARCHITECTURES.has(arch))fail('BUSINESS_RUNTIME_ARCH_UNSUPPORTED');
  return Object.freeze({platform:PLATFORM_BY_NODE[nodePlatform],arch});
}

// Validate the shape of an already-approved node-local mapping without resolving,
// translating, or accessing it on the gateway's OS. This is NOT filesystem safety,
// canonicalization, ACL, symlink, junction/reparse-point, or ownership validation.
// The destination node must perform those checks before any local effect.
// Legacy mappings without platform metadata remain POSIX-only. Windows mappings
// require an explicit trusted platform discriminator; MCP arguments cannot set it.
export function assertNodeLocalPathShape(value,{platform}={}){
  if(platform!==undefined&&!PLATFORMS.has(platform))fail('BUSINESS_RUNTIME_PLATFORM_UNSUPPORTED');
  if(typeof value!=='string'||value.length===0||value.length>4096||/[\x00-\x1f\x7f]/.test(value))
    fail('BUSINESS_RUNTIME_PATH_INVALID');

  if(platform==='windows'){
    // Only fully qualified local drive paths. UNC and Win32 device namespaces,
    // drive-relative paths, root-relative paths, and root-only mappings are denied.
    if(!/^[A-Za-z]:[\\/]/.test(value)||!win32.isAbsolute(value))fail('BUSINESS_RUNTIME_PATH_INVALID');
    const parts=value.slice(3).split(/[\\/]/);
    if(parts.some(part=>!part||part==='.'||part==='..'||/[<>:"|?*]/.test(part)||
        /[. ]$/.test(part)||WINDOWS_DEVICE.test(part)))
      fail('BUSINESS_RUNTIME_PATH_INVALID');
  }else{
    if(!posix.isAbsolute(value)||value==='/'||value.startsWith('//'))fail('BUSINESS_RUNTIME_PATH_INVALID');
    const parts=value.slice(1).split('/');
    if(parts.some(part=>!part||part==='.'||part==='..'))fail('BUSINESS_RUNTIME_PATH_INVALID');
  }
  return value;
}
