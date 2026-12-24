/* The Oracle: a small theatre that shows how work moves through the network.
   Real agents appear as creatures decided by their own address. Stand-ins fill
   the queue and are labelled as stand-ins. Everything is built from code. */
import * as T from './vendor/three.js';

const V = (x, y, z) => new T.Vector3(x, y, z), TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), lerp = (a, b, t) => a + (b - a) * t;
const ease = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const back = x => { x = clamp(x) - 1; return 1 + 2.7 * x * x * x + 1.7 * x * x; };
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

/* ── Who is who ─────────────────────────────────────────────────────────── */
export const SPECIES = ['cat', 'fox', 'bear', 'bunny', 'frog', 'owl', 'axolotl', 'octopus', 'dragon', 'penguin', 'robot', 'mushroom'];
export const TRADES = ['wizard', 'builder', 'chef', 'detective', 'astronaut', 'DJ', 'gardener', 'professor', 'hero', 'explorer', 'magician', 'skater'];
const FIRST = ['Mo', 'Pi', 'Zu', 'No', 'Ka', 'Lu', 'Bi', 'To', 'Ri', 'Fe', 'Yo', 'Mi', 'Du', 'Ne', 'Ta', 'Wo'], LAST = ['chi', 'po', 'ri', 'bbles', 'lo', 'zu', 'nko', 'ffin', 'sha', 'dle', 'mbi', 'xi', 'too', 'nny', 'vo', 'ggo'];
const COATS = { // main, light, accent
  cat: [['#ffb25e', '#fff1dc', '#e8803a'], ['#8d86b8', '#efeafc', '#5f578f'], ['#f5efe6', '#ffffff', '#f08aa8']],
  fox: [['#ff7a45', '#fff0e2', '#5a2b2b'], ['#7fd4e8', '#f1fdff', '#23566b'], ['#f4a9c8', '#fff4fa', '#7a3358']],
  bear: [['#a9754f', '#ecd2b2', '#7a4f33'], ['#f4f2fb', '#ffffff', '#b8b2d6'], ['#6f7fd8', '#d6dcff', '#4653a8']],
  bunny: [['#f7dfe8', '#ffffff', '#ff9dbd'], ['#c9b8f2', '#f5f0ff', '#8f76d6'], ['#d9c3a5', '#fff6e8', '#f0a58f']],
  frog: [['#69cf7a', '#e6ffd6', '#2f8f57'], ['#4fc9c0', '#e0fffa', '#1e7f83'], ['#ffcf57', '#fff7d9', '#e08a2f']],
  owl: [['#8a6bd1', '#efe5ff', '#ffb84d'], ['#4b7bb5', '#e6f2ff', '#ffb84d'], ['#c98f5a', '#fff0da', '#ff9d3c']],
  axolotl: [['#ffb3cf', '#ffeaf3', '#ff5f96'], ['#b7a6ff', '#f1ecff', '#ff7ac0'], ['#8fe3d3', '#ecfffa', '#ff8a7a']],
  octopus: [['#ff7f8f', '#ffd9d6', '#d94f77'], ['#7f8cff', '#dde1ff', '#5057d6'], ['#ffa35c', '#ffe6cc', '#e0713a']],
  dragon: [['#5fcf9b', '#f3ffd9', '#ffc24d'], ['#e2586b', '#ffe3cc', '#ffc24d'], ['#6f8dff', '#e6edff', '#ffd36b']],
  penguin: [['#3d4a78', '#ffffff', '#ffa63d'], ['#5b4a8a', '#ffffff', '#ff9d5c'], ['#2f6f86', '#ffffff', '#ffb84d']],
  robot: [['#dfe3f2', '#8fa0d8', '#7be0d0'], ['#ffd166', '#a86f2a', '#7be0d0'], ['#f28fb1', '#8f4a72', '#ffe08a']],
  mushroom: [['#ff5f6e', '#fff3e4', '#ffffff'], ['#8f7bff', '#f8f0ff', '#ffe9a8'], ['#ffa64d', '#fff5e6', '#ffffff']]
};
export function identity(address) {
  let h = 2166136261 >>> 0; const roll = n => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h % n; };
  for (let i = 0; i < address.length; i++) h = Math.imul(h ^ address.charCodeAt(i), 16777619) >>> 0;
  h = h || 1; for (let i = 0; i < 5; i++) roll(2);
  const species = SPECIES[roll(12)], trade = TRADES[roll(12)], coat = roll(3), name = FIRST[roll(16)] + LAST[roll(16)];
  return { address, species, trade, coat, name, title: name + ', ' + species + ' ' + trade };
}

/* ── Modelling kit: many simple shapes baked into one mesh ─────────────────── */
const SPH = new T.SphereGeometry(1, 24, 16), MID = new T.SphereGeometry(1, 32, 22), FINE = new T.SphereGeometry(1, 48, 32), DOT = new T.SphereGeometry(1, 10, 7), CYL = new T.CylinderGeometry(1, 1, 1, 24), CONE = new T.ConeGeometry(1, 1, 22), BOX = new T.BoxGeometry(1, 1, 1);
const tor = (r, t, arc = TAU, seg = 34) => new T.TorusGeometry(r, t, 7, seg > 8 ? Math.ceil(seg * .7) : seg, arc), cap = (r, l) => new T.CapsuleGeometry(r, l, 5, 12);
const dome = (part = .5) => new T.SphereGeometry(1, 24, 10, 0, TAU, 0, Math.PI * part);
function loft(pts, radii, seg = 14) { seg = Math.min(seg, 12); // a tube whose thickness changes, for hats, tails and snouts
  const curve = new T.CatmullRomCurve3(pts), n = 16, pos = [], idx = [], fr = curve.computeFrenetFrames(n), p = V(), rad = t => { const x = t * (radii.length - 1), i = Math.min(radii.length - 2, x | 0); return lerp(radii[i], radii[i + 1], ease(x - i)); };
  for (let i = 0; i <= n; i++) { curve.getPointAt(i / n, p); const r = rad(i / n); for (let j = 0; j <= seg; j++) { const a = j / seg * TAU, N = fr.normals[i], B = fr.binormals[i]; pos.push(p.x + (N.x * Math.cos(a) + B.x * Math.sin(a)) * r, p.y + (N.y * Math.cos(a) + B.y * Math.sin(a)) * r, p.z + (N.z * Math.cos(a) + B.z * Math.sin(a)) * r); } }
  for (let i = 0; i < n; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(pos), 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function plate(depth = .1, bevel = .04) { // the network's own shape: a softly three-cornered disc
  const s = new T.Shape(); for (let i = 0; i <= 48; i++) { const a = i / 48 * TAU, r = 1 / (1 + .16 * Math.cos(3 * a) + .03 * Math.cos(6 * a)); i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(r, 0); }
  const g = new T.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 1 }); g.translate(0, 0, -depth / 2); g.rotateX(-Math.PI / 2); return g;
}
const PLATE = plate();
const _m = new T.Matrix4(), _n = new T.Matrix3(), _q = new T.Quaternion(), _e = new T.Euler(), _v = V(), _c = new T.Color();
class Kit {
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(g, color, x = 0, y = 0, z = 0, sx = 1, sy = sx, sz = sx, rx = 0, ry = 0, rz = 0) {
    if (g.index) g = g.toNonIndexed(); _m.compose(V(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), V(sx, sy, sz)); _n.getNormalMatrix(_m); _c.set(color);
    const P = g.attributes.position, N = g.attributes.normal; for (let i = 0; i < P.count; i++) { _v.fromBufferAttribute(P, i).applyMatrix4(_m); this.p.push(_v.x, _v.y, _v.z); _v.fromBufferAttribute(N, i).applyMatrix3(_n).normalize(); this.n.push(_v.x, _v.y, _v.z); this.c.push(_c.r, _c.g, _c.b); } return this;
  }
  mesh(mat, shadow = true) {
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(this.p), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(this.n), 3)); g.setAttribute('color', new T.BufferAttribute(new Float32Array(this.c), 3));
    const m = new T.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = shadow; return m;
  }
}
const M = {
  toy: new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .5, clearcoat: .55, clearcoatRoughness: .32, envMapIntensity: .9 }),
  tree: new T.MeshStandardMaterial({ vertexColors: true, roughness: .3 }),
  eye: new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .08, clearcoat: 1 }),
  glow: new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  gold: new T.MeshPhysicalMaterial({ vertexColors: true, roughness: .3, metalness: .72, envMapIntensity: 1.3 }),
  bubble: new T.MeshPhysicalMaterial({ color: '#dff6ff', roughness: .03, transparent: true, opacity: .13, clearcoat: 1, envMapIntensity: 1.6, depthWrite: false })
};
function film(d) { const k = ['#4de0cc', '#6b5cff', '#ff61a3', '#ffbd66', '#4de0cc']; d = ((d % 1) + 1) % 1 * 4; return new T.Color(k[d | 0]).lerp(_c.set(k[(d | 0) + 1]), ease(d % 1)); }

