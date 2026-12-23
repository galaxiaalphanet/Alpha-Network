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
  function isLight() { return root.dataset.theme ? root.dataset.theme === 'light' : matchMedia('(prefers-color-scheme: light)').matches; }
  function label() { btn.textContent = isLight() ? 'Go incognito' : 'Lights on'; btn.setAttribute('aria-pressed', String(isLight())); }
  btn.addEventListener('click', function () {
    root.dataset.theme = isLight() ? 'dark' : 'light';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) {}
    label(); document.dispatchEvent(new Event('themechange'));
  });
  label();
})();
