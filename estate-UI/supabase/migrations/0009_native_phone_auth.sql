-- Estate Pass: native phone-number authentication.
-- Apply after 0008_initial_caretaker_signup_gate.sql. Additive: migrations 0001-0008 are not edited.
--
-- Residents and Security now register and log in with Supabase native phone/password Auth
-- (auth.signUp({ phone, password }) / signInWithPassword({ phone, password })). The artificial
-- "<digits>@<domain>" email identity is no longer used. Caretakers still use email + password.
--
--  * register_member (replaced; same signature and grants): the ONLY change from 0008 is the
--    identity check. Resident and Security: auth.users.phone must equal the normalised phone
--    supplied. Caretaker: auth.users.email must equal the supplied email (unchanged).
--    Every other rule from 0008 is copied unchanged: caretaker_signup_closed gate, role, name,
--    phone, flat and email validation, photo checks, already_registered, estate selection,
--    caretaker application path and the pending verification path.
--  * No table changes and no data migration. Accounts created earlier with the artificial email
--    identity have no auth.users.phone, so they can no longer pass the Resident/Security identity
--    check for a NEW registration. Existing members with a membership row are unaffected in the
--    database, but they cannot log in by phone until their Auth user is given that phone
--    (see HANDOVER.md). Staging data created under 0006-0008 should be recreated.

begin;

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
  auth_phone text;
  estate uuid;
  estate_count int;
  new_id uuid;
begin
  if uid is null then return jsonb_build_object('ok', false, 'error', 'not_signed_in'); end if;
  if p_role is null or p_role not in ('resident', 'security', 'caretaker') then
    return jsonb_build_object('ok', false, 'error', 'invalid_role');
  end if;
  -- Task 9 (kept from 0008): caretaker sign-up closes for good once the initial caretaker has been appointed.
  -- estate_caretaker_bootstraps is the authoritative record. This runs before any other
  -- caretaker check, so a client that skips the interface is refused here.
  if p_role = 'caretaker' and exists (
    select 1 from public.estate_caretaker_bootstraps b
    join public.estates e on e.id = b.estate_id
    where e.active = true
  ) then
    return jsonb_build_object('ok', false, 'error', 'caretaker_signup_closed');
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

  -- Task 10: the sign-in identity must match what was typed. Caretakers sign in with an email
  -- (auth.users.email). Residents and Security sign in with a native Supabase phone identity
  -- (auth.users.phone), so the phone recorded on the member cannot differ from the one that logs in.
  -- Supabase stores auth.users.phone as digits without the leading "+", so both sides are compared
  -- as digits only. The typed phone was normalised to E.164 above (Nigerian forms and +international).
  select lower(email), phone into auth_mail, auth_phone from auth.users where id = uid;
  if p_role = 'caretaker' then
    if auth_mail is distinct from mail then return jsonb_build_object('ok', false, 'error', 'identity_mismatch'); end if;
  else
    if nullif(regexp_replace(coalesce(auth_phone, ''), '[^0-9]', '', 'g'), '') is distinct from regexp_replace(ph, '[^0-9]', '', 'g') then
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

commit;