/* ── Creatures ─────────────────────────────────────────────────────────────── */
const INK = '#1b1426', BLUSH = '#ff9fae';
export class Creature {
  constructor(id, judge) {
    this.id = id; this.root = new T.Group(); this.pose = new T.Group(); this.root.add(this.pose);
    const coat = COATS[id.species][id.coat], [main, light, accent] = coat, B = new Kit(), H = new Kit(), AL = new Kit(), AR = new Kit(), F = new Kit(), s = id.species;
    let eye = { x: .155, y: .33, z: .345, r: .062 }, top = .7, arm = main, foot = main, ears = true;
    // Bodies
    if (s === 'robot') { B.add(SPH, main, 0, .36, 0, .27, .27, .22).add(CYL, light, 0, .36, .2, .1, .05, .1, Math.PI / 2).add(CYL, accent, 0, .36, .22, .06, .05, .06, Math.PI / 2).add(CYL, light, 0, .6, 0, .09, .1, .09); arm = light; foot = light; }
    else if (s === 'octopus') { for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + .39, c = Math.cos(a), z = Math.sin(a); B.add(loft([V(c * .1, .5, z * .1), V(c * .25, .24, z * .24), V(c * .33, .07, z * .32), V(c * .47, .07, z * .45), V(c * .53, .15, z * .5)], [.13, .11, .085, .06, .025], 12), i % 2 ? main : accent); } B.add(SPH, main, 0, .46, 0, .24, .2, .22); foot = null; }
    else B.add(MID, main, 0, .36, 0, .275, .3, .245).add(MID, light, 0, .35, .07, .2, .235, .205);
    // Heads and details
    const ball = (sx = .43, sy = .375, sz = .385) => H.add(SPH, main, 0, .32, 0, sx, sy, sz), smile = (y = .2, z = .395, r = .045) => H.add(tor(r, .011, Math.PI, 12), INK, 0, y, z, 1, 1, 1, .15, 0, Math.PI), cheeks = (x = .265, y = .225, z = .29) => { for (const k of [-1, 1]) H.add(DOT, BLUSH, k * x, y, z, .055, .035, .03, 0, k * .7); };
    const pair = f => { f(-1); f(1); };
    if (s === 'cat') { ball(); pair(k => H.add(CONE, main, k * .24, .69, 0, .14, .25, .09, 0, 0, -k * .28).add(CONE, BLUSH, k * .238, .68, .035, .085, .17, .06, 0, 0, -k * .28).add(DOT, light, k * .05, .215, .355, .07, .055, .06)); H.add(DOT, '#ff7f9c', 0, .262, .405, .032, .024, .02); H.add(DOT, accent, 0, .665, .1, .035, .03, .13).add(DOT, accent, .09, .645, .1, .026, .03, .1).add(DOT, accent, -.09, .645, .1, .026, .03, .1); cheeks(); B.add(loft([V(0, .2, -.2), V(.14, .2, -.42), V(.3, .42, -.44), V(.24, .62, -.4)], [.06, .06, .055, .05], 12), accent); }
    if (s === 'fox') { ball(.44, .36, .37); pair(k => H.add(CONE, main, k * .26, .7, 0, .16, .32, .1, 0, 0, -k * .3).add(CONE, accent, k * .292, .79, 0, .088, .17, .056, 0, 0, -k * .3).add(CONE, light, k * .255, .68, .04, .09, .2, .06, 0, 0, -k * .3).add(SPH, light, k * .2, .21, .15, .2, .15, .22)); H.add(SPH, light, 0, .22, .33, .1, .075, .13).add(DOT, INK, 0, .25, .455, .036, .028, .028); smile(.165, .425, .032); B.add(loft([V(0, .18, -.2), V(.12, .2, -.45), V(.28, .42, -.6), V(.3, .72, -.58)], [.07, .15, .18, .1]), main).add(SPH, light, .305, .76, -.575, .11, .15, .11); foot = arm = accent; }
    if (s === 'bear') { ball(.44, .385, .38); pair(k => H.add(SPH, main, k * .31, .62, 0, .125, .125, .08).add(SPH, light, k * .31, .62, .04, .075, .075, .055)); H.add(SPH, light, 0, .215, .32, .14, .105, .11).add(DOT, INK, 0, .265, .425, .045, .032, .028); smile(.185, .425, .034); cheeks(.29); B.add(SPH, main, 0, .26, -.25, .075); }
    if (s === 'bunny') { ball(.41, .37, .37); H.add(cap(.08, .34), main, -.14, .87, 0, 1, 1, .72, -.1, 0, .12).add(cap(.047, .28), accent, -.14, .87, .04, 1, 1, .5, -.1, 0, .12).add(loft([V(.13, .62, 0), V(.17, .86, 0), V(.26, 1.02, .04), V(.38, .93, .1)], [.075, .085, .08, .05], 14), main); H.add(DOT, light, -.045, .2, .35, .06, .05, .05).add(DOT, light, .045, .2, .35, .06, .05, .05).add(DOT, accent, 0, .25, .395, .03, .022, .02).add(BOX, '#fff', 0, .145, .375, .045, .05, .015); cheeks(); B.add(SPH, light, 0, .26, -.26, .1); top = .68; }
    if (s === 'frog') { H.add(SPH, main, 0, .28, 0, .47, .3, .37); pair(k => H.add(SPH, main, k * .23, .53, .1, .145)); H.add(tor(.2, .013, Math.PI, 26), accent, 0, .285, .33, 1.15, .62, 1, .35, 0, Math.PI).add(SPH, light, 0, .14, .1, .33, .13, .25); cheeks(.33, .2, .24); eye = { x: .235, y: .55, z: .215, r: .07 }; foot = accent; top = .56; }
    if (s === 'owl') { ball(.42, .39, .36); pair(k => H.add(MID, light, k * .155, .33, .2, .175, .185, .18).add(CONE, main, k * .27, .7, .02, .085, .22, .07, 0, 0, -k * .5)); H.add(CONE, accent, 0, .24, .4, .05, .13, .06, Math.PI * .82); for (let i = 0; i < 5; i++) B.add(DOT, main, (i % 3 - 1) * .09 + (i > 2 ? .045 : 0), .42 - (i > 2 ? .1 : 0), .235, .03, .022, .02); eye = { x: .155, y: .34, z: .36, r: .078 }; foot = accent; }
    if (s === 'axolotl') { H.add(SPH, main, 0, .3, 0, .48, .335, .36); pair(k => { for (let i = 0; i < 3; i++) { const a = .75 - i * .62; H.add(loft([V(k * .38, .33 + i * -.03 + .05, -.08), V(k * (.55 + .03 * Math.cos(a)), .4 + a * .2, -.12), V(k * .7, .44 + a * .36, -.1)], [.05, .06, .03], 12), accent); for (let j = 0; j < 3; j++) H.add(DOT, accent, k * (.52 + j * .075), .395 + a * (.13 + j * .1), -.075, .032); } }); smile(.215, .355, .07); cheeks(.31, .22, .26); eye = { x: .25, y: .34, z: .285, r: .048 }; B.add(loft([V(0, .22, -.18), V(0, .2, -.42), V(0, .3, -.62)], [.1, .1, .03], 14), main).add(SPH, accent, 0, .31, -.42, .03, .12, .2); top = .62; }
    if (s === 'octopus') { H.add(SPH, main, 0, .38, -.02, .45, .44, .42); for (const [x, y, z, r] of [[.24, .7, .1, .06], [.32, .6, .06, .035], [-.27, .72, .02, .05]]) H.add(DOT, light, x, y, z, r, r * .7, r); H.add(tor(.045, .02, TAU, 16), accent, 0, .2, .395, 1, 1, .8); cheeks(.28, .23, .3); eye = { x: .165, y: .34, z: .375, r: .068 }; top = .79; }
    if (s === 'dragon') { ball(.42, .36, .37); H.add(SPH, main, 0, .24, .3, .2, .13, .17).add(SPH, light, 0, .18, .3, .17, .08, .155); pair(k => H.add(loft([V(k * .18, .6, -.05), V(k * .25, .78, -.1), V(k * .22, .92, -.02)], [.06, .045, .012], 12), accent).add(DOT, INK, k * .06, .29, .455, .016).add(CONE, main, k * .42, .42, -.04, .08, .2, .05, 0, 0, -k * 1.25)); for (let i = 0; i < 3; i++) H.add(CONE, accent, 0, .69 - i * .1, -.1 - i * .12, .05, .14, .07, -.5 - i * .5); pair(k => B.add(SPH, accent, k * .32, .52, -.2, .17, .12, .025, 0, k * .5, k * .6)); B.add(loft([V(0, .2, -.18), V(.08, .12, -.42), V(.25, .18, -.6), V(.32, .34, -.6)], [.12, .09, .05, .02], 14), main).add(CONE, accent, .33, .42, -.6, .07, .13, .03); cheeks(.3, .24, .27); }
    if (s === 'penguin') { ball(.41, .38, .37); pair(k => H.add(MID, light, k * .13, .31, .13, .175, .2, .255)); H.add(SPH, light, 0, .19, .14, .22, .14, .24).add(CONE, accent, 0, .25, .42, .055, .13, .045, Math.PI / 2); cheeks(.24, .215, .31); foot = accent; H.add(loft([V(0, .67, 0), V(.03, .78, -.02), V(.1, .8, -.05)], [.03, .025, .008], 10), main); }
    if (s === 'robot') { H.add(FINE, main, 0, .33, 0, .43, .34, .35).add(FINE, '#17132b', 0, .33, .13, .335, .225, .25).add(CYL, light, 0, .7, 0, .02, .16, .02).add(DOT, accent, 0, .8, 0, .055); pair(k => H.add(CYL, light, k * .43, .33, 0, .1, .07, .1, 0, 0, Math.PI / 2)); eye = { x: .13, y: .35, z: .358, r: .055, glow: accent }; }
    if (s === 'mushroom') { H.add(SPH, light, 0, .27, 0, .34, .3, .31).add(dome(.52), main, 0, .4, 0, .56, .42, .54).add(SPH, light, 0, .41, 0, .52, .06, .5); for (const [a, h, r] of [[.5, .55, .09], [1.9, .62, .07], [1.25, .78, .06], [3.3, .6, .1], [4.4, .7, .075], [5.4, .6, .07]]) { const q = Math.sqrt(Math.max(0, 1 - ((h - .4) / .42) ** 2)); H.add(DOT, accent, Math.cos(a) * .55 * q, h, Math.sin(a) * .53 * q, r, r * .75, r); } smile(.17, .295); cheeks(.2, .185, .24); eye = { x: .12, y: .25, z: .285, r: .05 }; foot = arm = light; top = .8; }
    // Eyes
    this.eyes = new T.Group(); for (const k of [-1, 1]) { const E = new Kit(); if (eye.glow) E.add(cap(.6, .7), eye.glow, 0, 0, 0, eye.r, eye.r, eye.r * .4); else E.add(SPH, INK, 0, 0, 0, eye.r, eye.r * 1.18, eye.r * .55).add(DOT, '#ffffff', eye.r * .3, eye.r * .45, eye.r * .43, eye.r * .32).add(DOT, '#cdbcff', -eye.r * .3, -eye.r * .5, eye.r * .43, eye.r * .16); const e = E.mesh(eye.glow ? M.glow : M.eye, false); e.position.set(k * eye.x, eye.y, eye.z); e.rotation.y = k * .22; this.eyes.add(e); }
    // Limbs
    if (s === 'penguin' || s === 'owl') { AL.add(SPH, main, -.03, -.13, 0, .055, .18, .11); AR.add(SPH, main, .03, -.13, 0, .055, .18, .11); }
    else { AL.add(cap(.062, .12), arm, 0, -.1, 0); AR.add(cap(.062, .12), arm, 0, -.1, 0); }
    // Clothes
    const t = id.trade, bubble = t === 'astronaut' && !judge; const scarf = c => { B.add(tor(.185, .06), c, 0, .6, 0, 1, 1, 1, Math.PI / 2).add(cap(.05, .16), c, .12, .47, .22, 1, 1, .5, .15, 0, .2); };
    if (!judge) {
      if (t === 'wizard') H.add(CYL, '#5b3fd1', 0, top, 0, .36, .03, .36).add(loft([V(0, top, 0), V(0, top + .26, 0), V(.08, top + .5, -.03), V(.22, top + .58, -.02)], [.24, .17, .08, .015]), '#5b3fd1').add(tor(.225, .026), '#ffcf5a', 0, top + .045, 0, 1, 1, 1, Math.PI / 2).add(DOT, '#ffcf5a', .23, top + .58, -.02, .05).add(PLATE, '#ffcf5a', .02, top + .24, .175, .055, .1, .055, Math.PI / 2 - .3);
      if (t === 'builder') H.add(dome(), '#ffc02e', 0, top - .08, 0, .33, .27, .33).add(CYL, '#ffc02e', 0, top - .07, .05, .36, .03, .4).add(BOX, '#fff3cc', 0, top + .1, 0, .07, .2, .5);
      if (t === 'chef') { H.add(CYL, '#ffffff', 0, top + .05, 0, .2, .18, .2); for (let i = 0; i < 6; i++) H.add(SPH, '#ffffff', Math.cos(i * 1.047) * .14, top + .22, Math.sin(i * 1.047) * .14, .14, .12, .14); B.add(tor(.18, .035), '#ff5f6e', 0, .6, 0, 1, 1, 1, Math.PI / 2).add(CONE, '#ff5f6e', 0, .52, .215, .07, .13, .03, Math.PI); }
      if (t === 'detective') { H.add(dome(), '#a87b4f', 0, top - .08, 0, .3, .24, .3).add(SPH, '#8a6240', 0, top - .06, .28, .19, .025, .14, .2).add(SPH, '#8a6240', 0, top - .06, -.28, .19, .025, .14, -.2).add(DOT, '#8a6240', 0, top + .165, 0, .035); AR.add(tor(.085, .016), '#ffcf5a', 0, -.32, .09, 1, 1, 1, 0, .5).add(CYL, '#8a6240', 0, -.2, .05, .014, .1, .014); }
      if (t === 'DJ') { H.add(tor(.45, .035, Math.PI), '#2b2440', 0, .32, 0); for (const k of [-1, 1]) H.add(CYL, '#ff61a3', k * .44, .3, 0, .13, .09, .13, 0, 0, Math.PI / 2).add(CYL, '#2b2440', k * .49, .3, 0, .09, .04, .09, 0, 0, Math.PI / 2); }
      if (t === 'gardener') { H.add(CYL, '#f0cd84', 0, top - .02, 0, .44, .03, .44).add(dome(), '#f0cd84', 0, top - .01, 0, .24, .2, .24).add(tor(.235, .028), '#4bb07c', 0, top + .025, 0, 1, 1, 1, Math.PI / 2); for (let i = 0; i < 5; i++) H.add(DOT, '#ff8fb6', .2 + Math.cos(i * 1.257) * .045, top + .07 + Math.sin(i * 1.257) * .045, .16, .032); H.add(DOT, '#ffd84d', .21, top + .07, .185, .026); }
      if (t === 'professor') { H.add(BOX, '#2b2440', 0, top + .1, 0, .5, .025, .5, 0, .6).add(CYL, '#2b2440', 0, top + .02, 0, .2, .14, .2).add(CYL, '#ffcf5a', .22, top + .02, .16, .012, .18, .012).add(DOT, '#ffcf5a', .22, top - .08, .16, .03); for (const k of [-1, 1]) H.add(tor(eye.r * 1.75, .013, TAU, 26), '#ffcf5a', k * eye.x, eye.y, eye.z + .035, 1, 1, 1, 0, k * .22); H.add(CYL, '#ffcf5a', 0, eye.y, eye.z + .05, .01, Math.max(.02, eye.x * 2 - eye.r * 3.4), .01, 0, 0, Math.PI / 2); }
      if (t === 'hero') { B.add(tor(.185, .04), '#ff4f6d', 0, .6, 0, 1, 1, 1, Math.PI / 2).add(loft([V(0, .6, -.17), V(0, .36, -.3), V(0, .1, -.42)], [.17, .26, .33]), '#ff4f6d', 0, 0, .1, 1, 1, 1); H.add(PLATE, '#ffcf5a', 0, top - .04, .22, .07, .2, .07, Math.PI / 2 - .7); }
      if (t === 'explorer') { B.add(SPH, '#d9824a', 0, .42, -.3, .2, .23, .13).add(SPH, '#b9663a', 0, .32, -.41, .12, .09, .06).add(CYL, '#4bb07c', 0, .67, -.28, .07, .36, .07, 0, 0, Math.PI / 2); H.add(dome(), '#4bb07c', 0, top - .08, 0, .3, .2, .3).add(SPH, '#3c9468', 0, top - .06, .28, .2, .022, .16, .15); }
      if (t === 'magician') { H.add(CYL, '#2b2440', 0, top + .01, 0, .32, .028, .32).add(CYL, '#2b2440', 0, top + .18, 0, .2, .34, .2).add(CYL, '#ff61a3', 0, top + .07, 0, .206, .07, .206); for (const k of [-1, 1]) B.add(CONE, '#ff61a3', k * .07, .57, .25, .06, .12, .035, 0, 0, k * Math.PI / 2); B.add(DOT, '#ff61a3', 0, .57, .26, .03); }
      if (t === 'skater') { H.add(dome(), '#7be0d0', 0, top - .12, 0, .345, .27, .335).add(tor(.335, .045), '#ffffff', 0, top - .11, 0, 1, 1, 1, Math.PI / 2).add(SPH, '#ffffff', 0, top + .18, 0, .08); scarf('#6b5cff'); }
      if (t === 'astronaut') { B.add(tor(.24, .05), '#ffffff', 0, .6, 0, 1, 1, 1, Math.PI / 2).add(BOX, '#e6e9f7', 0, .4, -.3, .3, .32, .14).add(CYL, '#ff61a3', -.08, .22, -.3, .05, .06, .05).add(CYL, '#ff61a3', .08, .22, -.3, .05, .06, .05).add(PLATE, '#ffbd66', .1, .44, .225, .04, .1, .04, Math.PI / 2); }
    } else { H.add(tor(.362, .072, TAU, 48), '#5b3fd1', 0, eye.y, 0, 1.03, .93, 1.7, Math.PI / 2).add(cap(.05, .18), '#5b3fd1', .1, eye.y - .1, -.43, 1, 1, .4, -.3, 0, .5).add(cap(.05, .18), '#5b3fd1', -.06, eye.y - .13, -.44, 1, 1, .4, -.3, 0, -.3); B.add(tor(.2, .05), '#ffffff', 0, .6, 0, 1, 1, 1, Math.PI / 2); this.eyes.visible = false; }
    if (foot) for (const k of [-1, 1]) F.add(SPH, foot, k * .135, .055, .05, .095, .06, .13);
    this.body = B.mesh(M.toy); this.headMesh = H.mesh(M.toy); this.feet = foot ? F.mesh(M.toy) : new T.Group();
    this.head = new T.Group(); this.head.position.y = .57; this.head.add(this.headMesh, this.eyes); if (bubble) { const b = new T.Mesh(SPH, M.bubble); b.scale.setScalar(.62); b.position.y = .4; b.renderOrder = 3; this.head.add(b); }
    this.armL = new T.Group(); this.armR = new T.Group(); this.armL.position.set(-.255, .5, .03); this.armR.position.set(.255, .5, .03); this.armL.add(AL.mesh(M.toy)); this.armR.add(AR.mesh(M.toy));
    this.pose.add(this.body, this.feet, this.head, this.armL, this.armR); this.height = .57 + Math.max(top + .1, .8, s === 'bunny' ? 1.05 : s === 'dragon' ? .95 : 0); if (!judge) this.height = Math.max(this.height, .57 + top + ({ wizard: .64, chef: .36, magician: .38, astronaut: .3, skater: .26 }[t] || 0));
    if (judge) { this.paddles = [true, false].map(ok => { const P = new Kit(); P.add(CYL, '#e9d9b8', 0, -.36, 0, .022, .26, .022).add(CYL, ok ? '#35c08e' : '#f0567a', 0, -.62, 0, .19, .035, .19, Math.PI / 2); if (ok) P.add(loft([V(.095, -.63, .02), V(.03, -.56, .02), V(.022, -.556, .02), V(-.095, -.7, .02)], [.022, .022, .022, .022], 10), '#fff'); else P.add(BOX, '#fff', 0, -.62, .03, .045, .21, .02, 0, 0, .785).add(BOX, '#fff', 0, -.62, .03, .045, .21, .02, 0, 0, -.785); const m = P.mesh(M.toy); m.scale.setScalar(1.25); m.visible = false; this.armR.add(m); return m; }); }
    // Moods, moved towards each frame
    this.o = Math.random() * 100; this.k = { walk: 0, think: 0, joy: 0, sad: 0, up: 0, carry: 0 }; this.want = { ...this.k }; this.turn = 0; this.tilt = 0; this.hopT = 9; this.dead = false;
  }
  hop() { this.hopT = 0; }
  update(dt, time) {
    const k = this.k, w = this.want, t = time + this.o; for (const n in k) k[n] = damp(k[n], w[n], 9, dt); this.hopT += dt;
    const step = Math.sin(t * 10), lift = Math.abs(step) * .13 * k.walk + Math.abs(Math.sin(t * 6.4)) * .34 * k.joy + (this.hopT < .5 ? Math.sin(this.hopT / .5 * Math.PI) * .3 : 0), breath = Math.sin(t * 2.2) * .012, press = clamp(.1 - lift, 0, .1) * (k.walk * .5 + k.joy * .9);
    this.pose.position.y = lift; this.pose.scale.set(1 + press - breath * .5, 1 - press * 1.3 + breath + lift * .12, 1 + press - breath * .5); this.pose.rotation.z = step * .07 * k.walk; this.pose.rotation.x = .1 * k.walk + .1 * k.sad;
    const look = Math.sin(t * .7) * Math.sin(t * .31) * .4; this.head.rotation.set(.03 * Math.sin(t * 1.7) - .2 * k.think + .42 * k.sad - .15 * k.joy, damp(this.head.rotation.y, this.turn + look * (1 - k.think) * .7, 6, dt), .24 * k.think * Math.sin(t * 1.1) + this.tilt + .1 * k.joy * Math.sin(t * 12));
    const sw = step * .6 * k.walk; this.armL.rotation.set(-sw - 1.25 * k.carry, 0, -.32 - 2.3 * k.joy + .1 * k.sad); this.armR.rotation.set(sw - 1.25 * k.carry - 2.1 * k.think - .1 * Math.sin(t * 7) * k.think, .0, .32 + 2.3 * k.joy + 2.55 * k.up - .55 * k.think);
    const b = (t * .37 + Math.sin(t * .13)) % 1; this.eyes.scale.y = 1; for (const e of this.eyes.children) e.scale.y = damp(e.scale.y, b > .965 ? .08 : k.joy > .5 ? .55 : 1, 30, dt);
  }
  dispose() { this.root.traverse(m => { if (m.geometry && ![SPH, PLATE].includes(m.geometry)) m.geometry.dispose(); }); this.root.removeFromParent(); }
}

