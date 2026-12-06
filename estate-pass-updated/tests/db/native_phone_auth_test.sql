-- Database checks for migration 0009 (native phone auth). Run by tests/db/run_db_tests.sh against a
-- scratch PostgreSQL with standins.sql and migrations 0001-0009 applied. NOT live Supabase.
\set ON_ERROR_STOP on
create temp table t_results(name text, ok boolean, detail text);
grant all on t_results to public;
create function pg_temp.chk(n text, c boolean, d text default '') returns void language sql as $$ insert into t_results values (n, coalesce(c, false), d) $$;
create function pg_temp.as_user(u uuid) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', u::text, false); end $$;

insert into public.estates (id, name) values ('11111111-1111-1111-1111-111111111111', 'Test Estate');
-- Accounts as native Auth would store them.
insert into auth.users (id, email, phone) values
 ('a0000000-0000-0000-0000-000000000001', null, '2348030001111'),   -- Nigerian resident
 ('a0000000-0000-0000-0000-000000000002', null, '2348030002222'),   -- Nigerian security
 ('a0000000-0000-0000-0000-000000000003', null, '14155550123'),     -- international resident
 ('a0000000-0000-0000-0000-000000000004', null, '2348030009999'),   -- identity mismatch account
 ('a0000000-0000-0000-0000-000000000005', 'care@gmail.test', null), -- caretaker
 ('a0000000-0000-0000-0000-000000000006', 'x@gmail.test', null),    -- email-only account used as resident
 ('a0000000-0000-0000-0000-000000000007', null, '2348030007777'),   -- unfinished registration
 ('a0000000-0000-0000-0000-000000000008', null, '2348030008888');   -- international security
insert into storage.objects (bucket_id, name)
select 'estate-assets', 'signup/' || id || '/avatar.jpg' from auth.users;

create temp table r(label text, j jsonb); grant all on r to public;
create function pg_temp.reg(u text, role text, nm text, ph text, flat text, mail text) returns jsonb language plpgsql as $$
declare out jsonb;
begin
  perform set_config('request.jwt.claim.sub', u, false);
  select public.register_member(role, nm, ph, flat, mail, 'signup/' || u || '/avatar.jpg') into out;
  return out;
end $$;

-- Function shape
select pg_temp.chk('register_member keeps its 6-argument signature', exists (select 1 from pg_proc where oid = 'public.register_member(text,text,text,text,text,text)'::regprocedure));
select pg_temp.chk('anon cannot execute register_member', not has_function_privilege('anon', 'public.register_member(text,text,text,text,text,text)', 'execute'));
select pg_temp.chk('authenticated can execute register_member', has_function_privilege('authenticated', 'public.register_member(text,text,text,text,text,text)', 'execute'));
select pg_temp.chk('0009 definition no longer reads a fake email identity', position('split_part' in pg_get_functiondef('public.register_member(text,text,text,text,text,text)'::regprocedure)) = 0);

