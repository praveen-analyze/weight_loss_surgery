/* ============================================================
   Marina's Clinic clone — interactivity
   ============================================================ */

// ---------- FAQ accordion ----------
document.querySelectorAll('.faq-q').forEach(btn => {
  btn.addEventListener('click', () => {
    const item = btn.parentElement;
    const answer = item.querySelector('.faq-a');
    const isOpen = item.classList.contains('open');

    document.querySelectorAll('.faq-item.open').forEach(open => {
      open.classList.remove('open');
      open.querySelector('.faq-a').style.maxHeight = null;
    });

    if (!isOpen) {
      item.classList.add('open');
      answer.style.maxHeight = answer.scrollHeight + 'px';
    }
  });
});

// ---------- Symptom self-check counter ----------
const checks = document.querySelectorAll('.symptom-check');
const scoreCount = document.getElementById('scoreCount');
const scoreHint = document.getElementById('scoreHint');

function updateScore() {
  const n = [...checks].filter(c => c.checked).length;
  scoreCount.textContent = n;
  if (n === 0) {
    scoreHint.textContent = 'Tick what applies above to see whether an assessment is worth your time.';
  } else if (n <= 2) {
    scoreHint.textContent = 'Even one persistent symptom is worth a proper explanation.';
  } else {
    scoreHint.textContent = 'Several symptoms together — a focused consultation is strongly worth booking.';
  }
}
checks.forEach(c => c.addEventListener('change', updateScore));
updateScore();

// ---------- Marquee: duplicate items for seamless loop ----------
const track = document.getElementById('marqueeTrack');
if (track) track.innerHTML += track.innerHTML;

// ---------- Scroll reveal ----------
const io = new IntersectionObserver(entries => {
  entries.forEach(e => {
    if (e.isIntersecting) {
      e.target.classList.add('visible');
      io.unobserve(e.target);
    }
  });
}, { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach(el => io.observe(el));

// ---------- Countdown urgency timer ----------
let secs = 11 * 60 + 52;
const cd = document.getElementById('countdown');
setInterval(() => {
  secs = secs > 0 ? secs - 1 : 11 * 60 + 52;
  const m = String(Math.floor(secs / 60)).padStart(2, '0');
  const s = String(secs % 60).padStart(2, '0');
  if (cd) cd.textContent = m + ':' + s;
}, 1000);

// ---------- Booking form -> Google Sheet ----------
// Apps Script web app URL (backend: apps-script/Code.gs). Re-deploy as a NEW VERSION after editing Code.gs.
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbz5fFutjiQYB3bbiydXgmSWcDb_IDpMYkjaWjILoMgoAm7-ZI16dcZ-Wpz13WfBY806/exec';

const form = document.getElementById('bookingForm');
const bookingFormWrapper = document.getElementById('bookingFormWrapper');
const thankYouCard = document.getElementById('thankYouCard');
const resetFormBtn = document.getElementById('resetFormBtn');

const formError = document.getElementById('formError');
const SUBMIT_LABEL = 'Request my consultation';
const REQUEST_TIMEOUT_MS = 25000;
let isSubmitting = false;

function showFormError(msg) {
  if (!formError) { alert(msg); return; }
  formError.textContent = msg;
  formError.hidden = false;
}
function clearFormError() {
  if (formError) { formError.hidden = true; formError.textContent = ''; }
}
function resetCaptcha() {
  if (window.grecaptcha && typeof grecaptcha.reset === 'function') {
    try { grecaptcha.reset(); } catch (e) { /* widget not rendered */ }
  }
}
// reCAPTCHA callbacks (referenced from data-* attributes in index.html)
window.onCaptchaSolved = clearFormError;
window.onCaptchaExpired = () => showFormError('Your CAPTCHA expired. Please tick "I\'m not a robot" again.');
window.onCaptchaError = () => showFormError('CAPTCHA could not load. Check your connection and try again.');

function showThankYou() {
  if (bookingFormWrapper && thankYouCard) {
    bookingFormWrapper.hidden = true;
    thankYouCard.hidden = false;
    // Restart checkmark animation cleanly
    const checkmark = thankYouCard.querySelector('.checkmark');
    const checkmarkCircle = thankYouCard.querySelector('.checkmark__circle');
    const checkmarkCheck = thankYouCard.querySelector('.checkmark__check');
    [checkmark, checkmarkCircle, checkmarkCheck].forEach(el => {
      if (el) {
        el.style.animation = 'none';
        el.offsetHeight; /* trigger reflow */
        el.style.animation = '';
      }
    });
  } else {
    document.getElementById('formSuccess').hidden = false;
  }
}

// The backend replies with JSON: { ok: true } or { ok: false, code, message }.
// Success is shown ONLY when the backend explicitly returns ok === true.
// (No 'no-cors': Apps Script ContentService responses are CORS-readable, and the
// FormData body is a "simple" request, so no preflight is needed.)
async function sendEnquiry(body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(SCRIPT_URL, { method: 'POST', body, signal: ctrl.signal, redirect: 'follow' });
  } catch (err) {
    clearTimeout(timer);
    console.error('Booking form request failed:', err);
    return { ok: false, kind: 'network', message: 'Could not reach the server. Please check your internet connection and try again.' };
  }
  clearTimeout(timer);

  let data = null;
  try { data = await res.json(); } catch (e) { /* not JSON */ }

  if (!res.ok || !data || typeof data.ok !== 'boolean') {
    return { ok: false, kind: 'backend', message: 'Something went wrong on our side. Please try again in a moment or call the clinic.' };
  }
  if (data.ok) return { ok: true };
  const captchaCodes = ['captcha_missing', 'captcha_invalid', 'captcha_expired', 'captcha_failed', 'captcha_replayed'];
  return {
    ok: false,
    kind: captchaCodes.includes(data.code) ? 'captcha' : (data.code === 'validation' ? 'validation' : 'backend'),
    message: data.message || 'Your request could not be submitted. Please try again.'
  };
}

if (form) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (isSubmitting) return; // prevent duplicate submissions
    clearFormError();

    // Read via FormData (robust: avoids relying on named-control shadowing
    // such as form.name, which collides with HTMLFormElement's own name).
    const fields = new FormData(form);
    const name = String(fields.get('name') || '').trim();
    const phone = String(fields.get('phone') || '').trim();
    const condition = String(fields.get('condition') || '');
    const time = String(fields.get('time') || '');
    const message = String(fields.get('message') || '').trim();

    if (!name || !phone || !condition) {
      showFormError('Please fill your name, phone number and condition so the team can call you.');
      return;
    }
    if (!/^[0-9+\-\s]{10,15}$/.test(phone)) {
      showFormError('Please enter a valid phone number.');
      return;
    }

    if (!window.grecaptcha || typeof grecaptcha.getResponse !== 'function') {
      showFormError('CAPTCHA has not loaded yet. Please wait a moment or reload the page.');
      return;
    }
    const captchaToken = grecaptcha.getResponse();
    if (!captchaToken) {
      showFormError('Please tick "I\'m not a robot" before submitting.');
      return;
    }

    isSubmitting = true;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';
    }

    const body = new FormData();
    body.append('name', name);
    body.append('phone', phone);
    body.append('condition', condition);
    body.append('time', time);
    body.append('message', message);
    body.append('g-recaptcha-response', captchaToken);

    try {
      const result = await sendEnquiry(body);
      if (result.ok) {
        showThankYou();
        form.reset();
      } else {
        showFormError(result.message);
      }
      // A token is single-use: always get a fresh one after any attempt.
      resetCaptcha();
    } finally {
      isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = SUBMIT_LABEL;
      }
    }
  });
}