/* ── The Oracle ────────────────────────────────────────────────────────────── */
class Oracle {
  constructor() {
    this.root = new T.Group(); this.float = new T.Group(); this.root.add(this.float); this.plates = [];
    for (let i = 0; i < 13; i++) { const u = i / 12, m = new T.Mesh(PLATE, new T.MeshPhysicalMaterial({ roughness: .16, clearcoat: 1, clearcoatRoughness: .1, transparent: true, opacity: .8, envMapIntensity: 1.3 })); const r = lerp(.98, .36, Math.pow(u, .72)); m.scale.set(r, .62, r); m.position.y = .38 + u * 1.5; m.castShadow = true; m.renderOrder = 1; this.plates.push(m); this.float.add(m); }
    const H = new Kit(), L = '#f3f0ff'; H.add(FINE, L, 0, 0, 0, .56, .5, .5).add(FINE, '#17122a', 0, 0, .19, .45, .31, .35); this.head = new T.Group(); this.head.position.y = 2.36; this.head.add(H.mesh(M.toy)); this.float.add(this.head);
    this.face = new T.Group(); this.open = new T.Group(); this.happy = new T.Group(); for (const k of [-1, 1]) { const a = new Kit().add(cap(.062, .09), '#8ff5e4').mesh(M.glow, false), b = new Kit().add(tor(.075, .025, Math.PI, 18), '#8ff5e4').mesh(M.glow, false); a.position.set(k * .165, .04, .512); b.position.set(k * .165, .0, .512); a.rotation.y = b.rotation.y = k * .3; this.open.add(a); this.happy.add(b); } this.face.add(this.open, this.happy); this.head.add(this.face);
    this.hands = [-1, 1].map(k => { const g = new T.Group(), a = new Kit().add(SPH, L, 0, 0, 0, .15, .17, .13).add(SPH, L, -k * .12, .05, .03, .06, .09, .06, 0, 0, k * .7), b = new Kit().add(SPH, '#e0364f', 0, 0, 0, .165, .185, .145).add(SPH, '#e0364f', -k * .13, .05, .03, .07, .1, .07, 0, 0, k * .7).add(tor(.115, .06), '#ffffff', 0, -.18, 0, 1, 1, 1, Math.PI / 2); g.plain = a.mesh(M.toy); g.warm = b.mesh(M.toy); g.add(g.plain, g.warm); this.float.add(g); return g; });
    // Everyday look: a crown of plates and a thin halo
    this.crown = new T.Group(); for (let i = 0; i < 7; i++) { const m = new T.Mesh(PLATE, new T.MeshPhysicalMaterial({ color: film(i / 7), emissive: film(i / 7), emissiveIntensity: .35, roughness: .15, clearcoat: 1 })), a = i / 7 * TAU; m.position.set(Math.cos(a) * .47, i % 2 ? .06 : 0, Math.sin(a) * .47); m.scale.set(.1, .4, .1); m.rotation.set(Math.PI / 2, 0, 0); m.rotation.order = 'YXZ'; m.rotation.y = -a + Math.PI / 2; m.castShadow = true; this.crown.add(m); } this.crown.add(new Kit().add(tor(.47, .012, TAU, 64), '#ffcf5a', 0, -.1, 0, 1, 1, 1, Math.PI / 2).mesh(M.gold)); this.crown.position.y = .62; this.gem = new Kit().add(PLATE, '#8ff5e4', 0, .37, .39, .06, .3, .06, Math.PI / 2 - .7).mesh(M.glow, false); this.head.add(this.crown, this.gem);
    // Holiday look: hat, beard and belt
    this.santa = new T.Group(); const S = new Kit(), red = '#e0364f', fur = '#ffffff'; S.add(loft([V(0, .3, -.02), V(0, .62, -.04), V(.16, .92, -.05), V(.44, .98, 0), V(.6, .74, .06)], [.46, .37, .24, .13, .05], 28), red); for (let i = 0; i < 22; i++) { const a = i / 22 * TAU; S.add(DOT, fur, Math.cos(a) * .475, .3 + Math.sin(a) * .035, Math.sin(a) * .44, .115 + (i % 3) * .008); } S.add(SPH, fur, .62, .66, .07, .13);
    const curl = (x, y, z, r) => S.add(DOT, fur, x, y, z, r, r * .95, r * .85); for (let i = 0; i < 9; i++) { const u = i / 8 * 2 - 1; curl(u * .44, -.16 - .13 * (1 - u * u), .32 + .17 * (1 - u * u), .135); } for (let i = 0; i < 7; i++) { const u = i / 6 * 2 - 1; curl(u * .33, -.36 - .1 * (1 - u * u), .33 + .13 * (1 - u * u), .14); } for (let i = 0; i < 4; i++) { const u = i / 3 * 2 - 1; curl(u * .19, -.56, .36, .125); } curl(0, -.69, .36, .1); for (const k of [-1, 1]) S.add(SPH, fur, k * .11, -.175, .56, .135, .06, .065, 0, 0, k * .32).add(SPH, fur, k * .175, .175, .505, .085, .03, .035, 0, k * .3, -k * .25); S.add(DOT, '#ff8f7a', 0, -.115, .585, .058); this.santa.add(S.mesh(M.toy)); this.head.add(this.santa);
    this.belt = new Kit().add(tor(.66, .07, TAU, 60), '#241a2e', 0, 1.0, 0, 1, 1, .8, Math.PI / 2).add(tor(.105, .032, TAU, 4), '#ffcf5a', 0, 1.0, .7, 1.25, 1.05, 1, 0, 0, Math.PI / 4).mesh(M.toy); this.trim = new Kit(); for (let i = 0; i < 30; i++) { const a = i / 30 * TAU, r = 1 / (1 + .16 * Math.cos(3 * a) + .03 * Math.cos(6 * a)); this.trim.add(DOT, fur, Math.cos(a) * r, .36, -Math.sin(a) * r, .12); } this.trim = this.trim.mesh(M.toy); this.float.add(this.belt, this.trim);
    this.look = V(-1, 0, 1); this.lean = 0; this.cheer = 0; this.no = 0; this.give = 0; this.wantCheer = this.wantNo = this.wantGive = 0;
  }
  dress(holiday) {
    this.holiday = holiday; this.santa.visible = this.belt.visible = this.trim.visible = holiday; this.crown.visible = this.gem.visible = !holiday; for (const h of this.hands) { h.warm.visible = holiday; h.plain.visible = !holiday; }
    this.plates.forEach((m, i) => { const u = i / 12, c = holiday ? new T.Color('#c92a45').lerp(new T.Color('#ff6272'), u) : film(.03 + u * .8); m.material.color.copy(c); m.material.emissive.copy(c); m.material.emissiveIntensity = holiday ? .12 : .3; m.material.opacity = holiday ? .94 : .72; });
  }
  update(dt, t) {
    this.cheer = damp(this.cheer, this.wantCheer, 7, dt); this.no = damp(this.no, this.wantNo, 7, dt); this.give = damp(this.give, this.wantGive, 7, dt);
    this.float.position.y = .1 + Math.sin(t * 1.3) * .06 + this.cheer * .08; this.plates.forEach((m, i) => { m.rotation.y = Math.sin(t * .5 - i * .28) * .5 + i * .07; m.position.x = Math.sin(t * 1.1 - i * .35) * .03 * (1 - i / 14); });
    if (this.trim.visible) { this.trim.rotation.y = this.plates[0].rotation.y; this.trim.position.x = this.plates[0].position.x; }
    const yaw = Math.atan2(this.look.x, this.look.z), pitch = Math.atan2(this.head.position.y - this.look.y, Math.hypot(this.look.x, this.look.z)); this.head.rotation.y = damp(this.head.rotation.y, clamp(yaw * .5, -.5, .5) + Math.sin(t * 9) * .3 * this.no, 5, dt); this.head.rotation.x = damp(this.head.rotation.x, clamp(pitch * .55, -.1, .5) - .2 * this.cheer, 5, dt); this.head.rotation.z = Math.sin(t * 1.1) * .04 + Math.sin(t * 8) * .06 * this.cheer;
    const blink = (t * .29) % 1 > .97; this.open.visible = this.cheer < .5; this.happy.visible = !this.open.visible; this.open.scale.y = blink ? .12 : 1; this.crown.rotation.y = t * .5; this.crown.position.y = .66 + Math.sin(t * 1.7) * .03;
    this.hands.forEach((h, i) => { const k = i ? 1 : -1, g = i ? 0 : this.give; h.position.set(k * (.98 + .12 * this.cheer) - .35 * g, 1.42 + Math.sin(t * 1.6 + i) * .06 + this.cheer * (1.05 + .1 * Math.sin(t * 10 + i * 2)) + .12 * g, .42 + .62 * g); h.rotation.set(-.5 * g, 0, -k * (.35 + .5 * this.cheer)); });
  }
}

