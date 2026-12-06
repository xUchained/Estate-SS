# Estate Pass

Visitor access for a residential estate. A resident creates a one-time pass. The visitor opens the ticket link and shows a QR code, or reads a backup phrase. Security verifies it on the estate server, and only then confirms that the person walked in. The caretaker sees the record of who did what.

This package is the working Estate Pass client plus the Supabase schema. It is not a finished security certification, and it does not include a hosted Supabase project.

## What you are looking at

`estate-pass/js/config.js` ships with an empty Supabase URL on purpose. Nothing in that file is a live project, and no password is included.

| State | When | What is true |
|---|---|---|
| Not connected | Supabase URL or anon key is blank | The Tenant, Gate, and Caretaker screens are empty. Nothing is stored in the browser. Passes, scans, phrases, and profile saves are refused. |
| Cloud | `supabaseUrl` starts with `https://` and the anon key is set | Supabase is the only source of truth. A failed call does not fall back to this device. |
| Signed in | A real account with an `estate_members` row | Only that role’s screen is shown. The app opens on **Sign up** and **Log in** (see Task 7 below). |

There is no local demo, no sample residents, and no control that moves the clock. Expiry uses the database clock.

If the server is not configured, the banner says: “Estate server is not connected. Admission cannot be authorised.” If a signed-in gate cannot reach the server, the result says: “ONLINE VERIFICATION UNAVAILABLE. CONTACT THE ESTATE SUPERVISOR.”

## Try it

1. Open the app. Until an estate is connected, the three role screens are empty and the visitor form is blank.
2. Profile cards on Tenant, Gate, and Caretaker start collapsed. EDIT opens name, phone, contact email, and photograph. Role and apartment are not editable. SAVE CHANGES does nothing useful until the server is connected, and it says so.
3. A visitor has no account and no in-app selector. They open `#/ticket/` plus the token from their pass. A bad link says: “Invitation not found. Please ask the resident to share the correct visitor pass.”
4. The QR code is `#/gate/verify/` plus 64 hex characters. Opening it shows only: “Estate Pass verification is restricted to authorised security personnel.” It does not name the visitor and it does not admit anyone.
5. On Gate, after a security officer is signed in and clocked in, use the camera, the spoken phrase, or a pasted verification link. A scan never confirms entry by itself. Confirm entry is a separate button, and only after the server says APPROVED.

Camera: press **Scan with camera**. Browsers only allow this on a secure page. If permission is denied, use the backup phrase.

Installing the app caches the shell so it can open. It does not verify visitors while offline.

## Connect a real Supabase project

Do this in a separate staging project first. Do not put the service-role key in `config.js` or in a frontend bundle.

1. Create a Supabase project. Note the project URL and the publishable (anon) key.
2. In the Supabase SQL Editor, run the migrations in order: `0001_init.sql`, `0002_storage.sql`, `0003_profile_email.sql`, `0004_verification_foundation.sql`, `0005_credential_key_vault.sql`, `0006_self_registration.sql`, `0007_additional_caretakers.sql`, `0008_initial_caretaker_signup_gate.sql` and `0009_native_phone_auth.sql`. Run each file once, and stop if any migration reports an error.
3. Add the visitor-credential encryption key to Supabase Vault. In the Supabase Dashboard, open **Database → Vault** and add a secret with the exact name `estate_pass_credential_key`. Use a newly generated random value of at least 32 characters; 64 hexadecimal characters is recommended. The key must remain in Vault and must never be put in `config.js`, frontend code, Git, or an ordinary environment file. Do not run `ALTER DATABASE ... SET app.credential_key`; hosted Supabase can reject that operation.
After saving the secret, verify that Vault contains it without displaying the secret value. Run this in SQL Editor:

   ```sql
   select exists (
     select 1
     from vault.decrypted_secrets
     where name = 'estate_pass_credential_key'
       and char_length(decrypted_secret) >= 32
   ) as estate_pass_key_ready;
   ```

   The result must be `true`. You can also check the application key helper without revealing the key:

   ```sql
   select public.credential_key() is not null as credential_key_ready;
   ```

   This result must also be `true`.

