-- Estate Pass Task 9: initial caretaker sign-up gate.
-- Apply after 0007_additional_caretakers.sql. Additive: migrations 0001-0007 are not edited.
--
-- Rule: the Caretaker sign-up option exists only until the estate's first caretaker has
-- been appointed. estate_caretaker_bootstraps (0004) is the authoritative record of that
-- appointment, whichever route the owner used (initial_caretaker.sql or
-- appoint_caretaker.sql).
--
--  * caretaker_signup_available(): returns only true or false and may be called before
--    login. True only when exactly one active estate exists and it has no bootstrap record.
--    It is security definer, so the bootstrap table itself stays unreadable by clients.
--  * register_member (replaced; same signature, same behaviour for resident and security):
--    the only change is that a caretaker registration is refused with
--    {"ok": false, "error": "caretaker_signup_closed"} once the bootstrap record exists.
--  * Not touched: bootstrap_initial_caretaker, appoint_caretaker_from_application,
--    approve_additional_caretaker, my_role, login, and any existing caretaker.
--    Caretaker applications already stored before the appointment stay as they are.

begin;

create or replace function public.caretaker_signup_available()
returns boolean language sql stable security definer set search_path = public
as $$
  select (select count(*) from public.estates where active = true) = 1
     and not exists (
       select 1 from public.estate_caretaker_bootstraps b
       join public.estates e on e.id = b.estate_id
       where e.active = true
     );
$$;
revoke all on function public.caretaker_signup_available() from public;
grant execute on function public.caretaker_signup_available() to anon, authenticated;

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
  -- Task 9: caretaker sign-up closes for good once the initial caretaker has been appointed.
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

commit;
