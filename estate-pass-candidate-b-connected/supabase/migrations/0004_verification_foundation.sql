-- Estate Pass Phase 2 / Stage 1: verification foundation.
-- Apply after 0003_profile_email.sql.
-- Existing resident/security memberships become pending and require review.
-- The first caretaker must be appointed using supabase/bootstrap/initial_caretaker.sql.

begin;

-- Verification and account status are independent. The legacy `status` column
-- remains for compatibility with existing membership/profile code.
alter table public.estate_members
  add column if not exists verification_status text not null default 'pending',
  add column if not exists account_status text not null default 'active',
  add column if not exists verified_by uuid references public.estate_members(id) on delete restrict,
  add column if not exists verified_at timestamptz,
  add column if not exists verification_reviewed_by uuid references public.estate_members(id) on delete restrict,
  add column if not exists verification_reviewed_at timestamptz,
  add column if not exists verification_reason text;

alter table public.estate_members
  drop constraint if exists estate_members_verification_status_check,
  add constraint estate_members_verification_status_check
    check (verification_status in ('pending', 'verified', 'rejected', 'revoked')),
  drop constraint if exists estate_members_account_status_check,
  add constraint estate_members_account_status_check
    check (account_status in ('active', 'suspended', 'deactivated')),
  drop constraint if exists estate_members_verification_reason_length_check,
  add constraint estate_members_verification_reason_length_check
    check (verification_reason is null or char_length(verification_reason) <= 1000);

create index if not exists estate_members_verification_queue_idx
  on public.estate_members (estate_id, role, verification_status, account_status, created_at);
create index if not exists estate_members_account_status_idx
  on public.estate_members (estate_id, account_status, role);

