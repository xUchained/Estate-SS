"""SIMULATED browser tests for sign up / log in (Task 7, extended for native phone auth in 0009). Not run against live Supabase.
Playwright loads the real estate-pass files. Only two things are replaced: js/config.js (so the app leaves
interface-preview mode) and the esm.sh supabase-js import (replaced by tests/simulated/stub-supabase.js).
The stand-in is NOT Supabase: it proves nothing about real Auth, real storage policies, real RLS or the SQL.
Usage: python3 tests/simulated/run_ui_tests.py   (from the project root)"""
import http.server, threading, functools, json, os, sys, struct, zlib
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.abspath(os.path.join(ROOT, "..", "..", "estate-pass"))
SHOTS = os.environ.get("SHOTS", "/tmp/ep-shots"); os.makedirs(SHOTS, exist_ok=True)
STUB = open(os.path.join(ROOT, "stub-supabase.js"), encoding="utf-8").read()
PW = "correct-horse"
def acct(email, role, **kw):
    d = {"password": PW, "role": role, "name": role.title() + " User", "email": email}
    d.update(kw); return d
ACCOUNTS = {
  "+2348030000001": acct("+2348030000001", "resident"),
  "+2348030000002": acct("+2348030000002", "security"),
  "care@gmail.test": acct("care@gmail.test", "caretaker"),
  "+2348030000003": acct("+2348030000003", "resident", member={"verification_status": "pending"}),
  "+2348030000004": acct("+2348030000004", "resident", member={"verification_status": "rejected", "verification_reason": "Not on the register"}),
  "+2348030000005": acct("+2348030000005", "security", member={"verification_status": "revoked", "verification_reason": "Revoked"}),
  "+2348030000006": acct("+2348030000006", "resident", member={"account_status": "suspended"}),
  "+2348030000007": acct("+2348030000007", "resident", noMembership=True),
  "applicant@gmail.test": acct("applicant@gmail.test", "caretaker", noMembership=True, application=True),
  "+2348030000008": acct("+2348030000008", "resident", profileError=True),
  "+14155550123": acct("+14155550123", "resident"),
  "+447911123456": acct("+447911123456", "security"),
  "+2348030000009": acct("+2348030000009", "security", noMembership=True),
  "+14155550199": acct("+14155550199", "resident", noMembership=True),
  "halfcare@gmail.test": acct("halfcare@gmail.test", "caretaker", noMembership=True),
}
BASECFG = 'window.EP_CONFIG={previewMode:false,supabaseUrl:"https://test.invalid",supabaseAnonKey:"%s",appBaseUrl:"",ticketFunctionUrl:""};' % ("k" * 40)
CONFIG = [BASECFG]

def png(w, h):
    rows = []
    for y in range(h):
        rows.append(b"\x00" + b"".join(bytes(((x * 255) // w, (y * 255) // h, 128)) for x in range(w)))
    raw = b"".join(rows)
    def ch(t, d): c = struct.pack(">I", len(d)) + t + d; return c + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw, 1)) + ch(b"IEND", b"")
PHOTO = {"name": "me.png", "mimeType": "image/png", "buffer": png(1600, 1200)}

class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Q, directory=APP))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = "http://127.0.0.1:%d/index.html" % srv.server_port

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond), detail)); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(detail) if (detail and not cond) else ""))

STUB_WITH = STUB.replace("const ACCOUNTS = window.__ACCOUNTS;", "const ACCOUNTS = %s;" % json.dumps(ACCOUNTS))
def route_all(ctx):
    def h(route):
        u = route.request.url
        if u.endswith("/js/config.js"): return route.fulfill(body=CONFIG[0], content_type="application/javascript")
        if "esm.sh" in u: return route.fulfill(body=STUB_WITH, content_type="application/javascript")
        if "fonts.g" in u: return route.abort()
        route.continue_()
    ctx.route("**/*", h)

def new_page(browser, w=1280, h=900, ticket=None, init="", **kw):
    ctx = browser.new_context(viewport={"width": w, "height": h}, **kw)
    if ticket is not None: ctx.add_init_script("window.__ticket=%s;" % json.dumps(ticket))
    if init: ctx.add_init_script(init)
    ctx.add_init_script("try{sessionStorage.setItem('ep-splash','1')}catch(e){}")
    route_all(ctx)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.errs = errs
    return ctx, pg

def open_app(pg, hash="", cloud=True):
    pg.goto(BASE + hash)
    if cloud: pg.wait_for_function("window.__calls && window.__calls.some(c=>c.fn==='createClient')", timeout=8000)
    pg.wait_for_timeout(400)

def calls(pg): return pg.evaluate("window.__calls")
def rpcs(pg, name=None): return [c for c in calls(pg) if c["fn"] == "rpc" and (name is None or c["name"] == name)]
def vis(pg, sel): return pg.locator(sel).is_visible()
def on_panels(pg): return pg.evaluate("[...document.querySelectorAll('main .panel.on')].map(p=>p.id)")
def overflow(pg): return pg.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
def fill_sign(pg, ident, pw=PW):
    pg.fill("#em", ident); pg.fill("#pw", pw); pg.click("#login"); pg.wait_for_timeout(700)
def to_login(pg): pg.click("#goLogin")
def to_form(pg, role):
    if pg.locator("#goSignup").is_visible(): pg.click("#goSignup")
    elif pg.locator("#signupForm").is_visible(): pg.click("#signupBack")
    pg.locator('[data-signup-role="%s"]' % role).wait_for(state="visible", timeout=3000)
    pg.click('[data-signup-role="%s"]' % role)
def fill_su(pg, name="Ada Obi", phone="0803 000 1111", flat="Flat 4B", mail=None, pw=PW, pw2=None, photo=True):
    pg.fill("#suName", name); pg.fill("#suPhone", phone)
    if pg.locator("#suFlat").is_visible(): pg.fill("#suFlat", flat)
    if pg.locator("#suEmail").is_visible(): pg.fill("#suEmail", mail or "")
    if photo: pg.set_input_files("#suPhoto", files=[PHOTO]); pg.wait_for_timeout(500)
    pg.fill("#suPw", pw); pg.fill("#suPw2", pw if pw2 is None else pw2)
def submit_su(pg): pg.click("#signupSubmit"); pg.wait_for_timeout(900)

