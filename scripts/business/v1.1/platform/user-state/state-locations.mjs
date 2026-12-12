import {posix,win32} from 'node:path';
import {assertNodeLocalPathShape} from '../runtime-platform.mjs';

const PLATFORMS=new Set(['macos','windows','linux']);
const KEYS=new Set(['platform','homeDirectory','environment','knownFolders']);
const PRODUCT='chatagent-business';
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=code=>{throw Error(code);};

function localPath(value,platform){
  if(typeof value!=='string')fail('BUSINESS_STATE_LOCATION_INVALID');
  // A trailing directory separator has no semantic significance here. Do not
  // resolve relative paths, dot components or an OS path using the host OS.
  const path=value.replace(platform==='windows'?/[\\/]+$/:/\/+$/,'');
  try{assertNodeLocalPathShape(path,{platform});}
  catch{fail('BUSINESS_STATE_LOCATION_INVALID');}
  return path;
}

function xdgBase(value,homeDirectory,suffix){
  if(value!==undefined&&typeof value!=='string')fail('BUSINESS_STATE_LOCATION_CONFIG_INVALID');
  if(typeof value==='string'&&value!==''&&posix.isAbsolute(value))return localPath(value,'linux');
  // XDG requires relative values to be ignored, just like an unset/empty
  // variable. The supplied home is trusted data; process.env is never changed.
  return localPath(posix.join(localPath(homeDirectory,'linux'),...suffix),'linux');
}

// Pure directory-layout contract. Windows/macOS bases must be supplied by a
// trusted caller using the documented OS lookup (or explicitly synthetic test
// data). No lookup, filesystem access, creation or readiness attestation occurs.
export function resolveProductStateLocations(config={}){
  if(!record(config)||Object.keys(config).some(key=>!KEYS.has(key)))
    fail('BUSINESS_STATE_LOCATION_CONFIG_INVALID');
  const {platform,homeDirectory,environment={},knownFolders={}}=config;
  if(!PLATFORMS.has(platform))fail('BUSINESS_STATE_PLATFORM_UNSUPPORTED');
  if(!record(environment)||!record(knownFolders))fail('BUSINESS_STATE_LOCATION_CONFIG_INVALID');
  let configBase,stateBase;
  if(platform==='linux'){
    configBase=xdgBase(environment.XDG_CONFIG_HOME,homeDirectory,['.config']);
    stateBase=xdgBase(environment.XDG_STATE_HOME,homeDirectory,['.local','state']);
  }else{
    configBase=localPath(platform==='windows'?knownFolders.localAppData:knownFolders.applicationSupport,platform);
    stateBase=configBase;
  }
  const paths=platform==='windows'?win32:posix;
  const settingsDirectory=localPath(paths.join(configBase,PRODUCT,...(platform==='linux'?[]:['config'])),platform);
  const stateDirectory=localPath(paths.join(stateBase,PRODUCT,...(platform==='linux'?[]:['state'])),platform);
  return Object.freeze({schemaVersion:1,product:PRODUCT,platform,configBase,stateBase,settingsDirectory,stateDirectory});
}