-- Immutable record of approval/rejection/revocation/account actions.
create table if not exists public.verification_events (
  id uuid primary key default gen_random_uuid(),
  estate_id uuid not null references public.estates(id) on delete restrict,
  target_member_id uuid not null references public.estate_members(id) on delete restrict,
  target_auth_user_id uuid references auth.users(id) on delete restrict,
  actor_member_id uuid references public.estate_members(id) on delete restrict,
  actor_auth_user_id uuid references auth.users(id) on delete restrict,
  actor_label text,
  action text not null check (action in ('approved','rejected','revoked','suspended','deactivated','reactivated','verification_changed','account_status_changed','role_changed','membership_status_changed','caretaker_bootstrapped')),
  previous_verification_status text check (previous_verification_status is null or previous_verification_status in ('pending','verified','rejected','revoked')),
  new_verification_status text check (new_verification_status is null or new_verification_status in ('pending','verified','rejected','revoked')),
  previous_account_status text check (previous_account_status is null or previous_account_status in ('active','suspended','deactivated')),
  new_account_status text check (new_account_status is null or new_account_status in ('active','suspended','deactivated')),
  reason text check (reason is null or char_length(reason) <= 1000),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists verification_events_estate_created_idx on public.verification_events (estate_id, created_at desc);
create index if not exists verification_events_target_created_idx on public.verification_events (target_member_id, created_at desc);

-- Establish an explicit history baseline for memberships that existed before
-- verification was introduced. No earlier verification decision is inferred.
insert into public.verification_events (
  estate_id,target_member_id,target_auth_user_id,actor_label,action,
  previous_verification_status,new_verification_status,
  previous_account_status,new_account_status,reason,details
)
select m.estate_id,m.id,m.auth_user_id,'Estate Pass migration 0004','verification_changed',
  null,m.verification_status,null,m.account_status,
  'Initial verification state established by migration 0004',
  jsonb_build_object('source_migration','0004_verification_foundation.sql')
from public.estate_members m
where not exists (
  select 1 from public.verification_events v where v.target_member_id=m.id
    and v.action='verification_changed'
    and v.details->>'source_migration'='0004_verification_foundation.sql'
);

-- Records the one-time, trusted initial caretaker appointment per estate.
create table if not exists public.estate_caretaker_bootstraps (
  estate_id uuid primary key references public.estates(id) on delete restrict,
  caretaker_member_id uuid not null unique references public.estate_members(id) on delete restrict,
  operator_label text not null check (char_length(btrim(operator_label)) between 2 and 160),
  operator_auth_user_id uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create or replace function public.reject_verification_event_mutation()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'verification history is append-only';
end;
$$;
drop trigger if exists verification_events_lock on public.verification_events;
create trigger verification_events_lock before update or delete on public.verification_events
for each row execute function public.reject_verification_event_mutation();

-- Keep a durable record when a trusted backend/operator changes verification,
-- account or membership status outside the normal caretaker review RPC.
create or replace function public.audit_member_access_state_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  action_name text;
  actor_id uuid := public.my_member_id();
  actor_auth uuid := auth.uid();
  actor_name text := nullif(current_setting('estate_pass.actor_label', true), '');
  reason_text text := coalesce(new.verification_reason, nullif(current_setting('estate_pass.audit_reason', true), ''));
begin
  if coalesce(current_setting('estate_pass.skip_verification_audit', true), '') = 'on' then
    return new;
  end if;
  if new.verification_status is distinct from old.verification_status then
    action_name := case new.verification_status
      when 'verified' then 'approved'
      when 'rejected' then 'rejected'
      when 'revoked' then 'revoked'
      else 'verification_changed' end;
  elsif new.account_status is distinct from old.account_status then
    action_name := case new.account_status
      when 'suspended' then 'suspended'
      when 'deactivated' then 'deactivated'
      else 'reactivated' end;
  elsif new.status is distinct from old.status then
    action_name := 'membership_status_changed';
  elsif new.role is distinct from old.role then
    action_name := 'role_changed';
  else
    return new;
  end if;

  insert into public.verification_events (
    estate_id,target_member_id,target_auth_user_id,actor_member_id,actor_auth_user_id,actor_label,
    action,previous_verification_status,new_verification_status,
    previous_account_status,new_account_status,reason,
    details
  ) values (
    new.estate_id,new.id,new.auth_user_id,actor_id,actor_auth,actor_name,
    action_name,old.verification_status,new.verification_status,
    old.account_status,new.account_status,reason_text,
    jsonb_build_object('previous_role',old.role,'new_role',new.role,'previous_membership_status',old.status,'new_membership_status',new.status)
  );
  return new;
end;
$$;
drop trigger if exists estate_members_access_state_audit on public.estate_members;
create trigger estate_members_access_state_audit
  after update of verification_status, account_status, status, role on public.estate_members
  for each row execute function public.audit_member_access_state_change();

-- Every new resident/security membership starts pending. A caretaker role can
-- only be created/promoted while the trusted bootstrap function sets a
-- transaction-local marker.
create or replace function public.prepare_member_verification_defaults()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.role in ('resident','security') then
      new.verification_status := 'pending';
      new.verified_by := null;
      new.verified_at := null;
      new.verification_reviewed_by := null;
      new.verification_reviewed_at := null;
      new.verification_reason := null;
    elsif new.role = 'caretaker'
      and coalesce(current_setting('estate_pass.bootstrap_caretaker', true), '') <> 'on' then
      raise exception 'caretaker accounts must be established through the trusted initial caretaker bootstrap';
    end if;
  elsif tg_op = 'UPDATE' and new.role is distinct from old.role then
    if new.role = 'caretaker'
      and coalesce(current_setting('estate_pass.bootstrap_caretaker', true), '') <> 'on' then
      raise exception 'caretaker accounts must be established through the trusted initial caretaker bootstrap';
    elsif new.role in ('resident','security') then
      -- A role change is a new trust decision, not a way to carry old approval
      -- into a different role.
      new.verification_status := 'pending';
      new.verified_by := null;
      new.verified_at := null;
      new.verification_reviewed_by := null;
      new.verification_reviewed_at := null;
      new.verification_reason := null;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists estate_members_verification_defaults on public.estate_members;
create trigger estate_members_verification_defaults before insert or update of role on public.estate_members
for each row execute function public.prepare_member_verification_defaults();

create or replace function public.member_is_verified_active(p_member_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.estate_members m
    where m.id = p_member_id and m.status = 'active'
      and m.verification_status = 'verified' and m.account_status = 'active'
  );
$$;

-- Operational role access is granted only to verified, active memberships.
-- my_member_id/my_estate_id remain unchanged so pending users can load their
-- own profile and see their verification status.
create or replace function public.my_role()
returns text language sql stable security definer set search_path = public as $$
  select m.role from public.estate_members m
  where m.auth_user_id = auth.uid() and m.status = 'active'
    and m.verification_status = 'verified' and m.account_status = 'active'
  limit 1;
$$;

create or replace function public.my_profile()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m public.estate_members; e public.estates;
begin
  select * into m from public.estate_members
  where auth_user_id = auth.uid() and status = 'active' limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_membership'); end if;
  select * into e from public.estates where id = m.estate_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'estate_not_found'); end if;
  return jsonb_build_object(
    'ok', true,
    'member', jsonb_build_object(
      'id', m.id, 'estate_id', m.estate_id, 'name', m.full_name, 'email', m.email,
      'phone', m.phone, 'photo_path', m.photo_path, 'role', m.role, 'apartment', m.apartment,
      'membership_status', m.status, 'verification_status', m.verification_status,
      'account_status', m.account_status, 'verified_at', m.verified_at,
      'verification_reason', case when m.verification_status in ('rejected','revoked') then m.verification_reason else null end,
      'created_at', m.created_at
    ),
    'estate', jsonb_build_object(
      'id', e.id, 'name', e.name, 'address', e.address, 'timezone', e.timezone, 'logo_path', e.logo_path
    )
  );
end;
$$;

-- Caretakers see estate verification state. Other authorised members see only
-- themselves plus verified, active public-facing estate staff.
create or replace function public.visible_directory()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare role_name text := public.my_role(); estate uuid := public.my_estate_id(); me uuid := public.my_member_id();
begin
  if me is null then return '[]'::jsonb; end if;
  if role_name = 'caretaker' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',m.id,'name',m.full_name,'phone',m.phone,'email',m.email,'photo_path',m.photo_path,
        'role',m.role,'apartment',m.apartment,'status',m.status,
        'verification_status',m.verification_status,'account_status',m.account_status,
        'verified',(m.status='active' and m.verification_status='verified' and m.account_status='active')
      ) order by m.role,m.full_name)
      from public.estate_members m where m.estate_id=estate
    ),'[]'::jsonb);
  end if;
  return coalesce((
    select jsonb_agg(row_data) from (
      select jsonb_build_object(
        'id',m.id,'name',m.full_name,'phone',m.phone,
        'email',case when m.role='resident' then null else m.email end,
        'photo_path',m.photo_path,'role',m.role,
        'apartment',case when m.id=me then m.apartment else null end,'status',m.status,
        'verification_status',m.verification_status,'account_status',m.account_status,
        'verified',(m.status='active' and m.verification_status='verified' and m.account_status='active')
      ) as row_data
      from public.estate_members m where m.estate_id=estate and m.status='active' and m.account_status='active'
        and (m.id=me or (m.role='caretaker' and m.verification_status='verified')
          or (m.role='security' and m.verification_status='verified' and public.member_on_duty(m.id)))
    ) q
  ),'[]'::jsonb);
