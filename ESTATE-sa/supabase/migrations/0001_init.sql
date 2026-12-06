-- Estate Pass Step 3 schema, functions, and row level security.
-- Run this entire file in the Supabase SQL editor (or via the Supabase CLI).
-- Then run 0002_storage.sql.
-- Apply migrations 0002 through 0005 next. Migration 0005 switches the
-- pass-encryption key lookup to Supabase Vault. Do not use ALTER DATABASE SET
-- for app.credential_key on hosted Supabase or put the key in frontend code.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.estates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  address text not null default '',
  logo_path text,
  timezone text not null default 'Africa/Lagos',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.estate_members (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  full_name text not null check (char_length(btrim(full_name)) between 2 and 120),
  email text,
  phone text,
  photo_path text,
  role text not null check (role in ('resident', 'security', 'caretaker')),
  apartment text,
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gate_posts (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  name text not null,
  description text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.visitor_passes (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  resident_id uuid not null references public.estate_members(id) on delete restrict,
  visitor_name text not null,
  visitor_phone text not null,
  visitor_email text,
  valid_from timestamptz not null default now(),
  expires_at timestamptz not null,
  admission_preference text not null check (admission_preference in ('auto', 'confirm')),
  status text not null default 'active' check (status in ('active', 'awaiting', 'ready', 'used', 'denied', 'cancelled', 'expired')),
  public_code text not null unique,
  approved_at timestamptz,
  admitted_at timestamptz,
  admitted_by uuid references public.estate_members(id),
  cancelled_at timestamptz,
  cancelled_by uuid references public.estate_members(id),
  cancel_reason text,
  ticket_token_hash text not null unique,
  gate_token_hash text not null unique,
  phrase_hash text not null,
  ticket_token_enc text not null,
  gate_token_enc text not null,
  phrase_enc text not null,
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (resident_id, idempotency_key)
);

create table if not exists public.pass_events (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  pass_id uuid references public.visitor_passes(id) on delete restrict,
  actor_member_id uuid references public.estate_members(id) on delete restrict,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  gate_post_id uuid references public.gate_posts(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.security_shifts (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  member_id uuid not null references public.estate_members(id) on delete restrict,
  gate_post_id uuid references public.gate_posts(id) on delete restrict,
  scheduled_start timestamptz not null,
  scheduled_end timestamptz not null,
  actual_clock_in timestamptz,
  actual_clock_out timestamptz,
  status text not null default 'scheduled' check (status in ('scheduled', 'active', 'completed', 'cancelled')),
  handover_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (scheduled_end > scheduled_start)
);

create table if not exists public.security_shift_events (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  shift_id uuid references public.security_shifts(id) on delete restrict,
  actor_member_id uuid references public.estate_members(id) on delete restrict,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.phrase_attempts (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.estate_members(id) on delete cascade,
  success boolean not null,
  created_at timestamptz not null default now()
);

create index if not exists estate_members_estate_idx on public.estate_members (estate_id, role, status);
create index if not exists passes_estate_status_idx on public.visitor_passes (estate_id, status, expires_at);
create index if not exists passes_resident_idx on public.visitor_passes (resident_id, created_at desc);
create index if not exists pass_events_estate_idx on public.pass_events (estate_id, created_at desc);
create index if not exists pass_events_pass_idx on public.pass_events (pass_id, created_at desc);
create index if not exists shifts_active_idx on public.security_shifts (estate_id, status, member_id);
create index if not exists phrase_attempts_idx on public.phrase_attempts (member_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists estates_touch on public.estates;
create trigger estates_touch before update on public.estates
for each row execute function public.touch_updated_at();
drop trigger if exists members_touch on public.estate_members;
create trigger members_touch before update on public.estate_members
for each row execute function public.touch_updated_at();
drop trigger if exists gates_touch on public.gate_posts;
create trigger gates_touch before update on public.gate_posts
for each row execute function public.touch_updated_at();
drop trigger if exists passes_touch on public.visitor_passes;
create trigger passes_touch before update on public.visitor_passes
for each row execute function public.touch_updated_at();
drop trigger if exists shifts_touch on public.security_shifts;
create trigger shifts_touch before update on public.security_shifts
for each row execute function public.touch_updated_at();

create or replace function public.reject_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit records cannot be modified';
end;
$$;

drop trigger if exists pass_events_lock on public.pass_events;
create trigger pass_events_lock before update or delete on public.pass_events
for each row execute function public.reject_audit_mutation();
drop trigger if exists shift_events_lock on public.security_shift_events;
create trigger shift_events_lock before update or delete on public.security_shift_events
for each row execute function public.reject_audit_mutation();

create or replace function public.credential_key()
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare k text;
begin
  k := current_setting('app.credential_key', true);
  if k is null or char_length(k) < 24 then
    raise exception 'app.credential_key is not configured';
  end if;
  return k;
end;
$$;

create or replace function public.my_member_id()
returns uuid language sql stable security definer set search_path = public
as $$ select id from public.estate_members where auth_user_id = auth.uid() and status = 'active' limit 1 $$;

create or replace function public.my_estate_id()
returns uuid language sql stable security definer set search_path = public
as $$ select estate_id from public.estate_members where auth_user_id = auth.uid() and status = 'active' limit 1 $$;

create or replace function public.my_role()
returns text language sql stable security definer set search_path = public
as $$ select role from public.estate_members where auth_user_id = auth.uid() and status = 'active' limit 1 $$;

create or replace function public.sha256_hex(p_value text)
returns text language sql immutable set search_path = public, extensions
as $$ select encode(extensions.digest(convert_to(p_value, 'utf8'), 'sha256'), 'hex') $$;

create or replace function public.enc_text(p_value text)
returns text language plpgsql volatile security definer set search_path = public, extensions
as $$ begin return encode(extensions.pgp_sym_encrypt(p_value, public.credential_key()), 'base64'); end $$;

create or replace function public.dec_text(p_value text)
returns text language plpgsql stable security definer set search_path = public, extensions
as $$ begin return extensions.pgp_sym_decrypt(decode(p_value, 'base64'), public.credential_key()); end $$;

create or replace function public.normalize_ng_phone(p_phone text)
returns text language plpgsql immutable
as $$
declare d text;
begin
  d := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g');
  if d ~ '^0[789][01][0-9]{8}$' then return '+234' || substr(d, 2); end if;
  if d ~ '^\+234[789][01][0-9]{8}$' then return d; end if;
  if d ~ '^234[789][01][0-9]{8}$' then return '+' || d; end if;
  return null;
end;
$$;

create or replace function public.random_words()
returns text language plpgsql volatile set search_path = public, extensions
as $$
declare
  words text[] := array[
    'amber','cobalt','ivory','jade','copper','coral','indigo','olive','scarlet','silver',
    'saffron','maroon','violet','teal','navy','bronze','crimson','azure','ochre','pearl',
    'falcon','heron','lion','zebra','otter','eagle','gecko','ibis','panther','crane',
    'sparrow','condor','badger','marlin','python','turtle','walrus','jaguar','hornbill','kite',
    'river','stone','cedar','maple','birch','willow','baobab','iroko','palm','lagoon',
    'meadow','canyon','valley','ridge','brook','dune','savanna','delta','harbor','orchard',
    'market','lantern','anchor','compass','bridge','signal','ledger','beacon','sentry','keystone',
    'mango','papaya','cocoa','millet','ginger','pepper','cashew','plantain','yam','kola',
    'monday','august','harmattan','monsoon','sunrise','twilight','eclipse','zenith','equinox','solstice',
    'kite','drum','canoe','ferry','wagon','spire','courtyard','gatehouse','watch','pillar',
    'quartz','granite','marble','flint','basalt','slate','topaz','jasper','onyx','agate',
    'north','south','east','west','upper','lower','inner','outer'
  ];
  raw bytea := extensions.gen_random_bytes(8);
  i int;
  n int;
  parts text[] := array[]::text[];
begin
  for i in 0..3 loop
    n := (get_byte(raw, i * 2) * 256 + get_byte(raw, i * 2 + 1)) % array_length(words, 1);
    parts := parts || words[n + 1];
  end loop;
  n := get_byte(extensions.gen_random_bytes(1), 0) % 90 + 10;
  return array_to_string(parts, '-') || '-' || n::text;
end;
$$;

create or replace function public.member_on_duty(p_member uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.security_shifts
    where member_id = p_member
      and status = 'active'
      and actual_clock_in is not null
      and actual_clock_out is null
  )
$$;

create or replace function public.log_pass_event(
  p_estate uuid, p_pass uuid, p_actor uuid, p_type text, p_details jsonb, p_gate uuid
) returns void language plpgsql security definer set search_path = public
as $$
begin
  insert into public.pass_events (estate_id, pass_id, actor_member_id, event_type, details, gate_post_id)
  values (p_estate, p_pass, p_actor, p_type, coalesce(p_details, '{}'::jsonb), p_gate);
end;
$$;

create or replace function public.expire_pass_row(p_pass uuid)
returns text language plpgsql security definer set search_path = public
as $$
declare r public.visitor_passes;
begin
  select * into r from public.visitor_passes where id = p_pass for update;
  if not found then return null; end if;
  if r.status in ('active', 'awaiting', 'ready') and r.expires_at <= now() then
    update public.visitor_passes set status = 'expired' where id = r.id;
    perform public.log_pass_event(r.estate_id, r.id, null, 'pass_expired', jsonb_build_object('previous', r.status), null);
    return 'expired';
  end if;
  return r.status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profile, estate, directory
-- ---------------------------------------------------------------------------

create or replace function public.my_profile()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare m public.estate_members; e public.estates;
begin
  select * into m from public.estate_members where auth_user_id = auth.uid() and status = 'active' limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_membership'); end if;
  select * into e from public.estates where id = m.estate_id;
  return jsonb_build_object(
    'ok', true,
    'member', jsonb_build_object(
      'id', m.id, 'estate_id', m.estate_id, 'name', m.full_name, 'email', m.email,
      'phone', m.phone, 'photo_path', m.photo_path, 'role', m.role, 'apartment', m.apartment
    ),
    'estate', jsonb_build_object(
      'id', e.id, 'name', e.name, 'address', e.address, 'timezone', e.timezone, 'logo_path', e.logo_path
    )
  );
end;
$$;

create or replace function public.update_my_profile(p_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare m_id uuid := public.my_member_id();
declare normalized text := public.normalize_ng_phone(p_phone);
begin
  if m_id is null then return jsonb_build_object('ok', false, 'error', 'no_membership'); end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then return jsonb_build_object('ok', false, 'error', 'invalid_name'); end if;
  if normalized is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  update public.estate_members set full_name = btrim(p_name), phone = normalized where id = m_id;
  perform public.log_pass_event(public.my_estate_id(), null, m_id, 'profile_updated', '{}'::jsonb, null);
  return public.my_profile();
end;
$$;

create or replace function public.set_my_photo(p_path text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare m_id uuid := public.my_member_id();
declare estate uuid := public.my_estate_id();
begin
  if m_id is null then return jsonb_build_object('ok', false, 'error', 'no_membership'); end if;
  if p_path is not null and position(estate::text || '/' in p_path) <> 1 then
    return jsonb_build_object('ok', false, 'error', 'invalid_path');
  end if;
  update public.estate_members set photo_path = p_path where id = m_id;
  return jsonb_build_object('ok', true, 'photo_path', p_path);
end;
$$;

create or replace function public.update_estate(p_name text, p_address text, p_logo text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id();
begin
  if public.my_role() is distinct from 'caretaker' then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then
    return jsonb_build_object('ok', false, 'error', 'invalid_name');
  end if;
  update public.estates
    set name = btrim(p_name), address = coalesce(btrim(p_address), ''), logo_path = p_logo
    where id = estate;
  perform public.log_pass_event(estate, null, public.my_member_id(), 'estate_updated', jsonb_build_object('name', btrim(p_name)), null);
  return public.my_profile();
end;
$$;

create or replace function public.visible_directory()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare role text := public.my_role();
declare estate uuid := public.my_estate_id();
declare me uuid := public.my_member_id();
begin
  if me is null then return '[]'::jsonb; end if;
  if role = 'caretaker' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.full_name, 'phone', m.phone, 'email', m.email,
        'photo_path', m.photo_path, 'role', m.role, 'apartment', m.apartment, 'status', m.status
      ) order by m.role, m.full_name)
      from public.estate_members m where m.estate_id = estate
    ), '[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(row_data) from (
      select jsonb_build_object(
        'id', m.id, 'name', m.full_name, 'phone', m.phone, 'email', case when m.role = 'resident' then null else m.email end,
        'photo_path', m.photo_path, 'role', m.role, 'apartment', case when m.id = me then m.apartment else null end, 'status', m.status
      ) as row_data
      from public.estate_members m
      where m.estate_id = estate and m.status = 'active' and (
        m.id = me
        or m.role = 'caretaker'
        or (m.role = 'security' and public.member_on_duty(m.id))
      )
    ) q
  ), '[]'::jsonb);
end;
$$;

create or replace function public.active_roster()
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id();
begin
  if estate is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'shift_id', s.id,
      'member_id', m.id,
      'name', m.full_name,
      'phone', m.phone,
      'photo_path', m.photo_path,
      'gate', g.name,
      'scheduled_start', s.scheduled_start,
      'scheduled_end', s.scheduled_end,
      'clock_in', s.actual_clock_in,
      'status', s.status
    ) order by s.actual_clock_in)
    from public.security_shifts s
    join public.estate_members m on m.id = s.member_id
    left join public.gate_posts g on g.id = s.gate_post_id
    where s.estate_id = estate
      and s.status = 'active'
      and s.actual_clock_in is not null
      and s.actual_clock_out is null
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Passes
-- ---------------------------------------------------------------------------

create or replace function public.pass_secrets(p_row public.visitor_passes)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
begin
  return jsonb_build_object(
    'pass_id', p_row.id,
    'public_code', p_row.public_code,
    'ticket_token', public.dec_text(p_row.ticket_token_enc),
    'gate_token', public.dec_text(p_row.gate_token_enc),
    'phrase', public.dec_text(p_row.phrase_enc),
    'status', p_row.status,
    'expires_at', p_row.expires_at,
    'valid_from', p_row.valid_from,
    'visitor_name', p_row.visitor_name,
    'visitor_phone', p_row.visitor_phone,
    'admission_preference', p_row.admission_preference
  );
end;
$$;

create or replace function public.create_visitor_pass(
  p_name text, p_phone text, p_window text, p_preference text, p_idempotency uuid
) returns jsonb language plpgsql security definer set search_path = public, extensions
as $$
declare
  me public.estate_members;
  estate public.estates;
  phone text;
  exp timestamptz;
  existing public.visitor_passes;
  ticket text;
  gate text;
  phrase text;
  code text;
  row public.visitor_passes;
begin
  select * into me from public.estate_members where auth_user_id = auth.uid() and status = 'active' and role = 'resident' limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if p_idempotency is null then return jsonb_build_object('ok', false, 'error', 'missing_idempotency'); end if;
  select * into existing from public.visitor_passes where resident_id = me.id and idempotency_key = p_idempotency;
  if found then return jsonb_build_object('ok', true, 'duplicate', true) || public.pass_secrets(existing); end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then return jsonb_build_object('ok', false, 'error', 'invalid_name'); end if;
  phone := public.normalize_ng_phone(p_phone);
  if phone is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  if p_preference not in ('auto', 'confirm') then return jsonb_build_object('ok', false, 'error', 'invalid_preference'); end if;
  select * into estate from public.estates where id = me.estate_id;
  if p_window = '1h' then exp := now() + interval '1 hour';
  elsif p_window = '4h' then exp := now() + interval '4 hours';
  elsif p_window = 'midnight' then
    exp := ((date_trunc('day', now() at time zone estate.timezone) + interval '1 day' - interval '1 minute') at time zone estate.timezone);
  else return jsonb_build_object('ok', false, 'error', 'invalid_window'); end if;
  if exp <= now() or exp > now() + interval '24 hours' then
    return jsonb_build_object('ok', false, 'error', 'invalid_window');
  end if;
  ticket := encode(extensions.gen_random_bytes(32), 'hex');
  gate := encode(extensions.gen_random_bytes(32), 'hex');
  phrase := public.random_words();
  code := 'EP-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6));
  insert into public.visitor_passes (
    estate_id, resident_id, visitor_name, visitor_phone, valid_from, expires_at,
    admission_preference, status, public_code, ticket_token_hash, gate_token_hash, phrase_hash,
    ticket_token_enc, gate_token_enc, phrase_enc, idempotency_key
  ) values (
    me.estate_id, me.id, btrim(p_name), phone, now(), exp,
    p_preference, 'active', code, public.sha256_hex(ticket), public.sha256_hex(gate), public.sha256_hex(lower(phrase)),
    public.enc_text(ticket), public.enc_text(gate), public.enc_text(phrase), p_idempotency
  ) returning * into row;
  perform public.log_pass_event(me.estate_id, row.id, me.id, 'pass_created', jsonb_build_object('public_code', code, 'preference', p_preference), null);
  return jsonb_build_object('ok', true, 'duplicate', false) || public.pass_secrets(row);
end;
$$;

create or replace function public.get_my_pass_secrets(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes; me uuid := public.my_member_id();
begin
  select * into row from public.visitor_passes where id = p_id and resident_id = me;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true) || public.pass_secrets(row);
end;
$$;

create or replace function public.cancel_visitor_pass(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes; me uuid := public.my_member_id(); st text;
begin
  select * into row from public.visitor_passes where id = p_id and resident_id = me for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  st := public.expire_pass_row(row.id);
  if st = 'expired' then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if st not in ('active', 'awaiting', 'ready') then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  update public.visitor_passes set status = 'cancelled', cancelled_at = now(), cancelled_by = me where id = row.id;
  perform public.log_pass_event(row.estate_id, row.id, me, 'pass_cancelled', '{}'::jsonb, null);
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end;
$$;

create or replace function public.resend_visitor_pass(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes; me uuid := public.my_member_id(); st text;
begin
  select * into row from public.visitor_passes where id = p_id and resident_id = me;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  st := public.expire_pass_row(row.id);
  if st not in ('active', 'awaiting', 'ready') then return jsonb_build_object('ok', false, 'error', 'not_open'); end if;
  perform public.log_pass_event(row.estate_id, row.id, me, 'pass_resent', '{}'::jsonb, null);
  select * into row from public.visitor_passes where id = p_id;
  return jsonb_build_object('ok', true, 'duplicate', true) || public.pass_secrets(row);
end;
$$;

create or replace function public.decide_pass(p_id uuid, p_yes boolean)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes; me uuid := public.my_member_id(); st text; next_status text;
begin
  if public.my_role() is distinct from 'resident' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into row from public.visitor_passes where id = p_id and resident_id = me for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  st := public.expire_pass_row(row.id);
  if st = 'expired' then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if st is distinct from 'awaiting' then return jsonb_build_object('ok', false, 'error', 'not_awaiting'); end if;
  next_status := case when p_yes then 'ready' else 'denied' end;
  update public.visitor_passes
    set status = next_status, approved_at = case when p_yes then now() else approved_at end
    where id = row.id;
  perform public.log_pass_event(row.estate_id, row.id, me, case when p_yes then 'resident_approved' else 'resident_denied' end, '{}'::jsonb, null);
  return jsonb_build_object('ok', true, 'status', next_status);
end;
$$;

create or replace function public.confirm_entry(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  row public.visitor_passes;
  me uuid := public.my_member_id();
  gate uuid;
  updated_id uuid;
begin
  if public.my_role() is distinct from 'security' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if not public.member_on_duty(me) then return jsonb_build_object('ok', false, 'error', 'not_on_duty'); end if;
  perform public.expire_pass_row(p_id);
  update public.visitor_passes
    set status = 'used', admitted_at = now(), admitted_by = me
    where id = p_id and estate_id = public.my_estate_id() and status = 'ready' and expires_at > now()
    returning id into updated_id;
  if updated_id is null then
    if exists (select 1 from public.visitor_passes where id = p_id and estate_id = public.my_estate_id()) then
      perform public.log_pass_event(public.my_estate_id(), p_id, me, 'duplicate_or_rejected_entry', '{}'::jsonb, null);
    else
      perform public.log_pass_event(public.my_estate_id(), null, me, 'duplicate_or_rejected_entry', '{}'::jsonb, null);
    end if;
    return jsonb_build_object('ok', false, 'error', 'not_ready');
  end if;
  select gate_post_id into gate from public.security_shifts
    where member_id = me and status = 'active' and actual_clock_out is null limit 1;
  perform public.log_pass_event(public.my_estate_id(), p_id, me, 'entry_confirmed', '{}'::jsonb, gate);
  return jsonb_build_object('ok', true, 'status', 'used');
end;
$$;

create or replace function public.gate_result(p_row public.visitor_passes)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare resident public.estate_members; estate public.estates;
begin
  select * into resident from public.estate_members where id = p_row.resident_id;
  select * into estate from public.estates where id = p_row.estate_id;
  return jsonb_build_object(
    'ok', true,
    'status', p_row.status,
    'public_code', p_row.public_code,
    'pass_id', p_row.id,
    'visitor_name', p_row.visitor_name,
    'visitor_phone', p_row.visitor_phone,
    'resident_name', resident.full_name,
    'resident_phone', resident.phone,
    'resident_photo', resident.photo_path,
    'apartment', resident.apartment,
    'valid_from', p_row.valid_from,
    'expires_at', p_row.expires_at,
    'admission_preference', p_row.admission_preference,
    'estate_name', estate.name
  );
end;
$$;

create or replace function public.open_pass_for_security(p_row public.visitor_passes)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare st text; me uuid := public.my_member_id(); gate uuid;
begin
  if public.my_role() is distinct from 'security' or public.my_estate_id() is distinct from p_row.estate_id then
    return jsonb_build_object('ok', false, 'error', 'restricted');
  end if;
  if not public.member_on_duty(me) then
    return jsonb_build_object('ok', false, 'error', 'not_on_duty');
  end if;
  st := public.expire_pass_row(p_row.id);
  select * into p_row from public.visitor_passes where id = p_row.id;
  if st = 'expired' or p_row.status = 'expired' then
    perform public.log_pass_event(p_row.estate_id, p_row.id, me, 'scan_rejected', jsonb_build_object('reason', 'expired'), null);
    return public.gate_result(p_row);
  end if;
  if p_row.status = 'active' then
    if p_row.admission_preference = 'auto' then
      update public.visitor_passes set status = 'ready' where id = p_row.id and status = 'active';
      perform public.log_pass_event(p_row.estate_id, p_row.id, me, 'scan_auto_ready', '{}'::jsonb, null);
    else
      update public.visitor_passes set status = 'awaiting' where id = p_row.id and status = 'active';
      perform public.log_pass_event(p_row.estate_id, p_row.id, me, 'approval_requested', '{}'::jsonb, null);
    end if;
    select * into p_row from public.visitor_passes where id = p_row.id;
  else
    select gate_post_id into gate from public.security_shifts where member_id = me and status = 'active' and actual_clock_out is null limit 1;
    perform public.log_pass_event(p_row.estate_id, p_row.id, me, 'scan_repeat', jsonb_build_object('status', p_row.status), gate);
  end if;
  return public.gate_result(p_row);
end;
$$;

create or replace function public.verify_gate_token(p_token text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes;
begin
  if public.my_role() is distinct from 'security' then
    return jsonb_build_object('ok', false, 'error', 'restricted');
  end if;
  if p_token is null or char_length(p_token) < 32 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select * into row from public.visitor_passes where gate_token_hash = public.sha256_hex(p_token);
  if not found or row.estate_id is distinct from public.my_estate_id() then
    perform public.log_pass_event(public.my_estate_id(), null, public.my_member_id(), 'invalid_credential', '{}'::jsonb, null);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  return public.open_pass_for_security(row);
end;
$$;

create or replace function public.verify_phrase(p_phrase text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  me uuid := public.my_member_id();
  failures int;
  row public.visitor_passes;
  norm text := lower(regexp_replace(coalesce(p_phrase, ''), '\s+', '-', 'g'));
begin
  if public.my_role() is distinct from 'security' then
    return jsonb_build_object('ok', false, 'error', 'restricted');
  end if;
  select count(*) into failures from public.phrase_attempts
    where member_id = me and success = false and created_at > now() - interval '10 minutes';
  if failures >= 8 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;
  select * into row from public.visitor_passes
    where estate_id = public.my_estate_id() and phrase_hash = public.sha256_hex(norm);
  if not found then
    insert into public.phrase_attempts (member_id, success) values (me, false);
    perform public.log_pass_event(public.my_estate_id(), null, me, 'invalid_credential', jsonb_build_object('method', 'phrase'), null);
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  insert into public.phrase_attempts (member_id, success) values (me, true);
  return public.open_pass_for_security(row);
end;
$$;

create or replace function public.get_visitor_ticket(p_token text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare row public.visitor_passes; resident public.estate_members; estate public.estates;
begin
  if p_token is null or char_length(p_token) < 32 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into row from public.visitor_passes where ticket_token_hash = public.sha256_hex(p_token);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  perform public.expire_pass_row(row.id);
  select * into row from public.visitor_passes where id = row.id;
  select * into resident from public.estate_members where id = row.resident_id;
  select * into estate from public.estates where id = row.estate_id;
  return jsonb_build_object(
    'ok', true,
    'estate_name', estate.name,
    'estate_address', estate.address,
    'visitor_name', row.visitor_name,
    'resident_name', resident.full_name,
    'apartment', resident.apartment,
    'public_code', row.public_code,
    'gate_token', public.dec_text(row.gate_token_enc),
    'phrase', public.dec_text(row.phrase_enc),
    'valid_from', row.valid_from,
    'expires_at', row.expires_at,
    'admission_preference', row.admission_preference,
    'status', row.status
  );
end;
$$;

create or replace function public.expire_due_passes()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id(); n int := 0; r record;
begin
  if estate is null then return jsonb_build_object('ok', false); end if;
  for r in
    select id from public.visitor_passes
    where estate_id = estate and status in ('active', 'awaiting', 'ready') and expires_at <= now()
  loop
    perform public.expire_pass_row(r.id);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'expired', n);
end;
$$;

-- ---------------------------------------------------------------------------
-- Shifts
-- ---------------------------------------------------------------------------

create or replace function public.caretaker_add_gate(p_name text, p_description text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id(); gid uuid;
begin
  if public.my_role() is distinct from 'caretaker' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  insert into public.gate_posts (estate_id, name, description) values (estate, btrim(p_name), coalesce(p_description, '')) returning id into gid;
  return jsonb_build_object('ok', true, 'id', gid);
end;
$$;

create or replace function public.schedule_shift(p_member uuid, p_gate uuid, p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id(); sid uuid; officer public.estate_members;
begin
  if public.my_role() is distinct from 'caretaker' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into officer from public.estate_members where id = p_member and estate_id = estate and role = 'security' and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_security'); end if;
  if p_end <= p_start then return jsonb_build_object('ok', false, 'error', 'invalid_window'); end if;
  insert into public.security_shifts (estate_id, member_id, gate_post_id, scheduled_start, scheduled_end, status)
  values (estate, p_member, p_gate, p_start, p_end, 'scheduled') returning id into sid;
  insert into public.security_shift_events (estate_id, shift_id, actor_member_id, event_type, details)
  values (estate, sid, public.my_member_id(), 'shift_assigned', jsonb_build_object('member_id', p_member, 'gate_post_id', p_gate));
  return jsonb_build_object('ok', true, 'shift_id', sid);
end;
$$;

create or replace function public.clock_in()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare me uuid := public.my_member_id(); s public.security_shifts;
begin
  if public.my_role() is distinct from 'security' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  if public.member_on_duty(me) then return jsonb_build_object('ok', false, 'error', 'already_on_duty'); end if;
  select * into s from public.security_shifts
    where member_id = me and status = 'scheduled' and scheduled_end > now() and scheduled_start < now() + interval '2 hours'
    order by scheduled_start limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_scheduled_shift'); end if;
  update public.security_shifts
    set status = 'active', actual_clock_in = now()
    where id = s.id and status = 'scheduled';
  insert into public.security_shift_events (estate_id, shift_id, actor_member_id, event_type, details)
  values (s.estate_id, s.id, me, 'clock_in', '{}'::jsonb);
  perform public.log_pass_event(s.estate_id, null, me, 'officer_clock_in', jsonb_build_object('shift_id', s.id), s.gate_post_id);
  return jsonb_build_object('ok', true, 'shift_id', s.id, 'clock_in', now());
end;
$$;

create or replace function public.clock_out(p_note text)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare me uuid := public.my_member_id(); s public.security_shifts;
begin
  if public.my_role() is distinct from 'security' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into s from public.security_shifts
    where member_id = me and status = 'active' and actual_clock_out is null
    order by actual_clock_in desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_on_duty'); end if;
  update public.security_shifts
    set status = 'completed', actual_clock_out = now(), handover_note = nullif(btrim(coalesce(p_note, '')), '')
    where id = s.id;
  insert into public.security_shift_events (estate_id, shift_id, actor_member_id, event_type, details)
  values (s.estate_id, s.id, me, 'clock_out', jsonb_build_object('note', p_note));
  perform public.log_pass_event(s.estate_id, null, me, 'officer_clock_out', jsonb_build_object('shift_id', s.id), s.gate_post_id);
  return jsonb_build_object('ok', true, 'shift_id', s.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Safe view and privileges
-- ---------------------------------------------------------------------------

create or replace view public.visitor_passes_safe
with (security_invoker = true) as
select id, estate_id, resident_id, visitor_name, visitor_phone, visitor_email,
  valid_from, expires_at, admission_preference, status, public_code,
  created_at, approved_at, admitted_at, admitted_by, cancelled_at, cancel_reason
from public.visitor_passes;

alter table public.estates enable row level security;
alter table public.estate_members enable row level security;
alter table public.gate_posts enable row level security;
alter table public.visitor_passes enable row level security;
alter table public.pass_events enable row level security;
alter table public.security_shifts enable row level security;
alter table public.security_shift_events enable row level security;
alter table public.phrase_attempts enable row level security;

drop policy if exists estates_select on public.estates;
create policy estates_select on public.estates for select to authenticated
  using (id = public.my_estate_id());

drop policy if exists members_select_self on public.estate_members;
create policy members_select_self on public.estate_members for select to authenticated
  using (auth_user_id = auth.uid());

drop policy if exists members_select_caretaker on public.estate_members;
create policy members_select_caretaker on public.estate_members for select to authenticated
  using (public.my_role() = 'caretaker' and estate_id = public.my_estate_id());

drop policy if exists gates_select on public.gate_posts;
create policy gates_select on public.gate_posts for select to authenticated
  using (estate_id = public.my_estate_id());

drop policy if exists passes_select on public.visitor_passes;
create policy passes_select on public.visitor_passes for select to authenticated
  using (
    estate_id = public.my_estate_id() and (
      (public.my_role() = 'resident' and resident_id = public.my_member_id())
      or public.my_role() in ('caretaker', 'security')
    )
  );

drop policy if exists events_select on public.pass_events;
create policy events_select on public.pass_events for select to authenticated
  using (
    estate_id = public.my_estate_id() and (
      public.my_role() in ('caretaker', 'security')
      or (public.my_role() = 'resident' and pass_id in (
        select id from public.visitor_passes where resident_id = public.my_member_id()
      ))
    )
  );

drop policy if exists shifts_select on public.security_shifts;
create policy shifts_select on public.security_shifts for select to authenticated
  using (estate_id = public.my_estate_id());

drop policy if exists shift_events_select on public.security_shift_events;
create policy shift_events_select on public.security_shift_events for select to authenticated
  using (estate_id = public.my_estate_id() and public.my_role() in ('caretaker', 'security'));

-- No insert/update/delete policies. Mutations go through security definer functions.
-- phrase_attempts has RLS and no policies, so clients cannot read attempt logs.

grant usage on schema public to anon, authenticated;

revoke all on public.estates from anon, authenticated;
revoke all on public.estate_members from anon, authenticated;
revoke all on public.gate_posts from anon, authenticated;
revoke all on public.visitor_passes from anon, authenticated;
revoke all on public.pass_events from anon, authenticated;
revoke all on public.security_shifts from anon, authenticated;
revoke all on public.security_shift_events from anon, authenticated;
revoke all on public.phrase_attempts from anon, authenticated;

grant select on public.visitor_passes_safe to authenticated;
grant select on public.estates to authenticated;
grant select (id, estate_id, auth_user_id, full_name, email, phone, photo_path, role, apartment, status, created_at, updated_at)
  on public.estate_members to authenticated;
grant select on public.gate_posts to authenticated;
grant select (id, estate_id, resident_id, visitor_name, visitor_phone, visitor_email, valid_from, expires_at,
  admission_preference, status, public_code, created_at, approved_at, admitted_at, admitted_by, cancelled_at, cancel_reason)
  on public.visitor_passes to authenticated;
grant select on public.pass_events to authenticated;
grant select on public.security_shifts to authenticated;
grant select on public.security_shift_events to authenticated;

revoke all on function public.credential_key() from public, anon, authenticated;
revoke all on function public.enc_text(text) from public, anon, authenticated;
revoke all on function public.dec_text(text) from public, anon, authenticated;
revoke all on function public.pass_secrets(public.visitor_passes) from public, anon, authenticated;
revoke all on function public.log_pass_event(uuid, uuid, uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.expire_pass_row(uuid) from public, anon, authenticated;
revoke all on function public.gate_result(public.visitor_passes) from public, anon, authenticated;
revoke all on function public.open_pass_for_security(public.visitor_passes) from public, anon, authenticated;
revoke all on function public.random_words() from public, anon, authenticated;
revoke all on function public.member_on_duty(uuid) from public, anon, authenticated;
revoke all on function public.sha256_hex(text) from public, anon, authenticated;

grant execute on function public.my_profile() to authenticated;
grant execute on function public.my_member_id() to authenticated;
grant execute on function public.my_estate_id() to authenticated;
grant execute on function public.my_role() to authenticated;
grant execute on function public.update_my_profile(text, text) to authenticated;
grant execute on function public.set_my_photo(text) to authenticated;
grant execute on function public.update_estate(text, text, text) to authenticated;
grant execute on function public.visible_directory() to authenticated;
grant execute on function public.active_roster() to authenticated;
grant execute on function public.create_visitor_pass(text, text, text, text, uuid) to authenticated;
grant execute on function public.get_my_pass_secrets(uuid) to authenticated;
grant execute on function public.cancel_visitor_pass(uuid) to authenticated;
grant execute on function public.resend_visitor_pass(uuid) to authenticated;
grant execute on function public.decide_pass(uuid, boolean) to authenticated;
grant execute on function public.confirm_entry(uuid) to authenticated;
grant execute on function public.verify_gate_token(text) to authenticated;
grant execute on function public.verify_phrase(text) to authenticated;
grant execute on function public.expire_due_passes() to authenticated;
grant execute on function public.clock_in() to authenticated;
grant execute on function public.clock_out(text) to authenticated;
grant execute on function public.schedule_shift(uuid, uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.caretaker_add_gate(text, text) to authenticated;
grant execute on function public.get_visitor_ticket(text) to anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.visitor_passes;
exception when duplicate_object or undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.pass_events;
exception when duplicate_object or undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.security_shifts;
exception when duplicate_object or undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.estates;
exception when duplicate_object or undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.estate_members;
exception when duplicate_object or undefined_object then null;
end $$;
