#!/usr/bin/env node
import {describeLocalStartupStatus,describeLocalDoctor} from './essentials/local-startup-status.mjs';
import {ESSENTIALS_RUNTIME_VERSION} from './runtime/runtime-health.mjs';
import {describeNodeCommandFailure} from './essentials/node-command-guidance.mjs';

async function readAccessToken(){
  if(process.stdin.isTTY)throw Error('BUSINESS_AUTH_STDIN_REQUIRED');
  const chunks=[];let size=0;
  const timeout=setTimeout(()=>process.stdin.destroy(Error('BUSINESS_AUTH_INPUT_TIMEOUT')),10000);
  try{
    for await(const chunk of process.stdin){
      size+=chunk.length;
      if(size>16386)throw Error('BUSINESS_AUTH_INPUT_INVALID');
      chunks.push(chunk);
    }
    const match=/^([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)(?:\r?\n)?$/.exec(Buffer.concat(chunks).toString('utf8'));
    if(!match||match[1].length>16384)throw Error('BUSINESS_AUTH_INPUT_INVALID');
    return match[1];
  }finally{clearTimeout(timeout);}
}

const args=process.argv.slice(2),setup=args[0]==='setup',nodeCommand=['enroll','node-status'].includes(args[0]),localStatus=args[0]==='local-status',doctor=args[0]==='doctor',runtimeStatus=args[0]==='runtime-status';
const lifecycleCommand=['start','stop'].includes(args[0]);
const installProgram=args[0]==='install-program';
let app;
try{
  if(installProgram){
    if(args.length!==4)throw Error('BUSINESS_INSTALL_ARGUMENTS_INVALID');
    if(process.platform!=='darwin')throw Error('BUSINESS_NATIVE_ADAPTER_UNAVAILABLE');
    const {installEssentialsProgram}=await import('./essentials/install-program.mjs');
    const result=await installEssentialsProgram({sourceDirectory:args[1],inventoryPath:args[2],
      inventorySha256:args[3],configurationPath:process.env.BUSINESS_ESSENTIALS_CONFIG});
    console.log(JSON.stringify({event:'business_essentials_program_files_created',...result}));
  }else if(lifecycleCommand){
    if(args.length!==1)throw Error('BUSINESS_LOCAL_LIFECYCLE_ARGUMENTS_INVALID');
    const {describeLocalRuntimeStatus}=await import('./essentials/local-runtime-status.mjs');
    const {describeLocalLifecycleDecision}=await import('./essentials/local-lifecycle-guard.mjs');
    const status=await describeLocalRuntimeStatus({configurationPath:process.env.BUSINESS_ESSENTIALS_CONFIG});
    console.log(JSON.stringify({event:'business_essentials_lifecycle_blocked',
      ...describeLocalLifecycleDecision(args[0],status)}));
    process.exitCode=2;
  }else if(runtimeStatus){
    if(args.length!==1)throw Error('BUSINESS_RUNTIME_STATUS_ARGUMENTS_INVALID');
    const {describeLocalRuntimeStatus}=await import('./essentials/local-runtime-status.mjs');
    const result=await describeLocalRuntimeStatus({configurationPath:process.env.BUSINESS_ESSENTIALS_CONFIG});
    console.log(JSON.stringify({event:'business_essentials_runtime_status',...result}));
    process.exitCode=2;
  }else if(doctor){
    if(args.length!==1)throw Error('BUSINESS_DOCTOR_ARGUMENTS_INVALID');
    const result=await describeLocalDoctor({configurationPath:process.env.BUSINESS_ESSENTIALS_CONFIG});
    console.log(JSON.stringify({event:'business_essentials_doctor',...result}));
    process.exitCode=2;
  }else if(localStatus){
    if(args.length!==1)throw Error('BUSINESS_LOCAL_STATUS_ARGUMENTS_INVALID');
    console.log(JSON.stringify({event:'business_essentials_local_status',
      ...describeLocalStartupStatus({configurationProvided:!!process.env.BUSINESS_ESSENTIALS_CONFIG})}));
  }else if(setup&&process.platform==='win32'){
    if(args.length!==2)throw Error('BUSINESS_LOCAL_SETUP_ARGUMENTS_INVALID');
    // The existing Windows store is a non-sensitive fixture contract. The
    // Known Folder probe supplies a path, not owner SID/DACL evidence. Until a
    // trusted native storage boundary exists, never configure or write it.
    const {createProductLocalStateStore}=await import('./platform/user-state/local-state-store.mjs');
    const state=createProductLocalStateStore({support:'UNSUPPORTED'}).getCapabilities();
    console.error(JSON.stringify({event:'business_essentials_setup_failed',
      error:'BUSINESS_WINDOWS_STATE_OWNERSHIP_UNVERIFIED',...state,stateInitialized:false,
      nextAction:'Windows user-private storage ownership and access restrictions are not verified. Setup is blocked; do not change OS permissions or bypass this boundary.'}));
    process.exitCode=1;
  }else if(setup&&process.platform==='linux'){
    if(args.length!==2)throw Error('BUSINESS_LOCAL_SETUP_ARGUMENTS_INVALID');
    const {inspectLinuxSetupPrerequisites}=await import('./platform/user-state/local-state-store.mjs');
    const state=await inspectLinuxSetupPrerequisites();
    console.error(JSON.stringify({event:'business_essentials_setup_failed',
      error:'BUSINESS_LINUX_STATE_INITIALIZATION_UNVERIFIED',...state,
      nextAction:'Review the XDG directory diagnostic. Linux state creation remains blocked pending native storage boundary verification; do not change permissions or bypass the boundary.'}));
    process.exitCode=1;
  }else{
    if(!process.env.BUSINESS_ESSENTIALS_CONFIG)throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
    const {createEssentialsApplication,loadEssentialsConfig,manageEssentialsNode}=await import('./essentials/application.mjs');
    const config=loadEssentialsConfig(process.env.BUSINESS_ESSENTIALS_CONFIG);
    if(setup){
      const {setupEssentialsLocalState}=await import('./essentials/setup-local-state.mjs');
      if(args.length!==2)throw Error('BUSINESS_LOCAL_SETUP_ARGUMENTS_INVALID');
      const result=setupEssentialsLocalState(config.localRuntime,{nodeName:args[1]});
      console.log(JSON.stringify({event:'business_essentials_setup_complete',...result,
        nextAction:'Use the same public configuration and the approved client for this resource. Request personal-node enrollment, then check administrator approval with node-status. Preserve the enrollment operation UUID; do not repeat setup.',
        nextCommandTemplate:'npm run --silent start:business:essentials -- enroll <organization-slug> <operation-uuid>',
        statusCommandTemplate:'npm run --silent start:business:essentials -- node-status <organization-slug>',
        nextCommandInput:'Replace the placeholders with your authorized organization and an explicit operation UUID where required. Supply the current session through the existing approved-client stdin flow. Run commands explicitly.',
        automaticEnrollment:false}));
    }else if(nodeCommand){
      if(args.length!==(args[0]==='enroll'?3:2))throw Error('BUSINESS_NODE_COMMAND_ARGUMENTS_INVALID');
      const result=await manageEssentialsNode(config,{command:args[0],organizationSlug:args[1],operationId:args[2],accessToken:await readAccessToken()});
      console.log(JSON.stringify({event:'business_essentials_'+(args[0]==='enroll'?'enroll_complete':'node_status'),...result}));
    }else{
      if(args.length)throw Error('BUSINESS_STARTUP_ARGUMENTS_INVALID');
      app=createEssentialsApplication(config);
      const address=await app.listen();
      console.log(JSON.stringify({event:'business_essentials_listening',version:ESSENTIALS_RUNTIME_VERSION,
        address:address.address,port:address.port,instanceId:config.instanceId}));
      let stopping=false;
      const stop=async()=>{
        if(stopping)return;stopping=true;
        try{await app.close();}catch{process.exitCode=1;}
      };
      process.once('SIGINT',stop);process.once('SIGTERM',stop);
    }
  }
}catch(error){
  const raw=String(error?.message??'');
  console.error(JSON.stringify({event:installProgram?'business_essentials_install_failed':lifecycleCommand?'business_essentials_lifecycle_failed':runtimeStatus?'business_essentials_runtime_status_failed':doctor?'business_essentials_doctor_failed':localStatus?'business_essentials_local_status_failed':setup?'business_essentials_setup_failed':nodeCommand?'business_essentials_node_command_failed':'business_essentials_start_failed',
    error:/^[A-Z][A-Z0-9_]{3,80}$/.test(raw)?raw:installProgram?'BUSINESS_INSTALL_FAILED':'BUSINESS_STARTUP_FAILED',
    ...(nodeCommand?describeNodeCommandFailure(args[0],raw):{}),
    ...(setup&&['BUSINESS_LOCAL_SETUP_INCOMPLETE','BUSINESS_LOCAL_SETUP_ALREADY_EXISTS'].includes(raw)?{
      localState:raw==='BUSINESS_LOCAL_SETUP_INCOMPLETE'?'PARTIAL_SETUP_REPORTED':'EXISTING_STATE_UNVERIFIED',
      stateInitialized:null,automaticRetry:false,ready:false,productRuntimeReady:false,
      nextAction:'Preserve existing local state and identity. Do not repeat setup, delete state or regenerate identity. Use the same public configuration for the offline Doctor; initialization and recovery readiness remain unverified.',
      nextCommand:'npm run --silent start:business:essentials -- doctor'}:{}),
    ...(!localStatus&&!nodeCommand&&['BUSINESS_ESSENTIALS_CONFIG_INVALID','BUSINESS_ESSENTIALS_CONFIG_UNSAFE'].includes(raw)?{
      nextCommand:'npm run --silent start:business:essentials -- local-status',productRuntimeReady:false}:{}),
    ...(args[0]==='enroll'&&['BUSINESS_NODE_ENROLLMENT_UNCERTAIN','BUSINESS_NODE_ENROLLMENT_STATUS_UNCONFIRMED'].includes(raw)&&
      /^[a-z0-9][a-z0-9._-]{0,63}$/.test(args[1]??'')?{
        nextCommand:'npm run --silent start:business:essentials -- node-status '+args[1],
        nextCommandInput:'Supply a current session through the existing approved-client stdin flow. Run this status command explicitly; preserve the original operation UUID.'
      }:{})}));
  if(app)try{await app.close();}catch{}
  process.exitCode=1;
}
