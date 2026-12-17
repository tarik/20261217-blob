// Wait for the external SVG to load.
const logoObject = document.getElementById('logoObject');

logoObject.addEventListener('load', function() {
  // Access the SVG document.
  const svgDoc = logoObject.contentDocument;
  
  // Get the element with id "logoCircle" (initially a <circle> element).
  let logoCircle = svgDoc.getElementById('logoCircle');
  
  // Read circle dimensions and default color from the SVG.
  const centerX = parseFloat(logoCircle.getAttribute('cx'));
  const centerY = parseFloat(logoCircle.getAttribute('cy'));
  const baseRadius = parseFloat(logoCircle.getAttribute('r'));
  const defaultColor = logoCircle.getAttribute("fill") || "#3333ff";
  
  // Replace the <circle> with a <path> element for animation.
  const newLogoCircle = svgDoc.createElementNS("http://www.w3.org/2000/svg", "path");
  newLogoCircle.setAttribute("id", "logoCircle");
  newLogoCircle.setAttribute("fill", defaultColor);
  logoCircle.parentNode.replaceChild(newLogoCircle, logoCircle);
  logoCircle = newLogoCircle;
  
  // Animation parameters.
  let time = 0;                 // Wave phase; advances only while the animation runs.
  const speed = 0.002;          // Phase step per 60 fps frame.
  let bells = [];
  // Animation clock (ms). Unlike the rAF timestamp, it stands still while the
  // animation is paused or the tab is hidden, so bells freeze instead of
  // expiring or piling up during the break.
  let animClock = 0;
  let lastFrameTimestamp = null;
  const FRAME_MS = 1000 / 60;
  const MAX_FRAME_MS = 100;     // Clamp long gaps (hidden tab, slow frame).
  let lastBellTime = 0;
  let nextBellGap = 1000 + Math.random() * 2000;
  const minAmplitude = baseRadius / 8;
  const maxAmplitude = baseRadius / 2;
  
  // Control flags and frame ID.
  let animationPaused = false;
  let smoothingEnabled = false;
  let colorMixingEnabled = false;
  let animationFrameId;
  
  // A list of colors to assign to bells.
  const colorList = ["#FF5733", "#33FF57", "#3357FF", "#FF33A8", "#A833FF", "#33FFF3"];
  
  // Utility: convert hex color to {r,g,b}.
  function hexToRgb(hex) {
    hex = hex.replace(/^#/, '');
    if (hex.length === 3) {
      hex = hex.split('').map(ch => ch + ch).join('');
    }
    const intVal = parseInt(hex, 16);
    return {
      r: (intVal >> 16) & 255,
      g: (intVal >> 8) & 255,
      b: intVal & 255
    };
  }
  
  // Global bell counter for unique IDs.
  let bellCounter = 0;
  
  // Generate a new bell with a color.
  function generateRandomBell(currentTime) {
      const amplitude = minAmplitude + Math.random() * (maxAmplitude - minAmplitude);
      const sigma = 0.2 + Math.random() * 0.3;
      const theta0 = Math.random() * 2 * Math.PI;
      const frequency = 1 + Math.random() * 2;
      const duration = 5000 + Math.random() * 10000;
      const startTime = currentTime;
      const rotationSpeed = -0.005 + Math.random() * 0.01;
      const color = colorList[Math.floor(Math.random() * colorList.length)];
      const id = "bell-" + (bellCounter++);
      bells.push({ amplitude, sigma, theta0, frequency, duration, startTime, rotationSpeed, color, id });
  }
  
  // Compute minimal angular difference.
  function angularDifference(theta1, theta2) {
      const diff = theta1 - theta2;
      return Math.atan2(Math.sin(diff), Math.cos(diff));
  }
  
  // Current strength of a bell, or 0 if it is not alive at currentTime.
  function bellStrength(bell, currentTime) {
      const lifeProgress = (currentTime - bell.startTime) / bell.duration;
      if (lifeProgress < 0 || lifeProgress > 1) return 0;
      const fadeFactor = Math.sin(Math.PI * lifeProgress);
      const waveFactor = 0.5 + 0.5 * Math.sin(time * bell.frequency);
      return bell.amplitude * waveFactor * fadeFactor;
  }

  // Radius of the deformed outline at angle theta: base radius plus all bumps.
  function radiusAt(theta, currentTime) {
      let gaussianSum = 0;
      bells.forEach(bell => {
          const currentAmplitude = bellStrength(bell, currentTime);
          if (currentAmplitude === 0) return;
          const deltaTheta = angularDifference(theta, bell.theta0);
          const gaussianEnvelope = Math.exp(-Math.pow(deltaTheta, 2) / (2 * bell.sigma * bell.sigma));
          gaussianSum += currentAmplitude * gaussianEnvelope;
      });
      return baseRadius + gaussianSum;
  }

  // Smoothing function: convert vertices to a smooth closed path (Catmull-Rom spline to cubic Bezier).
  function smoothPath(points) {
    if (points.length < 2) return "";
    const d = [];
    d.push(`M ${points[0].x} ${points[0].y}`);
    const n = points.length;
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n];
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      const p3 = points[(i + 2) % n];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d.push(`C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`);
    }
    d.push("Z");
    return d.join(" ");
  }
  
  // --- Gradient Overlay Management ---
  // Ensure the SVG has a <defs> element and a group for gradient overlays.
  function ensureGradientElements() {
    let defs = svgDoc.getElementById("defs");
    if (!defs) {
      defs = svgDoc.createElementNS("http://www.w3.org/2000/svg", "defs");
      defs.setAttribute("id", "defs");
      defs.setAttribute("data-created-by-animation", "true");
      svgDoc.documentElement.insertBefore(defs, svgDoc.documentElement.firstChild);
    }
    let gradGroup = svgDoc.getElementById("gradientGroup");
    if (!gradGroup) {
      gradGroup = svgDoc.createElementNS("http://www.w3.org/2000/svg", "g");
      gradGroup.setAttribute("id", "gradientGroup");
      // Append as the last child to ensure overlays are on top.
      svgDoc.documentElement.appendChild(gradGroup);
    }
    return { defs, gradGroup };
  }
  
  // Update (or create) a radial gradient overlay for each active bell.
  function updateGradientOverlays(currentTime) {
    const { defs, gradGroup } = ensureGradientElements();
    bells.forEach(bell => {
      const lifeProgress = (currentTime - bell.startTime) / bell.duration;
      if (lifeProgress < 0 || lifeProgress > 1) return;
      const intensity = bellStrength(bell, currentTime);
      // Position the overlay on the deformed outline at the bell's angle.
      const edgeRadius = radiusAt(bell.theta0, currentTime);
      const cxOverlay = centerX + edgeRadius * Math.cos(bell.theta0);
      const cyOverlay = centerY + edgeRadius * Math.sin(bell.theta0);
      // Use intensity to drive the overlay circle's radius.
      const rOverlay = intensity;
      
      // If overlay for this bell does not exist, create it.
      if (!bell.overlayCreated) {
        // Create a radialGradient.
        const grad = svgDoc.createElementNS("http://www.w3.org/2000/svg", "radialGradient");
        grad.setAttribute("id", "grad-" + bell.id);
        grad.setAttribute("cx", "50%");
        grad.setAttribute("cy", "50%");
        grad.setAttribute("r", "50%");
        grad.setAttribute("fx", "50%");
        grad.setAttribute("fy", "50%");
        // Create stops: center solid, edge partially transparent.
        const stop1 = svgDoc.createElementNS("http://www.w3.org/2000/svg", "stop");
        stop1.setAttribute("offset", "0%");
        stop1.setAttribute("stop-color", bell.color);
        stop1.setAttribute("stop-opacity", "1");
        const stop2 = svgDoc.createElementNS("http://www.w3.org/2000/svg", "stop");
        stop2.setAttribute("offset", "100%");
        stop2.setAttribute("stop-color", bell.color);
        // Here we set a modest opacity so the gradient glow is visible.
        stop2.setAttribute("stop-opacity", "0.5");
        grad.appendChild(stop1);
        grad.appendChild(stop2);
        defs.appendChild(grad);
  
        // Create an overlay circle that uses this gradient.
        const overlayCircle = svgDoc.createElementNS("http://www.w3.org/2000/svg", "circle");
        overlayCircle.setAttribute("id", "gradCircle-" + bell.id);
        overlayCircle.setAttribute("fill", "url(#grad-" + bell.id + ")");
        // Set a fixed opacity (if desired) or leave it fully opaque.
        overlayCircle.setAttribute("opacity", "0.8");
        gradGroup.appendChild(overlayCircle);
  
        bell.overlayCreated = true;
      }
  
      // Update overlay circle's position and radius.
      const overlayCircle = svgDoc.getElementById("gradCircle-" + bell.id);
      overlayCircle.setAttribute("cx", cxOverlay);
      overlayCircle.setAttribute("cy", cyOverlay);
      overlayCircle.setAttribute("r", rOverlay);
    });
  
    // Remove overlays for expired bells.
    const activeIds = bells.map(b => b.id);
    const overlays = gradGroup.querySelectorAll("circle");
    overlays.forEach(overlay => {
      const bid = overlay.getAttribute("id").replace("gradCircle-", "");
      if (!activeIds.includes(bid)) {
        const gradElem = svgDoc.getElementById("grad-" + bid);
        if (gradElem) defs.removeChild(gradElem);
        gradGroup.removeChild(overlay);
      }
    });
  }
  // Remove every overlay and gradient definition this script created, so
  // nothing piles up in <defs> or ends up in saved SVGs.
  function removeGradientOverlays() {
    const gradGroup = svgDoc.getElementById("gradientGroup");
    if (gradGroup) gradGroup.parentNode.removeChild(gradGroup);
    const defs = svgDoc.getElementById("defs");
    if (defs) {
      defs.querySelectorAll('radialGradient[id^="grad-bell-"]').forEach(g => defs.removeChild(g));
      if (defs.getAttribute("data-created-by-animation") === "true" && !defs.firstElementChild) {
        defs.parentNode.removeChild(defs);
      }
    }
    // Let overlays be recreated if color mixing is turned back on.
    bells.forEach(bell => { bell.overlayCreated = false; });
  }
  // --- End Gradient Overlay Management ---
  
  // Update the animated circle shape by building a path string.
  function updateLogo(currentTime) {
      const numPoints = smoothingEnabled ? 20 : 100;
      let pathData = "";
      const points = [];
      
      // i < numPoints: the path is closed with Z, so the start point is not
      // repeated (a duplicate point made a kink in the smoothed outline).
      for (let i = 0; i < numPoints; i++) {
          const theta = (i / numPoints) * 2 * Math.PI;
          const totalRadius = radiusAt(theta, currentTime);
          const x = centerX + totalRadius * Math.cos(theta);
          const y = centerY + totalRadius * Math.sin(theta);
          points.push({ x, y });
      }
      
      if (smoothingEnabled) {
          pathData = smoothPath(points);
      } else {
          for (let i = 0; i < points.length; i++) {
              const { x, y } = points[i];
              pathData += (i === 0) ? `M ${x} ${y}` : ` L ${x} ${y}`;
          }
          pathData += " Z";
      }
      logoCircle.setAttribute("d", pathData);
      
      // Update gradient overlays if color mixing is enabled.
      if (colorMixingEnabled) {
          updateGradientOverlays(currentTime);
      } else if (svgDoc.getElementById("gradientGroup")) {
          removeGradientOverlays();
      }
  }
  
  // Animation loop.
  function animate(timestamp) {
      // Advance the animation clock by the real frame time, clamped so that a
      // hidden tab or a long stall does not make everything jump at once.
      const dt = lastFrameTimestamp === null ? FRAME_MS
               : Math.min(timestamp - lastFrameTimestamp, MAX_FRAME_MS);
      lastFrameTimestamp = timestamp;

      if (!animationPaused && !document.hidden) {
          animClock += dt;
          const currentTime = animClock;
          const frameScale = dt / FRAME_MS;  // 1 at 60 fps.
          updateLogo(currentTime);
          time += speed * frameScale;
          bells.forEach(bell => {
              bell.theta0 += bell.rotationSpeed * frameScale;
          });
          // Remove expired bells.
          bells = bells.filter(bell => currentTime - bell.startTime < bell.duration);
          // Add a new bell every 1 to 3 seconds of running time.
          if (currentTime - lastBellTime > nextBellGap) {
              generateRandomBell(currentTime);
              lastBellTime = currentTime;
              nextBellGap = 1000 + Math.random() * 2000;
          }
      }
      animationFrameId = requestAnimationFrame(animate);
  }

  // Do not count the time the tab was hidden as one long frame.
  document.addEventListener("visibilitychange", () => {
      lastFrameTimestamp = null;
  });
  
  animationFrameId = requestAnimationFrame(animate);
  
  // --- Control functions ---
  window.toggleAnimation = function() {
      animationPaused = !animationPaused;
      // The animation clock stands still while paused, so bells, the wave
      // phase and the spawn timer all resume exactly where they stopped.
  };
  
  window.toggleSmoothing = function() {
      smoothingEnabled = !smoothingEnabled;
  };
  
  window.toggleColorMixing = function() {
      colorMixingEnabled = !colorMixingEnabled;
  };
  
  window.saveLogoSVG = function() {
      const serializer = new XMLSerializer();
      const svgElem = svgDoc.documentElement;
      let svgData = serializer.serializeToString(svgElem);
      svgData = '<?xml version="1.0" encoding="UTF-8"?>\n' + svgData;
      
      const blob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const filename = `logo_${timestamp}.svg`;
      
      const downloadLink = document.createElement("a");
      downloadLink.href = url;
      downloadLink.download = filename;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      document.body.removeChild(downloadLink);
      URL.revokeObjectURL(url);
  };
});
