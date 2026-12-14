// Loaf Achieved: A Flour-Dusted Robot's First Sourdough
// A tiny earnest kitchen robot hoists a hilariously lopsided sourdough.
// Hand-rolled SDF rasterizer at 2x supersampling + own PNG encoder.
// Node stdlib only (fs, path, zlib). No network, no dependencies.

import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

// ---------------------------------------------------------------- canvas
const W = 1024;          // final image size
const S = 2;             // supersampling factor
const CW = W * S;        // working canvas is 2048x2048
const px = new Float32Array(CW * CW * 3); // linear-ish RGB accumulation

type Col = [number, number, number];
type ColFn = (x: number, y: number) => Col;

const hex = (h: string): Col => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
const mix = (a: Col, b: Col, t: number): Col => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// deterministic rng so every run paints the identical picture
let seed = 20261214;
const rnd = (): number => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// cheap value noise for crust / wood / flour texture
const hash2 = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const vnoise = (x: number, y: number): number => {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return (
    hash2(xi, yi) * (1 - u) * (1 - v) + hash2(xi + 1, yi) * u * (1 - v) +
    hash2(xi, yi + 1) * (1 - u) * v + hash2(xi + 1, yi + 1) * u * v
  );
};

// ------------------------------------------------------------ raster core
// sdf(x,y) < 0 inside the shape (units: final-image pixels).
// col is a flat colour or a per-pixel colour function.
function paint(
  x0: number, y0: number, x1: number, y1: number,
  sdf: (x: number, y: number) => number,
  col: Col | ColFn,
  alpha = 1,
): void {
  const ix0 = Math.max(0, Math.floor(x0 * S)), ix1 = Math.min(CW - 1, Math.ceil(x1 * S));
  const iy0 = Math.max(0, Math.floor(y0 * S)), iy1 = Math.min(CW - 1, Math.ceil(y1 * S));
  const isFn = typeof col === "function";
  for (let iy = iy0; iy <= iy1; iy++) {
    const y = (iy + 0.5) / S;
    let idx = (iy * CW + ix0) * 3;
    for (let ix = ix0; ix <= ix1; ix++, idx += 3) {
      const x = (ix + 0.5) / S;
      const d = sdf(x, y);
      if (d > 1.2) continue;
      const cov = clamp01(0.5 - d * S * 0.55) * alpha;
      if (cov <= 0) continue;
      const c = isFn ? (col as ColFn)(x, y) : (col as Col);
      px[idx] += (c[0] - px[idx]) * cov;
      px[idx + 1] += (c[1] - px[idx + 1]) * cov;
      px[idx + 2] += (c[2] - px[idx + 2]) * cov;
    }
  }
}

const rot2 = (x: number, y: number, cx: number, cy: number, deg: number): [number, number] => {
  const a = (-deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  const dx = x - cx, dy = y - cy;
  return [dx * ca - dy * sa, dx * sa + dy * ca];
};

function ellipse(cx: number, cy: number, rx: number, ry: number, col: Col | ColFn, alpha = 1, deg = 0): void {
  const r = Math.max(rx, ry) + 3;
  paint(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const [u, v] = deg ? rot2(x, y, cx, cy, deg) : [x - cx, y - cy];
    const q = Math.sqrt((u / rx) * (u / rx) + (v / ry) * (v / ry));
    return (q - 1) * Math.min(rx, ry);
  }, col, alpha);
}
const circle = (cx: number, cy: number, r: number, col: Col | ColFn, alpha = 1): void =>
  ellipse(cx, cy, r, r, col, alpha);

function rrect(cx: number, cy: number, w: number, h: number, rad: number, col: Col | ColFn, alpha = 1, deg = 0): void {
  const r = Math.hypot(w, h) / 2 + 3;
  paint(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const [u, v] = deg ? rot2(x, y, cx, cy, deg) : [x - cx, y - cy];
    const qx = Math.abs(u) - (w / 2 - rad), qy = Math.abs(v) - (h / 2 - rad);
    const ax = Math.max(qx, 0), ay = Math.max(qy, 0);
    return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - rad;
  }, col, alpha);
}

function capsule(x1: number, y1: number, x2: number, y2: number, r: number, col: Col | ColFn, alpha = 1): void {
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
  paint(Math.min(x1, x2) - r - 3, Math.min(y1, y2) - r - 3,
        Math.max(x1, x2) + r + 3, Math.max(y1, y2) + r + 3, (x, y) => {
    const t = clamp01(((x - x1) * dx + (y - y1) * dy) / len2);
    return Math.hypot(x - (x1 + dx * t), y - (y1 + dy * t)) - r;
  }, col, alpha);
}

