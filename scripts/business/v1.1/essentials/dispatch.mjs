import {getEssentialsTool} from './tool-catalog.mjs';

const fail=code=>{throw Error(code);};
const present=(value,method)=>{
  if(!value||typeof value[method]!=='function')fail('BUSINESS_CAPABILITY_UNAVAILABLE');
  return value;
};

// This table is the only tool-to-method dispatch boundary. No arbitrary method,
// command, host process, Git or path-delete service is selected from user input.
const handlers=Object.freeze({
  business_get_status:(s,a)=>present(s.control,'getStatus').getStatus(a),
  member_get_profile:(s,a)=>present(s.control,'getProfile').getProfile(a),
  runtime_list_nodes:async(s,a)=>{
    const nodes=await present(s.control,'listNodes').listNodes(a.limit===undefined?{}:{limit:a.limit});
    return s.runtime?.augmentNodes?await s.runtime.augmentNodes(nodes):nodes;
  },
  runtime_map_project:(s,a)=>present(s.runtime?.mapping,'mapProject').mapProject(a),
  runtime_unmap_project:(s,a)=>present(s.runtime?.mapping,'unmapProject').unmapProject(a),
  fs_list_directory:(s,a)=>present(s.runtime?.files,'listDirectory').listDirectory(a),
  fs_get_path_info:(s,a)=>present(s.runtime?.files,'getPathInfo').getPathInfo(a),
  fs_read_file:(s,a)=>present(s.runtime?.files,'readFile').readFile(a),
  fs_get_file_hash:(s,a)=>present(s.runtime?.files,'getFileHash').getFileHash(a),
  fs_create_directory:(s,a)=>present(s.runtime?.files,'createDirectory').createDirectory(a),
  fs_create_file:(s,a)=>present(s.runtime?.files,'createFile').createFile(a),
  fs_replace_file:(s,a)=>present(s.runtime?.files,'replaceFile').replaceFile(a),
  fs_patch_file:(s,a)=>present(s.runtime?.files,'patchFile').patchFile(a),
  continuity_get_context:(s,a)=>present(s.control?.continuity,'getContext').getContext(a),
  continuity_start_task:(s,a)=>present(s.control?.continuity,'taskStart').taskStart(a),
  continuity_add_checkpoint:(s,a)=>present(s.control?.continuity,'checkpointAppend').checkpointAppend(a),
  continuity_prepare_handoff:(s,a)=>present(s.control?.continuity,'prepareHandoff').prepareHandoff(a),
  continuity_complete_task:(s,a)=>present(s.control?.continuity,'taskComplete').taskComplete(a),
  continuity_search_history:(s,a)=>present(s.control?.continuity,'historySearch').historySearch(a),
  process_start_isolated:(s,a)=>present(s.runtime?.processes,'startIsolated').startIsolated(a),
  process_get_status:(s,a)=>present(s.runtime?.processes,'getStatus').getStatus(a),
  process_read_output:(s,a)=>present(s.runtime?.processes,'readOutput').readOutput(a),
  process_terminate_job:(s,a)=>present(s.runtime?.processes,'terminateJob').terminateJob(a)
});

export function createEssentialsDispatcher({control,runtime=null}={}){
  const actor=control?.authenticatedMemberKey;
  if(typeof actor!=='string'||actor.length<8||actor.length>512||/[\0\r\n]/.test(actor))
    fail('BUSINESS_AUTHENTICATED_MEMBER_INVALID');
  const services={control,runtime};
  return async function dispatch(name,input={}){
    const tool=getEssentialsTool(name);
    if(!tool||!Object.hasOwn(handlers,name))fail('BUSINESS_TOOL_UNAVAILABLE');
    const parsed=tool.inputSchema.safeParse(input);
    if(!parsed.success)fail('BUSINESS_TOOL_INPUT_INVALID');
    // Identity is never accepted from a tool argument. The strict input schema
    // rejects spoofed identity even before we inject the verified actor.
    const args={...parsed.data,authenticatedMemberKey:actor};
    return await handlers[name](services,args);
  };
}

export function safeToolFailure(error){
  const raw=String(error?.message??'');
  const code=/^BUSINESS_[A-Z0-9_]{3,80}$/.test(raw)?raw:'BUSINESS_OPERATION_FAILED';
  const effect=error?.effectOutcome??error?.effect;
  const uncertain=error?.audit==='UNCERTAIN'||effect==='UNCERTAIN'||code.includes('UNCERTAIN');
  return {error:code,
    ...(['COMMITTED','UNCERTAIN','NONE'].includes(effect)?{effectOutcome:effect}:
      uncertain?{effectOutcome:'UNCERTAIN'}:{}),
    ...(error?.audit==='UNCERTAIN'?{audit:'UNCERTAIN'}:{}),retryable:false};
}
