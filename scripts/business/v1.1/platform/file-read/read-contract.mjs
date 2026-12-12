// Shared by the independent adapter and its optional read-only session bridge.
// This contract does not register a product runtime or grant file authority.
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const PROJECT=/^[a-z0-9][a-z0-9._-]{0,63}$/;
const DEVICE=/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3]|CONIN\$|CONOUT\$|CLOCK\$)(?:\.|$)/i;

export const FILE_READ_CONTRACT=Object.freeze({
  listDirectory:Object.freeze({toolName:'fs_list_directory',authorizationTool:'list_directory',nativeOperation:'list'}),
  getPathInfo:Object.freeze({toolName:'fs_get_path_info',authorizationTool:'stat_path',nativeOperation:'stat'}),
  readFile:Object.freeze({toolName:'fs_read_file',authorizationTool:'read_file',nativeOperation:'read'}),
  getFileHash:Object.freeze({toolName:'fs_get_file_hash',authorizationTool:'hash_file',nativeOperation:'hash'})
});
export const FILE_READ_METHODS=Object.freeze(Object.keys(FILE_READ_CONTRACT));
export const FILE_READ_LIMITS=Object.freeze({readBytes:65536,listPage:250,directoryEntries:4096,
  hashBytes:64*1024*1024,headerBytes:1024*1024,helperBytes:16*1024*1024,timeoutMs:10000});

function relative(value,{root=false}={}){
  if(typeof value!=='string'||value.length>4096||/[\x00-\x1f\x7f\\]/.test(value))fail('BUSINESS_RELATIVE_PATH_INVALID');
  if(value===''&&root)return value;
  const parts=value.split('/');
  if(parts.some(x=>x.toLowerCase()==='.git'))fail('BUSINESS_GIT_PATH_DENIED');
  if(!value||parts.some(x=>!x||x==='.'||x==='..'||/[<>:"|?*]/.test(x)||/[. ]$/.test(x)||DEVICE.test(x)))
    fail('BUSINESS_RELATIVE_PATH_INVALID');
  return value;
}
function bounded(value,min,max,code){if(!Number.isSafeInteger(value)||value<min||value>max)fail(code);return value;}

// Only undefined receives a default. Internal actor/node envelopes must be
// validated by the session bridge before calling this pure file-argument parser.
export function parseFileReadInput(method,value={}){
  if(!Object.hasOwn(FILE_READ_CONTRACT,method))fail('BUSINESS_FILE_READ_OPERATION_UNSUPPORTED');
  const list=method==='listDirectory',read=method==='readFile';
  const keys=['projectId','relativePath',...(list?['offset','limit']:read?['offset','maxBytes']:[])];
  if(!record(value)||Object.keys(value).some(k=>!keys.includes(k)))fail('BUSINESS_FILE_READ_INPUT_INVALID');
  if(typeof value.projectId!=='string'||!PROJECT.test(value.projectId))fail('BUSINESS_PROJECT_ID_INVALID');
  const args={...value,relativePath:relative(value.relativePath===undefined&&list?'':value.relativePath,{root:list})};
  if(list){
    args.offset=bounded(args.offset===undefined?0:args.offset,0,Number.MAX_SAFE_INTEGER,'BUSINESS_PAGINATION_INVALID');
    args.limit=bounded(args.limit===undefined?100:args.limit,1,FILE_READ_LIMITS.listPage,'BUSINESS_PAGINATION_INVALID');
  }else if(read){
    args.offset=bounded(args.offset===undefined?0:args.offset,0,Number.MAX_SAFE_INTEGER,'BUSINESS_READ_BOUNDS_INVALID');
    args.maxBytes=bounded(args.maxBytes===undefined?FILE_READ_LIMITS.readBytes:args.maxBytes,1,FILE_READ_LIMITS.readBytes,'BUSINESS_READ_BOUNDS_INVALID');
  }
  return args;
}