// polygon (flat point list), signed distance via edge distance + winding sign
function poly(pts: number[], col: Col | ColFn, alpha = 1): void {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]);
  }
  paint(x0 - 3, y0 - 3, x1 + 3, y1 + 3, (x, y) => {
    let d = 1e9, inside = false;
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const ax = pts[j], ay = pts[j + 1], bx = pts[i], by = pts[i + 1];
      const ex = bx - ax, ey = by - ay;
      const t = clamp01(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey));
      d = Math.min(d, Math.hypot(x - (ax + ex * t), y - (ay + ey * t)));
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside ? -d : d;
  }, col, alpha);
}

// soft radial blob: shadows, glows, flour puffs (no hard edge at all)
function softBlob(cx: number, cy: number, rx: number, ry: number, col: Col, alpha: number, deg = 0): void {
  const r = Math.max(rx, ry);
  paint(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const [u, v] = deg ? rot2(x, y, cx, cy, deg) : [x - cx, y - cy];
    const q = Math.sqrt((u / rx) * (u / rx) + (v / ry) * (v / ry));
    // encode falloff as a pseudo-distance the coverage curve turns into alpha
    return (q * q - 0.35) * 1.4;
  }, col, alpha);
}

// arc stroke (smile, eyelid line, steam is capsules instead)
function arc(cx: number, cy: number, r: number, w: number, a0: number, a1: number, col: Col | ColFn, alpha = 1): void {
  const R = r + w;
  paint(cx - R, cy - R, cx + R, cy + R, (x, y) => {
    let ang = (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
    if (ang < 0) ang += 360;
    const inArc = a0 <= a1 ? ang >= a0 && ang <= a1 : ang >= a0 || ang <= a1;
    const dRing = Math.abs(Math.hypot(x - cx, y - cy) - r) - w / 2;
    if (inArc) return dRing;
    const e0: [number, number] = [cx + r * Math.cos((a0 * Math.PI) / 180), cy + r * Math.sin((a0 * Math.PI) / 180)];
    const e1: [number, number] = [cx + r * Math.cos((a1 * Math.PI) / 180), cy + r * Math.sin((a1 * Math.PI) / 180)];
    return Math.min(Math.hypot(x - e0[0], y - e0[1]), Math.hypot(x - e1[0], y - e1[1])) - w / 2;
  }, col, alpha);
}

// four-point sparkle star
function sparkle(cx: number, cy: number, r: number, col: Col, alpha = 1): void {
  paint(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const u = Math.abs(x - cx) / r, v = Math.abs(y - cy) / r;
    return (Math.pow(u, 0.55) + Math.pow(v, 0.55) - 1) * r * 0.4;
  }, col, alpha);
}

// gradient helpers -------------------------------------------------------
const gradY = (top: Col, bot: Col, y0: number, y1: number): ColFn =>
  (_x, y) => mix(top, bot, smooth(y0, y1, y));
// fake sphere/enamel shading: light from upper-left, warm bounce below
const ballShade = (cx: number, cy: number, rx: number, ry: number, base: Col, hi: Col, lo: Col): ColFn =>
  (x, y) => {
    const u = (x - cx) / rx, v = (y - cy) / ry;
    const light = clamp01(0.62 - u * 0.38 - v * 0.5);
    let c = mix(lo, base, smooth(0, 0.55, light));
    c = mix(c, hi, smooth(0.62, 1, light) * 0.85);
    return c;
  };

// palette ----------------------------------------------------------------
const C = {
  wallTop: hex("#f6ddae"), wallBot: hex("#e9bf82"),
  cream: hex("#fff6e3"), enamel: hex("#fdf1da"), enamelLo: hex("#e8cf9f"),
  teal: hex("#3e8f88"), tealHi: hex("#79c4b8"), tealLo: hex("#25635e"),
  screen: hex("#24333c"), screenHi: hex("#3a4f5c"),
  amber: hex("#ffb340"), amberCore: hex("#ffe9a8"),
  wood: hex("#b57e4b"), woodLo: hex("#8a5a30"), woodHi: hex("#d29a5f"),
  terra: hex("#c96f4a"), terraLo: hex("#a5512f"),
  crustTop: hex("#964d1a"), crustMid: hex("#cf7f2e"), crustLo: hex("#eec27f"),
  flour: hex("#fffdf6"), blush: hex("#ff9d8a"),
  shadow: hex("#6b4423"), ink: hex("#4a3421"),
};

// =====================================================================
// BACKGROUND — warm cosy kitchen, kept soft so the robot owns the frame
// =====================================================================
paint(0, 0, W, W, () => -10, gradY(C.wallTop, C.wallBot, 0, 820));

