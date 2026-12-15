// Decision only. A health response or its absence is not an exclusive launch
// reservation or authenticated OS process ownership. No effect is authorized.
export function describeLocalLifecycleDecision(command,status){
  if(!['start','stop'].includes(command))throw Error('BUSINESS_LOCAL_LIFECYCLE_ARGUMENTS_INVALID');
  const matching=status?.localIdentity==='VALIDATED'&&
    status?.observation==='MATCHING_INSTANCE_RESPONDED';
  const reason=status?.reason==='BUSINESS_NATIVE_ADAPTER_UNAVAILABLE'?
    'BUSINESS_NATIVE_ADAPTER_UNAVAILABLE':
    command==='stop'?'BUSINESS_LOCAL_PROCESS_OWNERSHIP_UNCONFIRMED':
    matching?'BUSINESS_LOCAL_START_INSTANCE_OBSERVED':'BUSINESS_LOCAL_START_EXCLUSIVITY_UNCONFIRMED';
  return Object.freeze({command,reason,observation:matching?'MATCHING_INSTANCE_RESPONDED':'UNCONFIRMED',
    executionState:'UNCONFIRMED',processOwnership:'UNCONFIRMED',allowed:false,
    ready:false,productRuntimeReady:false});
}
