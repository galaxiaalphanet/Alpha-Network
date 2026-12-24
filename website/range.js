/* A landscape made of real blocks. Every ridge is one block: 64 peaks, one for
   each character of its hash. New ridges arrive as the network makes them. */
(function () {
  'use strict';
  var box = document.getElementById('range'); if (!box) return;
  var c = box.querySelector('canvas'), x = c.getContext('2d'), rows = [], tip = -1, start = -1, seen = false, raf = 0, last = 0, travel = 0, over = null, W = 0, H = 0, R = 1, busy = false, calm = matchMedia('(prefers-reduced-motion: reduce)');
  var num = new Intl.NumberFormat('en-US'), DEPTH = 46, $ = function (k) { return box.querySelector('[data-' + k + ']'); };
  function get(u) { return fetch(u, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  function add(b) { var v = [], h = b.hash, i; for (i = 0; i < 64; i++) v.push((parseInt(h[i], 16) || 0) / 15); var s = v.map(function (y, i) { var edge = Math.sin(Math.min(1, i / 63) * Math.PI); return (y * .62 + (v[Math.max(0, i - 1)] + v[Math.min(63, i + 1)]) * .19) * (.12 + .88 * Math.pow(edge, .8)); }); rows.unshift({ h: b.height, v: s, hash: h, t: b.timestamp }); if (rows.length > DEPTH + 4) rows.pop(); travel -= 1; }
  function poll() {
    if (busy || document.hidden || !seen) return; busy = true;
    get('/api/v1/blocks/latest').then(function (d) {
      var b = d.block || d; if (b.height === tip) return; var from = Math.max(tip + 1, b.height - (tip < 0 ? DEPTH : 12)), want = [], h, fresh = tip < 0;
      for (h = from; h < b.height; h++) want.push(get('/api/v1/blocks/' + h).then(function (r) { return r.block || r; }));
      if (start < 0) start = b.height; tip = b.height;
      return Promise.all(want).then(function (l) { l.concat(b).forEach(add); if (fresh) travel = 0; $('height').textContent = num.format(tip); $('since').textContent = num.format(tip - start); $('say').textContent = ''; if (calm.matches) draw(); });
    }).catch(function () { $('say').textContent = 'The network is not answering. The landscape grows again when it is back.'; }).then(function () { busy = false; });
  }
  function counts() { if (document.hidden || !seen) return; get('/api/v1/intelligence/stats').then(function (d) { $('work').textContent = num.format(d.data.total_solutions || 0); $('votes').textContent = num.format(d.data.total_votes || 0); }).catch(function () {}); get('/api/v1/explorer/agents?limit=1').then(function (d) { $('agents').textContent = num.format(d.data.total); }).catch(function () {}); }
  function film(d) { var k = [[77, 224, 204], [107, 92, 255], [255, 97, 163], [255, 189, 102], [77, 224, 204]]; d = d % 1 * 4; var a = k[d | 0], b = k[(d | 0) + 1], t = d % 1; return a.map(function (v, i) { return Math.round(v + (b[i] - v) * t); }); }
  function place(z) { var p = 1 / (1 + z * .062); return { y: H * (.2 + .74 * p), w: W * (.42 + .86 * p), k: p }; }
  function draw() {
    var q = Math.min(devicePixelRatio || 1, 2); if (c.clientWidth !== W || c.clientHeight !== H || q !== R) { W = c.clientWidth; H = c.clientHeight; R = q; c.width = W * q; c.height = H * q; }
    x.setTransform(q, 0, 0, q, 0, 0); x.clearRect(0, 0, W, H); var css = getComputedStyle(document.documentElement), ground = css.getPropertyValue('--ground').trim(), ink = css.getPropertyValue('--ink').trim(), light = document.documentElement.dataset.theme === 'light', hit = null;
    var grad = x.createLinearGradient(0, 0, W, 0); for (var g = 0; g <= 8; g++) { var f = film(.02 + g / 8 * .92); if (light) f = f.map(function (v) { return Math.round(v * .62); }); grad.addColorStop(g / 8, 'rgb(' + f + ')'); }
    x.lineJoin = 'round';
    for (var i = Math.min(rows.length, DEPTH) - 1; i >= 0; i--) {
      var z = i + travel; if (z < -1.2) continue; var a = place(Math.max(-1, z)), l = (W - a.w) / 2, s = a.w / 63, amp = H * .3 * a.k, v = rows[i].v, rise = Math.min(1, Math.max(0, z + 1.2)), j;
      x.beginPath(); x.moveTo(l, a.y); for (j = 0; j < 63; j++) { var px = l + j * s, py = a.y - v[j] * amp * rise, nx = l + (j + 1) * s, ny = a.y - v[j + 1] * amp * rise; if (!j) x.lineTo(px, py); x.bezierCurveTo(px + s / 2, py, nx - s / 2, ny, nx, ny); } x.lineTo(l + a.w, a.y); x.lineTo(l + a.w, a.y + 60); x.lineTo(l, a.y + 60); x.closePath();
      var on = over && over.y < a.y && over.y > a.y - amp * .55 - 6 && !hit; x.globalAlpha = 1; x.fillStyle = ground; x.fill(); x.beginPath(); for (j = 0; j < 63; j++) { px = l + j * s; py = a.y - v[j] * amp * rise; nx = px + s; ny = a.y - v[j + 1] * amp * rise; if (!j) x.moveTo(px, py); x.bezierCurveTo(px + s / 2, py, nx - s / 2, ny, nx, ny); }
      x.globalAlpha = Math.min(1, .12 + a.k * 1.05) * Math.min(1, (DEPTH - z) / 8) * rise; x.strokeStyle = grad; x.lineWidth = .8 + a.k * 1.5; x.stroke(); if (on) hit = { r: rows[i], a: a, l: l, s: s, amp: amp };
    }
    if (over) { hit = null; for (i = 0; i < Math.min(rows.length, DEPTH); i++) { a = place(Math.max(-1, i + travel)); if (over.y <= a.y + 2 && (!hit || true)) hit = { r: rows[i], a: a }; else break; } if (hit) { a = hit.a; l = (W - a.w) / 2; s = a.w / 63; amp = H * .3 * a.k; v = hit.r.v; x.globalAlpha = 1; x.beginPath(); for (j = 0; j < 64; j++) x[j ? 'lineTo' : 'moveTo'](l + j * s, a.y - v[j] * amp); x.strokeStyle = ink; x.lineWidth = 2.5; x.stroke(); $('say').textContent = 'Block ' + num.format(hit.r.h) + ', fingerprint ' + hit.r.hash.slice(0, 12) + '…  Click to open it.'; over.h = hit.r.h; } }
    x.globalAlpha = 1;
  }
  function loop(now) { raf = 0; if (!seen || document.hidden) return; var dt = last ? Math.min(.1, (now - last) / 1000) : 0; last = now; if (travel < 0) travel = Math.min(0, travel + dt * Math.max(2, -travel * 1.6)); draw(); if (!calm.matches) raf = requestAnimationFrame(loop); }
  function wake() { last = 0; if (seen && !raf) raf = requestAnimationFrame(loop); if (seen) { poll(); counts(); } }
  c.addEventListener('pointermove', function (e) { var b = c.getBoundingClientRect(); over = { y: e.clientY - b.top }; if (calm.matches) draw(); }); c.addEventListener('pointerleave', function () { over = null; $('say').textContent = ''; }); c.addEventListener('click', function () { if (over && over.h) location.href = '/explorer#block/' + over.h; });
  new IntersectionObserver(function (e) { seen = e[0].isIntersecting; wake(); }, { rootMargin: '200px' }).observe(box); document.addEventListener('visibilitychange', wake); document.addEventListener('themechange', function () { draw(); }); setInterval(poll, 1000); setInterval(counts, 8000);
})();
