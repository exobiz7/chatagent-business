// Explicit development/CI build only. Product startup never compiles or installs
// helpers. All created files belong to this temporary synthetic test workspace.
import {mkdtempSync,mkdirSync,realpathSync,readFileSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const here=dirname(fileURLToPath(import.meta.url));
if(!['darwin','win32','linux'].includes(process.platform))throw Error('BUSINESS_FILE_READ_PLATFORM_UNSUPPORTED');
const temp=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-file-read-build-')));
const build=join(temp,'build');
function run(program,args,options={}){
  const result=spawnSync(program,args,{shell:false,windowsHide:true,stdio:'inherit',timeout:180000,...options});
  if(result.error||result.status!==0)throw Error('BUSINESS_FILE_READ_TEST_COMMAND_FAILED');
}
try{
  if(process.platform==='win32'){
    if(process.arch!=='x64')throw Error('BUSINESS_FILE_READ_CI_ARCH_UNVERIFIED');
    run('cmake',['-S',join(here,'native'),'-B',build,'-A','x64']);
    run('cmake',['--build',build,'--config','Release']);
  }else{
    mkdirSync(build,{mode:0o700});
    run(process.platform==='darwin'?'/usr/bin/clang':'/usr/bin/cc',[
      '-std=c11','-O2','-Wall','-Wextra','-Werror',
      join(here,'native','user-file-read-posix.c'),'-o',join(build,'user-file-read')]);
  }
  // Use the same native canonical spelling as fs.promises.realpath in the
  // adapter; do not relax its helper or parent path identity checks.
  const binary=realpathSync.native(join(build,...(process.platform==='win32'?['Release','user-file-read.exe']:['user-file-read'])));
  if(process.platform!=='win32'){chmodSync(dirname(binary),0o700);chmodSync(binary,0o700);}
  const expected=createHash('sha256').update(readFileSync(binary)).digest('hex');
  console.log(JSON.stringify({suite:'business-user-file-read',platform:process.platform,arch:process.arch,node:process.version,
    fixture:'self-created temporary project with synthetic runtime and authority',
    integration:'existing dispatcher to synthetic runtime to native read adapter',nativeHelper:true,
    ready:false,productRuntimeReady:false,physicalDeviceValidation:false}));
  run(process.execPath,['--test',join(here,'file-read.test.mjs'),join(here,'runtime-read-bridge.test.mjs')],{env:{...process.env,
    BUSINESS_FILE_READ_TEST_BINARY:binary,BUSINESS_FILE_READ_TEST_SHA256:expected}});
}finally{rmSync(temp,{recursive:true,force:true});}