with sync_playwright() as p:
    chromium_path = os.environ.get("CHROMIUM_PATH")
    br = p.chromium.launch(executable_path=chromium_path) if chromium_path else p.chromium.launch()

    # 1. home
    ctx, pg = new_page(br); open_app(pg)
    check("1a home shows Sign up and Log in", vis(pg, "#authHome") and vis(pg, "#goSignup") and vis(pg, "#goLogin") and pg.inner_text("#goSignup") == "Sign up" and pg.inner_text("#goLogin") == "Log in")
    check("1b no role cards, forms hidden", not vis(pg, "#signupRole") and not vis(pg, "#signupForm") and not vis(pg, "#authForm"))
    check("1c no visitor sign-up and no old role sign-in cards", "Visitors do not sign up" in pg.inner_text("#authHome") and pg.locator("[data-auth-role]").count() == 0)
    pg.screenshot(path=SHOTS + "/home.png")
    pg.click("#goSignup")
    check("1d sign up opens role choice with three roles", vis(pg, "#signupRole") and pg.locator("#signupRole .role-card").count() == 3)
    pg.screenshot(path=SHOTS + "/roles.png")
    pg.click("#signupRoleBack"); check("1e back returns home", vis(pg, "#authHome"))
    pg.click("#goLogin"); check("1f log in opens login form with phone/Gmail + password", vis(pg, "#authForm") and pg.get_attribute("#pw", "type") == "password" and "Phone number or Gmail" in pg.inner_text("#authForm"))
    pg.screenshot(path=SHOTS + "/login.png")
    pg.click("#loginSignupLink"); check("1g login -> sign up link", vis(pg, "#signupRole"))
    check("1h no page errors", pg.errs == [], pg.errs); ctx.close()

    # 2. fields per role
    ctx, pg = new_page(br); open_app(pg)
    vis_ids = {}
    for role in ["resident", "security", "caretaker"]:
        to_form(pg, role)
        vis_ids[role] = {k: vis(pg, "#" + k) for k in ["suName", "suPhone", "suFlat", "suEmail", "suPhoto", "suPw", "suPw2"]}
        pg.screenshot(path=SHOTS + "/signup-%s.png" % role)
        pg.click("#signupBack")
    check("2a resident: name, phone, flat, photo (no Gmail)", all(vis_ids["resident"][k] for k in ["suName", "suPhone", "suFlat", "suPhoto"]) and not vis_ids["resident"]["suEmail"], vis_ids["resident"])
    check("2b security: name, phone, photo (no flat, no Gmail)", all(vis_ids["security"][k] for k in ["suName", "suPhone", "suPhoto"]) and not vis_ids["security"]["suFlat"] and not vis_ids["security"]["suEmail"], vis_ids["security"])
    check("2c caretaker: name, phone, Gmail, photo (no flat)", all(vis_ids["caretaker"][k] for k in ["suName", "suPhone", "suEmail", "suPhoto"]) and not vis_ids["caretaker"]["suFlat"], vis_ids["caretaker"])
    check("2d every role has password + confirm", all(v["suPw"] and v["suPw2"] for v in vis_ids.values()))
    check("2e no page errors", pg.errs == [], pg.errs); ctx.close()

    # 3. validation (nothing sent)
    ctx, pg = new_page(br); open_app(pg)
    to_form(pg, "resident")
    cases = [("name", dict(name="A"), "full name"), ("phone", dict(phone="123"), "mobile number"), ("flat", dict(flat=""), "flat number"),
             ("photo", dict(photo=False), "photo"), ("short pw", dict(pw="abc"), "8 characters"), ("mismatch", dict(pw2="different-pw"), "do not match")]
    for label, kw, frag in cases:
        to_form(pg, "security"); to_form(pg, "resident")  # re-entering from another role clears photo and fields
        fill_su(pg, **kw); submit_su(pg)
        check("3 resident validation: %s" % label, frag in pg.inner_text("#signupErr").lower(), pg.inner_text("#signupErr"))
    check("3g validation never calls the server", not [c for c in calls(pg) if c["fn"] in ("signUp", "upload") or (c["fn"] == "rpc" and c["name"] == "register_member")])
    to_form(pg, "caretaker")
    fill_su(pg, mail="not-an-email"); submit_su(pg)
    check("3h caretaker needs a valid Gmail", "gmail" in pg.inner_text("#signupErr").lower(), pg.inner_text("#signupErr"))
    check("3i no page errors", pg.errs == [], pg.errs); ctx.close()

    # 4. successful sign-ups
    for role, kw in [("resident", dict(phone="0803 000 1111")), ("security", dict(phone="+2348030002222")), ("caretaker", dict(phone="08030003333", mail="New.Care@Gmail.test"))]:
        ctx, pg = new_page(br); open_app(pg); to_form(pg, role); fill_su(pg, **kw); submit_su(pg)
        cs = calls(pg)
        su = [c for c in cs if c["fn"] == "signUp"]; up = [c for c in cs if c["fn"] == "upload"]; rg = rpcs(pg, "register_member")
        exp_email = "new.care@gmail.test" if role == "caretaker" else ("+2348030001111" if role == "resident" else "+2348030002222")
        exp_keys = ["email", "password"] if role == "caretaker" else ["password", "phone"]
        check("4a %s: signUp sent only %s, identity = %s" % (role, "+".join(exp_keys), exp_email), len(su) == 1 and su[0]["keys"] == exp_keys and su[0]["ident"] == exp_email and (su[0]["email"] is None) == (role != "caretaker") and (su[0]["phone"] is None) == (role == "caretaker"), su)
        check("4b %s: photo uploaded to signup/<uid>/avatar.jpg as small jpeg" % role, len(up) == 1 and up[0]["path"] == "signup/uid-%s/avatar.jpg" % exp_email and up[0]["type"] == "image/jpeg" and 0 < up[0]["size"] < 2 * 1024 * 1024, up)
        a = rg[0]["args"] if rg else {}
        check("4c %s: register_member args" % role, len(rg) == 1 and sorted(a) == ["p_email", "p_flat", "p_name", "p_phone", "p_photo_path", "p_role"] and a["p_role"] == role and a["p_name"] == "Ada Obi" and a["p_phone"].startswith("+234") and a["p_photo_path"] == up[0]["path"], a)
        check("4d %s: flat only for resident, email only for caretaker" % role, (a.get("p_flat") == "Flat 4B") == (role == "resident") and (a.get("p_email") == "New.Care@Gmail.test") == (role == "caretaker"), a)
        if role == "caretaker":
            check("4e caretaker: no dashboard, session dropped locally, application message shown", on_panels(pg) == [] and vis(pg, "#authHome") and "application was received" in pg.inner_text("#authNote") and any(c["fn"] == "signOut" and c["scope"] == "local" for c in cs), pg.inner_text("#authNote"))
            check("4f caretaker: no operational RPC", [c["name"] for c in rpcs(pg) if c["name"] not in ("register_member", "my_signup_status", "caretaker_signup_available")] == [])
        else:
            st = pg.inner_text("#account-state") if vis(pg, "#account-state") else ""
            check("4e %s: lands on Verification pending screen, no dashboard" % role, "Verification pending" in st and on_panels(pg) == [] and not vis(pg, "#auth"), st)
            check("4f %s: no data RPC for the pending member" % role, [c["name"] for c in rpcs(pg) if c["name"] not in ("register_member", "my_profile", "caretaker_signup_available")] == [], [c["name"] for c in rpcs(pg)])
        pg.screenshot(path=SHOTS + "/after-signup-%s.png" % role)
        check("4g %s: no page errors" % role, pg.errs == [], pg.errs); ctx.close()

    # 5. log in
    exp = [("0803 000 0001", "p-tenant"), ("+2348030000001", "p-tenant"), ("08030000002", "p-guard"), ("Care@Gmail.test", "p-care")]
    for ident, panel in exp:
        ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, ident)
        si = [c for c in calls(pg) if c["fn"] == "signInWithPassword"]
        want = ["email", "password"] if "@" in ident else ["password", "phone"]
        want_id = ident.lower() if "@" in ident else ("+2348030000001" if "0001" in ident else "+2348030000002")
        check("5a login '%s': only %s sent, identity %s" % (ident, "+".join(want), want_id), len(si) == 1 and si[0]["keys"] == want and si[0]["ident"] == want_id, si)
        check("5b login '%s': own dashboard only (%s)" % (ident, panel), on_panels(pg) == [panel] and not vis(pg, "#auth") and vis(pg, "#out"), on_panels(pg))
        pg.reload(); pg.wait_for_timeout(1200)
        check("5c login '%s': session survives reload" % ident, on_panels(pg) == [panel])
        pg.click("#out"); pg.wait_for_timeout(500)
        check("5d login '%s': sign out -> home, 'Signed out'" % ident, vis(pg, "#authHome") and "Signed out" in pg.inner_text("#authNote") and not vis(pg, "#out"))
        check("5e login '%s': no page errors" % ident, pg.errs == [], pg.errs); ctx.close()

    # 6. login problems
    ctx, pg = new_page(br); open_app(pg)
    probes = [("08030000001", "wrong-password", "Incorrect"), ("08030009999", PW, "Incorrect"), ("0123", PW, "phone number you signed up with"), ("", "", "Enter your"),
              ("down@x.test", PW, "Could not reach"), ("limited@x.test", PW, "Too many"), ("unconf@x.test", PW, "not been confirmed")]
    for ident, pw, frag in probes:
        to_login(pg) if not vis(pg, "#authForm") else None
        fill_sign(pg, ident, pw)
        check("6a login problem '%s' -> %s" % (ident, frag), frag in pg.inner_text("#aerr") and on_panels(pg) == [] and pg.evaluate("localStorage.getItem('stub-session-email')") is None, pg.inner_text("#aerr"))
    check("6b no page errors", pg.errs == [], pg.errs); ctx.close()
    for num, frag in [("08030000003", "Verification pending"), ("08030000004", "Not on the register"), ("08030000005", "Revoked"), ("08030000006", "suspended")]:
        ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, num)
        names = [c["name"] for c in rpcs(pg)]
        check("6c %s shows restricted screen with '%s', no data RPC" % (num, frag), frag.lower() in pg.inner_text("#account-state").lower() and on_panels(pg) == [] and all(n == "my_profile" for n in names), names)
        ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "08030000007")
    check("6d unfinished sign-up: told to sign up again, session removed", "not finished" in pg.inner_text("#aerr") and on_panels(pg) == [] and pg.evaluate("localStorage.getItem('stub-session-email')") is None, pg.inner_text("#aerr")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "applicant@gmail.test")
    check("6e caretaker applicant: waiting message, no dashboard", "application was received" in pg.inner_text("#aerr") and on_panels(pg) == [], pg.inner_text("#aerr")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "08030000008")
    check("6f failing my_profile: refused, signed out", on_panels(pg) == [] and "could not be verified" in pg.inner_text("#aerr") and pg.evaluate("localStorage.getItem('stub-session-email')") is None, pg.inner_text("#aerr")); ctx.close()

    # 7. duplicates and recovery
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030000001", pw="another-password"); submit_su(pg)
    check("7a phone already used, different password: asked to log in, go-to-login button shown", "already registered" in pg.inner_text("#signupErr") and vis(pg, "#signupToLogin") and not rpcs(pg, "register_member") and not [c for c in calls(pg) if c["fn"] == "upload"])
    pg.click("#signupToLogin"); check("7b button opens log in", vis(pg, "#authForm")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030000001", pw=PW); submit_su(pg)
    check("7c complete account + right password: not re-registered, signed out again", "already registered" in pg.inner_text("#signupErr") and not rpcs(pg, "register_member") and pg.evaluate("localStorage.getItem('stub-session-email')") is None); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030000007", pw=PW, flat="Flat 9"); submit_su(pg)
    check("7d half-finished account + same password: registration is finished", len(rpcs(pg, "register_member")) == 1 and "Verification pending" in pg.inner_text("#account-state")); ctx.close()
    ctx, pg = new_page(br, init="window.__failUpload=true;"); open_app(pg); to_form(pg, "security"); fill_su(pg, phone="08030005555"); submit_su(pg)
    check("7e photo upload fails: clear message, nothing registered, no dashboard", "photo did not upload" in pg.inner_text("#signupErr") and not rpcs(pg, "register_member") and on_panels(pg) == [] and vis(pg, "#signupForm"))
    pg.evaluate("window.__failUpload=false"); submit_su(pg)
    check("7f retry finishes it without creating a second account", len(rpcs(pg, "register_member")) == 1 and "Verification pending" in pg.inner_text("#account-state") and len([c for c in calls(pg) if c["fn"] == "signUp"]) == 2); ctx.close()
    ctx, pg = new_page(br, init="window.__failRegister='photo_required';"); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030006666"); submit_su(pg)
    check("7g server refuses registration: its reason is shown, form stays", "photo was not received" in pg.inner_text("#signupErr") and vis(pg, "#signupForm") and on_panels(pg) == []); ctx.close()
    ctx, pg = new_page(br, init="window.__confirmEmail=true;"); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030007777"); submit_su(pg)
    check("7h project requires email confirmation: explained, nothing uploaded", "confirmation" in pg.inner_text("#signupErr") and not [c for c in calls(pg) if c["fn"] == "upload"]); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "resident")
    pg.fill("#suName", "Ada Obi"); pg.fill("#suPhone", "08030008888"); pg.fill("#suFlat", "F1"); pg.set_input_files("#suPhoto", files=[{"name": "x.txt", "mimeType": "text/plain", "buffer": b"hello"}]); pg.wait_for_timeout(300)
    check("7i a non-image file is refused", "JPG, PNG or WebP" in pg.inner_text("#signupErr") or "could not be read" in pg.inner_text("#signupErr"), pg.inner_text("#signupErr")); ctx.close()

    # 8. public routes unaffected
    ctx, pg = new_page(br, ticket={"ok": False}); open_app(pg, "#/ticket/" + "a" * 64)
    check("8a visitor ticket link needs no sign-up or log in", not vis(pg, "#auth") and "Invitation not found" in pg.inner_text("body")); ctx.close()
    ctx, pg = new_page(br); open_app(pg, "#/gate/verify/" + "b" * 64)
    check("8b gate verify link still restricted", "restricted to authorised security personnel" in pg.inner_text("body") and not vis(pg, "#p-tenant")); ctx.close()

    # 9. review route without a server (config left blank)
    CONFIG[0] = 'window.EP_CONFIG={previewMode:false,supabaseUrl:"",supabaseAnonKey:"",appBaseUrl:"",ticketFunctionUrl:""};'
    ctx, pg = new_page(br); open_app(pg, "#/signup", cloud=False)
    check("9a #/signup opens the sign-up screens with no server", vis(pg, "#signupRole") and vis(pg, "#auth"))
    pg.click('[data-signup-role="resident"]'); fill_su(pg, phone="08030000099"); submit_su(pg)
    check("9b submit with no server says not connected, nothing stored", "not connected" in pg.inner_text("#signupErr") and pg.evaluate("Object.keys(localStorage).length") == 0)
    open_app(pg, "#/login", cloud=False); pg.evaluate("location.reload()"); pg.wait_for_timeout(500)
    check("9c #/login opens login with no server", vis(pg, "#authForm"))
    check("9d no page errors", pg.errs == [], pg.errs); ctx.close()
    CONFIG[0] = BASECFG

    # 10. small screens and dark mode
    for w, h in [(390, 844), (360, 640), (320, 568)]:
        for scheme in ["light", "dark"]:
            ctx, pg = new_page(br, w=w, h=h, has_touch=True, is_mobile=True, color_scheme=scheme); open_app(pg)
            worst = overflow(pg); okh = pg.evaluate("[...document.querySelectorAll('#goSignup,#goLogin')].every(b=>b.getBoundingClientRect().height>=44)")
            pg.click("#goSignup"); worst = max(worst, overflow(pg)); okh = okh and pg.evaluate("[...document.querySelectorAll('#signupRole .role-card')].every(b=>b.getBoundingClientRect().height>=44 && b.getBoundingClientRect().right<=innerWidth)")
            pg.click('[data-signup-role="caretaker"]'); fill_su(pg, mail="c@gmail.test"); pg.set_input_files("#suPhoto", files=[PHOTO]); pg.wait_for_timeout(300)
            worst = max(worst, overflow(pg)); pg.screenshot(path=SHOTS + "/mobile-signup-%d-%s.png" % (w, scheme), full_page=True)
            pg.click("#signupLoginLink"); worst = max(worst, overflow(pg))
            check("10 %dx%d %s: no horizontal overflow, tap targets >= 44px" % (w, h, scheme), worst <= 0 and okh, (worst, okh)); ctx.close()

    # 11. Task 9: caretaker sign-up gate (simulated; the SQL side is tested separately against PostgreSQL)
    def role_state(pg):
        return pg.evaluate("Object.fromEntries([...document.querySelectorAll('#signupRole .role-card')].map(b=>[b.dataset.signupRole,!b.hidden && b.getBoundingClientRect().height>0]))")
    ctx, pg = new_page(br); open_app(pg); pg.click("#goSignup"); pg.wait_for_timeout(400)
    check("11a database says open: all three cards shown", role_state(pg) == {"resident": True, "security": True, "caretaker": True}, role_state(pg))
    qa = rpcs(pg, "caretaker_signup_available")
    check("11b queried before login with no arguments", len(qa) >= 1 and qa[0]["args"] == {} and not [c for c in calls(pg) if c["fn"] == "signInWithPassword"], qa); ctx.close()
    ctx, pg = new_page(br, init="window.__caretakerOpen=false;"); open_app(pg); pg.click("#goSignup"); pg.wait_for_timeout(400)
    check("11c database says closed: Caretaker card hidden, Resident and Security still shown", role_state(pg) == {"resident": True, "security": True, "caretaker": False}, role_state(pg))
    pg.screenshot(path=SHOTS + "/signup-caretaker-closed.png")
    check("11d resident and security forms still open when closed", (pg.click('[data-signup-role="resident"]') or vis(pg, "#signupForm")) and (pg.click("#signupBack") or True) and (pg.click('[data-signup-role="security"]') or vis(pg, "#signupForm")))
    pg.click("#signupBack"); pg.click('[data-signup-role="resident"]'); fill_su(pg, phone="08030009001"); submit_su(pg)
    check("11e resident can still register while caretaker sign-up is closed", [c["args"]["p_role"] for c in rpcs(pg, "register_member")] == ["resident"] and "Verification pending" in pg.inner_text("body"), pg.inner_text("body")[:200]); ctx.close()
    ctx, pg = new_page(br, init="window.__caretakerErr=true;"); open_app(pg); pg.click("#goSignup"); pg.wait_for_timeout(400)
    check("11f database cannot confirm (error): Caretaker card hidden (fail closed)", role_state(pg)["caretaker"] is False and role_state(pg)["resident"] is True, role_state(pg)); ctx.close()
    for label, val in [("null", "null"), ("string 'true'", "'true'"), ("1", "1"), ("object", "{ok:true}")]:
        ctx, pg = new_page(br, init="window.__caretakerOpen=%s;" % val); open_app(pg); pg.click("#goSignup"); pg.wait_for_timeout(400)
        check("11g non-true answer (%s) keeps Caretaker hidden" % label, role_state(pg)["caretaker"] is False, role_state(pg)); ctx.close()
    # the option was open when the screen loaded but closes before submit: nothing is created
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, mail="late@gmail.test", phone="08030009002")
    pg.evaluate("window.__caretakerOpen=false"); submit_su(pg)
    check("11h closed before submit: refused with a clear message, no account, upload or registration", "closed" in pg.inner_text("#signupErr").lower() and not [c for c in calls(pg) if c["fn"] in ("signUp", "upload")] and not rpcs(pg, "register_member"), pg.inner_text("#signupErr")); ctx.close()
    # the server rejects even if the interface thought it was open
    ctx, pg = new_page(br, init="window.__registerClosed=true;"); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, mail="stale@gmail.test", phone="08030009003"); submit_su(pg)
    check("11i server answers caretaker_signup_closed: clear message, no dashboard, card hidden afterwards", "closed" in pg.inner_text("#signupErr").lower() and on_panels(pg) == [], pg.inner_text("#signupErr"))
    pg.evaluate("window.__caretakerOpen=false"); pg.click("#signupBack"); pg.wait_for_timeout(300); check("11j after that the Caretaker card stays hidden", role_state(pg)["caretaker"] is False, role_state(pg)); ctx.close()
    # an appointed caretaker is unaffected while sign-up is closed
    ctx, pg = new_page(br, init="window.__caretakerOpen=false;"); open_app(pg); to_login(pg) if pg.locator("#goLogin").is_visible() else None
    fill_sign(pg, "care@gmail.test")
    check("11k appointed caretaker can still log in and reaches the Caretaker dashboard", "p-care" in on_panels(pg) and not rpcs(pg, "caretaker_signup_available"), on_panels(pg)); ctx.close()
    # preview mode keeps the option visible for inspection
    CONFIG[0] = 'window.EP_CONFIG={previewMode:true,supabaseUrl:"",supabaseAnonKey:"",appBaseUrl:"",ticketFunctionUrl:""};'
    ctx, pg = new_page(br); open_app(pg, "#/signup", cloud=False)
    check("11l preview mode: Caretaker card visible with no server", role_state(pg) == {"resident": True, "security": True, "caretaker": True}, role_state(pg)); ctx.close()
    # not preview, no server: cannot confirm, so closed
    CONFIG[0] = 'window.EP_CONFIG={previewMode:false,supabaseUrl:"",supabaseAnonKey:"",appBaseUrl:"",ticketFunctionUrl:""};'
    ctx, pg = new_page(br); open_app(pg, "#/signup", cloud=False)
    check("11m no server and not preview: Caretaker card hidden", role_state(pg)["caretaker"] is False and role_state(pg)["resident"] is True, role_state(pg)); ctx.close()
    CONFIG[0] = BASECFG

    # 12. Native phone authentication (migration 0009). Simulated: the stand-in client mirrors the 0009 identity rule.
    SRC = open(os.path.join(APP, "js", "app.js"), encoding="utf-8").read() + open(os.path.join(APP, "js", "config.js"), encoding="utf-8").read()
    check("12a no phoneLoginDomain, artificial email generator or fake domain left in the frontend", not any(t in SRC for t in ["phoneLoginDomain", "PHONE_LOGIN_DOMAIN", "phoneLoginEmail", "loginEmailFor", "estatepass.app", "phone.yourdomain"]))
    check("12b shipped config.js no longer carries phoneLoginDomain", "phoneLoginDomain" not in open(os.path.join(APP, "js", "config.js"), encoding="utf-8").read())
    # Nigerian and international registration: every typed form reaches Auth as E.164 under the phone key
    for label, role, typed, e164 in [("Nigerian local 0803", "resident", "0803 000 4001", "+2348030004001"), ("Nigerian 234 prefix", "security", "2348030004002", "+2348030004002"),
                                     ("Nigerian +234 with spaces", "resident", "+234 803 000 4003", "+2348030004003"), ("international US", "resident", "+1 (415) 555-0142", "+14155550142"),
                                     ("international UK", "security", "+44 7911 123499", "+447911123499")]:
        ctx, pg = new_page(br); open_app(pg); to_form(pg, role); fill_su(pg, phone=typed); submit_su(pg)
        su = [c for c in calls(pg) if c["fn"] == "signUp"]; rg = rpcs(pg, "register_member")
        check("12c %s register: signUp({phone, password}) with %s and no email key" % (label, e164), len(su) == 1 and su[0]["keys"] == ["password", "phone"] and su[0]["phone"] == e164 and su[0]["email"] is None, su)
        check("12d %s register: register_member receives the same E.164 phone, no email, pending screen" % label, len(rg) == 1 and rg[0]["args"]["p_phone"] == e164 and rg[0]["args"]["p_email"] is None and "Verification pending" in pg.inner_text("#account-state"), rg)
        check("12e %s register: no '@' identity was ever sent to Auth" % label, not [c for c in calls(pg) if c["fn"] in ("signUp", "signInWithPassword") and "@" in (c.get("ident") or "")])
        check("12f %s register: no page errors" % label, pg.errs == [], pg.errs); ctx.close()
    # Resident and Security log in with signInWithPassword({phone, password})
    for label, typed, e164, panel in [("Nigerian local", "0803 000 0001", "+2348030000001", "p-tenant"), ("Nigerian 234", "2348030000002", "+2348030000002", "p-guard"),
                                       ("international resident", "+1 415 555 0123", "+14155550123", "p-tenant"), ("international security", "+44 7911 123456", "+447911123456", "p-guard")]:
        ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, typed)
        si = [c for c in calls(pg) if c["fn"] == "signInWithPassword"]
        check("12g %s login: signInWithPassword({phone, password}) with %s" % (label, e164), len(si) == 1 and si[0]["keys"] == ["password", "phone"] and si[0]["phone"] == e164 and si[0]["email"] is None, si)
        check("12h %s login: reaches %s" % (label, panel), on_panels(pg) == [panel], on_panels(pg)); ctx.close()
    # Caretaker keeps email + password
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "  Care@Gmail.test ")
    si = [c for c in calls(pg) if c["fn"] == "signInWithPassword"]
    check("12i caretaker login: signInWithPassword({email, password}), lower-cased, no phone key", len(si) == 1 and si[0]["keys"] == ["email", "password"] and si[0]["email"] == "care@gmail.test" and si[0]["phone"] is None and on_panels(pg) == ["p-care"], si); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, phone="08030004004", mail="Fresh.Care@Gmail.test"); submit_su(pg)
    su = [c for c in calls(pg) if c["fn"] == "signUp"]; rg = rpcs(pg, "register_member")
    check("12j caretaker register: signUp({email, password}), phone is NOT the Auth identity", len(su) == 1 and su[0]["keys"] == ["email", "password"] and su[0]["email"] == "fresh.care@gmail.test" and su[0]["phone"] is None, su)
    check("12k caretaker register: contact phone still sent to register_member as E.164; application message, signed out locally", len(rg) == 1 and rg[0]["args"]["p_phone"] == "+2348030004004" and rg[0]["args"]["p_email"] == "Fresh.Care@Gmail.test" and "application was received" in pg.inner_text("#authNote") and on_panels(pg) == [], rg); ctx.close()
    # Login input that is neither a phone nor an email is not sent
    ctx, pg = new_page(br); open_app(pg); to_login(pg)
    for bad in ["12345", "abc", "+123", "name@", "+0803000000"]:
        fill_sign(pg, bad)
    check("12l unusable login text never reaches Auth", not [c for c in calls(pg) if c["fn"] == "signInWithPassword"] and "phone number you signed up with" in pg.inner_text("#aerr"), pg.inner_text("#aerr")); ctx.close()
    # Phone identity mismatch is rejected by register_member, shown to the person, nothing entered
    ctx, pg = new_page(br, init="window.__phoneTamper='+2348030000777';"); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030004005"); submit_su(pg)
    check("12m phone identity mismatch (resident): identity_mismatch message, form stays, no dashboard", "does not match" in pg.inner_text("#signupErr") and vis(pg, "#signupForm") and on_panels(pg) == [] and not pg.locator("#account-state").is_visible(), pg.inner_text("#signupErr")); ctx.close()
    ctx, pg = new_page(br, init="window.__phoneTamper='+14155550000';"); open_app(pg); to_form(pg, "security"); fill_su(pg, phone="+44 7911 123400"); submit_su(pg)
    check("12n phone identity mismatch (security, international): rejected the same way", "does not match" in pg.inner_text("#signupErr") and on_panels(pg) == [], pg.inner_text("#signupErr")); ctx.close()
    # Duplicate phone accounts (Auth says phone_exists)
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="+1 415 555 0123", pw="a-different-pass"); submit_su(pg)
    check("12o duplicate international phone, other password: 'phone number is already registered', Log in button, nothing registered", "phone number is already registered" in pg.inner_text("#signupErr") and vis(pg, "#signupToLogin") and not rpcs(pg, "register_member") and not [c for c in calls(pg) if c["fn"] == "upload"]); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "security"); fill_su(pg, phone="+44 7911 123456"); submit_su(pg)
    check("12p duplicate complete phone account, same password: not re-registered, local session removed", "already registered" in pg.inner_text("#signupErr") and not rpcs(pg, "register_member") and pg.evaluate("localStorage.getItem('stub-session-email')") is None); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, phone="08030004006", mail="applicant@gmail.test", pw="other-password-1"); submit_su(pg)
    check("12q duplicate email (caretaker) says Gmail is already registered", "Gmail is already registered" in pg.inner_text("#signupErr") and vis(pg, "#signupToLogin") and not rpcs(pg, "register_member"), pg.inner_text("#signupErr")); ctx.close()
    # Unfinished registration recovery: phone (Nigerian and international) and email
    for label, role, typed, e164 in [("Nigerian", "security", "08030000009", "+2348030000009"), ("international", "resident", "+1 415 555 0199", "+14155550199")]:
        ctx, pg = new_page(br); open_app(pg); to_form(pg, role); fill_su(pg, phone=typed); submit_su(pg)
        su = [c for c in calls(pg) if c["fn"] == "signUp"]; si = [c for c in calls(pg) if c["fn"] == "signInWithPassword"]; rg = rpcs(pg, "register_member")
        check("12r unfinished %s phone account: signUp refused, signInWithPassword({phone}) recovers, registration finished, pending" % label, len(su) == 1 and len(si) == 1 and si[0]["keys"] == ["password", "phone"] and si[0]["phone"] == e164 and len(rg) == 1 and "Verification pending" in pg.inner_text("#account-state"), (su, si, rg)); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, phone="08030004007", mail="halfcare@gmail.test"); submit_su(pg)
    si = [c for c in calls(pg) if c["fn"] == "signInWithPassword"]; rg = rpcs(pg, "register_member")
    check("12s unfinished email (caretaker) account: recovered with signInWithPassword({email}), application created", len(si) == 1 and si[0]["keys"] == ["email", "password"] and len(rg) == 1 and rg[0]["args"]["p_role"] == "caretaker" and "application was received" in pg.inner_text("#authNote"), (si, rg)); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000009")
    check("12t login of an unfinished phone account: told to sign up again, session removed", "not finished" in pg.inner_text("#aerr") and on_panels(pg) == [] and pg.evaluate("localStorage.getItem('stub-session-email')") is None, pg.inner_text("#aerr")); ctx.close()
    # Server-side phone settings
    ctx, pg = new_page(br, init="window.__phoneDisabled=true;"); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030004008"); submit_su(pg)
    check("12u Phone provider disabled: clear owner message, nothing uploaded or registered", "Phone sign-up is not switched on" in pg.inner_text("#signupErr") and not rpcs(pg, "register_member") and not [c for c in calls(pg) if c["fn"] == "upload"], pg.inner_text("#signupErr")); ctx.close()
    ctx, pg = new_page(br, init="window.__confirmEmail=true;"); open_app(pg); to_form(pg, "resident"); fill_su(pg, phone="08030004009"); submit_su(pg)
    check("12v phone confirmation required: says phone confirmation, nothing uploaded", "phone confirmation" in pg.inner_text("#signupErr") and not [c for c in calls(pg) if c["fn"] == "upload"], pg.inner_text("#signupErr")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "08000000053")
    check("12w unconfirmed phone account login: not-confirmed message", "not been confirmed" in pg.inner_text("#aerr"), pg.inner_text("#aerr")); ctx.close()
    # Resident and Security still pending; caretaker gate (0008) unchanged under phone auth
    for role, typed in [("resident", "08030004010"), ("security", "+14155550177")]:
        ctx, pg = new_page(br, init="window.__caretakerOpen=false;"); open_app(pg); to_form(pg, role); fill_su(pg, phone=typed); submit_su(pg)
        rg = rpcs(pg, "register_member")
        check("12x %s still enters Verification pending with the caretaker option closed; no data RPC" % role, len(rg) == 1 and "Verification pending" in pg.inner_text("#account-state") and on_panels(pg) == [] and [c["name"] for c in rpcs(pg) if c["name"] not in ("register_member", "my_profile", "caretaker_signup_available")] == [], [c["name"] for c in rpcs(pg)]); ctx.close()
    ctx, pg = new_page(br, init="window.__caretakerOpen=false;"); open_app(pg); pg.click("#goSignup"); pg.wait_for_timeout(400)
    check("12y caretaker card hidden when the 0008 gate is closed, Resident and Security shown", role_state(pg) == {"resident": True, "security": True, "caretaker": False}, role_state(pg)); ctx.close()
    ctx, pg = new_page(br, init="window.__registerClosed=true;"); open_app(pg); to_form(pg, "caretaker"); fill_su(pg, mail="stale2@gmail.test", phone="08030004011"); submit_su(pg)
    check("12z server caretaker_signup_closed still surfaced for email accounts", "closed" in pg.inner_text("#signupErr").lower() and on_panels(pg) == [], pg.inner_text("#signupErr")); ctx.close()
    ctx, pg = new_page(br, init="window.__caretakerOpen=false;"); open_app(pg); to_login(pg) if pg.locator("#goLogin").is_visible() else None
    fill_sign(pg, "care@gmail.test")
    check("12za appointed caretaker still logs in by email while sign-up is closed", on_panels(pg) == ["p-care"], on_panels(pg)); ctx.close()

    # 13. Password recovery (email PASSWORD_RECOVERY event; phone SMS OTP with account creation disabled).
    ctx, pg = new_page(br); open_app(pg); to_login(pg)
    check("13a login form exposes Forgot password?", vis(pg, "#forgotPasswordLink"))
    pg.click("#forgotPasswordLink")
    check("13b Forgot password opens recovery identity form", vis(pg, "#recoveryRequestForm") and not vis(pg, "#authForm"), pg.inner_text("#recoveryRequestForm"))
    pg.fill("#recoveryIdentity", "not-an-email-or-phone"); pg.click("#recoveryRequestSubmit")
    check("13c invalid recovery identity is rejected before calling Auth", "Enter the Gmail address" in pg.inner_text("#recoveryRequestErr") and not [c for c in calls(pg) if c["fn"] in ("resetPasswordForEmail", "signInWithOtp")], pg.inner_text("#recoveryRequestErr"))
    pg.fill("#recoveryIdentity", "  CARE@GMAIL.TEST "); pg.click("#recoveryRequestSubmit"); pg.wait_for_timeout(200)
    email_recovery = [c for c in calls(pg) if c["fn"] == "resetPasswordForEmail"]
    check("13d caretaker email recovery uses resetPasswordForEmail with normalized email and current page redirect", len(email_recovery) == 1 and email_recovery[0]["email"] == "care@gmail.test" and email_recovery[0]["redirectTo"] == BASE, email_recovery)
    check("13e email recovery shows non-enumerating sent confirmation and does not create accounts", "If an account exists" in pg.inner_text("#recoveryRequestStatus") and not [c for c in calls(pg) if c["fn"] in ("signUp", "register_member", "upload")], pg.inner_text("#recoveryRequestStatus"))
    # Simulate the real Supabase PASSWORD_RECOVERY event after a valid email link.
    pg.evaluate("window.__emitAuthState('PASSWORD_RECOVERY', {user:{id:'uid-care@gmail.test',email:'care@gmail.test'}})")
    pg.wait_for_timeout(100)
    check("13f PASSWORD_RECOVERY event opens the new-password form, not the caretaker dashboard", vis(pg, "#recoveryResetForm") and "reset link has been verified" in pg.inner_text("#recoveryResetNote").lower() and on_panels(pg) == [], pg.inner_text("#recoveryResetNote"))
    pg.fill("#recoveryNewPassword", "short"); pg.fill("#recoveryConfirmPassword", "short"); pg.click("#recoveryResetSubmit")
    check("13g reset rejects passwords shorter than eight characters", "at least 8 characters" in pg.inner_text("#recoveryResetErr") and not [c for c in calls(pg) if c["fn"] == "updateUser"], pg.inner_text("#recoveryResetErr"))
    pg.fill("#recoveryNewPassword", "new-secure-password"); pg.fill("#recoveryConfirmPassword", "different-password"); pg.click("#recoveryResetSubmit")
    check("13h reset rejects confirmation mismatch", "do not match" in pg.inner_text("#recoveryResetErr") and not [c for c in calls(pg) if c["fn"] == "updateUser"], pg.inner_text("#recoveryResetErr"))
    pg.fill("#recoveryNewPassword", "new-secure-password"); pg.fill("#recoveryConfirmPassword", "new-secure-password"); pg.click("#recoveryResetSubmit"); pg.wait_for_timeout(300)
    updates = [c for c in calls(pg) if c["fn"] == "updateUser"]
    check("13i email recovery updates only password, signs out locally and returns to login", len(updates) == 1 and updates[0]["hasPassword"] and updates[0]["passwordLength"] == len("new-secure-password") and on_panels(pg) == [] and vis(pg, "#authForm") and "password has been updated" in pg.inner_text("#aerr").lower(), (updates, on_panels(pg), pg.inner_text("#aerr")))
    fill_sign(pg, "care@gmail.test", "new-secure-password")
    check("13j updated caretaker password works for normal email login", on_panels(pg) == ["p-care"], on_panels(pg)); ctx.close()

    # Phone recovery must not create an Auth user and requires an SMS-capable provider.
    ctx, pg = new_page(br); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "0803 000 0001"); pg.click("#recoveryRequestSubmit"); pg.wait_for_timeout(200)
    otp_requests = [c for c in calls(pg) if c["fn"] == "signInWithOtp"]
    check("13k phone recovery requests SMS OTP with shouldCreateUser:false", len(otp_requests) == 1 and otp_requests[0]["phone"] == "+2348030000001" and otp_requests[0]["options"].get("shouldCreateUser") is False and otp_requests[0]["options"].get("channel") == "sms" and vis(pg, "#recoveryOtpForm"), otp_requests)
    pg.fill("#recoveryOtp", "000000"); pg.click("#recoveryOtpSubmit"); pg.wait_for_timeout(200)
    check("13l invalid SMS code is rejected without updating password", "invalid or has expired" in pg.inner_text("#recoveryOtpErr") and not [c for c in calls(pg) if c["fn"] == "updateUser"], pg.inner_text("#recoveryOtpErr"))
    pg.fill("#recoveryOtp", "123456"); pg.click("#recoveryOtpSubmit"); pg.wait_for_timeout(200)
    check("13m valid SMS OTP verifies exact phone and opens password form", vis(pg, "#recoveryResetForm") and "phone number has been verified" in pg.inner_text("#recoveryResetNote").lower(), pg.inner_text("#recoveryResetNote"))
    pg.fill("#recoveryNewPassword", "resident-new-password"); pg.fill("#recoveryConfirmPassword", "resident-new-password"); pg.click("#recoveryResetSubmit"); pg.wait_for_timeout(250)
    update_calls = [c for c in calls(pg) if c["fn"] == "updateUser"]
    check("13n phone recovery changes password after OTP, then returns to login without registration RPCs", len(update_calls) == 1 and vis(pg, "#authForm") and not [c for c in calls(pg) if c["fn"] in ("signUp", "register_member", "upload")], (update_calls, calls(pg)))
    fill_sign(pg, "0803 000 0001", "resident-new-password")
    check("13o phone account can log in normally with the new password", on_panels(pg) == ["p-tenant"], on_panels(pg)); ctx.close()

    ctx, pg = new_page(br, init="window.__smsDisabled=true;"); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "+2348030000001"); pg.click("#recoveryRequestSubmit")
    check("13p missing SMS provider produces a clear phone-recovery configuration message", "SMS delivery provider" in pg.inner_text("#recoveryRequestErr") and not [c for c in calls(pg) if c["fn"] == "signUp"], pg.inner_text("#recoveryRequestErr")); ctx.close()

    ctx, pg = new_page(br, init="window.__resetEmailError=true;"); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "care@gmail.test"); pg.click("#recoveryRequestSubmit")
    check("13q email delivery error is shown without changing account data", "could not be sent" in pg.inner_text("#recoveryRequestErr") and not [c for c in calls(pg) if c["fn"] in ("signUp", "register_member", "updateUser")], pg.inner_text("#recoveryRequestErr")); ctx.close()

    ctx, pg = new_page(br, init="window.__unknownRecoveryPhone=true;"); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "+2348039990000"); pg.click("#recoveryRequestSubmit")
    check("13r unknown phone is not disclosed and recovery creates no account", "If an account exists" in pg.inner_text("#recoveryRequestStatus") and not [c for c in calls(pg) if c["fn"] in ("signUp", "register_member", "upload")], pg.inner_text("#recoveryRequestStatus")); ctx.close()

    # Recovery event with no active session must not expose the password update form.
    ctx, pg = new_page(br); open_app(pg)
    pg.evaluate("window.__emitAuthState('PASSWORD_RECOVERY', null)")
    check("13s PASSWORD_RECOVERY event without a session does not open password form", not vis(pg, "#recoveryResetForm"), pg.inner_text("body")[:200]); ctx.close()

    # Recovery intent must survive a reload while the same browser still holds the verified Auth session.
    ctx, pg = new_page(br); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "care@gmail.test"); pg.click("#recoveryRequestSubmit"); pg.wait_for_timeout(150)
    pg.evaluate("window.__emitAuthState('PASSWORD_RECOVERY', {user:{id:'uid-care@gmail.test',email:'care@gmail.test'}})")
    pg.reload(); pg.wait_for_function("window.__calls && window.__calls.some(c=>c.fn==='createClient')", timeout=8000); pg.wait_for_timeout(400)
    check("13t email recovery screen survives reload with same-tab recovery session", vis(pg, "#recoveryResetForm") and "reset link has been verified" in pg.inner_text("#recoveryResetNote").lower(), pg.inner_text("#recoveryResetNote")); ctx.close()

    ctx, pg = new_page(br); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "0803 000 0001"); pg.click("#recoveryRequestSubmit"); pg.wait_for_timeout(150)
    pg.fill("#recoveryOtp", "123456"); pg.click("#recoveryOtpSubmit"); pg.wait_for_timeout(150)
    pg.reload(); pg.wait_for_function("window.__calls && window.__calls.some(c=>c.fn==='createClient')", timeout=8000); pg.wait_for_timeout(400)
    check("13u verified phone recovery screen survives reload only for matching phone session", vis(pg, "#recoveryResetForm") and "phone number has been verified" in pg.inner_text("#recoveryResetNote").lower(), pg.inner_text("#recoveryResetNote")); ctx.close()

    ctx, pg = new_page(br, init="window.__recoveryPhoneMismatch=true;"); open_app(pg); to_login(pg); pg.click("#forgotPasswordLink")
    pg.fill("#recoveryIdentity", "0803 000 0001"); pg.click("#recoveryRequestSubmit"); pg.wait_for_timeout(150)
    pg.fill("#recoveryOtp", "123456"); pg.click("#recoveryOtpSubmit"); pg.wait_for_timeout(150)
    check("13v phone OTP returning another identity is signed out and cannot open reset form", not vis(pg, "#recoveryResetForm") and "did not match" in pg.inner_text("#recoveryOtpErr") and not [c for c in calls(pg) if c["fn"] == "updateUser"], pg.inner_text("#recoveryOtpErr")); ctx.close()
    # 14. Earthy Olive step 1 (written, not yet executed)
    ctx, pg = new_page(br); open_app(pg); to_login(pg)
    check("14a login: eye button toggles type, keeps value", pg.get_attribute("#pw", "type") == "password" and (pg.fill("#pw", "abc12345") or True) and (pg.click("#authForm .eye") or True) and pg.get_attribute("#pw", "type") == "text" and pg.input_value("#pw") == "abc12345" and pg.get_attribute("#authForm .eye", "aria-label") == "Hide password")
    pg.click("#loginSignupLink"); pg.click('[data-signup-role="resident"]')
    pg.click("#suPw + .eye")
    check("14b sign-up: password and confirm toggles are independent", pg.get_attribute("#suPw", "type") != pg.get_attribute("#suPw2", "type"))
    check("14c no banner, no Tenant/Gate/Caretaker headings, no yellow", pg.locator("#modebar, #sim, #tenHead").count() == 0 and "Tenant" not in pg.inner_text("body"))
    check("14d no page errors", pg.errs == [], pg.errs); ctx.close()
    # 15. App shell, sheets and views (steps 2 to 6). Screenshots land in SHOTS.
    for ident, panel, n, role in [("+2348030000001", "p-tenant", 6, "resident"), ("+2348030000002", "p-guard", 6, "security"), ("care@gmail.test", "p-care", 7, "caretaker")]:
        ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, ident)
        check("15a %s: sidebar has %d items, one profile chip, bell visible" % (role, n), pg.locator("#snav .nv").count() == n and pg.locator("#top .pchip:visible").count() == 1 and vis(pg, "#bellBtn") and vis(pg, "#side"), pg.locator("#snav .nv").count())
        want = {"resident": ["Home", "Security", "Caretaker", "Updates", "Feedback", "Settings"], "security": ["Home", "Resident", "Caretaker", "Updates", "Feedback", "Settings"], "caretaker": ["Home", "Estate", "Security", "Resident", "Updates", "Feedback", "Settings"]}[role]
        got = pg.evaluate("[...document.querySelectorAll('#snav .nv .lbl')].map(e=>e.textContent)")
        check("15a2 %s: sidebar is Home plus the other sections (own section merged into Home)" % role, got == want, got)
        if role == "resident":
            check("15a3 resident: Home keeps Expecting someone? and New pass, and no longer has the profile card, pass tabs or My passes", vis(pg, "#ctaNew") and "Expecting someone?" in pg.inner_text("#ctaNew") and not vis(pg, "#ptabs") and not vis(pg, "#tlist") and not vis(pg, "#plistH") and pg.locator("#p-tenant .passport:visible").count() == 0 and not vis(pg, "#cardT"), on_panels(pg))
        check("15a4 %s: header has an Install app button and no + button; sidebar has no Install app" % role, pg.locator("#newBtn").count() == 0 and pg.locator("#side #install, #side button:has-text('Install')").count() == 0 and pg.locator("#installBtn").count() == 1, "")
        pg.wait_for_timeout(900); pg.screenshot(path=os.path.join(SHOTS, "shell-%s.png" % role))
        before = pg.evaluate("document.querySelector('#bnav [aria-current]')?.dataset.tab")
        pg.locator("#top .pchip:visible").click(force=True); pg.wait_for_timeout(500)
        check("15b0 %s: tapping the header avatar/name does nothing (no navigation)" % role, pg.evaluate("document.querySelector('#bnav [aria-current]')?.dataset.tab") == before == "home" and pg.locator("#top button.pchip, #top .pchip[data-act]").count() == 0, before)
        pg.click('#bnav [data-tab="profile"]'); pg.wait_for_timeout(500)
        check("15b %s: Profile shows the profile card and appearance, with the editor collapsed" % role, on_panels(pg) == [panel] and vis(pg, "#thSeg") and pg.locator(".prof-card .passport:visible").count() == 1 and pg.locator(".profile-edit.open").count() == 0 and not pg.locator(".profile-edit input:visible").count() and pg.evaluate("document.querySelector('#bnav [aria-current]')?.dataset.tab") == "profile", on_panels(pg))
        check("15b1 %s: no browser file input / Choose file / standalone Remove photograph button is visible" % role, pg.locator("input[type=file]:visible").count() == 0 and "Choose file" not in pg.inner_text("main") and "No file chosen" not in pg.inner_text("main"))
        pg.click(".prof-card [data-act='edit-profile']"); pg.wait_for_timeout(700)
        check("15b2 %s: Edit profile opens the editor with a circular photo control and + badge" % role, pg.locator(".profile-edit.open input:visible").count() >= 3 and vis(pg, ".profile-edit.open .photo-ctl") and vis(pg, ".profile-edit.open .photo-plus") and pg.evaluate("getComputedStyle(document.querySelector('.photo-ctl img')).borderRadius") in ("50%", "9999px", "50% 50% 50% 50%") and pg.locator("input[type=file]:visible").count() == 0)
        pg.click(".prof-card [data-act='edit-profile']"); pg.wait_for_timeout(700)
        check("15b3 %s: Cancel collapses the editor again" % role, pg.locator(".profile-edit.open").count() == 0, "")
        pg.click('#thSeg [data-v="dark"]'); dark = pg.evaluate("document.documentElement.dataset.theme"); pg.click('#thSeg [data-v="system"]')
        check("15c %s: appearance switch sets and clears the theme" % role, dark == "dark" and pg.evaluate("document.documentElement.dataset.theme") is None, dark)
        pg.locator("#top .pchip:visible").click(force=True); pg.wait_for_timeout(300)
        check("15c2 %s: tapping the header identity on Profile changes nothing" % role, pg.evaluate("document.querySelector('#bnav [aria-current]')?.dataset.tab") == "profile" and pg.locator(".profile-edit.open").count() == 0)
        pg.click('#snav [data-v="settings"]'); pg.wait_for_timeout(500)
        check("15c3 %s: Settings no longer holds profile or appearance" % role, on_panels(pg) == ["p-info"] and not vis(pg, "#thSeg") and "Edit profile" not in pg.inner_text("#infoBody") and pg.locator(".profile-edit.open").count() == 0, on_panels(pg))
        pg.click('#snav [data-v="feedback"]'); pg.wait_for_timeout(600)
        check("15d0 %s: opening feedback does not focus the message field" % role, pg.evaluate("document.activeElement && document.activeElement.id") != "fbMsg", pg.evaluate("document.activeElement && (document.activeElement.id || document.activeElement.className)"))
        pg.tap("#fbMsg") if False else pg.click("#fbMsg"); check("15d1 %s: tapping the message field focuses it" % role, pg.evaluate("document.activeElement.id") == "fbMsg")
        sd0 = pg.locator("#fbSend").is_disabled(); pg.fill("#fbMsg", "Looks good"); sd1 = pg.locator("#fbSend").is_disabled()
        check("15d %s: feedback send is disabled until text is typed" % role, sd0 and not sd1, (sd0, sd1))
        pg.click("#fbSend"); pg.wait_for_timeout(700)
        check("15e %s: feedback sends, sheet closes, thanks toast shows" % role, pg.locator(".dlg:not(.out):not([hidden])").count() == 0 and "Thanks" in pg.inner_text("#toast"), pg.locator(".dlg:not([hidden])").count())
        inv = [c for c in calls(pg) if c["fn"] == "invoke"]
        check("15e2 %s: feedback calls the send-feedback function with the message only" % role, len(inv) == 1 and inv[0]["name"] == "send-feedback" and inv[0]["body"] == {"message": "Looks good"}, inv)
        for mode, want in [("delivery_failed", "could not be emailed"), ("not_configured", "not set up"), ("network", "Could not reach"), ("rate_limited", "Too many")]:
            pg.evaluate("window.__feedback=%s" % json.dumps(mode)); pg.wait_for_timeout(1500)
            pg.click('#snav [data-v="feedback"]'); pg.wait_for_timeout(600); pg.fill("#fbMsg", "Hello"); pg.evaluate("document.getElementById('toast').textContent=''"); pg.click("#fbSend"); pg.wait_for_timeout(500)
            check("15e3 %s: feedback error '%s' keeps the sheet open, shows the reason, no thanks" % (role, mode), pg.locator("#fbMsg").count() == 1 and want in pg.inner_text("#fbErr") and not pg.locator("#fbSend").is_disabled() and "Thanks" not in pg.inner_text("#toast") and pg.input_value("#fbMsg") == "Hello", pg.inner_text("#fbErr"))
            pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
            if pg.locator("#fbMsg").count(): pg.click(".dlg:not(.out) [data-d]"); pg.wait_for_timeout(700)
        pg.evaluate("window.__feedback='ok'")
        pg.click("#bellBtn"); pg.wait_for_timeout(600)
        check("15f %s: bell opens the empty notifications state" % role, "all caught up" in pg.inner_text(".dlg:not(.out):not([hidden])"), "")
        pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
        check("15g %s: Escape closes the sheet" % role, pg.locator(".dlg:not(.out):not([hidden])").count() == 0)
        check("15h %s: no overflow, no page errors" % role, overflow(pg) == 0 and pg.errs == [], pg.errs); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001")
    pg.click("#ctaNew .btn"); pg.wait_for_timeout(700)
    check("16a resident: New pass opens the create form in a sheet", vis(pg, ".dlg #vn") and vis(pg, ".dlg #gen") and pg.locator(".dlg .seg").first.is_visible())
    pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
    check("16b clean sheet closes straight away and the form returns to its stash", pg.locator(".dlg:not(.out):not([hidden])").count() == 0 and pg.locator("#stash #createForm").count() == 1)
    pg.click("#ctaNew .btn"); pg.wait_for_timeout(700); pg.fill("#vn", "Ngozi"); pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
    check("16c typed sheet asks before discarding", "Discard changes" in pg.inner_text(".dlg.mini"))
    pg.click(".dlg.mini [data-k]"); pg.wait_for_timeout(600)
    check("16d keep editing leaves the form and text in place", vis(pg, ".dlg #vn") and pg.input_value("#vn") == "Ngozi")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500); pg.click(".dlg.mini [data-d]"); pg.wait_for_timeout(800)
    check("16e discard closes both sheets", pg.locator(".dlg:not(.out):not([hidden])").count() == 0 and pg.locator("#stash #createForm").count() == 1)
    pg.click('#bnav [data-tab="activity"]'); pg.wait_for_timeout(500)
    check("16f Activities shows status tabs, My passes and an empty state, and not the New pass card", vis(pg, "#ptabs") and vis(pg, "#plistH") and "No active passes" in pg.inner_text("#tlist") and not vis(pg, "#ctaNew"))
    pg.screenshot(path=os.path.join(SHOTS, "shell-passes.png")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000002")
    pg.click("#ctaVerify .btn"); pg.wait_for_timeout(700)
    check("17a security: Check a visitor opens the verify sheet with scan, phrase and link", vis(pg, ".dlg #camStart") and vis(pg, ".dlg #gword") and vis(pg, ".dlg #gpaste"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
    check("17b security: verify sheet closes and activity is not on the Gate view", pg.locator(".dlg:not(.out):not([hidden])").count() == 0 and not vis(pg, "#gact")); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "care@gmail.test")
    check("18a caretaker: Home keeps the attention area and no longer holds the Estate section", vis(pg, "#attn") and not vis(pg, "#estCard"))
    pg.click('#snav [data-v="estate"]'); pg.wait_for_timeout(600)
    check("18a2 caretaker: sidebar Estate opens the estate card with Edit", vis(pg, "#estCard") and "Test Estate" in pg.inner_text("#estCard") and vis(pg, '[data-act="edit-estate"]') and not vis(pg, "#attn"))
    pg.click('[data-act="edit-estate"]'); pg.wait_for_timeout(700)
    check("18b caretaker: estate edit opens in a sheet", vis(pg, ".dlg #estin") and vis(pg, ".dlg #saveEstate") and vis(pg, ".dlg #logoFile"))
    pg.fill(".dlg #estin", "Renamed Estate"); pg.click(".dlg #saveEstate"); pg.wait_for_timeout(800)
    check("18c caretaker: estate save still calls update_estate with the new name", any(c["args"].get("p_name") == "Renamed Estate" for c in rpcs(pg, "update_estate")), rpcs(pg, "update_estate"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(600); ctx.close()
    ctx, pg = new_page(br); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000002")
    check("18d security: Home unchanged (no Estate item, same sidebar)", pg.locator('#snav [data-v="estate"]').count() == 0 and vis(pg, "#ctaVerify") and vis(pg, "#gexp") and vis(pg, "#roster") and pg.locator("#snav .nv").count() == 6); ctx.close()
    ctx, pg = new_page(br, 390, 844); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001")
    check("19a phone: sidebar is closed behind the menu button", not vis(pg, "#side") and vis(pg, "#menuBtn") and overflow(pg) == 0)
    pg.screenshot(path=os.path.join(SHOTS, "shell-phone.png"))
    pg.click("#menuBtn"); pg.wait_for_timeout(900)
    check("19b phone: menu opens the drawer", vis(pg, "#side") and pg.get_attribute("#menuBtn", "aria-expanded") == "true")
    pg.screenshot(path=os.path.join(SHOTS, "shell-phone-drawer.png"))
    pg.click('#snav [data-v="security"]'); pg.wait_for_timeout(900)
    check("19c phone: choosing an item closes the drawer and shows that screen", not vis(pg, "#side") and on_panels(pg) == ["p-info"] and "Nobody is on duty" in pg.inner_text("#infoBody")); ctx.close()
    ctx, pg = new_page(br, 1280, 900, color_scheme="dark"); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001"); pg.wait_for_timeout(900)
    pg.screenshot(path=os.path.join(SHOTS, "shell-dark.png")); ctx.close()
    ctx, pg = new_page(br, init="window.__passes=[];"); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001")
    pg.click("#ctaNew .btn"); pg.wait_for_timeout(700); pg.fill("#vn", "Kemi Adebayo"); pg.fill("#vp", "08031230000"); pg.click("#gen"); pg.wait_for_timeout(1500)
    check("20a creating a pass closes the form and opens the pass sheet with a QR and phrase", pg.locator("#pdlg:not([hidden])").count() == 1 and pg.locator("#pdlg #qr canvas, #pdlg #qr img").count() > 0 and "amber-river-stone-lamp-42" in pg.inner_text("#pdlg") and pg.locator(".dlg:not([hidden]):not(.out)").count() == 1)
    check("20b the new pass is in the list behind the sheet", "Kemi Adebayo" in pg.inner_text("#tlist"))
    pg.go_back(); pg.wait_for_timeout(700)
    check("20c browser back closes the pass sheet and stays in the app", pg.locator("#pdlg:not([hidden])").count() == 0 and vis(pg, "#snav"))
    pg.click('#bnav [data-tab="activity"]'); pg.wait_for_timeout(500)
    pg.click('#tlist [data-act="pass-open"]'); pg.wait_for_timeout(600)
    check("20d tapping a pass row in Activities reopens its sheet", pg.locator("#pdlg:not([hidden])").count() == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(600)
    check("20e Escape closes it again", pg.locator("#pdlg:not([hidden])").count() == 0 and pg.errs == [], pg.errs); ctx.close()

    # 20f. Feedback with the on-screen keyboard open (simulated: Playwright has no keyboard, so a fake visualViewport shrinks by 336px).
    VV = "(()=>{const t=new EventTarget();const v={width:390,height:844,offsetTop:0,offsetLeft:0,scale:1,addEventListener:(...a)=>t.addEventListener(...a),removeEventListener:(...a)=>t.removeEventListener(...a)};Object.defineProperty(window,'visualViewport',{value:v,configurable:true});window.__kb=(h)=>{v.height=h;t.dispatchEvent(new Event('resize'))};})()"
    for hh in (844, 667):
        ctx, pg = new_page(br, 390, hh, has_touch=True, init=VV); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001"); pg.wait_for_timeout(900)
        pg.click("#menuBtn"); pg.wait_for_timeout(500); pg.click('#snav [data-v="feedback"]'); pg.wait_for_timeout(900)
        pg.click("#fbMsg"); pg.evaluate("window.__kb(%d)" % (hh - 336)); pg.wait_for_timeout(700)
        r = pg.evaluate("(()=>{const q=s=>document.querySelector(s).getBoundingClientRect();return {dlg:q('.dlg:not([hidden]):not(.out)').bottom,sheet:q('.dlg:not([hidden]):not(.out)>.sheet'),send:q('#fbSend').bottom,msg:q('#fbMsg')}})()")
        top = pg.evaluate("document.querySelector('.dlg:not([hidden]):not(.out)>.sheet').getBoundingClientRect().top")
        vis_h = hh - 336
        check("20f1 keyboard open (%d high): sheet ends above the keyboard and stays on screen" % hh, abs(r["dlg"] - vis_h) < 2 and r["sheet"]["bottom"] <= vis_h + 1 and top >= 0, (r["dlg"], r["sheet"], vis_h))
        check("20f2 keyboard open (%d high): Send button is above the keyboard" % hh, r["send"] <= vis_h + 1, r["send"])
        check("20f3 keyboard open (%d high): typing field is visible" % hh, r["msg"]["top"] >= top and r["msg"]["bottom"] <= vis_h + 1, r["msg"])
        pg.fill("#fbMsg", "Looks good"); pg.evaluate("window.__kb(%d)" % hh); pg.wait_for_timeout(500)
        check("20f4 keyboard closed (%d high): layout returns to full height" % hh, abs(pg.evaluate("document.querySelector('.dlg:not([hidden]):not(.out)').getBoundingClientRect().bottom") - hh) < 2)
        pg.evaluate("window.__kb(%d)" % (hh - 336)); pg.wait_for_timeout(500); pg.click("#fbSend"); pg.wait_for_timeout(700)
        check("20f5 keyboard open (%d high): Send works without closing the keyboard" % hh, "Thanks" in pg.inner_text("#toast") and pg.errs == [], pg.errs); ctx.close()

    # 20g. People list: same picture size and same text start in every row, with and without a photo, long text wraps.
    DIR = json.dumps([
      {"role": "resident", "name": "Ada Obi", "phone": "+2348030000111", "email": "ada@example.com", "apartment": "Flat 4B", "photo_path": None, "verified": True, "verification_status": "verified"},
      {"role": "resident", "name": "Chukwuemeka Oluwaseun Adebayo-Johnson", "phone": "+2348030000222", "email": "chukwuemeka.oluwaseun.adebayo.johnson.long.address@example-estate-mail.com", "apartment": "Block C, Flat 12, Third Floor", "photo_path": None, "verification_status": "pending"},
      {"role": "security", "name": "Musa", "phone": "+2348030000333", "email": None, "apartment": None, "photo_path": None, "verification_status": "verified"},
      {"role": "caretaker", "name": "Folake A.", "phone": None, "email": None, "apartment": None, "photo_path": None, "verified": True, "verification_status": "verified"}])
    for w in (390, 1280):
        ctx, pg = new_page(br, w, 900, init="window.__directory=%s" % DIR); open_app(pg); to_login(pg); fill_sign(pg, "care@gmail.test"); pg.wait_for_timeout(900)
        if w < 600: pg.click("#menuBtn"); pg.wait_for_timeout(500)
        pg.click('#snav [data-v="resident"]'); pg.wait_for_timeout(700)
        m = pg.evaluate("""[...document.querySelectorAll('#directory .person')].map(r=>{const i=r.querySelector('img').getBoundingClientRect(),b=r.querySelector('.person-body').getBoundingClientRect(),rr=r.getBoundingClientRect();return {iw:i.width,ih:i.height,ix:Math.round(i.left),bx:Math.round(b.left),right:Math.round(b.right),rowRight:Math.round(rr.right),sw:[...r.querySelectorAll('.person-body *')].some(e=>e.scrollWidth>e.clientWidth+1)}})""")
        check("20g1 %d: four rows, all pictures 48x48" % w, len(m) == 4 and all(abs(x["iw"] - 48) < .1 and abs(x["ih"] - 48) < .1 for x in m), m)
        check("20g2 %d: picture and text start at the same x in every row" % w, len({x["ix"] for x in m}) == 1 and len({x["bx"] for x in m}) == 1, m)
        check("20g3 %d: no text cut off or past the row edge, no page overflow" % w, all(x["right"] <= x["rowRight"] + 1 and not x["sw"] for x in m) and overflow(pg) == 0 and pg.errs == [], (m, overflow(pg)))
        if w == 390: pg.screenshot(path=os.path.join(SHOTS, "people-390.png"))
        ctx.close()

    # 21. Bottom navigation and drawer swipe gestures (phone viewport, touch).
    def tap_tab(pg, t): pg.click('#bnav [data-tab="%s"]' % t); pg.wait_for_timeout(700)
    def cur(pg): return pg.evaluate("document.querySelector('#bnav [aria-current]')?.dataset.tab || ''")
    def views(pg, panel): return pg.evaluate("[...document.querySelectorAll('#%s .vw')].filter(v=>!v.hidden).map(v=>v.dataset.v)" % panel)
    for ident, panel, home, act, role in [("+2348030000001", "p-tenant", "home", "passes", "resident"), ("+2348030000002", "p-guard", "gate", "activity", "security"), ("care@gmail.test", "p-care", "overview", "updates", "caretaker")]:
        ctx, pg = new_page(br, 390, 844, has_touch=True); open_app(pg); to_login(pg); fill_sign(pg, ident); pg.wait_for_timeout(900)
        box = pg.locator("#bnav").bounding_box()
        check("21a %s: bar is fixed to the bottom with three tabs" % role, pg.locator("#bnav .bn").count() == 3 and abs(box["y"] + box["height"] - 844) < 1.5 and cur(pg) == "home", (box, cur(pg)))
        pg.evaluate("window.scrollTo(0, 99999)"); pg.wait_for_timeout(300)
        box2 = pg.locator("#bnav").bounding_box(); last = pg.evaluate("(()=>{const m=document.querySelector('main .panel.on').getBoundingClientRect();return m.bottom})()")
        check("21b %s: bar stays put while scrolling and does not cover the end of the page" % role, abs(box2["y"] - box["y"]) < 1.5 and last <= box2["y"] + 0.5, (box2, last))
        tap_tab(pg, "activity")
        check("21c %s: Activities opens the %s view" % (role, act), cur(pg) == "activity" and any(act in v.split() for v in views(pg, panel)) and pg.evaluate("scrollY") == 0, (cur(pg), views(pg, panel)))
        tap_tab(pg, "profile")
        check("21d %s: Profile tab shows the profile card and appearance, editor collapsed" % role, cur(pg) == "profile" and views(pg, panel) == ["profile"] and pg.locator(".profile-edit.open").count() == 0 and pg.locator(".prof-card .passport:visible").count() == 1 and vis(pg, "#thSeg"), (cur(pg), views(pg, panel)))
        pg.click(".prof-card [data-act='edit-profile']"); pg.wait_for_timeout(700)
        check("21d2 %s: Edit profile opens the editor" % role, pg.locator(".profile-edit.open input:visible").count() >= 3)
        tap_tab(pg, "home")
        check("21e %s: Home closes the editor and returns to the home view" % role, cur(pg) == "home" and pg.locator(".profile-edit.open").count() == 0, cur(pg))
        tap_tab(pg, "activity"); pg.locator("#top .pchip:visible").click(force=True); pg.wait_for_timeout(700)
        check("21e2 %s: header avatar/name does not navigate from another tab" % role, cur(pg) == "activity", cur(pg))
        check("21f %s: no page errors" % role, pg.errs == [] and overflow(pg) == 0, pg.errs); ctx.close()
    ctx, pg = new_page(br, 390, 844, has_touch=True); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001"); pg.wait_for_timeout(900)
    tap_tab(pg, "profile"); pg.click(".prof-card [data-act='edit-profile']"); pg.wait_for_timeout(600); pg.fill("#tenantName", "Changed Name"); pg.evaluate("document.activeElement.blur()"); pg.wait_for_timeout(800); tap_tab(pg, "home")
    check("21q unsaved profile edits: leaving asks first and declining keeps you on Profile", cur(pg) == "profile" and pg.input_value("#tenantName") == "Changed Name", cur(pg))
    pg.once("dialog", lambda d: d.accept()); tap_tab(pg, "home")
    check("21r accepting the discard prompt leaves Profile", cur(pg) == "home" and pg.locator(".profile-edit.open").count() == 0, cur(pg))
    def swipe(pg, x0, y0, x1, y1, steps=8):
        pg.evaluate("""([x0,y0,x1,y1,n])=>{const el=document.elementFromPoint(x0,y0)||document.body;const mk=(t,x,y)=>new Touch({identifier:1,target:el,clientX:x,clientY:y});
          const fire=(type,x,y)=>el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,composed:true,touches:type==='touchend'?[]:[mk(type,x,y)],changedTouches:[mk(type,x,y)]}));
          fire('touchstart',x0,y0);for(let i=1;i<=n;i++)fire('touchmove',x0+(x1-x0)*i/n,y0+(y1-y0)*i/n);fire('touchend',x1,y1);}""", [x0, y0, x1, y1, steps])
        pg.wait_for_timeout(900)
    drawer = lambda: pg.evaluate("document.body.classList.contains('drawer')")
    swipe(pg, 120, 400, 260, 405)
    check("21g swipe right away from the edge does nothing", not drawer())
    swipe(pg, 8, 400, 40, 520, 6)
    check("21h a mostly vertical drag from the edge is left to scrolling", not drawer())
    swipe(pg, 8, 400, 40, 405, 3)
    check("21i a short edge drag springs back closed", not drawer() and not vis(pg, "#side"))
    swipe(pg, 8, 400, 260, 410)
    check("21j swipe right from the left edge opens the sidebar", drawer() and vis(pg, "#side") and pg.get_attribute("#menuBtn", "aria-expanded") == "true")
    swipe(pg, 250, 300, 250, 60)
    check("21k vertical scroll inside the open drawer does not close it", drawer())
    swipe(pg, 200, 500, 60, 505)
    check("21l swipe left while open closes the sidebar", not drawer() and not vis(pg, "#side"))
    pg.click("#menuBtn"); pg.wait_for_timeout(900); a = drawer(); pg.click("#scrim", position={"x": 370, "y": 400}); pg.wait_for_timeout(900)
    check("21m menu button and scrim still open and close the drawer", a and not drawer())
    pg.click("#ctaNew .btn"); pg.wait_for_timeout(800); swipe(pg, 8, 400, 260, 410)
    check("21n swipe is ignored while a sheet is open", not drawer() and pg.locator(".dlg:not(.out):not([hidden])").count() == 1)
    pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
    pg.go_back(); pg.wait_for_timeout(400)
    swipe(pg, 8, 400, 260, 410); pg.go_back(); pg.wait_for_timeout(700)
    check("21o hardware back closes a swiped-open drawer", not drawer(), "")
    check("21p no page errors", pg.errs == [], pg.errs); ctx.close()
    # 22. Header install button, collapsed profile editor, circular photo control
    SH=SHOTS
    ctx, pg = new_page(br, 390, 844, has_touch=True); open_app(pg); to_login(pg); fill_sign(pg, "+2348030000001"); pg.wait_for_timeout(1200)
    pg.screenshot(path=SH+"/home.png")
    pg.evaluate("""()=>{const e=new Event('beforeinstallprompt');e.prompt=()=>{window.__prompted=(window.__prompted||0)+1};e.userChoice=Promise.resolve({outcome:'accepted'});window.dispatchEvent(e)}""")

    check("22-N1 Install app button visible in header at the + position (right of bell)", vis(pg, "#installBtn") and pg.locator("#installBtn").bounding_box()["x"] > pg.locator("#bellBtn").bounding_box()["x"])
    pg.click("#installBtn"); pg.wait_for_timeout(300)
    check("22-N2 Install button triggers the browser install prompt", pg.evaluate("window.__prompted") == 1)
    pg.click("#installBtn"); pg.wait_for_timeout(300)
    check("22-N3 without a pending prompt it shows the manual-install guidance", "Add to Home screen" in pg.inner_text("#toast") and pg.evaluate("window.__prompted") == 1)
    pg.evaluate("window.dispatchEvent(new Event('appinstalled'))"); pg.wait_for_timeout(200)
    check("22-N4 button hides once installed", not vis(pg, "#installBtn"))
    pg.click("#menuBtn"); pg.wait_for_timeout(900); pg.screenshot(path=SH+"/drawer.png")
    check("22-N5 sidebar footer has only Sign out", pg.locator("#side .side-ft button:visible").count() == 1 and "Sign out" in pg.inner_text("#side .side-ft"))
    pg.keyboard.press("Escape"); pg.wait_for_timeout(700)
    pg.click('#bnav [data-tab="activity"]'); pg.wait_for_timeout(600); pg.screenshot(path=SH+"/activities.png")
    pg.click('#bnav [data-tab="profile"]'); pg.wait_for_timeout(700); pg.screenshot(path=SH+"/profile-collapsed.png")
    pg.click(".prof-card [data-act='edit-profile']"); pg.wait_for_timeout(900); pg.screenshot(path=SH+"/profile-editing.png")
    ctl = pg.locator(".photo-ctl"); box = ctl.bounding_box(); pb = pg.locator(".photo-plus").bounding_box()
    check("22-N6 + badge sits at the bottom-right of the circular photo", abs(box["width"]-box["height"]) < 1 and pb["x"] + pb["width"] >= box["x"] + box["width"] - 2 and pb["y"] + pb["height"] >= box["y"] + box["height"] - 2 and pb["x"] > box["x"] + box["width"]/2 and pb["y"] > box["y"] + box["height"]/2, (box, pb))
    # no photo yet: tapping opens the picker straight away
    with pg.expect_file_chooser(timeout=3000) as fc:
        pg.click(".photo-ctl")
    check("22-N7 tapping the control with no photograph opens the picker", fc.value is not None)
    open(os.path.join(SHOTS, "a.png"),"wb").write(png(64, 64))
    fc.value.set_files(os.path.join(SHOTS, "a.png")); pg.wait_for_timeout(500)
    check("22-N8 chosen photograph previews in the circle and the note says it saves on SAVE CHANGES", pg.evaluate("document.querySelector('.photo-ctl img').src.startsWith('data:')") and "SAVE CHANGES" in pg.inner_text(".photo-note"), pg.inner_text(".photo-note"))
    pg.click(".photo-ctl"); pg.wait_for_timeout(200)
    check("22-N9 tapping again offers change and remove", vis(pg, ".photo-menu") and vis(pg, ".photo-menu .photo-remove") and vis(pg, ".photo-menu [data-act='pick-photo']"))
    pg.screenshot(path=SH+"/profile-menu.png")
    pg.click(".photo-menu .photo-remove"); pg.wait_for_timeout(300)
    check("22-N10 remove via the control clears the preview and notes removal on save", "removed" in pg.inner_text(".photo-note") and not vis(pg, ".photo-menu"), pg.inner_text(".photo-note"))
    pg.fill("#tenantName", "Resident Renamed"); pg.fill("#tenantEmail", ""); pg.click("[data-act='save-profile']"); pg.wait_for_timeout(1500)

    check("22-N11 after a successful save the editor collapses automatically", pg.locator(".profile-edit.open").count() == 0 and not pg.locator(".profile-edit input:visible").count() and "Profile saved" in pg.inner_text("#toast"), pg.inner_text("#toast"))
    check("22-N12 saved name shows in the profile card and the card button is Edit profile again", "Resident Renamed" in pg.inner_text(".prof-card") and "Edit profile" in pg.inner_text(".prof-card"), pg.inner_text(".prof-card"))
    pg.screenshot(path=SH+"/profile-after-save.png")
    check("22-N13 no page errors", pg.errs == [], pg.errs); ctx.close()
    br.close()

bad = [r for r in results if not r[1]]
print("\n%d checks, %d passed, %d failed" % (len(results), len(results) - len(bad), len(bad)))
sys.exit(1 if bad else 0)