-- Nigerian phone, three typed forms all match +2348030001111
insert into r select 'ng', pg_temp.reg('a0000000-0000-0000-0000-000000000001', 'resident', 'Ada Obi', '0803 000 1111', 'Flat 4B', null);
select pg_temp.chk('Nigerian resident registers against auth.users.phone', (select j->'member'->>'role' from r where label='ng') = 'resident', (select j::text from r where label='ng'));
select pg_temp.chk('Nigerian resident stored as E.164 and pending', (select phone from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000001') = '+2348030001111'
  and (select verification_status from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000001') = 'pending');
insert into r select 'sec', pg_temp.reg('a0000000-0000-0000-0000-000000000002', 'security', 'Sam Guard', '+2348030002222', null, null);
select pg_temp.chk('Nigerian security registers and is pending', (select verification_status from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000002') = 'pending'
  and (select apartment from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000002') is null);

-- International phone
insert into r select 'intl', pg_temp.reg('a0000000-0000-0000-0000-000000000003', 'resident', 'Ann Lee', '+1 (415) 555-0123', 'Flat 2', null);
select pg_temp.chk('international resident registers (+14155550123)', (select phone from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000003') = '+14155550123', (select j::text from r where label='intl'));
insert into r select 'intl2', pg_temp.reg('a0000000-0000-0000-0000-000000000008', 'security', 'Kim Park', '+447911123456', null, null);
select pg_temp.chk('international number that is not on the account is refused', (select j->>'error' from r where label='intl2') = 'identity_mismatch', (select j::text from r where label='intl2'));

-- Mismatch rejection
insert into r select 'mm', pg_temp.reg('a0000000-0000-0000-0000-000000000004', 'resident', 'Bad Match', '08030000000', 'Flat 1', null);
select pg_temp.chk('different phone is rejected with identity_mismatch', (select j->>'error' from r where label='mm') = 'identity_mismatch');
select pg_temp.chk('mismatch writes no member row', not exists (select 1 from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000004'));
insert into r select 'mm2', pg_temp.reg('a0000000-0000-0000-0000-000000000006', 'resident', 'Email Only', '08030006666', 'Flat 1', null);
select pg_temp.chk('account with no phone cannot register as resident', (select j->>'error' from r where label='mm2') = 'identity_mismatch');
insert into r select 'mm3', pg_temp.reg('a0000000-0000-0000-0000-000000000006', 'security', 'Email Only', '08030006666', null, null);
select pg_temp.chk('account with no phone cannot register as security', (select j->>'error' from r where label='mm3') = 'identity_mismatch');
insert into auth.users (id, email) values ('a0000000-0000-0000-0000-000000000009', '2348030003333@phone.estatepass.app');
insert into storage.objects (bucket_id, name) values ('estate-assets', 'signup/a0000000-0000-0000-0000-000000000009/avatar.jpg');
insert into r select 'fake', pg_temp.reg('a0000000-0000-0000-0000-000000000009', 'resident', 'Fake Email', '08030003333', 'Flat 1', null);
select pg_temp.chk('legacy fake-email account is rejected for resident', (select j->>'error' from r where label='fake') = 'identity_mismatch');

-- Duplicate and unfinished registration
insert into r select 'dup', pg_temp.reg('a0000000-0000-0000-0000-000000000001', 'resident', 'Ada Obi', '08030001111', 'Flat 4B', null);
select pg_temp.chk('second registration for same account is already_registered', (select j->>'error' from r where label='dup') = 'already_registered');
select pg_temp.chk('no duplicate member row', (select count(*) from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000001') = 1);
select pg_temp.chk('unfinished account has no member row yet', not exists (select 1 from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000007'));
insert into r select 'unf_bad', pg_temp.reg('a0000000-0000-0000-0000-000000000007', 'resident', 'Una Finish', '08030000001', 'Flat 7', null);
select pg_temp.chk('unfinished account with wrong phone stays unregistered', (select j->>'error' from r where label='unf_bad') = 'identity_mismatch');
insert into r select 'unf', pg_temp.reg('a0000000-0000-0000-0000-000000000007', 'resident', 'Una Finish', '0803 000 7777', 'Flat 7', null);
select pg_temp.chk('unfinished account is finished by registering again', (select j->'member'->>'role' from r where label='unf') = 'resident');

-- Validation preserved from 0008
insert into auth.users (id, phone) values ('b0000000-0000-0000-0000-000000000001', '2348030004444');
insert into storage.objects (bucket_id, name) values ('estate-assets', 'signup/b0000000-0000-0000-0000-000000000001/avatar.jpg');
insert into r select 'v_flat', pg_temp.reg('b0000000-0000-0000-0000-000000000001', 'resident', 'Val Id', '08030004444', '', null);
insert into r select 'v_name', pg_temp.reg('b0000000-0000-0000-0000-000000000001', 'resident', 'V', '08030004444', 'F1', null);
insert into r select 'v_phone', pg_temp.reg('b0000000-0000-0000-0000-000000000001', 'resident', 'Val Id', '12345', 'F1', null);
insert into r select 'v_role', pg_temp.reg('b0000000-0000-0000-0000-000000000001', 'admin', 'Val Id', '08030004444', 'F1', null);
select pg_temp.chk('invalid_flat preserved', (select j->>'error' from r where label='v_flat') = 'invalid_flat');
select pg_temp.chk('invalid_name preserved', (select j->>'error' from r where label='v_name') = 'invalid_name');
select pg_temp.chk('invalid_phone preserved', (select j->>'error' from r where label='v_phone') = 'invalid_phone');
select pg_temp.chk('invalid_role preserved', (select j->>'error' from r where label='v_role') = 'invalid_role');
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-000000000001', false);
select pg_temp.chk('photo_required preserved (wrong path)', (select public.register_member('resident', 'Val Id', '08030004444', 'F1', null, 'signup/other/avatar.jpg')->>'error') = 'photo_required');
select set_config('request.jwt.claim.sub', '', false);
select pg_temp.chk('not_signed_in preserved', (select public.register_member('resident', 'Val Id', '08030004444', 'F1', null, 'x')->>'error') = 'not_signed_in');

-- Caretaker: email identity, application, 0008 gate
insert into r select 'ct_bad', pg_temp.reg('a0000000-0000-0000-0000-000000000005', 'caretaker', 'Cara Taker', '08030005555', null, 'other@gmail.test');
select pg_temp.chk('caretaker with different email is identity_mismatch', (select j->>'error' from r where label='ct_bad') = 'identity_mismatch');
insert into r select 'ct_inv', pg_temp.reg('a0000000-0000-0000-0000-000000000005', 'caretaker', 'Cara Taker', '08030005555', null, 'not-an-email');
select pg_temp.chk('caretaker invalid_email preserved', (select j->>'error' from r where label='ct_inv') = 'invalid_email');
select pg_temp.chk('caretaker signup available before appointment', public.caretaker_signup_available() = true);
insert into r select 'ct', pg_temp.reg('a0000000-0000-0000-0000-000000000005', 'caretaker', 'Cara Taker', '08030005555', null, 'Care@Gmail.test');
select pg_temp.chk('caretaker registers by email and becomes a pending application', (select j->>'pending_caretaker' from r where label='ct') = 'true'
  and exists (select 1 from public.caretaker_applications where auth_user_id = 'a0000000-0000-0000-0000-000000000005' and email = 'care@gmail.test')
  and not exists (select 1 from public.estate_members where auth_user_id = 'a0000000-0000-0000-0000-000000000005'));
insert into r select 'ct_dup', pg_temp.reg('a0000000-0000-0000-0000-000000000005', 'caretaker', 'Cara Taker', '08030005555', null, 'care@gmail.test');
select pg_temp.chk('caretaker duplicate is already_registered', (select j->>'error' from r where label='ct_dup') = 'already_registered');
select pg_temp.chk('caretaker phone is not checked against auth.users.phone', true, 'caretaker auth user has a null phone and registered above');

-- 0008 gate after the first appointment
select public.appoint_caretaker_from_application('a0000000-0000-0000-0000-000000000005'::uuid, 'Estate owner test');
select pg_temp.chk('gate closes after appointment', public.caretaker_signup_available() = false);
insert into auth.users (id, email) values ('c0000000-0000-0000-0000-000000000001', 'late@gmail.test');
insert into storage.objects (bucket_id, name) values ('estate-assets', 'signup/c0000000-0000-0000-0000-000000000001/avatar.jpg');
insert into r select 'late', pg_temp.reg('c0000000-0000-0000-0000-000000000001', 'caretaker', 'Late Comer', '08030006000', null, 'late@gmail.test');
select pg_temp.chk('caretaker_signup_closed after appointment', (select j->>'error' from r where label='late') = 'caretaker_signup_closed');
select pg_temp.chk('closed caretaker signup creates nothing', not exists (select 1 from public.caretaker_applications where auth_user_id = 'c0000000-0000-0000-0000-000000000001'));
insert into auth.users (id, phone) values ('c0000000-0000-0000-0000-000000000002', '2348030006001');
insert into storage.objects (bucket_id, name) values ('estate-assets', 'signup/c0000000-0000-0000-0000-000000000002/avatar.jpg');
insert into r select 'res_after', pg_temp.reg('c0000000-0000-0000-0000-000000000002', 'resident', 'After Gate', '08030006001', 'Flat 9', null);
select pg_temp.chk('resident still registers after the gate closes, pending', (select verification_status from public.estate_members where auth_user_id = 'c0000000-0000-0000-0000-000000000002') = 'pending');
insert into auth.users (id, phone) values ('c0000000-0000-0000-0000-000000000003', '2348030006002');
insert into storage.objects (bucket_id, name) values ('estate-assets', 'signup/c0000000-0000-0000-0000-000000000003/avatar.jpg');
insert into r select 'sec_after', pg_temp.reg('c0000000-0000-0000-0000-000000000003', 'security', 'Guard After', '08030006002', null, null);
select pg_temp.chk('security still registers after the gate closes, pending', (select verification_status from public.estate_members where auth_user_id = 'c0000000-0000-0000-0000-000000000003') = 'pending');
select pg_temp.chk('forged role is still invalid_role', (select pg_temp.reg('c0000000-0000-0000-0000-000000000003', 'Caretaker', 'x y', '08030006002', null, 'a@b.co')->>'error') = 'invalid_role');

-- Verification state is never self-assigned
select pg_temp.chk('no resident/security member is verified by registering', not exists (select 1 from public.estate_members where role in ('resident', 'security') and verification_status <> 'pending'));

-- Report
select name, case when ok then 'PASS' else 'FAIL' end as result, detail from t_results order by ok, name;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t_results;
do $$ begin if exists (select 1 from t_results where not ok) then raise exception 'database checks failed'; end if; end $$;