4. Authentication → Providers:
   - **Email:** turn **Confirm email** OFF (the caretaker's sign-up needs an immediate session to upload the photo). Set the minimum password length to 8.
   - **Phone:** turn the Phone provider **ON**. Residents and Security register and log in with Supabase native phone/password Auth. **Staging without an SMS provider:** turn **Confirm phone** OFF (Supabase's phone confirmation setting) so a new phone account gets a session straight away and no SMS is sent; no SMS provider is needed for that. This is a temporary testing arrangement only. Phone numbers are then not proven to belong to the person (see the sign-up notes below). Estate Pass does not implement SMS delivery or OTP entry; if **Confirm phone** is left ON, sign-up stops with the message that the server asks for phone confirmation. Set the minimum password length to 8 here too. People now create their own accounts in the app (Task 7), so you no longer create Auth users by hand, except for a caretaker you add manually. Changing the contact email inside Estate Pass does not change the login identity.
5. Insert the estate (one active estate only; sign-up picks it automatically). Residents and security then sign up in the app and land in the caretaker’s verification queue. Only if you need to add a member by hand, insert a row like this (replace the UUIDs from Authentication → Users):

   ```sql
   insert into public.estates (name, address, timezone)
   values ('Your Estate', 'Your address', 'Africa/Lagos')
   returning id;

   insert into public.estate_members
     (estate_id, auth_user_id, full_name, email, phone, role, apartment)
   values
     ('ESTATE_UUID', 'RESIDENT_AUTH_UUID', 'Resident name', 'resident-contact@example.com', '+2348000000001', 'resident', 'Flat 1'),
     ('ESTATE_UUID', 'SECURITY_AUTH_UUID', 'Officer name', 'officer-contact@example.com', '+2348000000002', 'security', null);
   ```

   (Not needed for people who sign up in the app.) After migration 0004, new resident and security memberships are automatically assigned `verification_status = 'pending'`. Existing resident and security memberships also become pending when 0004 is applied. Existing caretaker memberships are not automatically trusted; appoint the intended first caretaker through the bootstrap procedure in step 6. Do not manually mark accounts verified as a shortcut.

   `email` here is the contact email shown on the profile. It can differ from the login email on the Auth user.

6. Appoint the first caretaker. Easiest: the caretaker signs up in the app (Sign up → I am the Caretaker), then you run `supabase/bootstrap/appoint_caretaker.sql` once in the SQL Editor. Or use the older manual procedure in `supabase/bootstrap/initial_caretaker.sql`. Both are for the **first** caretaker only. Every later caretaker is approved by an existing caretaker (see "More than one caretaker" below). Replace the Auth user UUID, estate UUID, caretaker details and operator label, then run it in the Supabase SQL Editor as the trusted project/database owner. Do not create a caretaker membership directly, do not run the script from browser code, and never expose a service-role key. The bootstrap is one-time per estate: it only creates the first caretaker. An estate may have several caretakers; the others are approved by an existing caretaker, not by the owner.
7. Once resident and security accounts are approved in the caretaker dashboard, add a gate (`caretaker_add_gate`) and schedule the verified officer (`schedule_shift`). A security account must be verified before a shift can be assigned. An officer is not on duty just because the shift time has arrived; they must clock in on their own account. They cannot verify a visitor until the server says they are clocked in.
8. Fill only the browser values into `estate-pass/js/config.js`:

   ```js
   window.EP_CONFIG = {
     previewMode: false,
     supabaseUrl: "https://YOUR_PROJECT.supabase.co",
     supabaseAnonKey: "YOUR_PUBLISHABLE_KEY",
     appBaseUrl: "https://your-domain.example/estate-pass/index.html",
     ticketFunctionUrl: ""
   };
   ```

   `previewMode` must be `false` or the app shows sample data with no sign-in. There is no phone-domain setting any more: the artificial `<digits>@<domain>` email identity was removed in migration 0009.

   `appBaseUrl` is the public page used inside QR and ticket links. Leave `ticketFunctionUrl` empty to call the `get_visitor_ticket` database function directly. Set it only if you deploy `supabase/functions/visitor-ticket`.
9. Deploy the static `estate-pass` folder over HTTPS. Realtime needs the tables in the `supabase_realtime` publication. The first migration attempts that and ignores the error if the publication does not exist yet. In the dashboard, enable Realtime for `visitor_passes`, `pass_events`, `security_shifts`, `estates`, and `estate_members`.
10. Optional Edge Function:

   ```bash
   supabase functions deploy visitor-ticket
   ```

   The function reads `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` from the function environment. The service-role key stays there.


## Password recovery (Task 11)

No database migration is required. Recovery changes only the authenticated user's Supabase Auth password; it does not create Auth users or edit `estate_members`, caretaker appointments, verification status, or audit records.

### Email accounts (Caretaker)

- The user selects **Forgot password?** and enters the account's Gmail address.
- The app calls `supabase.auth.resetPasswordForEmail(email, { redirectTo: pageBase() })`.
- Supabase returns the user to the Estate Pass page. The app listens for the Auth event `PASSWORD_RECOVERY` and opens the new-password form only when that event provides a recovery session.
- The user enters and confirms a password of at least 8 characters. The app calls `supabase.auth.updateUser({ password })`, ends the local recovery session, and returns to Log in.
- Configure the exact local and deployed app page URLs in **Authentication → URL Configuration → Redirect URLs**. For local Live Server, add the exact URL shown in the browser (for example `http://127.0.0.1:5500/estate-pass/index.html`; use the actual port and path in your setup). Add the HTTPS production page URL before launch.
- Email delivery must be configured. Supabase's default email service is rate-limited and best-effort; configure custom SMTP before production. The app uses a non-enumerating message and does not reveal whether an email address exists.

### Phone accounts (Resident and Security)

- Supabase's `resetPasswordForEmail()` accepts email addresses, not phone numbers. For phone accounts, the app uses `signInWithOtp({ phone, options: { shouldCreateUser: false, channel: 'sms' } })` to send an SMS code to an existing phone identity. `shouldCreateUser: false` prevents recovery from creating a replacement account.
- The user enters the six-digit code. The app calls `verifyOtp({ phone, token, type: 'sms' })`, verifies the returned user's phone matches the requested E.164 number, then calls `updateUser({ password })` in that verified session.
- This SMS OTP step is a password-recovery method built on verified phone sign-in; Supabase emits `SIGNED_IN`, not the email-specific `PASSWORD_RECOVERY` event. The app handles the OTP result separately.
- Phone recovery requires **Phone: enabled**, a configured SMS provider/sender, and working SMS delivery. The temporary staging setting **Confirm phone OFF** does not provide SMS delivery by itself. Without an SMS provider, phone recovery displays a configuration error; use the caretaker for account assistance until SMS is configured.
- The new-password form enforces at least 8 characters and matching confirmation. On success the local recovery session is signed out and the user must log in with their existing phone number and new password.

### Security and test limits

- Neither recovery path calls `signUp`, `register_member`, a storage upload, or a membership/verification RPC.
- Phone OTP recovery is rate-limited by Supabase Auth and SMS provider configuration. Configure CAPTCHA and suitable Auth rate limits before public launch.
- Simulated tests are authored for the UI flow and mocked Supabase method calls. The Playwright suite could not be executed in the implementation environment because browser navigation to its local test server was blocked; JavaScript syntax checks passed. No real Supabase email/SMS, redirect allow-list, recovery token, OTP or `updateUser` test has been performed. Test email delivery and phone OTP against staging before deployment.

## Verification and caretaker setup (migration 0004)

Verification is database-controlled. `verification_status` (`pending`, `verified`, `rejected`, `revoked`) is separate from `account_status` (`active`, `suspended`, `deactivated`). The older `estate_members.status` remains for legacy membership compatibility.

New resident and security membership rows are forced to `pending` by a database trigger. Applying migration 0004 also leaves existing resident/security rows pending; the migration does not silently trust earlier accounts. Pending, rejected, revoked, suspended or deactivated members can still load their own membership state but cannot use protected operational actions. The resident app displays a restricted account-state screen rather than attempting to load pass or gate data.

The caretaker dashboard contains a Resident and Security Verification queue. The queue and its Approve/Reject actions call database functions that check the caretaker's verified active role and estate. Review outcomes are recorded in append-only `verification_events`. Public-facing profile/directory results include database-derived verified status; the app does not create a badge from a local toggle.

The first caretaker is appointed with `supabase/bootstrap/initial_caretaker.sql` after migration 0004. It is a trusted, one-time setup operation executed through the Supabase SQL Editor by the project/database owner. It assigns the caretaker role to an existing Auth user, links the estate, records the operator and prevents a second bootstrap for that estate. Ordinary authenticated clients cannot execute the bootstrap function.

**More than one caretaker.** An estate can have several caretakers. After the first one is in place, another person signs up as a caretaker (an application, as before) and an existing caretaker approves it with the database function `approve_additional_caretaker(p_application_id)` (migration 0007). The function reads the approver from the signed-in session, not from anything the browser sends. It requires the approver to be an active, verified caretaker of the same estate, refuses self-approval and repeat approval, creates the new caretaker as verified and active with the photograph and details from the application, marks the application approved in the same transaction, and records an `approved` event in `verification_events` that names the approving caretaker. `bootstrap_initial_caretaker` is unchanged and remains owner-only. There is no screen for this yet, and caretakers cannot list pending applications from the browser yet (that table has no read access); both are the next piece of work.

**Caretaker sign-up closes after the first appointment.** The sign-up screen asks the database `caretaker_signup_available()` (migration 0008, callable before login, returns only true or false) and shows the Caretaker card only on `true`. It is `true` only while exactly one active estate exists and `estate_caretaker_bootstraps` has no record for it; that table is the authoritative record of the first appointment and is not readable by the browser. Any other answer, an error, or no server keeps the card hidden. `previewMode: true` always shows the card so the screen can be inspected. The rule is also enforced in the database: `register_member` answers `{"ok": false, "error": "caretaker_signup_closed"}` to any caretaker registration once the appointment exists, whatever the interface does. Resident and Security sign-up, the Caretaker dashboard and the login of an appointed caretaker are not affected. Caretaker applications stored before the appointment stay as they are and can still be approved. Under the current launch arrangement the owner appoints the first caretaker personally, so the Caretaker option is only needed (and only shown) until that has been done.

Migration 0004 cancels any outstanding active/awaiting/ready visitor passes belonging to residents who are not verified and active. Subsequent suspension, deactivation, membership deactivation, role change or verification loss immediately cancels open passes. Gate verification also checks both the security officer and host resident at scan and at final entry confirmation. A caretaker cannot schedule an unverified or inactive security account.

Registration is now in the app (Task 7). It goes through the `register_member` database function, which can only create a pending resident/security membership or a caretaker application. The browser never submits a verification status.

## Roles

- **Resident:** own passes, own name, phone, contact email, and photo. Cannot change apartment or role. Cannot confirm physical entry.
- **Security:** own profile even when off duty. Verify and confirm entry only while clocked in on their own account. Cannot approve for a resident. Cannot change role, estate, or gate assignment from the profile form.
- **Caretaker:** own profile, separate from estate name, address, and logo. Directory, shift schedule, and activity. Cannot edit the audit log or their own role.
- **Visitor:** no account. Ticket link only.

## Gate results

| Result | Colour | Meaning |
|---|---|---|
| APPROVED | Green | The server accepts the pass. Security must still press Confirm entry. |
| WAITING FOR APPROVAL | Amber | The resident has not answered. Hold the visitor. |
| DECLINED, EXPIRED, CANCELLED, USED, INVALID | Red | Do not admit. |

## Files

- `estate-pass/` — the app (HTML, CSS, JS, manifest, service worker, icons).
- `supabase/migrations/0001_init.sql` — tables, functions, row level security.
- `supabase/migrations/0002_storage.sql` — private `estate-assets` bucket.
- `supabase/migrations/0003_profile_email.sql` — contact email on `update_my_profile`.
- `supabase/migrations/0004_verification_foundation.sql` — verification/account status, audit history, caretaker bootstrap, restricted operational access and pass invalidation.
- `supabase/migrations/0006_self_registration.sql` — sign-up: `register_member`, caretaker applications, sign-up photo storage policies.
- `supabase/migrations/0007_additional_caretakers.sql` — `approve_additional_caretaker`: an existing caretaker approves a further caretaker's application.
- `supabase/migrations/0008_initial_caretaker_signup_gate.sql` — `caretaker_signup_available()` and a `register_member` that refuses caretaker sign-up once the first caretaker has been appointed.
- `supabase/migrations/0009_native_phone_auth.sql` — `register_member` now checks Resident/Security identity against `auth.users.phone` (native phone auth). Caretaker still checks `auth.users.email`.
- `supabase/bootstrap/initial_caretaker.sql` — one-time trusted initial caretaker setup template.
- `supabase/bootstrap/appoint_caretaker.sql` — appoint the first caretaker from their sign-up application (owner only).
- `supabase/functions/visitor-ticket/` — optional public ticket endpoint.
- `supabase/env.example` — variable names only.
- `tests/simulated/` — browser tests for sign up / log in. They use a stand-in for the Supabase client and are **simulated**. The app never loads them. See Task 7.
- `tests/db/` — SQL checks for migration 0009 with stand-ins for Supabase's `auth`, `storage` and `vault` (`run_db_tests.sh`). They need a scratch PostgreSQL and are **not live Supabase**.
- `HANDOVER.md` — architecture and the test record.

More detail is in `HANDOVER.md`.


## Task 4: Resident verification review interface

The caretaker dashboard now includes a detailed resident verification review flow. It loads pending resident and security records through the estate-scoped `get_verification_queue('all')` RPC, presents the richer review flow for residents, and preserves the existing security-personnel approval queue. Resident decisions are submitted through `review_member_verification(member_id, decision, reason)`. It does not query protected verification columns directly from the browser and does not require new database migrations. Approval requires confirmation. Rejection requires a reason and a second confirmation. The UI displays backend errors and only reports success after the RPC confirms the new status and the queue is re-read.

The existing pending-account restriction screen, server-side role checks, global verified badges, and Vault-based credential-key configuration are preserved. The service-worker shell cache is bumped to v6.

## Task 7: Sign up and Log in (replaces the Task 6 role cards)

The app opens on two buttons: **Sign up** and **Log in**.

**Sign up** (first time only): pick who you are, then fill that role’s details.

| Role | Fields |
|---|---|
| Resident | Full name, phone number, flat number, photo |
| Security | Full name, phone number, photo |
| Caretaker | Full name, phone number, Gmail, photo |

Every role also sets a **password** (and confirms it). This was not in the brief but a login needs a secret; the details above are not secret.

**Log in** (every later visit): Resident and Security use phone number + password (`signInWithPassword({ phone, password })`). The caretaker logs in with their Gmail + password (`signInWithPassword({ email, password })`). Typing an `@` selects email; anything else is read as a phone number. There is no role choice; the database decides the role. A saved session still reopens on the right dashboard, and **Sign out** returns to the two buttons.

How it works:

1. **Native phone auth (migration 0009).** Residents and Security register with `auth.signUp({ phone, password })`. The phone is normalised to E.164 first: `0803 123 4567`, `2348031234567` and `+234 803 123 4567` all become `+2348031234567`, and other international numbers (`+` then 8–15 digits, e.g. `+1 415 555 0123` → `+14155550123`) are kept. The caretaker registers with `auth.signUp({ email, password })`; the caretaker's phone is only a contact number sent to `register_member`. `register_member` checks that `auth.users.phone` (Supabase stores digits without the `+`) equals the normalised phone typed (Resident/Security), or that `auth.users.email` equals the email typed (Caretaker); otherwise it returns `identity_mismatch`.
2. Sign-up calls `auth.signUp`, uploads the photo to `signup/<user id>/avatar.jpg` (shrunk to 800 px JPEG on the phone), then calls `register_member`.
3. Resident/security: a **pending** membership is created. The person sees “Verification pending” until the caretaker approves them in the existing queue. Nothing operational loads before that.
4. Caretaker: an **application** is stored, not a caretaker membership (the database still refuses to create caretakers from the browser). The Caretaker option is offered only before the first caretaker is appointed (see "Caretaker sign-up closes after the first appointment" below). For the estate's first caretaker the owner confirms it with `supabase/bootstrap/appoint_caretaker.sql`; for any later caretaker an existing caretaker approves it with `approve_additional_caretaker` (migration 0007).
5. If sign-up stops half-way (for example the network drops after the account is created), signing up again with the same phone (or, for the caretaker, the same Gmail) and password finishes it. A used phone number or Gmail with a different password is refused and the person is pointed to Log in.
6. **Existing test accounts:** accounts created under 0006–0008 used the artificial email identity and have no `auth.users.phone`. They cannot register or log in by phone under 0009. Recreate them in staging (delete the old Auth users first), or set `phone` on the Auth user in the Supabase dashboard.
7. Password recovery (Task 11) is available from the Log in screen. Caretakers use the email reset link. Residents and Security verify their existing phone account with an SMS one-time code before choosing a new password. Phone recovery requires a working SMS provider; it does not create an account. See the Password recovery section below.

Review without a server: with a blank `supabaseUrl` and `previewMode: false`, open `index.html#/signup` or `index.html#/login` to see the screens. Submitting says the server is not connected. (`previewMode: true` shows sample data and no sign-in.)

Tests: `python3 tests/simulated/run_ui_tests.py` (needs Python Playwright with Chromium; takes a few minutes). `tests/db/run_db_tests.sh` runs the SQL checks on a scratch PostgreSQL. Both are simulated, not live Supabase. The record is in `HANDOVER.md`.

## Look and motion (Earthy Olive, taken from the reference demos)

The front end uses the exact palette and motion style of `estate-gate-demo.html` and `Estate Security Visitor flow demo.html`,
plus the morphing-popover style of the reference MP4. Behaviour is unchanged.

| File | Role |
|---|---|
| `estate-pass/css/tokens.css` | Palette copied verbatim from the demos (`#3E4A22`, `#9BAF88`, `#E8D9C1`, `#8B5E3C`, cream sheet `#fcfaf5`) and the two easing curves (`--sp`, `--pop`). Three looks: **Estate** (default, what "System" resolves to), **Light**, **Dark**. |
| `estate-pass/css/app.css` | Components. The "Estate Olive skin" block at the end maps every component to the demos' look. |
| `estate-pass/css/motion.css` | All animation: receding screen behind sheets, sheet rise, frosted popover morph, `+` to `x`, blur-to-sharp resolves, toast drop, scanner sweep, result badge pop. |
| `estate-pass/js/motion.js` | Presentation-only watcher. It never reads or writes app state. It animates only rows that are genuinely new or changed (the app re-renders lists every 20 s), and crossfades button, chip and number text changes. |

Turn all motion off by removing the `motion.css` link and `motion.js` script from `index.html`. `prefers-reduced-motion` is honoured.
