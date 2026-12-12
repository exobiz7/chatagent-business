begin;

-- Narrow user-scoped authority lookup for the Essentials OAuth gateway.
-- The gateway validates exact issuer/resource/client before calling this RPC.
-- No caller-supplied user, session, role or organization is accepted.
create or replace function public.bc_auth_session_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb;
  v_user uuid;
  v_session uuid;
  v_client text;
  v_member record;
begin
  v_claims := auth.jwt();
  v_user := auth.uid();
  if v_user is null
    or (v_claims->>'role') is distinct from 'authenticated'
    or (v_claims->'is_anonymous') is distinct from 'false'::jsonb
    or coalesce(v_claims->>'session_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then
    raise exception 'BUSINESS_AUTH_REQUIRED' using errcode = '28000';
  end if;
  v_session := (v_claims->>'session_id')::uuid;
  v_client := v_claims->>'client_id';
  if v_client is null or length(v_client) not between 1 and 256
    or v_client ~ '[[:space:][:cntrl:]]'
  then
    raise exception 'BUSINESS_AUTH_REQUIRED' using errcode = '28000';
  end if;

  -- Supabase removes signed-out sessions. not_after is nullable; when set it
  -- must still be in the future. This does not change project session policy.
  if not exists (
    select 1 from auth.sessions s
    where s.id = v_session and s.user_id = v_user
      and (s.not_after is null or s.not_after > now())
  ) then
    raise exception 'BUSINESS_AUTH_SESSION_REVOKED' using errcode = '28000';
  end if;

  select * into v_member from private_business_control._current_member();
  return jsonb_build_object(
    'active', true,
    'subject', v_user::text,
    'sessionId', v_session::text,
    'clientId', v_client,
    'organizationId', v_member.organization_id::text,
    'organizationSlug', v_member.organization_slug,
    'memberRole', v_member.member_role
  );
end;
$$;

revoke all on function public.bc_auth_session_context() from public, anon, service_role;
grant execute on function public.bc_auth_session_context() to authenticated;

commit;
