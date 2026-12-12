import assert from 'node:assert/strict';
import test from 'node:test';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseNonRootContainerUser} from './container-user.mjs';
import {BusinessExecManager} from '../../business-exec.mjs';

const invalid=/^EXEC_CONTAINER_USER_INVALID$/;

test('numeric non-root users retain their exact UID:GID',()=>{
  assert.deepEqual(parseNonRootContainerUser('501:20'),{uid:501,gid:20,user:'501:20'});
  assert.deepEqual(parseNonRootContainerUser('1000:1000'),{uid:1000,gid:1000,user:'1000:1000'});
});

test('root, missing, named, malformed, and out-of-range users fail closed',()=>{
  for(const value of [undefined,null,{},1000,'','0','root','root:root','null:null',
    '0:0','0:1000','1000:0','00:1000','01:20','501:020','1000',':1000','1000:',
    '-1:1000','1000:-1','1.5:20','1e3:20','501:20:1',' 501:20','501:20 ',
    '501:20\n','501\0:20','4294967295:20','501:4294967295','999999999999999:20']){
    assert.throws(()=>parseNonRootContainerUser(value),{message:invalid},String(value));
  }
});

async function withHostIds(uid,gid,fn){
  const beforeUid=Object.getOwnPropertyDescriptor(process,'getuid');
  const beforeGid=Object.getOwnPropertyDescriptor(process,'getgid');
  Object.defineProperty(process,'getuid',{configurable:true,writable:true,value:uid===null?undefined:()=>uid});
  Object.defineProperty(process,'getgid',{configurable:true,writable:true,value:gid===null?undefined:()=>gid});
  try{return await fn();}
  finally{
    if(beforeUid)Object.defineProperty(process,'getuid',beforeUid);else delete process.getuid;
    if(beforeGid)Object.defineProperty(process,'getgid',beforeGid);else delete process.getgid;
  }
}

function manager(hostRoot){
  const registry={
    organization:()=>({organizationId:'test-org'}),
    resolve:projectId=>({projectId,profile:'STANDARD',hostRoot})
  };
  return new BusinessExecManager(registry,{
    dockerBinary:process.execPath,dockerSha256:'0'.repeat(64),
    imageRef:'test-image',imageId:'sha256:'+'1'.repeat(64),
    ownerId:'a'.repeat(24),instanceId:'11111111-1111-4111-8111-111111111111'
  });
}

test('unsupported host identities are rejected before any Docker process is started',async t=>{
  let calls=0;
  t.mock.method(childProcess,'spawnSync',()=>{calls++;throw Error('UNEXPECTED_DOCKER_CALL');});
  t.mock.method(childProcess,'spawn',()=>{calls++;throw Error('UNEXPECTED_DOCKER_CALL');});
  syncBuiltinESMExports();
  try{
    for(const [uid,gid] of [[0,0],[0,20],[501,0],[null,null]]){
      await withHostIds(uid,gid,async()=>{
        const exec=manager('/unread-test-project');
        await assert.rejects(()=>exec.start({projectId:'test',command:'true'}),{message:invalid});
        assert.equal(exec.starting,false);
        assert.equal(exec.sessions.size,0);
      });
    }
    assert.equal(calls,0);
  }finally{t.mock.restoreAll();syncBuiltinESMExports();}
});

test('inspection rejects root UID:GID and removes the unstarted mock container',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'business-container-user-')));
  const calls=[],containerId='b'.repeat(64),labels={};
  t.mock.method(childProcess,'spawnSync',(_binary,args)=>{
    calls.push(args);
    if(args[0]==='create'){
      for(let at=0;at<args.length;at++){
        if(args[at]!=='--label')continue;
        const label=args[++at],equals=label.indexOf('=');
        labels[label.slice(0,equals)]=label.slice(equals+1);
      }
      return {status:0,stdout:containerId,stderr:''};
    }
    if(args[0]==='inspect')return {status:0,stdout:JSON.stringify([{
      Image:'sha256:'+'1'.repeat(64),
      HostConfig:{ReadonlyRootfs:true,NetworkMode:'none',Privileged:false,CapDrop:['ALL'],
        PidsLimit:128,SecurityOpt:['no-new-privileges=true'],Tmpfs:{'/tmp':'rw,nosuid,nodev'}},
      Config:{User:'0:0',Labels:labels,Env:[]},
      Mounts:[{Destination:'/project',Source:root,RW:true}]
    }]),stderr:''};
    if(args[0]==='rm')return {status:0,stdout:'',stderr:''};
    throw Error('UNEXPECTED_DOCKER_CALL');
  });
  t.mock.method(childProcess,'spawn',()=>{throw Error('UNEXPECTED_CONTAINER_START');});
  syncBuiltinESMExports();
  try{
    await withHostIds(501,20,async()=>{
      await assert.rejects(()=>manager(root).start({projectId:'test',command:'true'}),{message:'EXEC_ISOLATION_INVALID'});
    });
    assert.deepEqual(calls.map(args=>args[0]),['create','inspect','rm']);
    assert.equal(calls[0][calls[0].indexOf('--user')+1],'501:20');
    assert.deepEqual(calls[2],['rm','-f',containerId]);
  }finally{t.mock.restoreAll();syncBuiltinESMExports();rmSync(root,{recursive:true,force:true});}
});