// window, upper left: morning light source
rrect(196, 252, 272, 348, 26, C.woodLo);
rrect(196, 252, 244, 320, 18, gradY(hex("#fff8dc"), hex("#ffe3ae"), 90, 420));
softBlob(150, 190, 160, 140, hex("#fffbe8"), 0.95);           // sun glow
softBlob(150, 190, 62, 56, hex("#fffef4"), 0.85);
capsule(196, 96, 196, 408, 9, C.wood);                          // muntins
capsule(78, 252, 314, 252, 9, C.wood);
rrect(196, 440, 300, 22, 8, C.wood);                            // sill
// little plant on the sill, far left so it clears the antenna
poly([96, 428, 134, 428, 126, 392, 104, 392], C.terra);
for (let i = 0; i < 7; i++) {
  const a = -90 + (i - 3) * 26;
  ellipse(115 + Math.cos((a * Math.PI) / 180) * 26, 384 + Math.sin((a * Math.PI) / 180) * 26,
    20, 9, hex("#6da860"), 0.95, a);
}
// light shaft drifting from the window toward the robot
poly([300, 140, 330, 420, 700, 820, 420, 820], hex("#fff3cf"), 0.16);
poly([120, 420, 320, 420, 640, 820, 300, 820], hex("#fff3cf"), 0.12);

// shelf with jars, upper right (soft shapes only, kept clear of the board line)
rrect(884, 330, 196, 20, 8, C.wood);
rrect(884, 344, 196, 10, 5, C.woodLo, 0.6);
const jar = (x: number, w: number, h: number, body: Col, lid: Col): void => {
  rrect(x, 320 - h / 2, w, h, 14, gradY(mix(body, C.cream, 0.35), body, 320 - h, 320));
  rrect(x, 320 - h - 7, w * 0.72, 16, 6, lid);
  ellipse(x - w * 0.22, 320 - h * 0.62, w * 0.13, h * 0.3, C.cream, 0.5);
};
jar(822, 54, 84, hex("#e8b04b"), C.terra);
jar(888, 66, 110, hex("#d97b4f"), C.teal);
jar(950, 44, 70, hex("#a8c686"), C.woodLo);
// hanging lamp, top right
capsule(880, 0, 880, 66, 4, C.ink);
poly([824, 128, 936, 128, 902, 62, 858, 62], gradY(C.terra, C.terraLo, 62, 128));
softBlob(880, 150, 120, 80, hex("#ffd98a"), 0.55);
circle(880, 132, 17, hex("#fff3c4"));

// backsplash tiles band + counter
paint(0, 700, W, 800, () => -10, (x, y) => {
  const tile = (Math.floor(x / 86) + Math.floor((y - 700) / 50)) % 2;
  const grout = x % 86 < 3 || (y - 700) % 50 < 3;
  const base = tile ? hex("#b9cdb4") : hex("#c9dbc0");
  return grout ? mix(base, C.shadow, 0.25) : mix(base, C.cream, smooth(700, 800, y) * 0.25);
});
poly([0, 792, 1024, 792, 1024, 846, 0, 846], (x, y) => {         // counter top
  const grain = vnoise(x / 90, y / 7) * 0.16 + vnoise(x / 22, y / 4) * 0.07;
  return mix(mix(C.woodHi, C.wood, smooth(792, 846, y)), C.woodLo, grain);
});
paint(0, 846, W, W, () => -10, (x, y) => {                       // counter front
  const plank = x % 170 < 4 ? 0.35 : 0;
  const grain = vnoise(x / 8, y / 110) * 0.13;
  return mix(mix(C.wood, C.woodLo, smooth(846, 1024, y)), C.ink, plank + grain);
});
capsule(0, 846, 1024, 846, 3, C.woodLo, 0.8);
// cabinet doors + a checkered towel so the counter front is not dead space
for (const dx of [150, 470, 790]) {
  rrect(dx, 940, 270, 140, 12, C.woodLo, 0.28);
  rrect(dx, 940, 246, 118, 10, C.wood, 0.35);
  circle(dx + 108, 940, 9, hex("#7c4f24"));
}
poly([648, 848, 748, 848, 742, 968, 700, 952, 656, 968], hex("#fdf3dc"));
for (let i = 0; i < 4; i++) capsule(652 + i * 4, 884 + i * 22, 744 - i * 2, 884 + i * 22, 5, C.terra, 0.75);
capsule(676, 850, 672, 960, 5, C.terra, 0.55);
capsule(716, 850, 714, 956, 5, C.terra, 0.55);
poly([648, 848, 748, 848, 746, 866, 650, 866], hex("#e8d5ae"));

// soft contact shadows on the counter
softBlob(512, 812, 250, 34, C.shadow, 0.5);
softBlob(185, 806, 120, 24, C.shadow, 0.45);
softBlob(848, 808, 110, 22, C.shadow, 0.4);

