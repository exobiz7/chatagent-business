// Explicit CI/developer command, never imported by product startup. The OS probe
// locates user-directory metadata only. Its returned paths are never logged,
// accessed as files, passed to the store, or inherited by the storage tests.
import {mkdtempSync,mkdirSync,realpathSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {getRuntimePlatform} from '../runtime-platform.mjs';
import {resolveProductStateLocations} from './state-locations.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const fail=code=>{throw Error(code);};
const safeCode=error=>/^BUSINESS_[A-Z0-9_]{3,80}$/.test(error?.message??'')?error.message:'BUSINESS_STATE_TEST_COMMAND_FAILED';
function build(args){
  const result=spawnSync(args[0],args.slice(1),{shell:false,windowsHide:true,stdio:'pipe',timeout:180000,maxBuffer:1024*1024});
  if(result.error||result.status!==0)fail('BUSINESS_STATE_PROBE_BUILD_FAILED');
}
function childEnvironment(){
  const environment=process.platform==='win32'?{SystemRoot:process.env.SystemRoot??'C:\\Windows'}:{LANG:'C',LC_ALL:'C'};
  for(const key of process.platform==='win32'?['TEMP','TMP']:['TMPDIR'])
    if(typeof process.env[key]==='string')environment[key]=process.env[key];
  return environment;
}
function knownFolders(binary,platform){
  const result=spawnSync(binary,[],{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],encoding:'utf8',
    env:childEnvironment(),timeout:10000,maxBuffer:65536});
  if(result.error||result.status!==0||result.stderr)fail('BUSINESS_STATE_LOCATION_LOOKUP_FAILED');
  let value;try{value=JSON.parse(result.stdout);}catch{fail('BUSINESS_STATE_LOCATION_LOOKUP_FAILED');}
  const key=platform==='windows'?'localAppData':'applicationSupport';
  if(value===null||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==1||typeof value[key]!=='string')
    fail('BUSINESS_STATE_LOCATION_LOOKUP_FAILED');
  return value;
}

let temporary;
try{
  const {platform}=getRuntimePlatform();
  let folders={};
  if(platform!=='linux'){
    temporary=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-state-probe-build-')));
    const buildDirectory=join(temporary,'build');
    if(platform==='windows'){
      if(process.arch!=='x64')fail('BUSINESS_STATE_CI_ARCH_UNVERIFIED');
      build(['cmake','-S',join(here,'native'),'-B',buildDirectory,'-A','x64']);
      build(['cmake','--build',buildDirectory,'--config','Release']);
    }else{
      mkdirSync(buildDirectory,{mode:0o700});
      build(['/usr/bin/clang','-fobjc-arc','-O2','-Wall','-Wextra','-Werror','-framework','Foundation',
        join(here,'native','state-directories-macos.m'),'-o',join(buildDirectory,'state-directories')]);
    }
    const binary=realpathSync.native(join(buildDirectory,...(platform==='windows'?['Release','state-directories.exe']:['state-directories'])));
    folders=knownFolders(binary,platform);
  }
  // Validate metadata/layout only. In particular, do not stat, mkdir, read or
  // save any returned location. All subsequent storage belongs to test fixtures.
  resolveProductStateLocations({platform,knownFolders:folders,
    ...(platform==='linux'?{homeDirectory:homedir(),environment:process.env}:{})});
  console.log(JSON.stringify({suite:'business-user-state',platform,nodePlatform:process.platform,arch:process.arch,node:process.version,
    officialLookup:true,directorySource:{windows:'WIN32_CURRENT_USER_LOCAL_APP_DATA',
      macos:'FOUNDATION_USER_APPLICATION_SUPPORT',linux:'XDG_ENVIRONMENT_RULES'}[platform],
    storage:'owned temporary fixtures only',ready:false,productRuntimeReady:false,physicalDeviceValidation:false}));
  const result=spawnSync(process.execPath,['--test',join(here,'user-state.test.mjs')],{
    shell:false,windowsHide:true,stdio:'inherit',env:childEnvironment(),timeout:180000});
  if(result.error||result.status!==0)fail('BUSINESS_STATE_TEST_COMMAND_FAILED');
}catch(error){console.error(safeCode(error));process.exitCode=1;}
finally{
  if(temporary){
    try{rmSync(temporary,{recursive:true,force:true});}
    catch{console.error('BUSINESS_STATE_TEST_CLEANUP_FAILED');process.exitCode=1;}
  }
}