end;
$$;

create or replace function public.active_roster()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare estate uuid := public.my_estate_id();
begin
  if estate is null or public.my_role() is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'shift_id',s.id,'member_id',m.id,'name',m.full_name,'phone',m.phone,'photo_path',m.photo_path,
      'verification_status',m.verification_status,'verified',true,'gate',g.name,
      'scheduled_start',s.scheduled_start,'scheduled_end',s.scheduled_end,
      'clock_in',s.actual_clock_in,'status',s.status
    ) order by s.actual_clock_in)
    from public.security_shifts s join public.estate_members m on m.id=s.member_id
    left join public.gate_posts g on g.id=s.gate_post_id
    where s.estate_id=estate and s.status='active' and s.actual_clock_in is not null
      and s.actual_clock_out is null and m.status='active' and m.role='security'
      and m.verification_status='verified' and m.account_status='active'
  ),'[]'::jsonb);
end;
$$;

create or replace function public.member_on_duty(p_member uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.member_is_verified_active(p_member) and exists (
    select 1 from public.estate_members m join public.security_shifts s on s.member_id=m.id
    where m.id=p_member and m.role='security' and s.status='active'
      and s.actual_clock_in is not null and s.actual_clock_out is null
  );
$$;

-- Verification queue only returns pending residents/security for the caller's
-- own estate and only after backend caretaker verification succeeds.
create or replace function public.get_verification_queue(p_target_role text default 'all')
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare estate uuid := public.my_estate_id();
begin
  if public.my_role() is distinct from 'caretaker' then raise exception 'forbidden'; end if;
  if p_target_role is null or p_target_role not in ('all','resident','security') then raise exception 'invalid target role'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',q.id,'estate_id',q.estate_id,'role',q.role,'name',q.full_name,'photo_path',q.photo_path,
      'phone',q.phone,'email',q.email,'apartment',q.apartment,'verification_status',q.verification_status,
      'account_status',q.account_status,'created_at',q.created_at,'gate_name',q.gate_name
    ) order by q.created_at asc)
    from (
      select m.*, case when m.role='security' then (
        select g.name from public.security_shifts s left join public.gate_posts g on g.id=s.gate_post_id
        where s.member_id=m.id and s.status in ('scheduled','active') order by s.scheduled_start desc limit 1
      ) else null end as gate_name
      from public.estate_members m where m.estate_id=estate and m.role in ('resident','security')
        and (p_target_role='all' or m.role=p_target_role)
        and m.verification_status='pending'
    ) q
  ),'[]'::jsonb);
