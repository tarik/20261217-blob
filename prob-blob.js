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

  // A new bell. Amplitudes are relative to the base radius, as in the original.
  function makeBell(rng, geo, palette, startTime, id) {
    return {
      id,
      amplitude: geo.base / 8 + rng() * (geo.base / 2 - geo.base / 8),
      sigma: 0.2 + rng() * 0.3,
      theta0: rng() * 2 * Math.PI,
      frequency: 1 + rng() * 2,
      duration: 5000 + rng() * 10000,
      startTime,
      rotationSpeed: -0.005 + rng() * 0.01,
      color: palette[Math.floor(rng() * palette.length)],
      hueDir: rng() < 0.5 ? -1 : 1,
    };
  }

  // Life progress (0..1) and fade-in/out envelope of a bell, or null if dead.
  function bellLife(bell, now) {
    if (bell.fixed) return bell.fixed;
    const p = (now - bell.startTime) / bell.duration;
    if (p < 0 || p > 1) return null;
    return { p, fade: Math.sin(Math.PI * p) };
  }

  // Current strength of a bell (0 when not alive). `phase` is the wave phase.
  function bellStrength(bell, now, phase) {
    if (bell.fixedStrength !== undefined) return bell.fixedStrength;
    const life = bellLife(bell, now);
    if (!life) return 0;
    return bell.amplitude * (0.5 + 0.5 * Math.sin(phase * bell.frequency)) * life.fade;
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
    const n = opts.smooth ? 20 : 100;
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

  // A random still: a handful of bells frozen mid-life, like a paused frame.
  function sampleStaticBells(rng, geo, palette) {
    const count = 2 + Math.floor(rng() * 4); // 2..5
    const bells = [];
    for (let i = 0; i < count; i++) {
      const b = makeBell(rng, geo, palette, 0, "s" + i);
      b.fixedStrength = b.amplitude * (0.3 + 0.7 * rng());
      b.fixed = { p: rng(), fade: 0.55 + 0.45 * rng(), wave: rng() };
      bells.push(b);
    }
    return bells;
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
    const bells = sampleStaticBells(rng, geo, opts.palette);
    const frame = renderFrame(bells, 0, 0, geo, opts, sampleAmbient(rng, opts.palette));
    return frameToSVG(frame, Object.assign({}, rawOpts));
  }

  const core = {
    VIEW, DEFAULTS, PALETTES, BLENDS, makeRng, normalize, geometry, makeBell, bellStrength,
    softClamp, renderFrame, sampleStaticBells, sampleAmbient, frameToSVG, randomStaticSVG,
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
      return ["size", "radius", "margin", "color", "palette", "blend", "blur", "hue-drift", "field-offset", "seed", "smooth", "mix", "static", "paused", "label"];
    }

    constructor() {
      super();
      this._uid = "pb" + (instanceCounter++);
      this._bells = [];
      this._now = 0;          // animation clock (ms), stands still while paused
      this._phase = 0;        // wave phase
      this._lastTs = null;
      this._lastBell = 0;
      this._nextGap = 0;
      this._bellCount = 0;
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
            for (const b of this._bells) b.color = pal[Math.floor(this._rng() * pal.length)];
            this._draw(); }
          break;
        default: this._reset(); // radius, margin, seed, static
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
      this._now = 0;
      this._phase = 0;
      this._lastTs = null;
      this._clearFields();
      if (this.isStatic) {
        this._bells = sampleStaticBells(this._rng, this._geo, o.palette);
        this._ambient = sampleAmbient(this._rng, o.palette);
      } else {
        // Warm start: a couple of bells already mid-life, so the logo is
        // alive from the first frame instead of starting as a plain circle.
        this._bells = [];
        const warm = 2 + Math.floor(this._rng() * 2);
        for (let i = 0; i < warm; i++) {
          const b = makeBell(this._rng, this._geo, o.palette, 0, this._uid + "b" + this._bellCount++);
          b.startTime = -this._rng() * b.duration * 0.6;
          this._bells.push(b);
        }
        this._phase = this._rng() * 2 * Math.PI;
        this._ambient0 = sampleAmbient(this._rng, o.palette);
        this._ambient = Object.assign({}, this._ambient0);
        this._lastBell = 0;
        this._nextGap = 1000 + this._rng() * 2000;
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
      this._now += dt;
      const k = dt / FRAME_MS;
      this._phase += SPEED * k;
      for (const b of this._bells) b.theta0 += b.rotationSpeed * k;
      this._ambient = {
        angle: this._ambient0.angle + (this._now / AMBIENT_TURN_MS) * 2 * Math.PI,
        t: this._ambient0.t + this._now / AMBIENT_COLOR_MS,
      };
      this._bells = this._bells.filter((b) => this._now - b.startTime < b.duration);
      if (this._now - this._lastBell > this._nextGap) {
        const o = this._opts();
        this._bells.push(makeBell(this._rng, this._geo, o.palette, this._now, this._uid + "b" + this._bellCount++));
        this._lastBell = this._now;
        this._nextGap = 1000 + this._rng() * 2000;
      }
      this._draw();
      this._raf = requestAnimationFrame(this._tick);
    }

    _draw() {
      if (!this._geo) return;
      const o = this._opts();
      this._frame = renderFrame(this._bells, this._now, this._phase, this._geo, o, this._ambient);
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
