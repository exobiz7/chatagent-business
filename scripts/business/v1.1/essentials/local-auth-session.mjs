// One local operator session, bound to the existing exact-resource verifier.
// No credential storage, refresh, login or remote logout. A local VALID state
// means last verified and not locally expired, never cached backend authority.
export function createEssentialsLocalAuthSession({verifier,controlPlane,accessToken,now=()=>Date.now()}={}){
  if(typeof verifier?.verifyAccessToken!=='function'||typeof controlPlane?.forSession!=='function'||
    typeof now!=='function')throw Error('BUSINESS_LOCAL_AUTH_CONFIG_INVALID');
  let bearer=accessToken,state=typeof bearer==='string'&&bearer.length?'UNVERIFIED':'SIGNED_OUT';
  accessToken=undefined;
  let expiresAt=null,busy=false;
  const seconds=()=>Math.floor(now()/1000);
  function clear(next){bearer=undefined;expiresAt=null;state=next;}
  function status(){
    if(state==='VALID'&&seconds()>=expiresAt)clear('EXPIRED');
    return Object.freeze({state,expiresAt,ready:false,productRuntimeReady:false});
  }
  function logout(){
    clear('SIGNED_OUT');
    return status();
  }
  function assertAvailable(){
    const current=status().state;
    if(current==='EXPIRED')throw Error('BUSINESS_LOCAL_AUTH_EXPIRED');
    if(current==='SIGNED_OUT'||current==='INVALID')throw Error('BUSINESS_AUTH_REQUIRED');
  }
  async function runNodeCommand(command,input){
    if(!['enroll','node-status'].includes(command))throw Error('BUSINESS_NODE_COMMAND_ARGUMENTS_INVALID');
    assertAvailable();
    if(busy)throw Error('BUSINESS_LOCAL_AUTH_BUSY');
    busy=true;
    try{
      let auth;
      try{
        auth=await verifier.verifyAccessToken(bearer);
      }catch(error){
        if(state!=='SIGNED_OUT'){
          if(error?.code==='ESSENTIALS_AUTH_UNAVAILABLE')state='UNVERIFIED';
          else clear('INVALID');
        }
        throw error;
      }
      // Logout during verification must not allow a late completion to dispatch.
      assertAvailable();
      if(!Number.isSafeInteger(auth?.expiresAt)) {
        clear('INVALID');throw Error('BUSINESS_AUTH_REQUIRED');
      }
      expiresAt=auth.expiresAt;state='VALID';
      assertAvailable();
      const session=controlPlane.forSession(auth,bearer);
      // No awaited work between this check and the call. Logout does not
      // cancel or replay an operation already dispatched to the backend.
      assertAvailable();
      return await (command==='enroll'?session.enrollPersonalNode(input):session.personalNodeStatus(input));
    }finally{busy=false;}
  }
  return Object.freeze({status,logout,runNodeCommand});
}