end;
$$;

create or replace function public.review_member_verification(p_target_member_id uuid,p_decision text,p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  actor_id uuid := public.my_member_id(); actor_estate uuid := public.my_estate_id();
  target public.estate_members; next_status text; reason_text text := nullif(btrim(coalesce(p_reason,'')),'');
begin
  if public.my_role() is distinct from 'caretaker' then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if p_target_member_id is null or p_target_member_id=actor_id then return jsonb_build_object('ok',false,'error','invalid_target'); end if;
  if p_decision is null or p_decision not in ('approve','reject') then return jsonb_build_object('ok',false,'error','invalid_decision'); end if;
  if reason_text is not null and char_length(reason_text)>1000 then return jsonb_build_object('ok',false,'error','reason_too_long'); end if;
  select * into target from public.estate_members where id=p_target_member_id and estate_id=actor_estate
    and role in ('resident','security') for update;
  if not found then return jsonb_build_object('ok',false,'error','not_found'); end if;
  if target.verification_status<>'pending' then return jsonb_build_object('ok',false,'error','not_pending'); end if;
  next_status := case when p_decision='approve' then 'verified' else 'rejected' end;
  perform set_config('estate_pass.skip_verification_audit','on',true);
  update public.estate_members set verification_status=next_status,
    verified_by=case when p_decision='approve' then actor_id else null end,
    verified_at=case when p_decision='approve' then now() else null end,
    verification_reviewed_by=actor_id,verification_reviewed_at=now(),
    verification_reason=case when p_decision='reject' then reason_text else null end
    where id=target.id;
  insert into public.verification_events (
    estate_id,target_member_id,target_auth_user_id,actor_member_id,actor_auth_user_id,
    action,previous_verification_status,new_verification_status,previous_account_status,new_account_status,reason
  ) values (
    target.estate_id,target.id,target.auth_user_id,actor_id,auth.uid(),
    case when p_decision='approve' then 'approved' else 'rejected' end,
    target.verification_status,next_status,target.account_status,target.account_status,reason_text
  );
  return jsonb_build_object('ok',true,'member_id',target.id,'verification_status',next_status,
    'account_status',target.account_status,'reviewed_at',now());
end;
$$;

create or replace function public.get_member_verification_history(p_target_member_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare estate uuid := public.my_estate_id();
begin
  if public.my_role() is distinct from 'caretaker' then raise exception 'forbidden'; end if;
  if not exists(select 1 from public.estate_members where id=p_target_member_id and estate_id=estate) then raise exception 'not_found'; end if;
  return coalesce((select jsonb_agg(to_jsonb(v) order by v.created_at desc) from (
    select id,target_member_id,target_auth_user_id,actor_member_id,actor_auth_user_id,actor_label,action,
      previous_verification_status,new_verification_status,previous_account_status,new_account_status,reason,details,created_at
    from public.verification_events where estate_id=estate and target_member_id=p_target_member_id
    order by created_at desc limit 100
  ) v),'[]'::jsonb);
end;
$$;

-- Trusted initial caretaker setup. This function is not callable by ordinary
-- authenticated/anonymous users; the DB owner or service_role executes it.
create or replace function public.bootstrap_initial_caretaker(
  p_auth_user_id uuid,p_estate_id uuid,p_full_name text,p_contact_email text,p_phone text,p_operator_label text
)
returns jsonb language plpgsql security definer set search_path = public,auth as $$
declare
  existing_member public.estate_members; new_member_id uuid;
  mail text := nullif(btrim(coalesce(p_contact_email,'')), '');
  operator_text text := btrim(coalesce(p_operator_label,''));
begin
  if p_auth_user_id is null or p_estate_id is null then raise exception 'auth user and estate are required'; end if;
  if p_full_name is null or char_length(btrim(p_full_name))<2 then raise exception 'caretaker full name is required'; end if;
  if char_length(operator_text)<2 or char_length(operator_text)>160 then raise exception 'provide the estate owner or deployment operator name'; end if;
  if not exists(select 1 from auth.users where id=p_auth_user_id) then raise exception 'the Supabase Auth user does not exist'; end if;
  if not exists(select 1 from public.estates where id=p_estate_id and active=true) then raise exception 'the estate does not exist or is inactive'; end if;
  if exists(select 1 from public.estate_caretaker_bootstraps where estate_id=p_estate_id) then raise exception 'the initial caretaker has already been appointed for this estate'; end if;
  select * into existing_member from public.estate_members where auth_user_id=p_auth_user_id for update;
  if found and existing_member.estate_id<>p_estate_id then raise exception 'this Auth user already belongs to a different estate'; end if;
  if exists(select 1 from public.estate_members where estate_id=p_estate_id and role='caretaker'
    and verification_status='verified' and account_status='active' and status='active') then
    raise exception 'an active verified caretaker already exists for this estate';
  end if;

  perform set_config('estate_pass.bootstrap_caretaker','on',true);
  perform set_config('estate_pass.skip_verification_audit','on',true);
  if existing_member.id is not null then
    update public.estate_members set role='caretaker',full_name=btrim(p_full_name),email=mail,
      phone=nullif(btrim(coalesce(p_phone,'')),''),status='active',account_status='active',
      verification_status='verified',verified_by=null,verified_at=now(),verification_reviewed_by=null,
      verification_reviewed_at=now(),verification_reason='Initial caretaker appointed by '||operator_text
      where id=existing_member.id returning id into new_member_id;
  else
    insert into public.estate_members(estate_id,auth_user_id,full_name,email,phone,role,status,
      verification_status,account_status,verified_at,verification_reviewed_at,verification_reason)
    values(p_estate_id,p_auth_user_id,btrim(p_full_name),mail,nullif(btrim(coalesce(p_phone,'')),''),
      'caretaker','active','verified','active',now(),now(),'Initial caretaker appointed by '||operator_text)
    returning id into new_member_id;
  end if;
  insert into public.estate_caretaker_bootstraps(estate_id,caretaker_member_id,operator_label,operator_auth_user_id)
    values(p_estate_id,new_member_id,operator_text,auth.uid());
  insert into public.verification_events(estate_id,target_member_id,target_auth_user_id,actor_auth_user_id,actor_label,
    action,previous_verification_status,new_verification_status,previous_account_status,new_account_status,reason,details)
  values(p_estate_id,new_member_id,p_auth_user_id,auth.uid(),operator_text,'caretaker_bootstrapped',
    case when existing_member.id is null then null else existing_member.verification_status end,'verified',
    case when existing_member.id is null then null else existing_member.account_status end,'active',
    'Initial caretaker appointment',jsonb_build_object('auth_user_id',p_auth_user_id));
  return jsonb_build_object('ok',true,'member_id',new_member_id,'estate_id',p_estate_id);
end;
$$;

-- A database trigger is a backstop against any code path attempting to issue
-- or move a pass into an operational state for an unverified/inactive host.
create or replace function public.guard_visitor_pass_host_access()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status in ('active','awaiting','ready','used') and not exists(
    select 1 from public.estate_members m where m.id=new.resident_id and m.estate_id=new.estate_id and m.role='resident'
      and m.status='active' and m.verification_status='verified' and m.account_status='active'
  ) then
    raise exception 'resident_not_authorised';
  end if;
  return new;
end;
$$;
drop trigger if exists visitor_pass_host_authorisation on public.visitor_passes;
create trigger visitor_pass_host_authorisation before insert or update of status, resident_id, estate_id on public.visitor_passes
for each row execute function public.guard_visitor_pass_host_access();

-- Revoke any still-open invitations immediately when a resident loses active,
-- verified resident standing. The pass token remains unusable even if shared earlier.
create or replace function public.invalidate_member_passes_on_access_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role='resident' and (
    new.role is distinct from 'resident' or new.status is distinct from 'active'
    or new.verification_status is distinct from 'verified'
    or new.account_status is distinct from 'active'
  ) then
    with voided as (
      update public.visitor_passes vp
      set status='cancelled',cancelled_at=coalesce(vp.cancelled_at,now()),
          cancel_reason='Resident verification or account access is no longer active'
      where vp.resident_id=new.id and vp.status in ('active','awaiting','ready')
      returning vp.estate_id,vp.id
    )
    insert into public.pass_events(estate_id,pass_id,actor_member_id,event_type,details)
    select estate_id,id,null,'pass_cancelled',jsonb_build_object('reason','resident_not_authorised')
    from voided;
  end if;
  return new;
end;
$$;
drop trigger if exists estate_members_invalidate_open_passes on public.estate_members;
create trigger estate_members_invalidate_open_passes
  after update of role, status, verification_status, account_status on public.estate_members
  for each row execute function public.invalidate_member_passes_on_access_change();

-- Reconcile open invitations created before this migration. Existing resident
-- and security memberships default to pending and must not retain live passes.
with voided as (
  update public.visitor_passes vp
  set status='cancelled',cancelled_at=coalesce(vp.cancelled_at,now()),
      cancel_reason='Resident verification required by migration 0004'
  where vp.status in ('active','awaiting','ready')
    and not exists (
      select 1 from public.estate_members m where m.id=vp.resident_id and m.estate_id=vp.estate_id
        and m.role='resident' and m.status='active'
        and m.verification_status='verified' and m.account_status='active'
    )
  returning vp.estate_id,vp.id
)
insert into public.pass_events(estate_id,pass_id,actor_member_id,event_type,details)
select estate_id,id,null,'pass_cancelled',jsonb_build_object('reason','resident_verification_required_by_migration')
from voided;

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
  if public.my_role() is distinct from 'resident' then
    return jsonb_build_object('ok', false, 'error', 'verification_required');
  end if;
  select * into me from public.estate_members where auth_user_id = auth.uid() and status = 'active'
    and role = 'resident' and verification_status='verified' and account_status='active' limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'verification_required'); end if;
  if p_idempotency is null then return jsonb_build_object('ok', false, 'error', 'missing_idempotency'); end if;
  select * into existing from public.visitor_passes where resident_id = me.id and idempotency_key = p_idempotency;
  if found then return jsonb_build_object('ok', true, 'duplicate', true) || public.pass_secrets(existing); end if;
  if p_name is null or char_length(btrim(p_name)) < 2 then return jsonb_build_object('ok', false, 'error', 'invalid_name'); end if;
  phone := public.normalize_ng_phone(p_phone);
  if phone is null then return jsonb_build_object('ok', false, 'error', 'invalid_phone'); end if;
  if p_preference not in ('auto', 'confirm') then return jsonb_build_object('ok', false, 'error', 'invalid_preference'); end if;
  select * into estate from public.estates where id = me.estate_id and active=true;
  if not found then return jsonb_build_object('ok', false, 'error', 'estate_inactive'); end if;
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

-- These resident RPCs previously relied only on ownership of a pass. They now
-- also require a verified, active resident role.
create or replace function public.get_my_pass_secrets(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare row public.visitor_passes; me uuid := public.my_member_id();
begin
  if public.my_role() is distinct from 'resident' then return jsonb_build_object('ok',false,'error','verification_required'); end if;
  select * into row from public.visitor_passes where id=p_id and resident_id=me;
  if not found then return jsonb_build_object('ok',false,'error','not_found'); end if;
  return jsonb_build_object('ok',true)||public.pass_secrets(row);
end;
$$;

create or replace function public.cancel_visitor_pass(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare row public.visitor_passes; me uuid := public.my_member_id(); st text;
begin
  if public.my_role() is distinct from 'resident' then return jsonb_build_object('ok',false,'error','verification_required'); end if;
  select * into row from public.visitor_passes where id=p_id and resident_id=me for update;
  if not found then return jsonb_build_object('ok',false,'error','not_found'); end if;
  st:=public.expire_pass_row(row.id);
  if st='expired' then return jsonb_build_object('ok',false,'error','expired'); end if;
  if st not in ('active','awaiting','ready') then return jsonb_build_object('ok',false,'error','not_open'); end if;
  update public.visitor_passes set status='cancelled',cancelled_at=now(),cancelled_by=me where id=row.id;
  perform public.log_pass_event(row.estate_id,row.id,me,'pass_cancelled','{}'::jsonb,null);
  return jsonb_build_object('ok',true,'status','cancelled');
end;
$$;

create or replace function public.resend_visitor_pass(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare row public.visitor_passes; me uuid := public.my_member_id(); st text;
begin
  if public.my_role() is distinct from 'resident' then return jsonb_build_object('ok',false,'error','verification_required'); end if;
  select * into row from public.visitor_passes where id=p_id and resident_id=me;
  if not found then return jsonb_build_object('ok',false,'error','not_found'); end if;
  st:=public.expire_pass_row(row.id);
  if st not in ('active','awaiting','ready') then return jsonb_build_object('ok',false,'error','not_open'); end if;
  perform public.log_pass_event(row.estate_id,row.id,me,'pass_resent','{}'::jsonb,null);
  select * into row from public.visitor_passes where id=p_id;
  return jsonb_build_object('ok',true,'duplicate',true)||public.pass_secrets(row);
end;
$$;

-- Security admission requires an active verified officer on duty and an
-- active verified resident host. A no-longer-authorised host's pass is voided.
create or replace function public.open_pass_for_security(p_row public.visitor_passes)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st text; me uuid := public.my_member_id(); gate uuid; host public.estate_members;
begin
  if public.my_role() is distinct from 'security' or public.my_estate_id() is distinct from p_row.estate_id then
    return jsonb_build_object('ok',false,'error','restricted');
  end if;
  if not public.member_on_duty(me) then return jsonb_build_object('ok',false,'error','not_on_duty'); end if;
  st:=public.expire_pass_row(p_row.id);
  select * into p_row from public.visitor_passes where id=p_row.id;
  if st='expired' or p_row.status='expired' then
    perform public.log_pass_event(p_row.estate_id,p_row.id,me,'scan_rejected',jsonb_build_object('reason','expired'),null);
    return public.gate_result(p_row);
  end if;
  select * into host from public.estate_members where id=p_row.resident_id;
  if not found or host.role<>'resident' or host.status<>'active' or host.verification_status<>'verified' or host.account_status<>'active' then
    if p_row.status in ('active','awaiting','ready') then
      update public.visitor_passes set status='cancelled',cancelled_at=now(),
        cancel_reason='Resident verification or account access is no longer active' where id=p_row.id;
      perform public.log_pass_event(p_row.estate_id,p_row.id,me,'pass_cancelled',
        jsonb_build_object('reason','resident_not_authorised'),null);
    end if;
    return jsonb_build_object('ok',false,'error','resident_not_authorised');
  end if;
  if p_row.status='active' then
    if p_row.admission_preference='auto' then
      update public.visitor_passes set status='ready' where id=p_row.id and status='active';
      perform public.log_pass_event(p_row.estate_id,p_row.id,me,'scan_auto_ready','{}'::jsonb,null);
    else
      update public.visitor_passes set status='awaiting' where id=p_row.id and status='active';
      perform public.log_pass_event(p_row.estate_id,p_row.id,me,'approval_requested','{}'::jsonb,null);
    end if;
    select * into p_row from public.visitor_passes where id=p_row.id;
  else
    select gate_post_id into gate from public.security_shifts where member_id=me and status='active' and actual_clock_out is null limit 1;
    perform public.log_pass_event(p_row.estate_id,p_row.id,me,'scan_repeat',jsonb_build_object('status',p_row.status),gate);
  end if;
  return public.gate_result(p_row);
end;
$$;

-- Even if host access changes after a visitor was scanned, entry is refused.
create or replace function public.confirm_entry(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare me uuid := public.my_member_id(); gate uuid; updated_id uuid;
begin
  if public.my_role() is distinct from 'security' then return jsonb_build_object('ok',false,'error','forbidden'); end if;
  if not public.member_on_duty(me) then return jsonb_build_object('ok',false,'error','not_on_duty'); end if;
  perform public.expire_pass_row(p_id);
  update public.visitor_passes vp set status='used',admitted_at=now(),admitted_by=me
  where vp.id=p_id and vp.estate_id=public.my_estate_id() and vp.status='ready' and vp.expires_at>now()
    and exists(select 1 from public.estate_members r where r.id=vp.resident_id and r.role='resident' and r.status='active'
      and r.verification_status='verified' and r.account_status='active') returning vp.id into updated_id;
  if updated_id is null then
    if exists(select 1 from public.visitor_passes where id=p_id and estate_id=public.my_estate_id()) then
      perform public.log_pass_event(public.my_estate_id(),p_id,me,'duplicate_or_rejected_entry','{}'::jsonb,null);
    else
      perform public.log_pass_event(public.my_estate_id(),null,me,'duplicate_or_rejected_entry','{}'::jsonb,null);
    end if;
    return jsonb_build_object('ok',false,'error','not_ready');
  end if;
  select gate_post_id into gate from public.security_shifts where member_id=me and status='active' and actual_clock_out is null limit 1;
  perform public.log_pass_event(public.my_estate_id(),p_id,me,'entry_confirmed','{}'::jsonb,gate);
  return jsonb_build_object('ok',true,'status','used');
end;
$$;

create or replace function public.schedule_shift(p_member uuid, p_gate uuid, p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id(); sid uuid; officer public.estate_members;
begin
  if public.my_role() is distinct from 'caretaker' then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into officer from public.estate_members where id = p_member and estate_id = estate and role = 'security'
    and status = 'active' and verification_status='verified' and account_status='active';
  if not found then return jsonb_build_object('ok', false, 'error', 'security_not_verified_or_inactive'); end if;
  if p_gate is not null and not exists(select 1 from public.gate_posts where id=p_gate and estate_id=estate and active=true) then
    return jsonb_build_object('ok', false, 'error', 'invalid_gate');
  end if;
  if p_start is null or p_end is null or p_end <= p_start then return jsonb_build_object('ok', false, 'error', 'invalid_window'); end if;
  insert into public.security_shifts (estate_id, member_id, gate_post_id, scheduled_start, scheduled_end, status)
  values (estate, p_member, p_gate, p_start, p_end, 'scheduled') returning id into sid;
  insert into public.security_shift_events (estate_id, shift_id, actor_member_id, event_type, details)
  values (estate, sid, public.my_member_id(), 'shift_assigned', jsonb_build_object('member_id', p_member, 'gate_post_id', p_gate));
  return jsonb_build_object('ok', true, 'shift_id', sid);
end;
$$;

-- Expiry maintenance is available only to a verified, active estate member;
-- it must not become a general operational RPC for pending accounts.
create or replace function public.expire_due_passes()
returns jsonb language plpgsql security definer set search_path = public
as $$
declare estate uuid := public.my_estate_id(); n int := 0; r record;
begin
  if public.my_role() is null then return jsonb_build_object('ok', false, 'error', 'verification_required'); end if;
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

-- Replace existing pass and event reads so pending/suspended accounts cannot
-- retrieve operational records directly through the REST API.
drop policy if exists passes_select on public.visitor_passes;
create policy passes_select on public.visitor_passes for select to authenticated
using (estate_id=public.my_estate_id() and public.my_role() is not null and (
  (public.my_role()='resident' and resident_id=public.my_member_id()) or public.my_role() in ('caretaker','security')
));
drop policy if exists events_select on public.pass_events;
create policy events_select on public.pass_events for select to authenticated
using (estate_id=public.my_estate_id() and public.my_role() is not null and (
  public.my_role() in ('caretaker','security') or
  (public.my_role()='resident' and pass_id in (select id from public.visitor_passes where resident_id=public.my_member_id()))
));
drop policy if exists shifts_select on public.security_shifts;
create policy shifts_select on public.security_shifts for select to authenticated
using (estate_id=public.my_estate_id() and public.my_role() is not null);

alter table public.verification_events enable row level security;
alter table public.estate_caretaker_bootstraps enable row level security;
revoke all on public.verification_events from public,anon,authenticated;
revoke all on public.estate_caretaker_bootstraps from public,anon,authenticated;

revoke all on function public.member_is_verified_active(uuid) from public,anon,authenticated;
revoke all on function public.prepare_member_verification_defaults() from public,anon,authenticated;
revoke all on function public.reject_verification_event_mutation() from public,anon,authenticated;
revoke all on function public.audit_member_access_state_change() from public,anon,authenticated;
revoke all on function public.invalidate_member_passes_on_access_change() from public,anon,authenticated;
revoke all on function public.guard_visitor_pass_host_access() from public,anon,authenticated;
revoke all on function public.bootstrap_initial_caretaker(uuid,uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.get_verification_queue(text) from public,anon;
revoke all on function public.review_member_verification(uuid,text,text) from public,anon;
revoke all on function public.get_member_verification_history(uuid) from public,anon;
grant execute on function public.get_verification_queue(text) to authenticated;
grant execute on function public.review_member_verification(uuid,text,text) to authenticated;
grant execute on function public.get_member_verification_history(uuid) to authenticated;

do $$ begin
  if exists(select 1 from pg_roles where rolname='service_role') then
    execute 'grant execute on function public.bootstrap_initial_caretaker(uuid,uuid,text,text,text,text) to service_role';
  end if;
end $$;

commit;
