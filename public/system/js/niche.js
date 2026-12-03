// ?niche=medspa|hvac|dental|chiro|autobody|agency|salesteam swaps the hero lines and highlights that proof row.
// Unknown or missing niche = the default (general business owner). The choice is remembered for this visit
// so the thank-you page and later steps keep it.
(function () {
  var N = window.OSS_NICHES || {};
  var key = '';
  try {
    key = (new URLSearchParams(location.search).get('niche') || sessionStorage.getItem('oss_niche') || '').toLowerCase();
    if (key && N[key] && key !== 'default') sessionStorage.setItem('oss_niche', key); else key = '';
  } catch (e) { key = ''; }
  // rows/stats marked data-show-for only appear on those niche pages
  document.querySelectorAll('[data-show-for]').forEach(function (el) {
    if (!key || el.getAttribute('data-show-for').split(' ').indexOf(key) < 0) el.style.display = 'none';
  });
  if (!key) return;
  var n = N[key];
  document.querySelectorAll('[data-niche]').forEach(function (el) {
    var v = n[el.getAttribute('data-niche')];
    if (v) el.textContent = v;
  });
  document.body.setAttribute('data-niche-active', key);
  // proof: hide rows/lines that don't fit this niche (e.g. Swish's B2B numbers on local pages)
  document.querySelectorAll('[data-hide-for]').forEach(function (el) {
    if (el.getAttribute('data-hide-for').split(' ').indexOf(key) > -1) el.style.display = 'none';
  });
  // proof: move this niche's row to the top and highlight it
  var row = document.querySelector('.proof-table tr[data-proof="' + n.proof_key + '"]');
  if (row) { row.classList.add('hl'); row.parentNode.insertBefore(row, row.parentNode.firstChild); }
})();
