// Fixed acceptance-test worker. It handles only these synthetic records inside
// directories created by its parent test; it never starts a product runtime.
import {isAbsolute,join} from 'node:path';
import {createProductLocalStateStore} from './local-state-store.mjs';
import {resolveProductStateLocations} from './state-locations.mjs';

const settings={schemaVersion:1,kind:'product-settings',logLevel:'WARN'};
const taskState={schemaVersion:1,kind:'synthetic-task-state',
  taskId:'20000000-0000-4000-8000-000000000001',status:'IN_PROGRESS',completedSteps:3};

async function main(){
  const [operation,fixtureRoot,...extra]=process.argv.slice(2);
  if(!['WRITE','READ'].includes(operation)||typeof fixtureRoot!=='string'||
     !isAbsolute(fixtureRoot)||extra.length!==0)
    throw Error('BUSINESS_PRODUCT_STATE_FIXTURE_INPUT_INVALID');
  const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
  const configBase=join(fixtureRoot,'config-base');
  const stateBase=platform==='linux'?join(fixtureRoot,'state-base'):configBase;
  const locations=resolveProductStateLocations({platform,
    environment:platform==='linux'?{XDG_CONFIG_HOME:configBase,XDG_STATE_HOME:stateBase}:{},
    knownFolders:platform==='macos'?{applicationSupport:configBase}:
      platform==='windows'?{localAppData:configBase}:{}});
  const store=createProductLocalStateStore({locations});
  if(operation==='WRITE'){
    await store.saveSettings(settings);
    await store.saveTaskState(taskState);
  }
  const capability=store.getCapabilities();
  process.stdout.write(JSON.stringify({settings:await store.readSettings(),
    taskState:await store.readTaskState(),ready:capability.ready,
    productRuntimeReady:capability.productRuntimeReady,
    automaticTaskResume:capability.automaticTaskResume})+'\n');
}

try{await main();}
catch(error){
  const code=/^BUSINESS_[A-Z0-9_]+$/.test(error?.message??'')?
    error.message:'BUSINESS_PRODUCT_STATE_FIXTURE_FAILED';
  process.stderr.write(code+'\n');
  process.exitCode=1;
}
