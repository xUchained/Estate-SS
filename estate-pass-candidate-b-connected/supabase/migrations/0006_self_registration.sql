-- Estate Pass Task 7: self sign-up (resident, security, caretaker).
-- Apply after 0005_credential_key_vault.sql. Additive: no earlier migration is edited.
--
-- Rules this migration keeps:
--  * Sign-up never grants access. A resident or security sign-up becomes a PENDING
--    estate_members row (migration 0004 forces that in a trigger). The caretaker reviews it.
--  * A caretaker sign-up never creates a caretaker membership. It is stored as an
--    APPLICATION. Only the trusted owner can appoint the caretaker, using
--    appoint_caretaker_from_application() in the SQL Editor (it reuses
--    bootstrap_initial_caretaker from 0004).
--  * The role is chosen by the person signing up, so it is only ever used to create a
--    pending row or an application. It is never trusted for access (my_role() still
--    needs verification_status = verified).
--  * A sign-up photograph is uploaded to signup/{auth user id}/avatar.ext before the
--    membership row exists, so the storage policies below allow exactly that folder.

begin;

-- ---------------------------------------------------------------------------
-- Caretaker applications (no access, no role)
-- ---------------------------------------------------------------------------
create table if not exists public.caretaker_applications (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  phone text not null,
  email text not null,
  photo_path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.caretaker_applications enable row level security;
-- No policies on purpose: browsers cannot read or write this table. Only the
-- security-definer functions below and the project owner can.
revoke all on public.caretaker_applications from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Storage: sign-up photographs
-- ---------------------------------------------------------------------------
create or replace function public.signup_photo_readable(p_path text)
returns boolean language plpgsql stable security definer set search_path = public
as $$
declare owner_uid uuid;
declare viewer text := public.my_role();
begin
  if (storage.foldername(p_path))[1] is distinct from 'signup' then return false; end if;
  begin
    owner_uid := (storage.foldername(p_path))[2]::uuid;
  exception when others then
    return false;
  end;
  if owner_uid = auth.uid() then return true; end if;
  if viewer is null then return false; end if;
  return exists (
    select 1 from public.estate_members t
    where t.auth_user_id = owner_uid
      and t.estate_id = public.my_estate_id()
      and (
        viewer = 'caretaker'
        or (
          t.verification_status = 'verified' and t.account_status = 'active'
          and (
            (viewer = 'security' and t.role in ('resident', 'security', 'caretaker'))
            or (viewer = 'resident' and t.role in ('security', 'caretaker'))
          )
        )
      )
  );
end;
$$;
revoke all on function public.signup_photo_readable(text) from public, anon;
grant execute on function public.signup_photo_readable(text) to authenticated;

drop policy if exists signup_photo_read on storage.objects;
create policy signup_photo_read on storage.objects for select to authenticated
using (bucket_id = 'estate-assets' and public.signup_photo_readable(name));

drop policy if exists signup_photo_insert on storage.objects;
create policy signup_photo_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'estate-assets'
  and (storage.foldername(name))[1] = 'signup'
  and (storage.foldername(name))[2] = auth.uid()::text
  and name ~ '^signup/[0-9a-f-]{36}/avatar\.(jpg|png|webp)$'
);

drop policy if exists signup_photo_update on storage.objects;
create policy signup_photo_update on storage.objects for update to authenticated
using (
  bucket_id = 'estate-assets'
  and (storage.foldername(name))[1] = 'signup'
  and (storage.foldername(name))[2] = auth.uid()::text
);

