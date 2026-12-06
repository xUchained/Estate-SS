-- Additive profile update. Contact email lives on estate_members.
-- It is not the Supabase Auth login email, and this function cannot change role or apartment.
-- Apply after 0001_init.sql. Do not edit 0001 in place.

create or replace function public.normalize_contact_phone(p_phone text)
returns text language plpgsql immutable
as $$
declare d text;
declare ng text;
begin
  ng := public.normalize_ng_phone(p_phone);
  if ng is not null then return ng; end if;
  d := regexp_replace(coalesce(p_phone, ''), '[\s\-().]', '', 'g');
  if d ~ '^\+[1-9][0-9]{7,14}$' then return d; end if;
  return null;
end;
$$;

drop function if exists public.update_my_profile(text, text);

create or replace function public.update_my_profile(p_name text, p_phone text, p_email text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare m_id uuid := public.my_member_id();
declare normalized text := public.normalize_contact_phone(p_phone);
declare mail text := nullif(btrim(coalesce(p_email, '')), '');
begin
  if m_id is null then return jsonb_build_object('ok', false, 'error', 'no_membership'); end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then return jsonb_build_object('ok', false, 'error', 'invalid_name'); end if;
  if normalized is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  if mail is not null and (
    char_length(mail) > 200
    or mail !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) then
    return jsonb_build_object('ok', false, 'error', 'invalid_email');
  end if;
  update public.estate_members
    set full_name = btrim(p_name), phone = normalized, email = mail
    where id = m_id;
  perform public.log_pass_event(public.my_estate_id(), null, m_id, 'profile_updated', '{}'::jsonb, null);
  return public.my_profile();
end;
$$;

revoke all on function public.update_my_profile(text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text) to authenticated;
