(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  // Copy buttons
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.copy'); if (!b) return;
    var text = b.dataset.copy || b.parentNode.querySelector('pre').textContent;
    var done = function (ok) { b.textContent = ok ? 'Copied' : 'Select and copy'; b.classList.toggle('done', ok); setTimeout(function () { b.textContent = 'Copy'; b.classList.remove('done'); }, 1800); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); else done(false);
  });

  // Theme
  var btn = $('theme'), root = document.documentElement;
  function isLight() { return root.dataset.theme === 'light'; }
  function label() { btn.textContent = isLight() ? 'Go incognito' : 'Lights on'; btn.setAttribute('aria-pressed', String(isLight())); }
  btn.addEventListener('click', function () {
    root.dataset.theme = isLight() ? 'dark' : 'light';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
    label(); document.dispatchEvent(new Event('themechange'));
  });
  label();
})();

/* A link to a part of the page must land there, even if the page grew while it loaded */
(function () {
  var moved = false, id = decodeURIComponent(location.hash.slice(1)), to = id && /^[\w-]+$/.test(id) && document.getElementById(id); if (!to || to.tagName === 'DIALOG') return;
  ['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach(function (e) { addEventListener(e, function () { moved = true; }, { passive: true, once: true }); });
  function go() { if (!moved && Math.abs(to.getBoundingClientRect().top) > 4) to.scrollIntoView({ behavior: 'instant', block: 'start' }); }
  addEventListener('load', function () { go(); setTimeout(go, 400); setTimeout(go, 1500); });
})();
