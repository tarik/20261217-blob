/*!
 * <prob-blob> — the animated Probabilistic AI Collective blob as a drop-in image.
 *
 *   <script src="prob-blob.js" defer></script>
 *   <prob-blob size="200" radius="0.6"></prob-blob>
 *
 * The element sizes like an <img>: it is a square inline-block whose width you
 * set with the `size` attribute or plain CSS (width: 4rem, width: 100%, ...).
 * Everything is drawn in a fixed 100 x 100 viewBox, so it scales with the box,
 * and the bells (and their glows) never reach outside it.
 *
 * Attributes (all optional):
 *   size      CSS length or a number of pixels. Default 150px. CSS width wins.
 *   radius    Diameter of the base circle as a fraction of the image, 0..1. Default 0.6.
 *   margin    Empty border kept around the shape, fraction of the image. Default 0.02.
 *   color     Fill of the blob. Default var(--prob-blob-color, #3333ff).
 *   palette   Comma-separated glow colors used with `mix`.
 *   seed      Integer. Makes the bell sequence (and the static frame) repeatable.
 *   smooth    Boolean. Smooth the outline with a spline.
 *   mix       Boolean. Color mixing: draw a colored glow at each bell.
 *   static    Boolean. Draw one random frame and do not animate.
 *   paused    Boolean. Freeze the animation where it is.
 *   label     Accessible name. Default "Probabilistic AI Collective logo".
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
  const DEFAULTS = {
    radius: 0.6,
    margin: 0.02,
    color: "#3333ff",
    palette: ["#FF5733", "#33FF57", "#3357FF", "#FF33A8", "#A833FF", "#33FFF3"],
    smooth: false,
    mix: false,
  };
  const SPEED = 0.002;       // wave phase step per 60 fps frame
  const FRAME_MS = 1000 / 60;
  const MAX_FRAME_MS = 100;  // clamp long gaps (hidden tab, slow frame)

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

  function num(v, d) {
    const n = parseFloat(v);
    return isFinite(n) ? n : d;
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
    };
  }

  // Current strength of a bell (0 when not alive). `phase` is the wave phase.
  function bellStrength(bell, now, phase) {
    if (bell.fixedStrength !== undefined) return bell.fixedStrength;
    const p = (now - bell.startTime) / bell.duration;
    if (p < 0 || p > 1) return 0;
    return bell.amplitude * (0.5 + 0.5 * Math.sin(phase * bell.frequency)) * Math.sin(Math.PI * p);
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

  // Compute one frame: the outline path and the glows (if mixing).
  function renderFrame(bells, now, phase, geo, opts) {
    const strengths = bells.map((b) => bellStrength(b, now, phase));
    const n = opts.smooth ? 20 : 100;
    const points = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * 2 * Math.PI;
      const r = radiusAt(t, bells, strengths, geo);
      points.push({ x: C + r * Math.cos(t), y: C + r * Math.sin(t) });
    }
    const frame = { d: outlinePath(points, opts.smooth, geo.limit), glows: [] };
    if (opts.mix) {
      for (let i = 0; i < bells.length; i++) {
        const s = strengths[i];
        if (s <= 0) continue;
        const b = bells[i];
        // Glow sits on the outline at the bell's angle with radius = strength,
        // like the original. To stay inside the image it is capped in size and
        // slid inward just enough that its far edge stays within `limit`.
        const g = Math.min(s, geo.limit * 0.4);
        const edge = radiusAt(b.theta0, bells, strengths, geo);
        const dist = Math.max(0, Math.min(edge, geo.limit - g));
        frame.glows.push({
          id: b.id, color: b.color, r: g,
          cx: C + dist * Math.cos(b.theta0), cy: C + dist * Math.sin(b.theta0),
        });
      }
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
      bells.push(b);
    }
    return bells;
  }

  function gradientId(color, prefix) {
    return (prefix || "pb") + "-g-" + String(color).replace(/[^a-zA-Z0-9]/g, "");
  }

  // Standalone SVG document for a frame (save button, static pool).
  function frameToSVG(frame, opts) {
    const color = opts.color || DEFAULTS.color;
    const title = opts.label || "Probabilistic AI Collective logo";
    let defs = "", glows = "";
    const used = {};
    for (const g of frame.glows) {
      const id = gradientId(g.color);
      if (!used[id]) {
        used[id] = true;
        defs += `<radialGradient id="${id}"><stop offset="0" stop-color="${g.color}"/>` +
                `<stop offset="1" stop-color="${g.color}" stop-opacity="0.5"/></radialGradient>`;
      }
      glows += `<circle cx="${f(g.cx)}" cy="${f(g.cy)}" r="${f(g.r)}" fill="url(#${id})" opacity="0.8"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEW} ${VIEW}" role="img" aria-label="${escapeAttr(title)}">` +
      `<title>${escapeText(title)}</title>` +
      (defs ? `<defs>${defs}</defs>` : "") +
      `<path d="${frame.d}" fill="${escapeAttr(color)}"/>` +
      (glows ? `<g>${glows}</g>` : "") +
      `</svg>`;
  }

  function escapeAttr(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
  function escapeText(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }

  // Render a random static SVG string in one call.
  function randomStaticSVG(opts) {
    opts = Object.assign({}, DEFAULTS, opts || {});
    const rng = makeRng(opts.seed);
    const geo = geometry(opts);
    const bells = sampleStaticBells(rng, geo, opts.palette);
    return frameToSVG(renderFrame(bells, 0, 0, geo, opts), opts);
  }

  const core = {
    VIEW, DEFAULTS, makeRng, geometry, makeBell, bellStrength, softClamp,
    renderFrame, sampleStaticBells, frameToSVG, randomStaticSVG,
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
    path { fill: var(--prob-blob-color, ${DEFAULTS.color}); }
  `;
  const reducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  let instanceCounter = 0;

  class ProbBlob extends HTMLElement {
    static get observedAttributes() {
      return ["size", "radius", "margin", "color", "palette", "seed", "smooth", "mix", "static", "paused", "label"];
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
      this._glowEls = new Map();

      const shadow = this.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = STYLE;
      this._svg = document.createElementNS(SVG_NS, "svg");
      this._svg.setAttribute("viewBox", `0 0 ${VIEW} ${VIEW}`);
      this._svg.setAttribute("aria-hidden", "true");
      this._svg.setAttribute("focusable", "false");
      this._defs = document.createElementNS(SVG_NS, "defs");
      this._path = document.createElementNS(SVG_NS, "path");
      this._glowGroup = document.createElementNS(SVG_NS, "g");
      this._svg.append(this._defs, this._path, this._glowGroup);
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
        case "smooth": case "mix": this._draw(); break;
        default: this._reset(); // radius, margin, palette, seed, static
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
      return frameToSVG(this._frame || { d: "", glows: [] }, {
        color: this.getAttribute("color") || getComputedStyle(this._path).fill || DEFAULTS.color,
        label: this._label(),
      });
    }

    // --- internals ---------------------------------------------------------

    _opts() {
      const pal = (this.getAttribute("palette") || "").split(",").map((s) => s.trim()).filter(Boolean);
      return {
        radius: this.getAttribute("radius"),
        margin: this.getAttribute("margin"),
        palette: pal.length ? pal : DEFAULTS.palette,
        smooth: this.hasAttribute("smooth"),
        mix: this.hasAttribute("mix"),
      };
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

    _reset() {
      if (!this._connected) return;
      const o = this._opts();
      this._geo = geometry(o);
      this._rng = makeRng(this.getAttribute("seed"));
      this._now = 0;
      this._phase = 0;
      this._lastTs = null;
      this._clearGlows();
      if (this.isStatic) {
        this._bells = sampleStaticBells(this._rng, this._geo, o.palette);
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
      this._frame = renderFrame(this._bells, this._now, this._phase, this._geo, o);
      this._path.setAttribute("d", this._frame.d);
      this._drawGlows(this._frame.glows);
    }

    _gradient(color) {
      const id = gradientId(color, this._uid);
      if (!this._defs.querySelector("#" + id)) {
        const g = document.createElementNS(SVG_NS, "radialGradient");
        g.id = id;
        const s1 = document.createElementNS(SVG_NS, "stop");
        s1.setAttribute("offset", "0");
        s1.setAttribute("stop-color", color);
        const s2 = document.createElementNS(SVG_NS, "stop");
        s2.setAttribute("offset", "1");
        s2.setAttribute("stop-color", color);
        s2.setAttribute("stop-opacity", "0.5");
        g.append(s1, s2);
        this._defs.appendChild(g);
      }
      return id;
    }

    _drawGlows(glows) {
      const seen = new Set();
      for (const g of glows) {
        seen.add(g.id);
        let el = this._glowEls.get(g.id);
        if (!el) {
          el = document.createElementNS(SVG_NS, "circle");
          el.setAttribute("fill", `url(#${this._gradient(g.color)})`);
          el.setAttribute("opacity", "0.8");
          this._glowGroup.appendChild(el);
          this._glowEls.set(g.id, el);
        }
        el.setAttribute("cx", f(g.cx));
        el.setAttribute("cy", f(g.cy));
        el.setAttribute("r", f(g.r));
      }
      for (const [id, el] of this._glowEls) {
        if (!seen.has(id)) { el.remove(); this._glowEls.delete(id); }
      }
    }

    _clearGlows() {
      for (const el of this._glowEls.values()) el.remove();
      this._glowEls.clear();
    }
  }

  root.ProbBlob = Object.assign(ProbBlob, { core });
  if (!customElements.get("prob-blob")) customElements.define("prob-blob", ProbBlob);
})(typeof window !== "undefined" ? window : globalThis);
