// Header-only classification of inert, synthetic build artifacts. It does not
// establish loader compatibility, authenticity, signature trust or permission
// to execute/install anything. The caller supplies an independently fixed target.
export const BINARY_HEADER_LIMIT = 4096;
const formats=Object.freeze({macos:'MACHO64_LE',windows:'PE32_PLUS',linux:'ELF64_LE'});
const architectures=new Set(['x64','arm64']);
const machoCpu=new Map([[0x01000007,'x64'],[0x0100000c,'arm64']]);
const peCpu=new Map([[0x8664,'x64'],[0xaa64,'arm64']]);
const elfCpu=new Map([[62,'x64'],[183,'arm64']]);
const result=(status,suffix,observed=null)=>Object.freeze({
  status,code:'BUSINESS_PACKAGE_BINARY_'+suffix,observed
});
const invalid=()=>result('INVALID','HEADER_INVALID');
const unsupported=()=>result('UNSUPPORTED','FORMAT_UNSUPPORTED');
const rangeUnsupported=()=>result('UNSUPPORTED','HEADER_RANGE_UNSUPPORTED');

export function inspectBinaryHeader(prefix,target){
  if(!Buffer.isBuffer(prefix)||prefix.length>BINARY_HEADER_LIMIT||
    target===null||typeof target!=='object'||Array.isArray(target)||
    Reflect.ownKeys(target).length!==2||!Object.hasOwn(target,'platform')||
    !Object.hasOwn(target,'arch')||!Object.hasOwn(formats,target.platform)||
    !architectures.has(target.arch))
    throw Error('BUSINESS_PACKAGE_CONFIG_INVALID');

  let format,arch;
  if(prefix.length>=4&&prefix.readUInt32LE(0)===0xfeedfacf){
    format=formats.macos;
    if(prefix.length<32)return invalid();
    arch=machoCpu.get(prefix.readUInt32LE(4));
  }else if(prefix.length>=2&&prefix[0]===0x4d&&prefix[1]===0x5a){
    format=formats.windows;
    if(prefix.length<64)return invalid();
    const offset=prefix.readUInt32LE(0x3c);
    if(offset<64)return invalid();
    // Fixed DOS, PE signature and COFF header; the full declared optional
    // header must also be present within the bounded prefix.
    if(offset+24>BINARY_HEADER_LIMIT)return rangeUnsupported();
    if(offset+24>prefix.length)return invalid();
    if(prefix.readUInt32LE(offset)!==0x00004550)return invalid();
    const optionalBytes=prefix.readUInt16LE(offset+20);
    if(optionalBytes<2)return invalid();
    if(offset+24+optionalBytes>BINARY_HEADER_LIMIT)return rangeUnsupported();
    if(offset+24+optionalBytes>prefix.length)return invalid();
    if(prefix.readUInt16LE(offset+24)!==0x020b)return unsupported();
    if(optionalBytes<112)return invalid();
    arch=peCpu.get(prefix.readUInt16LE(offset+4));
  }else if(prefix.length>=4&&prefix[0]===0x7f&&prefix[1]===0x45&&
    prefix[2]===0x4c&&prefix[3]===0x46){
    format=formats.linux;
    if(prefix.length<16)return invalid();
    if(prefix[4]!==2||prefix[5]!==1)return unsupported();
    if(prefix[6]!==1||prefix.length<64||prefix.readUInt32LE(20)!==1||
      prefix.readUInt16LE(52)!==64)return invalid();
    arch=elfCpu.get(prefix.readUInt16LE(18));
  }else return unsupported();

  if(!arch)return result('UNSUPPORTED','ARCH_UNSUPPORTED');
  const observed=Object.freeze({format,arch});
  if(format!==formats[target.platform])return result('MISMATCH','FORMAT_MISMATCH',observed);
  if(arch!==target.arch)return result('MISMATCH','ARCH_MISMATCH',observed);
  return result('PASS','HEADER_MATCHED',observed);
}
