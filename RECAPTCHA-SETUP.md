# Google reCAPTCHA v2 — Setup, Deployment & Testing

Official Google reCAPTCHA v2 ("I'm not a robot" checkbox) protecting the
consultation booking form. No fake/third-party captcha is used anywhere.

## How it works

```
index.html  (official api.js + widget, PUBLIC site key)
    │  user ticks "I'm not a robot"  →  g-recaptcha-response token
    ▼
index.js    validates fields → requires token → POSTs (fetch, CORS-readable
    │       JSON response; `no-cors` was removed so the page can tell
    │       success / captcha failure / validation / network errors apart)
    ▼
apps-script/Code.gs  (Google Apps Script web app)
    1. validates fields server-side
    2. checks token not replayed (CacheService, under a script lock)
    3. verifies token with Google via UrlFetchApp → siteverify
       (secret read from Script Properties — never in code)
    4. only then appends the enquiry row to Google Sheets
    ▼
JSON reply: { ok:true } or { ok:false, code, message }
```

Success message is shown **only** when the backend replies `ok === true`.
A captcha token is single-use: the widget is reset after every attempt
(success or failure), and the backend also rejects reused tokens.

## Files changed for this integration

| File | Change |
|---|---|
| `index.html` | Official `https://www.google.com/recaptcha/api.js` script; `.g-recaptcha` widget (public site key) inside `#bookingForm`, directly above the error area + submit button |
| `style.css` | `.captcha-wrap` + responsive scaling (widget is fixed 304×78; scaled/clipped as the card narrows below 400px viewport so it never overflows). No colours, fonts or layout changed |
| `index.js` | Field validation → captcha required (`grecaptcha.getResponse()`) → token sent as `g-recaptcha-response` → duplicate-submit guard (button disabled while sending) → reset after every attempt → distinct messages for captcha / validation / network / backend failures. Success only on backend `ok:true` |
| `apps-script/Code.gs` | Siteverify verification via `UrlFetchApp`, secret from Script Properties, field validation, replay cache, hostname allowlist (optional), Sheets append only after verification, always-JSON responses |
| `.gitignore` | `apps-script/Code.gs` is now trackable (it contains no secrets); only `.clasp.json` stays ignored |

## 1. Site Key (public — in `index.html`)

- Location: the `data-sitekey` attribute of the `.g-recaptcha` div in the
  booking form in `index.html`. Site keys are **public** and safe to expose.
- It must be the site key of the **same key pair** as the secret below, and
  the production domain (and `localhost`/127.0.0.1 if you test locally) must
  be listed in that key's domains at https://www.google.com/recaptcha/admin
  — otherwise the widget shows "domain is not in the list of supported
  domains" and can never be completed.
- Creating keys: reCAPTCHA admin → v2 "I'm not a robot" → add your domains →
  copy the **Site Key** into `index.html` and the **Secret Key** into step 2.
- For local testing only, Google's official test key pair always passes:
  site key `6LeIxAcQAAAAAJc99NonVuMmvhJqZHcK1sW-T6q_` — never use test keys
  in production.

## 2. Secret Key (secure — Script Properties only)

The secret must **never** appear in `index.html`, `style.css`, `index.js`,
`Code.gs`, or GitHub. Store it in the Apps Script project that runs `Code.gs`:

1. Open your Apps Script project (the one backing the form's web app URL).
2. Project Settings (gear icon) → **Script properties** → Add property:
   - `RECAPTCHA_SECRET` = your secret key (required)
   - `SHEET_ID` (optional) — spreadsheet ID if the script isn't bound to the sheet
   - `SHEET_NAME` (optional) — tab name; defaults to the first tab
   - `ALLOWED_HOSTNAMES` (optional) — e.g. `yourdomain.com,www.yourdomain.com`;
     when set, tokens issued for other domains are rejected
3. Save. `Code.gs` reads it via `PropertiesService.getScriptProperties()`.
   If it's missing or wrong, the backend fails closed (`server_error`)
   and saves nothing.

## 3. Deploy the backend (`apps-script/Code.gs`)

1. Open the Apps Script project → replace/add `Code.gs` with this file.
2. **Before deploying, check the `HEADERS` config** at the top of `Code.gs`
   against your existing sheet's column order (Timestamp, Name, Phone,
   Condition, Preferred time, Message). Headers are only auto-written if
   the sheet is completely empty.
3. Deploy → **Manage deployments** → Edit (pencil) → **Version: New version**
   → Execute as: **Me** → Who has access: **Anyone** → Deploy.
   - Editing the *same* deployment keeps the web-app URL (`SCRIPT_URL` in
     `index.js`) unchanged. Creating a *new* deployment changes the URL —
     then update `SCRIPT_URL` in `index.js` to match.
4. The frontend POSTs to that URL and reads the JSON reply (Apps Script
   `ContentService` responses are CORS-readable, and the `FormData` body is
   a "simple" request, so no preflight is needed — this is why `no-cors`
   was removed).

## 4. Manual steps remaining (only you can do these)

- [ ] Confirm the site key in `index.html` and the secret in Script
      Properties are the same reCAPTCHA key pair.
- [ ] Add your production domain to the key's domain list in the reCAPTCHA
      admin console (add `localhost` only if you need local checkbox tests —
      Google's test keys are the safer local option).
- [ ] Set `RECAPTCHA_SECRET` (step 2) in the **deployed** Apps Script project.
- [ ] Paste `Code.gs`, verify `HEADERS` vs your sheet, deploy a **new version**
      (step 3) — code changes do nothing until redeployed.
- [ ] If you created a new deployment, update `SCRIPT_URL` in `index.js`.
- [ ] Run the production-domain tests in section 5 once.

## 5. Testing checklist

Automated checks already run against this code (mocked Siteverify/Sheets
backend harness + real Chrome frontend harness): no-captcha blocked with no
request sent; invalid/expired/replayed tokens rejected with nothing saved;
valid token saves exactly one row; missing fields and bad phone rejected
server-side before verification; missing/wrong secret and Siteverify
network failure fail closed; hostname mismatch rejected; duplicate submits
collapsed to one; success only on backend `ok:true`; captcha reset after
every attempt; mobile (360px) captcha fits inside the card with no
horizontal overflow.

Manual checks on the live domain:

1. Submit with empty fields → field error, nothing sent.
2. Fill fields, do NOT tick captcha → blocked with "Please tick…" message.
3. Tick captcha, submit → thank-you card; exactly one new row in the Sheet.
4. Submit again with the same (now-used) interaction → widget was reset,
   new tick required.
5. Block the Apps Script domain in devtools (offline/throttle) → clear
   network error, no success message.
6. Repeat 2–3 on a phone viewport.