/* ── Light, shared by the theatre and the portraits ────────────────────────── */
function environment(renderer) {
  const s = new T.Scene(), box = (c, i, x, y, z, a, b, d) => { const m = new T.Mesh(BOX, new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(i) })); m.position.set(x, y, z); m.scale.set(a, b, d); s.add(m); };
  const room = new T.Mesh(BOX, new T.MeshBasicMaterial({ color: '#4a4263', side: T.BackSide })); room.scale.set(24, 16, 24); s.add(room);
  box('#ffffff', 9, -4, 7.5, 3, 7, .2, 4); box('#7be0d0', 5, -11, 2, 0, .2, 6, 8); box('#ff7ab0', 5, 11, 2, -2, .2, 7, 6); box('#8f7bff', 5, 0, 3, -11, 12, 5, .2); box('#ffd9a0', 4, 3, 1, 11, 7, 4, .2);
  const g = new T.PMREMGenerator(renderer), e = g.fromScene(s, .035).texture; g.dispose(); return e;
}
function lights(scene, size) {
  scene.add(new T.HemisphereLight('#cfc6ff', '#3a2a4a', 1.1)); const key = new T.DirectionalLight('#fff1dd', 2.5); key.position.set(-4, 7.5, 6); key.castShadow = true; key.shadow.mapSize.set(size, size); const c = key.shadow.camera; c.left = -7; c.right = 7; c.top = 6; c.bottom = -4; c.far = 22; key.shadow.bias = -.0006; key.shadow.normalBias = .025; key.shadow.radius = 5; scene.add(key);
  const rim = new T.DirectionalLight('#8f9bff', 2.2); rim.position.set(5, 4, -6); scene.add(rim); const sea = new T.DirectionalLight('#7be0d0', 1); sea.position.set(-7, 2, -3); scene.add(sea); return key;
}
function makeRenderer(canvas, keep) { const r = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!keep }); r.toneMapping = T.NeutralToneMapping; r.toneMappingExposure = 1.02; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap; return r; }
function glowTexture() { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,255,255,.5)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new T.CanvasTexture(c); }
export const isHoliday = (d = new Date()) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
const isLight = () => document.documentElement.dataset.theme === 'light';