if (resetFormBtn) {
  resetFormBtn.addEventListener('click', () => {
    if (bookingFormWrapper && thankYouCard) {
      thankYouCard.hidden = true;
      bookingFormWrapper.hidden = false;
    }
    clearFormError();
    resetCaptcha(); // fresh widget for the next enquiry
  });
}

// ---------- Video topic buttons ----------
document.querySelectorAll('.topic').forEach(topic => {
  topic.addEventListener('click', () => {
    document.querySelectorAll('.topic').forEach(t => t.classList.remove('active'));
    topic.classList.add('active');
    // TODO: swap the video source here when you wire in real videos
  });
});

// ---------- Play buttons (placeholder) ----------
document.querySelectorAll('.play-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    alert('Replace this placeholder with your embedded video (YouTube iframe or <video> tag).');
  });
});

// ---------- Gallery: continuous slide on mobile (like the marquee strip) ----------
// Wraps the photos in a track and appends a hidden copy so the loop is seamless.
// CSS only animates it on phones; on desktop the copy stays hidden.
(() => {
  const gallery = document.getElementById('gallery');
  if (!gallery) return;
  const track = document.createElement('div');
  track.className = 'gallery-track';
  while (gallery.firstChild) track.appendChild(gallery.firstChild);
  [...track.querySelectorAll('.gcard')].forEach(card => {
    const copy = card.cloneNode(true);
    copy.classList.add('gcard-copy');
    copy.setAttribute('aria-hidden', 'true');
    copy.querySelectorAll('img').forEach(img => { img.alt = ''; });
    track.appendChild(copy);
  });
  gallery.appendChild(track);
})();
