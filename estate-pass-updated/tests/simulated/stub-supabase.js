// TEST-ONLY stand-in for @supabase/supabase-js. Never loaded by the shipped app.
// Playwright serves this in place of the esm.sh import. It is NOT Supabase and proves nothing about
// real Auth, RLS or the real my_profile function. It only lets the browser test exercise the app's own sign-in code.
const ACCOUNTS = window.__ACCOUNTS;
const calls = (window.__calls = window.__calls || []);
const KEY = "stub-session-email";
const listeners = [];
const uidOf = (email) => "uid-" + email;
// Native Auth identity: an email (caretaker) or an E.164 phone (resident, security). Accounts are keyed by it.
const identOf = (args) => args.email || args.phone || "";
const digits = (v) => String(v || "").replace(/\D/g, "");
const STORE = (window.__store = window.__store || { uploads: [], registered: [] });
const mk = (m) => ({ ok: true, member: Object.assign({ id: "m-" + m.email, estate_id: "e1", name: m.name, email: m.email, phone: "+2348030000000", photo_path: null, apartment: m.role === "resident" ? "Flat 1" : null, membership_status: "active", verification_status: "verified", account_status: "active", verified_at: null, verification_reason: null, created_at: "2026-01-01" }, m.member || {}, { role: m.role }), estate: { id: "e1", name: "Test Estate", address: "1 Test Road", timezone: "Africa/Lagos", logo_path: null } });
const sessionUser = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
const q = () => { const o = { select: () => o, order: () => o, limit: () => o, eq: () => o, in: () => o, then: (r) => r({ data: [], error: null }) }; return o; };
export function createClient(url, key, opts) {
  calls.push({ fn: "createClient", persist: !!(opts && opts.auth && opts.auth.persistSession) });
  return {
    auth: {
      async getSession() {
        const e = sessionUser();
        const user = e ? (e.includes("@") ? { id: uidOf(e), email: e } : { id: uidOf(e), phone: e }) : null;
        return { data: { session: user ? { user, access_token: "stub-session-token" } : null } };
      },
      onAuthStateChange(cb) {
        listeners.push(cb);
        window.__emitAuthState = (event, session) => {
          if (event === "PASSWORD_RECOVERY" && session && session.user) {
            const id = session.user.email || session.user.phone;
            if (id) localStorage.setItem(KEY, id);
          }
          listeners.forEach((listener) => listener(event, session || null));
        };
        return { data: { subscription: { unsubscribe() {} } } };
      },
      async resetPasswordForEmail(email, options) {
        calls.push({ fn: "resetPasswordForEmail", email, redirectTo: options && options.redirectTo });
        if (window.__resetEmailError) return { data: {}, error: Object.assign(new Error("email send failed"), { status: 500, code: "email_send_failed" }) };
        return { data: {}, error: null };
      },
      async signInWithOtp(args) {
        const id = args.phone || args.email || "";
        calls.push({ fn: "signInWithOtp", phone: args.phone, email: args.email, options: args.options || {} });
        if (window.__smsDisabled) return { data: {}, error: Object.assign(new Error("SMS provider unavailable"), { status: 400, code: "sms_send_failed" }) };
        if (!ACCOUNTS[id] || window.__unknownRecoveryPhone) return { data: {}, error: Object.assign(new Error("User not found"), { status: 400, code: "user_not_found" }) };
        return { data: { messageId: "stub-message" }, error: null };
      },
      async verifyOtp(args) {
        calls.push({ fn: "verifyOtp", phone: args.phone, token: args.token, type: args.type });
        const a = ACCOUNTS[args.phone];
        if (args.type !== "sms" || args.token !== "123456" || !a) return { data: {}, error: Object.assign(new Error("Token has expired or is invalid"), { status: 400, code: "otp_expired" }) };
        localStorage.setItem(KEY, args.phone);
        const returnedPhone = window.__recoveryPhoneMismatch ? "+2348039999999" : args.phone;
        const user = { id: uidOf(args.phone), phone: returnedPhone };
        const session = { user, access_token: "stub-recovery-token" };
        listeners.forEach((listener) => listener("SIGNED_IN", session));
        return { data: { user, session }, error: null };
      },
      async getUser() {
        const id = sessionUser(); const a = id && ACCOUNTS[id];
        return { data: { user: a ? { id: uidOf(id), email: id.includes("@") ? id : undefined, phone: id.includes("@") ? undefined : id } : null }, error: null };
      },
      async updateUser(args) {
        const id = sessionUser();
        calls.push({ fn: "updateUser", hasPassword: !!(args && args.password), passwordLength: (args && args.password || "").length });
        if (!id || !ACCOUNTS[id]) return { data: {}, error: Object.assign(new Error("Auth session missing"), { status: 401, code: "session_not_found" }) };
        if (!args || typeof args.password !== "string" || args.password.length < 8) return { data: {}, error: Object.assign(new Error("Password should be at least 8 characters"), { status: 422, code: "weak_password" }) };
        ACCOUNTS[id].password = args.password;
        return { data: { user: { id: uidOf(id) } }, error: null };
      },
      async signInWithPassword(args) {
        const id = identOf(args);
        calls.push({ fn: "signInWithPassword", keys: Object.keys(args).sort(), email: args.email, phone: args.phone, ident: id });
        if (/^down@/.test(id) || /^\+234800000005(1)$/.test(id)) { const e = new Error("Failed to fetch"); e.name = "AuthRetryableFetchError"; e.status = 0; return { data: {}, error: e }; }
        if (/^limited@/.test(id) || /^\+234800000005(2)$/.test(id)) return { data: {}, error: Object.assign(new Error("rate"), { status: 429, code: "over_request_rate_limit" }) };
        if (/^unconf@/.test(id)) return { data: {}, error: Object.assign(new Error("Email not confirmed"), { status: 400, code: "email_not_confirmed" }) };
        if (/^\+234800000005(3)$/.test(id)) return { data: {}, error: Object.assign(new Error("Phone not confirmed"), { status: 400, code: "phone_not_confirmed" }) };
        const a = ACCOUNTS[id];
        if (!a || a.password !== args.password) return { data: {}, error: Object.assign(new Error("Invalid login credentials"), { status: 400, code: "invalid_credentials" }) };
        localStorage.setItem(KEY, id);
        listeners.forEach((l) => l("SIGNED_IN", { user: { email: args.email } }));
        return { data: { session: { user: { id: uidOf(id), email: args.email, phone: args.phone } } }, error: null };
      },
      async signUp(args) {
        const id = identOf(args);
        calls.push({ fn: "signUp", keys: Object.keys(args).sort(), email: args.email, phone: args.phone, ident: id });
        if (/^down@/.test(id)) { const e = new Error("Failed to fetch"); e.name = "AuthRetryableFetchError"; e.status = 0; return { data: {}, error: e }; }
        if (window.__phoneDisabled && args.phone) return { data: {}, error: Object.assign(new Error("Unsupported phone provider"), { status: 400, code: "phone_provider_disabled" }) };
        if (ACCOUNTS[id]) return { data: {}, error: Object.assign(new Error(args.phone ? "Phone number already registered" : "User already registered"), { status: 422, code: args.phone ? "phone_exists" : "user_already_exists" }) };
        if (args.password.length < 8) return { data: {}, error: Object.assign(new Error("Password should be at least 8 characters"), { status: 422, code: "weak_password" }) };
        if (window.__confirmEmail) return { data: { user: { id: uidOf(id) }, session: null }, error: null };
        // __phoneTamper simulates an account whose stored phone differs from the one the form later sends.
        const stored = args.phone && window.__phoneTamper ? window.__phoneTamper : id;
        ACCOUNTS[id] = { password: args.password, role: null, name: "", email: id, authIdent: stored, noMembership: true, fresh: true };
        localStorage.setItem(KEY, id);
        listeners.forEach((l) => l("SIGNED_IN", { user: { email: args.email } }));
        return { data: { user: { id: uidOf(id) }, session: { user: { id: uidOf(id), email: args.email, phone: args.phone } } }, error: null };
      },
      async signOut(o) {
        calls.push({ fn: "signOut", scope: (o && o.scope) || "global" });
        localStorage.removeItem(KEY);
        listeners.forEach((l) => l("SIGNED_OUT", null));
        return { error: null };
      }
    },
    async rpc(name, args) {
      calls.push({ fn: "rpc", name, args: args || {} });
      const e = sessionUser(); const a = e && ACCOUNTS[e];
      if (window.__passes && name === "create_visitor_pass") { const id = "p" + window.__passes.length, sec = { ok: true, gate_token: "g" + id + "x".repeat(24), phrase: "amber-river-stone-lamp-42", ticket_token: "t" + id + "x".repeat(24) }; window.__secrets = window.__secrets || {}; window.__secrets[id] = sec; window.__passes.push({ id, public_code: "EP-T" + window.__passes.length, resident_id: "m-" + e, visitor_name: args.p_name, visitor_phone: args.p_phone, expires_at: new Date(Date.now() + 4 * 36e5).toISOString(), valid_from: new Date().toISOString(), admission_preference: args.p_preference, status: "active", admitted_at: null, created_at: new Date().toISOString() }); return { data: Object.assign({ ok: true, pass_id: id, duplicate: false }, sec), error: null }; }
      if (window.__passes && name === "get_my_pass_secrets") return { data: (window.__secrets || {})[args.p_id] || { ok: false }, error: null };
      if (name === "update_my_profile") { if (!a) return { data: { ok: false, error: "not_signed_in" }, error: null }; a.name = args.p_name; a.phone = args.p_phone; a.contact_email = args.p_email; return { data: { ok: true }, error: null }; }
      if (name === "set_my_photo") return { data: { ok: true }, error: null };
      if (name === "my_profile") { if (!a || a.noMembership) return { data: { ok: false, error: "no_membership" }, error: null }; if (a.profileError) return { data: null, error: { message: "boom" } }; return { data: mk(a), error: null }; }
      if (name === "my_signup_status") return { data: a && a.application ? { ok: true, role: "caretaker", status: "pending" } : { ok: false }, error: null };
      // Task 9. The real answer comes from the database; here the test sets window.__caretakerOpen / __caretakerErr.
      if (name === "caretaker_signup_available") {
        if (window.__caretakerErr) return { data: null, error: { message: "boom" } };
        return { data: window.__caretakerOpen === undefined ? true : window.__caretakerOpen, error: null };
      }
      if (name === "register_member") {
        if (!a) return { data: { ok: false, error: "not_signed_in" }, error: null };
        if (args.p_role === "caretaker" && window.__registerClosed) return { data: { ok: false, error: "caretaker_signup_closed" }, error: null };
        if (window.__failRegister) return { data: { ok: false, error: window.__failRegister }, error: null };
        if (!a.noMembership || a.application) return { data: { ok: false, error: "already_registered" }, error: null };
        // Mirrors 0009: caretaker -> auth email equals p_email; resident/security -> auth phone equals p_phone (digits).
        // Accounts keyed by a fake "<digits>@domain" email are rejected for phone roles, as in the database.
        const ai = a.authIdent || a.email;
        if (args.p_role === "caretaker") { if (String(ai).toLowerCase() !== String(args.p_email || "").toLowerCase()) return { data: { ok: false, error: "identity_mismatch" }, error: null }; }
        else if (ai.includes("@") || digits(ai) !== digits(args.p_phone)) return { data: { ok: false, error: "identity_mismatch" }, error: null };
        STORE.registered.push(args);
        a.name = args.p_name;
        if (args.p_role === "caretaker") { a.application = true; return { data: { ok: true, pending_caretaker: true }, error: null }; }
        a.role = args.p_role; a.noMembership = false;
        a.member = { verification_status: "pending", phone: args.p_phone, apartment: args.p_flat, photo_path: args.p_photo_path };
        return { data: mk(a), error: null };
      }
      if (name === "get_visitor_ticket") return { data: window.__ticket || { ok: false }, error: null };
      if (name === "visible_directory" && window.__directory) return { data: window.__directory, error: null };
      if (["active_roster", "visible_directory", "get_verification_queue"].includes(name)) return { data: [], error: null };
      return { data: null, error: null };
    },
    from: (t) => (t === "visitor_passes_safe" && window.__passes ? Object.assign(q(), { then: (r) => r({ data: window.__passes.slice(), error: null }) }) : q()),
    functions: { async invoke(name, opts) {
      calls.push({ fn: "invoke", name, body: opts && opts.body, headers: opts && opts.headers });
      const mode = window.__feedback || "ok";
      if (mode === "ok") return { data: { ok: true }, error: null };
      if (mode === "network") return { data: null, error: { name: "FunctionsFetchError", message: "Failed to send" } };
      return { data: null, error: { name: "FunctionsHttpError", context: { json: async () => ({ ok: false, error: mode }) } } };
    } },
    storage: { from: () => ({ upload: async (path, blob, opts) => { calls.push({ fn: "upload", path, type: blob && blob.type, size: blob && blob.size, opts }); if (window.__failUpload) return { data: null, error: { message: "denied" } }; STORE.uploads.push(path); return { data: { path }, error: null }; }, createSignedUrl: async () => ({ data: null, error: { message: "none" } }), createSignedUrls: async () => ({ data: [], error: null }) }) },
    channel() { const c = { on: () => c, subscribe: (f) => { f && f("SUBSCRIBED"); return c; } }; return c; },
    removeChannel() {}
  };
}
