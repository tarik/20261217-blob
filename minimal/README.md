# ProbAI blob, minimal version

The animated blob logo as **one SVG file**. No library, no build step, no script to add to your page.

## Add it to a page

1. Copy [`probai-blob.svg`](probai-blob.svg) into your site, wherever you keep images.
2. Paste this tag where the logo should appear, and point `data` at the file:

```html
<object type="image/svg+xml" data="probai-blob.svg" width="150" height="150" style="color-scheme: light" aria-label="Probabilistic AI Collective logo"></object>
```

That's all. It animates by default. A click (or Enter/Space) stops it, and another click starts it again.

## Change it

| What | How | Default |
|---|---|---|
| Size | `width` and `height` attributes, or CSS such as `style="color-scheme: light; width: 4rem"` | 150 × 150 |
| Color | `data="probai-blob.svg?color=ff0066"`: hex without `#`, or a CSS color name | `3333ff` |
| Resting circle | `data="probai-blob.svg?radius=0.5"`: fraction of the image, 0.1 to 0.9 | `0.6` |

Combine settings with `&amp;`: `data="probai-blob.svg?color=ff0066&amp;radius=0.5"`.
The background is transparent, and the shape never reaches outside its box.

## Rules for AI agents (and careful humans)

- **Use `<object>`, not `<img>`.** Browsers don't run scripts inside `<img>` or CSS backgrounds, so
  there the file is a still blue blob. That is the right choice for READMEs and other places that only allow images.
- **Keep the closing tag.** In HTML, `<object ... />` doesn't close itself.
- **React/JSX:** write the style as an object: `style={{ colorScheme: "light" }}`. The rest of the tag stays the same.
- **Keep `color-scheme: light`** on the tag. It doesn't change the blob. Without it, browsers put a white box
  behind the blob on pages that use a dark `color-scheme`.
- **Don't add JavaScript** for the animation or the click. Both are inside the SVG.
- **Don't wrap it in a link.** The blob uses the click itself, so the link wouldn't open.
- **Serve it as `image/svg+xml`.** Ordinary web servers already do this for `.svg` files.
- **Content Security Policy:** if the site sends one, `object-src` must allow the file's origin, and a policy
  sent with the SVG itself must allow its inline script.
- **Reduced motion:** visitors whose system asks for less motion see it stopped, and can click to start it.

To check it, open the page over HTTP or straight from disk: the blob moves, and clicking it freezes the shape.
[`index.html`](index.html) is a working example.
