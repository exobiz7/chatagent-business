// Container identity is independent of the host OS. Never accept names, root,
// missing host identities, or an implicit/default container user.
const NUMERIC_USER=/^([1-9][0-9]{0,9}):([1-9][0-9]{0,9})$/;
const MAX_ID=0xffff_fffe;

export function parseNonRootContainerUser(value){
  const match=typeof value==='string'?NUMERIC_USER.exec(value):null;
  if(!match||match[0]!==value)throw Error('EXEC_CONTAINER_USER_INVALID');
  const uid=Number(match[1]),gid=Number(match[2]);
  if(uid>MAX_ID||gid>MAX_ID)throw Error('EXEC_CONTAINER_USER_INVALID');
  return Object.freeze({uid,gid,user:value});
}
