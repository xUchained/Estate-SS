# Candidate B local testing

This is a connected copy of the original estate-pass-olive-demo-theme.zip. The original archive is unchanged.

- `estate-pass/js/config.js` is configured for the Estate Pass staging project with the supplied publishable key.
- `previewMode` is false, so the app uses Supabase authentication instead of sample data.
- `appBaseUrl` is blank intentionally for local testing.
- Do not run the SQL migrations in this archive against the existing staging project. Migrations 0001-0009 are already applied there, and migration 0010 was applied separately. Migration 0011 remains pending.
- The app's login screen appears when there is no existing Supabase session. If this browser already has a saved Estate Pass session, it may enter that account directly. Use an Incognito window or clear only localhost site data to test the login screen.

This package has not yet been live-tested against Supabase.

## Bottom navigation and drawer swipe (added)
- `#bnav` (index.html, css/app.css end, js/ui.js `setTab`, js/app.js `bnGo` / `bnActive`): Home / Activities / Profile.
  Home = Home (resident), Gate (security), Overview (caretaker). Activities = My passes (resident), Security activity (security, new `activity` view), Activity log (caretaker). Profile = the existing profile editor on each role's home view.
- Drawer swipe (js/ui.js): right swipe from the left 32px opens, left swipe while open closes; the drawer follows the finger on phones.
- Service worker cache bumped to v14. Tests: sections 21a-21p in tests/simulated/run_ui_tests.py; 17b updated because Security activity is now its own view.

## Profile section (added)
- `profile` is now a real view for every role (OWN.profile in js/app.js). It holds the profile editor and Appearance (theme). Reached from the bottom bar's Profile tab or by tapping the header profile picture (`data-act="open-profile"`).
- Settings (sidebar) keeps only Install app, Preview mode and Sign out.
- Leaving Profile with unsaved edits asks first. Saving keeps you on Profile and shows a toast.

## Sidebar by role (added)
- Each role's own section is now "Home" in the sidebar; the other two roles' sections stay. Resident: Home, Security, Caretaker. Security: Home, Resident, Caretaker. Caretaker: Home, Security, Resident. Updates, Feedback and Settings unchanged.
- Resident "My passes" merged into Home (status tabs + list). The Activities tab still opens the same list without the new-pass button.


## Home / Profile / Header changes (latest)
- Home (resident) holds only the Expecting someone? card and New pass. The pass tabs and My passes list live in Activities (`data-v="passes"`).
- Profile shows the details card; the editor is collapsed until Edit profile, and collapses again after a successful save. Photo upload/change/remove is one circular control with a + badge (hidden file input, no Choose file).
- Caretaker: Estate management moved from Home to a sidebar "Estate" item (view `estate`); the sheet editor, name/address/logo saving are unchanged. Security Home is unchanged.
- The header profile identity is a non-interactive element. The + button is replaced by an Install app button (`#installBtn`), the only install entry point (removed from the sidebar footer and from Settings).
