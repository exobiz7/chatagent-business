// Closed, non-sensitive records only. This module has no filesystem, OS,
// credential, project-authority or product-runtime dependencies.
export const STATE_LIMITS=Object.freeze({recordBytes:16384,completedSteps:1000000});
export const STATE_RECORDS=Object.freeze({
  settings:Object.freeze({fileName:'settings.json'}),
  taskState:Object.freeze({fileName:'task-state.json'})
});

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG_LEVELS=new Set(['ERROR','WARN','INFO']);
const TASK_STATUSES=new Set(['PENDING','IN_PROGRESS','COMPLETED']);
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const invalid=source=>source==='stored'?'BUSINESS_PRODUCT_STATE_CORRUPT':'BUSINESS_PRODUCT_STATE_INPUT_INVALID';
const ownFields=(value,fields)=>{
  const keys=Reflect.ownKeys(value);
  return keys.length===fields.length&&keys.every(key=>typeof key==='string'&&fields.includes(key));
};

export function validateStateRecord(kind,value,options={}){
  if(!record(options)||!ownFields(options,Object.hasOwn(options,'source')?['source']:[]))
    fail('BUSINESS_PRODUCT_STATE_INPUT_INVALID');
  const source=Object.hasOwn(options,'source')&&options.source!==undefined?options.source:'input';
  if(source!=='input'&&source!=='stored')fail('BUSINESS_PRODUCT_STATE_INPUT_INVALID');
  if(typeof kind!=='string'||!Object.hasOwn(STATE_RECORDS,kind)||!record(value))fail(invalid(source));
  const version=value.schemaVersion;
  if(typeof version==='number'&&Number.isFinite(version)&&version!==1)
    fail('BUSINESS_PRODUCT_STATE_VERSION_UNSUPPORTED');
  if(version!==1)fail(invalid(source));

  if(kind==='settings'){
    const logLevel=value.logLevel;
    if(!ownFields(value,['schemaVersion','kind','logLevel'])||value.kind!=='product-settings'||
      !LOG_LEVELS.has(logLevel))fail(invalid(source));
    return Object.freeze({schemaVersion:1,kind:'product-settings',logLevel});
  }
  const {taskId,status,completedSteps}=value;
  if(!ownFields(value,['schemaVersion','kind','taskId','status','completedSteps'])||
    value.kind!=='synthetic-task-state'||typeof taskId!=='string'||!UUID.test(taskId)||
    !TASK_STATUSES.has(status)||!Number.isInteger(completedSteps)||
    completedSteps<0||completedSteps>STATE_LIMITS.completedSteps)fail(invalid(source));
  // UUID spelling is canonical lowercase; field order is fixed for encoding.
  return Object.freeze({schemaVersion:1,kind:'synthetic-task-state',taskId:taskId.toLowerCase(),
    status,completedSteps:completedSteps===0?0:completedSteps});
}

export function parseStateBytes(kind,bytes){
  if(!Buffer.isBuffer(bytes))fail('BUSINESS_PRODUCT_STATE_CORRUPT');
  if(bytes.length>STATE_LIMITS.recordBytes)fail('BUSINESS_PRODUCT_STATE_TOO_LARGE');
  let value;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{fail('BUSINESS_PRODUCT_STATE_CORRUPT');}
  return validateStateRecord(kind,value,{source:'stored'});
}

export function encodeStateRecord(kind,value){
  const normalized=validateStateRecord(kind,value);
  const bytes=Buffer.from(JSON.stringify(normalized)+'\n','utf8');
  if(bytes.length>STATE_LIMITS.recordBytes)fail('BUSINESS_PRODUCT_STATE_TOO_LARGE');
  return bytes;
}
