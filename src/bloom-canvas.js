/**
 * Daily Circuit — Procedural 1:1 Light-Bloom Canvas & Analog Page Grain
 * Dependency-free IIFE exposing window.DailyCircuitBloom (file:// and bundle safe).
 */
(function (global) {
  'use strict';

  var BASE_OBSIDIAN = '#0B0D0E';
  // Canonical palette RGB tuples:
  // Lilac #7E8CE0 -> (126, 140, 224)
  // Sage #8F9E77 -> (143, 158, 119)
  // Vermilion #E84C2B -> (232, 76, 43)
  // Amber #F7B643 -> (247, 182, 67)

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function damp(current, target, lambda, dt) {
    return lerp(current, target, 1 - Math.exp(-lambda * dt));
  }

  function resolveElement(elOrSelector, defaultId) {
    if (elOrSelector === null) return null;
    if (!global.document) return null;
    if (elOrSelector === undefined) {
      return defaultId ? global.document.getElementById(defaultId) : null;
    }
    if (typeof elOrSelector === 'string') {
      return (
        global.document.getElementById(elOrSelector) ||
        global.document.querySelector(elOrSelector)
      );
    }
    return elOrSelector;
  }

  function normalizeMode(rawMode) {
    var m = String(rawMode || 'resting').toLowerCase().trim();
    if (m === 'timing' || m === 'timer' || m === 'plank' || m === 'switch') return 'timing';
    if (m === 'rest' || m === 'recovery') return 'rest';
    if (m === 'complete' || m === 'completed' || m === 'done') return 'complete';
    if (m === 'active' || m === 'in-progress' || m === 'in_progress') return 'active';
    return 'resting';
  }

  /**
   * Renders a crisp, non-stretched fine analog grain tile once onto pageGrainCanvasEl.
   */
  function renderAnalogPageGrain(targetEl) {
    if (!targetEl || !global.document) return;
    try {
      var tileSize = 200;
      var tile = global.document.createElement('canvas');
      tile.width = tileSize;
      tile.height = tileSize;
      var tctx = tile.getContext('2d');
      if (!tctx) return;

      var img = tctx.createImageData(tileSize, tileSize);
      var data = img.data;
      for (var i = 0; i < data.length; i += 4) {
        var v = (Math.random() * 255) | 0;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
      tctx.putImageData(img, 0, 0);

      // Clear internal canvas bitmap if targetEl is a <canvas> so CSS tiling stays razor-sharp 1:1
      if (typeof targetEl.getContext === 'function') {
        targetEl.width = 1;
        targetEl.height = 1;
        var elCtx = targetEl.getContext('2d');
        if (elCtx) elCtx.clearRect(0, 0, 1, 1);
      }

      var dataUrl = tile.toDataURL();
      targetEl.style.backgroundImage = 'url(' + dataUrl + ')';
      targetEl.style.backgroundRepeat = 'repeat';
      targetEl.style.backgroundSize = tileSize + 'px ' + tileSize + 'px';
    } catch (_) {
      // Fallback direct ImageData draw if toDataURL is restricted
      try {
        if (typeof targetEl.getContext === 'function') {
          var fallbackSize = 256;
          targetEl.width = fallbackSize;
          targetEl.height = fallbackSize;
          var fctx = targetEl.getContext('2d');
          if (!fctx) return;
          var fimg = fctx.createImageData(fallbackSize, fallbackSize);
          var fd = fimg.data;
          for (var j = 0; j < fd.length; j += 4) {
            var fv = (Math.random() * 255) | 0;
            fd[j] = fv;
            fd[j + 1] = fv;
            fd[j + 2] = fv;
            fd[j + 3] = 255;
          }
          fctx.putImageData(fimg, 0, 0);
        }
      } catch (_2) {}
    }
  }

  /**
   * Generates powdery risograph/pigment grain texture cached at the exact square canvas size.
   */
  function buildPigmentGrainCanvas(size) {
    if (!global.document || size <= 0) return null;
    try {
      var off = global.document.createElement('canvas');
      off.width = size;
      off.height = size;
      var octx = off.getContext('2d');
      if (!octx) return null;

      var img = octx.createImageData(size, size);
      var d = img.data;
      for (var i = 0; i < d.length; i += 4) {
        var r = Math.random();
        var speckle = r > 0.84 ? 236 : r < 0.16 ? 12 : 96 + (Math.random() - 0.5) * 92;
        d[i] = speckle;
        d[i + 1] = speckle * 0.98;
        d[i + 2] = speckle * 0.95;
        d[i + 3] = 52;
      }
      octx.putImageData(img, 0, 0);
      return off;
    } catch (_) {
      return null;
    }
  }

  function rgba(r, g, b, a) {
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + clamp(a, 0, 1).toFixed(3) + ')';
  }

  /**
   * Creates the 1:1 Light-Bloom Canvas controller and renders page grain once.
   */
  function createBloomController(bloomCanvasArg, pageGrainCanvasArg) {
    var bloomCanvas = resolveElement(
      arguments.length >= 1 ? bloomCanvasArg : undefined,
      'bloom-canvas'
    );
    var pageGrainCanvas = resolveElement(
      arguments.length >= 2 ? pageGrainCanvasArg : undefined,
      'page-grain-overlay'
    );

    if (pageGrainCanvas) {
      renderAnalogPageGrain(pageGrainCanvas);
    }

    var ctx = bloomCanvas && typeof bloomCanvas.getContext === 'function'
      ? bloomCanvas.getContext('2d')
      : null;

    var destroyed = false;
    var rafId = null;
    var lastFrameMs = 0;
    var phase = 1.85; // Harmonious initial orbital phase

    var progressTarget = 0;
    var progressCurrent = 0;
    var currentMode = 'resting';

    // Smoothly interpolated mode blend weights
    var wTiming = 0;
    var wRest = 0;
    var wComplete = 0;
    var wActive = 0;

    var pulseEnergy = 0;
    var cachedSize = 0;
    var pigmentGrainCanvas = null;

    // Media query for prefers-reduced-motion
    var motionQuery = null;
    var reducedMotion = false;
    if (global.matchMedia) {
      try {
        motionQuery = global.matchMedia('(prefers-reduced-motion: reduce)');
        reducedMotion = Boolean(motionQuery && motionQuery.matches);
      } catch (_) {
        reducedMotion = false;
      }
    }

    function isPageHidden() {
      return Boolean(global.document && global.document.hidden);
    }

    function snapInterpolatedState() {
      progressCurrent = progressTarget;
      wTiming = currentMode === 'timing' ? 1 : 0;
      wRest = currentMode === 'rest' ? 1 : 0;
      wComplete = currentMode === 'complete' || progressTarget >= 0.999 ? 1 : 0;
      wActive = currentMode === 'active' ? 1 : 0;
    }

    function resize() {
      if (destroyed || !bloomCanvas || !ctx) return;
      var rect = bloomCanvas.getBoundingClientRect
        ? bloomCanvas.getBoundingClientRect()
        : { width: 256, height: 256 };
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      var measuredCss = Math.max(rect.width || 0, rect.height || 0);

      // Preserve existing valid size if element is temporarily hidden (e.g., History tab active)
      var targetSize;
      if (measuredCss > 0) {
        targetSize = Math.max(220, Math.round(measuredCss * dpr));
      } else if (cachedSize > 0) {
        targetSize = cachedSize;
      } else {
        targetSize = Math.round(256 * dpr);
      }

      if (bloomCanvas.width !== targetSize || bloomCanvas.height !== targetSize || !pigmentGrainCanvas) {
        bloomCanvas.width = targetSize;
        bloomCanvas.height = targetSize;
        cachedSize = targetSize;
        pigmentGrainCanvas = buildPigmentGrainCanvas(targetSize);
      }

      renderFrame(reducedMotion ? 2.1 : phase);
    }

    function drawFeatheredCloud(x, y, radius, r, g, b, alpha) {
      if (!ctx || alpha <= 0.002 || radius <= 1) return;
      var grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
      grad.addColorStop(0, rgba(r, g, b, alpha));
      grad.addColorStop(0.48, rgba(r, g, b, alpha * 0.38));
      grad.addColorStop(0.82, rgba(r, g, b, alpha * 0.09));
      grad.addColorStop(1, 'rgba(11, 13, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, bloomCanvas.width, bloomCanvas.height);
    }

    function renderFrame(t) {
      if (!ctx || !bloomCanvas) return;
      var w = bloomCanvas.width;
      var h = bloomCanvas.height;
      if (w <= 0 || h <= 0) return;

      var cx = w * 0.5;
      var cy = h * 0.5;

      var p = clamp(progressCurrent, 0, 1);
      var pulse = reducedMotion ? Math.min(0.28, pulseEnergy * 0.3) : pulseEnergy;

      // Warmth rises with workout progress, boosted during focused plank timing,
      // softened during calm sage/lilac recovery rest, and crowned in golden harmony at 100%.
      var baseWarmth = clamp(p * 1.12 + wActive * 0.08 + wTiming * 0.38 - wRest * 0.28 + wComplete * 0.35, 0, 1);

      // Breathing modulation tailored by mode:
      // - timing: crisp energetic isometric pulse
      // - rest: deep, slow restorative breathing wave
      // - resting/active/complete: calm organic drift
      var calmBreath = Math.sin(t * 0.9) * 0.045;
      var timingPulse = Math.sin(t * 2.8) * 0.065;
      var restWave = Math.sin(t * 0.72) * 0.085;
      var breathe = lerp(calmBreath, timingPulse, wTiming);
      breathe = lerp(breathe, restWave, wRest);

      // 1. Matte Obsidian base (#0B0D0E)
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = BASE_OBSIDIAN;
      ctx.fillRect(0, 0, w, h);

      // 2. Additive screen-blended pigment clouds
      ctx.globalCompositeOperation = 'screen';

      var orbitScale = lerp(1.0, 0.62, wTiming * 0.7 + wComplete * 0.35);

      // Cloud A: Lilac (#7E8CE0) — cool resting expanse & calm rest wave
      var lilacAlpha = clamp(
        lerp(0.47, 0.25, baseWarmth) + wRest * 0.16 - wComplete * 0.06,
        0.14,
        0.65
      );
      var lilacRadius = w * (0.64 + breathe * (1 + wRest * 0.6) + pulse * 0.06);
      drawFeatheredCloud(
        cx + Math.cos(t * 0.32) * w * 0.14 * orbitScale,
        cy + Math.sin(t * 0.27) * h * 0.14 * orbitScale,
        lilacRadius,
        126,
        140,
        224,
        lilacAlpha
      );

      // Cloud B: Sage (#8F9E77) — grounded botanical calm, prominent during 'rest' mode
      var sageAlpha = clamp(
        lerp(0.36, 0.22, baseWarmth) + wRest * 0.28 + wComplete * 0.10,
        0.14,
        0.68
      );
      var sageRadius = w * (0.56 - breathe * 0.45 + wRest * 0.11 + pulse * 0.05);
      drawFeatheredCloud(
        cx + Math.sin(t * 0.24 + 1.4) * w * 0.16 * orbitScale,
        cy + Math.cos(t * 0.31 + 0.8) * h * 0.15 * orbitScale,
        sageRadius,
        143,
        158,
        119,
        sageAlpha
      );

      // Cloud C: Vermilion (#E84C2B) — active kinetic warmth & focused isometric heat
      var vermilionAlpha = clamp(
        (0.11 + baseWarmth * 0.54 + wTiming * 0.14 + pulse * 0.16) * (1 - wRest * 0.45),
        0.05,
        0.82
      );
      var vermilionRadius = w * (0.27 + baseWarmth * 0.33 + breathe * (1 + wTiming * 0.4) + pulse * 0.13);
      drawFeatheredCloud(
        cx + Math.cos(t * 0.45 + 2.2) * w * 0.09 * orbitScale,
        cy + Math.sin(t * 0.39 + 1.1) * h * 0.09 * orbitScale,
        vermilionRadius,
        232,
        76,
        43,
        vermilionAlpha
      );

      // Cloud D: Amber (#F7B643) — radiant core focus & progress luminance
      var amberAlpha = clamp(
        (0.14 + baseWarmth * 0.66 + wTiming * 0.12 + wComplete * 0.14 + pulse * 0.20) * (1 - wRest * 0.25),
        0.08,
        0.92
      );
      var amberRadius = w * (0.18 + baseWarmth * 0.32 + breathe * 1.15 + pulse * 0.17);
      drawFeatheredCloud(
        cx + Math.sin(t * 0.52) * w * 0.05 * orbitScale,
        cy + Math.cos(t * 0.48) * h * 0.05 * orbitScale,
        amberRadius,
        247,
        182,
        67,
        amberAlpha
      );

      // Cloud E: Golden Harmony Halo (#F7B643) — blooms as session reaches 100% / 'complete'
      var harmonyWeight = Math.max(wComplete, clamp((p - 0.85) / 0.15, 0, 1));
      if (harmonyWeight > 0.005) {
        drawFeatheredCloud(
          cx,
          cy,
          w * (0.48 + Math.sin(t * 1.05) * 0.035 + pulse * 0.08),
          247,
          182,
          67,
          0.26 * harmonyWeight
        );
      }

      // Cloud F: Radial Pulse Burst Wave on check-off / round completion
      if (pulse > 0.015) {
        var burstRadius = w * (0.30 + (1.4 - Math.min(1.4, pulse)) * 0.28);
        if (wRest > 0.5) {
          drawFeatheredCloud(cx, cy, burstRadius, 143, 158, 119, Math.min(0.35, pulse * 0.24));
        } else {
          drawFeatheredCloud(cx, cy, burstRadius, 247, 182, 67, Math.min(0.38, pulse * 0.26));
        }
      }

      // 3. Powdery pigment grain overlay
      if (pigmentGrainCanvas) {
        ctx.globalCompositeOperation = 'overlay';
        ctx.drawImage(pigmentGrainCanvas, 0, 0, w, h);
      }

      // 4. Subtle framing edge vignette so light feels contained inside obsidian glass
      ctx.globalCompositeOperation = 'source-over';
      var vignette = ctx.createRadialGradient(cx, cy, w * 0.36, cx, cy, w * 0.74);
      vignette.addColorStop(0, 'rgba(11, 13, 14, 0)');
      vignette.addColorStop(1, 'rgba(11, 13, 14, 0.36)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, w, h);
    }

    function stopLoop() {
      if (rafId !== null && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(rafId);
      }
      rafId = null;
      lastFrameMs = 0;
    }

    function step(timestamp) {
      rafId = null;
      if (destroyed || reducedMotion || isPageHidden()) {
        lastFrameMs = 0;
        return;
      }

      var dt = lastFrameMs > 0 ? Math.min(0.1, Math.max(0.001, (timestamp - lastFrameMs) * 0.001)) : 0.016;
      lastFrameMs = timestamp;

      // Frame-rate independent smooth interpolation
      progressCurrent = damp(progressCurrent, progressTarget, 3.2, dt);

      var targetTiming = currentMode === 'timing' ? 1 : 0;
      var targetRest = currentMode === 'rest' ? 1 : 0;
      var targetComplete = currentMode === 'complete' || progressTarget >= 0.999 ? 1 : 0;
      var targetActive = currentMode === 'active' ? 1 : 0;

      wTiming = damp(wTiming, targetTiming, 4.0, dt);
      wRest = damp(wRest, targetRest, 3.0, dt);
      wComplete = damp(wComplete, targetComplete, 2.8, dt);
      wActive = damp(wActive, targetActive, 3.5, dt);

      // Exponential pulse decay (~0.93 per 16.6ms frame equivalent across any refresh rate)
      if (pulseEnergy > 0.001) {
        pulseEnergy *= Math.exp(-4.3 * dt);
        if (pulseEnergy < 0.001) pulseEnergy = 0;
      }

      // Advance orbital phase at mode-appropriate cadence
      var cadence = 0.85 + wTiming * 0.95 - wRest * 0.38 + wActive * 0.15 - wComplete * 0.15;
      phase += dt * Math.max(0.35, cadence);

      renderFrame(phase);

      if (typeof global.requestAnimationFrame === 'function') {
        rafId = global.requestAnimationFrame(step);
      }
    }

    function ensureLoopOrStaticRender() {
      if (destroyed || !ctx) return;

      if (reducedMotion) {
        stopLoop();
        snapInterpolatedState();
        renderFrame(2.1);
        return;
      }

      if (isPageHidden()) {
        stopLoop();
        return;
      }

      if (rafId === null && typeof global.requestAnimationFrame === 'function') {
        lastFrameMs = 0;
        rafId = global.requestAnimationFrame(step);
      }
    }

    // -------------------------------------------------------------------------
    // Public Controller Methods
    // -------------------------------------------------------------------------
    function setProgress(p) {
      var clean = clamp(Number(p) || 0, 0, 1);
      progressTarget = clean;
      if (reducedMotion) {
        pulseEnergy = 0;
      }
      ensureLoopOrStaticRender();
    }

    function setMode(mode) {
      currentMode = normalizeMode(mode);
      if (reducedMotion) {
        pulseEnergy = 0;
      }
      ensureLoopOrStaticRender();
    }

    function pulse(intensity) {
      var amt = intensity === undefined ? 1 : Math.max(0, Number(intensity) || 0);
      if (reducedMotion) {
        pulseEnergy = Math.min(0.4, amt * 0.35);
        snapInterpolatedState();
        renderFrame(2.1);
        pulseEnergy = 0;
        return;
      }
      pulseEnergy = Math.min(1.5, pulseEnergy + amt);
      ensureLoopOrStaticRender();
    }

    function getMode() {
      return currentMode;
    }

    function getProgress() {
      return progressTarget;
    }

    // -------------------------------------------------------------------------
    // Lifecycle Listeners: Visibility, Reduced Motion, Window & Element Resize
    // -------------------------------------------------------------------------
    function onVisibilityChange() {
      if (destroyed) return;
      if (isPageHidden()) {
        stopLoop();
      } else {
        ensureLoopOrStaticRender();
      }
    }

    function onMotionPreferenceChange(e) {
      if (destroyed) return;
      reducedMotion = Boolean(e && e.matches);
      if (reducedMotion) {
        pulseEnergy = 0;
      }
      ensureLoopOrStaticRender();
    }

    function onWindowResize() {
      if (!destroyed) resize();
    }

    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('resize', onWindowResize);
    }
    if (motionQuery) {
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', onMotionPreferenceChange);
      } else if (typeof motionQuery.addListener === 'function') {
        motionQuery.addListener(onMotionPreferenceChange);
      }
    }

    var resizeObserver = null;
    if (bloomCanvas && typeof global.ResizeObserver === 'function') {
      try {
        resizeObserver = new global.ResizeObserver(function () {
          if (!destroyed) resize();
        });
        resizeObserver.observe(bloomCanvas);
      } catch (_) {
        resizeObserver = null;
      }
    }

    // Initial sizing & first frame
    snapInterpolatedState();
    resize();
    ensureLoopOrStaticRender();

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stopLoop();
      if (resizeObserver) {
        try {
          resizeObserver.disconnect();
        } catch (_) {}
        resizeObserver = null;
      }
      if (global.document && typeof global.document.removeEventListener === 'function') {
        global.document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof global.removeEventListener === 'function') {
        global.removeEventListener('resize', onWindowResize);
      }
      if (motionQuery) {
        if (typeof motionQuery.removeEventListener === 'function') {
          motionQuery.removeEventListener('change', onMotionPreferenceChange);
        } else if (typeof motionQuery.removeListener === 'function') {
          motionQuery.removeListener(onMotionPreferenceChange);
        }
      }
    }

    return {
      resize: resize,
      setProgress: setProgress,
      setMode: setMode,
      pulse: pulse,
      getMode: getMode,
      getProgress: getProgress,
      destroy: destroy
    };
  }

  global.DailyCircuitBloom = {
    createBloomController: createBloomController,
    renderAnalogPageGrain: renderAnalogPageGrain
  };
})(typeof window !== 'undefined' ? window : this);
