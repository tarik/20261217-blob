# Probabilistic AI Collective logo

The animated Gaussian-bell blob as a drop-in, image-like web component.

- **Production:** `main` → https://tarik.github.io/20261217-blob/
- **Staging:** `dev` → https://tarik.github.io/20261217-blob/staging/
- **Playground** (toggles, sliders, Save SVG): `playground.html`

## Use it

```html
<script src="prob-blob.js" defer></script>

<prob-blob size="120"></prob-blob>
<prob-blob style="width: 4rem"></prob-blob>
<prob-blob radius="0.4" color="#e0336b" mix smooth seed="7"></prob-blob>
```

It behaves like an `<img>`: a square `inline-block` that you size with `size` or
plain CSS (`width: 100%` works). Everything is drawn in a fixed 100×100 viewBox,
so it scales with its box, and the bells and glows never leave it.

| Attribute | Default | Meaning |
|---|---|---|
| `size` | `150px` | Width (and height). A number means pixels; any CSS length works. CSS `width` wins. |
| `radius` | `0.6` | Diameter of the base circle as a fraction of the image. The rest is room for the bells. |
| `margin` | `0.02` | Empty border kept around the shape, as a fraction of the image. |
| `color` | `#3333ff` | Fill. Also settable with the CSS variable `--prob-blob-color`. |
| `palette` | 6 colors | Comma-separated glow colors used with `mix`. |
| `seed` | random | Integer for a repeatable bell sequence and static frame. |
| `smooth` | off | Smooth the outline with a spline. |
| `mix` | off | Color mixing: a colored glow at each bell. |
| `static` | off | Draw one random frame and don't animate. |
| `paused` | off | Freeze the animation. |
| `label` | "Probabilistic AI Collective logo" | Accessible name (`role="img"`). |

JS API: `el.play()`, `el.pause()`, `el.reshuffle()`, `el.toSVG()` (current frame as an SVG string).

**Behavior**

- **Containment:** the summed bump is soft-clamped with `room · tanh(sum / room)`, where
  room = half the image − margin − circle radius. Spline control points are kept
  inside the same disk, and glows are capped and slid inward, so nothing crosses the edge.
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

  Regenerate the pool after changing the drawing code: `node scripts/build-static-pool.js`.

**Future feature:** a no-JS `/blob.svg` endpoint that serves a freshly sampled logo on
every request, so even a plain `<img>` with no script changes on reload. See
[issue #1](https://github.com/tarik/20261217-blob/issues/1).

## Files

- `prob-blob.js` — the component (and the drawing core, `require`-able from Node)
- `index.html` — the full logo (wordmark + animated blob) and usage examples
- `playground.html` — interactive controls and Save SVG
- `wordmark.svg` — the wordmark without the circle, used by the lockup
- `20250225_ProbabilisticAICollective.svg` — the original full logo
- `static/` — pre-rendered random SVG pool and its picker
