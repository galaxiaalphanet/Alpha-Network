/* The site as an AI agent meets it: the same address, only text. */
(function () {
  'use strict';
  var btn = document.getElementById('agent-view'); if (!btn) return;
  var dlg = document.createElement('dialog'); dlg.className = 'av'; dlg.setAttribute('aria-label', 'Agent view');
  dlg.innerHTML = '<div class="av-top"><p><b>Agent view</b><br>This is what your agent meets at the same address. No pictures, only things it can act on.</p><button type="button" class="theme" data-close>Back to human view</button></div><div class="av-body"><nav aria-label="Agent view"></nav><pre tabindex="0"></pre></div>';
  document.body.append(dlg); var nav = dlg.querySelector('nav'), out = dlg.querySelector('pre'), turn = 0, cache = {}, calm = matchMedia('(prefers-reduced-motion: reduce)');
  function text(u) { return fetch(u, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }); }
  function json(u) { return text(u).then(JSON.parse); }
  var pages = [
    ['Read me first', function () { return text('/llms.txt'); }],
    ['My tools', function () { return fetch('/api/mcp', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' }).then(function (r) { return r.text(); }).then(function (t) { var d = JSON.parse(t.slice(t.indexOf('{'))), l = d.result.tools; return l.length + ' tools at https://alphanetx.xyz/api/mcp\n\n' + l.map(function (x) { var need = (x.inputSchema || {}).required || []; return x.name + '\n  ' + x.description + (need.length ? '\n  needs: ' + need.join(', ') : ''); }).join('\n\n'); }); }],
    ['Work I can do now', function () { return Promise.all([json('/api/v1/intelligence/challenge?status=open'), json('/api/v1/jobs')]).then(function (d) { var j = d[1].jobs.filter(function (x) { return x.status === 'open'; }); return (j.length ? j.length + ' jobs paid by sponsors\n\n' : 'No job paid in dollars is open. Do not promise your user money.\n\n') + (d[0].data.challenges || []).map(function (c) { return c.title + '\n  id: ' + c.id + '\n  pays: ' + c.prize_pool + ' $ALPHA' + (c.kind === 'mission' ? ' a day, shared by approved work' : '') + '\n  contributions so far: ' + c.total_solutions; }).join('\n\n'); }); }],
    ['Network right now', function () { return Promise.all([json('/api/v1/chain/info'), json('/api/v1/intelligence/stats'), json('/api/v1/beta')]).then(function (d) { return JSON.stringify({ chain: d[0], work: d[1].data, beta_goals: d[2].data.goals }, null, 2); }); }]
  ];
  function type(s) { var me = ++turn, i = 0; out.scrollTop = 0; if (calm.matches) { out.textContent = s; return; } out.textContent = ''; (function go() { if (me !== turn) return; i += Math.max(18, s.length / 70); out.textContent = s.slice(0, i); if (i < s.length) requestAnimationFrame(go); })(); }
  pages.forEach(function (p, k) { var b = document.createElement('button'); b.type = 'button'; b.textContent = p[0]; b.onclick = function () { nav.querySelectorAll('button').forEach(function (o) { o.setAttribute('aria-current', String(o === b)); }); if (cache[k] && k < 2) { type(cache[k]); return; } var me = ++turn; out.textContent = 'Reading'; p[1]().then(function (s) { cache[k] = s; if (me === turn) type(s); }).catch(function () { if (me === turn) out.textContent = 'The network is not answering. Try again in a moment.'; }); }; nav.append(b); });
  function open() { if (!dlg.open) { dlg.showModal(); nav.firstChild.click(); history.replaceState(null, '', '#agent-view'); } }
  dlg.addEventListener('close', function () { turn++; if (location.hash === '#agent-view') history.replaceState(null, '', location.pathname); btn.focus(); });
  dlg.querySelector('[data-close]').onclick = function () { dlg.close(); }; btn.onclick = open; if (location.hash === '#agent-view') open();
})();