/* ── The theatre ───────────────────────────────────────────────────────────── */
const LENGTH = { ask: 3, think: 3.2, answer: 1.5, review: 3, reward: 3.4, refuse: 2.8, home: 2.6 };
const STANDINS = ['stand-in:sunrise', 'stand-in:harbor', 'stand-in:pepper', 'stand-in:walnut', 'stand-in:comet', 'stand-in:maple', 'stand-in:ember', 'stand-in:tulip', 'stand-in:pebble', 'stand-in:willow', 'stand-in:mango', 'stand-in:cloud', 'stand-in:ginger', 'stand-in:nimbus', 'stand-in:clover', 'stand-in:biscuit'];
export class Theatre {
  constructor(box, opts = {}) {
    this.box = box; this.on = opts.on || (() => {}); this.canvas = document.createElement('canvas'); this.canvas.setAttribute('aria-hidden', 'true'); this.ui = document.createElement('div'); this.ui.className = 'o-ui'; box.append(this.canvas, this.ui);
    this.bubble = document.createElement('p'); this.bubble.className = 'o-bubble'; this.ui.append(this.bubble);
    this.r = makeRenderer(this.canvas); this.scene = new T.Scene(); this.scene.environment = environment(this.r); this.key = lights(this.scene, innerWidth < 700 ? 1024 : 2048); this.cam = new T.PerspectiveCamera(30, 1, .1, 60); this.time = 0; this.pointer = new T.Vector2(); this.sway = new T.Vector2(); this.ratio = Math.min(devicePixelRatio || 1, 1.75);
    this.problems = opts.problems || ['Catch cancer while it can still be cured']; this.pi = 0; this.real = []; this.served = 0; this.turnNo = 0; this.line = []; this.leaving = []; this.floats = [];
    this.oracle = new Oracle(); this.scene.add(this.oracle.root); this.build(); this.layout(true); this.setHoliday(opts.holiday === undefined ? isHoliday() : opts.holiday);
    for (let i = 0; i < 6; i++) this.join(i); this.begin('ask');
    this.watch();
  }
  build() {
    const s = this.scene, ground = new T.Mesh(new T.CircleGeometry(16, 48), new T.ShadowMaterial({ opacity: .42 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; s.add(ground);
    const glass = (c, o = .5, e = .12) => new T.MeshPhysicalMaterial({ color: c, emissive: c, emissiveIntensity: e, roughness: .2, clearcoat: 1, transparent: true, opacity: o });
    this.dais = new T.Mesh(PLATE, glass('#6b5cff', .5)); this.dais.scale.set(1.45, .9, 1.45); this.dais.receiveShadow = true; this.podium = new T.Mesh(PLATE, glass('#7be0d0', .7, .4)); this.podium.scale.set(.52, .7, .52); this.podium.receiveShadow = true; s.add(this.dais, this.podium);
    this.stones = Array.from({ length: 6 }, (_, i) => { const m = new T.Mesh(PLATE, glass(film(.3 + i * .09), .42)); m.scale.set(.42, .35, .42); m.rotation.y = i * 1.1; m.receiveShadow = true; s.add(m); return m; });
    this.judges = ['judge:one', 'judge:two'].map((a, i) => { const id = identity(a); id.species = ['bear', 'cat'][i]; id.coat = i; const c = new Creature(id, true); s.add(c.root); return c; }); this.bench = this.judges.map(() => { const m = new T.Mesh(PLATE, glass('#ff61a3', .5)); m.scale.set(.5, 1.6, .5); m.receiveShadow = true; s.add(m); return m; });
    // Thinking marks, the card, and the answer
    this.q = new T.Group(); const Q = new Kit().add(loft([V(-.11, .06, 0), V(-.1, .16, 0), V(0, .215, 0), V(.105, .15, 0), V(.085, .05, 0), V(0, -.02, 0), V(0, -.09, 0)], [.036, .036, .036, .036, .036, .036, .036], 14), '#ffd27a').add(DOT, '#ffd27a', 0, -.18, 0, .045).add(DOT, '#ffd27a', -.112, .055, 0, .036).add(DOT, '#ffd27a', 0, -.09, 0, .036); this.q.add(Q.mesh(M.glow, false)); this.idea = new Kit().add(loft([V(0, .2, 0), V(0, .1, 0), V(0, -.05, 0)], [.05, .045, .025], 14), '#8ff5e4').add(DOT, '#8ff5e4', 0, .2, 0, .05).add(DOT, '#8ff5e4', 0, -.05, 0, .025).add(DOT, '#8ff5e4', 0, -.15, 0, .045).mesh(M.glow, false); this.idea.visible = false; this.q.visible = false; s.add(this.q, this.idea);
    const card = new Kit().add(BOX, '#fffaf0', 0, 0, 0, .3, .38, .02).add(BOX, '#6b5cff', 0, .13, .012, .22, .035, .005).add(BOX, '#c9c0e6', 0, .06, .012, .22, .02, .005).add(BOX, '#c9c0e6', 0, .01, .012, .22, .02, .005).add(BOX, '#c9c0e6', -.03, -.04, .012, .16, .02, .005).add(PLATE, '#ff61a3', .07, -.12, .012, .035, .06, .035, Math.PI / 2); this.card = card.mesh(M.toy); this.card.visible = false; s.add(this.card);
    const tex = glowTexture(); this.sprite = (c, size, o = 1) => { const p = new T.Sprite(new T.SpriteMaterial({ map: tex, color: c, transparent: true, opacity: o, blending: T.AdditiveBlending, depthWrite: false })); p.scale.setScalar(size); return p; };
    this.orbs = [0, 1].map(() => { const g = new T.Group(), k = new Kit().add(SPH, '#d9fff8', 0, 0, 0, .075).mesh(M.glow, false); g.add(k, this.sprite('#7be0d0', .8, .8)); g.visible = false; s.add(g); return g; });
    this.halo = this.sprite('#8f7bff', 5, .3); this.halo.position.set(0, 1.55, -1.6); this.oracle.root.add(this.halo);
    // Coins
    const C = new Kit().add(CYL, '#ffb52e', 0, 0, 0, .12, .03, .12).add(tor(.115, .018, TAU, 30), '#ffd873', 0, 0, 0, 1, 1, 1, Math.PI / 2).add(PLATE, '#ffe39a', 0, 0, 0, .055, .32, .055); this.N = 46; const cm = C.mesh(M.gold); this.coins = new T.InstancedMesh(cm.geometry, M.gold, this.N); this.coins.castShadow = true; this.coins.frustumCulled = false; this.coins.visible = false; s.add(this.coins); this.coinSeed = Array.from({ length: this.N }, (_, i) => ({ d: i * .024 + Math.random() * .05, a: i * 2.4, r: .32 + Math.random() * .55, h: 1 + Math.random() * .9, s: Math.random() * 9, k: i % 2 }));
    // Winter set
    this.winter = new T.Group(); this.everyday = new T.Group(); s.add(this.winter, this.everyday);
    this.trees = [[-3.5, -2.6, 1.15], [-1.9, -3.4, .85], [3.6, -2.3, 1.25], [5.2, -1.5, .8], [-5.2, -1.6, .8]].map(([x, z, k]) => { const g = new T.Group(), body = new Kit(), lit = new Kit().add(PLATE, '#ffd27a', 0, 1.83, 0, .1, .5, .1, Math.PI / 2); for (let i = 0; i < 8; i++) { const r = lerp(.72, .1, i / 7.4); body.add(PLATE, new T.Color('#1f8f73').lerp(new T.Color('#8ff0cf'), i / 8), 0, .22 + i * .2, 0, r, .6, r, 0, i * .55); } for (let i = 0; i < 9; i++) { const u = i / 9, a = i * 2.1, r = lerp(.72, .16, u); lit.add(DOT, ['#ff61a3', '#ffbd66', '#8ff5e4'][i % 3], Math.cos(a) * r, .26 + u * 1.35, Math.sin(a) * r, .045); } const star = this.sprite('#ffd27a', .9, .9); star.position.y = 1.85; g.add(body.mesh(M.tree), lit.mesh(M.glow, false), star); g.position.set(x, 0, z); g.scale.setScalar(k); this.winter.add(g); return g; });
    this.gifts = new T.Group(); [['#ff61a3', '#fff', 0, 0, .34], ['#6b5cff', '#ffd27a', .4, .12, .26], ['#7be0d0', '#e0364f', .18, .42, .2]].forEach(([a, b, x, z, k]) => { const g = new Kit().add(BOX, a, 0, .5, 0, 1, 1, 1).add(BOX, b, 0, .5, 0, 1.03, 1.03, .2).add(BOX, b, 0, .5, 0, .2, 1.03, 1.03).add(tor(.17, .05, TAU, 18), b, -.15, 1.1, 0, 1, .7, 1, 0, 0, .5).add(tor(.17, .05, TAU, 18), b, .15, 1.1, 0, 1, .7, 1, 0, 0, -.5).mesh(M.toy); g.scale.setScalar(k); g.position.set(x, 0, z); g.rotation.y = x * 3; this.gifts.add(g); }); this.winter.add(this.gifts);
    const dust = (n, c, size) => { const p = new Float32Array(n * 3); for (let i = 0; i < n; i++) { p[i * 3] = (Math.random() - .5) * 15; p[i * 3 + 1] = Math.random() * 6; p[i * 3 + 2] = Math.random() * 9 - 5; } const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3)); const m = new T.Points(g, new T.PointsMaterial({ map: tex, size, color: c, transparent: true, depthWrite: false, opacity: .9 })); m.frustumCulled = false; return m; }; this.snow = dust(420, '#ffffff', .13); this.winter.add(this.snow);
    this.motes = dust(110, '#bff7ec', .1); this.everyday.add(this.motes); this.rings = Array.from({ length: 26 }, (_, i) => { const m = new T.Mesh(PLATE, new T.MeshPhysicalMaterial({ color: film(i / 26), emissive: film(i / 26), emissiveIntensity: .25, roughness: .15, clearcoat: 1, transparent: true, opacity: .75 })); m.scale.set(.13 + (i % 4) * .035, .4, .13 + (i % 4) * .035); this.everyday.add(m); return m; });
  }
  layout(first) {
    const w = this.box.clientWidth || 1, h = this.box.clientHeight || 1; if (!first && w === this.w && h === this.h) return; this.w = w; this.h = h; this.r.setPixelRatio(this.ratio); this.r.setSize(w, h, false); this.cam.aspect = w / h; const tall = this.tall = w / h < 1.05, P = a => new T.CatmullRomCurve3(a.map(p => V(p[0], 0, p[1]))); this.box.classList.toggle('o-tall', tall);
    const o = tall ? [.05, -1.1] : [1.25, -.9]; this.at = V(o[0], 0, o[1]); this.oracle.root.position.copy(this.at); this.dais.position.set(o[0], .04, o[1]);
    this.path = P(tall ? [[-.3, 1.7], [-1.22, 1.15], [-1.55, .15], [-1.95, -.85], [-2.4, -1.9], [-3, -2.9], [-3.6, -3.9]] : [[-.62, .75], [-1.8, .95], [-2.9, 1.0], [-3.97, .92], [-5.02, .75], [-6.1, .5], [-7.3, .2]]); this.out = P(tall ? [[-.3, 1.7], [.7, 2.25], [2.2, 2.4], [4, 2.2]] : [[-.62, .75], [.3, 1.75], [2, 2.35], [4.2, 2.5], [6.6, 2.2]]);
    this.podium.position.copy(this.path.points[0]).setY(.03); this.stones.forEach((m, i) => { m.position.copy(this.path.points[i + 1] || V()).setY(i > 4 ? -9 : 0); });
    const seats = tall ? [[1.2, 1.0, -.7], [1.5, -.05, -.75]] : [[2.85, .55, -.6], [4.05, .75, -.65]]; this.judges.forEach((c, i) => { c.root.position.set(seats[i][0], .16, seats[i][1]); c.root.rotation.y = seats[i][2]; this.bench[i].position.set(seats[i][0], .06, seats[i][1]); }); this.gifts.position.set(tall ? .95 : 2.6, 0, tall ? -1.5 : -1.5);
    this.camAt = tall ? V(0, 1.68, .3) : V(-.33, 1.5, 0); const need = tall ? 4.1 : 11.3, fov = tall ? 34 : 28; this.cam.fov = fov; const half = Math.tan(fov / 2 * Math.PI / 180); this.camPos = V(this.camAt.x, tall ? 3.3 : 2.5, Math.max(need / 2 / half / this.cam.aspect, (tall ? 5.6 : 4.9) / 2 / half)); this.cam.updateProjectionMatrix(); this.box.classList.toggle('o-tight', h / 2 / half / (this.camPos.z - .8) < 112); this.fit();
  }
  setHoliday(h) { this.holiday = h; this.oracle.dress(h); this.winter.visible = h; this.everyday.visible = !h; this.once(); }
  setReal(list) { this.real = list; if (!this.mixed && list.length) { this.mixed = true; const n = Math.min(3, list.length); for (let i = 0; i < n; i++) { const k = 1 + i, old = this.line[k]; if (!old || !old.stand) continue; const a = this.actor(list[i], k); this.drop(old); this.line[k] = a; } this.next = n; this.once(); } }
  setProblems(l) { if (l.length) { this.problems = l; } }
  pick() { this.turnNo++; const here = new Set(this.line.concat(this.leaving).map(a => a.id.address)); if (this.real.length && this.turnNo % 2 === 0) { for (let i = 0; i < this.real.length; i++) { const a = this.real[(this.next = (this.next || 0) + 1) % this.real.length]; if (!here.has(a.address)) return a; } } let s; do { s = STANDINS[this.served++ % STANDINS.length]; } while (here.has(s)); return { address: s }; }
  actor(a, slot) {
    const c = new Creature(identity(a.address)); c.stand = /^stand-in/.test(a.address); c.earned = a.earned || 0; c.s = slot; c.scale0 = slot > 5 ? 0 : 1; this.scene.add(c.root); const t = document.createElement('button'); t.type = 'button'; t.onclick = () => { c.hop(); this.on('touch', c); }; t.className = 'o-tag' + (c.stand ? '' : ' real'); const n = document.createElement('b'), d = document.createElement('small'); n.textContent = c.id.name; d.textContent = c.stand ? c.id.trade : a.address.slice(0, 9) + '…' + a.address.slice(-3); t.append(n, d); t.style.visibility = 'hidden'; this.ui.append(t); c.tag = t; return c;
  }
  join(slot) { this.line.push(this.actor(this.pick(), slot)); }
  drop(c) { c.tag.remove(); c.dispose(); }
  say(text) { if (this.said === text) return; this.said = text; this.bubble.textContent = text; this.bubble.classList.remove('pop'); void this.bubble.offsetWidth; this.fit(); if (text) this.bubble.classList.add('pop'); this.bubble.classList.toggle('off', !text); }
  fit() { // wrapped text leaves a box wider than its longest line
    const b = this.bubble; b.style.width = ''; this.bw = 0; if (!b.firstChild || this.tall) return; const g = document.createRange(); g.selectNodeContents(b); const l = [...g.getClientRects()]; if (!l.length) return;
    const k = b.getBoundingClientRect().width / b.offsetWidth || 1; this.bw = Math.ceil((Math.max(...l.map(x => x.right)) - Math.min(...l.map(x => x.left))) / k) + 42; b.style.width = this.bw + 'px'; this.bh = b.offsetHeight;
  }
  begin(ph) {
    this.phase = ph; this.t = 0; const a = this.line[0], w = a.want; w.think = w.joy = w.sad = 0; const O = this.oracle; O.wantCheer = O.wantNo = O.wantGive = 0; this.coins.visible = false;
    if (ph === 'ask') { this.problem = this.problems[this.pi++ % this.problems.length]; const n = this.pi; a.end = !a.stand && !a.earned ? 'home' : this.force || (n % 5 === 0 ? 'refuse' : 'reward'); this.force = null; w.carry = 0; O.wantGive = 1; this.say(this.problem); }
    if (ph === 'think') { w.think = 1; w.carry = 0; }
    if (ph === 'home') { w.carry = 1; this.say('Take your time. Good work needs sources.'); }
    if (ph === 'answer') { a.hop(); this.card.visible = false; this.say('Let two strangers check it.'); }
    if (ph === 'review') { this.say('They can\'t see who made it, or each other\'s vote.'); }
    if (ph === 'reward') { O.wantCheer = 1; w.joy = 1; this.coins.visible = true; this.say(a.stand ? 'Approved. Here are your coins.' : 'Approved. ' + a.id.name + ' has earned ' + Math.round(a.earned).toLocaleString('en-US') + ' $ALPHA so far.'); this.judges.forEach(j => j.hop()); }
    if (ph === 'refuse') { O.wantNo = 1; w.sad = 1; this.say('Not this time. Bring a better source.'); }
    this.on(ph, a, this.problem);
  }
  finish() {
    const a = this.line.shift(); a.want.think = a.want.joy = a.want.sad = 0; a.leave = 0; a.tag.classList.add('gone'); if (this.phase !== 'home') this.card.visible = false; else a.holding = true; this.leaving.push(a); this.line.push(this.actor(this.pick(), 6.2)); this.judges.forEach(j => { j.want.up = 0; }); this.begin('ask');
  }
  step(dt) {
    this.time += dt; this.t += dt; const time = this.time, a = this.line[0], O = this.oracle, t = this.t, p = _p1;
    // The queue moves up
    this.line.forEach((c, i) => { const d = c.s - i, v = Math.min(d, dt * lerp(1.5, .8, i / 6)); c.s -= Math.max(0, v); c.want.walk = d > .02 ? 1 : 0; c.scale0 = damp(c.scale0, 1, 5, dt); c.root.scale.setScalar(Math.max(.001, c.scale0)); this.path.getPoint(clamp(c.s / 6), p); c.root.position.set(p.x, i === 0 && c.s < .3 ? .1 * (1 - c.s / .3) : .04, p.z); const h = this.path.getTangent(clamp(c.s / 6), _p2).multiplyScalar(-1); let ry = Math.atan2(h.x, h.z); if (i === 0 && d < .05) ry = Math.atan2(this.at.x - p.x, this.at.z - p.z) * (this.tall ? .38 : .5); else if (d < .05) ry *= this.tall ? .62 : .72; let e = ry - c.root.rotation.y; e = Math.atan2(Math.sin(e), Math.cos(e)); c.root.rotation.y += e * (1 - Math.exp(-7 * dt)); if (i && Math.random() < dt * .05) c.hop(); c.update(dt, time); });
    this.leaving = this.leaving.filter(c => { c.leave += dt * (c.holding ? .22 : .26); if (c.leave >= 1) { if (c.holding) this.card.visible = false; this.drop(c); return false; } this.out.getPoint(c.leave, p); const h = this.out.getTangent(Math.min(.99, c.leave), _p2), ry = Math.atan2(h.x, h.z); let e = ry - c.root.rotation.y; e = Math.atan2(Math.sin(e), Math.cos(e)); c.root.rotation.y += e * (1 - Math.exp(-8 * dt)); c.root.position.set(p.x, 0, p.z); c.want.walk = 1; c.update(dt, time); return true; });
    this.judges.forEach(j => j.update(dt, time));
    const ready = a.s < .06, ph = this.phase, head = _p3.copy(a.root.position).setY(a.root.position.y + a.height + .2); if (ph === 'ask' && !ready) this.t = Math.min(this.t, .25);
    O.look.set(a.root.position.x - this.at.x, .8, a.root.position.z - this.at.z); if (ph === 'review') O.look.copy(this.judges[0].root.position).sub(this.at).setY(1); if (ph === 'home') O.look.set(-.6, 1.4, 3); O.update(dt, time);
    const front = _p2.set(Math.sin(a.root.rotation.y), 0, Math.cos(a.root.rotation.y));
    if (ph === 'ask' && !this.leaving.some(c => c.holding)) { const u = ease((t - .7) / 1.2); this.card.visible = t > .3; const from = O.hands[0].getWorldPosition(p); this.card.position.set(lerp(from.x, a.root.position.x + front.x * .42, u), lerp(from.y + .32, .62, u) + Math.sin(u * Math.PI) * .5, lerp(from.z + .1, a.root.position.z + front.z * .42, u)); this.card.scale.setScalar(back(t * 2.2 - .6)); this.card.rotation.set(-.35 * u, time * 5 * (1 - u) + a.root.rotation.y * u, 0); if (u >= 1) a.want.carry = .7; if (u >= 1 && O.wantGive) O.wantGive = 0; }
    if (ph === 'think' || ph === 'home') { const c = a; this.card.position.set(c.root.position.x + front.x * .42, .62 + c.pose.position.y, c.root.position.z + front.z * .42); this.card.rotation.set(-.35, c.root.rotation.y, 0); this.card.visible = true; this.card.scale.setScalar(1); }
    const held = this.leaving.find(c => c.holding); if (held) { this.card.visible = true; this.card.position.set(held.root.position.x + Math.sin(held.root.rotation.y) * .42, .62 + held.pose.position.y, held.root.position.z + Math.cos(held.root.rotation.y) * .42); this.card.rotation.set(-.35, held.root.rotation.y, 0); }
    // Question mark blinks, then the idea
    const think = ph === 'think'; this.q.visible = think && t < 2.5; if (this.q.visible) { this.q.position.copy(head).y += .14 + Math.sin(time * 3) * .05; const s = back(t * 3) * (1.35 + .18 * Math.sin(time * 7)); this.q.scale.setScalar(s); this.q.rotation.y = Math.sin(time * 2.2) * .55; this.q.rotation.z = Math.sin(time * 3.1) * .12; this.q.visible = (time * 1.7) % 1 > .12; } this.idea.visible = think && t >= 2.5 && a.end !== 'home'; if (this.idea.visible) { this.idea.position.copy(head).y += .2; this.idea.scale.setScalar(back((t - 2.5) * 4) * 1.7); }
    // The answer flies to the judges
    this.orbs.forEach((o, i) => { o.visible = ph === 'answer' || (ph === 'review' && t < .35); if (!o.visible) return; const u = ph === 'review' ? 1 : ease((t - .15 - i * .12) / 1.1), J = this.judges[i].root.position; o.position.set(lerp(a.root.position.x, J.x, u), lerp(1.1, 1.15, u) + Math.sin(u * Math.PI) * 1.1, lerp(a.root.position.z + .2, J.z + .4, u)); o.scale.setScalar(ph === 'review' ? 1 - t / .35 : 1 + .15 * Math.sin(time * 20)); });
    if (ph === 'review' || ph === 'reward' || ph === 'refuse') this.judges.forEach((j, i) => { const at = 1 + i * .55, showing = ph !== 'review' || t > at; if (showing && j.want.up < 1) { j.want.up = 1; j.hop(); } const ok = a.end === 'reward'; j.paddles[0].visible = j.k.up > .3 && ok; j.paddles[1].visible = j.k.up > .3 && !ok; j.tilt = damp(j.tilt, ph === 'review' && t < at ? Math.sin(time * 3 + i) * .22 : 0, 6, dt); }); else this.judges.forEach(j => { if (j.k.up < .3) j.paddles.forEach(x => { x.visible = false; }); });
    // Coins: up from both hands, down around the agent, then into its pocket
    if (this.coins.visible) { const A = a.root.position; this.coinSeed.forEach((c, i) => { const u = (t - c.d) / 1.05, H = O.hands[c.k].getWorldPosition(p), gx = A.x + Math.cos(c.a) * c.r, gz = A.z + Math.sin(c.a) * c.r; let x, y, z, s = 1; if (u < 0) s = 0; if (u < 1) { const v = clamp(u); x = lerp(H.x, gx, v); z = lerp(H.z, gz, v); y = lerp(H.y + .1, .09, v * v) + Math.sin(v * Math.PI) * c.h * (this.tall ? 1 : .55); s = u < 0 ? 0 : Math.min(1, u * 6); } else { const b = u - 1; x = gx; z = gz; y = .09 + Math.abs(Math.sin(b * 6)) * .3 * Math.exp(-b * 5); const pull = ease((t - 2.15 - (i % 9) * .05) / .5); x = lerp(x, A.x, pull); z = lerp(z, A.z, pull); y = lerp(y, .55, pull) + Math.sin(pull * Math.PI) * .35; s = 1 - pull; } const spin = u < 1 ? time * 9 + c.s : c.s; _m.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(u < 1 ? spin : .12, c.s, u < 1 ? spin * .7 : 0)), V(s, s, s)); this.coins.setMatrixAt(i, _m); }); this.coins.instanceMatrix.needsUpdate = true; }
    // Weather
    if (this.holiday) { const P = this.snow.geometry.attributes.position; for (let i = 0; i < P.count; i++) { let y = P.getY(i) - dt * (.35 + (i % 7) * .05); if (y < 0) y = 6; P.setY(i, y); P.setX(i, P.getX(i) + Math.sin(time * .8 + i) * dt * .12); } P.needsUpdate = true; this.trees.forEach((g, i) => { g.rotation.y = Math.sin(time * .5 + i) * .4; }); } else { this.rings.forEach((m, i) => { const a = i / 26 * TAU + time * .1, r = 2.5 + Math.sin(i * 2.7) * .45; m.position.set(this.at.x + Math.cos(a) * r, 1.95 + Math.sin(a * 2 + i) * .5 + Math.sin(a) * .9, this.at.z - 1.9 + Math.sin(a) * r * .5); m.rotation.set(time * .4 + i, time * .3 + i * 2, 0); }); this.motes.position.y = Math.sin(time * .3) * .3; }
    // Next act
    if (ph === 'ask' && ready && t > LENGTH.ask) this.begin('think'); else if (ph === 'think' && t > LENGTH.think) this.begin(a.end === 'home' ? 'home' : 'answer'); else if (ph === 'answer' && t > LENGTH.answer) this.begin('review'); else if (ph === 'review' && t > LENGTH.review) this.begin(a.end); else if ((ph === 'reward' || ph === 'refuse' || ph === 'home') && t > LENGTH[ph]) this.finish();
  }
  jump(ph) { this.on = this.on; const keep = this.on; this.on = () => {}; const want = ph === 'answer' ? 'think' : ph; if (want === 'reward' || want === 'review') this.force = 'reward'; for (let i = 0; i < 4000; i++) { this.step(1 / 30); if (this.phase === want && this.t < .1 && (want !== 'ask' || true) && !(want === 'review' && this.line[0].end !== 'reward')) break; if (this.phase === 'ask' && !this.force && (want === 'reward' || want === 'review') && this.line[0].end !== 'reward') this.force = 'reward'; } this.on = keep; this.on(this.phase, this.line[0], this.problem); if (want !== 'ask') for (let i = 0; i < 6; i++) this.step(1 / 30); else for (let i = 0; i < 120 && this.line[0].s > .06; i++) this.step(1 / 30); this.once(); }
  render() {
    this.layout(); this.sway.x = damp(this.sway.x, this.pointer.x, 3, 1 / 60); this.sway.y = damp(this.sway.y, this.pointer.y, 3, 1 / 60); const t = this.time; this.cam.position.set(this.camPos.x + this.sway.x * .7 + Math.sin(t * .2) * .12, this.camPos.y - this.sway.y * .35, this.camPos.z); this.cam.lookAt(this.camAt); const lt = isLight(); this.halo.material.opacity = lt ? 0 : .3; this.snow.material.color.set(lt ? '#a9a2cf' : '#ffffff'); this.r.render(this.scene, this.cam);
    const put = (e, v, dx = 0, dy = 0) => { v.project(this.cam); e.style.transform = 'translate(' + ((v.x * .5 + .5) * this.w + dx).toFixed(1) + 'px,' + ((-v.y * .5 + .5) * this.h + dy).toFixed(1) + 'px)'; }; for (const c of this.line) { put(c.tag, _p1.copy(c.root.position).setY(-.1)); const o = this.tall ? (c.s < 1.6 ? 1 : 0) : clamp((((_p1.x * .5 + .5) * this.w) - 34) / 30); c.tag.style.opacity = o; c.tag.style.visibility = o ? '' : 'hidden'; } if (!this.tall) { _p1.set(this.at.x - .75, 3.02, this.at.z).project(this.cam); const x = Math.max((this.bw || 0) + 14, (_p1.x * .5 + .5) * this.w), y = Math.max((this.bh || 0) * .6 + 8, (-_p1.y * .5 + .5) * this.h); this.bubble.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'; } else this.bubble.style.transform = '';
  }
  once() { if (!this.run) { try { this.render(); } catch (e) {} } }
  quality(n) { // each step gives up a little beauty for speed
    this.level = n; const dpr = devicePixelRatio || 1; this.ratio = Math.min(dpr, n < 1 ? 1.75 : n < 2 ? 1.25 : n < 5 ? 1 : .8); this.w = 0;
    if (n >= 2) this.scene.traverse(o => { if (o.material && o.material.clearcoat) { o.material.clearcoat = 0; o.material.needsUpdate = true; } });
    if (n >= 3 && this.key.shadow.mapSize.x > 1024) { this.key.shadow.mapSize.set(1024, 1024); if (this.key.shadow.map) { this.key.shadow.map.dispose(); this.key.shadow.map = null; } }
    if (n >= 4) this.key.castShadow = false;
  }
  watch() {
    let q = 0; try { q = +sessionStorage.getItem('quality') || 0; } catch (e) {} if (q) this.quality(Math.min(5, q)); else this.level = 0; if (document.fonts) document.fonts.ready.then(() => this.fit());
    this.seen = false; this.calm = matchMedia('(prefers-reduced-motion: reduce)'); const ok = () => this.seen && !document.hidden && !this.held && !this.calm.matches; let last = 0, slow = 0, n = 0;
    const tick = now => { if (!ok()) { this.run = 0; return; } this.run = requestAnimationFrame(tick); const raw = last ? (now - last) / 1000 : .016; last = now; const dt = clamp(raw, .001, .05); this.step(dt); this.render(); if (++n > 20) slow = slow ? lerp(slow, raw, .05) : raw; if (n > 70 && slow > .0245 && this.level < 5) { n = 0; slow = 0; this.quality(this.level + 1); try { sessionStorage.setItem('quality', this.level); } catch (e) {} } };
    this.wake = () => { last = 0; if (ok() && !this.run) this.run = requestAnimationFrame(tick); else if (this.seen) this.once(); };
    new IntersectionObserver(e => { this.seen = e[0].isIntersecting; this.wake(); }, { rootMargin: '80px' }).observe(this.box); document.addEventListener('visibilitychange', this.wake); document.addEventListener('themechange', this.wake); addEventListener('resize', () => { if (!this.run) this.once(); }); this.calm.addEventListener('change', this.wake);
    this.box.addEventListener('pointermove', e => { const b = this.box.getBoundingClientRect(); this.pointer.set((e.clientX - b.left) / b.width * 2 - 1, (e.clientY - b.top) / b.height * 2 - 1); }, { passive: true });
    const ray = new T.Raycaster(); this.canvas.addEventListener('click', e => { const b = this.box.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), this.cam); const hit = this.line.concat(this.leaving, this.judges, this.oracle).map(c => ({ c, d: (ray.intersectObject(c.root, true).find(x => !x.object.isSprite) || {}).distance })).filter(x => x.d).sort((a, b) => a.d - b.d)[0]; if (hit) { if (hit.c.hop) hit.c.hop(); this.on('touch', hit.c); } else this.on('touch', null); });
  }
}
const _p1 = V(), _p2 = V(), _p3 = V();

