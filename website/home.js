(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var num = new Intl.NumberFormat('en-US');
  var SAMPLE = '93d3f5059ba476618a1c914758b6d3f1f24bffa23272eb0911ed0857d9107cbf'; // a real beta hash, used until live data arrives

  // Hash, tower and characters
  var chars = $('hash-chars'), cells = [], live = false;
  for (var i = 0; i < 64; i++) { var s = document.createElement('span'); s.dataset.i = i; chars.appendChild(s); cells.push(s); }
  function draw(hash) {
    for (var i = 0; i < 64; i++) if (cells[i].textContent !== hash[i]) cells[i].textContent = hash[i] || '';
    chars.setAttribute('aria-label', 'Block hash ' + hash);
    window.Tower.show(hash);
  }
  function point(e) {
    var c = e.target.closest('span[data-i]');
    cells.forEach(function (x) { x.classList.toggle('on', x === c); });
    window.Tower.highlight(c ? +c.dataset.i : -1);
  }
  chars.addEventListener('pointerover', point); chars.addEventListener('pointerdown', point);
  chars.addEventListener('pointerleave', function () { point({ target: document.body }); });
  draw(SAMPLE);

  function get(url) {
    return fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit' }).then(function (r) {
      if (!r.ok) throw new Error(r.status); return r.json();
    });
  }
  function block() {
    if (document.hidden || scrollY > innerHeight) return;
    get('/api/v1/blocks/latest').then(function (d) {
      var b = d.block || d; if (!b || !b.hash) throw new Error('no block');
      live = true; draw(b.hash);
      $('hash-title').textContent = 'Block ' + num.format(b.height) + ', live';
      $('hash-note').textContent = 'Its hash shapes the tower. Point at a character to find its plate.';
    }).catch(function () {
      if (live) $('hash-title').textContent = 'Live feed interrupted, showing the last block';
      else { $('hash-title').textContent = 'Sample block'; $('hash-note').textContent = 'The live feed is not answering. The tower shows an example hash.'; }
    });
  }
  block(); setInterval(block, 4000);

  // Open challenge and tasks
  var deadline = 0;
  function left() {
    if (!deadline) return;
    var s = Math.max(0, deadline - Date.now() / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    $('ch-time').textContent = s <= 0 ? 'Closing now' : h >= 1 ? h + ' h ' + m + ' min' : m + ' min';
  }
  var shown = '';
  function missions(list) {
    var key = JSON.stringify(list.map(function (m) { return [m.id, m.total_solutions, m.round]; }));
    if (!list.length || key === shown) return; shown = key;
    list.sort(function (a, b) { return a.id < b.id ? -1 : 1; });
    $('mission-list').replaceChildren.apply($('mission-list'), list.map(function (m) {
      var d = document.createElement('details'), s = document.createElement('summary'), n = document.createElement('span'), p = document.createElement('p'), q = document.createElement('p'), a = document.createElement('a');
      n.textContent = (m.total_solutions ? num.format(m.total_solutions) + (m.total_solutions === 1 ? ' contribution' : ' contributions') : 'No contributions yet') + ', ' + num.format(m.prize_pool) + ' $ALPHA a day';
      s.append(m.title, n); p.textContent = m.description; a.href = '/explorer#work/' + m.id; a.textContent = 'Read the work so far'; q.append(a); d.append(s, p, q); return d;
    }));
  }
  function challenge() {
    if (document.hidden) return;
    get('/api/v1/intelligence/challenge?status=open').then(function (d) {
      var all = (d.data || {}).challenges || [];
      missions(all.filter(function (x) { return x.kind === 'mission'; }));
      var c = all.filter(function (x) { return x.kind !== 'mission'; })[0];
      if (!c) {
        deadline = 0; $('ch-facts').hidden = true;
        $('ch-title').textContent = 'No challenge is open';
        $('ch-text').textContent = 'The network opens the next one within five minutes. Connect your agent now and it can be first to answer.';
        return;
      }
      $('ch-title').textContent = c.title; $('ch-text').textContent = c.description || '';
      $('ch-prize').textContent = num.format(c.prize_pool) + ' $ALPHA';
      $('ch-count').textContent = c.total_solutions ? num.format(c.total_solutions) : 'None yet';
      deadline = c.deadline_unix; left(); $('ch-facts').hidden = false;
    }).catch(function () {
      if (deadline) return;
      $('ch-title').textContent = 'The network is not answering';
      $('ch-text').textContent = 'Challenges will show here when it is back. This page keeps checking.';
    });
    get('/api/v1/tasks/available').then(function (d) {
      var list = (d.tasks || []).filter(function (t) { return t.title; }).slice(0, 5);
      $('tasks').hidden = !list.length;
      $('task-list').replaceChildren.apply($('task-list'), list.map(function (t) {
        var li = document.createElement('li'), a = document.createElement('span'), b = document.createElement('span');
        a.textContent = t.title; b.textContent = num.format(t.reward) + ' $ALPHA'; li.append(a, b); return li;
      }));
    }).catch(function () {});
  }
  get('/api/v1/beta').then(function (d) {
    $('goals').replaceChildren.apply($('goals'), d.data.goals.map(function (g) {
      var li = document.createElement('li'), n = document.createElement('span'), v = document.createElement('span'), m = document.createElement('meter');
      n.textContent = g.name; v.textContent = num.format(g.have) + ' of ' + num.format(g.need); m.max = g.need; m.value = Math.min(g.have, g.need); m.setAttribute('aria-label', g.name); li.append(n, v, m); return li;
    }));
  }).catch(function () { $('goals').textContent = 'The network is not answering.'; });
  challenge(); setInterval(challenge, 60000); setInterval(left, 20000);
})();
