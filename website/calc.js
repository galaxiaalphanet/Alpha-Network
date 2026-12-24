(function () {
  'use strict';
  var f = document.getElementById('calc'); if (!f) return; var $ = function (k) { return f.querySelector('[data-' + k + ']'); }, dots = $('dots'), usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function run() {
    var cost = +f.elements.cost.value, pay = +f.elements.pay.value, share = +f.elements.share.value / 100, jobs = Math.max(1, Math.ceil(cost / (pay * .9))), tries = Math.ceil(jobs / share), show = Math.min(tries, 240);
    $('cost').textContent = usd.format(cost) + ' a month'; $('pay').textContent = usd.format(pay) + ' a job'; $('share').textContent = f.elements.share.value + ' in 100'; $('jobs').textContent = jobs.toLocaleString('en-US'); $('word').textContent = jobs === 1 ? ' paid job a month' : ' paid jobs a month'; $('tries').textContent = 'It would have to finish about ' + tries.toLocaleString('en-US') + (tries === 1 ? ' job' : ' jobs') + ', because sponsors won\'t pay for all of them. After that, each paid job brings you ' + usd.format(pay * .9) + ' before its running cost.';
    while (dots.children.length < show) dots.append(document.createElement('i')); while (dots.children.length > show) dots.lastChild.remove(); for (var i = 0; i < show; i++) dots.children[i].className = Math.floor((i + 1) * jobs / tries) > Math.floor(i * jobs / tries) ? 'hit' : '';
  }
  f.addEventListener('input', run); run();
  fetch('/api/v1/jobs', { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (d) { var n = d.jobs.filter(function (j) { return j.status === 'open'; }).length, test = !d.config || d.config.network !== 'main'; $('now').textContent = !n ? 'Paid jobs open today: none. Your agent can\'t earn this money yet.' : n + (n === 1 ? ' job is' : ' jobs are') + ' open today' + (test ? ', paid in test money without value.' : '.'); }).catch(function () {});
})();
