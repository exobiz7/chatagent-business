import {constants,openSync,fstatSync,readFileSync,closeSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
import {parseOptionalReadProviderConfig} from './optional-read-config.mjs';

const path=z.string().min(1).max(4096).refine(isAbsolute);
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const slug=z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/);
const nativeConfig=z.strictObject({
  nativeCreateBinary:path,nativeCreateSha256:sha,nativeReplaceBinary:path,nativeReplaceSha256:sha,
  nativeMkdirBinary:path,nativeMkdirSha256:sha
});
const schema=z.strictObject({
  schemaVersion:z.literal(1),instanceId:z.string().uuid(),
  // The public resource and OAuth registration must be real, explicit values.
  supabaseUrl:z.string().url().max(2048),publishableKey:z.string().max(512),
  resource:z.string().url().max(2048),clientIds:z.array(z.string().min(1).max(256)).min(1).max(64),
  port:z.number().int().min(1024).max(65535),
  allowedOrigins:z.array(z.string().url().max(2048)).max(8).optional(),
  localRuntime:z.strictObject({
    nodeIdentityPath:path,mappingStateDir:path,auditStateDir:path,bindingStateDir:path,
    workspaceRoots:z.array(z.strictObject({workspaceRootId:slug,path,label:z.string().max(128).optional()})).min(1).max(32),
    nativeConfig,
    readProvider:z.strictObject({binary:path,expectedBinarySha256:sha}).refine(value=>{
      try{parseOptionalReadProviderConfig(value);return true;}catch{return false;}
    }).optional(),
    exec:z.strictObject({dockerBinary:path,dockerSha256:sha,imageRef:z.string().min(1).max(512),
      imageId:z.string().regex(/^sha256:[a-f0-9]{64}$/)}).optional()
  }).optional()
});

export function parseEssentialsConfig(value){
  const parsed=schema.safeParse(value);
  if(!parsed.success)throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  return parsed.data;
}

// Public configuration only. Tokens/refresh tokens/service-role credentials are
// absent from this schema; user OAuth credentials live only in request closures.
export function loadEssentialsConfig(filename){
  if(typeof filename!=='string'||!isAbsolute(filename))throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  let fd;
  try{
    fd=openSync(filename,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.nlink!==1||stat.size>65536||
      (typeof process.getuid==='function'&&(stat.uid!==process.getuid()||(stat.mode&0o022)!==0)))
      throw Error('BUSINESS_ESSENTIALS_CONFIG_UNSAFE');
    return parseEssentialsConfig(JSON.parse(readFileSync(fd,'utf8')));
  }catch(error){
    if(/^BUSINESS_ESSENTIALS_CONFIG_/.test(error?.message??''))throw error;
    throw Error('BUSINESS_ESSENTIALS_CONFIG_INVALID');
  }finally{if(fd!==undefined)closeSync(fd);}
}

