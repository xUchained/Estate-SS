-- Run once, in the Supabase SQL Editor as the project owner, after migration 0006.
-- Use this when the caretaker has signed up in the app (Sign up > Caretaker).
-- 1. Authentication > Users: find the caretaker's Gmail and copy the user UUID.
-- 2. Storage > estate-assets > signup/<that UUID>/ shows the photograph they uploaded.
--    Check the person is really your estate's caretaker before you continue.
-- 3. Replace both placeholders and run.
-- Never run this from browser code.

select public.appoint_caretaker_from_application(
  p_auth_user_id := 'REPLACE-WITH-AUTH-USER-UUID'::uuid,
  p_operator_label := 'Estate owner / authorised deployment operator'
);

-- Expected result: {"ok": true, "member_id": "...", "estate_id": "..."}
-- Running this closes the Caretaker sign-up option for the estate (migration 0008).
-- This script appoints only the FIRST caretaker of an estate. A second run is rejected.
-- An estate can have more than one caretaker: further caretakers are approved by an
-- existing, verified, active caretaker with public.approve_additional_caretaker
-- (migration 0007), not by this script.
