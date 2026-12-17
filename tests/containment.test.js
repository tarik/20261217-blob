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
for (let cfg = 0; cfg < 60; cfg++) {
  const opts = core.normalize({ hueDrift: rng() * 120,
    radius: 0.05 + rng() * 0.95, margin: rng() * 0.1, smooth: rng() < 0.5, mix: rng() < 0.7,
  });
  const geo = core.geometry(opts);
  // Worst case: many strong bells at full height on top of each other.
  const bells = [];
  for (let i = 0; i < 12; i++) {
    bells.push({ id: "b" + i, amplitude: geo.base * (0.2 + 0.3 * rng()), sigma: 0.15 + rng() * 0.35,
      theta0: i % 3 === 0 ? 0.3 : rng() * 6.3, frequency: 1, depth: 0, env: "sine",
      startTime: -500, duration: 1000, color: "#3333ff", hueDir: 1 });
  }
  check(core.renderFrame(bells, 0, 0, geo, opts, { angle: 1, t: 2.5 }), geo, `cfg ${cfg} stacked`);
  // Every preset's live simulation, with and without the quality gate.
  for (const preset of core.PRESET_NAMES) {
    const sim = new core.Sim(preset, rng, geo, opts.palette, { quality: rng() < 0.5 });
    for (let t = 0; t < 30000; t += 50) {
      sim.step(50);
      if (t % 500 === 0) check(core.renderFrame(sim.bells, sim.now, sim.phase, geo, opts, { angle: t, t: t / 9000 }), geo, `cfg ${cfg} ${preset} t=${t}`);
    }
    const snap = core.sampleStatic(preset, rng, geo, opts.palette, 4);
    check(core.renderFrame(snap.bells, snap.now, snap.phase, geo, opts), geo, `cfg ${cfg} ${preset} static`);
  }
}
console.log(`OK: ${checks} outline points inside the limit (closest approach ${worst.toFixed(3)} from the edge, negative = inside)`);