// =====================================================================
// PROPS — spilled flour bag (left), bowl + rolling pin (right)
// =====================================================================
// flour spill first so the bag sits in it
ellipse(196, 800, 128, 26, C.flour, 0.95);
ellipse(150, 792, 74, 20, C.flour, 0.9);
ellipse(262, 796, 58, 16, C.flour, 0.85);
// the bag, tipped a little, clearly the winner of the fight
rrect(188, 716, 158, 178, 26, (x, y) => {
  const n = vnoise(x / 26, y / 26) * 0.1;
  return mix(mix(hex("#f3e2c2"), hex("#dfc493"), smooth(640, 800, y)), C.shadow, n);
}, 1, -7);
rrect(176, 636, 150, 44, 16, hex("#e9d3a8"), 1, -7);             // folded cuff
ellipse(178, 628, 66, 17, C.flour, 1, -7);                       // flour heaped in the mouth
rrect(190, 726, 118, 64, 10, C.terra, 1, -7);                    // label band
// tiny block-letter FLOUR on the label
const GLYPH: Record<string, string[]> = {
  F: ["111", "100", "110", "100", "100"], L: ["100", "100", "100", "100", "111"],
  O: ["111", "101", "101", "101", "111"], U: ["101", "101", "101", "101", "111"],
  R: ["110", "101", "110", "101", "101"],
};
{
  const word = "FLOUR", cell = 7, gw = 3 * cell + 5;
  let gx = 190 - (word.length * gw - 5) / 2;
  for (const ch of word) {
    const rows = GLYPH[ch];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++)
      if (rows[r][c] === "1") rrect(gx + c * cell + 3, 706 + r * cell + 3, cell - 1.5, cell - 1.5, 2, C.cream, 0.95, -7);
    gx += gw;
  }
}
// scoop half-buried in the spill
capsule(286, 792, 330, 762, 7, C.woodLo);
ellipse(338, 756, 24, 15, hex("#c9ccd2"), 1, -32);
ellipse(338, 752, 18, 10, C.flour, 1, -32);

// mixing bowl with a hopeful egg, right side
poly([762, 748, 942, 748, 916, 806, 788, 806], gradY(C.tealHi, C.tealLo, 748, 806));
ellipse(852, 800, 64, 14, C.tealLo, 0.7);
ellipse(852, 748, 92, 24, hex("#dff0ea"));
ellipse(852, 750, 76, 17, hex("#f7e8c8"));                       // batter
circle(828, 744, 16, hex("#fffaf0"));                            // egg
circle(828, 744, 7.5, hex("#f5a623"));
// rolling pin resting in front, pale beech so it lifts off the counter
softBlob(832, 838, 150, 16, C.shadow, 0.45);
capsule(724, 828, 940, 812, 19, (x, y) => mix(hex("#ecc493"), hex("#d9ab6d"), vnoise(x / 40, y / 6) * 0.6));
capsule(724, 820, 940, 804, 7, hex("#f7e0b4"), 0.8);             // top highlight
capsule(692, 830, 726, 828, 10, C.terraLo);
capsule(938, 812, 972, 810, 10, C.terraLo);
ellipse(812, 818, 62, 10, C.flour, 0.5, -4);                     // flour dust on the pin

// flour footprints wandering across the counter — evidence of the battle
for (const [fx, fy, fr] of [[330, 824, -18], [382, 812, 14], [648, 820, 20], [700, 808, -12]] as const) {
  ellipse(fx, fy, 17, 9, C.flour, 0.75, fr);
  for (let t = -1; t <= 1; t++)
    circle(fx + Math.sin((fr * Math.PI) / 180) * -14 + t * 9, fy - 13, 4.5, C.flour, 0.75);
}

// =====================================================================
// ROBOT — big, central, straining proudly under the loaf
// =====================================================================
const tealBall = (cx: number, cy: number, rx: number, ry: number): ColFn =>
  ballShade(cx, cy, rx, ry, C.teal, C.tealHi, C.tealLo);
const creamBall = (cx: number, cy: number, rx: number, ry: number): ColFn =>
  ballShade(cx, cy, rx, ry, C.enamel, hex("#fffaf0"), C.enamelLo);

// legs: left planted, right heel kicked up with effort — shoes on the counter
capsule(462, 730, 446, 788, 25, tealBall(454, 760, 40, 44));
capsule(562, 730, 612, 762, 25, tealBall(587, 746, 44, 40));
capsule(612, 762, 600, 796, 19, tealBall(606, 780, 32, 32));
// (shoes are painted after the apron so the shins stay visible)

// arms raised in a ta-da hoist (drawn before torso so shoulders tuck in)
// left arm reaches high, right arm lower — the board is tipping that way
const arm = (sx: number, sy: number, ex: number, ey: number, wx: number, wy: number): void => {
  capsule(sx, sy, ex, ey, 33, tealBall((sx + ex) / 2, (sy + ey) / 2, 90, 90));
  capsule(ex, ey, wx, wy, 27, tealBall((ex + wx) / 2, (ey + wy) / 2, 90, 90));
  circle(ex, ey, 30, tealBall(ex, ey, 30, 30));                  // elbow joint
  circle(ex, ey, 11, C.terra);                                   // joint cap
};
arm(378, 626, 282, 512, 348, 344);
arm(646, 626, 748, 540, 682, 382);

