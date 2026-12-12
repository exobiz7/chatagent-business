import assert from 'node:assert/strict';
import test,{after} from 'node:test';
import {
  existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,realpathSync,
  rmSync,statSync,writeFileSync
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createProductLocalStateStore} from './local-state-store.mjs';
import {resolveProductStateLocations} from './state-locations.mjs';

// All effects use owned temporary directories and non-sensitive synthetic
// records. Real user locations, product runtimes and credentials are not opened.
const platform={darwin:'macos',win32:'windows',linux:'linux'}[process.platform];
assert.ok(platform,'This contract suite requires macOS, Windows or Linux');
const temporary=realpathSync.native(mkdtempSync(join(tmpdir(),'chatagent-product-state-')));
after(()=>rmSync(temporary,{recursive:true,force:true}));
const settings={schemaVersion:1,kind:'product-settings',logLevel:'WARN'};
const taskState={schemaVersion:1,kind:'synthetic-task-state',
  taskId:'20000000-0000-4000-8000-000000000001',status:'IN_PROGRESS',completedSteps:3};
let fixtureNumber=0;

function fixture(){
  const root=join(temporary,'fixture-'+(++fixtureNumber));
  mkdirSync(root,{mode:0o700});
  const configBase=join(root,'config-base');
  const stateBase=platform==='linux'?join(root,'state-base'):configBase;
  mkdirSync(configBase,{mode:0o755});
  if(stateBase!==configBase)mkdirSync(stateBase,{mode:0o755});
  const locations=resolveProductStateLocations({platform,
    environment:platform==='linux'?{XDG_CONFIG_HOME:configBase,XDG_STATE_HOME:stateBase}:{},
    knownFolders:platform==='macos'?{applicationSupport:configBase}:
      platform==='windows'?{localAppData:configBase}:{}});
  const baseModes=new Map([...new Set([configBase,stateBase])].map(base=>[base,statSync(base).mode]));
  return {root,locations,baseModes,store:createProductLocalStateStore({locations})};
}
function capabilities(store,state){
  assert.deepEqual(Object.keys(store).sort(),[
    'getCapabilities','readSettings','saveSettings','readTaskState','saveTaskState'
  ].sort());
  const actual=store.getCapabilities();
  const expected={state,ready:false,productRuntimeReady:false,
    productStateWrites:state==='CONFIGURED',userFileWrites:false,credentials:false,
    remoteDevices:false,multiWriter:false,automaticTaskResume:false};
  for(const [key,value] of Object.entries(expected))assert.equal(actual[key],value,key);
}
function noProductDirectories(f){
  assert.equal(existsSync(f.locations.settingsDirectory),false);
  assert.equal(existsSync(f.locations.stateDirectory),false);
  for(const base of f.baseModes.keys())assert.deepEqual(readdirSync(base),[]);
}
function ownedMetadata(f,kind){
  const directory=kind==='settings'?f.locations.settingsDirectory:f.locations.stateDirectory;
  const file=join(directory,kind==='settings'?'settings.json':'task-state.json');
  assert.equal(statSync(directory).isDirectory(),true);
  assert.equal(statSync(file).isFile(),true);
  if(platform!=='windows'){
    assert.equal(statSync(directory).mode&0o777,0o700);
    assert.equal(statSync(file).mode&0o777,0o600);
  }
  for(const [base,mode] of f.baseModes)assert.equal(statSync(base).mode,mode);
}
const rejected=(operation,code)=>assert.rejects(operation,{message:'BUSINESS_PRODUCT_STATE_'+code});
const records=[
  {kind:'settings',read:'readSettings',save:'saveSettings',file:'settings.json',value:settings},
  {kind:'taskState',read:'readTaskState',save:'saveTaskState',file:'task-state.json',value:taskState}
];
const recordPath=(f,entry)=>join(entry.kind==='settings'?f.locations.settingsDirectory:f.locations.stateDirectory,entry.file);

test('explicit official location inputs resolve fixed product directories on all three OSes',()=>{
  const cases=[
    [{platform:'macos',knownFolders:{applicationSupport:'/Synthetic/Library/Application Support'}},
      {schemaVersion:1,product:'chatagent-business',platform:'macos',
        configBase:'/Synthetic/Library/Application Support',stateBase:'/Synthetic/Library/Application Support',
        settingsDirectory:'/Synthetic/Library/Application Support/chatagent-business/config',
        stateDirectory:'/Synthetic/Library/Application Support/chatagent-business/state'}],
    [{platform:'windows',knownFolders:{localAppData:'C:\\Synthetic\\Local AppData'}},
      {schemaVersion:1,product:'chatagent-business',platform:'windows',
        configBase:'C:\\Synthetic\\Local AppData',stateBase:'C:\\Synthetic\\Local AppData',
        settingsDirectory:'C:\\Synthetic\\Local AppData\\chatagent-business\\config',
        stateDirectory:'C:\\Synthetic\\Local AppData\\chatagent-business\\state'}],
    [{platform:'linux',environment:{XDG_CONFIG_HOME:'/synthetic/config',XDG_STATE_HOME:'/synthetic/state'}},
      {schemaVersion:1,product:'chatagent-business',platform:'linux',
        configBase:'/synthetic/config',stateBase:'/synthetic/state',
        settingsDirectory:'/synthetic/config/chatagent-business',stateDirectory:'/synthetic/state/chatagent-business'}]
  ];
  for(const [input,expected] of cases)assert.deepEqual(resolveProductStateLocations(input),expected);
});

