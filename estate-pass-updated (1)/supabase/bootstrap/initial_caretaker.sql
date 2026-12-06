-- Run once after migrations 0001 through 0004, using the Supabase SQL Editor
-- as a trusted project/database owner. Replace every placeholder. Never run
-- this from browser code or expose the service-role secret to the client.
-- Find the Auth user UUID in Authentication > Users and the estate UUID in
-- public.estates.

select public.bootstrap_initial_caretaker(
  p_auth_user_id := 'REPLACE-WITH-AUTH-USER-UUID'::uuid,
  p_estate_id := 'REPLACE-WITH-ESTATE-UUID'::uuid,
  p_full_name := 'Caretaker Full Name',
  p_contact_email := 'caretaker@example.com',
  p_phone := '+2348012345678',
  p_operator_label := 'Estate owner / authorised deployment operator'
);

-- Expected result: {"ok": true, "member_id": "...", "estate_id": "..."}
-- Running this closes the Caretaker sign-up option for the estate (migration 0008).
-- Repeat execution for the same estate is rejected. This appoints only the first
-- caretaker; further caretakers are approved by an existing caretaker
-- (public.approve_additional_caretaker, migration 0007).
