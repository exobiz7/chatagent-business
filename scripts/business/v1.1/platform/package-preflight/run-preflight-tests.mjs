// Explicit CI/developer command. Test-owned synthetic artifacts are the only
// inputs; this runner accepts no package paths, target overrides or install mode.
import {spawnSync} from 'node:child_process';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getRuntimePlatform} from '../runtime-platform.mjs';

const here=dirname(fileURLToPath(import.meta.url));
const fail=code=>{throw Error(code);};
const safeCode=error=>/^BUSINESS_[A-Z0-9_]{3,80}$/.test(error?.message??'')
  ?error.message:'BUSINESS_PACKAGE_PREFLIGHT_TEST_COMMAND_FAILED';

function childEnvironment(){
  const environment=process.platform==='win32'?{}:{LANG:'C',LC_ALL:'C'};
  if(process.platform==='win32'){
    if(typeof process.env.SystemRoot!=='string'||!process.env.SystemRoot)
      fail('BUSINESS_PACKAGE_PREFLIGHT_TEST_ENVIRONMENT_INVALID');
    environment.SystemRoot=process.env.SystemRoot;
  }
  for(const key of process.platform==='win32'?['TEMP','TMP']:['TMPDIR'])
    if(typeof process.env[key]==='string')environment[key]=process.env[key];
  return environment;
}

try{
  if(process.argv.length!==2)fail('BUSINESS_PACKAGE_PREFLIGHT_TEST_ARGUMENTS_INVALID');
  const {platform,arch}=getRuntimePlatform();
  console.log(JSON.stringify({suite:'business-package-preflight',scope:'synthetic',
    platform,nodePlatform:process.platform,arch,node:process.version,
    nativePackageExecution:false,installationAllowed:false,ready:false,
    productRuntimeReady:false,physicalDeviceValidation:false}));
  const result=spawnSync(process.execPath,['--test',join(here,'package-preflight.test.mjs'),join(here,'binary-preflight.test.mjs')],{
    shell:false,windowsHide:true,cwd:here,stdio:'inherit',env:childEnvironment(),timeout:180000});
  if(result.error||result.status!==0)fail('BUSINESS_PACKAGE_PREFLIGHT_TEST_COMMAND_FAILED');
}catch(error){
  console.error(safeCode(error));
  process.exitCode=1;
}