test('Linux XDG defaults and overrides distinguish configuration from persistent state',()=>{
  const homeDirectory='/synthetic/home';
  for(const environment of [{},{XDG_CONFIG_HOME:'',XDG_STATE_HOME:''},
    {XDG_CONFIG_HOME:'relative-config',XDG_STATE_HOME:'relative-state'}]){
    const value=resolveProductStateLocations({platform:'linux',homeDirectory,environment});
    assert.equal(value.configBase,'/synthetic/home/.config');
    assert.equal(value.stateBase,'/synthetic/home/.local/state');
    assert.equal(value.settingsDirectory,'/synthetic/home/.config/chatagent-business');
    assert.equal(value.stateDirectory,'/synthetic/home/.local/state/chatagent-business');
  }
  const mixed=resolveProductStateLocations({platform:'linux',homeDirectory,
    environment:{XDG_CONFIG_HOME:'/synthetic/explicit-config',XDG_STATE_HOME:''}});
  assert.equal(mixed.configBase,'/synthetic/explicit-config');
  assert.equal(mixed.stateBase,'/synthetic/home/.local/state');
});

test('location resolution requires explicit usable inputs without host-directory fallback',()=>{
  for(const input of [{platform:'macos'},{platform:'windows'},{platform:'linux'},
    {platform:'windows',knownFolders:{localAppData:'relative-location'}}])
    assert.throws(()=>resolveProductStateLocations(input),{message:'BUSINESS_STATE_LOCATION_INVALID'});
  assert.throws(()=>resolveProductStateLocations({platform:'unsupported'}),
    {message:'BUSINESS_STATE_PLATFORM_UNSUPPORTED'});
  assert.throws(()=>resolveProductStateLocations({platform:'linux',environment:[]}),
    {message:'BUSINESS_STATE_LOCATION_CONFIG_INVALID'});
});

test('UNCONFIGURED and UNSUPPORTED expose distinct errors without creating state',async()=>{
  const f=fixture();
  for(const [configuration,state] of [[{},'UNCONFIGURED'],
    [{support:'UNSUPPORTED'},'UNSUPPORTED'],[{support:'UNSUPPORTED',locations:f.locations},'UNSUPPORTED']]){
    const store=createProductLocalStateStore(configuration);
    capabilities(store,state);
    for(const entry of records){
      await rejected(()=>store[entry.read](),state);
      await rejected(()=>store[entry.save](entry.value),state);
    }
  }
  noProductDirectories(f);
});

test('malformed trusted store configuration is rejected before product directories exist',()=>{
  const f=fixture();
  for(const invalid of [{support:'UNKNOWN'},{locations:{}},{locations:[]},
    {support:'UNSUPPORTED',locations:{}},
    {locations:{...f.locations,product:'different-product'}},
    {locations:{...f.locations,settingsDirectory:'relative-location'}}])
    assert.throws(()=>createProductLocalStateStore(invalid),{message:'BUSINESS_PRODUCT_STATE_CONFIG_INVALID'});
  noProductDirectories(f);
});

test('configured missing reads return null without creating product directories',async()=>{
  const f=fixture();
  capabilities(f.store,'CONFIGURED');
  noProductDirectories(f);
  assert.equal(await f.store.readSettings(),null);
  assert.equal(await f.store.readTaskState(),null);
  noProductDirectories(f);
});

test('settings save and update preserve the exact record in its fixed owned file',async()=>{
  const f=fixture();
  assert.deepEqual(await f.store.saveSettings(settings),settings);
  assert.deepEqual(await f.store.readSettings(),settings);
  const updated={...settings,logLevel:'INFO'};
  assert.deepEqual(await f.store.saveSettings(updated),updated);
  assert.deepEqual(await f.store.readSettings(),updated);
  assert.deepEqual(JSON.parse(readFileSync(join(f.locations.settingsDirectory,'settings.json'),'utf8')),updated);
  assert.deepEqual(readdirSync(f.locations.settingsDirectory),['settings.json']);
  assert.equal(existsSync(f.locations.stateDirectory),false);
  ownedMetadata(f,'settings');
  capabilities(f.store,'CONFIGURED');
});

test('synthetic task progress is stored as an observation and never enables task resume',async()=>{
  const f=fixture();
  assert.deepEqual(await f.store.saveTaskState(taskState),taskState);
  assert.deepEqual(await f.store.readTaskState(),taskState);
  const updated={...taskState,status:'COMPLETED',completedSteps:4};
  assert.deepEqual(await f.store.saveTaskState(updated),updated);
  assert.deepEqual(await f.store.readTaskState(),updated);
  assert.deepEqual(JSON.parse(readFileSync(join(f.locations.stateDirectory,'task-state.json'),'utf8')),updated);
  assert.deepEqual(readdirSync(f.locations.stateDirectory),['task-state.json']);
  assert.equal(existsSync(f.locations.settingsDirectory),false);
  ownedMetadata(f,'taskState');
  capabilities(f.store,'CONFIGURED');
});

