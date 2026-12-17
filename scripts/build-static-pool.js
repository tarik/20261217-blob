#!/usr/bin/env node
// Pre-renders pools of random static blob SVGs for places that can't run the
// component (or where you want a plain <img>). static/random.js then picks
// one at random on each page load.
//
//   node scripts/build-static-pool.js [count=50]
//
//   static/blob-NN.svg      plain blob in the logo color
//   static/mix/blob-NN.svg  multi-colored blob (mix, default palette)
//
// Output is deterministic (seeds 1..count), so re-running only changes files
// when the drawing code changes.
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("../prob-blob.js");

const count = parseInt(process.argv[2] || "50", 10);
const pad = String(count - 1).length;
const pools = [
  { dir: "static", opts: {} },
  { dir: "static/mix", opts: { mix: true, smooth: true } },
];
for (const pool of pools) {
  const outDir = path.join(__dirname, "..", pool.dir);
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) if (/^blob-\d+\.svg$/.test(f)) fs.unlinkSync(path.join(outDir, f));
  for (let i = 0; i < count; i++) {
    const svg = core.randomStaticSVG(Object.assign({ seed: i + 1 }, pool.opts));
    fs.writeFileSync(path.join(outDir, `blob-${String(i).padStart(pad, "0")}.svg`), svg + "\n");
  }
  console.log(`Wrote ${count} SVGs to ${pool.dir}/`);
}
fs.writeFileSync(path.join(__dirname, "..", "static", "pool.json"), JSON.stringify({ count, pad, pools: pools.map((p) => p.dir) }) + "\n");
