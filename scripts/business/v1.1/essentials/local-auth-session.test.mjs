import assert from 'node:assert/strict';
import test from 'node:test';
import {createEssentialsLocalAuthSession} from './local-auth-session.mjs';

test('local verified session gates enrollment and status, expires and logs out without external login',async()=>{
  let time=1000000,verified=0,dispatched=0,release;
  const token='synthetic-only',input={nodeId:'local-node',organizationSlug:'synthetic-org'};
  const auth={expiresAt:1002},verifier={async verifyAccessToken(value){
    assert.equal(value,token);verified++;return auth;
  }};
  const controlPlane={forSession(value,bearer){
    assert.equal(value,auth);assert.equal(bearer,token);
    return {personalNodeStatus:async actual=>{assert.equal(actual,input);dispatched++;return {lifecycle:'PENDING'};},
      enrollPersonalNode:async actual=>{assert.equal(actual,input);dispatched++;return {lifecycle:'PENDING'};}};
  }};
  const make=(extra={})=>createEssentialsLocalAuthSession({verifier,controlPlane,accessToken:token,now:()=>time,...extra});
  const session=make();
  assert.deepEqual(session.status(),{state:'UNVERIFIED',expiresAt:null,ready:false,productRuntimeReady:false});
  assert.deepEqual(await session.runNodeCommand('node-status',input),{lifecycle:'PENDING'});
  assert.equal(session.status().state,'VALID');
  await session.runNodeCommand('enroll',input);
  assert.equal(verified,2);assert.equal(dispatched,2);
  time=1002000;assert.equal(session.status().state,'EXPIRED');
  await assert.rejects(()=>session.runNodeCommand('node-status',input),/BUSINESS_LOCAL_AUTH_EXPIRED/);
  assert.equal(dispatched,2);
  assert.equal(session.logout().state,'SIGNED_OUT');
  await assert.rejects(()=>session.runNodeCommand('enroll',input),/BUSINESS_AUTH_REQUIRED/);
  time=1000000;
  const pending=make({verifier:{verifyAccessToken:()=>new Promise(resolve=>{release=resolve;})}});
  const action=pending.runNodeCommand('enroll',input);
  pending.logout();release(auth);
  await assert.rejects(()=>action,/BUSINESS_AUTH_REQUIRED/);
  assert.equal(pending.status().state,'SIGNED_OUT');assert.equal(dispatched,2);
  const absent=make({accessToken:undefined});
  await assert.rejects(()=>absent.runNodeCommand('node-status',input),/BUSINESS_AUTH_REQUIRED/);
  assert.equal(absent.status().state,'SIGNED_OUT');
  assert.equal(JSON.stringify(session.status()).includes(token),false);
});