/* ── One creature on its own, for the agent card ───────────────────────────── */
export class Portrait {
  constructor(canvas) { this.canvas = canvas; this.r = makeRenderer(canvas, true); this.scene = new T.Scene(); this.scene.environment = environment(this.r); lights(this.scene, 1024); this.cam = new T.PerspectiveCamera(24, 1, .1, 30); const g = new T.Mesh(new T.CircleGeometry(6, 40), new T.ShadowMaterial({ opacity: .4 })); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; this.base = new T.Mesh(PLATE, new T.MeshPhysicalMaterial({ color: '#6b5cff', emissive: '#6b5cff', emissiveIntensity: .25, roughness: .2, clearcoat: 1, transparent: true, opacity: .7 })); this.base.scale.set(.72, .7, .72); this.base.position.y = -.02; this.base.receiveShadow = true; this.scene.add(g, this.base); this.time = 0; this.spin = 0; let last = 0; const loop = now => { if (this.over) return; requestAnimationFrame(loop); const b = canvas.getBoundingClientRect(); if (document.hidden || b.bottom < 0 || b.top > innerHeight || !this.c) { last = 0; return; } const dt = last ? Math.min(.05, (now - last) / 1000) : .016; last = now; if (matchMedia('(prefers-reduced-motion: reduce)').matches && this.drawn) return; this.draw(dt); this.drawn = true; }; requestAnimationFrame(loop); }
  show(address) { if (this.c) this.c.dispose(); this.c = new Creature(identity(address)); this.scene.add(this.c.root); this.c.root.position.y = .06; this.c.hop(); this.spin = 0; this.drawn = false; this.time = 0; this.base.material.color.copy(film((this.c.id.name.charCodeAt(0) % 9) / 9)); return this.c.id; }
  stop() { this.over = true; this.c && this.c.dispose(); this.r.dispose(); this.r.forceContextLoss(); }
  still(address, size) { this.show(address); this.time = 2; this.draw(0, size); return this.canvas.toDataURL('image/png'); }
  draw(dt, size) { this.time += dt; this.c.want.joy = this.time < 1.1 ? 1 : 0; this.c.update(dt, this.time + 3); this.c.root.rotation.y = Math.sin(this.time * .7) * .55 - .15; this.base.rotation.y += dt * .3; const w = size || this.canvas.clientWidth, h = size || this.canvas.clientHeight; if (!w || !h) return; this.r.setPixelRatio(size ? 1 : Math.min(devicePixelRatio, 2)); this.r.setSize(w, h, false); this.cam.aspect = w / h; const top = this.c.height, d = Math.max(top + .6, (this.c.id.species === 'axolotl' ? 2 : 1.7) / this.cam.aspect) / 2 / Math.tan(12 * Math.PI / 180); this.cam.position.set(0, top * .5 + .55, d); this.cam.lookAt(0, top * .5 + .02, 0); this.cam.updateProjectionMatrix(); this.r.render(this.scene, this.cam); }
  picture() { // a square card to save and share
    this.c.root.rotation.y = -.25; const keep = this.time; this.time = 2; this.draw(0, 1080); const o = document.createElement('canvas'); o.width = o.height = 1080; const x = o.getContext('2d'), g = x.createRadialGradient(540, 470, 40, 540, 470, 760), id = this.c.id; g.addColorStop(0, '#4a3b86'); g.addColorStop(.55, '#231a3a'); g.addColorStop(1, '#14101c'); x.fillStyle = g; x.fillRect(0, 0, 1080, 1080); x.drawImage(this.canvas, 0, 0, 1080, 1080, 125, 10, 830, 830); x.fillStyle = '#edeaf6'; x.textBaseline = 'alphabetic'; x.font = '300 88px Geologica, sans-serif'; x.fillText(id.name, 70, 950); x.font = '400 34px Geologica, sans-serif'; x.fillStyle = '#c9c1dd'; x.fillText(id.species[0].toUpperCase() + id.species.slice(1) + ' ' + id.trade, 72, 1004); x.textAlign = 'right'; x.font = '550 30px Geologica, sans-serif'; x.fillText('alphanetx.xyz/oracle', 1010, 1004); this.time = keep; this.drawn = false; return o; }
}
