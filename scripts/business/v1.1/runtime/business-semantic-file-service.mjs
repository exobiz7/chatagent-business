import {promises as fs} from 'node:fs';
import {isAbsolute,join,sep} from 'node:path';
import {BusinessSafeFileService} from './business-safe-file-service.mjs';
import {nativeMoveExclusive,nativeDeleteBounded} from './business-native-path-effects.mjs';

const SHA=/^[a-f0-9]{64}$/;
const fail=code=>{throw Error(code);};
const within=(child,parent)=>child===parent||child.startsWith(parent+sep);

export class BusinessSemanticFileService extends BusinessSafeFileService{
  constructor(options={}){
    super(options);
    for(const key of ['nativeMoveBinary','nativeMoveSha256','nativeDeleteBinary','nativeDeleteSha256'])
      if(typeof this.nativeConfig[key]!=='string'||!this.nativeConfig[key])fail('BUSINESS_SEMANTIC_FILE_SERVICE_CONFIG_INVALID');
  }

  _effectClass(tool){
    if(tool==='fs_move_path')return 'MOVE';
    if(tool==='fs_delete_path')return 'DELETE';
    return super._effectClass(tool);
  }
  async #resolvedPath(root,relativePath,{leafMayMissing=false}={}){
    if(typeof root!=='string'||!isAbsolute(root))fail('BUSINESS_RUNTIME_ROUTE_INVALID');
    const rootStat=await fs.lstat(root);if(!rootStat.isDirectory()||rootStat.isSymbolicLink())fail('BUSINESS_RUNTIME_ROUTE_INVALID');
    const canonicalRoot=await fs.realpath(root),parts=this._relative(relativePath).split('/');let current=canonicalRoot;
    for(const [i,part] of parts.entries()){
      current=join(current,part);
      try{
        const st=await fs.lstat(current);if(st.isSymbolicLink())fail('BUSINESS_SYMLINK_DENIED');
        if(i<parts.length-1&&!st.isDirectory())fail('BUSINESS_PARENT_NOT_DIRECTORY');
      }catch(e){
        if(e?.code==='ENOENT'&&leafMayMissing&&i===parts.length-1)return {absolute:current,missing:true,root:canonicalRoot};
        if(e?.code==='ENOENT')fail(i<parts.length-1?'BUSINESS_PARENT_NOT_FOUND':'BUSINESS_PATH_NOT_FOUND');
        throw e;
      }
    }
    const real=await fs.realpath(current);if(!within(real,canonicalRoot))fail('BUSINESS_PATH_ESCAPE');
    return {absolute:real,missing:false,root:canonicalRoot};
  }
  #assertMutationProfile(ctx){if(ctx.auth.projectProfile==='READ_ONLY')fail('BUSINESS_PROFILE_DENIED');}

  async movePath(args={}){
    const ctx=await this._context({...args,tool:'fs_move_path'});
    const sourceRelativePath=this._relative(args.sourceRelativePath),destinationRelativePath=this._relative(args.destinationRelativePath);
    if(sourceRelativePath===destinationRelativePath)fail('BUSINESS_MOVE_SAME_PATH');
    if(!(args.expectedSourceSha256===undefined||args.expectedSourceSha256===null||SHA.test(args.expectedSourceSha256)))fail('BUSINESS_WRITE_INVALID');
    const source=await this.#resolvedPath(ctx.route.localProjectRoot,sourceRelativePath),destination=await this.#resolvedPath(ctx.route.localProjectRoot,destinationRelativePath,{leafMayMissing:true});
    if(!destination.missing)fail('BUSINESS_DESTINATION_EXISTS');
    return this._mutate(ctx,{tool:'fs_move_path',targetRelativePaths:[sourceRelativePath,destinationRelativePath],preconditionDigest:args.expectedSourceSha256??null},async()=>{
      this.#assertMutationProfile(ctx);
      const result=await nativeMoveExclusive({binary:this.nativeConfig.nativeMoveBinary,expectedBinarySha256:this.nativeConfig.nativeMoveSha256,
        source:source.absolute,destination:destination.absolute,expectedSourceSha256:args.expectedSourceSha256??null});
      return {projectId:ctx.projectId,sourceRelativePath,destinationRelativePath,...result};
    });
  }
  async deletePath(args={}){
    const ctx=await this._context({...args,tool:'fs_delete_path'});
    const path=this._relative(args.relativePath),expectedKind=args.expectedKind;
    if(!['regular_file','empty_directory'].includes(expectedKind))fail('BUSINESS_DELETE_KIND_INVALID');
    if(expectedKind==='regular_file'&&!SHA.test(args.expectedSha256??''))fail('BUSINESS_DELETE_PRECONDITION_REQUIRED');
    if(expectedKind==='empty_directory'&&args.expectedSha256!==undefined)fail('BUSINESS_DELETE_PRECONDITION_INVALID');
    const target=await this.#resolvedPath(ctx.route.localProjectRoot,path);
    return this._mutate(ctx,{tool:'fs_delete_path',targetRelativePaths:[path],preconditionDigest:args.expectedSha256??null},async()=>{
      this.#assertMutationProfile(ctx);
      const result=await nativeDeleteBounded({binary:this.nativeConfig.nativeDeleteBinary,expectedBinarySha256:this.nativeConfig.nativeDeleteSha256,
        target:target.absolute,expectedKind,expectedSha256:args.expectedSha256??null});
      return {projectId:ctx.projectId,relativePath:path,...result};
    });
  }
}