// torso: plump enamel-teal egg, leaning a touch into the lift
ellipse(512, 662, 168, 130, tealBall(512, 662, 168, 130));
ellipse(512, 780, 118, 24, C.tealLo, 0.5);                       // base shadow curve
// belly light panel behind the apron edges
ellipse(512, 686, 126, 104, mix(C.teal, C.cream, 0.35), 0.9);

// apron: bib + skirt, dusted, with pocket and a flour handprint
capsule(452, 596, 478, 540, 13, hex("#f7ecd4"));                 // straps
capsule(572, 596, 546, 540, 13, hex("#f7ecd4"));
poly([450, 596, 574, 596, 592, 766, 432, 766], hex("#d9bd8a"), 0.85); // apron drop shadow edge
poly([446, 592, 578, 592, 588, 758, 436, 758], (x, y) => {
  const n = vnoise(x / 18, y / 18) * 0.06;
  const shade = smooth(436, 588, x) * 0.2 + smooth(592, 758, y) * 0.12;
  return mix(mix(hex("#fffaf0"), hex("#e9d2a6"), shade), C.shadow, n);
});
poly([446, 592, 578, 592, 582, 636, 442, 636], hex("#f0deb8"), 0.85); // bib fold shadow
capsule(438, 692, 586, 692, 5, hex("#dfc69a"), 0.95);            // waist seam
// terracotta stitched trim along the hem so the apron reads as cloth
for (let tx = 448; tx < 580; tx += 22) capsule(tx, 744, tx + 12, 744, 3.2, C.terra, 0.85);
// pocket with a tiny wooden spoon peeking out
capsule(544, 708, 568, 660, 8, C.wood);
ellipse(572, 652, 15, 20, C.woodHi, 1, 24);
rrect(528, 724, 104, 66, 12, hex("#f6e8cc"));
capsule(478, 694, 578, 694, 5, hex("#dfc69a"));
// flour smudges on the apron (kept off the bib so it stays readable)
// feathered blobs with a warm-grey underlay: hard white ellipses read as
// eggs on the cream cloth, pure white alone vanishes into it
softBlob(548, 748, 52, 24, hex("#d8c096"), 0.85, 10);
softBlob(548, 745, 42, 18, C.flour, 0.9, 10);
softBlob(478, 662, 44, 23, hex("#d8c096"), 0.8, -18);
softBlob(478, 659, 34, 17, C.flour, 0.85, -18);
softBlob(560, 715, 30, 15, hex("#d8c096"), 0.75, 24);
softBlob(560, 712, 22, 11, C.flour, 0.8, 24);
for (const [sx, sy, sr] of [[500, 640, 5], [536, 672, 4], [462, 700, 4.5],
  [574, 742, 5], [516, 752, 4], [452, 640, 4]] as const)
  circle(sx, sy, sr, hex("#e6d3ab"), 0.9);
{
  // flour handprint, warm-grey so it shows against the cream apron
  const print = hex("#e3d3ae");
  ellipse(470, 724, 20, 24, print, 0.95, -14);
  for (let i = 0; i < 4; i++)
    capsule(454 + i * 12, 706, 448 + i * 14, 678 - (i === 1 || i === 2 ? 8 : 0), 6.5, print, 0.95);
  capsule(490, 730, 508, 718, 6.5, print, 0.95);                 // thumb
  ellipse(470, 724, 13, 16, C.flour, 0.7, -14);
}
// apron buttons where the straps land + a stitched heart on the bib
circle(462, 606, 9, C.terra);
circle(562, 606, 9, C.terra);
circle(500, 648, 13, C.terra, 0.9);
circle(526, 648, 13, C.terra, 0.9);
poly([488, 654, 538, 654, 513, 686], C.terra, 0.9);
// shins + shoes over the apron hem: planted left, tiptoe right
capsule(452, 752, 434, 790, 21, tealBall(443, 772, 34, 34));
capsule(574, 752, 606, 788, 21, tealBall(590, 770, 34, 34));
ellipse(426, 800, 50, 21, gradY(C.terra, C.terraLo, 780, 820));
capsule(382, 812, 470, 812, 5, hex("#7c3a22"), 0.9);             // sole line
ellipse(426, 788, 43, 13, C.flour, 0.45);
ellipse(618, 802, 44, 18, gradY(C.terra, C.terraLo, 786, 820), 1, -28);
capsule(584, 820, 656, 796, 5, hex("#7c3a22"), 0.9);
ellipse(610, 791, 35, 11, C.flour, 0.4, -28);

// neck ring + head: big cream dome, ear knobs, one glowing eye
rrect(512, 556, 120, 40, 18, tealBall(512, 556, 80, 30));
circle(330, 486, 34, tealBall(330, 486, 34, 34));                // ear knobs
circle(694, 486, 34, tealBall(694, 486, 34, 34));
circle(330, 486, 14, C.terra);
circle(694, 486, 14, C.terra);
// little antenna leaning out from the left knob, bulb lit with pride
capsule(318, 462, 256, 398, 7, C.tealLo);
softBlob(248, 384, 56, 56, C.amber, 0.7);
circle(248, 384, 21, gradY(C.amberCore, hex("#f08c1e"), 364, 406));
circle(240, 376, 6.5, hex("#fffef6"), 0.95);

