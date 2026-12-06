-- TEST-ONLY stand-ins for the parts of Supabase that migrations 0001-0009 expect. Not Supabase.
create schema if not exists auth;
create schema if not exists storage;
create schema if not exists vault;
create schema if not exists extensions;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, phone text unique);
-- Real Supabase stores auth.users.phone as digits without "+"; the stand-in does the same.
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(p text) returns text[] language sql immutable as $$ select (string_to_array(p, '/'))[1:array_length(string_to_array(p, '/'), 1) - 1] $$;
create view vault.decrypted_secrets as select 'estate_pass_credential_key'::text as name, 'test-only-key'::text as decrypted_secret;
grant usage on schema auth, storage, vault, extensions to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant select on storage.objects to authenticated;
create publication supabase_realtime;
