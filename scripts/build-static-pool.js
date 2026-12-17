#!/usr/bin/env node
// Pre-renders a pool of random static blob SVGs into static/ for places that
// can't run the component (or where you want a plain <img>). static/random.js
// then picks one at random on each page load.
//
//   node scripts/build-static-pool.js [count=50]
//
// Output is deterministic (seeds 1..count), so re-running only changes files
// when the drawing code changes.
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("../prob-blob.js");

const count = parseInt(process.argv[2] || "50", 10);
const outDir = path.join(__dirname, "..", "static");
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (/^blob-\d+\.svg$/.test(f)) fs.unlinkSync(path.join(outDir, f));

const pad = String(count - 1).length;
for (let i = 0; i < count; i++) {
  const svg = core.randomStaticSVG({ seed: i + 1 });
  fs.writeFileSync(path.join(outDir, `blob-${String(i).padStart(pad, "0")}.svg`), svg + "\n");
}
fs.writeFileSync(path.join(outDir, "pool.json"), JSON.stringify({ count, pad }) + "\n");
console.log(`Wrote ${count} SVGs to ${path.relative(process.cwd(), outDir)}/`);
