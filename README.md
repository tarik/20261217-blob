# Probabilistic AI Collective logo

The animated Gaussian-bell blob as a drop-in, image-like web component.

- **Production:** `main` → https://tarik.github.io/20261217-blob/
- **Staging:** `dev` → https://tarik.github.io/20261217-blob/staging/
- **Playground** (toggles, sliders, Save SVG): `playground.html`

**Just want the logo on a page?** [`minimal/`](minimal/) is a single SVG file you embed with one tag:
plain color, classic motion, click to stop or start. The rest of this page is about the full component.

## Use it

```html
<script src="prob-blob.js" defer></script>

<prob-blob size="120"></prob-blob>
<prob-blob style="width: 4rem"></prob-blob>
<prob-blob radius="0.4" mix smooth palette="sunset" seed="7"></prob-blob>
```

It behaves like an `<img>`: a square `inline-block` that you size with `size` or
plain CSS (`width: 100%` works). Everything is drawn in a fixed 100×100 viewBox,
so it scales with its box, and the bells and colors never leave it.

| Attribute | Default | Meaning |
|---|---|---|
| `size` | `150px` | Width (and height). A number means pixels; any CSS length works. CSS `width` wins. |
| `radius` | `0.6` | Diameter of the base circle as a fraction of the image. The rest is room for the bells. |
| `margin` | `0.02` | Empty border kept around the shape, as a fraction of the image. |
| `color` | `#3333ff` | Base fill. Also settable with the CSS variable `--prob-blob-color`. |
| `mix` | off | Multi-colored mode: soft color fields blend inside the blob. |
| `palette` | `probai` | Preset (`probai`, `aurora`, `sunset`, `ocean`, `candy`) or comma-separated hex colors. |
| `blend` | `normal` | `mix-blend-mode` of the color fields: `screen`, `multiply`, `overlay`, `soft-light`, ... |
| `blur` | `8` | Softness of the blending, in % of the image. `0` = none. |
| `field-offset` | `1` | Where each bell's color sits: `1` = on the bell's peak, `0` = pulled in toward the center. |
| `hue-drift` | `40` | Degrees each field's color drifts (OKLCH hue) over its life. `0` = fixed colors. |
| `preset` | `calm` | Motion: `calm`, `repel`, `harmonic` or `classic` (see below). |
| `quality` | off | Quality gate: each new bell is the best of 8 candidates, or waits for a better moment. |
| `seed` | random | Integer for a repeatable bell sequence and static frame. |
| `smooth` | off | Smooth the outline with a spline. |
| `static` | off | Draw one random frame and don't animate. |
| `paused` | off | Freeze the animation. |
| `label` | "Probabilistic AI Collective logo" | Accessible name (`role="img"`). |

JS API: `el.play()`, `el.pause()`, `el.reshuffle()`, `el.toSVG()` (current frame as an SVG string).

**Motion presets** (compare them side by side, same seed, in the playground)

- `calm` (default): a new bell goes into the largest free gap, at least 2.5σ from its
  neighbors. 3 to 5 narrower, bolder bells with an ease-in / hold / ease-out life, a shared
  wobble tempo and evenly staggered spawns. Distinct lobes that breathe calmly.
- `repel`: like calm, but neighboring bells push each other apart and settle into balanced,
  flower-like spacing while still moving.
- `harmonic`: near-regular lobes (3, 4, 5 or 6) that cross-fade to a new count every ~13 s.
- `classic`: the original fully random motion.

The **quality gate** (`quality`) scores candidate bells for overlap, a lopsided silhouette,
piling into the edge and too few visible lobes, and spawns the best one or waits.
**Static frames always** run the preset's simulation and keep the best-scoring of 10 moments.

**Behavior**

- **Containment:** the summed bump is soft-clamped with `room · tanh(sum / room)`, where
  room = half the image − margin − circle radius. Spline control points are kept
  inside the same disk, and the color fields are clipped to the blob's outline, so nothing crosses the edge.
- **Multi-colored mode (`mix`):** the blob outline is a `clipPath`. Inside it, each bell
  adds a large radial color field centered on its peak (the outline at the bell's angle), whose
  size and opacity follow the bell's current height, and whose hue drifts in OKLCH. Two ambient fields
  circle the center and walk through the palette (interpolated in OKLCH). A `feGaussianBlur`
  melts them together over the base fill. Static frames and Save SVG use the same rendering.
  A canvas/WebGL per-pixel version is a possible later alternative.
  `node tests/containment.test.js` checks this over many random configs and frames.
- **Pauses** while off-screen or when the tab is hidden.
- **Reduced motion:** visitors who prefer it get a random static frame.
- **Before/without JS** the element's children are shown, so you can put a fallback `<img>` inside it.

## Random static logo

- `<prob-blob static>` draws a new random frame on every load (fixed with `seed`).
- Without the component, a plain `<img>` can pick one of 50 pre-rendered SVGs per load:

  ```html
  <img data-prob-blob-random src="static/blob-00.svg" width="120" alt="Probabilistic AI Collective logo">
  <script src="static/random.js"></script>
  ```

  Use `data-prob-blob-random="mix"` for the multi-colored pool (`static/mix/`).
  Regenerate the pools after changing the drawing code: `node scripts/build-static-pool.js`.

**Future feature:** a no-JS `/blob.svg` endpoint that serves a freshly sampled logo on
every request, so even a plain `<img>` with no script changes on reload. See
[issue #1](https://github.com/tarik/20261217-blob/issues/1).

## Files

- `minimal/` — the one-file version, with its own README and example page
- `prob-blob.js` — the component (and the drawing core, `require`-able from Node)
- `index.html` — the full logo (wordmark + animated blob) and usage examples
- `playground.html` — interactive controls and Save SVG
- `wordmark.svg` — the wordmark without the circle, used by the lockup
- `20250225_ProbabilisticAICollective.svg` — the original full logo
- `static/` — pre-rendered random SVG pools (plain and `mix/`) and their picker