rrect(512, 468, 356, 296, 128, creamBall(512, 468, 178, 148));
// teal cap stripe over the dome
paint(330, 318, 694, 470, (x, y) => {
  const [u, v] = [x - 512, y - 468];
  const q = Math.sqrt((u / 178) * (u / 178) + (v / 148) * (v / 148));
  const dome = (q - 1) * 148;
  return Math.max(dome, y - 392 - Math.cos((u / 178) * Math.PI * 0.5) * 26);
}, tealBall(512, 400, 178, 120));
// flour dumped on the cap, dripping down one side
ellipse(452, 356, 96, 34, C.flour, 0.95, -8);
ellipse(540, 344, 70, 26, C.flour, 0.9, 6);
ellipse(392, 392, 30, 52, C.flour, 0.8, 10);
circle(398, 452, 13, C.flour, 0.8);
circle(628, 380, 16, C.flour, 0.75);

// face screen
rrect(512, 486, 276, 208, 92, gradY(C.screenHi, C.screen, 390, 590));
rrect(512, 486, 276, 208, 92, (_x, y) => (y < 430 ? hex("#ffffff") : C.screen), 0.10); // glass sheen band
ellipse(432, 438, 74, 30, hex("#ffffff"), 0.13, -24);           // screen reflection
// flour dusted over the face itself — he lost the fight, it must show
// (kept to the screen edges so the eye and smile stay clean)
softBlob(618, 548, 62, 32, C.flour, 0.95, -20);
softBlob(392, 556, 44, 24, C.flour, 0.85, 16);
softBlob(404, 424, 52, 26, C.flour, 0.8, -18);   // dusted forehead corner
softBlob(624, 432, 40, 22, C.flour, 0.7, 20);
softBlob(512, 578, 64, 18, C.flour, 0.65, 0);    // chin dusting under the smile
for (const [sx, sy, sr] of [[420, 470, 5], [606, 486, 6], [592, 520, 4.5],
  [436, 512, 4], [452, 404, 5], [580, 410, 4.5], [398, 528, 5]] as const)
  circle(sx, sy, sr, C.flour, 0.8);

// THE eye: one big glowing amber eye, squinting up at the loaf with pride
softBlob(512, 472, 120, 86, C.amber, 0.55);
ellipse(512, 472, 66, 46, gradY(C.amberCore, C.amber, 428, 518));
// upper lid pressed down = the squint (screen-coloured, curved edge)
paint(436, 416, 588, 500, (x, y) => {
  const u = (x - 512) / 66, v = (y - 472) / 46;
  const eye = (Math.sqrt(u * u + v * v) - 1) * 46;
  const lidLine = y - (452 + Math.cos(u * Math.PI * 0.5) * 16);
  return Math.max(eye, -lidLine);
}, gradY(C.screenHi, C.screen, 416, 500));
// lower lid line, happy and tight
arc(512, 458, 62, 7, 28, 152, C.amberCore, 0.9);
// pupil glancing up-right toward the loaf + sparkle
// (big enough that the squint still reads as an eye at thumbnail size)
circle(538, 483, 19, hex("#4a2a0c"));
circle(545, 475, 7.5, hex("#fffef6"));
// proud raised brow arc above the eye
arc(512, 494, 88, 9, 222, 306, C.amber, 0.85);
// proud little smile, glowing
arc(512, 516, 36, 8, 24, 156, C.amber, 0.95);
// blush
softBlob(414, 534, 34, 20, C.blush, 0.75);
softBlob(610, 534, 34, 20, C.blush, 0.75);

// =====================================================================
// BOARD + LOAF — the punchline, tipping toward the low right hand
// =====================================================================
// board shadow cast onto the head
softBlob(540, 356, 230, 40, C.shadow, 0.35, 7);
// wooden board, tilted 7 degrees, right side sagging down
rrect(512, 338, 548, 40, 18, (x, y) => {
  const grain = vnoise(x / 70, y / 5) * 0.22;
  return mix(mix(C.woodHi, C.wood, smooth(318, 358, y)), C.woodLo, grain);
}, 1, 7);
rrect(512, 352, 548, 14, 7, C.woodLo, 0.85, 7);                  // board underside edge
ellipse(430, 326, 90, 12, C.flour, 0.8, 7);                      // flour dusting on board
ellipse(640, 352, 70, 10, C.flour, 0.7, 7);

// loaf shadow on the board
softBlob(548, 330, 220, 30, C.shadow, 0.45, 7);

