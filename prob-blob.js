/*!
 * <prob-blob> — the animated Probabilistic AI Collective blob as a drop-in image.
 *
 *   <script src="prob-blob.js" defer></script>
 *   <prob-blob size="200" radius="0.6"></prob-blob>
 *   <prob-blob size="200" mix palette="aurora" blend="screen"></prob-blob>
 *
 * The element sizes like an <img>: it is a square inline-block whose width you
 * set with the `size` attribute or plain CSS (width: 4rem, width: 100%, ...).
 * Everything is drawn in a fixed 100 x 100 viewBox, so it scales with the box,
 * and the bells never reach outside it.
 *
 * Attributes (all optional):
 *   size       CSS length or a number of pixels. Default 150px. CSS width wins.
 *   radius     Diameter of the base circle as a fraction of the image, 0..1. Default 0.6.
 *   margin     Empty border kept around the shape, fraction of the image. Default 0.02.
 *   color      Base fill of the blob. Default var(--prob-blob-color, #3333ff).
 *   mix        Boolean. Multi-colored mode: soft color fields blend inside the blob.
 *   palette    Preset name (probai, aurora, sunset, ocean, candy) or comma-separated
 *              hex colors for the color fields. Default "probai".
 *   blend      mix-blend-mode of the color fields: normal (default), screen,
 *              multiply, overlay, soft-light, color-dodge, hard-light, lighten.
 *   blur       Softness of the blending, in % of the image. Default 8. 0 = none.
 *   hue-drift  How far (degrees, OKLCH hue) each field's color drifts over its
 *              life. Default 40. 0 = fixed colors.
 *   field-offset  Where each bell's color sits: 1 = on the bell's peak (default),
 *              0 = pulled in toward the center.
 *   preset     Motion: calm (default), repel, harmonic or classic (the original).
 *   quality    Boolean. Quality gate: each new bell is the best of several
 *              candidates (spacing, balance, edge) or waits for a better moment.
 *              Static frames always pick the best of several moments.
 *   seed       Integer. Makes the bell sequence (and the static frame) repeatable.
 *   smooth     Boolean. Smooth the outline with a spline.
 *   static     Boolean. Draw one random frame and do not animate.
 *   paused     Boolean. Freeze the animation where it is.
 *   label      Accessible name. Default "Probabilistic AI Collective logo".
 *
 * Users who prefer reduced motion get a random static frame automatically.
 * The animation also pauses while the element is off-screen or the tab is hidden.
 *
 * In Node, `require('./prob-blob.js')` returns the drawing core (used by
 * scripts/build-static-pool.js to pre-render static SVGs).
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------------------
  // Drawing core: pure functions, no DOM. Shared by the element and the build.
  // ---------------------------------------------------------------------------

  const VIEW = 100;          // viewBox is 0 0 VIEW VIEW
  const C = VIEW / 2;        // center
  const PALETTES = {
    probai: ["#3333ff", "#8a3ffc", "#ff4fa3", "#22c3ff", "#5b7bff"],
    aurora: ["#00c2a8", "#3a7bff", "#8a3ffc", "#ff4fd8", "#22e0a0"],
    sunset: ["#ff5f6d", "#ffb347", "#ff3d7f", "#7b2ff7", "#ffd166"],
    ocean:  ["#0057ff", "#00d4ff", "#3333ff", "#00e0a3", "#6a8bff"],
    candy:  ["#ff6ec7", "#7873f5", "#4ade80", "#facc15", "#38bdf8"],
  };
  const BLENDS = ["normal", "screen", "multiply", "overlay", "soft-light", "color-dodge", "hard-light", "lighten", "darken", "color", "hue", "saturation", "luminosity"];
  const DEFAULTS = {
    radius: 0.6,
    margin: 0.02,
    color: "#3333ff",
    palette: PALETTES.probai,
    blend: "normal",
    blur: 8,
    hueDrift: 40,
    fieldOffset: 1,
    smooth: false,
    mix: false,
  };
  const SPEED = 0.002;       // wave phase step per 60 fps frame
  const FRAME_MS = 1000 / 60;
  const MAX_FRAME_MS = 100;  // clamp long gaps (hidden tab, slow frame)
  const AMBIENT_TURN_MS = 40000;   // ambient field circles the center once per 40 s
  const AMBIENT_COLOR_MS = 9000;   // ... and moves to the next palette color every 9 s

  // Small seedable PRNG (mulberry32). Returns floats in [0, 1).
  function makeRng(seed) {
    if (seed === undefined || seed === null || seed === "" || isNaN(seed)) return Math.random;
    let a = (Number(seed) >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function num(v, d) {
    const n = parseFloat(v);
    return isFinite(n) ? n : d;
  }

  // Palette from an attribute value: a preset name or a comma-separated list.
  function parsePalette(v) {
    if (Array.isArray(v)) return v.length ? v : DEFAULTS.palette;
    const s = String(v || "").trim();
    if (!s) return DEFAULTS.palette;
    if (PALETTES[s.toLowerCase()]) return PALETTES[s.toLowerCase()];
    const list = s.split(",").map((c) => c.trim()).filter(Boolean);
    return list.length ? list : DEFAULTS.palette;
  }

  // Normalized options from loose input (attributes or a plain object).
  function normalize(o) {
    o = o || {};
    const blend = String(o.blend || "").trim().toLowerCase();
    return {
      radius: num(o.radius, DEFAULTS.radius),
      margin: num(o.margin, DEFAULTS.margin),
      color: o.color || DEFAULTS.color,
      palette: parsePalette(o.palette),
      blend: BLENDS.indexOf(blend) >= 0 ? blend : DEFAULTS.blend,
      blur: clamp(num(o.blur, DEFAULTS.blur), 0, 40),
      hueDrift: clamp(num(o.hueDrift, DEFAULTS.hueDrift), 0, 360),
      fieldOffset: clamp(num(o.fieldOffset, DEFAULTS.fieldOffset), 0, 1),
      preset: PRESETS[String(o.preset || "").trim().toLowerCase()] ? String(o.preset).trim().toLowerCase() : DEFAULT_PRESET,
      quality: !!o.quality,
      smooth: !!o.smooth,
      mix: !!o.mix,
      label: o.label,
      seed: o.seed,
    };
  }

  // --- Color: OKLCH helpers ---------------------------------------------------
  // Hue drift and the ambient field's palette walk are done in OKLCH, so the
  // colors keep their lightness and vividness instead of going muddy.

  function hexToRgb(hex) {
    let h = String(hex).trim().replace(/^#/, "");
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    const n = parseInt(h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const toGam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

  function rgbToOklch(rgb) {
    const [r, g, b] = rgb.map(toLin);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const A = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI];
  }

  function oklchToLinear(L, Cc, H) {
    const h = (H * Math.PI) / 180;
    const A = Cc * Math.cos(h), B = Cc * Math.sin(h);
    const l = Math.pow(L + 0.3963377774 * A + 0.2158037573 * B, 3);
    const m = Math.pow(L - 0.1055613458 * A - 0.0638541728 * B, 3);
    const s = Math.pow(L - 0.0894841775 * A - 1.2914855480 * B, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ];
  }

  // OKLCH -> hex, reducing chroma until the color fits in sRGB.
  function oklchToHex(lch) {
    const L = clamp(lch[0], 0, 1), H = lch[2];
    let Cc = lch[1];
    let rgb = oklchToLinear(L, Cc, H);
    const inGamut = (c) => c.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
    if (!inGamut(rgb)) {
      let lo = 0, hi = Cc;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        if (inGamut(oklchToLinear(L, mid, H))) lo = mid; else hi = mid;
      }
      rgb = oklchToLinear(L, lo, H);
    }
    return "#" + rgb.map((v) => Math.round(clamp(toGam(clamp(v, 0, 1)), 0, 1) * 255).toString(16).padStart(2, "0")).join("");
  }

  const lchCache = new Map();
  function lchOf(color) {
    if (!lchCache.has(color)) {
      const rgb = hexToRgb(color);
      lchCache.set(color, rgb ? rgbToOklch(rgb) : null);
    }
    return lchCache.get(color);
  }

  // Color with its OKLCH hue turned by `deg` (non-hex colors pass through).
  function shiftHue(color, deg) {
    const lch = lchOf(color);
    if (!lch || !deg) return color;
    return oklchToHex([lch[0], lch[1], lch[2] + deg]);
  }

  // Interpolate two colors in OKLCH along the shorter hue arc.
  function mixOklch(a, b, t) {
    const A = lchOf(a), B = lchOf(b);
    if (!A || !B) return t < 0.5 ? a : b;
    let dh = B[2] - A[2];
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    return oklchToHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + dh * t]);
  }

  // --- Shape ------------------------------------------------------------------

  // Geometry for a given config, in viewBox units.
  //   base:  radius of the undeformed circle
  //   limit: nothing may be drawn farther than this from the center
  //   room:  how far the outline may bulge past the circle (limit - base)
  function geometry(opts) {
    const margin = clamp(num(opts.margin, DEFAULTS.margin), 0, 0.45) * VIEW;
    const limit = C - margin;
    const base = clamp(num(opts.radius, DEFAULTS.radius), 0.05, 1) * C;
    const r = Math.min(base, limit);
    return { base: r, limit, room: Math.max(0, limit - r) };
  }

  function angularDifference(a, b) {
    const d = a - b;
    return Math.atan2(Math.sin(d), Math.cos(d));
  }

  // --- Motion presets -------------------------------------------------------
  //
  // classic   The original: random bells at random angles, any number at once,
  //           sin(pi t) life, strong independent wobble. Lively but often lumpy.
  // calm      (default) Spaced spawn slots (a new bell goes into the largest free
  //           gap, >= 2.5 sigma from its neighbors), 3 to 5 narrower and bolder
  //           bells, an ease-in / hold / ease-out life, a shared wobble tempo,
  //           and evenly staggered spawns. Distinct lobes that breathe calmly.
  // repel     Like calm, but neighboring bells push each other apart, so they
  //           drift into balanced, flower-like spacing while still moving.
  // harmonic  Near-regular lobes (3, 4, 5 or 6) that slowly cross-fade to a new
  //           count every ~13 s. The most "designed", logo-like shapes.
  const PRESETS = {
    classic: {
      maxBells: Infinity, minBells: 0, sigma: [0.2, 0.5], amp: [1 / 8, 1 / 2],
      duration: [5000, 15000], gap: [1000, 3000], rot: 0.005, common: 0,
      env: "sine", depth: 0.5, freqs: null, spacing: 0, warm: [2, 3],
    },
    calm: {
      maxBells: 5, minBells: 3, sigma: [0.16, 0.28], amp: [0.4, 0.5],
      duration: [9000, 14000], gap: [2400, 3200], rot: 0.0004, common: 0.0012,
      env: "ahr", depth: 0.25, freqs: [1.5, 3], spacing: 2.5, warm: [3, 4],
    },
    repel: {
      maxBells: 5, minBells: 3, sigma: [0.16, 0.28], amp: [0.38, 0.5],
      duration: [9000, 15000], gap: [2000, 3000], rot: 0, common: 0.001,
      env: "ahr", depth: 0.25, freqs: [1.5, 3], spacing: 1.6, warm: [3, 4], repel: true,
    },
    harmonic: {
      harmonic: true, counts: [3, 4, 5, 6], period: [11000, 15000], crossfade: 3500,
      amp: [0.34, 0.38], common: 0.0012, env: "ahr", depth: 0.2, freqs: [1.5],
    },
  };
  const PRESET_NAMES = Object.keys(PRESETS);
  const DEFAULT_PRESET = "calm";

  const uniform = (rng, r) => r[0] + rng() * (r[1] - r[0]);
  const pick = (rng, list) => list[Math.floor(rng() * list.length)];
  const smoothstep = (t) => t * t * (3 - 2 * t);

  // Life progress (0..1) and envelope of a bell at `now`, or null if not alive.
  //   sine: sin(pi p), the original swell.
  //   ahr:  quick ease-in, a hold at full height, a slower ease-out.
  function bellLife(bell, now) {
    const p = (now - bell.startTime) / bell.duration;
    if (p < 0 || p > 1) return null;
    let fade;
    if (bell.env === "ahr") {
      const a = bell.attack || 0.22, r = bell.release || 0.35;
      fade = p < a ? smoothstep(p / a) : p > 1 - r ? smoothstep((1 - p) / r) : 1;
    } else {
      fade = Math.sin(Math.PI * p);
    }
    return { p, fade };
  }

  // Current height of a bell (0 when not alive). `phase` is the shared wobble
  // phase; `depth` is how much of the height wobbles (0.5 = the original).
  function bellStrength(bell, now, phase) {
    const life = bellLife(bell, now);
    if (!life) return 0;
    const d = bell.depth === undefined ? 0.5 : bell.depth;
    return bell.amplitude * life.fade * (1 - d + d * Math.sin(phase * bell.frequency));
  }

  // Quality score of a set of bells (lower is better). Each item is
  // { theta, sigma, s } with s the bell's height. Penalizes overlapping bells,
  // a lopsided silhouette, bumps piling into the clamp edge, and too few
  // visible lobes. Used by the optional spawn gate and to pick static frames.
  function scoreShape(items, geo) {
    const vis = items.filter((it) => it.s > 0.05 * geo.base);
    if (!vis.length) return 2;
    const sMax = Math.max(...vis.map((it) => it.s));
    let overlap = 0;
    for (let i = 0; i < vis.length; i++) {
      for (let j = i + 1; j < vis.length; j++) {
        const sep = Math.abs(angularDifference(vis[i].theta, vis[j].theta));
        const need = 2.2 * Math.max(vis[i].sigma, vis[j].sigma);
        if (sep < need) overlap += (1 - sep / need) * (Math.min(vis[i].s, vis[j].s) / sMax);
      }
    }
    let sx = 0, sy = 0, st = 0;
    for (const it of vis) { sx += it.s * Math.cos(it.theta); sy += it.s * Math.sin(it.theta); st += it.s; }
    const balance = vis.length > 1 ? Math.hypot(sx, sy) / st : 1;
    let worst = 0;
    for (let k = 0; k < 72; k++) {
      const t = (k / 72) * 2 * Math.PI;
      let sum = 0;
      for (const it of vis) { const d = angularDifference(t, it.theta); sum += it.s * Math.exp(-(d * d) / (2 * it.sigma * it.sigma)); }
      worst = Math.max(worst, sum);
    }
    const saturation = geo.room > 0 ? Math.max(0, worst / geo.room - 1.4) : 0;
    const strong = vis.filter((it) => it.s > 0.3 * sMax).length;
    return overlap * 1.5 + balance * 0.6 + saturation * 0.5 + (strong < 2 ? 0.5 : 0);
  }

  // The bell simulation for one blob. Deterministic for a given rng.
  class Sim {
    constructor(presetName, rng, geo, palette, opts) {
      this.p = PRESETS[presetName] || PRESETS[DEFAULT_PRESET];
      this.rng = rng;
      this.geo = geo;
      this.palette = palette;
      this.quality = !!(opts && opts.quality);
      this.idPrefix = (opts && opts.idPrefix) || "b";
      this.bells = [];
      this.now = 0;
      this.phase = rng() * 2 * Math.PI;
      this.count = 0;
      this.lastSpawn = 0;
      this.nextGap = 0;
      this.genAngle = rng() * 2 * Math.PI;
      this.lobes = 0;
      this.nextGen = 0;
      this._warmStart();
    }

    _newBell(theta, startTime) {
      const p = this.p, rng = this.rng, base = this.geo.base;
      return {
        id: this.idPrefix + this.count++,
        amplitude: base * uniform(rng, p.amp),
        sigma: uniform(rng, p.sigma),
        theta0: theta,
        frequency: p.freqs ? pick(rng, p.freqs) : 1 + rng() * 2,
        depth: p.depth,
        env: p.env,
        duration: uniform(rng, p.duration),
        startTime,
        rotationSpeed: (rng() * 2 - 1) * p.rot,
        v: 0,
        color: pick(rng, this.palette),
        hueDir: rng() < 0.5 ? -1 : 1,
      };
    }

    alive() { return this.bells.filter((b) => this.now >= b.startTime && this.now - b.startTime < b.duration); }

    // An angle in the largest free gap (with some jitter), or null if it would
    // sit closer than `spacing` sigmas to a live bell.
    _slot(sigma, jitter) {
      const p = this.p, rng = this.rng;
      const live = this.alive();
      if (!p.spacing || !live.length) return rng() * 2 * Math.PI;
      const angs = live.map((b) => ((b.theta0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
      let bestStart = angs[angs.length - 1], bestGap = angs[0] + 2 * Math.PI - angs[angs.length - 1];
      for (let i = 1; i < angs.length; i++) {
        if (angs[i] - angs[i - 1] > bestGap) { bestGap = angs[i] - angs[i - 1]; bestStart = angs[i - 1]; }
      }
      const theta = bestStart + bestGap * (0.5 + (rng() - 0.5) * jitter);
      for (const b of live) {
        if (Math.abs(angularDifference(theta, b.theta0)) < p.spacing * Math.max(sigma, b.sigma)) return null;
      }
      return theta;
    }

    // Spawn one bell now (or at `startTime`), respecting spacing and, if on,
    // the quality gate. Returns false if no acceptable slot was found.
    _spawn(startTime) {
      const tries = this.quality ? 8 : 1;
      let best = null, bestScore = Infinity;
      for (let i = 0; i < tries; i++) {
        const b = this._newBell(0, startTime);
        const theta = this._slot(b.sigma, this.quality ? 0.8 : 0.4);
        if (theta === null) { this.count--; continue; }
        b.theta0 = theta;
        if (!this.quality) { best = b; break; }
        const items = this.alive().map((x) => ({ theta: x.theta0, sigma: x.sigma, s: bellStrength(x, this.now, this.phase) }));
        items.push({ theta: b.theta0, sigma: b.sigma, s: b.amplitude });
        const sc = scoreShape(items, this.geo);
        if (sc < bestScore) { bestScore = sc; best = b; }
      }
      if (!best || (this.quality && bestScore > 1.2)) return false;
      this.bells.push(best);
      return true;
    }

    _generation(startTime) {
      const p = this.p, rng = this.rng, base = this.geo.base;
      const counts = p.counts.filter((n) => n !== this.lobes);
      const n = pick(rng, counts);
      this.lobes = n;
      const period = uniform(rng, p.period);
      const sigma = Math.min(0.32, (2 * Math.PI) / n / 3.2);
      const amp = base * uniform(rng, p.amp);
      // Turn the new lobes half a step from the old ones so they grow in the gaps.
      this.genAngle += Math.PI / n;
      for (let k = 0; k < n; k++) {
        this.bells.push({
          id: this.idPrefix + this.count++,
          amplitude: amp * (0.92 + 0.16 * rng()),
          sigma: sigma * (0.9 + 0.2 * rng()),
          theta0: this.genAngle + (2 * Math.PI * k) / n + (rng() - 0.5) * 0.08,
          frequency: pick(rng, p.freqs), depth: p.depth, env: "ahr",
          attack: p.crossfade / (period + p.crossfade), release: p.crossfade / (period + p.crossfade),
          duration: period + p.crossfade,
          startTime: startTime + k * 150,
          rotationSpeed: 0, v: 0,
          color: pick(rng, this.palette), hueDir: rng() < 0.5 ? -1 : 1,
        });
      }
      this.nextGen = startTime + period;
    }

    _warmStart() {
      const p = this.p, rng = this.rng;
      if (p.harmonic) {
        // Start inside a generation's hold, not during a fade.
        this._generation(-p.crossfade - rng() * 4000);
        return;
      }
      const n = p.warm[0] + Math.floor(rng() * (p.warm[1] - p.warm[0] + 1));
      for (let i = 0; i < n; i++) {
        const b = this._newBell(0, 0);
        const theta = this._slot(b.sigma, 0.4);
        if (theta === null) { this.count--; continue; }
        b.theta0 = theta;
        // Stagger: each warm bell is at a different point of its life.
        b.startTime = -b.duration * (0.25 + 0.5 * (i / Math.max(1, n - 1))) * (0.8 + 0.4 * rng());
        this.bells.push(b);
      }
      this.nextGap = uniform(rng, p.gap) * 0.5;
    }

    step(dt) {
      const p = this.p, rng = this.rng;
      const k = dt / FRAME_MS;
      this.now += dt;
      this.phase += SPEED * k;
      this.genAngle += p.common * k;
      if (p.repel) {
        const live = this.alive();
        for (const a of live) {
          let force = 0;
          const fa = (bellLife(a, this.now) || { fade: 0 }).fade;
          for (const b of live) {
            if (a === b) continue;
            const d = angularDifference(a.theta0, b.theta0);
            const w = 1.4 * (a.sigma + b.sigma);
            const fb = (bellLife(b, this.now) || { fade: 0 }).fade;
            force += Math.sign(d) * Math.exp(-(d * d) / (2 * w * w)) * fb;
          }
          a.v = a.v * Math.pow(0.95, k) + force * fa * 0.00035 * k;
          a.v = clamp(a.v, -0.01, 0.01);
        }
      }
      for (const b of this.bells) b.theta0 += (p.common + b.rotationSpeed + (b.v || 0)) * k;
      this.bells = this.bells.filter((b) => this.now - b.startTime < b.duration);

      if (p.harmonic) {
        if (this.now >= this.nextGen) this._generation(this.now);
        return;
      }
      if (this.now - this.lastSpawn > this.nextGap) {
        const n = this.alive().length;
        this.lastSpawn = this.now;
        if (n >= p.maxBells) { this.nextGap = 400; return; }
        if (this._spawn(this.now)) {
          this.nextGap = n + 1 < p.minBells ? 800 + rng() * 400 : uniform(rng, p.gap);
        } else {
          this.nextGap = 400; // no good slot yet; try again shortly
        }
      }
    }

    snapshot() {
      return { bells: this.bells.map((b) => Object.assign({}, b)), now: this.now, phase: this.phase };
    }

    score() {
      const items = this.alive().map((b) => ({ theta: b.theta0, sigma: b.sigma, s: bellStrength(b, this.now, this.phase) }));
      return scoreShape(items, this.geo);
    }
  }

  // A random still: run the preset's simulation and keep the best-looking of
  // several moments (by scoreShape), so static logos are well-formed.
  function sampleStatic(presetName, rng, geo, palette, candidates) {
    const sim = new Sim(presetName, rng, geo, palette, { idPrefix: "s" });
    const n = candidates || 10;
    const first = 4000 + rng() * 6000;
    let best = null, bestScore = Infinity, t = 0;
    for (let i = 0; i < n; i++) {
      const until = first + i * (1500 + rng() * 1500);
      while (t < until) { sim.step(50); t += 50; }
      const sc = sim.score();
      if (sc < bestScore) { bestScore = sc; best = sim.snapshot(); }
    }
    return best;
  }

  // Containment: soft-clamp the summed bump into [0, room) with tanh. Small
  // bumps pass through almost unchanged; big ones approach the edge smoothly
  // instead of flattening against it, and can never cross it.
  function softClamp(sum, room) {
    return room > 0 ? room * Math.tanh(sum / room) : 0;
  }

  function radiusAt(theta, bells, strengths, geo) {
    let sum = 0;
    for (let i = 0; i < bells.length; i++) {
      const s = strengths[i];
      if (s === 0) continue;
      const d = angularDifference(theta, bells[i].theta0);
      const sg = bells[i].sigma;
      sum += s * Math.exp(-(d * d) / (2 * sg * sg));
    }
    return geo.base + softClamp(sum, geo.room);
  }

  const f = (v) => Math.round(v * 100) / 100;

  // Clamp a point into the disk of radius `limit`. Used on spline control
  // points: a Bezier segment stays inside the convex hull of its control
  // points, so if they are all inside the (convex) disk, so is the curve.
  function clampToDisk(x, y, limit) {
    const dx = x - C, dy = y - C;
    const d = Math.hypot(dx, dy);
    if (d <= limit || d === 0) return [x, y];
    const k = limit / d;
    return [C + dx * k, C + dy * k];
  }

  function outlinePath(points, smooth, limit) {
    const n = points.length;
    if (!smooth) {
      let d = "M" + f(points[0].x) + " " + f(points[0].y);
      for (let i = 1; i < n; i++) d += "L" + f(points[i].x) + " " + f(points[i].y);
      return d + "Z";
    }
    // Catmull-Rom spline as cubic Beziers.
    let d = "M" + f(points[0].x) + " " + f(points[0].y);
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n], p1 = points[i];
      const p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
      const c1 = clampToDisk(p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6, limit);
      const c2 = clampToDisk(p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6, limit);
      d += "C" + f(c1[0]) + " " + f(c1[1]) + " " + f(c2[0]) + " " + f(c2[1]) + " " + f(p2.x) + " " + f(p2.y);
    }
    return d + "Z";
  }

  // The ambient fields: two slow colors on opposite sides of the center that
  // circle around and walk through the palette (half a palette apart), so the
  // blob is always multi-colored and keeps moving even when the shape is calm.
  // `ambient` = { angle (rad), t (palette position, 1 = one color step) }.
  function ambientFields(ambient, geo, opts) {
    const pal = opts.palette, n = pal.length;
    const out = [];
    for (let k = 0; k < 2; k++) {
      const t = (((ambient.t + (k * n) / 2) % n) + n) % n;
      const i = Math.floor(t);
      const color = n > 1 ? mixOklch(pal[i], pal[(i + 1) % n], t - i) : pal[0];
      const a = ambient.angle + k * Math.PI;
      const dist = geo.base * 0.45;
      out.push({
        id: "amb" + k, color, alpha: 0.6, r: geo.base * 1.05,
        cx: C + dist * Math.cos(a), cy: C + dist * Math.sin(a),
      });
    }
    return out;
  }

  // Compute one frame: the outline path and, in mix mode, the color fields.
  // Color fields are clipped to the outline when drawn, so they never leave it.
  function renderFrame(bells, now, phase, geo, opts, ambient) {
    const strengths = bells.map((b) => bellStrength(b, now, phase));
    // Smoothing uses fewer points + a spline; 48 still resolves narrow bells.
    const n = opts.smooth ? 48 : 100;
    const points = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 2 * Math.PI;
      const r = radiusAt(t, bells, strengths, geo);
      points.push({ x: C + r * Math.cos(t), y: C + r * Math.sin(t) });
    }
    const frame = { d: outlinePath(points, opts.smooth, geo.limit), fields: [] };
    if (!opts.mix) return frame;

    if (ambient) frame.fields.push(...ambientFields(ambient, geo, opts));
    for (let i = 0; i < bells.length; i++) {
      const b = bells[i];
      const life = bellLife(b, now);
      if (!life || life.fade <= 0) continue;
      // One soft color field per bell: inside the blob, near its bulge but
      // pulled toward the center. It swells and fades with the bell's life,
      // breathes a little with its wave, and turns with its rotation.
      // Intensity follows the bell's actual height right now (life x wave),
      // so the most saturated point rides the bulge as it grows and shrinks.
      const h = clamp(strengths[i] / (geo.base * 0.25), 0, 1);
      if (h <= 0) continue;
      const edge = radiusAt(b.theta0, bells, strengths, geo);
      // field-offset 1 puts the field's center on the bell's peak (the outline
      // at the bell's angle); 0 pulls it in to 55% of that radius.
      const dist = edge * (0.55 + 0.45 * opts.fieldOffset);
      frame.fields.push({
        id: b.id,
        color: shiftHue(b.color, opts.hueDrift * b.hueDir * (life.p - 0.5)),
        alpha: Math.pow(h, 0.7),
        // Large enough to reach past the center, so bell colors meet and
        // blend there; the gradient's soft rim does the mixing.
        r: edge * (0.9 + 0.35 * h),
        cx: C + dist * Math.cos(b.theta0), cy: C + dist * Math.sin(b.theta0),
      });
    }
    return frame;
  }

  function sampleAmbient(rng, palette) {
    return { angle: rng() * 2 * Math.PI, t: rng() * palette.length };
  }

  // Gradient used by every color field: solid in the middle, fading smoothly
  // to transparent at the rim, so neighboring fields melt into each other.
  const FIELD_STOPS = [[0, 1], [0.3, 0.8], [0.65, 0.35], [1, 0]];

  // Standalone SVG document for a frame (save button, static pool).
  function frameToSVG(frame, rawOpts) {
    const opts = normalize(rawOpts);
    const color = rawOpts.color || DEFAULTS.color;
    const title = opts.label || "Probabilistic AI Collective logo";
    let body = `<path d="${frame.d}" fill="${escapeAttr(color)}"/>`;
    let defs = "";
    if (frame.fields.length) {
      defs += `<clipPath id="pb-clip"><path d="${frame.d}"/></clipPath>`;
      if (opts.blur > 0) defs += blurFilterSVG(opts.blur);
      let circles = "";
      frame.fields.forEach((g, i) => {
        const id = "pb-f" + i;
        defs += `<radialGradient id="${id}">` +
          FIELD_STOPS.map(([o, a]) => `<stop offset="${o}" stop-color="${g.color}" stop-opacity="${a}"/>`).join("") +
          `</radialGradient>`;
        circles += `<circle cx="${f(g.cx)}" cy="${f(g.cy)}" r="${f(g.r)}" fill="url(#${id})" opacity="${f(g.alpha)}"` +
          (opts.blend !== "normal" ? ` style="mix-blend-mode:${opts.blend}"` : "") + `/>`;
      });
      body += `<g clip-path="url(#pb-clip)"><g${opts.blur > 0 ? ' filter="url(#pb-blur)"' : ""}>${circles}</g></g>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" role="img" aria-label="${escapeAttr(title)}">` +
      `<title>${escapeText(title)}</title>` + (defs ? `<defs>${defs}</defs>` : "") + body + `</svg>`;
  }

  function blurFilterSVG(blur) {
    return `<filter id="pb-blur" filterUnits="userSpaceOnUse" x="-20" y="-20" width="140" height="140" color-interpolation-filters="sRGB">` +
      `<feGaussianBlur stdDeviation="${f(blur)}"/></filter>`;
  }

  function escapeAttr(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
  function escapeText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  // Render a random static SVG string in one call.
  function randomStaticSVG(rawOpts) {
    const opts = normalize(rawOpts);
    const rng = makeRng(opts.seed);
    const geo = geometry(opts);
    const snap = sampleStatic(opts.preset, rng, geo, opts.palette);
    const frame = renderFrame(snap.bells, snap.now, snap.phase, geo, opts, sampleAmbient(rng, opts.palette));
    return frameToSVG(frame, Object.assign({}, rawOpts));
  }

  const core = {
    VIEW, DEFAULTS, PALETTES, BLENDS, PRESETS, PRESET_NAMES, makeRng, normalize, geometry, Sim,
    bellStrength, scoreShape, softClamp, renderFrame, sampleStatic, sampleAmbient, frameToSVG, randomStaticSVG,
    shiftHue, mixOklch,
  };

  if (typeof module === "object" && module.exports) module.exports = core;
  if (typeof window === "undefined" || !window.customElements) return;

  // ---------------------------------------------------------------------------
  // <prob-blob> custom element
  // ---------------------------------------------------------------------------

  const SVG_NS = "http://www.w3.org/2000/svg";
  const STYLE = `
    :host {
      display: inline-block;
      width: var(--prob-blob-size, 150px);
      aspect-ratio: 1 / 1;
      line-height: 0;
      vertical-align: middle;
      contain: content;
    }
    :host([hidden]) { display: none; }
    svg { display: block; width: 100%; height: 100%; overflow: hidden; }
    .base { fill: var(--prob-blob-color, ${DEFAULTS.color}); }
  `;
  const reducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  let instanceCounter = 0;

  const el = (name, attrs) => {
    const e = document.createElementNS(SVG_NS, name);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    return e;
  };

  class ProbBlob extends HTMLElement {
    static get observedAttributes() {
      return ["size", "radius", "margin", "color", "palette", "blend", "blur", "hue-drift", "field-offset", "preset", "quality", "seed", "smooth", "mix", "static", "paused", "label"];
    }

    constructor() {
      super();
      this._uid = "pb" + (instanceCounter++);
      this._sim = null;       // bell simulation (animated mode)
      this._state = null;     // what is drawn: the sim, or a static snapshot
      this._lastTs = null;
      this._raf = 0;
      this._visible = true;
      this._connected = false;
      this._fieldEls = new Map();

      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = STYLE;
      const u = this._uid;
      this._svg = el("svg", { viewBox: `0 0 ${VIEW} ${VIEW}`, "aria-hidden": "true", focusable: "false" });
      const defs = el("defs");
      this._defs = defs;
      this._clipPath = el("path");
      const clip = el("clipPath", { id: u + "-clip" });
      clip.appendChild(this._clipPath);
      this._blurEl = el("feGaussianBlur", { stdDeviation: DEFAULTS.blur });
      const filter = el("filter", {
        id: u + "-blur", filterUnits: "userSpaceOnUse", x: -20, y: -20, width: 140, height: 140,
        "color-interpolation-filters": "sRGB",
      });
      filter.appendChild(this._blurEl);
      defs.append(clip, filter);
      this._path = el("path", { class: "base" });
      this._colors = el("g", { "clip-path": `url(#${u}-clip)` });
      this._fields = el("g", { filter: `url(#${u}-blur)` });
      this._colors.appendChild(this._fields);
      this._svg.append(defs, this._path, this._colors);
      shadow.append(style, this._svg);

      this._tick = this._tick.bind(this);
      this._onVisibility = () => { this._lastTs = null; this._schedule(); };
      this._onMotionPref = () => this._reset();
    }

    connectedCallback() {
      this._connected = true;
      if (!this.hasAttribute("role")) this.setAttribute("role", "img");
      this._applyLabel();
      this._applySize();
      this._applyColor();
      this._applyLook();
      document.addEventListener("visibilitychange", this._onVisibility);
      if (reducedMotion) {
        if (reducedMotion.addEventListener) reducedMotion.addEventListener("change", this._onMotionPref);
        else reducedMotion.addListener(this._onMotionPref);
      }
      if ("IntersectionObserver" in window) {
        this._io = new IntersectionObserver((entries) => {
          this._visible = entries[entries.length - 1].isIntersecting;
          this._lastTs = null;
          this._schedule();
        });
        this._io.observe(this);
      }
      this._reset();
    }

    disconnectedCallback() {
      this._connected = false;
      cancelAnimationFrame(this._raf);
      this._raf = 0;
      document.removeEventListener("visibilitychange", this._onVisibility);
      if (reducedMotion) {
        if (reducedMotion.removeEventListener) reducedMotion.removeEventListener("change", this._onMotionPref);
        else reducedMotion.removeListener(this._onMotionPref);
      }
      if (this._io) { this._io.disconnect(); this._io = null; }
    }

    attributeChangedCallback(name, oldV, newV) {
      if (!this._connected || oldV === newV) return;
      switch (name) {
        case "size": this._applySize(); break;
        case "label": this._applyLabel(); break;
        case "color": this._applyColor(); break;
        case "paused": this._lastTs = null; this._schedule(); break;
        case "blend": case "blur": this._applyLook(); break;
        case "smooth": case "mix": case "hue-drift": case "field-offset": this._applyLook(); this._draw(); break;
        case "palette":
          // Recolor live bells without restarting the animation.
          { const pal = this._opts().palette;
            if (this._sim) this._sim.palette = pal;
            for (const b of this._state.bells) b.color = pal[Math.floor(this._rng() * pal.length)];
            this._draw(); }
          break;
        default: this._reset(); // radius, margin, preset, quality, seed, static
      }
    }

    // --- public API --------------------------------------------------------

    get isStatic() {
      return this.hasAttribute("static") || !!(reducedMotion && reducedMotion.matches);
    }
    get paused() { return this.hasAttribute("paused"); }
    set paused(v) { this.toggleAttribute("paused", !!v); }
    play() { this.paused = false; }
    pause() { this.paused = true; }
    /** Draw a fresh random static frame (in static mode) or restart the animation. */
    reshuffle() { this._reset(); }
    /** The current frame as a standalone SVG document string. */
    toSVG() {
      const o = this._opts();
      return frameToSVG(this._frame || { d: "", fields: [] }, Object.assign({}, o, {
        color: this.getAttribute("color") || getComputedStyle(this._path).fill || DEFAULTS.color,
        label: this._label(),
      }));
    }

    // --- internals ---------------------------------------------------------

    _opts() {
      return normalize({
        radius: this.getAttribute("radius"),
        margin: this.getAttribute("margin"),
        palette: this.getAttribute("palette"),
        blend: this.getAttribute("blend"),
        blur: this.getAttribute("blur"),
        hueDrift: this.getAttribute("hue-drift"),
        fieldOffset: this.getAttribute("field-offset"),
        preset: this.getAttribute("preset"),
        quality: this.hasAttribute("quality"),
        smooth: this.hasAttribute("smooth"),
        mix: this.hasAttribute("mix"),
      });
    }

    _label() { return this.getAttribute("label") || "Probabilistic AI Collective logo"; }
    _applyLabel() { this.setAttribute("aria-label", this._label()); }

    _applySize() {
      const s = this.getAttribute("size");
      if (s === null || s.trim() === "") this.style.removeProperty("--prob-blob-size");
      else this.style.setProperty("--prob-blob-size", /^\s*[\d.]+\s*$/.test(s) ? s.trim() + "px" : s);
    }

    _applyColor() {
      const c = this.getAttribute("color");
      if (c) this._path.style.fill = c; else this._path.style.removeProperty("fill");
    }

    _applyLook() {
      const o = this._opts();
      this._colors.style.display = o.mix ? "" : "none";
      this._blurEl.setAttribute("stdDeviation", o.blur);
      if (o.blur > 0) this._fields.setAttribute("filter", `url(#${this._uid}-blur)`);
      else this._fields.removeAttribute("filter");
      for (const c of this._fieldEls.values()) c.circle.style.mixBlendMode = o.blend === "normal" ? "" : o.blend;
    }

    _reset() {
      if (!this._connected) return;
      const o = this._opts();
      this._geo = geometry(o);
      this._rng = makeRng(this.getAttribute("seed"));
      this._lastTs = null;
      this._clearFields();
      if (this.isStatic) {
        // Best-looking of several simulated moments (see sampleStatic).
        this._sim = null;
        this._state = sampleStatic(o.preset, this._rng, this._geo, o.palette);
        this._ambient = sampleAmbient(this._rng, o.palette);
      } else {
        // The simulation warm-starts with bells already mid-life, so the logo
        // is alive from the first frame instead of starting as a plain circle.
        this._sim = new Sim(o.preset, this._rng, this._geo, o.palette, { quality: o.quality, idPrefix: this._uid + "b" });
        this._state = this._sim;
        this._ambient0 = sampleAmbient(this._rng, o.palette);
        this._ambient = Object.assign({}, this._ambient0);
      }
      this._draw();
      this._schedule();
    }

    _running() {
      return this._connected && !this.isStatic && !this.paused && this._visible && !document.hidden;
    }

    _schedule() {
      if (this._running()) {
        if (!this._raf) this._raf = requestAnimationFrame(this._tick);
      } else if (this._raf) {
        cancelAnimationFrame(this._raf);
        this._raf = 0;
      }
    }

    _tick(ts) {
      this._raf = 0;
      if (!this._running()) return;
      const dt = this._lastTs === null ? FRAME_MS : Math.min(ts - this._lastTs, MAX_FRAME_MS);
      this._lastTs = ts;
      this._sim.step(dt);
      this._ambient = {
        angle: this._ambient0.angle + (this._sim.now / AMBIENT_TURN_MS) * 2 * Math.PI,
        t: this._ambient0.t + this._sim.now / AMBIENT_COLOR_MS,
      };
      this._draw();
      this._raf = requestAnimationFrame(this._tick);
    }

    _draw() {
      if (!this._geo) return;
      const o = this._opts();
      const st = this._state;
      this._frame = renderFrame(st.bells, st.now, st.phase, this._geo, o, this._ambient);
      this._path.setAttribute("d", this._frame.d);
      if (o.mix) this._clipPath.setAttribute("d", this._frame.d);
      this._drawFields(this._frame.fields, o);
    }

    _drawFields(fields, o) {
      const seen = new Set();
      fields.forEach((g, i) => {
        seen.add(g.id);
        let item = this._fieldEls.get(g.id);
        if (!item) {
          const id = this._uid + "-f" + (this._fieldSeq = (this._fieldSeq || 0) + 1);
          const grad = el("radialGradient", { id });
          const stops = FIELD_STOPS.map(([off, a]) => el("stop", { offset: off, "stop-opacity": a }));
          grad.append(...stops);
          this._defs.appendChild(grad);
          const circle = el("circle", { fill: `url(#${id})` });
          if (o.blend !== "normal") circle.style.mixBlendMode = o.blend;
          item = { grad, stops, circle, color: null };
          this._fieldEls.set(g.id, item);
        }
        // Keep draw order: ambient first, then bells in age order.
        if (this._fields.children[i] !== item.circle) this._fields.insertBefore(item.circle, this._fields.children[i] || null);
        if (item.color !== g.color) {
          for (const s of item.stops) s.setAttribute("stop-color", g.color);
          item.color = g.color;
        }
        item.circle.setAttribute("cx", f(g.cx));
        item.circle.setAttribute("cy", f(g.cy));
        item.circle.setAttribute("r", f(g.r));
        item.circle.setAttribute("opacity", f(g.alpha));
      });
      for (const [id, item] of this._fieldEls) {
        if (!seen.has(id)) { item.circle.remove(); item.grad.remove(); this._fieldEls.delete(id); }
      }
    }

    _clearFields() {
      for (const item of this._fieldEls.values()) { item.circle.remove(); item.grad.remove(); }
      this._fieldEls.clear();
    }
  }

  root.ProbBlob = Object.assign(ProbBlob, { core });
  if (!customElements.get("prob-blob")) customElements.define("prob-blob", ProbBlob);
})(typeof window !== "undefined" ? window : globalThis);
