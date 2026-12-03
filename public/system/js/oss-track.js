/* Nobody Followed Up — browser tracking (Meta Pixel + Conversions API relay + UTM keeper).
 *
 * Paste-ready: on the GHL funnel, put window.OSS_TRACK = {...} and this file in
 * Funnel → Settings → Head tracking code (see tracking/TRACKING-PLAN.md).
 *
 * window.OSS_TRACK = {
 *   pixelId:  'META_PIXEL_ID',
 *   endpoint: 'https://<tracking-site>/api/event',   // CAPI relay; '' = pixel only
 *   page:     'sales' | 'upsell' | 'downsell' | 'thank-you' | 'calculator',
 *   frontPrice: 97,                                  // value used for ViewContent / InitiateCheckout
 * }
 *
 * Every event goes out twice with the SAME event_id: once from the pixel, once from our server (CAPI).
 * Meta keeps one. Purchase is NOT sent from here; the server sends it from the GHL purchase webhook.
 */
(function () {
  var C = window.OSS_TRACK || {};
  var LS = window.localStorage, SS = window.sessionStorage;
  var DAY = 864e5;

  // ---------- small helpers ----------
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function get(store, k) { try { return JSON.parse(store.getItem(k)); } catch (e) { return null; } }
  function put(store, k, v) { try { store.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function cookie(n) { var m = document.cookie.match('(^|; )' + n + '=([^;]*)'); return m ? decodeURIComponent(m[2]) : ''; }
  function setCookie(n, v, days) { document.cookie = n + '=' + encodeURIComponent(v) + '; path=/; max-age=' + (days * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); }
  function once(key) { var k = 'oss_once_' + key; try { if (SS.getItem(k)) return false; SS.setItem(k, '1'); } catch (e) {} return true; }

  // ---------- 1. UTM keeper (first touch + last touch, 90 days) ----------
  var KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'niche'];
  var q = new URLSearchParams(location.search);
  var hit = {};
  KEYS.forEach(function (k) { var v = q.get(k); if (v) hit[k] = v.slice(0, 200); });
  var now = Date.now();
  var first = get(LS, 'oss_ft');
  if (first && now - first.at > 90 * DAY) first = null;
  if (Object.keys(hit).length) {
    hit.at = now; hit.landing = location.href.split('?')[0];
    if (!first) put(LS, 'oss_ft', hit);
    put(LS, 'oss_lt', hit);
  }
  // fbc: Meta click id cookie (the pixel sets it too; we set it early so the server gets it on the first event)
  if (hit.fbclid && !cookie('_fbc')) setCookie('_fbc', 'fb.1.' + now + '.' + hit.fbclid, 90);
  // visitor id: lets Meta tie browser + server events to the same person (sent as external_id, hashed server-side)
  var vid = cookie('oss_vid') || uid();
  setCookie('oss_vid', vid, 365);

  function attribution() {
    var ft = get(LS, 'oss_ft') || {}, lt = get(LS, 'oss_lt') || {};
    var a = {};
    KEYS.forEach(function (k) { if (lt[k]) a[k] = lt[k]; if (ft[k]) a['ft_' + k] = ft[k]; });
    if (ft.landing) a.ft_landing = ft.landing;
    return a;
  }

  // Fill any hidden GHL form field named like a UTM key (utm_source, ft_utm_source, ...) so it lands on the contact.
  function fillHidden(root) {
    var a = attribution();
    (root || document).querySelectorAll('input').forEach(function (el) {
      var n = (el.name || el.getAttribute('data-q') || '').toLowerCase();
      if (a[n] && !el.value) { el.value = a[n]; el.dispatchEvent(new Event('input', { bubbles: true })); }
    });
  }

  // ---------- 2. Pixel ----------
  if (C.pixelId && !window.fbq) {
    !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  }
  if (C.pixelId && window.fbq) window.fbq('init', C.pixelId, { external_id: vid });

  // ---------- 3. One function sends both copies ----------
  var ALLOWED = { PageView: 1, ViewContent: 1, InitiateCheckout: 1, AddPaymentInfo: 1, Lead: 1 };
  function send(name, params, user) {
    if (!ALLOWED[name]) return null;
    var eventId = name.toLowerCase() + '_' + uid();
    params = params || {};
    if (window.fbq && C.pixelId) window.fbq('track', name, params, { eventID: eventId });
    if (C.endpoint) {
      var body = JSON.stringify({
        event_name: name, event_id: eventId, event_source_url: location.href,
        custom_data: params, fbp: cookie('_fbp'), fbc: cookie('_fbc'), vid: vid,
        checkout_id: get(LS, 'oss_cid') || '', page: C.page || '', attribution: attribution(),
        user: user || null,
      });
      // text/plain keeps this a "simple" request (no CORS preflight); keepalive lets it finish if the page changes
      try { fetch(C.endpoint, { method: 'POST', body: body, keepalive: true, headers: { 'content-type': 'text/plain' }, mode: 'cors' }).catch(function () {}); } catch (e) {}
    }
    if (C.debug) console.log('[oss]', name, eventId, params);
    return eventId;
  }

  // Read whatever the buyer typed into the GHL order form (for match quality + saving UTMs on the contact).
  function readUser(root) {
    var u = {};
    function val(sel) { var el = root.querySelector(sel); return el && el.value ? el.value.trim() : ''; }
    u.email = val('input[type=email], input[name*=email i]');
    u.phone = val('input[type=tel], input[name*=phone i]');
    var full = val('input[name=full_name], input[name*=full_name i], input[autocomplete=name]');
    u.first_name = val('input[name*=first i]') || (full ? full.split(/\s+/)[0] : '');
    u.last_name = val('input[name*=last i]') || (full ? full.split(/\s+/).slice(1).join(' ') : '');
    Object.keys(u).forEach(function (k) { if (!u[k]) delete u[k]; });
    return Object.keys(u).length ? u : null;
  }

  // ---------- 4. Page events ----------
  var price = Number(C.frontPrice) || 97;
  send('PageView');
  if (C.page === 'sales' && once('vc')) {
    send('ViewContent', { content_ids: ['blueprint'], content_type: 'product', content_name: 'The Blueprint', value: price, currency: 'USD' });
  }

  // checkout id: ties this browser's checkout to the GHL contact (saved on the contact by the server)
  function ensureCid() { if (!get(LS, 'oss_cid')) put(LS, 'oss_cid', 'c_' + uid()); return get(LS, 'oss_cid'); }

  function wireOrderForm(root) {
    if (root.__oss) return; root.__oss = true;
    fillHidden(root);
    // InitiateCheckout: first time they focus ANY field in the order form
    root.addEventListener('focusin', function () {
      if (!once('ic')) return;
      ensureCid();
      send('InitiateCheckout', { content_ids: ['blueprint'], content_type: 'product', value: price, currency: 'USD', num_items: 1 });
    }, true);
    // AddPaymentInfo: card fields live in a Stripe iframe we can't see into, so we use the click on the
    // order form's submit button (GHL two-step forms: the click that moves to / submits the payment step).
    root.addEventListener('click', function (e) {
      var b = e.target.closest('button, [type=submit], .form-btn, .btn');
      if (!b || !root.contains(b)) return;
      var user = readUser(root);
      if (!user || !user.email) return;          // step 1 not filled yet
      if (!once('api')) return;
      ensureCid();
      send('AddPaymentInfo', { content_ids: ['blueprint'], value: price, currency: 'USD' }, user);
    }, true);
  }

  // GHL renders the order form after load, so watch for it.
  var SEL = '[data-order-form], .c-order-form, .order-form, form[class*=order], [id*=order-form]';
  function scan() { document.querySelectorAll(SEL).forEach(wireOrderForm); }
  scan();
  if (window.MutationObserver) {
    var mo = new MutationObserver(scan);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(function () { mo.disconnect(); }, 30000);
  }

  // ---------- 5. Public API ----------
  // OSS.lead({email, phone, first_name}) — call from the Missed-Call Calculator form on submit.
  window.OSS = {
    lead: function (user, params) { return send('Lead', Object.assign({ content_name: 'Missed-Call Calculator', currency: 'USD', value: 0 }, params || {}), user); },
    attribution: attribution,
    fillHidden: fillHidden,
    send: send,
  };
})();
