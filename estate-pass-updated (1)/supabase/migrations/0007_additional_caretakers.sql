-- Estate Pass Task 8: additional caretakers.
-- Apply after 0006_self_registration.sql. Additive: no earlier migration is edited.
--
-- Background
--  * bootstrap_initial_caretaker (0004) is the owner-only procedure for the FIRST
--    caretaker of an estate. It refuses a second run by design and is unchanged here.
--  * appoint_caretaker_from_application (0006) wraps it, so it can only ever appoint
--    the first caretaker. It is unchanged here too.
--  * Until now there was no way to appoint a second caretaker from an application.
--
-- This migration adds approve_additional_caretaker(application_id): an existing,
-- verified, active caretaker of the same estate approves a pending caretaker
-- application. Identity, role, estate, verification and active status are all read
-- from the database for auth.uid(). Nothing about the approver is accepted as input.

begin;

create or replace function public.approve_additional_caretaker(p_application_id uuid)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  actor public.estate_members;
  app public.caretaker_applications;
  new_member_id uuid;
  now_ts timestamptz := now();
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if p_application_id is null then return jsonb_build_object('ok', false, 'error', 'invalid_application'); end if;

  -- The approver is whoever the database says auth.uid() is: a caretaker whose
  -- membership, verification and account status are all in good standing.
  select * into actor from public.estate_members
    where auth_user_id = uid and role = 'caretaker' and status = 'active'
      and verification_status = 'verified' and account_status = 'active'
    for share;
  if not found then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;

  -- Lock the application so two approvals cannot run at once.
  select * into app from public.caretaker_applications where id = p_application_id for update;
  if not found or app.estate_id is distinct from actor.estate_id then
    -- Same answer for "does not exist" and "another estate": no cross-estate probing.
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if app.auth_user_id = uid then return jsonb_build_object('ok', false, 'error', 'self_approval'); end if;
  if app.status <> 'pending' then return jsonb_build_object('ok', false, 'error', 'not_pending'); end if;
  if not exists (select 1 from public.estates where id = app.estate_id and active = true) then
    return jsonb_build_object('ok', false, 'error', 'estate_inactive');
  end if;
  if exists (select 1 from public.estate_members where auth_user_id = app.auth_user_id) then
    -- register_member makes this impossible through the app. Promoting an existing
    -- resident/security membership is a different trust decision and is not done here.
    return jsonb_build_object('ok', false, 'error', 'applicant_has_membership');
  end if;

  -- 0004's trigger refuses a caretaker row unless this transaction-local marker is on.
  perform set_config('estate_pass.bootstrap_caretaker', 'on', true);
  insert into public.estate_members (
    estate_id, auth_user_id, full_name, email, phone, photo_path, role, status,
    verification_status, account_status, verified_by, verified_at,
    verification_reviewed_by, verification_reviewed_at, verification_reason
  ) values (
    app.estate_id, app.auth_user_id, btrim(app.full_name), app.email, app.phone, app.photo_path,
    'caretaker', 'active', 'verified', 'active', actor.id, now_ts,
    actor.id, now_ts, 'Additional caretaker approved by ' || actor.full_name
  ) returning id into new_member_id;
  -- Switch the marker off again so it cannot leak into later statements in the same transaction.
  perform set_config('estate_pass.bootstrap_caretaker', 'off', true);

  update public.caretaker_applications set status = 'approved', reviewed_at = now_ts where id = app.id;

  insert into public.verification_events (
    estate_id, target_member_id, target_auth_user_id, actor_member_id, actor_auth_user_id,
    action, previous_verification_status, new_verification_status,
    previous_account_status, new_account_status, reason, details
  ) values (
    app.estate_id, new_member_id, app.auth_user_id, actor.id, uid,
    'approved', null, 'verified', null, 'active',
    'Additional caretaker approved by an existing caretaker',
    jsonb_build_object(
      'source', 'approve_additional_caretaker',
      'application_id', app.id,
      'approved_by_member_id', actor.id,
      'approved_by_auth_user_id', uid,
      'approved_by_name', actor.full_name,
      'new_role', 'caretaker'
    )
  );

  return jsonb_build_object('ok', true, 'member_id', new_member_id, 'estate_id', app.estate_id,
    'application_id', app.id, 'approved_by_member_id', actor.id);
end;
$$;

revoke all on function public.approve_additional_caretaker(uuid) from public, anon;
grant execute on function public.approve_additional_caretaker(uuid) to authenticated;

commit;
