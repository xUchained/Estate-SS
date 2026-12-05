# Candidate B local testing

This is a connected copy of the original estate-pass-olive-demo-theme.zip. The original archive is unchanged.

- `estate-pass/js/config.js` is configured for the Estate Pass staging project with the supplied publishable key.
- `previewMode` is false, so the app uses Supabase authentication instead of sample data.
- `appBaseUrl` is blank intentionally for local testing.
- Do not run the SQL migrations in this archive against the existing staging project. Migrations 0001-0009 are already applied there, and migration 0010 was applied separately. Migration 0011 remains pending.
- The app's login screen appears when there is no existing Supabase session. If this browser already has a saved Estate Pass session, it may enter that account directly. Use an Incognito window or clear only localhost site data to test the login screen.

This package has not yet been live-tested against Supabase.