// THE LOAF: lopsided union of blobs — tall proud left, sagging droopy right
const loafCX = 522, loafCY = 216, loafTilt = 9;
const loafSdf = (x: number, y: number): number => {
  const [u, v] = rot2(x, y, loafCX, loafCY, loafTilt);
  const main = (Math.hypot(u / 222, v / 124) - 1) * 124;
  const crown = (Math.hypot((u + 88) / 158, (v + 40) / 108) - 1) * 108;  // tall proud left crown
  const droop = (Math.hypot((u - 188) / 100, (v - 58) / 84) - 1) * 84;   // sagging right cheek
  const drip = (Math.hypot((u - 244) / 50, (v - 112) / 62) - 1) * 50;    // nearly sliding off
  const flat = v - 122;                                                  // baked-flat base
  return Math.max(Math.min(main, crown, droop, drip), Math.min(flat, (Math.hypot(u / 222, v / 124) - 1) * 124 + 26));
};
const loafCol: ColFn = (x, y) => {
  const [u, v] = rot2(x, y, loafCX, loafCY, loafTilt);
  const t = smooth(-120, 118, v + Math.abs(u) * 0.12);
  let c = mix(C.crustTop, C.crustMid, smooth(0, 0.55, t));
  c = mix(c, C.crustLo, smooth(0.6, 1, t));
  const toast = vnoise(x / 30, y / 30) * 0.5 + vnoise(x / 9, y / 9) * 0.5;
  c = mix(c, hex("#8a4a1c"), smooth(0.62, 0.95, toast) * 0.45);        // toasted patches
  c = mix(c, hex("#ffe3b0"), smooth(0.75, 0.2, toast) * 0.25 * (1 - t)); // pale bloom
  const rim = smooth(86, 118, v);                                       // dark baked base rim
  c = mix(c, hex("#7c3f16"), rim * 0.55);
  return c;
};
paint(loafCX - 340, loafCY - 210, loafCX + 360, loafCY + 230, loafSdf, loafCol);
// warm rim light along the top-left crust
paint(loafCX - 340, loafCY - 210, loafCX + 200, loafCY + 60, (x, y) => {
  const d = loafSdf(x, y);
  const band = Math.abs(d + 7) - 6;
  const [u, v] = rot2(x, y, loafCX, loafCY, loafTilt);
  return Math.max(band, (u + v * 1.6 + 60) * 0.4);
}, hex("#ffd9a0"), 0.75);
// scoring slashes: pale opened cuts with a shadowed lip, marching down the crown
for (const [sx, sy, sl] of [[402, 166, 52], [490, 138, 60], [576, 146, 50]] as const) {
  ellipse(sx + 3, sy + 6, sl, 9, hex("#6e3510"), 0.8, 20);
  ellipse(sx, sy, sl, 7, gradY(hex("#ffe9c4"), hex("#e0aa58"), sy - 7, sy + 7), 0.97, 20);
  capsule(sx - sl * 0.6, sy - sl * 0.22, sx + sl * 0.6, sy + sl * 0.22, 3.4, hex("#a8641e"), 0.9);
}
// a crack splitting the sagging cheek — it really might not survive
// (short and thin: long dark strokes read as twigs stuck in the crust)
capsule(688, 246, 720, 276, 3.2, hex("#7c3f16"), 0.55);
capsule(706, 264, 732, 270, 2.6, hex("#7c3f16"), 0.45);
// flour dusting settled on the crust
ellipse(448, 118, 78, 18, C.flour, 0.3, 9);
ellipse(596, 150, 58, 14, C.flour, 0.24, 14);
ellipse(700, 220, 42, 13, C.flour, 0.22, 22);
for (let i = 0; i < 46; i++) {
  const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd());
  const fx = loafCX + Math.cos(a) * rr * 210, fy = loafCY - 46 + Math.sin(a) * rr * 66;
  if (loafSdf(fx, fy) < -6) circle(fx, fy, 2 + rnd() * 4, C.flour, 0.5);
}

// hands gripping the board's front edge, fingers wrapped over
const hand = (hx: number, hy: number, flip: number): void => {
  ellipse(hx, hy, 40, 30, creamBall(hx, hy, 40, 30));
  for (let i = -1; i <= 1; i++)
    ellipse(hx + i * 24 * flip, hy - 22, 13, 20, creamBall(hx + i * 24, hy - 22, 16, 22), 1, i * 10 * flip);
  ellipse(hx - 6, hy - 8, 26, 14, C.flour, 0.65, -12);           // floury palms
};
hand(348, 352, 1);
hand(682, 390, -1);

// steam curls rising off the fresh loaf
const steam = (sx: number, sy: number, h: number, sway: number): void => {
  let px0 = sx, py0 = sy;
  for (let i = 1; i <= 14; i++) {
    const t = i / 14;
    const nx = sx + Math.sin(t * Math.PI * 1.7) * sway * t;
    const ny = sy - h * t;
    capsule(px0, py0, nx, ny, 8 - t * 4, C.flour, 0.46 * (1 - t * 0.5));
    px0 = nx; py0 = ny;
  }
};
steam(452, 108, 74, 20);
steam(560, 92, 86, 24);
steam(668, 128, 62, 17);

