-- Estate Pass: store the pass-encryption key in Supabase Vault.
-- Apply after 0004_verification_foundation.sql.
-- Add a Vault secret named `estate_pass_credential_key` before creating passes.
-- Do not use ALTER DATABASE ... SET app.credential_key on hosted Supabase.

begin;

do $$
begin
  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Supabase Vault is not available. Enable Vault under Database > Vault/Extensions, then rerun migration 0005.';
  end if;
end;
$$;

create or replace function public.credential_key()
returns text
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  k text;
begin
  select ds.decrypted_secret
    into k
  from vault.decrypted_secrets as ds
  where ds.name = 'estate_pass_credential_key'
  order by ds.updated_at desc, ds.created_at desc
  limit 1;

  if k is null or char_length(k) < 32 then
    raise exception 'Estate Pass credential key is missing or too short. Add a 32+ character secret named estate_pass_credential_key in Supabase Vault.';
  end if;

  return k;
end;
$$;

-- The helper is used only internally by the SECURITY DEFINER encryption
-- routines. Never expose decrypted credential keys through the Data API.
revoke all on function public.credential_key() from public, anon, authenticated;

commit;
