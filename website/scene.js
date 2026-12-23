/* The moving sculpture behind the first three screens. 64 glass plates, one per
   character of the newest block's hash. Scrolling rearranges the same plates:
   a tower (the block), eight orbits (the missions), a double helix (work and
   its reviewers), a planet with one light per real agent. Plain WebGL2, no libraries. */
window.startScene = function (canvas) {
  'use strict';
  var story = document.getElementById('story');
  var api = { show: function () {}, highlight: function () {}, stop: function () {} };
  if (!canvas) return api;
  var gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
  if (!gl) { canvas.hidden = true; return api; }
  var N = 64, SEG = 80, AGENTS = 36, TAIL = 11, MAX = N + AGENTS * TAIL, still = matchMedia('(prefers-reduced-motion: reduce)');
  var solo = canvas.hasAttribute('data-solo'), right = canvas.getAttribute('data-solo') === 'right'; // the explorer shows only the tower

  var VS = `#version 300 es
  layout(location=0) in vec4 aPos; layout(location=1) in vec3 aNor;
  layout(location=2) in vec4 iPos; layout(location=3) in vec4 iQ; layout(location=4) in vec2 iEx;
  uniform mat4 uVP; uniform vec3 uEye; uniform float uThick;
  out vec3 vN, vV; out float vRim, vH, vGlow, vSide;
  vec3 rot(vec3 v, vec4 q){ return v+2.*cross(q.xyz, cross(q.xyz,v)+q.w*v); }
  void main(){
    vec3 l=vec3(aPos.x*iPos.w,(aPos.y-.5)*uThick*(.55+.45*iPos.w),aPos.z*iPos.w);
    vec3 p=rot(l,iQ)+iPos.xyz; vN=rot(aNor,iQ); vV=uEye-p; vRim=aPos.w; vH=iEx.x; vGlow=iEx.y; vSide=1.-abs(aNor.y);
    gl_Position=uVP*vec4(p,1.);
  }`;
  var FS = `#version 300 es
  precision highp float;
  in vec3 vN, vV; in float vRim, vH, vGlow, vSide; uniform float uLight, uTime; out vec4 o;
  vec3 film(float d){
    vec3 a=vec3(.30,.88,.80), b=vec3(.42,.36,1.), c=vec3(1.,.38,.64), e=vec3(1.,.74,.40);
    d=fract(d)*4.; float t=smoothstep(0.,1.,fract(d));
    return d<1.?mix(a,b,t):d<2.?mix(b,c,t):d<3.?mix(c,e,t):mix(e,a,t);
  }
  // Two studio soft boxes and a strip light, reflected in the glass.
  float studio(vec3 r){
    float k=smoothstep(.55,.62,r.y)*smoothstep(.55,.35,abs(r.x+.15));
    k+=.7*smoothstep(.72,.80,-r.x)*smoothstep(.7,.3,abs(r.y));
    return k+.9*smoothstep(.05,.0,abs(r.y-.18+.25*r.x))*smoothstep(.1,.6,r.z);
  }
  void main(){
    vec3 n=normalize(vN), v=normalize(vV); if(dot(n,v)<0.) n=-n;
    float ndv=max(dot(n,v),0.), fres=.04+.96*pow(1.-ndv,3.);
    vec3 l=normalize(vec3(-.5,.8,.45)); float dif=max(dot(n,l),0.);
    float rim=smoothstep(.84,1.,vRim), refl=studio(reflect(-v,n));
    vec3 c=film(.40*ndv+.62*vH+.20*vRim+.012*uTime);
    float a=mix(.05+.10*fres,.62,vSide)+rim*.26*(1.-vSide);
    vec3 col=c*(.38+.7*dif+.55*fres+.35*rim)+refl*(.05+.55*fres)*mix(vec3(1.),c,.35);
    a+=refl*(.05+.4*fres);
    if(uLight>.5){ col=c*c*(.46+.5*dif)+refl*.35*fres; a=a*1.45; }
    col=mix(col,vec3(uLight>.5?.08:1.25),vGlow*.75); a=clamp(mix(a,1.,vGlow*.8),0.,1.);
    o=vec4(col*a,a);
  }`;
  var QS = '#version 300 es\nout vec2 u; void main(){ vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); u=p; gl_Position=vec4(p*2.-1.,0,1); }';
  var BLUR = `#version 300 es
  precision highp float; in vec2 u; uniform sampler2D t; uniform vec2 d; uniform float cut; out vec4 o;
  vec3 s(vec2 p){ vec3 c=texture(t,p).rgb; return cut>0.?c*smoothstep(cut,1.1,max(c.r,max(c.g,c.b))):c; }
  void main(){ vec3 c=s(u)*.227; c+=(s(u+d*1.385)+s(u-d*1.385))*.316; c+=(s(u+d*3.231)+s(u-d*3.231))*.0703; o=vec4(c,1.); }`;
  var MIX = `#version 300 es
  precision highp float; in vec2 u; uniform sampler2D t, b; uniform float k; out vec4 o;
  void main(){ vec4 c=texture(t,u); vec3 g=texture(b,u).rgb*k; o=vec4(c.rgb+g, clamp(c.a+max(g.r,max(g.g,g.b)),0.,1.)); }`;
  function prog(v, f) {
    var p = gl.createProgram();
    [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]].forEach(function (x) {
      var s = gl.createShader(x[0]); gl.shaderSource(s, x[1]); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s);
    });
    gl.linkProgram(p); p.u = {};
    for (var i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { var a = gl.getActiveUniform(p, i); p.u[a.name] = gl.getUniformLocation(p, a.name); }
    return p;
  }
  var main = prog(VS, FS), blur = prog(QS, BLUR), mix = prog(QS, MIX);

  // Plate: a softly three-cornered disc
  function outline(i) { var a = i / SEG * Math.PI * 2, r = 1 / (1 + 0.16 * Math.cos(3 * a) + 0.03 * Math.cos(6 * a)); return [Math.cos(a) * r, Math.sin(a) * r]; }
  var V = [];
  function push(p, k, y, w, n) { V.push(p[0] * k, y, p[1] * k, w, n[0], n[1], n[2]); }
  for (var i = 0; i < SEG; i++) {
    var a = outline(i), b = outline(i + 1), dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), sn = [dz / L, 0, -dx / L];
    [[1, [0, 1, 0]], [0, [0, -1, 0]]].forEach(function (f) {
      var y = f[0], n = f[1], tri = [[a, 0, 0], [b, .84, .84], [a, .84, .84], [a, .84, .84], [b, .84, .84], [b, 1, 1], [a, .84, .84], [b, 1, 1], [a, 1, 1]];
      if (!y) for (var q = 0; q < 9; q += 3) { var tmp = tri[q + 1]; tri[q + 1] = tri[q + 2]; tri[q + 2] = tmp; }
      tri.forEach(function (t) { push(t[0], t[1], y, t[2], n); });
    });
    push(a, 1, 0, 1, sn); push(a, 1, 1, 1, sn); push(b, 1, 1, 1, sn); push(a, 1, 0, 1, sn); push(b, 1, 1, 1, sn); push(b, 1, 0, 1, sn);
  }
  var COUNT = V.length / 7, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16);
  var inst = new Float32Array(MAX * 10); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
  [[2, 4, 0], [3, 4, 16], [4, 2, 32]].forEach(function (x) { gl.enableVertexAttribArray(x[0]); gl.vertexAttribPointer(x[0], x[1], gl.FLOAT, false, 40, x[2]); gl.vertexAttribDivisor(x[0], 1); });
  var empty = gl.createVertexArray();

  // The hash sets how wide each plate is and how far it turns.
  function arr() { return new Float32Array(N); }
  var R = arr(), T = arr(), vR = arr(), vT = arr(), tR = arr(), tT = arr(), nR = arr(), nT = arr(), glow = arr(), due = arr(), lit = -1, first = true;
  api.show = function (hash) {
    if (!/^[0-9a-f]{16,}$/i.test(hash)) return;
    var d = [], turn = 0, i, now = performance.now() / 1000, snap = still.matches;
    for (i = 0; i < N; i++) d.push(parseInt(hash[i % hash.length], 16));
    for (i = 0; i < N; i++) { nR[i] = .42 + (d[i] * 2 + d[Math.max(0, i - 1)] + d[Math.min(N - 1, i + 1)]) / 60 * .98; turn += (d[i] - 7.5) * .034 + .035; nT[i] = turn; }
    for (i = 0; i < N; i++) {
      due[i] = first || snap ? 0 : now + i * .012;
      if (first || snap) { tR[i] = nR[i]; tT[i] = nT[i]; R[i] = snap ? nR[i] : .02; T[i] = snap ? nT[i] : nT[i] - 2.6; vR[i] = vT[i] = 0; }
    }
    first = false; wake();
  };
  api.highlight = function (i) { lit = i; wake(); };

  // Small maths
  function qa(x, y, z, a) { var s = Math.sin(a / 2); return [x * s, y * s, z * s, Math.cos(a / 2)]; }
  function qm(a, b) { return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]]; }
  function qr(v, q) { var x = q[0], y = q[1], z = q[2], w = q[3], a = y * v[2] - z * v[1] + w * v[0], b = z * v[0] - x * v[2] + w * v[1], c = x * v[1] - y * v[0] + w * v[2]; return [v[0] + 2 * (y * c - z * b), v[1] + 2 * (z * a - x * c), v[2] + 2 * (x * b - y * a)]; }
  function ql(a, b, t) { var s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1, o = [0, 0, 0, 0], l = 0; for (var i = 0; i < 4; i++) { o[i] = a[i] * (1 - t) + b[i] * s * t; l += o[i] * o[i]; } l = Math.sqrt(l) || 1; return [o[0] / l, o[1] / l, o[2] / l, o[3] / l]; }
  function ss(a, b, x) { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function mul(a, b) { var o = new Float32Array(16); for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) for (var k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; }

  var crew = []; // agents to show: a stable seed from the address, and whether it is busy
  api.agents = function (list) { crew = list.slice(0, AGENTS); wake(); };

  var forms = [
    function tower(i, t) { return { p: [0, (31.5 - i) * .094, 0], q: qa(0, 1, 0, T[i]), s: R[i] }; },
    function orbits(i, t) {
      var ring = i >> 3, slot = i & 7, r = .85 + ring * .30, a = slot * Math.PI / 4 + ring * .55 + t * (.42 - ring * .035);
      var tilt = qm(qa(0, 0, 1, .30 + (ring - 3.5) * .16), qa(1, 0, 0, (ring - 3.5) * .20));
      return { p: qr([Math.cos(a) * r, 0, Math.sin(a) * r], tilt), q: qm(qm(tilt, qa(0, 1, 0, -a)), qa(1, 0, 0, Math.PI / 2 - .35)), s: (.13 + ring * .016) * (.7 + R[i] * .45) };
    },
    function helix(i, t) {
      var pair = i >> 1, side = i & 1, y = (15.5 - pair) * .205, a = pair * .36 + side * Math.PI;
      return { p: [Math.cos(a) * 1.02, y, Math.sin(a) * 1.02], q: qm(qa(0, 1, 0, -a), qa(0, 0, 1, side ? .42 : -.42)), s: .24 + R[i] * .26 };
    },
    function planet(i, t) {
      var y = 1 - (i + .5) / 32, r = Math.sqrt(1 - y * y), a = i * 2.39996 + t * .12, n = [Math.cos(a) * r, y, Math.sin(a) * r], q = [n[2], 0, -n[0], 1 + n[1]], l = Math.hypot(q[0], q[2], q[3]) || 1;
      return { p: [n[0] * 1.62, n[1] * 1.62, n[2] * 1.62], q: [q[0] / l, 0, q[2] / l, q[3] / l], s: .27 + R[i] * .13 };
    }
  ];

  var W = 0, H = 0, fb = {}, px = 0, py = 0, sx = 0, sy = 0, sp = 0, seen = true, raf = 0, last = 0, clock = 0, stopped = false;
  function tex(w, h) { var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(function (x) { gl.texParameteri(gl.TEXTURE_2D, x[0], x[1]); });
    var f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t: t, f: f, w: w, h: h }; }
  function free(x) { if (x) { gl.deleteFramebuffer(x.f); if (x.t) gl.deleteTexture(x.t); if (x.r) gl.deleteRenderbuffer(x.r); } }
  function size() {
    var q = Math.min(devicePixelRatio || 1, 1.75), w = Math.round(canvas.clientWidth * q), h = Math.round(canvas.clientHeight * q);
    if (!w || !h || (w === W && h === H)) return;
    canvas.width = W = w; canvas.height = H = h; free(fb.ms); free(fb.full); free(fb.a); free(fb.b);
    var r = gl.createRenderbuffer(), f = gl.createFramebuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, r);
    fb.ms = { f: f, r: r }; fb.full = tex(w, h); fb.a = tex(Math.max(1, w >> 2), Math.max(1, h >> 2)); fb.b = tex(fb.a.w, fb.a.h);
  }
  function light() { return document.documentElement.dataset.theme === 'light'; }
  function quad(p, target, src, w, h) { gl.useProgram(p); gl.bindFramebuffer(gl.FRAMEBUFFER, target); gl.viewport(0, 0, w, h); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform1i(p.u.t, 0); }

  function frame(ms) {
    raf = 0; if (stopped) return; size(); if (!W) return;
    var now = ms / 1000, dt = Math.min(.033, last ? Math.max(0, now - last) : .016), calm = still.matches; last = now; if (!calm) clock += dt;
    for (var i = 0; i < N; i++) {
      if (due[i] && now >= due[i]) { tR[i] = nR[i]; tT[i] = nT[i]; due[i] = 0; }
      vR[i] += ((tR[i] - R[i]) * 46 - vR[i] * 8.5) * dt; R[i] += vR[i] * dt; vT[i] += ((tT[i] - T[i]) * 34 - vT[i] * 7.5) * dt; T[i] += vT[i] * dt;
      glow[i] += ((i === lit ? 1 : 0) - glow[i]) * Math.min(1, dt * 14);
    }
    var where = 0; if (!solo && story) story.querySelectorAll('.panel').forEach(function (p) { where += Math.min(1, Math.max(0, 1 - p.getBoundingClientRect().top / (innerHeight * .8))); });
    sp += (where - sp) * (calm ? 1 : Math.min(1, dt * 7));
    sx += (px - sx) * .05; sy += (py - sy) * .05;
    var from = Math.min(forms.length - 2, Math.floor(sp)), f = sp - from, wide = W / H > 1, mid = Math.sin(ss(.1, .9, f) * Math.PI);
    var spin = qm(qa(1, 0, 0, .43 + sy * .12), qa(0, 1, 0, (calm ? .6 : clock * .13) + sx * .5 + sp * 1.4));
    var D = wide ? 8.9 : 9.6, eye = [0, 0, D], list = [];
    for (i = 0; i < N; i++) {
      var A = forms[from](i, clock), o = A;
      if (f > .001) {
        var lag = i / N * .35, k = ss(.12 + lag, .55 + lag, f), B = forms[from + 1](i, clock), burst = Math.sin(k * Math.PI) * .7, ang = i * 2.4;
        o = { p: [lerp(A.p[0], B.p[0], k) + Math.cos(ang) * burst, lerp(A.p[1], B.p[1], k), lerp(A.p[2], B.p[2], k) + Math.sin(ang) * burst], q: ql(A.q, B.q, k), s: lerp(A.s, B.s, k) };
      }
      var p = qr(o.p, spin); list.push([p[2], p, qm(spin, o.q), o.s, i]);
    }
    var out = ss(2.55, 3, sp);
    if (out > 0) crew.forEach(function (g) {
      var tilt = qm(qa(0, 0, 1, g.seed * 6.283), qa(1, 0, 0, .35 + ((g.seed * 7919) % 1) * 1.1)), r = 1.98 + ((g.seed * 104729) % 1) * .42, v = (g.busy ? .55 : .2) * (g.seed > .5 ? 1 : -1);
      for (var k = 0; k < TAIL; k++) {
        var a = g.seed * 40 + clock * v - k * .055 * Math.sign(v), q = qm(spin, tilt);
        list.push([0, qr([Math.cos(a) * r * out, 0, Math.sin(a) * r * out], q), q, (k ? .036 * (1 - k / TAIL) : g.busy ? .075 : .055) * out, (g.seed * 64) | 0, k ? .1 : g.busy ? .6 : .3]);
      }
    });
    list.forEach(function (x) { x[0] = x[1][2]; });
    list.sort(function (a, b) { return a[0] - b[0]; }); // far to near, for the transparency
    for (i = 0; i < list.length; i++) { var x = list[i], j = i * 10; inst[j] = x[1][0]; inst[j + 1] = x[1][1]; inst[j + 2] = x[1][2]; inst[j + 3] = x[3]; inst[j + 4] = x[2][0]; inst[j + 5] = x[2][1]; inst[j + 6] = x[2][2]; inst[j + 7] = x[2][3]; inst[j + 8] = x[4] / N; inst[j + 9] = x[5] === undefined ? glow[x[4]] : x[5]; }
    gl.bindVertexArray(vao); gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst);
    var asp = W / H, F = 1 / Math.tan(.42), lean = (solo ? -.1 : wide ? -.24 : -.3) * (1 - ss(.3, 1, sp)), c = Math.cos(lean), s = Math.sin(lean);
    var ox = solo ? (right && wide ? .46 : 0) : wide ? .42 : 0, oy = solo ? (right && !wide ? .26 : right ? -.06 : 0) : wide ? -.05 : .23, z = solo ? (wide ? (right ? .92 : 1) : right ? .5 : .8) : wide ? 1 : Math.min(.66, asp * 1.15), g = (1 - mid * .10) * z;
    var P = new Float32Array([F / asp * g, 0, 0, 0, 0, F * g, 0, 0, 0, 0, -1.002, -1, 0, 0, -.2, 0]);
    var S = new Float32Array([c, s * asp, 0, 0, -s / asp, c, 0, 0, 0, 0, 1, 0, ox, oy, 0, 1]);
    var view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -D, 1]), lt = light();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb.ms.f); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.enable(gl.CULL_FACE); gl.useProgram(main);
    gl.uniformMatrix4fv(main.u.uVP, false, mul(S, mul(P, view))); gl.uniform3fv(main.u.uEye, eye); gl.uniform1f(main.u.uThick, .055); gl.uniform1f(main.u.uLight, lt ? 1 : 0); gl.uniform1f(main.u.uTime, clock);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, COUNT, list.length);
    gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.bindVertexArray(empty);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb.ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.full.f); gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (!lt) for (i = 0; i < 4; i++) {
      var dst = i % 2 ? fb.a : fb.b, src = i === 0 ? fb.full : i % 2 ? fb.b : fb.a, m = i < 2 ? 1 : 2.6;
      quad(blur, dst.f, src.t, dst.w, dst.h); gl.uniform2f(blur.u.d, i % 2 ? 0 : m / dst.w, i % 2 ? m / dst.h : 0); gl.uniform1f(blur.u.cut, i ? 0 : .5); gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    quad(mix, null, fb.full.t, W, H); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, fb.a.t); gl.uniform1i(mix.u.b, 1); gl.uniform1f(mix.u.k, lt ? 0 : .34); gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (seen && !document.hidden && (!calm || Math.abs(where - sp) > .001)) wake();
  }
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }
  addEventListener('pointermove', function (e) { px = e.clientX / innerWidth * 2 - 1; py = e.clientY / innerHeight * 2 - 1; }, { passive: true });
  addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake);
  api.stop = function () { stopped = true; var x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); };
  document.addEventListener('visibilitychange', function () { last = 0; wake(); }); document.addEventListener('themechange', wake);
  new IntersectionObserver(function (e) { seen = e[0].isIntersecting; if (seen) { last = 0; wake(); } }).observe(canvas);
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); canvas.hidden = true; });
  return api;
};
window.Tower = window.startScene(document.getElementById('scene'));
