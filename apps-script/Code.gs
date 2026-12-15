/**
 * Marina's Clinic - consultation enquiry backend (Google Apps Script Web App)
 *
 * NOTE: This file was written fresh because the original Code.gs was not in the
 * project. Compare it with your deployed script (column order, sheet name) before
 * replacing anything - see the CONFIG section.
 *
 * Script Properties (Project Settings > Script properties) - NEVER put these in code:
 *   RECAPTCHA_SECRET   (required)  Secret key from https://www.google.com/recaptcha/admin
 *   SHEET_ID           (optional)  Spreadsheet ID. Omit if this script is bound to the sheet.
 *   SHEET_NAME         (optional)  Tab name. Defaults to the first tab.
 *   ALLOWED_HOSTNAMES  (optional)  Comma-separated, e.g. "www.example.com,example.com".
 *                                  If set, tokens issued for other domains are rejected.
 *
 * Deploy: Deploy > Manage deployments > Edit > Version: New version.
 *   Execute as: Me.  Who has access: Anyone.
 *
 * Response (always JSON):  { ok: true }
 *                       or { ok: false, code: <string>, message: <string> }
 * codes: validation | captcha_missing | captcha_invalid | captcha_expired |
 *        captcha_failed | captcha_replayed | server_error
 */

var SITEVERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';
var TOKEN_CACHE_SECONDS = 21600; // CacheService maximum (6 h); Google tokens live 2 min anyway

// ---- CONFIG: must match the columns of your existing sheet --------------------
var HEADERS = ['Timestamp', 'Name', 'Phone', 'Condition', 'Preferred time', 'Message'];
// -------------------------------------------------------------------------------

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply_(false, 'server_error', 'The server is busy. Please try again.');
  }

  try {
    var p = (e && e.parameter) || {};

    // 1. Validate fields (server-side)
    var data = {
      name: clean_(p.name, 100),
      phone: clean_(p.phone, 20),
      condition: clean_(p.condition, 100),
      time: clean_(p.time, 100),
      message: clean_(p.message, 1000)
    };
    if (!data.name || !data.phone || !data.condition) {
      return reply_(false, 'validation', 'Please fill your name, phone number and condition.');
    }
    if (!/^[0-9+\-\s]{10,15}$/.test(data.phone)) {
      return reply_(false, 'validation', 'Please enter a valid phone number.');
    }

    // 2. Verify CAPTCHA with Google
    var token = String(p['g-recaptcha-response'] || '').trim();
    if (!token) {
      return reply_(false, 'captcha_missing', 'Please tick "I\'m not a robot" before submitting.');
    }
    if (token.length > 4096) {
      return reply_(false, 'captcha_invalid', 'CAPTCHA verification failed. Please try again.');
    }

    var props = PropertiesService.getScriptProperties();
    var secret = props.getProperty('RECAPTCHA_SECRET');
    if (!secret) {
      console.error('RECAPTCHA_SECRET script property is not set.');
      return reply_(false, 'server_error', 'Server is not configured correctly. Please call the clinic.');
    }

    // Replay protection (Google also rejects reused tokens as "timeout-or-duplicate")
    var cache = CacheService.getScriptCache();
    var tokenKey = 'rc_' + hash_(token);
    if (cache.get(tokenKey)) {
      return reply_(false, 'captcha_replayed', 'This CAPTCHA was already used. Please tick it again.');
    }

    var verdict = verifyWithGoogle_(secret, token);
    if (verdict.networkError) {
      console.error('siteverify request failed: ' + verdict.networkError);
      return reply_(false, 'server_error', 'Could not verify CAPTCHA right now. Please try again.');
    }
    if (!verdict.success) {
      var codes = verdict['error-codes'] || [];
      console.warn('reCAPTCHA rejected: ' + codes.join(','));
      if (codes.indexOf('invalid-input-secret') > -1 || codes.indexOf('missing-input-secret') > -1) {
        console.error('RECAPTCHA_SECRET is wrong or missing.');
        return reply_(false, 'server_error', 'Server is not configured correctly. Please call the clinic.');
      }
      if (codes.indexOf('timeout-or-duplicate') > -1) {
        return reply_(false, 'captcha_expired', 'Your CAPTCHA expired or was already used. Please tick it again.');
      }
      if (codes.indexOf('missing-input-response') > -1) {
        return reply_(false, 'captcha_missing', 'Please tick "I\'m not a robot" before submitting.');
      }
      if (codes.indexOf('invalid-input-response') > -1) {
        return reply_(false, 'captcha_invalid', 'CAPTCHA verification failed. Please try again.');
      }
      return reply_(false, 'captcha_failed', 'CAPTCHA verification failed. Please try again.');
    }

    var allowed = (props.getProperty('ALLOWED_HOSTNAMES') || '')
      .split(',').map(function (h) { return h.trim().toLowerCase(); }).filter(String);
    if (allowed.length && allowed.indexOf(String(verdict.hostname || '').toLowerCase()) === -1) {
      console.warn('reCAPTCHA hostname mismatch: ' + verdict.hostname);
      return reply_(false, 'captcha_failed', 'CAPTCHA verification failed. Please try again.');
    }

    cache.put(tokenKey, '1', TOKEN_CACHE_SECONDS); // mark token as used

    // 3. Save to Google Sheets - only reached after successful verification
    var sheet = getSheet_(props);
    var row = [
      Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss'),
      data.name, data.phone, data.condition, data.time, data.message
    ];
    var target = sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length);
    target.setNumberFormat('@'); // store as plain text: stops "+91..." or "=..." being parsed as formulas
    target.setValues([row]);

    return reply_(true);
  } catch (err) {
    console.error('doPost failed: ' + err + '\n' + (err && err.stack));
    return reply_(false, 'server_error', 'Something went wrong. Please try again or call the clinic.');
  } finally {
    lock.releaseLock();
  }
}

// Browsers/health checks that open the URL directly get a harmless status line.
function doGet() {
  return reply_(false, 'server_error', 'POST only.');
}

function verifyWithGoogle_(secret, token) {
  try {
    var res = UrlFetchApp.fetch(SITEVERIFY_URL, {
      method: 'post',
      payload: { secret: secret, response: token },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      return { networkError: 'HTTP ' + res.getResponseCode() };
    }
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { networkError: String(err) };
  }
}

function getSheet_(props) {
  var id = props.getProperty('SHEET_ID');
  var ss = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  var name = props.getProperty('SHEET_NAME');
  var sheet = name ? ss.getSheetByName(name) : ss.getSheets()[0];
  if (!sheet) throw new Error('Sheet tab not found: ' + name);
  if (sheet.getLastRow() === 0) sheet.appendRow(HEADERS);
  return sheet;
}

function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

function hash_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function reply_(ok, code, message) {
  var body = ok ? { ok: true } : { ok: false, code: code, message: message };
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}
