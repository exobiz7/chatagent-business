// Offline synthetic-package metadata only. No signing, installation, native
// execution, credential or filesystem authority is granted by this contract.
export const PACKAGE_LIMITS=Object.freeze({manifestBytes:16384,files:16,fileBytes:1048576,
  totalBytes:8388608,fileNameChars:128});

const PLATFORMS=new Set(['macos','windows','linux']);
const ARCHITECTURES=new Set(['x64','arm64']);
const VERSION=/^[A-Za-z0-9][A-Za-z0-9.+-]{0,63}$/;
const SHA=/^[a-f0-9]{64}$/;
const DEVICE=/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]|CONIN\$|CONOUT\$|CLOCK\$)(?:\.|$)/i;
const fail=code=>{throw Error(code);};
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const ownFields=(value,fields)=>{
  const keys=Reflect.ownKeys(value);
  return keys.length===fields.length&&keys.every(key=>typeof key==='string'&&fields.includes(key));
};
const manifestInvalid=()=>fail('BUSINESS_PACKAGE_MANIFEST_INVALID');

function target({product,version,platform,arch}){
  return product==='chatagent-business'&&typeof version==='string'&&VERSION.test(version)&&
    PLATFORMS.has(platform)&&ARCHITECTURES.has(arch);
}
export function isPackageArtifactName(value){
  return typeof value==='string'&&value.length>0&&value.length<=PACKAGE_LIMITS.fileNameChars&&
    !/[^\x20-\x7e]/.test(value)&&!/[<>:"/\\|?*]/.test(value)&&!/[. ]$/.test(value)&&
    !DEVICE.test(value)&&value.toLowerCase()!=='manifest.json';
}

export function validatePackageManifest(value){
  if(!record(value))manifestInvalid();
  const {schemaVersion,product,scope,version,platform,arch,files}=value;
  if(typeof schemaVersion==='number'&&schemaVersion!==1)
    fail('BUSINESS_PACKAGE_MANIFEST_VERSION_UNSUPPORTED');
  if(!ownFields(value,['schemaVersion','product','scope','version','platform','arch','files'])||
    schemaVersion!==1||scope!=='synthetic-build-artifact'||!target({product,version,platform,arch})||
    !Array.isArray(files)||files.length<1||files.length>PACKAGE_LIMITS.files)manifestInvalid();
  const paths=new Set(),normalized=[];
  let totalBytes=0;
  for(const file of files){
    if(!record(file)||!ownFields(file,['path','bytes','sha256']))manifestInvalid();
    const {path,bytes,sha256}=file;
    if(!isPackageArtifactName(path)||!Number.isSafeInteger(bytes)||bytes<0||bytes>PACKAGE_LIMITS.fileBytes||
      typeof sha256!=='string'||!SHA.test(sha256))manifestInvalid();
    const pathKey=path.toLowerCase();
    if(paths.has(pathKey))manifestInvalid();
    paths.add(pathKey);
    totalBytes+=bytes;
    if(totalBytes>PACKAGE_LIMITS.totalBytes)manifestInvalid();
    normalized.push(Object.freeze({path,bytes:bytes===0?0:bytes,sha256}));
  }
  // Version and filename spelling are preserved. Version labels are compared
  // exactly by the caller; they carry no semver/range/ordering interpretation.
  return Object.freeze({schemaVersion:1,product:'chatagent-business',scope:'synthetic-build-artifact',
    version,platform,arch,files:Object.freeze(normalized)});
}

export function decodePackageManifest(bytes){
  if(!Buffer.isBuffer(bytes))manifestInvalid();
  if(bytes.length>PACKAGE_LIMITS.manifestBytes)fail('BUSINESS_PACKAGE_MANIFEST_TOO_LARGE');
  let value;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{manifestInvalid();}
  return validatePackageManifest(value);
}

export function validateExpectedPackage(value){
  if(!record(value)||!ownFields(value,['product','version','platform','arch','manifestSha256']))
    fail('BUSINESS_PACKAGE_CONFIG_INVALID');
  const {product,version,platform,arch,manifestSha256}=value;
  if(!target({product,version,platform,arch})||typeof manifestSha256!=='string'||!SHA.test(manifestSha256))
    fail('BUSINESS_PACKAGE_CONFIG_INVALID');
  // The pin is supplied independently by the trusted caller. This module never
  // derives an expected digest or target from the package being inspected.
  return Object.freeze({product:'chatagent-business',version,platform,arch,manifestSha256});
}
