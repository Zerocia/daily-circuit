/**
 * Daily Circuit — Procedural 1:1 Light-Bloom Canvas & Analog Page Grain (v4)
 * Dependency-free IIFE exposing window.DailyCircuitBloom (file:// and bundle safe).
 */
(function (global) {
  'use strict';

  var BASE_OBSIDIAN = '#0B0D0E';
  var MAX_RIPPLES = 6;

  // Canonical palette RGB tuples:
  // Lilac          #7E8CE0 -> (126, 140, 224)
  // Twilight Lilac #5F6EC4 -> (95, 110, 196)
  // Sage           #8F9E77 -> (143, 158, 119)
  // Vermilion      #E84C2B -> (232, 76, 43)
  // Amber          #F7B643 -> (247, 182, 67)
  // Specular Gold  #FFE4A0 -> (255, 228, 160)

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
    if (m === 'rest-day' || m === 'rest_day' || m === 'restday' || m === 'recovery-day') {
      return 'rest-day';
    }
    if (m === 'switch' || m === 'side-switch' || m === 'side_switch' || m === 'swap') {
      return 'switch';
    }
    if (m === 'timing' || m === 'timer' || m === 'plank' || m === 'stretch') {
      return 'timing';
    }
    if (m === 'rest' || m === 'recovery' || m === 'rest-break') {
      return 'rest';
    }
    if (m === 'complete' || m === 'completed' || m === 'done') {
      return 'complete';
    }
    if (m === 'active' || m === 'in-progress' || m === 'in_progress') {
      return 'active';
    }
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
    return 'rgba(' + (r | 0) + ', ' + (g | 0) + ', ' + (b | 0) + ', ' + clamp(a, 0, 1).toFixed(3) + ')';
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

    // Timer countdown progress (null when inactive, or 0..1 elapsed approaching 00:00)
    var timerProgressRaw = null;
    var timerProgressTarget = 0;
    var timerProgressCurrent = 0;
    var timerActiveWeight = 0;

    // Smoothly interpolated mode blend weights
    var wRestDay = 0;
    var wActive = 0;
    var wTiming = 0;
    var wRest = 0;
    var wSwitch = 0;
    var wComplete = 0;

    // Core flash & expanding shockwave ripples
    var pulseEnergy = 0;
    var celebrateEnergy = 0;
    var ripples = [];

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
      timerProgressCurrent = timerProgressTarget;
      timerActiveWeight = timerProgressRaw !== null ? 1 : 0;

      wRestDay = currentMode === 'rest-day' ? 1 : 0;
      wActive = currentMode === 'active' ? 1 : 0;
      wTiming = currentMode === 'timing' ? 1 : 0;
      wRest = currentMode === 'rest' ? 1 : 0;
      wSwitch = currentMode === 'switch' ? 1 : 0;
      wComplete =
        currentMode === 'complete' || (progressTarget >= 0.999 && currentMode !== 'rest-day')
          ? 1
          : 0;
    }

    function spawnRipple(strength, paletteKind, speedScale, startOffset) {
      if (reducedMotion || isPageHidden()) return;
      if (ripples.length >= MAX_RIPPLES) {
        ripples.shift();
      }
      ripples.push({
        age: startOffset ? -Math.max(0, startOffset) : 0,
        duration: clamp((0.92 / (speedScale || 1)) + strength * 0.14, 0.55, 1.45),
        strength: clamp(strength, 0.18, 1.6),
        kind: paletteKind || 'warm'
      });
    }

    function currentRippleKind() {
      if (currentMode === 'rest-day' || currentMode === 'rest') return 'calm';
      if (currentMode === 'switch') return 'switch';
      if (currentMode === 'complete' || progressTarget >= 0.999) return 'gold';
      return 'warm';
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
      grad.addColorStop(0.46, rgba(r, g, b, alpha * 0.40));
      grad.addColorStop(0.80, rgba(r, g, b, alpha * 0.095));
      grad.addColorStop(1, 'rgba(11, 13, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, bloomCanvas.width, bloomCanvas.height);
    }

    /**
     * Draws a crisp, smooth annular shockwave/luminance ring with feathered inner & outer edges.
     */
    function drawShockwaveRing(cx, cy, radius, bandThickness, r, g, b, alpha) {
      if (!ctx || alpha <= 0.003 || radius <= 2 || bandThickness <= 1) return;
      var innerR = Math.max(0, radius - bandThickness * 0.58);
      var outerR = radius + bandThickness * 0.52;
      if (outerR <= innerR + 0.5) return;

      var grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
      grad.addColorStop(0, 'rgba(11, 13, 14, 0)');
      grad.addColorStop(0.34, rgba(r, g, b, alpha * 0.28));
      grad.addColorStop(0.58, rgba(Math.min(255, r + 24), Math.min(255, g + 26), Math.min(255, b + 30), alpha));
      grad.addColorStop(0.80, rgba(r, g, b, alpha * 0.34));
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
      var celeb = reducedMotion ? Math.min(0.22, celebrateEnergy * 0.25) : celebrateEnergy;

      // Timer countdown focus tightening: 0 at timer start -> 1 as countdown approaches 00:00
      var tFocus = clamp(timerProgressCurrent, 0, 1) * clamp(timerActiveWeight, 0, 1);
      // Non-linear urgency curve that stays subtle early and intensifies cleanly near 00:00
      var tUrgency = tFocus * (0.45 + 0.55 * tFocus);

      // Warmth profile across all modes:
      // - 'rest-day' settles into deep twilight sage & lilac serenity
      // - 'rest' cools slightly for 90s breathing recovery (warming gently near end of rest)
      // - 'timing' & 'switch' elevate isometric heat (further intensified by timer countdown)
      // - 'complete' crowns in luminous golden harmony
      var baseWarmth = clamp(
        (p * 1.08 +
          wActive * 0.10 +
          wTiming * (0.34 + tUrgency * 0.24) +
          wSwitch * 0.62 -
          wRest * (0.30 - tUrgency * 0.12) +
          wComplete * 0.38 +
          celeb * 0.25) *
          (1 - wRestDay * 0.88),
        0,
        1
      );

      // Breathing modulation tailored by mode:
      var calmBreath = Math.sin(t * 0.88) * 0.042;
      var restDayDrift = Math.sin(t * 0.48) * 0.056;
      var timingPulse = Math.sin(t * (2.75 + tUrgency * 1.45)) * (0.058 + tUrgency * 0.024);
      var restWave = Math.sin(t * 0.72) * 0.092; // Deep 90s recovery breathing pacer
      var switchBeacon = Math.sin(t * 6.4) * 0.082; // Unmistakable 5s side-swap pulse

      var breathe = calmBreath;
      breathe = lerp(breathe, restDayDrift, wRestDay);
      breathe = lerp(breathe, timingPulse, wTiming);
      breathe = lerp(breathe, restWave, wRest);
      breathe = lerp(breathe, switchBeacon, wSwitch);

      // 1. Matte Obsidian base (#0B0D0E)
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = BASE_OBSIDIAN;
      ctx.fillRect(0, 0, w, h);

      // 2. Additive screen-blended pigment clouds
      ctx.globalCompositeOperation = 'screen';

      // Orbit tightens as countdown nears 00:00 or during switch/complete, and widens serenely on rest-day
      var orbitScale = clamp(
        1.0 +
          wRestDay * 0.22 -
          wTiming * (0.30 + tUrgency * 0.26) -
          wSwitch * 0.44 -
          wComplete * 0.22 -
          tUrgency * 0.14,
        0.34,
        1.25
      );

      // Cloud A0: Deep Twilight Indigo-Lilac undertone — unique atmospheric depth for 'rest-day'
      if (wRestDay > 0.01) {
        drawFeatheredCloud(
          cx - Math.sin(t * 0.19) * w * 0.16,
          cy + Math.cos(t * 0.17) * h * 0.14,
          w * (0.72 + restDayDrift * 0.8),
          95,
          110,
          196,
          0.34 * wRestDay
        );
      }

      // Cloud A: Lilac (#7E8CE0) — cool resting expanse, twilight drift & recovery wave
      var lilacAlpha = clamp(
        lerp(0.46, 0.23, baseWarmth) +
          wRestDay * 0.12 +
          wRest * 0.18 -
          wSwitch * 0.10 -
          wComplete * 0.05,
        0.12,
        0.68
      );
      var lilacRadius = w * (
        0.63 +
        wRestDay * 0.06 -
        tUrgency * 0.07 +
        breathe * (1 + wRest * 0.65) +
        pulse * 0.06
      );
      drawFeatheredCloud(
        cx + Math.cos(t * 0.31) * w * 0.14 * orbitScale,
        cy + Math.sin(t * 0.26) * h * 0.14 * orbitScale,
        lilacRadius,
        126,
        140,
        224,
        lilacAlpha
      );

      // Cloud B: Sage (#8F9E77) — grounded botanical calm, prominent during 'rest' & 'rest-day'
      var sageAlpha = clamp(
        lerp(0.36, 0.21, baseWarmth) +
          wRestDay * 0.24 +
          wRest * 0.30 -
          wSwitch * 0.12 +
          wComplete * 0.10,
        0.12,
        0.72
      );
      var sageRadius = w * (
        0.56 +
        wRestDay * 0.08 +
        wRest * 0.12 -
        tUrgency * 0.06 -
        breathe * 0.48 +
        pulse * 0.05
      );
      drawFeatheredCloud(
        cx + Math.sin(t * 0.23 + 1.4) * w * 0.16 * orbitScale,
        cy + Math.cos(t * 0.29 + 0.8) * h * 0.15 * orbitScale,
        sageRadius,
        143,
        158,
        119,
        sageAlpha
      );

      // Cloud C: Vermilion (#E84C2B) — active kinetic warmth, timer urgency & side-plank switch pulse
      var vermilionAlpha = clamp(
        (0.10 +
          baseWarmth * 0.52 +
          wTiming * (0.12 + tUrgency * 0.18) +
          wSwitch * 0.34 +
          pulse * 0.18 +
          celeb * 0.10) *
          (1 - wRest * 0.48) *
          (1 - wRestDay * 0.84),
        0.02,
        0.88
      );
      var vermilionRadius = w * (
        0.26 +
        baseWarmth * 0.32 -
        tUrgency * 0.045 +
        wSwitch * 0.06 +
        breathe * (1 + wTiming * 0.4 + wSwitch * 0.65) +
        pulse * 0.12
      );
      var switchLateral = wSwitch * Math.sin(t * 4.8) * w * 0.065;
      drawFeatheredCloud(
        cx + Math.cos(t * 0.45 + 2.2) * w * 0.09 * orbitScale + switchLateral,
        cy + Math.sin(t * 0.39 + 1.1) * h * 0.09 * orbitScale,
        vermilionRadius,
        232,
        76,
        43,
        vermilionAlpha
      );

      // Cloud D: Amber (#F7B643) — radiant core focus, timer intensification & golden luminance
      var amberAlpha = clamp(
        (0.13 +
          baseWarmth * 0.64 +
          wTiming * (0.12 + tUrgency * 0.20) +
          wSwitch * 0.28 +
          wComplete * 0.18 +
          pulse * 0.22 +
          celeb * 0.24) *
          (1 - wRest * 0.26) *
          (1 - wRestDay * 0.78),
        0.03,
        0.95
      );
      var amberRadius = w * (
        0.18 +
        baseWarmth * 0.31 -
        tUrgency * 0.04 +
        wSwitch * 0.05 +
        breathe * 1.15 +
        pulse * 0.15 +
        celeb * 0.08
      );
      drawFeatheredCloud(
        cx + Math.sin(t * 0.52) * w * 0.05 * orbitScale - switchLateral * 0.85,
        cy + Math.cos(t * 0.48) * h * 0.05 * orbitScale,
        amberRadius,
        247,
        182,
        67,
        amberAlpha
      );

      // Cloud D2: Switch-Mode Dual Focus Beacon & Ring during 5s side-plank swap
      if (wSwitch > 0.02) {
        var beaconPulse = 0.5 + 0.5 * Math.sin(t * 6.4);
        drawFeatheredCloud(
          cx,
          cy,
          w * (0.24 + beaconPulse * 0.07),
          255,
          196,
          92,
          wSwitch * (0.24 + beaconPulse * 0.18)
        );
        drawShockwaveRing(
          cx,
          cy,
          w * (0.31 + beaconPulse * 0.045),
          w * 0.085,
          247,
          142,
          56,
          wSwitch * (0.16 + beaconPulse * 0.16)
        );
      }

      // Cloud D3: Timer Countdown Tightening Focal Core (subtle iris intensifying toward 00:00)
      if (tFocus > 0.02 && (wTiming > 0.02 || wSwitch > 0.02)) {
        var focusStrength = clamp(wTiming + wSwitch, 0, 1) * tUrgency;
        if (focusStrength > 0.01) {
          var irisRadius = w * lerp(0.36, 0.19, tFocus);
          drawShockwaveRing(
            cx,
            cy,
            irisRadius,
            w * lerp(0.11, 0.065, tFocus),
            252,
            196,
            96,
            focusStrength * 0.24
          );
          drawFeatheredCloud(
            cx,
            cy,
            w * lerp(0.20, 0.13, tFocus),
            255,
            218,
            136,
            focusStrength * 0.22
          );
        }
      }

      // Cloud E: Golden Harmony Halo & Orbiting Specular Warmth ('complete' + celebrate)
      var harmonyWeight = clamp(
        Math.max(wComplete, (p - 0.86) / 0.14) * (1 - wRestDay),
        0,
        1
      );
      if (harmonyWeight > 0.005 || celeb > 0.005) {
        var crownWeight = clamp(harmonyWeight + celeb * 0.65, 0, 1.25);
        drawFeatheredCloud(
          cx,
          cy,
          w * (0.49 + Math.sin(t * 1.02) * 0.032 + pulse * 0.07 + celeb * 0.10),
          247,
          182,
          67,
          Math.min(0.38, 0.27 * crownWeight)
        );

        // Orbiting specular warmth: 3 luminous champagne-gold wisps slowly circling in harmony
        var specCount = 3;
        for (var s = 0; s < specCount; s++) {
          var angle = t * (0.36 + s * 0.09) + s * 2.0944; // 120-degree harmonic spacing
          var orbitR = w * (0.15 + (s % 2) * 0.055 + celeb * 0.06 + Math.sin(t * 0.8 + s) * 0.018);
          var sx = cx + Math.cos(angle) * orbitR;
          var sy = cy + Math.sin(angle * 0.94 + s * 0.4) * orbitR;
          var specRadius = w * (0.17 + s * 0.025 + celeb * 0.05);
          var specAlpha = Math.min(0.36, (0.135 + 0.035 * Math.sin(t * 1.5 + s * 1.7)) * crownWeight);
          drawFeatheredCloud(sx, sy, specRadius, 255, 228, 160, specAlpha);
        }
      }

      // Cloud F: Core Luminance Flash + Crisp Expanding Shockwave Ripples (pulse & celebrate)
      if (pulse > 0.01) {
        var coreFlashR = w * (0.22 + Math.min(1.2, pulse) * 0.09);
        if (wRestDay > 0.5 || wRest > 0.5) {
          drawFeatheredCloud(cx, cy, coreFlashR, 162, 182, 152, Math.min(0.32, pulse * 0.22));
        } else if (wSwitch > 0.5) {
          drawFeatheredCloud(cx, cy, coreFlashR, 255, 166, 78, Math.min(0.42, pulse * 0.28));
        } else {
          drawFeatheredCloud(cx, cy, coreFlashR, 255, 214, 128, Math.min(0.40, pulse * 0.26));
        }
      }

      if (!reducedMotion && ripples.length > 0) {
        for (var ri = 0; ri < ripples.length; ri++) {
          var rip = ripples[ri];
          if (rip.age < 0) continue;
          var u = clamp(rip.age / rip.duration, 0, 1);
          // Smooth cubic ease-out expansion from tight core out to obsidian frame
          var eased = 1 - Math.pow(1 - u, 3);
          var fade = Math.pow(1 - u, 1.65) * Math.min(1, u * 7.5);
          var ringRadius = w * lerp(0.08, 0.60, eased);
          var ringBand = w * lerp(0.11, 0.19, eased);
          var ringAlpha = clamp(fade * 0.34 * rip.strength, 0, 0.52);

          if (rip.kind === 'calm') {
            drawShockwaveRing(cx, cy, ringRadius, ringBand, 148, 168, 146, ringAlpha);
          } else if (rip.kind === 'switch') {
            drawShockwaveRing(cx, cy, ringRadius, ringBand, 245, 134, 54, ringAlpha * 1.12);
          } else if (rip.kind === 'gold') {
            drawShockwaveRing(cx, cy, ringRadius, ringBand, 255, 214, 122, ringAlpha * 1.15);
          } else {
            drawShockwaveRing(cx, cy, ringRadius, ringBand, 247, 184, 74, ringAlpha);
          }
        }
      }

      // 3. Powdery pigment grain overlay
      if (pigmentGrainCanvas) {
        ctx.globalCompositeOperation = 'overlay';
        ctx.drawImage(pigmentGrainCanvas, 0, 0, w, h);
      }

      // 4. Subtle framing edge vignette so light feels contained inside obsidian glass
      ctx.globalCompositeOperation = 'source-over';
      var vignetteInner = w * lerp(0.36, 0.32, wRestDay);
      var vignetteAlpha = lerp(0.36, 0.46, wRestDay);
      var vignette = ctx.createRadialGradient(cx, cy, vignetteInner, cx, cy, w * 0.74);
      vignette.addColorStop(0, 'rgba(11, 13, 14, 0)');
      vignette.addColorStop(1, 'rgba(11, 13, 14, ' + vignetteAlpha.toFixed(3) + ')');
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

      var targetActiveTimer = timerProgressRaw !== null ? 1 : 0;
      timerActiveWeight = damp(timerActiveWeight, targetActiveTimer, 4.5, dt);
      if (timerProgressRaw !== null) {
        timerProgressCurrent = damp(timerProgressCurrent, timerProgressTarget, 5.5, dt);
      } else if (timerActiveWeight < 0.005) {
        timerActiveWeight = 0;
        timerProgressCurrent = 0;
      }

      var targetRestDay = currentMode === 'rest-day' ? 1 : 0;
      var targetActive = currentMode === 'active' ? 1 : 0;
      var targetTiming = currentMode === 'timing' ? 1 : 0;
      var targetRest = currentMode === 'rest' ? 1 : 0;
      var targetSwitch = currentMode === 'switch' ? 1 : 0;
      var targetComplete =
        currentMode === 'complete' || (progressTarget >= 0.999 && currentMode !== 'rest-day')
          ? 1
          : 0;

      wRestDay = damp(wRestDay, targetRestDay, 2.4, dt);
      wActive = damp(wActive, targetActive, 3.5, dt);
      wTiming = damp(wTiming, targetTiming, 4.2, dt);
      wRest = damp(wRest, targetRest, 3.0, dt);
      wSwitch = damp(wSwitch, targetSwitch, 6.0, dt);
      wComplete = damp(wComplete, targetComplete, 2.8, dt);

      // Exponential core pulse & celebration decay
      if (pulseEnergy > 0.001) {
        pulseEnergy *= Math.exp(-4.1 * dt);
        if (pulseEnergy < 0.001) pulseEnergy = 0;
      }
      if (celebrateEnergy > 0.001) {
        celebrateEnergy *= Math.exp(-1.35 * dt);
        if (celebrateEnergy < 0.001) celebrateEnergy = 0;
      }

      // Advance & prune expanding shockwave ripples
      if (ripples.length > 0) {
        for (var i = ripples.length - 1; i >= 0; i--) {
          ripples[i].age += dt;
          if (ripples[i].age >= ripples[i].duration) {
            ripples.splice(i, 1);
          }
        }
      }

      // Advance orbital phase at mode-appropriate cadence
      var tUrgency = clamp(timerProgressCurrent, 0, 1) * timerActiveWeight;
      var cadence =
        0.84 -
        wRestDay * 0.48 +
        wActive * 0.16 +
        wTiming * (0.88 + tUrgency * 0.45) -
        wRest * 0.40 +
        wSwitch * 1.45 -
        wComplete * 0.14 +
        celebrateEnergy * 0.42;
      phase += dt * Math.max(0.28, cadence);

      renderFrame(phase);

      if (typeof global.requestAnimationFrame === 'function') {
        rafId = global.requestAnimationFrame(step);
      }
    }

    function ensureLoopOrStaticRender() {
      if (destroyed || !ctx) return;

      if (reducedMotion) {
        stopLoop();
        ripples.length = 0;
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
        celebrateEnergy = 0;
      }
      ensureLoopOrStaticRender();
    }

    function setMode(mode) {
      currentMode = normalizeMode(mode);
      if (reducedMotion) {
        pulseEnergy = 0;
        celebrateEnergy = 0;
      }
      ensureLoopOrStaticRender();
    }

    /**
     * Updates active timer countdown progress (0..1 as countdown approaches 00:00, or null when idle).
     */
    function setTimerProgress(p) {
      if (p === null || p === undefined || p === false || (typeof p === 'string' && p.trim() === '')) {
        timerProgressRaw = null;
        timerProgressTarget = 0;
      } else {
        var num = Number(p);
        if (!isFinite(num)) {
          timerProgressRaw = null;
          timerProgressTarget = 0;
        } else {
          var clean = clamp(num, 0, 1);
          timerProgressRaw = clean;
          timerProgressTarget = clean;
        }
      }
      ensureLoopOrStaticRender();
    }

    function getTimerProgress() {
      return timerProgressRaw;
    }

    /**
     * Triggers a visibly crisp, smooth shockwave ring + core luminance bloom ripple.
     */
    function pulse(intensity) {
      var amt = intensity === undefined ? 1 : Math.max(0, Number(intensity) || 0);
      if (amt <= 0) return;

      if (reducedMotion) {
        pulseEnergy = Math.min(0.4, amt * 0.35);
        ripples.length = 0;
        snapInterpolatedState();
        renderFrame(2.1);
        pulseEnergy = 0;
        return;
      }

      if (isPageHidden()) {
        return;
      }

      pulseEnergy = Math.min(1.6, pulseEnergy + amt * 0.85);
      spawnRipple(clamp(amt, 0.3, 1.45), currentRippleKind(), 1.0, 0);
      if (amt >= 1.15) {
        // Secondary harmonic trailing wave on big completions (e.g. round or plank done)
        spawnRipple(clamp(amt * 0.65, 0.25, 1.0), currentRippleKind(), 0.82, 0.11);
      }
      ensureLoopOrStaticRender();
    }

    /**
     * Celebratory golden harmonic multi-wave bloom burst for 100% session completion.
     */
    function celebrate(intensity) {
      var amt = intensity === undefined ? 1 : Math.max(0.2, Number(intensity) || 1);

      if (reducedMotion) {
        celebrateEnergy = 0.35;
        pulseEnergy = 0.3;
        ripples.length = 0;
        snapInterpolatedState();
        renderFrame(2.1);
        celebrateEnergy = 0;
        pulseEnergy = 0;
        return;
      }

      if (isPageHidden()) {
        return;
      }

      celebrateEnergy = clamp(Math.max(celebrateEnergy, amt), 0.4, 1.35);
      pulseEnergy = Math.min(1.6, Math.max(pulseEnergy, 1.15 * amt));

      // Staggered triple golden shockwave cascade
      spawnRipple(1.35 * amt, 'gold', 1.08, 0);
      spawnRipple(1.05 * amt, 'warm', 0.88, 0.14);
      spawnRipple(0.85 * amt, 'gold', 0.72, 0.30);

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
        celebrateEnergy = 0;
        ripples.length = 0;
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
      ripples.length = 0;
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
      setTimerProgress: setTimerProgress,
      getTimerProgress: getTimerProgress,
      pulse: pulse,
      celebrate: celebrate,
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
