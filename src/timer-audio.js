/**
 * Daily Circuit — Synthesized Web Audio Engine & Drift-Free Precision Timer (v4)
 * Dependency-free IIFE exposing window.DailyCircuitTimer (file:// and bundle safe).
 */
(function (global) {
  'use strict';

  var DEFAULT_MUTE_STORAGE_KEY = 'daily_circuit_audio_muted_v1';

  // ===========================================================================
  // 1. SYNTHESIZED WARM WEB AUDIO ENGINE
  // ===========================================================================
  function createAudioEngine(options) {
    var storageKey = DEFAULT_MUTE_STORAGE_KEY;
    var muted = false;
    var persist = true;

    if (typeof options === 'boolean') {
      muted = options;
    } else if (options && typeof options === 'object') {
      if (typeof options.storageKey === 'string' && options.storageKey.length > 0) {
        storageKey = options.storageKey;
      }
      if (typeof options.persist === 'boolean') {
        persist = options.persist;
      }
      if (typeof options.muted === 'boolean') {
        muted = options.muted;
      } else if (persist) {
        muted = readStoredMute(storageKey, false);
      }
    } else {
      muted = readStoredMute(storageKey, false);
    }

    var audioCtx = null;
    var masterOut = null;

    function readStoredMute(key, fallback) {
      try {
        if (!global.localStorage) return fallback;
        var raw = global.localStorage.getItem(key);
        if (raw === 'true' || raw === '1') return true;
        if (raw === 'false' || raw === '0') return false;
      } catch (_) {
        // Ignore storage errors (private mode / file:// restrictions)
      }
      return fallback;
    }

    function writeStoredMute(key, val) {
      if (!persist) return;
      try {
        if (global.localStorage) {
          global.localStorage.setItem(key, val ? 'true' : 'false');
        }
      } catch (_) {
        // Ignore storage errors
      }
    }

    function getOrCreateContext() {
      try {
        if (!audioCtx) {
          var Ctx = global.AudioContext || global.webkitAudioContext;
          if (!Ctx) return null;
          audioCtx = new Ctx();

          // Transparent safety limiter/compressor prevents clipping when lush chords overlap
          if (audioCtx && typeof audioCtx.createDynamicsCompressor === 'function') {
            try {
              var comp = audioCtx.createDynamicsCompressor();
              if (comp.threshold && typeof comp.threshold.setValueAtTime === 'function') {
                comp.threshold.setValueAtTime(-6, audioCtx.currentTime);
                comp.knee.setValueAtTime(12, audioCtx.currentTime);
                comp.ratio.setValueAtTime(4, audioCtx.currentTime);
                comp.attack.setValueAtTime(0.004, audioCtx.currentTime);
                comp.release.setValueAtTime(0.18, audioCtx.currentTime);
              }
              comp.connect(audioCtx.destination);
              masterOut = comp;
            } catch (_) {
              masterOut = audioCtx.destination;
            }
          } else if (audioCtx) {
            masterOut = audioCtx.destination;
          }
        }
        if (audioCtx && audioCtx.state === 'suspended') {
          var resumePromise = audioCtx.resume();
          if (resumePromise && typeof resumePromise.catch === 'function') {
            resumePromise.catch(function () {});
          }
        }
        return audioCtx;
      } catch (_) {
        return null;
      }
    }

    /**
     * Unlocks Web Audio on user gesture (safe to call even while muted).
     */
    function unlock() {
      try {
        var ctx = getOrCreateContext();
        if (!ctx) return false;
        // Play an ultra-short silent buffer to unlock iOS/Safari audio pipeline
        var buffer = ctx.createBuffer(1, 1, 22050);
        var source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
        return true;
      } catch (_) {
        return false;
      }
    }

    /**
     * Synthesizes a single warm partial with soft linear attack, optional pitch glide,
     * gentle low-pass warmth, and click-free exponential release.
     */
    function schedulePartial(spec) {
      if (muted) return;
      try {
        var ctx = getOrCreateContext();
        if (!ctx) return;

        var offset = spec.offset || 0;
        var duration = Math.max(0.03, spec.duration || 0.2);
        var attack = Math.min(duration * 0.35, spec.attack || 0.014);
        var peakGain = Math.max(0.0002, spec.gain || 0.08);
        var type = spec.type === 'triangle' ? 'triangle' : 'sine';

        var t0 = ctx.currentTime + Math.max(0, offset);
        var tAttack = t0 + attack;
        var tEnd = t0 + duration;

        var osc = ctx.createOscillator();
        var gainNode = ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(spec.freq, t0);
        if (spec.freqEnd && spec.freqEnd !== spec.freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, spec.freqEnd), tEnd);
        }

        // Click-free envelope: zero -> soft linear attack -> natural exponential decay
        gainNode.gain.setValueAtTime(0.0001, t0);
        gainNode.gain.linearRampToValueAtTime(peakGain, tAttack);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, tEnd);

        // Gentle low-pass filter on triangle overtones so zero harshness ever leaks through
        if (type === 'triangle' && typeof ctx.createBiquadFilter === 'function') {
          var filter = ctx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(spec.cutoff || 2200, t0);
          filter.Q.setValueAtTime(spec.q || 0.7, t0);
          osc.connect(filter);
          filter.connect(gainNode);
        } else {
          osc.connect(gainNode);
        }

        gainNode.connect(masterOut || ctx.destination);
        osc.start(t0);
        osc.stop(tEnd + 0.025);
      } catch (_) {
        // Fail silently if audio hardware or browser blocks playback
      }
    }

    function setMuted(nextMuted) {
      muted = Boolean(nextMuted);
      writeStoredMute(storageKey, muted);
      return muted;
    }

    function toggleMuted() {
      return setMuted(!muted);
    }

    function isMuted() {
      return muted;
    }

    /**
     * Crisp, warm start bell (C5 fundamental + G5 fifth + soft C6 harmonic shimmer).
     */
    function playStart() {
      schedulePartial({ freq: 523.25, offset: 0, duration: 0.32, gain: 0.13, attack: 0.012, type: 'sine' });
      schedulePartial({ freq: 783.99, offset: 0.015, duration: 0.26, gain: 0.055, attack: 0.014, type: 'triangle', cutoff: 2000 });
      schedulePartial({ freq: 1046.5, offset: 0.025, duration: 0.22, gain: 0.045, attack: 0.012, type: 'sine' });
    }

    /**
     * Soft wooden marimba countdown tick for 3-2-1 boundaries.
     */
    function playTick() {
      schedulePartial({ freq: 659.25, offset: 0, duration: 0.09, gain: 0.075, attack: 0.008, type: 'sine' });
      schedulePartial({ freq: 1318.51, offset: 0, duration: 0.055, gain: 0.022, attack: 0.006, type: 'sine' });
    }

    /**
     * Unmistakably distinct, crisp 3-pulse rising quartal beacon ("ta-ta-DING!": E5 -> A5 -> D6)
     * so the user holding Left Side Plank immediately knows to flip to Right Side without looking.
     */
    function playSwitchSide() {
      // Pulse 1 (0ms): Crisp percussive bell tap on E5 + B5 harmonic
      schedulePartial({ freq: 659.25, offset: 0, duration: 0.105, gain: 0.165, attack: 0.006, type: 'sine' });
      schedulePartial({ freq: 987.77, offset: 0, duration: 0.085, gain: 0.075, attack: 0.006, type: 'triangle', cutoff: 2800 });

      // Pulse 2 (115ms): Stepping up fourth to A5 + E6 harmonic
      schedulePartial({ freq: 880.0, offset: 0.115, duration: 0.11, gain: 0.175, attack: 0.006, type: 'sine' });
      schedulePartial({ freq: 1318.51, offset: 0.115, duration: 0.09, gain: 0.08, attack: 0.006, type: 'triangle', cutoff: 3000 });

      // Pulse 3 (240ms): Bright, clear landing chime on D6 + D5 warm body + A6 bell overtone
      schedulePartial({ freq: 587.33, offset: 0.24, duration: 0.36, gain: 0.115, attack: 0.008, type: 'triangle', cutoff: 2400 });
      schedulePartial({ freq: 1174.66, offset: 0.24, duration: 0.44, gain: 0.195, attack: 0.007, type: 'sine' });
      schedulePartial({ freq: 1760.0, offset: 0.245, duration: 0.30, gain: 0.065, attack: 0.007, type: 'sine' });
    }

    /**
     * Calm, uplifting breath-in triad (G4 -> C5 -> E5) when between-round 90s rest finishes.
     */
    function playRestDone() {
      schedulePartial({ freq: 392.0, offset: 0, duration: 0.38, gain: 0.105, attack: 0.018, type: 'triangle', cutoff: 1800 });
      schedulePartial({ freq: 523.25, offset: 0.095, duration: 0.40, gain: 0.115, attack: 0.016, type: 'sine' });
      schedulePartial({ freq: 659.25, offset: 0.19, duration: 0.50, gain: 0.115, attack: 0.016, type: 'sine' });
    }

    /**
     * Gentle, warm two-note singing-bowl chime (F4 -> A4 + soft F5 harmonic) for 30s cool-down stretches.
     */
    function playStretchDone() {
      // Note 1: Warm mellow F4 fundamental + soft C5 fifth warmth
      schedulePartial({ freq: 349.23, offset: 0, duration: 0.56, gain: 0.125, attack: 0.024, type: 'sine' });
      schedulePartial({ freq: 523.25, offset: 0.01, duration: 0.44, gain: 0.045, attack: 0.026, type: 'triangle', cutoff: 1450 });

      // Note 2: Serene rising major-third A4 + gentle F5 singing-bowl shimmer
      schedulePartial({ freq: 440.0, offset: 0.195, duration: 0.74, gain: 0.13, attack: 0.024, type: 'sine' });
      schedulePartial({ freq: 698.46, offset: 0.205, duration: 0.66, gain: 0.068, attack: 0.026, type: 'sine' });
    }

    /**
     * Warm major-add9 arpeggiated completion chord (C5 - E5 - G5 - C6 - D6 shimmer) for a single plank/round.
     */
    function playComplete() {
      schedulePartial({ freq: 523.25, offset: 0, duration: 0.62, gain: 0.13, attack: 0.015, type: 'sine' });
      schedulePartial({ freq: 659.25, offset: 0.075, duration: 0.62, gain: 0.115, attack: 0.015, type: 'sine' });
      schedulePartial({ freq: 783.99, offset: 0.15, duration: 0.70, gain: 0.12, attack: 0.015, type: 'triangle', cutoff: 2400 });
      schedulePartial({ freq: 1046.5, offset: 0.23, duration: 0.85, gain: 0.105, attack: 0.015, type: 'sine' });
      schedulePartial({ freq: 1174.66, offset: 0.31, duration: 0.78, gain: 0.045, attack: 0.02, type: 'sine' });
    }

    /**
     * Rich, uplifting two-octave Cmaj9 harp-bell arpeggio & sustained chord bloom for 100% full workout completion.
     */
    function playSessionComplete() {
      // Warm C4 + G4 harmonic foundation
      schedulePartial({ freq: 261.63, offset: 0, duration: 1.35, gain: 0.12, attack: 0.02, type: 'triangle', cutoff: 1250 });
      schedulePartial({ freq: 392.0, offset: 0.04, duration: 1.25, gain: 0.085, attack: 0.02, type: 'sine' });

      // Ascending Cmaj9 arpeggio cascade (C5 -> E5 -> G5 -> B5 -> D6)
      schedulePartial({ freq: 523.25, offset: 0.07, duration: 1.15, gain: 0.13, attack: 0.015, type: 'sine' });
      schedulePartial({ freq: 659.25, offset: 0.155, duration: 1.10, gain: 0.12, attack: 0.015, type: 'sine' });
      schedulePartial({ freq: 783.99, offset: 0.24, duration: 1.12, gain: 0.125, attack: 0.015, type: 'triangle', cutoff: 2300 });
      schedulePartial({ freq: 987.77, offset: 0.325, duration: 1.12, gain: 0.095, attack: 0.016, type: 'sine' });
      schedulePartial({ freq: 1174.66, offset: 0.41, duration: 1.20, gain: 0.105, attack: 0.016, type: 'sine' });

      // Radiant C6 + G6 octave crown bloom
      schedulePartial({ freq: 1046.5, offset: 0.50, duration: 1.38, gain: 0.13, attack: 0.018, type: 'sine' });
      schedulePartial({ freq: 1567.98, offset: 0.515, duration: 1.28, gain: 0.078, attack: 0.02, type: 'sine' });
    }

    /**
     * Subtle, tactile felt-pluck confirmation when checking off an exercise.
     */
    function playCheck() {
      schedulePartial({ freq: 440.0, freqEnd: 523.25, offset: 0, duration: 0.075, gain: 0.06, attack: 0.007, type: 'sine' });
      schedulePartial({ freq: 880.0, offset: 0.015, duration: 0.085, gain: 0.032, attack: 0.007, type: 'sine' });
    }

    return {
      unlock: unlock,
      setMuted: setMuted,
      toggleMuted: toggleMuted,
      isMuted: isMuted,
      playStart: playStart,
      playTick: playTick,
      playSwitchSide: playSwitchSide,
      playRestDone: playRestDone,
      playStretchDone: playStretchDone,
      playComplete: playComplete,
      playSessionComplete: playSessionComplete,
      playCheck: playCheck
    };
  }

  // ===========================================================================
  // 2. DRIFT-FREE PRECISION TIMER WITH AUTOMATIC SCREEN WAKE LOCK
  // ===========================================================================
  function createPrecisionTimer(callbacks) {
    var cb = callbacks || {};
    var onTick = typeof cb.onTick === 'function' ? cb.onTick : null;
    var onProgress = typeof cb.onProgress === 'function' ? cb.onProgress : null;
    var onComplete = typeof cb.onComplete === 'function' ? cb.onComplete : null;
    var onStateChange = typeof cb.onStateChange === 'function' ? cb.onStateChange : null;
    var onWakeLockChange = typeof cb.onWakeLockChange === 'function' ? cb.onWakeLockChange : null;

    var running = false;
    var totalSeconds = 60;
    var remainingMs = 60000;
    var targetEndMs = null;
    var lastWholeSecond = 60;
    var meta = {};

    var rafId = null;
    var intervalId = null;
    var wakeLockSentinel = null;
    var wakeLockActive = false;
    var destroyed = false;

    function cloneMeta(input) {
      if (!input || typeof input !== 'object') return {};
      var copy = {};
      var keys = Object.keys(input);
      for (var i = 0; i < keys.length; i++) {
        copy[keys[i]] = input[keys[i]];
      }
      return copy;
    }

    function computeWholeSeconds(ms) {
      if (ms <= 0) return 0;
      return Math.ceil(ms / 1000);
    }

    function getState() {
      var liveRemainingMs = remainingMs;
      if (running && targetEndMs !== null) {
        liveRemainingMs = Math.max(0, targetEndMs - Date.now());
      }
      var totalMs = totalSeconds * 1000;
      var remSecs = computeWholeSeconds(liveRemainingMs);
      var elapsedProgress = totalMs > 0 ? Math.min(1, Math.max(0, 1 - liveRemainingMs / totalMs)) : 0;
      var remainingRatio = totalMs > 0 ? Math.min(1, Math.max(0, liveRemainingMs / totalMs)) : 0;

      return {
        running: running,
        totalSeconds: totalSeconds,
        remainingMs: liveRemainingMs,
        remainingSeconds: remSecs,
        progress: elapsedProgress,
        remainingRatio: remainingRatio,
        meta: cloneMeta(meta),
        wakeLockActive: wakeLockActive
      };
    }

    function safeCall(fn, arg1, arg2) {
      if (!fn) return;
      try {
        fn(arg1, arg2);
      } catch (err) {
        if (global.console && typeof global.console.error === 'function') {
          global.console.error('[DailyCircuitTimer]', err);
        }
      }
    }

    // -------------------------------------------------------------------------
    // Screen Wake Lock Management (fails silently if unsupported or blocked)
    // -------------------------------------------------------------------------
    function setWakeLockStatus(active) {
      var next = Boolean(active);
      if (wakeLockActive === next) return;
      wakeLockActive = next;
      safeCall(onWakeLockChange, wakeLockActive, getState());
    }

    function acquireWakeLock() {
      if (destroyed || !running) return;
      if (wakeLockSentinel) return;
      try {
        if (
          !global.navigator ||
          !global.navigator.wakeLock ||
          typeof global.navigator.wakeLock.request !== 'function'
        ) {
          return;
        }
        if (global.document && global.document.visibilityState === 'hidden') {
          return;
        }
        global.navigator.wakeLock
          .request('screen')
          .then(function (sentinel) {
            if (destroyed || !running) {
              try {
                sentinel.release();
              } catch (_) {}
              return;
            }
            wakeLockSentinel = sentinel;
            setWakeLockStatus(true);
            if (sentinel && typeof sentinel.addEventListener === 'function') {
              sentinel.addEventListener('release', function () {
                if (wakeLockSentinel === sentinel) {
                  wakeLockSentinel = null;
                }
                setWakeLockStatus(false);
              });
            }
          })
          .catch(function () {
            setWakeLockStatus(false);
          });
      } catch (_) {
        setWakeLockStatus(false);
      }
    }

    function releaseWakeLock() {
      var sentinel = wakeLockSentinel;
      wakeLockSentinel = null;
      if (!sentinel) {
        setWakeLockStatus(false);
        return;
      }
      try {
        var rel = sentinel.release();
        if (rel && typeof rel.catch === 'function') {
          rel.catch(function () {});
        }
      } catch (_) {}
      setWakeLockStatus(false);
    }

    // -------------------------------------------------------------------------
    // Dual-Driver Loop: rAF (smooth foreground) + 100ms Interval (background tab)
    // -------------------------------------------------------------------------
    function stopLoops() {
      if (rafId !== null && typeof global.cancelAnimationFrame === 'function') {
        global.cancelAnimationFrame(rafId);
      }
      rafId = null;
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function evaluateClock() {
      if (!running || targetEndMs === null) return;

      var now = Date.now();
      remainingMs = Math.max(0, targetEndMs - now);
      var currentWhole = computeWholeSeconds(remainingMs);

      if (remainingMs <= 0) {
        remainingMs = 0;
        targetEndMs = null;
        running = false;
        stopLoops();
        releaseWakeLock();

        var finalState = getState();
        if (lastWholeSecond !== 0) {
          lastWholeSecond = 0;
          safeCall(onTick, finalState);
        }
        if (onProgress) {
          safeCall(onProgress, finalState);
        }
        safeCall(onStateChange, finalState, 'complete');
        safeCall(onComplete, finalState);
        return;
      }

      if (currentWhole !== lastWholeSecond) {
        lastWholeSecond = currentWhole;
        safeCall(onTick, getState());
      }

      if (onProgress) {
        safeCall(onProgress, getState());
      }
    }

    function rafStep() {
      if (!running) return;
      evaluateClock();
      if (running && typeof global.requestAnimationFrame === 'function') {
        rafId = global.requestAnimationFrame(rafStep);
      }
    }

    function startLoops() {
      stopLoops();
      if (typeof global.requestAnimationFrame === 'function') {
        rafId = global.requestAnimationFrame(rafStep);
      }
      intervalId = setInterval(evaluateClock, 100);
    }

    // -------------------------------------------------------------------------
    // Public Timer Controls
    // -------------------------------------------------------------------------
    function configure(seconds, nextMeta, autoStart) {
      stopLoops();
      running = false;
      targetEndMs = null;

      var cleanSeconds = Math.max(0, Number(seconds) || 0);
      totalSeconds = cleanSeconds;
      remainingMs = Math.round(cleanSeconds * 1000);
      lastWholeSecond = computeWholeSeconds(remainingMs);
      meta = cloneMeta(nextMeta);

      if (!autoStart) {
        releaseWakeLock();
      }

      var state = getState();
      safeCall(onStateChange, state, 'configure');

      if (autoStart) {
        return start();
      }
      return state;
    }

    function start() {
      if (destroyed) return getState();
      if (running) return getState();

      if (remainingMs <= 0) {
        remainingMs = Math.round(totalSeconds * 1000);
      }
      if (remainingMs <= 0) {
        return getState();
      }

      running = true;
      targetEndMs = Date.now() + remainingMs;
      lastWholeSecond = computeWholeSeconds(remainingMs);

      acquireWakeLock();
      startLoops();

      var state = getState();
      safeCall(onStateChange, state, 'start');
      return state;
    }

    function pause() {
      if (!running) return getState();

      if (targetEndMs !== null) {
        remainingMs = Math.max(0, targetEndMs - Date.now());
      }
      running = false;
      targetEndMs = null;
      lastWholeSecond = computeWholeSeconds(remainingMs);

      stopLoops();
      releaseWakeLock();

      var state = getState();
      safeCall(onStateChange, state, 'pause');
      return state;
    }

    function toggle() {
      return running ? pause() : start();
    }

    function reset() {
      stopLoops();
      running = false;
      targetEndMs = null;
      remainingMs = Math.round(totalSeconds * 1000);
      lastWholeSecond = computeWholeSeconds(remainingMs);
      releaseWakeLock();

      var state = getState();
      safeCall(onStateChange, state, 'reset');
      return state;
    }

    function addSeconds(delta) {
      var deltaSeconds = Number(delta) || 0;
      if (deltaSeconds === 0) return getState();

      var deltaMs = Math.round(deltaSeconds * 1000);
      var currentRemMs = running && targetEndMs !== null
        ? Math.max(0, targetEndMs - Date.now())
        : remainingMs;

      var nextRemMs = Math.max(0, currentRemMs + deltaMs);

      if (nextRemMs > totalSeconds * 1000) {
        totalSeconds = Math.ceil(nextRemMs / 1000);
      }

      remainingMs = nextRemMs;

      if (running) {
        if (nextRemMs <= 0) {
          targetEndMs = Date.now();
          evaluateClock();
          return getState();
        }
        targetEndMs = Date.now() + nextRemMs;
      }

      lastWholeSecond = computeWholeSeconds(remainingMs);
      var state = getState();
      safeCall(onStateChange, state, 'addSeconds');
      return state;
    }

    function handleVisibilityChange() {
      if (destroyed || !global.document) return;
      if (global.document.visibilityState === 'visible' && running) {
        evaluateClock();
        if (running) {
          acquireWakeLock();
        }
      }
    }

    if (global.document && typeof global.document.addEventListener === 'function') {
      global.document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    function destroy() {
      destroyed = true;
      stopLoops();
      running = false;
      targetEndMs = null;
      releaseWakeLock();
      if (global.document && typeof global.document.removeEventListener === 'function') {
        global.document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    }

    return {
      configure: configure,
      start: start,
      pause: pause,
      toggle: toggle,
      reset: reset,
      addSeconds: addSeconds,
      getState: getState,
      destroy: destroy
    };
  }

  global.DailyCircuitTimer = {
    createAudioEngine: createAudioEngine,
    createPrecisionTimer: createPrecisionTimer
  };
})(typeof window !== 'undefined' ? window : this);
