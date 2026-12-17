// Checks that the outline (every vertex and spline control point) stays
// inside the image (color fields are clipped to it), over many random configs and animation frames.
//   node tests/containment.test.js
"use strict";
const core = require("../prob-blob.js");
const C = core.VIEW / 2;
const EPS = 0.011; // coordinates are rounded to 0.01

let checks = 0, worst = -Infinity;
function check(frame, geo, what) {
  const nums = frame.d.match(/-?\d+(\.\d+)?/g).map(Number);
  for (let i = 0; i < nums.length; i += 2) {
    const r = Math.hypot(nums[i] - C, nums[i + 1] - C);
    worst = Math.max(worst, r - geo.limit);
    if (r > geo.limit + EPS) throw new Error(`${what}: outline point at ${r.toFixed(3)} > limit ${geo.limit}`);
    checks++;
  }
  // Color fields are drawn clipped to this outline, so they can't leave it.
  if (frame.fields.length && !frame.fields.every((g) => isFinite(g.cx) && isFinite(g.r) && /^#[0-9a-f]{6}$/i.test(g.color))) {
    throw new Error(`${what}: bad color field ${JSON.stringify(frame.fields)}`);
  }
}

const rng = core.makeRng(12345);
for (let cfg = 0; cfg < 300; cfg++) {
  const opts = core.normalize({ hueDrift: rng() * 120,
    radius: 0.05 + rng() * 0.95, margin: rng() * 0.1, smooth: rng() < 0.5, mix: rng() < 0.7,
  });
  const geo = core.geometry(opts);
  // Worst case: many strong bells at full strength on top of each other.
  const bells = [];
  for (let i = 0; i < 12; i++) {
    const b = core.makeBell(rng, geo, opts.palette, 0, "b" + i);
    b.fixedStrength = b.amplitude * (rng() < 0.5 ? 1 : rng());
    if (i % 3 === 0) b.theta0 = 0.3;
    bells.push(b);
  }
  check(core.renderFrame(bells, 0, 0, geo, opts, { angle: 1, t: 2.5 }), geo, `cfg ${cfg} stacked`);
  // Static samples.
  for (let s = 0; s < 20; s++) check(core.renderFrame(core.sampleStaticBells(rng, geo, opts.palette), 0, 0, geo, opts), geo, `cfg ${cfg} static`);
  // Live animation bells over time.
  const live = [];
  for (let i = 0; i < 6; i++) live.push(core.makeBell(rng, geo, opts.palette, -rng() * 8000, "l" + i));
  for (let t = 0; t < 8000; t += 250) check(core.renderFrame(live, t, t * 0.002 / 16.7, geo, opts, { angle: t, t: t / 9000 }), geo, `cfg ${cfg} t=${t}`);
}
console.log(`OK: ${checks} outline points inside the limit (closest approach ${worst.toFixed(3)} from the edge, negative = inside)`);
