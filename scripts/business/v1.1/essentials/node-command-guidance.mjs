// Presentation only: never retry, authenticate, or execute a command here.
const actions=Object.freeze({
  BUSINESS_LOCAL_AUTH_EXPIRED:['SESSION_EXPIRED','Obtain a current session from the approved client before continuing.'],
  BUSINESS_AUTH_REQUIRED:['AUTH_REQUIRED','An authenticated session is required. Use the approved client before continuing.'],
  ESSENTIALS_AUTH_INVALID_TOKEN:['AUTH_INVALID','The supplied session is invalid or expired. Use the approved client to obtain a valid session.'],
  ESSENTIALS_AUTH_FORBIDDEN:['ACCESS_DENIED','Check your authorized organization and active membership. Do not bypass the denial.'],
  BUSINESS_CONTROL_CONTEXT_MISMATCH:['ACCESS_DENIED','Check the expected organization against your authorized membership.'],
  ESSENTIALS_AUTH_UNAVAILABLE:['AUTH_UNAVAILABLE','Authentication could not be confirmed. Check service availability before continuing.'],
  BUSINESS_AUTH_STDIN_REQUIRED:['AUTH_INPUT_REQUIRED','Use the existing approved-client input flow; do not enter credentials on the command line.'],
  BUSINESS_AUTH_INPUT_INVALID:['AUTH_INPUT_INVALID','The existing approved-client input was missing or invalid. Check the input flow.'],
  BUSINESS_AUTH_INPUT_TIMEOUT:['AUTH_INPUT_TIMEOUT','The existing approved-client input did not arrive in time. Check the input flow.'],
  BUSINESS_NODE_ENROLLMENT_UNCERTAIN:['ENROLLMENT_UNCONFIRMED','Check node-status before any further enrollment; preserve the original operation UUID.'],
  BUSINESS_NODE_ENROLLMENT_STATUS_UNCONFIRMED:['ENROLLMENT_UNCONFIRMED','Check node-status before any further enrollment; preserve the original operation UUID.']
});
export function describeNodeCommandFailure(command,errorCode){
  if(!['enroll','node-status'].includes(command))throw Error('BUSINESS_NODE_COMMAND_ARGUMENTS_INVALID');
  const [reason,message]=Object.hasOwn(actions,errorCode)?actions[errorCode]:
    ['COMMAND_FAILED','Check the reported error before continuing.'];
  return Object.freeze({reason,
    nextAction:command==='enroll'?message+' Do not automatically repeat enrollment.':message,
    automaticRetry:false,productRuntimeReady:false});
}
