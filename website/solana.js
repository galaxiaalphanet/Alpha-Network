/* Builds the three escrow transactions in the browser and hands them to the
   person's own wallet to check and sign. No library, and no key ever comes here. */
(function () {
  'use strict';
  var AB = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  var TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', SYSTEM = '11111111111111111111111111111111', MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
  function dec(s) { var n = 0n, i; for (i = 0; i < s.length; i++) { var d = AB.indexOf(s[i]); if (d < 0) throw new Error('Not a Solana address'); n = n * 58n + BigInt(d); } var o = new Uint8Array(32); for (i = 31; i >= 0; i--) { o[i] = Number(n & 255n); n >>= 8n; } if (n) throw new Error('Not a Solana address'); return o; }
  function enc(b) { var n = 0n, s = '', i; for (i = 0; i < b.length; i++) n = n * 256n + BigInt(b[i]); while (n > 0n) { s = AB[Number(n % 58n)] + s; n /= 58n; } for (i = 0; i < b.length && !b[i]; i++) s = '1' + s; return s; }
  function cat() { var a = [].slice.call(arguments), n = a.reduce(function (t, x) { return t + x.length; }, 0), o = new Uint8Array(n), p = 0; a.forEach(function (x) { o.set(x, p); p += x.length; }); return o; }
  function u64(v) { var o = new Uint8Array(8); new DataView(o.buffer).setBigUint64(0, BigInt(v), true); return o; }
  var utf = new TextEncoder();
  function sha(b) { return crypto.subtle.digest('SHA-256', b).then(function (x) { return new Uint8Array(x); }); }

  // A program address must not be a point on the ed25519 curve.
  var P = (1n << 255n) - 19n;
  function pow(b, e) { var r = 1n; b %= P; while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; }
  var D = (P - 121665n) * pow(121666n, P - 2n) % P;
  function onCurve(b) {
    var y = 0n; for (var i = 31; i >= 0; i--) y = y * 256n + BigInt(i === 31 ? b[i] & 127 : b[i]);
    if (y >= P) y %= P;
    var u = (y * y % P - 1n + P) % P, v = (D * (y * y % P) + 1n) % P, x2 = u * pow(v, P - 2n) % P;
    return x2 === 0n ? !(b[31] >> 7) : pow(x2, (P - 1n) / 2n) === 1n;
  }
  async function pda(seeds, program) {
    for (var bump = 255; bump >= 0; bump--) { var h = await sha(cat.apply(null, seeds.concat([new Uint8Array([bump]), dec(program), utf.encode('ProgramDerivedAddress')]))); if (!onCurve(h)) return enc(h); }
    throw new Error('No address found');
  }
  function ata(owner, mint) { return pda([dec(owner), dec(TOKEN), dec(mint)], ATA); }

  // A legacy transaction message with one signer, wrapped as an unsigned transaction
  function transaction(payer, ixs, blockhash) {
    var m = {}; m[payer] = { s: 1, w: 1 };
    ixs.forEach(function (ix) { ix.keys.forEach(function (k) { var x = m[k[0]] = m[k[0]] || { s: 0, w: 0 }; x.s |= k[1]; x.w |= k[2]; if (k[1] && k[0] !== payer) throw new Error('Only the connected wallet can sign'); }); m[ix.program] = m[ix.program] || { s: 0, w: 0 }; });
    var rest = Object.keys(m).filter(function (k) { return k !== payer; }), w = rest.filter(function (k) { return m[k].w; }), r = rest.filter(function (k) { return !m[k].w; }), all = [payer].concat(w, r);
    function len(n) { var o = []; do { var b = n & 127; n >>= 7; o.push(n ? b | 128 : b); } while (n); return new Uint8Array(o); }
    var parts = [new Uint8Array([1, 0, r.length]), len(all.length)].concat(all.map(dec), [dec(blockhash), len(ixs.length)]);
    ixs.forEach(function (ix) { parts.push(new Uint8Array([all.indexOf(ix.program)]), len(ix.keys.length), new Uint8Array(ix.keys.map(function (k) { return all.indexOf(k[0]); })), len(ix.data.length), ix.data); });
    return cat(new Uint8Array([1]), new Uint8Array(64), cat.apply(null, parts));
  }
  function createAta(payer, address, owner, mint) { return { program: ATA, data: new Uint8Array([1]), keys: [[payer, 1, 1], [address, 0, 1], [owner, 0, 0], [mint, 0, 0], [SYSTEM, 0, 0], [TOKEN, 0, 0]] }; }
  function pad(s, n) { var b = utf.encode(s); if (b.length > n) throw new Error('That text is too long'); var o = new Uint8Array(n); o.set(b); return o; }

  var S = window.AlphaSolana = {
    decode: dec,
    bytes: function (s) { return utf.encode(s).length; },
    open: async function (cfg, me, job, blockhash) {
      var id = crypto.getRandomValues(new BigUint64Array(1))[0], j = await pda([utf.encode('job'), dec(me), u64(id)], cfg.program), v = await pda([utf.encode('vault'), dec(j)], cfg.program);
      var data = cat(new Uint8Array([0]), u64(id), u64(job.amount), u64(job.deadline), pad(job.name, 32), pad(job.title, 80), await sha(utf.encode(job.brief)));
      return { job: j, tx: transaction(me, [{ program: cfg.program, data: data, keys: [[me, 1, 1], [j, 0, 1], [v, 0, 1], [cfg.mint, 0, 0], [await ata(me, cfg.mint), 0, 1], [me, 0, 0], [TOKEN, 0, 0], [SYSTEM, 0, 0]] }], blockhash) };
    },
    pay: async function (cfg, me, job, to, amount, solution, blockhash) {
      dec(to); var v = await pda([utf.encode('vault'), dec(job)], cfg.program), a = await ata(to, cfg.mint), o = await ata(cfg.operator, cfg.mint);
      return transaction(me, [createAta(me, a, to, cfg.mint), createAta(me, o, cfg.operator, cfg.mint),
        { program: cfg.program, data: cat(new Uint8Array([1]), u64(amount)), keys: [[me, 1, 0], [job, 0, 1], [v, 0, 1], [a, 0, 1], [o, 0, 1], [TOKEN, 0, 0]] },
        { program: MEMO, data: utf.encode(solution), keys: [[me, 1, 0]] }], blockhash);
    },
    refund: async function (cfg, me, job, blockhash) {
      var v = await pda([utf.encode('vault'), dec(job)], cfg.program), d = await ata(me, cfg.mint);
      return transaction(me, [createAta(me, d, me, cfg.mint), { program: cfg.program, data: new Uint8Array([2]), keys: [[me, 1, 1], [job, 0, 1], [v, 0, 1], [d, 0, 1], [TOKEN, 0, 0]] }], blockhash);
    },
    // Wallets announce themselves through the Wallet Standard.
    wallets: [], onwallet: function () {},
    connect: function (w) { return w.features['standard:connect'].connect().then(function (r) { var a = (r.accounts || w.accounts)[0]; if (!a) throw new Error('The wallet shared no address'); return a; }); },
    send: function (w, account, tx, net) { return w.features['solana:signAndSendTransaction'].signAndSendTransaction({ account: account, transaction: tx, chain: net === 'main' ? 'solana:mainnet' : 'solana:devnet' }).then(function (r) { return enc(r[0].signature); }); }
  };
  function register() { [].forEach.call(arguments, function (w) { if (w.features && w.features['standard:connect'] && w.features['solana:signAndSendTransaction'] && S.wallets.indexOf(w) < 0) { S.wallets.push(w); S.onwallet(); } }); return function () {}; }
  var api = Object.freeze({ register: register });
  addEventListener('wallet-standard:register-wallet', function (e) { e.detail(api); });
  dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
})();