// sparkles of triumph around the loaf
sparkle(268, 150, 26, hex("#ffcf6e"), 0.95);
sparkle(806, 196, 30, hex("#ffcf6e"), 0.95);
sparkle(742, 96, 19, hex("#ffe3a0"), 0.9);
sparkle(330, 258, 16, hex("#ffe3a0"), 0.85);
sparkle(852, 308, 15, hex("#ffcf6e"), 0.8);

// =====================================================================
// FLOUR IN THE AIR — the cloud that tells the story
// =====================================================================
const puff = (cx: number, cy: number, r: number, a: number): void => {
  for (let i = 0; i < 9; i++) {
    const ang = rnd() * Math.PI * 2, dist = rnd() * r * 0.62;
    softBlob(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist * 0.72,
      r * (0.42 + rnd() * 0.4), r * (0.34 + rnd() * 0.3), C.flour, a);
  }
};
puff(306, 798, 72, 0.38);       // kicked up at the feet
puff(722, 796, 68, 0.34);
puff(196, 606, 66, 0.4);        // still rising off the bag
puff(812, 356, 58, 0.38);       // poof where the loaf is sliding
puff(238, 430, 52, 0.3);
// drifting motes in the window light
for (let i = 0; i < 70; i++) {
  const mx = 120 + rnd() * 640, my = 130 + rnd() * 620;
  circle(mx, my, 1.6 + rnd() * 2.6, hex("#fff8e2"), 0.35 + rnd() * 0.4);
}
// flour specks settled on shoulders and arms
for (let i = 0; i < 60; i++) {
  const a = rnd() * Math.PI * 2;
  const sx = 512 + Math.cos(a) * (120 + rnd() * 70), sy = 600 + Math.sin(a) * 60;
  circle(sx, sy, 2 + rnd() * 4.5, C.flour, 0.55);
}

// =====================================================================
// FINISH — warm vignette, downsample, film grain, PNG encode
// =====================================================================
paint(0, 0, W, W, (x, y) => {
  const q = Math.hypot((x - 512) / 760, (y - 500) / 760);
  return (q * q - 0.42) * 1.5;
}, hex("#4a2c14"), 0.34);

const out = new Uint8ClampedArray(W * W * 3);
for (let y = 0; y < W; y++) {
  for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0;
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
      const i = ((y * S + dy) * CW + (x * S + dx)) * 3;
      r += px[i]; g += px[i + 1]; b += px[i + 2];
    }
    const o = (y * W + x) * 3, n = S * S;
    const grain = (hash2(x, y) - 0.5) * 3;
    // gentle contrast + saturation lift so the robot and loaf still pop
    // at thumbnail size instead of washing into the warm wall
    const avg = (r + g + b) / (3 * n);
    const grade = (v: number): number => {
      const sat = avg + (v / n - avg) * 1.1;
      return (sat - 128) * 1.07 + 128;
    };
    // gentle posterize: invisible at this step, but PNG deflate loves it
    const post = (v: number): number => Math.round((grade(v) + grain) / 3) * 3;
    out[o] = post(r);
    out[o + 1] = post(g);
    out[o + 2] = post(b);
  }
}

// PNG encoder: filter choice per row (min sum of |signed bytes|), zlib deflate
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
const crc32 = (buf: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  const buf = new Uint8Array(12 + len);
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, len);
  for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
  buf.set(data, 8);
  dv.setUint32(8 + len, crc32(buf.subarray(4, 8 + len)));
  return buf;
}
const raw = new Uint8Array(W * (1 + W * 3));
{
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const rowBytes = W * 3;
  const cand = new Uint8Array(rowBytes);
  for (let y = 0; y < W; y++) {
    const row = out.subarray(y * rowBytes, (y + 1) * rowBytes);
    const prev = y > 0 ? out.subarray((y - 1) * rowBytes, y * rowBytes) : null;
    let bestFilter = 0, bestScore = Infinity;
    const best = new Uint8Array(rowBytes);
    for (let f = 0; f <= 4; f++) {
      let score = 0;
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= 3 ? row[i - 3] : 0;
        const b = prev ? prev[i] : 0;
        const c = prev && i >= 3 ? prev[i - 3] : 0;
        const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c);
        const v = (row[i] - pred) & 0xff;
        cand[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) { bestScore = score; bestFilter = f; best.set(cand); }
    }
    raw[y * (1 + rowBytes)] = bestFilter;
    raw.set(best, y * (1 + rowBytes) + 1);
  }
}
const ihdr = new Uint8Array(13);
{
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, W);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", new Uint8Array(0)),
]);

const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "entry.png"), png);
console.log(`entry.png written: ${W}x${W}, ${png.length} bytes`);