-- ---------------------------------------------------------------------------
-- register_member: called by the signed-in new user right after Auth sign-up
-- ---------------------------------------------------------------------------
create or replace function public.register_member(
  p_role text, p_name text, p_phone text, p_flat text, p_email text, p_photo_path text
)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
  nm text := btrim(coalesce(p_name, ''));
  ph text := public.normalize_contact_phone(p_phone);
  flat text := nullif(btrim(coalesce(p_flat, '')), '');
  mail text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  auth_mail text;
  estate uuid;
  estate_count int;
  new_id uuid;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if p_role is null or p_role not in ('resident', 'security', 'caretaker') then
    return jsonb_build_object('ok', false, 'error', 'invalid_role');
  end if;
  if char_length(nm) < 2 or char_length(nm) > 120 then return jsonb_build_object('ok', false, 'error', 'invalid_name'); end if;
  if ph is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  if p_role = 'resident' and (flat is null or char_length(flat) > 40) then
    return jsonb_build_object('ok', false, 'error', 'invalid_flat');
  end if;
  if p_role <> 'resident' then flat := null; end if;
  if p_role = 'caretaker' and (mail is null or char_length(mail) > 200 or mail !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    return jsonb_build_object('ok', false, 'error', 'invalid_email');
  end if;
  if p_role <> 'caretaker' then mail := null; end if;

  if p_photo_path is null or p_photo_path !~ ('^signup/' || uid::text || '/avatar\.(jpg|png|webp)$') then
    return jsonb_build_object('ok', false, 'error', 'photo_required');
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'estate-assets' and name = p_photo_path) then
    return jsonb_build_object('ok', false, 'error', 'photo_required');
  end if;

  if exists (select 1 from public.estate_members where auth_user_id = uid)
     or exists (select 1 from public.caretaker_applications where auth_user_id = uid) then
    return jsonb_build_object('ok', false, 'error', 'already_registered');
  end if;

  -- The sign-in identity must match what was typed, so a phone number cannot be
  -- recorded against an account that logs in with a different one.
  select lower(email) into auth_mail from auth.users where id = uid;
  if p_role = 'caretaker' then
    if auth_mail is distinct from mail then return jsonb_build_object('ok', false, 'error', 'identity_mismatch'); end if;
  else
    if split_part(coalesce(auth_mail, ''), '@', 1) is distinct from regexp_replace(ph, '[^0-9]', '', 'g') then
      return jsonb_build_object('ok', false, 'error', 'identity_mismatch');
    end if;
  end if;

  select count(*) into estate_count from public.estates where active = true;
  if estate_count = 0 then return jsonb_build_object('ok', false, 'error', 'no_estate'); end if;
  if estate_count > 1 then return jsonb_build_object('ok', false, 'error', 'estate_required'); end if;
  select id into estate from public.estates where active = true limit 1;

  if p_role = 'caretaker' then
    insert into public.caretaker_applications (estate_id, auth_user_id, full_name, phone, email, photo_path)
    values (estate, uid, nm, ph, mail, p_photo_path);
    return jsonb_build_object('ok', true, 'pending_caretaker', true);
  end if;

  -- Migration 0004's trigger forces verification_status = 'pending' for these roles.
  insert into public.estate_members (estate_id, auth_user_id, full_name, phone, photo_path, role, apartment, status)
  values (estate, uid, nm, ph, p_photo_path, p_role, flat, 'active')
  returning id into new_id;
  return public.my_profile();
end;
$$;
revoke all on function public.register_member(text, text, text, text, text, text) from public, anon;
grant execute on function public.register_member(text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- my_signup_status: lets a caretaker applicant (who has no membership yet) see
-- that the application was received.
-- ---------------------------------------------------------------------------
create or replace function public.my_signup_status()
returns jsonb language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('ok', true, 'role', 'caretaker', 'status', a.status, 'name', a.full_name)
       from public.caretaker_applications a where a.auth_user_id = auth.uid()),
    jsonb_build_object('ok', false)
  );
$$;
revoke all on function public.my_signup_status() from public, anon;
grant execute on function public.my_signup_status() to authenticated;

-- ---------------------------------------------------------------------------
-- Owner-only: appoint the caretaker from a sign-up application.
-- Run in the SQL Editor (see supabase/bootstrap/appoint_caretaker.sql).
-- ---------------------------------------------------------------------------
create or replace function public.appoint_caretaker_from_application(p_auth_user_id uuid, p_operator_label text)
returns jsonb language plpgsql security definer set search_path = public, auth
as $$
declare app public.caretaker_applications; res jsonb;
begin
  select * into app from public.caretaker_applications
    where auth_user_id = p_auth_user_id and status = 'pending' for update;
  if not found then raise exception 'no pending caretaker application for this user'; end if;
  res := public.bootstrap_initial_caretaker(app.auth_user_id, app.estate_id, app.full_name, app.email, app.phone, p_operator_label);
  update public.estate_members set photo_path = app.photo_path where id = (res->>'member_id')::uuid;
  update public.caretaker_applications set status = 'approved', reviewed_at = now() where id = app.id;
  return res;
end;
$$;
revoke all on function public.appoint_caretaker_from_application(uuid, text) from public, anon, authenticated;

commit;
