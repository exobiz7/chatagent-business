#!/usr/bin/env node
import {createEssentialsApplication,loadEssentialsConfig} from './essentials/application.mjs';
import {ESSENTIALS_RUNTIME_VERSION} from './runtime/runtime-health.mjs';
import {setupEssentialsLocalState} from './essentials/setup-local-state.mjs';

const args=process.argv.slice(2),setup=args[0]==='setup';
let app;
try{
  const config=loadEssentialsConfig(process.env.BUSINESS_ESSENTIALS_CONFIG);
  if(setup){
    if(args.length!==2)throw Error('BUSINESS_LOCAL_SETUP_ARGUMENTS_INVALID');
    const result=setupEssentialsLocalState(config.localRuntime,{nodeName:args[1]});
    console.log(JSON.stringify({event:'business_essentials_setup_complete',...result}));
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
}catch(error){
  const raw=String(error?.message??'');
  console.error(JSON.stringify({event:setup?'business_essentials_setup_failed':'business_essentials_start_failed',
    error:/^[A-Z][A-Z0-9_]{3,80}$/.test(raw)?raw:'BUSINESS_STARTUP_FAILED'}));
  if(app)try{await app.close();}catch{}
  process.exitCode=1;
}