test('ordinary invalid record inputs leave previously saved records unchanged',async()=>{
  const f=fixture();
  for(const entry of records)await f.store[entry.save](entry.value);
  const before=new Map(records.map(entry=>[entry.kind,readFileSync(recordPath(f,entry))]));
  for(const invalid of [null,[],{...settings,logLevel:'DEBUG'},
    {schemaVersion:1,kind:'product-settings'},{...settings,root:'unused'}])
    await rejected(()=>f.store.saveSettings(invalid),'INPUT_INVALID');
  for(const invalid of [{...taskState,taskId:'invalid'},{...taskState,status:'UNKNOWN'},
    {...taskState,completedSteps:-1},{...taskState,completedSteps:1.5},
    {...taskState,completedSteps:1000001},{...taskState,unexpected:true}])
    await rejected(()=>f.store.saveTaskState(invalid),'INPUT_INVALID');
  for(const entry of records){
    await rejected(()=>f.store[entry.read]({path:'unused'}),'INPUT_INVALID');
    await rejected(()=>f.store[entry.save](entry.value,{path:'unused'}),'INPUT_INVALID');
  }
  for(const entry of records){
    assert.deepEqual(await f.store[entry.read](),entry.value);
    assert.deepEqual(readFileSync(recordPath(f,entry)),before.get(entry.kind));
  }
});

test('ordinary corrupt JSON and schema records are reported without automatic replacement',async()=>{
  for(const entry of records){
    const f=fixture();
    await f.store[entry.save](entry.value);
    const file=recordPath(f,entry);
    const bytes=Buffer.from(entry.kind==='settings'?'{unfinished JSON':
      JSON.stringify({...taskState,completedSteps:'three'}));
    writeFileSync(file,bytes);
    await rejected(()=>f.store[entry.read](),'CORRUPT');
    await rejected(()=>f.store[entry.save](entry.value),'CORRUPT');
    assert.deepEqual(readFileSync(file),bytes);
  }
});

test('unsupported stored versions remain intact and are not silently downgraded',async()=>{
  for(const entry of records){
    const f=fixture();
    await f.store[entry.save](entry.value);
    const file=recordPath(f,entry),bytes=Buffer.from(JSON.stringify({...entry.value,schemaVersion:2}));
    writeFileSync(file,bytes);
    await rejected(()=>f.store[entry.read](),'VERSION_UNSUPPORTED');
    await rejected(()=>f.store[entry.save](entry.value),'VERSION_UNSUPPORTED');
    assert.deepEqual(readFileSync(file),bytes);
  }
});

test('stored records over the 16 KiB bound are rejected without replacement',async()=>{
  for(const entry of records){
    const f=fixture();
    await f.store[entry.save](entry.value);
    const file=recordPath(f,entry),bytes=Buffer.alloc(16385,0x20);
    writeFileSync(file,bytes);
    await rejected(()=>f.store[entry.read](),'TOO_LARGE');
    await rejected(()=>f.store[entry.save](entry.value),'TOO_LARGE');
    assert.deepEqual(readFileSync(file),bytes);
  }
});

test('two independent owned stores retain their own settings and synthetic task state',async()=>{
  const first=fixture(),second=fixture();
  const secondSettings={...settings,logLevel:'ERROR'};
  const secondTask={...taskState,taskId:'20000000-0000-4000-8000-000000000002',
    status:'PENDING',completedSteps:0};
  await first.store.saveSettings(settings);
  await first.store.saveTaskState(taskState);
  await second.store.saveSettings(secondSettings);
  await second.store.saveTaskState(secondTask);
  assert.deepEqual(await first.store.readSettings(),settings);
  assert.deepEqual(await first.store.readTaskState(),taskState);
  assert.deepEqual(await second.store.readSettings(),secondSettings);
  assert.deepEqual(await second.store.readTaskState(),secondTask);
});

test('separate fixed worker processes save and recover the same IN_PROGRESS observation',()=>{
  const f=fixture();
  const worker=fileURLToPath(new URL('./state-fixture-worker.mjs',import.meta.url));
  const environment=Object.fromEntries(['SystemRoot','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR']
    .filter(key=>typeof process.env[key]==='string').map(key=>[key,process.env[key]]));
  const expected={settings,taskState,ready:false,productRuntimeReady:false,automaticTaskResume:false};
  for(const operation of ['WRITE','READ']){
    const result=spawnSync(process.execPath,[worker,operation,f.root],{
      shell:false,windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:16384,env:environment
    });
    assert.equal(result.error,undefined);
    assert.equal(result.signal,null);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stderr,'');
    assert.deepEqual(JSON.parse(result.stdout),expected);
  }
  ownedMetadata(f,'settings');
  ownedMetadata(f,'taskState');
  capabilities(f.store,'CONFIGURED');
});
