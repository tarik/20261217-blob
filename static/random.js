/*
 * Random static blob without the component: give an <img> the attribute
 * data-prob-blob-random and this script swaps its src for a random SVG from
 * the pre-rendered pool on every page load. Use data-prob-blob-random="mix"
 * for the multi-colored pool.
 *
 *   <img data-prob-blob-random src="static/blob-00.svg" width="120" alt="Probabilistic AI Collective logo">
 *   <script src="static/random.js"></script>
 *
 * The src you write is the fallback shown before (or without) JS.
 * Regenerate the pool with: node scripts/build-static-pool.js
 */
(function () {
  var COUNT = 50, PAD = 2; // keep in sync with static/pool.json
  var script = document.currentScript;
  var dir = script ? script.src.replace(/[^/]*$/, "") : "static/";
  function pick() {
    var imgs = document.querySelectorAll("img[data-prob-blob-random]");
    for (var i = 0; i < imgs.length; i++) {
      var n = String(Math.floor(Math.random() * COUNT));
      while (n.length < PAD) n = "0" + n;
      var sub = imgs[i].getAttribute("data-prob-blob-random") === "mix" ? "mix/" : "";
      imgs[i].src = dir + sub + "blob-" + n + ".svg";
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pick);
  else pick();
})();
