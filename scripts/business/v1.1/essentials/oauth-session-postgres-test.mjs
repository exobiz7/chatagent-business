import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

// Real SQL verification in a disposable PostgreSQL container only. No external
// connection string, host mount or published port is accepted by this runner.
const args=process.argv.slice(2);
assert.ok(args.length===0||(args.length===1&&args[0]==='--allow-unavailable'),
  'Usage: node oauth-session-postgres-test.mjs [--allow-unavailable]');
const allowUnavailable=args.includes('--allow-unavailable');
const container='chatagent-essentials-auth-pg16-'+process.pid+'-'+randomUUID().slice(0,8);
const user='20000000-0000-4000-8000-000000000001';
const other='20000000-0000-4000-8000-000000000002';
const outsider='20000000-0000-4000-8000-000000000003';
const organization='20000000-0000-4000-8000-000000000004';
const client='20000000-0000-4000-8000-000000000005';
const session='30000000-0000-4000-8000-000000000001';
const otherSession='30000000-0000-4000-8000-000000000002';
const outsiderSession='30000000-0000-4000-8000-000000000003';
const run=(command,{input,allowFailure=false,timeout=30000}={})=>{
  const result=spawnSync('docker',command,{input,encoding:'utf8',maxBuffer:4*1024*1024,timeout});
  if(!allowFailure&&(result.error||result.status!==0))
    throw Error('ESSENTIALS_AUTH_POSTGRES_FAILED: '+String(result.stderr||result.error?.message||''));
  return result;
};
const psql=(sql,options={})=>run([
  'exec','-i',container,'psql','-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'
],{...options,input:sql});
const claims=(overrides={})=>({
  sub:user,session_id:session,client_id:client,role:'authenticated',is_anonymous:false,...overrides
});
const asUser=(payload,sql='select public.bc_auth_session_context();',options={})=>
  psql(`set request.jwt.claims='${JSON.stringify(payload)}'; set role authenticated;\n${sql}`,options);
const jsonResult=result=>JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).at(-1));
const denied=(payload,expected)=>{
  const result=asUser(payload,undefined,{allowFailure:true});
  assert.notEqual(result.status,0);
  assert.match(String(result.stderr),expected);
};

async function main(){
  const available=run(['version','--format','{{.Server.Version}}'],{allowFailure:true,timeout:10000});
  if(available.error||available.status!==0){
    if(allowUnavailable){
      console.log('SKIP ESSENTIALS_AUTH_SESSION_POSTGRES: Docker unavailable; SQL NOT_EXECUTED');
      return;
    }
    throw Error('ESSENTIALS_AUTH_SESSION_POSTGRES_REQUIRES_DOCKER');
  }
  try{
    run(['run','-d','--name',container,'--network','none',
      '-e','POSTGRES_PASSWORD=essentials-disposable-test-only','postgres:16-alpine'],{timeout:120000});
    let ready=false,consecutive=0;
    for(let attempt=0;attempt<60;attempt++){
      const probe=psql('select 1;',{allowFailure:true});
      consecutive=probe.status===0?consecutive+1:0;
      if(consecutive>=3){ready=true;break;}
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    assert.equal(ready,true,'Disposable PostgreSQL did not become ready');
    psql(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin;
      create schema auth;
      create table auth.users(
        id uuid primary key, email text, confirmed_at timestamptz,
        is_anonymous boolean not null default false,
        raw_user_meta_data jsonb not null default '{}'::jsonb
      );
      create table auth.sessions(
        id uuid primary key, user_id uuid not null references auth.users(id), not_after timestamptz
      );
      create function auth.jwt() returns jsonb language sql stable set search_path='' as $$
        select coalesce(nullif(pg_catalog.current_setting('request.jwt.claims',true),''),'{}')::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable set search_path='' as $$
        select nullif(auth.jwt()->>'sub','')::uuid
      $$;
    `);
    for(const file of [
      '20261007161000_business_v11_bs1_control_foundation.sql',
      '20261007170000_business_v11_bs1_member_identity.sql',
      '20261212093000_business_essentials_auth_session_context.sql'
    ])psql(readFileSync(new URL('../../../../supabase/migrations/'+file,import.meta.url),'utf8'));
    psql(`
      insert into auth.users(id) values ('${user}'),('${other}'),('${outsider}');
      insert into private_business_control.organizations(id,slug,display_name)
        values ('${organization}','essentials-auth-test','Disposable Auth Test');
      insert into private_business_control.organization_members(organization_id,user_id,role)
        values ('${organization}','${user}','ADMIN'),('${organization}','${other}','MEMBER');
      insert into auth.sessions(id,user_id)
        values ('${session}','${user}'),('${otherSession}','${other}'),('${outsiderSession}','${outsider}');
    `);
    const expected={active:true,subject:user,sessionId:session,clientId:client,
      organizationId:organization,organizationSlug:'essentials-auth-test',memberRole:'ADMIN'};
    assert.deepEqual(jsonResult(asUser(claims())),expected);
    assert.equal(jsonResult(asUser(claims({sub:other,session_id:otherSession}))).subject,other);

    // Fresh same-user session binding, including deletion on sign-out.
    denied(claims({sub:other}),/BUSINESS_AUTH_SESSION_REVOKED/);
    denied(claims({session_id:organization}),/BUSINESS_AUTH_SESSION_REVOKED/);
    psql(`update auth.sessions set not_after=now()+interval '1 hour' where id='${session}';`);
    assert.deepEqual(jsonResult(asUser(claims())),expected);
    psql(`update auth.sessions set not_after=now()-interval '1 second' where id='${session}';`);
    denied(claims(),/BUSINESS_AUTH_SESSION_REVOKED/);
    psql(`delete from auth.sessions where id='${session}';`);
    denied(claims(),/BUSINESS_AUTH_SESSION_REVOKED/);
    psql(`insert into auth.sessions(id,user_id) values ('${session}','${user}');`);

    // Identity and session fields come from signed request claims, never args.
    for(const invalid of [
      {},claims({session_id:undefined}),claims({session_id:'malformed'}),
      claims({client_id:undefined}),claims({client_id:'bad client'}),
      claims({is_anonymous:true}),claims({is_anonymous:undefined}),claims({role:'service_role'})
    ])denied(invalid,/BUSINESS_AUTH_REQUIRED/);
    denied(claims({sub:outsider,session_id:outsiderSession}),/BUSINESS_MEMBER_NOT_FOUND/);
    psql(`update private_business_control.organization_members
      set member_state='REVOKED',revoked_at=now() where user_id='${user}';`);
    denied(claims(),/BUSINESS_MEMBER_REVOKED/);

    for(const role of ['anon','service_role']){
      const result=psql(`set role ${role}; select public.bc_auth_session_context();`,{allowFailure:true});
      assert.notEqual(result.status,0);
      assert.match(String(result.stderr),/permission denied.*bc_auth_session_context/i);
    }
    for(const table of ['auth.sessions','private_business_control.organization_members']){
      const result=asUser(claims(),`select * from ${table};`,{allowFailure:true});
      assert.notEqual(result.status,0);
      assert.match(String(result.stderr),/permission denied/i);
    }
    console.log('PASS real PostgreSQL16 applies Essentials auth session migration');
    console.log('PASS active same-user session/member context, expiry, sign-out, revocation and role boundaries');
    console.log('ESSENTIALS_AUTH_SESSION_POSTGRES=PASS');
  }finally{
    run(['rm','-f',container],{allowFailure:true});
  }
}
await main();
