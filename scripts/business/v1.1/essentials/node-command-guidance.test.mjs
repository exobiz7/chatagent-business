import assert from 'node:assert/strict';
import test from 'node:test';
import {describeNodeCommandFailure} from './node-command-guidance.mjs';
test('node command failure guidance distinguishes session denial from uncertain enrollment',()=>{
  const cases={BUSINESS_LOCAL_AUTH_EXPIRED:'SESSION_EXPIRED',BUSINESS_AUTH_REQUIRED:'AUTH_REQUIRED',
    ESSENTIALS_AUTH_INVALID_TOKEN:'AUTH_INVALID',ESSENTIALS_AUTH_FORBIDDEN:'ACCESS_DENIED',
    BUSINESS_CONTROL_CONTEXT_MISMATCH:'ACCESS_DENIED',ESSENTIALS_AUTH_UNAVAILABLE:'AUTH_UNAVAILABLE',
    BUSINESS_AUTH_STDIN_REQUIRED:'AUTH_INPUT_REQUIRED',BUSINESS_AUTH_INPUT_INVALID:'AUTH_INPUT_INVALID',
    BUSINESS_AUTH_INPUT_TIMEOUT:'AUTH_INPUT_TIMEOUT',BUSINESS_NODE_ENROLLMENT_UNCERTAIN:'ENROLLMENT_UNCONFIRMED',
    BUSINESS_NODE_ENROLLMENT_STATUS_UNCONFIRMED:'ENROLLMENT_UNCONFIRMED'};
  for(const [code,reason] of Object.entries(cases)){
    for(const command of ['enroll','node-status']){
      const result=describeNodeCommandFailure(command,code);
      assert.equal(result.reason,reason);assert.equal(result.automaticRetry,false);
      assert.equal(result.productRuntimeReady,false);
      if(command==='enroll')assert.match(result.nextAction,/Do not automatically repeat enrollment/);
    }
  }
  assert.match(describeNodeCommandFailure('enroll','BUSINESS_NODE_ENROLLMENT_UNCERTAIN').nextAction,/Check node-status.*original operation UUID/);
  assert.match(describeNodeCommandFailure('node-status','ESSENTIALS_AUTH_INVALID_TOKEN').nextAction,/invalid or expired/);
  assert.match(describeNodeCommandFailure('node-status','ESSENTIALS_AUTH_FORBIDDEN').nextAction,/Do not bypass/);
  for(const code of ['__proto__','constructor','SYNTHETIC_SECRET_NEVER_ECHO']){
    const result=describeNodeCommandFailure('enroll',code);
    assert.equal(result.reason,'COMMAND_FAILED');assert.ok(!JSON.stringify(result).includes(code));
  }
});
