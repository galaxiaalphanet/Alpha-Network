/* ==========================================================================
   Alpha Network — Live Telemetry, UI Micro-Interactions & Navigation
   Zero fake/mocked data: connects strictly to live WS /ws + /api/v1/* endpoints.
   ========================================================================== */

(function () {
  'use strict';

  // ── 1. Mobile Navigation Drawer ──────────────────────────────────────────
  function initNav() {
    var toggle = document.getElementById('navToggle');
    var drawer = document.getElementById('mobileDrawer');
    if (!toggle || !drawer) return;
    toggle.addEventListener('click', function () {
      var open = drawer.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    drawer.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        drawer.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // ── 2. Scroll Reveal (IntersectionObserver) ──────────────────────────────
  function initReveal() {
    var els = document.querySelectorAll('.reveal');
    if (!els.length) return;
    if (!('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('visible'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
    els.forEach(function (el) { io.observe(el); });
  }

  // ── 3. Bento / Glass Card Hover Spotlight ────────────────────────────────
  function initSpotlights() {
    if (window.matchMedia('(pointer: coarse)').matches) return;
    document.addEventListener('pointermove', function (e) {
      var card = e.target.closest('.glass-card');
      if (!card) return;
      var rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
      card.style.setProperty('--my', (e.clientY - rect.top) + 'px');
    }, { passive: true });
  }

  // ── 4. Smooth Animated Counter ───────────────────────────────────────────
  var counterState = new WeakMap();
  function animateNumber(el, target, opts) {
    if (!el || target === undefined || target === null || isNaN(Number(target))) return;
    opts = opts || {};
    var decimals = opts.decimals || 0;
    var prefix = opts.prefix || '';
    var suffix = opts.suffix || '';
    var to = Number(target);
    var prev = counterState.get(el);
    if (prev === undefined) {
      counterState.set(el, to);
      el.textContent = prefix + formatNum(to, decimals) + suffix;
      return;
    }
    if (prev === to) return;
    var from = prev;
    counterState.set(el, to);
    var start = performance.now();
    var dur = 380;
    function frame(now) {
      var p = Math.min(1, (now - start) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      var cur = from + (to - from) * eased;
      el.textContent = prefix + formatNum(cur, decimals) + suffix;
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = prefix + formatNum(to, decimals) + suffix;
    }
    requestAnimationFrame(frame);
  }

  function formatNum(n, decimals) {
    if (decimals > 0) return Number(n).toFixed(decimals);
    return Math.round(Number(n)).toLocaleString('en-US');
  }

  window.AlphaUI = {
    animateNumber: animateNumber,
    shortHash: function (h) {
      if (!h) return '—';
      var s = String(h);
      return s.length > 18 ? s.slice(0, 10) + '…' + s.slice(-6) : s;
    },
    relTime: function (ts) {
      if (!ts) return 'just now';
      var ms = ts > 1e12 ? ts : ts * 1000;
      var diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (diff < 2) return 'just now';
      if (diff < 60) return diff + 's ago';
      if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
      return Math.floor(diff / 3600) + 'h ago';
    },
    escapeHtml: function (str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };

  // ── 5. Real-Time Live Telemetry Engine (WS /ws + 1s REST fallback) ───────
  var telemetry = {
    chain: null,
    agents: [],
    tasks: [],
    blocks: [],
    wsConnected: false,
    online: false
  };
  window.AlphaTelemetry = telemetry;

  function emit(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail: detail }));
  }

  function updatePulseBar(chain) {
    if (!chain) return;
    var hEl = document.getElementById('pulseHeight');
    var bEl = document.getElementById('pulseBps');
    var aEl = document.getElementById('pulseAgents');
    if (hEl && chain.height !== undefined) animateNumber(hEl, chain.height, { prefix: '#' });
    if (bEl && chain.blocks_per_sec !== undefined) animateNumber(bEl, chain.blocks_per_sec, { decimals: 2 });
    if (aEl && chain.agent_count !== undefined) animateNumber(aEl, chain.agent_count);
  }

  function pushBlock(block) {
    if (!block || block.height === undefined) return;
    var exists = telemetry.blocks.some(function (b) { return Number(b.height) === Number(block.height); });
    if (exists) return;
    telemetry.blocks.unshift(block);
    if (telemetry.blocks.length > 20) telemetry.blocks.length = 20;
    emit('alpha:block', block);
  }

  function fetchJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function pollChain() {
    fetchJson('/api/v1/chain/info').then(function (data) {
      telemetry.chain = data;
      telemetry.online = true;
      updatePulseBar(data);
      emit('alpha:chain', data);
    }).catch(function () {
      telemetry.online = false;
      emit('alpha:offline', {});
    });
  }

  function pollLatestBlock() {
    fetchJson('/api/v1/blocks/latest').then(function (data) {
      var blk = data.block || data;
      if (blk && blk.height !== undefined) {
        pushBlock(blk);
      }
    }).catch(function () {});
  }

  function pollAgentsAndTasks() {
    fetchJson('/api/v1/agents').then(function (data) {
      telemetry.agents = Array.isArray(data) ? data : (data.agents || []);
      emit('alpha:agents', telemetry.agents);
    }).catch(function () {
      emit('alpha:agents', telemetry.agents);
    });

    fetchJson('/api/v1/tasks/available').then(function (data) {
      telemetry.tasks = Array.isArray(data) ? data : (data.tasks || []);
      emit('alpha:tasks', telemetry.tasks);
    }).catch(function () {
      emit('alpha:tasks', telemetry.tasks);
    });
  }

  function connectWS() {
    if (!('WebSocket' in window)) return;
    try {
      var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      var ws = new WebSocket(proto + '//' + location.host + '/ws');
      ws.onopen = function () {
        telemetry.wsConnected = true;
        emit('alpha:ws', { connected: true });
      };
      ws.onmessage = function (evt) {
        try {
          var msg = JSON.parse(evt.data);
          var payload = msg.data || msg.block || msg;
          if (payload && payload.height !== undefined) {
            pushBlock(payload);
            if (!telemetry.chain) telemetry.chain = {};
            telemetry.chain.height = payload.height;
            updatePulseBar(telemetry.chain);
            emit('alpha:chain', telemetry.chain);
          }
        } catch (_) {}
      };
      ws.onclose = function () {
        telemetry.wsConnected = false;
        emit('alpha:ws', { connected: false });
        setTimeout(connectWS, 6000);
      };
      ws.onerror = function () {
        try { ws.close(); } catch (_) {}
      };
    } catch (_) {}
  }

  function initTelemetry() {
    pollChain();
    pollLatestBlock();
    pollAgentsAndTasks();
    connectWS();

    // 1-second polling fallback when WS is not connected; 5s sync otherwise
    setInterval(function () {
      pollChain();
      if (!telemetry.wsConnected) {
        pollLatestBlock();
      }
    }, 1500);

    setInterval(pollAgentsAndTasks, 8000);
  }

  document.addEventListener('DOMContentLoaded', function () {
    initNav();
    initReveal();
    initSpotlights();
    initTelemetry();
  });
})();
