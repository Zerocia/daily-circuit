(function () {
  'use strict';

  // =========================================================================
  // 1. CONSTANTS & LOCAL-TIME DATE UTILITIES (UTC+7 / LOCAL DEVICE SAFE)
  // =========================================================================
  const LEGACY_V2_KEY = 'calisthenics_circuit_sessions_v2';
  const STORAGE_KEY_V3 = 'calisthenics_circuit_state_v3';
  const PLAN_START_ISO = '2026-12-14'; // Monday, December 14, 2026 = Day 1
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const ALLOWED_REST_SECONDS = [30, 45, 60, 90];
  const SIDE_SWITCH_SECONDS = 5;
  const UNDO_TOAST_MS = 5000;

  function toLocalISO(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseLocalISO(iso) {
    const parts = String(iso).split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  }

  function addDaysISO(iso, deltaDays) {
    const dt = parseLocalISO(iso);
    dt.setDate(dt.getDate() + deltaDays);
    return toLocalISO(dt);
  }

  function diffDaysISO(isoA, isoB) {
    const a = parseLocalISO(isoA);
    const b = parseLocalISO(isoB);
    return Math.round((a.getTime() - b.getTime()) / 86400000);
  }

  function isWeekendISO(iso) {
    const day = parseLocalISO(iso).getDay();
    return day === 0 || day === 6;
  }

  function getMondayOfWeekISO(iso) {
    const day = parseLocalISO(iso).getDay(); // 0=Sun, 1=Mon ... 6=Sat
    const offsetToMonday = day === 0 ? -6 : 1 - day;
    return addDaysISO(iso, offsetToMonday);
  }

  function formatDisplayDate(iso) {
    const dt = parseLocalISO(iso);
    return dt.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatShortMonth(iso) {
    const dt = parseLocalISO(iso);
    return dt.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  }

  function formatMMSS(totalSeconds) {
    const clamped = Math.max(0, Math.round(totalSeconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatMSS(totalSeconds) {
    const clamped = Math.max(0, Math.round(totalSeconds));
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  // =========================================================================
  // 2. WORKOUT SCHEDULE DEFINITION (CONFIRMED SPECS)
  // =========================================================================
  function buildRoundsForDate(iso, sidePlankMode) {
    const mode = sidePlankMode === 'each30' ? 'each30' : 'total30';
    const weekend = isWeekendISO(iso);
    const roundCount = weekend ? 5 : 3;
    const rounds = [];

    for (let r = 1; r <= roundCount; r++) {
      const isFinal = r === roundCount;
      const sidePlankValue = mode === 'each30' ? 60 : 30;
      const sidePlankMetric = mode === 'each30' ? '0:30 × 2' : '0:30';
      const finalSubtitle =
        mode === 'each30'
          ? 'Final round · Side planks (0:30 Left → 5s switch → 0:30 Right)'
          : 'Final round · Swap front plank for 30s side planks';

      rounds.push({
        id: `r${r}`,
        number: r,
        isFinal,
        title: isFinal ? `Round ${r} — Final` : `Round ${r}`,
        subtitle: isFinal ? finalSubtitle : 'Standard 5-move circuit',
        exercises: [
          {
            id: `r${r}-pushups`,
            name: 'Push-ups',
            metric: '10 reps',
            category: 'pushups',
            value: 10,
          },
          {
            id: `r${r}-squats`,
            name: 'Squats',
            metric: '20 reps',
            category: 'squats',
            value: 20,
          },
          {
            id: `r${r}-situps`,
            name: 'Sit-ups',
            metric: '20 reps',
            category: 'situps',
            value: 20,
          },
          {
            id: `r${r}-angels`,
            name: 'Prone snow angels',
            metric: '12 reps',
            category: 'angels',
            value: 12,
          },
          isFinal
            ? {
                id: `r${r}-plank`,
                name: 'Side Planks (Final Swap)',
                metric: sidePlankMetric,
                category: 'plank',
                value: sidePlankValue,
                timerSeconds: 30,
                isSidePlank: true,
              }
            : {
                id: `r${r}-plank`,
                name: 'Front Plank',
                metric: '1:00',
                category: 'plank',
                value: 60,
                timerSeconds: 60,
                isSidePlank: false,
              },
        ],
      });
    }

    return { weekend, roundCount, rounds };
  }

  // =========================================================================
  // 3. PERSISTENT STATE & SEAMLESS v2 -> v3 MIGRATION
  // =========================================================================
  const DEFAULT_SETTINGS = {
    restSeconds: 60,
    autoRestPrompt: true,
    sidePlankMode: 'total30',
    muted: false,
  };

  function sanitizeSessionsMap(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    Object.keys(raw).forEach((iso) => {
      if (!ISO_DATE_RE.test(iso)) return;
      const entry = raw[iso];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const checkedMap = {};
      Object.keys(entry).forEach((exId) => {
        if (entry[exId] === true) {
          checkedMap[exId] = true;
        }
      });
      if (Object.keys(checkedMap).length > 0) {
        clean[iso] = checkedMap;
      }
    });
    return clean;
  }

  function sanitizeNotesMap(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    Object.keys(raw).forEach((iso) => {
      if (!ISO_DATE_RE.test(iso)) return;
      if (typeof raw[iso] !== 'string') return;
      const trimmed = raw[iso].trim().slice(0, 600);
      if (trimmed) {
        clean[iso] = trimmed;
      }
    });
    return clean;
  }

  function sanitizeSettings(raw) {
    const s = Object.assign({}, DEFAULT_SETTINGS);
    if (!raw || typeof raw !== 'object') return s;
    const restVal = Number(raw.restSeconds);
    if (ALLOWED_REST_SECONDS.indexOf(restVal) !== -1) {
      s.restSeconds = restVal;
    }
    if (typeof raw.autoRestPrompt === 'boolean') {
      s.autoRestPrompt = raw.autoRestPrompt;
    }
    if (raw.sidePlankMode === 'total30' || raw.sidePlankMode === 'each30') {
      s.sidePlankMode = raw.sidePlankMode;
    }
    if (typeof raw.muted === 'boolean') {
      s.muted = raw.muted;
    }
    return s;
  }

  function loadAppState() {
    let v3Raw = null;
    let v2Raw = null;

    try {
      const str = localStorage.getItem(STORAGE_KEY_V3);
      if (str) v3Raw = JSON.parse(str);
    } catch (err) {
      console.warn('Unable to parse v3 state:', err);
    }

    try {
      const str = localStorage.getItem(LEGACY_V2_KEY);
      if (str) v2Raw = JSON.parse(str);
    } catch (err) {
      console.warn('Unable to parse legacy v2 sessions:', err);
    }

    const v2Sessions = sanitizeSessionsMap(v2Raw);
    let sessions = {};
    let notes = {};
    let settings = Object.assign({}, DEFAULT_SETTINGS);
    let needsSave = false;

    if (v3Raw && typeof v3Raw === 'object') {
      sessions = sanitizeSessionsMap(v3Raw.sessions);
      notes = sanitizeNotesMap(v3Raw.notes);
      settings = sanitizeSettings(v3Raw.settings);

      // One-time merge of any legacy v2 dates not yet migrated into v3
      if (!v3Raw.migratedFromV2 && Object.keys(v2Sessions).length > 0) {
        Object.keys(v2Sessions).forEach((iso) => {
          if (!sessions[iso]) {
            sessions[iso] = Object.assign({}, v2Sessions[iso]);
          } else {
            sessions[iso] = Object.assign({}, v2Sessions[iso], sessions[iso]);
          }
        });
        needsSave = true;
      }
    } else if (Object.keys(v2Sessions).length > 0) {
      sessions = v2Sessions;
      needsSave = true;
    }

    const state = {
      version: 3,
      migratedFromV2: true,
      sessions,
      notes,
      settings,
    };

    if (needsSave) {
      persistAppState(state);
    }

    return state;
  }

  function persistAppState(state) {
    try {
      localStorage.setItem(STORAGE_KEY_V3, JSON.stringify(state));
    } catch (err) {
      console.warn('Unable to save v3 state:', err);
    }
    // Keep v2 sessions key synchronized for backwards safety
    try {
      localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(state.sessions));
    } catch (err) {
      // Ignore secondary storage errors
    }
  }

  // =========================================================================
  // 4. APPLICATION RUNTIME STATE
  // =========================================================================
  const appState = loadAppState();
  let todayISO = toLocalISO(new Date());
  let selectedISO = todayISO;
  let activeView = 'circuit';

  let lastRenderedDateISO = null;
  let justCheckedId = null;

  let isResetConfirming = false;
  let resetConfirmTimer = null;

  let otherSideReady = false;
  let restPromptState = null; // { roundNumber, dateISO } | null

  let activeToast = null; // { el, dismissTimer }
  let noteSaveDebounce = null;
  let noteSavedBadgeTimer = null;
  let isModalOpen = false;
  let lastModalOpener = null;

  // =========================================================================
  // 5. SESSION HELPERS & STATISTICS
  // =========================================================================
  function getSessionChecked(iso) {
    const entry = appState.sessions[iso];
    return entry && typeof entry === 'object' ? entry : {};
  }

  function cloneSessionSnapshot(iso) {
    const entry = appState.sessions[iso];
    if (!entry || typeof entry !== 'object') return null;
    const keys = Object.keys(entry);
    if (keys.length === 0) return null;
    return Object.assign({}, entry);
  }

  function restoreSessionSnapshot(iso, snapshot) {
    if (snapshot && Object.keys(snapshot).length > 0) {
      appState.sessions[iso] = Object.assign({}, snapshot);
    } else {
      delete appState.sessions[iso];
    }
    persistAppState(appState);
  }

  function setExerciseChecked(iso, exerciseId, checked) {
    if (checked) {
      if (!appState.sessions[iso]) appState.sessions[iso] = {};
      appState.sessions[iso][exerciseId] = true;
    } else if (appState.sessions[iso]) {
      delete appState.sessions[iso][exerciseId];
      if (Object.keys(appState.sessions[iso]).length === 0) {
        delete appState.sessions[iso];
      }
    }
    persistAppState(appState);
  }

  function getSessionStats(iso) {
    const { weekend, roundCount, rounds } = buildRoundsForDate(
      iso,
      appState.settings.sidePlankMode
    );
    const checked = getSessionChecked(iso);

    let completedMoves = 0;
    let completedRounds = 0;
    let totalMoves = 0;
    let nextUnchecked = null;

    const done = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };
    const target = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };

    rounds.forEach((round) => {
      let roundDone = true;
      round.exercises.forEach((ex, exIdx) => {
        totalMoves += 1;
        target[ex.category] += ex.value;
        if (checked[ex.id]) {
          completedMoves += 1;
          done[ex.category] += ex.value;
        } else {
          roundDone = false;
          if (!nextUnchecked) {
            nextUnchecked = { round, exercise: ex, index: exIdx };
          }
        }
      });
      if (roundDone) completedRounds += 1;
    });

    const progress = totalMoves > 0 ? completedMoves / totalMoves : 0;
    const isComplete = completedMoves === totalMoves && totalMoves > 0;

    return {
      weekend,
      roundCount,
      rounds,
      totalMoves,
      completedMoves,
      completedRounds,
      progress,
      isComplete,
      done,
      target,
      nextUnchecked,
    };
  }

  function isRoundCompleteForDate(iso, roundNumber) {
    const stats = getSessionStats(iso);
    const round = stats.rounds.find((r) => r.number === roundNumber);
    if (!round) return false;
    const checked = getSessionChecked(iso);
    return round.exercises.every((ex) => Boolean(checked[ex.id]));
  }

  function computeStreaksAndLifetime() {
    const savedDates = Object.keys(appState.sessions).sort();
    const completedDates = [];
    const lifetime = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };

    savedDates.forEach((iso) => {
      const stats = getSessionStats(iso);
      if (stats.isComplete) {
        completedDates.push(iso);
      }
      lifetime.pushups += stats.done.pushups;
      lifetime.squats += stats.done.squats;
      lifetime.situps += stats.done.situps;
      lifetime.angels += stats.done.angels;
      lifetime.plank += stats.done.plank;
    });

    // Current streak: consecutive completed days ending today (or yesterday if today is still in progress)
    let currentStreak = 0;
    let cursor = todayISO;
    if (!getSessionStats(cursor).isComplete) {
      cursor = addDaysISO(cursor, -1);
    }
    while (getSessionStats(cursor).isComplete) {
      currentStreak += 1;
      cursor = addDaysISO(cursor, -1);
    }

    // Best streak across all recorded completed dates
    let bestStreak = 0;
    let runningStreak = 0;
    let prevISO = null;
    completedDates.forEach((iso) => {
      if (prevISO && diffDaysISO(iso, prevISO) === 1) {
        runningStreak += 1;
      } else {
        runningStreak = 1;
      }
      if (runningStreak > bestStreak) {
        bestStreak = runningStreak;
      }
      prevISO = iso;
    });

    return {
      currentStreak,
      bestStreak,
      completedDays: completedDates.length,
      lifetime,
    };
  }

  // =========================================================================
  // 6. DOM REFERENCES
  // =========================================================================
  const dom = {
    pageGrainCanvas: document.getElementById('page-grain-overlay'),
    bloomCanvas: document.getElementById('bloom-canvas'),

    // Header & Navigation
    dayHeadline: document.getElementById('day-headline'),
    daySubtitle: document.getElementById('day-subtitle'),
    prestartBanner: document.getElementById('prestart-banner'),
    jumpDay1Btn: document.getElementById('jump-day1-btn'),
    prevDayBtn: document.getElementById('prev-day-btn'),
    nextDayBtn: document.getElementById('next-day-btn'),
    navDateLabel: document.getElementById('nav-date-label'),
    navVolumeLabel: document.getElementById('nav-volume-label'),
    returnTodayBtn: document.getElementById('return-today-btn'),
    tabCircuit: document.getElementById('tab-circuit'),
    tabHistory: document.getElementById('tab-history'),
    settingsBtn: document.getElementById('settings-btn'),

    // Views
    viewCircuit: document.getElementById('view-circuit'),
    viewHistory: document.getElementById('view-history'),

    // Bloom & Timer
    bloomStateLabel: document.getElementById('bloom-state-label'),
    heroPercentLabel: document.getElementById('hero-percent-label'),
    timerCard: document.getElementById('timer-card'),
    timerModeBadge: document.getElementById('timer-mode-badge'),
    wakelockIndicator: document.getElementById('wakelock-indicator'),
    timerContextLabel: document.getElementById('timer-context-label'),
    presetBtns: Array.prototype.slice.call(document.querySelectorAll('.preset-btn')),
    muteBtn: document.getElementById('mute-btn'),
    iconSoundOn: document.getElementById('icon-sound-on'),
    iconSoundOff: document.getElementById('icon-sound-off'),
    timerDisplay: document.getElementById('timer-display'),
    timerToggleBtn: document.getElementById('timer-toggle-btn'),
    timerPlayIcon: document.getElementById('timer-play-icon'),
    timerPauseIcon: document.getElementById('timer-pause-icon'),
    timerToggleText: document.getElementById('timer-toggle-text'),
    timerAdd15Btn: document.getElementById('timer-add15-btn'),
    timerResetBtn: document.getElementById('timer-reset-btn'),
    timerProgressBar: document.getElementById('timer-progress-bar'),

    // Timer Subbars
    otherSideWrap: document.getElementById('other-side-wrap'),
    otherSideText: document.getElementById('other-side-text'),
    otherSideBtn: document.getElementById('other-side-btn'),
    sideSwitchBanner: document.getElementById('side-switch-banner'),
    sideSwitchText: document.getElementById('side-switch-text'),
    sideSwitchSkipBtn: document.getElementById('side-switch-skip-btn'),
    restPromptBanner: document.getElementById('rest-prompt-banner'),
    restPromptText: document.getElementById('rest-prompt-text'),
    restPromptStartBtn: document.getElementById('rest-prompt-start-btn'),
    restPromptDismissBtn: document.getElementById('rest-prompt-dismiss-btn'),

    // Progress & Session Totals
    roundsCompletedCount: document.getElementById('rounds-completed-count'),
    roundsTotalLabel: document.getElementById('rounds-total-label'),
    movesCompletedLabel: document.getElementById('moves-completed-label'),
    resetDayBtn: document.getElementById('reset-day-btn'),
    overallProgressBar: document.getElementById('overall-progress-bar'),
    sessionCompleteNote: document.getElementById('session-complete-note'),
    statPushups: document.getElementById('stat-pushups'),
    statSquats: document.getElementById('stat-squats'),
    statSitups: document.getElementById('stat-situps'),
    statAngels: document.getElementById('stat-angels'),
    statPlank: document.getElementById('stat-plank'),
    roundsContainer: document.getElementById('rounds-container'),

    // History View
    historyStreak: document.getElementById('history-streak'),
    historyBestStreak: document.getElementById('history-best-streak'),
    historyCompletedDays: document.getElementById('history-completed-days'),
    timelineGrid: document.getElementById('timeline-grid'),
    sessionNoteDate: document.getElementById('session-note-date'),
    sessionNoteSaved: document.getElementById('session-note-saved'),
    sessionNoteInput: document.getElementById('session-note-input'),
    recentNotesWrap: document.getElementById('recent-notes-wrap'),
    recentNotesList: document.getElementById('recent-notes-list'),
    lifePushups: document.getElementById('life-pushups'),
    lifeSquats: document.getElementById('life-squats'),
    lifeSitups: document.getElementById('life-situps'),
    lifeAngels: document.getElementById('life-angels'),
    lifePlank: document.getElementById('life-plank'),

    // Sticky Next Up Bar
    nextUpBar: document.getElementById('next-up-bar'),
    nextUpEyebrow: document.getElementById('next-up-eyebrow'),
    nextUpTitle: document.getElementById('next-up-title'),
    nextUpSecondaryBtn: document.getElementById('next-up-secondary-btn'),
    nextUpCtaBtn: document.getElementById('next-up-cta-btn'),
    nextUpCtaText: document.getElementById('next-up-cta-text'),

    // Toast Container
    toastContainer: document.getElementById('toast-container'),

    // Settings Modal
    settingsModal: document.getElementById('settings-modal'),
    settingsCloseBtn: document.getElementById('settings-close-btn'),
    restDurationBtns: Array.prototype.slice.call(
      document.querySelectorAll('.rest-duration-btn')
    ),
    autoRestToggle: document.getElementById('setting-auto-rest-toggle'),
    sidePlankModeBtns: Array.prototype.slice.call(
      document.querySelectorAll('.sideplank-mode-btn')
    ),
    soundToggle: document.getElementById('setting-sound-toggle'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    importJsonBtn: document.getElementById('import-json-btn'),
    importJsonInput: document.getElementById('import-json-input'),
    backupStatusMsg: document.getElementById('backup-status-msg'),
  };

  // =========================================================================
  // 7. AUDIO, BLOOM & PRECISION TIMER ENGINES
  // =========================================================================
  const timerLib = window.DailyCircuitTimer;
  const bloomLib = window.DailyCircuitBloom;

  // Initialize Audio Engine (preferring stored audio mute state if set, synced with appState)
  const audio = timerLib
    ? timerLib.createAudioEngine({
        muted: appState.settings.muted,
        persist: true,
      })
    : {
        unlock: function () { return false; },
        setMuted: function (v) { appState.settings.muted = Boolean(v); return appState.settings.muted; },
        toggleMuted: function () { appState.settings.muted = !appState.settings.muted; return appState.settings.muted; },
        isMuted: function () { return Boolean(appState.settings.muted); },
        playStart: function () {},
        playTick: function () {},
        playSwitchSide: function () {},
        playRestDone: function () {},
        playComplete: function () {},
        playCheck: function () {},
      };

  // Keep settings.muted aligned with audio engine's persisted state
  appState.settings.muted = audio.isMuted();

  const bloom = bloomLib
    ? bloomLib.createBloomController(dom.bloomCanvas, dom.pageGrainCanvas)
    : {
        resize: function () {},
        setProgress: function () {},
        setMode: function () {},
        pulse: function () {},
        getMode: function () { return 'resting'; },
        getProgress: function () { return 0; },
        destroy: function () {},
      };

  const timer = timerLib.createPrecisionTimer({
    onTick: handleTimerTick,
    onProgress: handleTimerProgress,
    onComplete: handleTimerComplete,
    onStateChange: handleTimerStateChange,
    onWakeLockChange: handleWakeLockChange,
  });

  function makeTimerMeta(overrides) {
    return Object.assign(
      {
        kind: 'plank', // 'plank' | 'rest' | 'switch'
        dateISO: selectedISO,
        roundNumber: 1,
        exerciseId: 'r1-plank',
        label: 'Round 1 · Front Plank',
        isSidePlank: false,
        sidePhase: null, // null | 'left' | 'switch' | 'right' | 'other'
      },
      overrides || {}
    );
  }

  function handleWakeLockChange(active) {
    dom.wakelockIndicator.classList.toggle('is-hidden', !active);
  }

  function handleTimerProgress(state) {
    const pct = Math.max(0, Math.min(100, state.remainingRatio * 100));
    dom.timerProgressBar.style.width = `${pct.toFixed(2)}%`;
  }

  function handleTimerTick(state) {
    if (state.running && state.remainingSeconds > 0 && state.remainingSeconds <= 3) {
      audio.playTick();
    }
    updateTimerUI(state);
    updateNextUpBar();
  }

  function handleTimerStateChange(state, reason) {
    if (reason === 'start') {
      otherSideReady = false;
      restPromptState = null;
      audio.unlock();
      const meta = state.meta || {};
      if (meta.kind !== 'switch') {
        audio.playStart();
      }
      bloom.pulse(meta.kind === 'rest' ? 0.35 : 0.6);
    } else if (reason === 'reset') {
      otherSideReady = false;
    }

    updateTimerUI(state);
    updateBloomAndLabels(state);
    updateNextUpBar();
    updateActivePlankButtonHighlight(state);
  }

  function handleTimerComplete(state) {
    const meta = state.meta || {};

    // Case 1: 5-second side switch finished -> auto-launch Right Side 0:30
    if (meta.kind === 'switch') {
      startRightSidePlank(meta);
      return;
    }

    // Case 2: Between-round rest timer finished
    if (meta.kind === 'rest') {
      audio.playRestDone();
      bloom.pulse(0.8);
      updateTimerUI(state);
      updateBloomAndLabels(state);
      updateNextUpBar();
      return;
    }

    // Case 3: Left side plank finished in 'each30' sequential mode -> launch 5s switch
    if (
      meta.kind === 'plank' &&
      meta.isSidePlank &&
      meta.sidePhase === 'left' &&
      appState.settings.sidePlankMode === 'each30'
    ) {
      audio.playSwitchSide();
      bloom.pulse(0.75);
      timer.configure(
        SIDE_SWITCH_SECONDS,
        makeTimerMeta({
          kind: 'switch',
          dateISO: meta.dateISO,
          roundNumber: meta.roundNumber,
          exerciseId: meta.exerciseId,
          label: meta.roundNumber
            ? `Round ${meta.roundNumber} · Switch to Right Side`
            : 'Switch to Right Side',
          isSidePlank: true,
          sidePhase: 'switch',
        }),
        true
      );
      return;
    }

    // Case 4: Front plank, total30 side plank, or Right side plank finished
    audio.playComplete();
    bloom.pulse(1.2);

    if (meta.exerciseId && meta.dateISO) {
      const wasRoundDone =
        meta.roundNumber != null
          ? isRoundCompleteForDate(meta.dateISO, meta.roundNumber)
          : false;

      setExerciseChecked(meta.dateISO, meta.exerciseId, true);
      justCheckedId = meta.exerciseId;

      if (
        meta.isSidePlank &&
        appState.settings.sidePlankMode === 'total30' &&
        meta.sidePhase !== 'other'
      ) {
        otherSideReady = true;
      }

      maybeOfferRestPrompt(meta.dateISO, meta.roundNumber, wasRoundDone);
      renderAll();
    } else {
      if (
        meta.isSidePlank &&
        appState.settings.sidePlankMode === 'total30' &&
        meta.sidePhase !== 'other'
      ) {
        otherSideReady = true;
      }
      updateTimerUI(state);
      updateBloomAndLabels(state);
      updateNextUpBar();
    }
  }

  function startRightSidePlank(prevMeta) {
    otherSideReady = false;
    timer.configure(
      30,
      makeTimerMeta({
        kind: 'plank',
        dateISO: prevMeta.dateISO || selectedISO,
        roundNumber: prevMeta.roundNumber,
        exerciseId: prevMeta.exerciseId,
        label: prevMeta.roundNumber
          ? `Round ${prevMeta.roundNumber} · Side Plank (Right 0:30)`
          : 'Side Plank · Right (0:30)',
        isSidePlank: true,
        sidePhase: 'right',
      }),
      true
    );
  }

  function launchExercisePlankTimer(round, exercise, scrollToTop) {
    otherSideReady = false;
    restPromptState = null;

    const isSequentialSide =
      Boolean(exercise.isSidePlank) && appState.settings.sidePlankMode === 'each30';
    const label = isSequentialSide
      ? `Round ${round.number} · Side Plank (Left 0:30)`
      : `Round ${round.number} · ${exercise.name}`;

    timer.configure(
      exercise.timerSeconds || 60,
      makeTimerMeta({
        kind: 'plank',
        dateISO: selectedISO,
        roundNumber: round.number,
        exerciseId: exercise.id,
        label,
        isSidePlank: Boolean(exercise.isSidePlank),
        sidePhase: isSequentialSide ? 'left' : null,
      }),
      true
    );

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function startRestTimer(autoStart) {
    otherSideReady = false;
    restPromptState = null;
    const secs = appState.settings.restSeconds;
    timer.configure(
      secs,
      makeTimerMeta({
        kind: 'rest',
        dateISO: selectedISO,
        roundNumber: null,
        exerciseId: null,
        label: `Between-Round Rest · ${formatMSS(secs)}`,
        isSidePlank: false,
        sidePhase: null,
      }),
      Boolean(autoStart)
    );
  }

  function maybeOfferRestPrompt(iso, roundNumber, wasRoundDoneBefore) {
    if (!appState.settings.autoRestPrompt) return;
    if (iso !== selectedISO || roundNumber == null) return;
    if (wasRoundDoneBefore) return;

    const stats = getSessionStats(iso);
    if (stats.isComplete) {
      restPromptState = null;
      return;
    }

    const round = stats.rounds.find((r) => r.number === roundNumber);
    if (!round || round.isFinal) return;

    const checked = getSessionChecked(iso);
    const isNowDone = round.exercises.every((ex) => Boolean(checked[ex.id]));
    if (isNowDone && !timer.getState().running) {
      restPromptState = { roundNumber, dateISO: iso };
    }
  }

  // =========================================================================
  // 8. UNDO TOAST SYSTEM (5-SECOND WINDOW)
  // =========================================================================
  function dismissActiveToast(immediate) {
    if (!activeToast) return;
    const current = activeToast;
    activeToast = null;
    if (current.dismissTimer) clearTimeout(current.dismissTimer);

    if (immediate) {
      if (current.el.parentNode) current.el.parentNode.removeChild(current.el);
      return;
    }

    current.el.classList.add('is-leaving');
    setTimeout(() => {
      if (current.el.parentNode) current.el.parentNode.removeChild(current.el);
    }, 200);
  }

  function showUndoToast(message, onUndo) {
    dismissActiveToast(true);

    const toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.setAttribute('role', 'status');

    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-message';
    msgSpan.textContent = message;
    toastEl.appendChild(msgSpan);

    if (typeof onUndo === 'function') {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'toast-undo-btn';
      undoBtn.textContent = 'Undo';
      undoBtn.addEventListener('click', () => {
        dismissActiveToast(false);
        onUndo();
      });
      toastEl.appendChild(undoBtn);
    }

    const progressEl = document.createElement('div');
    progressEl.className = 'toast-progress';
    toastEl.appendChild(progressEl);

    dom.toastContainer.appendChild(toastEl);

    const dismissTimer = setTimeout(() => {
      dismissActiveToast(false);
    }, UNDO_TOAST_MS);

    activeToast = { el: toastEl, dismissTimer };
  }

  // =========================================================================
  // 9. UI RENDERING: HEADER, TIMER, BLOOM, CIRCUIT, NEXT-UP & HISTORY
  // =========================================================================
  function updateSoundUI() {
    const muted = audio.isMuted();
    dom.muteBtn.setAttribute('aria-pressed', String(muted));
    dom.iconSoundOn.classList.toggle('is-hidden', muted);
    dom.iconSoundOff.classList.toggle('is-hidden', !muted);

    const soundOn = !muted;
    dom.soundToggle.classList.toggle('is-on', soundOn);
    dom.soundToggle.setAttribute('aria-checked', String(soundOn));
  }

  function updateBloomAndLabels(timerStateOverride) {
    const stats = getSessionStats(selectedISO);
    const tState = timerStateOverride || timer.getState();
    const meta = tState.meta || {};
    const pct = Math.round(stats.progress * 100);

    bloom.setProgress(stats.progress);
    dom.heroPercentLabel.textContent = `${pct}% COMPLETE`;

    let bloomMode = 'resting';
    let labelText = 'RESTING';
    let stateClass = 'state-resting';

    if (tState.running) {
      if (meta.kind === 'rest') {
        bloomMode = 'rest';
        labelText = 'REST BREAK';
        stateClass = 'state-rest';
      } else if (meta.kind === 'switch') {
        bloomMode = 'timing';
        labelText = 'SWITCH SIDES';
        stateClass = 'state-timing';
      } else {
        bloomMode = 'timing';
        labelText = 'TIMING';
        stateClass = 'state-timing';
      }
    } else if (stats.isComplete) {
      bloomMode = 'complete';
      labelText = 'COMPLETE';
      stateClass = 'state-complete';
    } else if (stats.completedMoves > 0) {
      bloomMode = 'active';
      labelText = 'IN PROGRESS';
      stateClass = 'state-active';
    }

    bloom.setMode(bloomMode);
    dom.bloomStateLabel.textContent = labelText;
    dom.bloomStateLabel.className = `bloom-state ${stateClass}`;
  }

  function updateTimerUI(timerStateOverride) {
    const state = timerStateOverride || timer.getState();
    const meta = state.meta || makeTimerMeta();

    dom.timerDisplay.textContent = formatMMSS(state.remainingSeconds);
    dom.timerContextLabel.textContent = meta.label || 'Plank Timer';

    const pct = Math.max(0, Math.min(100, state.remainingRatio * 100));
    dom.timerProgressBar.style.width = `${pct.toFixed(2)}%`;

    // Timer card visual state
    let cardState = 'idle';
    if (meta.kind === 'switch' && state.remainingSeconds > 0) {
      cardState = 'switch';
    } else if (state.remainingSeconds === 0) {
      cardState = 'done';
    } else if (meta.kind === 'rest') {
      cardState = 'rest';
    } else if (state.running) {
      cardState = 'running';
    } else if (state.remainingSeconds < state.totalSeconds) {
      cardState = 'paused';
    }
    dom.timerCard.setAttribute('data-timer-state', cardState);

    // Timer mode badge
    if (meta.kind === 'switch') {
      dom.timerModeBadge.textContent = 'Switch Sides';
    } else if (meta.kind === 'rest') {
      dom.timerModeBadge.textContent = 'Rest Timer';
    } else {
      dom.timerModeBadge.textContent = 'Plank Timer';
    }

    // Wake Lock indicator
    dom.wakelockIndicator.classList.toggle('is-hidden', !state.wakeLockActive);

    // Play / Pause / Restart toggle
    if (state.running) {
      dom.timerToggleText.textContent = 'Pause';
      dom.timerPlayIcon.classList.add('is-hidden');
      dom.timerPauseIcon.classList.remove('is-hidden');
    } else {
      dom.timerToggleText.textContent = state.remainingSeconds === 0 ? 'Restart' : 'Start';
      dom.timerPlayIcon.classList.remove('is-hidden');
      dom.timerPauseIcon.classList.add('is-hidden');
    }

    // Preset highlight
    dom.presetBtns.forEach((btn) => {
      const preset = btn.getAttribute('data-preset');
      let isActive = false;
      if (preset === 'rest') {
        isActive = meta.kind === 'rest';
        btn.title = `Rest timer (${appState.settings.restSeconds}s)`;
      } else {
        isActive = meta.kind === 'plank' && Number(preset) === state.totalSeconds;
      }
      btn.classList.toggle('is-active', isActive);
    });

    // Subbar 1: "Run Other Side (0:30)" for total30 mode
    dom.otherSideWrap.classList.toggle('is-hidden', !otherSideReady);

    // Subbar 2: Sequential L -> R 5s switch countdown banner
    const showSwitch = meta.kind === 'switch' && state.remainingSeconds > 0;
    dom.sideSwitchBanner.classList.toggle('is-hidden', !showSwitch);
    if (showSwitch) {
      dom.sideSwitchText.textContent = `Switch to Right Side — starting in ${state.remainingSeconds}s`;
    }

    // Subbar 3: Between-round Rest prompt banner
    const showRestPrompt =
      Boolean(restPromptState) &&
      restPromptState.dateISO === selectedISO &&
      !state.running &&
      !showSwitch &&
      !otherSideReady;
    dom.restPromptBanner.classList.toggle('is-hidden', !showRestPrompt);
    if (showRestPrompt) {
      dom.restPromptText.textContent = `Round ${restPromptState.roundNumber} complete — take a ${appState.settings.restSeconds}s rest?`;
    }
  }

  function updateActivePlankButtonHighlight(timerStateOverride) {
    const state = timerStateOverride || timer.getState();
    const meta = state.meta || {};
    const btns = dom.roundsContainer.querySelectorAll('.start-plank-btn');
    btns.forEach((btn) => {
      const exId = btn.getAttribute('data-exercise-id');
      const isThisActive =
        state.running &&
        (meta.kind === 'plank' || meta.kind === 'switch') &&
        meta.dateISO === selectedISO &&
        meta.exerciseId === exId;
      btn.classList.toggle('is-active', isThisActive);
    });
  }

  function renderHeader() {
    const dayDiff = diffDaysISO(selectedISO, PLAN_START_ISO);
    const { weekend, roundCount } = buildRoundsForDate(
      selectedISO,
      appState.settings.sidePlankMode
    );
    const volText = weekend
      ? `Weekend · ${roundCount} Rounds`
      : `Weekday · ${roundCount} Rounds`;

    if (dayDiff >= 0) {
      dom.dayHeadline.textContent = `DAY ${dayDiff + 1}`;
      dom.daySubtitle.textContent = `${volText} · 5-Move Circuit`;
      dom.prestartBanner.classList.add('is-hidden');
    } else {
      dom.dayHeadline.textContent = 'PRE-START';
      dom.daySubtitle.textContent = `Day 1 starts Mon, Dec 14 · ${volText}`;
      dom.prestartBanner.classList.remove('is-hidden');
    }

    dom.navDateLabel.textContent = formatDisplayDate(selectedISO);
    dom.navVolumeLabel.textContent =
      selectedISO === todayISO ? `Today · ${volText}` : volText;

    dom.returnTodayBtn.classList.toggle('is-hidden', selectedISO === todayISO);
  }

  function renderCircuit() {
    const stats = getSessionStats(selectedISO);
    const checked = getSessionChecked(selectedISO);
    const tState = timer.getState();
    const tMeta = tState.meta || {};
    const pct = Math.round(stats.progress * 100);

    dom.roundsCompletedCount.textContent = String(stats.completedRounds);
    dom.roundsTotalLabel.textContent = `/ ${stats.roundCount} ROUNDS`;
    dom.movesCompletedLabel.textContent = `${stats.completedMoves} / ${stats.totalMoves} moves`;
    dom.overallProgressBar.style.width = `${pct}%`;
    dom.sessionCompleteNote.classList.toggle('is-hidden', !stats.isComplete);

    dom.statPushups.textContent = `${stats.done.pushups} / ${stats.target.pushups}`;
    dom.statSquats.textContent = `${stats.done.squats} / ${stats.target.squats}`;
    dom.statSitups.textContent = `${stats.done.situps} / ${stats.target.situps}`;
    dom.statAngels.textContent = `${stats.done.angels} / ${stats.target.angels}`;
    dom.statPlank.textContent = `${formatMSS(stats.done.plank)} / ${formatMSS(stats.target.plank)}`;

    const shouldStagger = lastRenderedDateISO !== selectedISO;
    lastRenderedDateISO = selectedISO;

    const activeRoundIndex = stats.rounds.findIndex(
      (r) => !r.exercises.every((ex) => Boolean(checked[ex.id]))
    );
    const nextUpId = stats.nextUnchecked ? stats.nextUnchecked.exercise.id : null;

    dom.roundsContainer.innerHTML = '';

    stats.rounds.forEach((round, idx) => {
      const doneInRound = round.exercises.filter((ex) => Boolean(checked[ex.id])).length;
      const isRoundComplete = doneInRound === round.exercises.length;
      const isActive = idx === activeRoundIndex;

      const cardClasses = ['round-card', 'matte-card'];
      if (shouldStagger) cardClasses.push('stagger-in');
      if (isActive) cardClasses.push('round-card-active');
      else if (isRoundComplete) cardClasses.push('round-card-complete');
      if (round.isFinal) cardClasses.push('is-final');

      const card = document.createElement('section');
      card.className = cardClasses.join(' ');
      if (shouldStagger) {
        card.style.animationDelay = `${idx * 40}ms`;
      }

      // Round Header
      const header = document.createElement('div');
      header.className = 'round-card-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'round-title-group';

      const titleRow = document.createElement('div');
      titleRow.className = 'round-title-row';

      const h2 = document.createElement('h2');
      h2.className = 'editorial-title round-title';
      h2.textContent = round.title;

      const countEl = document.createElement('span');
      countEl.className = 'round-count tabular-nums';
      countEl.textContent = `${doneInRound}/${round.exercises.length}`;

      titleRow.appendChild(h2);
      titleRow.appendChild(countEl);

      const sub = document.createElement('p');
      sub.className = 'round-subtitle';
      sub.textContent = round.subtitle;

      titleGroup.appendChild(titleRow);
      titleGroup.appendChild(sub);

      const roundBtn = document.createElement('button');
      roundBtn.type = 'button';
      const roundBtnClasses = ['round-complete-btn'];
      if (isRoundComplete) roundBtnClasses.push('is-complete');
      else if (isActive) roundBtnClasses.push('is-active');
      roundBtn.className = roundBtnClasses.join(' ');

      roundBtn.innerHTML = isRoundComplete
        ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg><span>Round Complete</span>'
        : '<span>Complete Round</span>';

      roundBtn.addEventListener('click', () => {
        toggleWholeRound(round, !isRoundComplete);
      });

      header.appendChild(titleGroup);
      header.appendChild(roundBtn);
      card.appendChild(header);

      // Exercise List
      const ul = document.createElement('ul');
      ul.className = 'exercise-list';

      round.exercises.forEach((ex, exIdx) => {
        const isChecked = Boolean(checked[ex.id]);
        const isNextUp = !isChecked && ex.id === nextUpId;

        const rowClasses = ['exercise-row'];
        if (isChecked) rowClasses.push('is-checked');
        if (isNextUp) rowClasses.push('is-next-up');
        if (justCheckedId === ex.id && isChecked) rowClasses.push('just-checked');

        const li = document.createElement('li');
        li.className = rowClasses.join(' ');
        li.setAttribute('data-exercise-id', ex.id);

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'exercise-toggle';
        toggleBtn.setAttribute('role', 'checkbox');
        toggleBtn.setAttribute('aria-checked', String(isChecked));

        toggleBtn.addEventListener('click', () => {
          toggleSingleExercise(round, ex, !isChecked);
        });

        const checkBox = document.createElement('span');
        checkBox.className = 'check-box';
        checkBox.setAttribute('aria-hidden', 'true');
        checkBox.innerHTML =
          '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path class="check-path" d="M3.2 8.4L6.4 11.6L12.8 4.4" /></svg>';

        const info = document.createElement('div');
        info.className = 'exercise-info';

        const numSpan = document.createElement('span');
        numSpan.className = 'exercise-num tabular-nums';
        numSpan.textContent = `0${exIdx + 1}`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'exercise-name';
        nameSpan.textContent = ex.name;

        info.appendChild(numSpan);
        info.appendChild(nameSpan);

        toggleBtn.appendChild(checkBox);
        toggleBtn.appendChild(info);
        li.appendChild(toggleBtn);

        const rightWrap = document.createElement('div');
        rightWrap.className = 'exercise-right';

        if (ex.timerSeconds) {
          const startPlankBtn = document.createElement('button');
          startPlankBtn.type = 'button';
          startPlankBtn.setAttribute('data-exercise-id', ex.id);
          const isThisActive =
            tState.running &&
            (tMeta.kind === 'plank' || tMeta.kind === 'switch') &&
            tMeta.dateISO === selectedISO &&
            tMeta.exerciseId === ex.id;

          startPlankBtn.className =
            'start-plank-btn tabular-nums' + (isThisActive ? ' is-active' : '');
          startPlankBtn.innerHTML =
            `<svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><polygon points="4 2.5 13.5 8 4 13.5 4 2.5" /></svg>` +
            `<span>Start ${ex.metric}</span>`;

          startPlankBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            launchExercisePlankTimer(round, ex, true);
          });

          rightWrap.appendChild(startPlankBtn);
        } else {
          const metricSpan = document.createElement('span');
          metricSpan.className = 'exercise-metric tabular-nums';
          metricSpan.textContent = ex.metric;
          rightWrap.appendChild(metricSpan);
        }

        li.appendChild(rightWrap);
        ul.appendChild(li);
      });

      card.appendChild(ul);
      dom.roundsContainer.appendChild(card);
    });

    justCheckedId = null;
  }

  function updateNextUpBar() {
    const tState = timer.getState();
    const meta = tState.meta || {};
    const stats = getSessionStats(selectedISO);

    // Hide on History view unless a timer is actively running
    const hideBar = activeView !== 'circuit' && !tState.running;
    dom.nextUpBar.classList.toggle('is-hidden', hideBar);
    if (hideBar) return;

    // 1. Active Rest Timer
    if (tState.running && meta.kind === 'rest') {
      dom.nextUpBar.setAttribute('data-bar-state', 'rest');
      dom.nextUpEyebrow.textContent = `REST BREAK · ${formatMMSS(tState.remainingSeconds)}`;
      if (stats.nextUnchecked) {
        dom.nextUpTitle.textContent = `Up next: R${stats.nextUnchecked.round.number} · ${stats.nextUnchecked.exercise.name}`;
      } else {
        dom.nextUpTitle.textContent = 'Recover before your next set';
      }
      dom.nextUpSecondaryBtn.textContent = 'Skip Rest';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Pause';
      return;
    }

    // 2. Active Plank or Side-Switch Timer
    if (tState.running && (meta.kind === 'plank' || meta.kind === 'switch')) {
      dom.nextUpBar.setAttribute('data-bar-state', 'timing');
      dom.nextUpEyebrow.textContent =
        meta.kind === 'switch'
          ? `SWITCH SIDES · ${tState.remainingSeconds}s`
          : `TIMING · ${formatMMSS(tState.remainingSeconds)}`;
      dom.nextUpTitle.textContent = meta.label || 'Plank Timer';
      dom.nextUpSecondaryBtn.textContent =
        meta.kind === 'switch' ? 'Start Right' : 'Reset';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Pause';
      return;
    }

    // 3. Rest Prompt Offered After Completing a Round
    if (restPromptState && restPromptState.dateISO === selectedISO) {
      dom.nextUpBar.setAttribute('data-bar-state', 'rest');
      dom.nextUpEyebrow.textContent = `ROUND ${restPromptState.roundNumber} COMPLETE`;
      dom.nextUpTitle.textContent = `Take a ${appState.settings.restSeconds}s rest break?`;
      dom.nextUpSecondaryBtn.textContent = 'Skip';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = `Start ${appState.settings.restSeconds}s Rest`;
      return;
    }

    // 4. Next Unchecked Move
    if (stats.nextUnchecked) {
      const { round, exercise } = stats.nextUnchecked;
      dom.nextUpBar.setAttribute('data-bar-state', 'move');
      dom.nextUpEyebrow.textContent = `NEXT UP · ROUND ${round.number}${
        round.isFinal ? ' (FINAL)' : ''
      }`;
      dom.nextUpTitle.textContent = `${exercise.name} · ${exercise.metric}`;

      if (exercise.timerSeconds) {
        dom.nextUpSecondaryBtn.textContent = 'Mark Done';
        dom.nextUpSecondaryBtn.classList.remove('is-hidden');
        dom.nextUpCtaText.textContent = `Start ${exercise.metric}`;
      } else {
        dom.nextUpSecondaryBtn.classList.add('is-hidden');
        dom.nextUpCtaText.textContent = 'Mark Done';
      }
      return;
    }

    // 5. Session Complete
    dom.nextUpBar.setAttribute('data-bar-state', 'complete');
    dom.nextUpEyebrow.textContent = 'SESSION COMPLETE';
    dom.nextUpTitle.textContent = `${stats.roundCount} Rounds · ${stats.totalMoves} Moves Logged`;
    dom.nextUpSecondaryBtn.classList.add('is-hidden');
    dom.nextUpCtaText.textContent = 'View History';
  }

  function computeTimelineStartMonday() {
    const selectedMonday = getMondayOfWeekISO(selectedISO);
    const diffFromPlanStart = diffDaysISO(selectedMonday, PLAN_START_ISO);

    // Before plan start: start grid on selected week so user sees today + Day 1 ahead
    if (diffFromPlanStart < 0) {
      return selectedMonday;
    }
    // First two weeks of the plan: anchor grid at Plan Start (Day 1 = Mon Dec 14)
    if (diffFromPlanStart <= 7) {
      return PLAN_START_ISO;
    }
    // Ongoing weeks: show 2 prior weeks + selected week + 1 upcoming week (28 days)
    return addDaysISO(selectedMonday, -14);
  }

  function renderHistory() {
    const { currentStreak, bestStreak, completedDays, lifetime } =
      computeStreaksAndLifetime();

    dom.historyStreak.textContent = String(currentStreak);
    dom.historyBestStreak.textContent = String(bestStreak);
    dom.historyCompletedDays.textContent = String(completedDays);

    dom.lifePushups.textContent = lifetime.pushups.toLocaleString();
    dom.lifeSquats.textContent = lifetime.squats.toLocaleString();
    dom.lifeSitups.textContent = lifetime.situps.toLocaleString();
    dom.lifeAngels.textContent = lifetime.angels.toLocaleString();
    dom.lifePlank.textContent = formatMSS(lifetime.plank);

    // 28-day Mon–Sun aligned grid
    const startMonday = computeTimelineStartMonday();
    dom.timelineGrid.innerHTML = '';

    for (let i = 0; i < 28; i++) {
      const iso = addDaysISO(startMonday, i);
      const dt = parseLocalISO(iso);
      const stats = getSessionStats(iso);
      const isSelected = iso === selectedISO;
      const isToday = iso === todayISO;
      const isPreStart = diffDaysISO(iso, PLAN_START_ISO) < 0;
      const hasNote = Boolean(appState.notes[iso]);

      const classes = ['timeline-cell'];
      if (stats.isComplete) classes.push('is-complete');
      else if (stats.completedMoves > 0) classes.push('is-partial');
      if (stats.weekend) classes.push('is-weekend');
      if (isSelected) classes.push('is-selected');
      if (isPreStart) classes.push('is-prestart');

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = classes.join(' ');
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('data-date-iso', iso);

      const statusLabel = stats.isComplete
        ? 'Complete'
        : stats.completedMoves > 0
        ? `${stats.completedMoves} of ${stats.totalMoves} moves`
        : 'Not started';
      cell.setAttribute(
        'aria-label',
        `${formatDisplayDate(iso)}, ${stats.roundCount} rounds, ${statusLabel}`
      );

      const monthSpan = document.createElement('span');
      monthSpan.className = 'timeline-cell-month';
      monthSpan.textContent = formatShortMonth(iso);

      const daySpan = document.createElement('span');
      daySpan.className = 'timeline-cell-day tabular-nums';
      daySpan.textContent = String(dt.getDate());

      const tagSpan = document.createElement('span');
      tagSpan.className = 'timeline-cell-tag tabular-nums';
      tagSpan.textContent = isToday ? 'TODAY' : stats.weekend ? '5R' : '3R';

      cell.appendChild(monthSpan);
      cell.appendChild(daySpan);
      cell.appendChild(tagSpan);

      if (hasNote) {
        const dot = document.createElement('span');
        dot.className = 'timeline-cell-note-dot';
        dot.setAttribute('aria-hidden', 'true');
        cell.appendChild(dot);
      }

      cell.addEventListener('click', () => {
        selectedISO = iso;
        restPromptState = null;
        cancelResetConfirm();
        switchView('circuit');
        renderAll();
      });

      dom.timelineGrid.appendChild(cell);
    }

    renderSessionNotesSection();
  }

  function renderSessionNotesSection() {
    const dayDiff = diffDaysISO(selectedISO, PLAN_START_ISO);
    const dayPrefix = dayDiff >= 0 ? `Day ${dayDiff + 1} · ` : 'Pre-Start · ';
    dom.sessionNoteDate.textContent = `${dayPrefix}${formatDisplayDate(selectedISO)}`;

    const currentNote = appState.notes[selectedISO] || '';
    if (document.activeElement !== dom.sessionNoteInput) {
      dom.sessionNoteInput.value = currentNote;
    }

    const noteDates = Object.keys(appState.notes)
      .filter((iso) => Boolean(appState.notes[iso]))
      .sort()
      .reverse()
      .slice(0, 6);

    dom.recentNotesWrap.classList.toggle('is-hidden', noteDates.length === 0);
    dom.recentNotesList.innerHTML = '';

    noteDates.forEach((iso) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-note-item';

      const dateSpan = document.createElement('span');
      dateSpan.className = 'recent-note-date';
      dateSpan.textContent = formatDisplayDate(iso);

      const textSpan = document.createElement('span');
      textSpan.className = 'recent-note-text';
      textSpan.textContent = appState.notes[iso];

      btn.appendChild(dateSpan);
      btn.appendChild(textSpan);

      btn.addEventListener('click', () => {
        selectedISO = iso;
        dom.sessionNoteInput.value = appState.notes[iso] || '';
        renderAll();
        dom.sessionNoteInput.focus();
      });

      li.appendChild(btn);
      dom.recentNotesList.appendChild(li);
    });
  }

  function renderSettingsModalControls() {
    dom.restDurationBtns.forEach((btn) => {
      const val = Number(btn.getAttribute('data-rest-seconds'));
      btn.classList.toggle('is-active', val === appState.settings.restSeconds);
    });

    const autoRest = Boolean(appState.settings.autoRestPrompt);
    dom.autoRestToggle.classList.toggle('is-on', autoRest);
    dom.autoRestToggle.setAttribute('aria-checked', String(autoRest));

    dom.sidePlankModeBtns.forEach((btn) => {
      const mode = btn.getAttribute('data-sideplank-mode');
      const active = mode === appState.settings.sidePlankMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    updateSoundUI();
  }

  function renderAll() {
    renderHeader();
    renderCircuit();
    if (activeView === 'history') {
      renderHistory();
    }
    updateTimerUI();
    updateBloomAndLabels();
    updateNextUpBar();
    renderSettingsModalControls();
  }

  // =========================================================================
  // 10. CHECKLIST MUTATION ACTIONS (WITH UNDO TOAST + REST PROMPT)
  // =========================================================================
  function toggleSingleExercise(round, exercise, nextChecked) {
    const targetISO = selectedISO;
    const prevSnapshot = cloneSessionSnapshot(targetISO);
    const wasRoundDone = isRoundCompleteForDate(targetISO, round.number);

    setExerciseChecked(targetISO, exercise.id, nextChecked);

    if (nextChecked) {
      justCheckedId = exercise.id;
      audio.unlock();
      audio.playCheck();
      bloom.pulse(0.55);
      maybeOfferRestPrompt(targetISO, round.number, wasRoundDone);
    } else {
      restPromptState = null;
      showUndoToast(`Unchecked ${exercise.name} (Round ${round.number})`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function toggleWholeRound(round, markComplete) {
    const targetISO = selectedISO;
    const prevSnapshot = cloneSessionSnapshot(targetISO);
    const wasRoundDone = isRoundCompleteForDate(targetISO, round.number);

    round.exercises.forEach((ex) => {
      setExerciseChecked(targetISO, ex.id, markComplete);
    });

    if (markComplete) {
      audio.unlock();
      audio.playCheck();
      bloom.pulse(0.95);
      maybeOfferRestPrompt(targetISO, round.number, wasRoundDone);
      showUndoToast(`Completed Round ${round.number}`, () => {
        restPromptState = null;
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    } else {
      restPromptState = null;
      showUndoToast(`Cleared Round ${round.number}`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function completeNextUpMoveDirect() {
    const stats = getSessionStats(selectedISO);
    if (!stats.nextUnchecked) return false;
    toggleSingleExercise(stats.nextUnchecked.round, stats.nextUnchecked.exercise, true);
    return true;
  }

  // =========================================================================
  // 11. NAVIGATION, VIEW SWITCHING & RESET DAY
  // =========================================================================
  function switchView(view) {
    activeView = view === 'history' ? 'history' : 'circuit';
    const isCircuit = activeView === 'circuit';

    dom.viewCircuit.classList.toggle('is-hidden', !isCircuit);
    dom.viewHistory.classList.toggle('is-hidden', isCircuit);

    dom.tabCircuit.classList.toggle('is-active', isCircuit);
    dom.tabHistory.classList.toggle('is-active', !isCircuit);
    dom.tabCircuit.setAttribute('aria-selected', String(isCircuit));
    dom.tabHistory.setAttribute('aria-selected', String(!isCircuit));

    if (!isCircuit) {
      renderHistory();
    } else {
      bloom.resize();
    }
    updateNextUpBar();
  }

  function selectDate(nextISO) {
    selectedISO = nextISO;
    restPromptState = null;
    otherSideReady = false;
    cancelResetConfirm();

    // If timer isn't running, gently update idle context to first plank of the newly viewed day
    const tState = timer.getState();
    if (!tState.running && tState.remainingSeconds === tState.totalSeconds) {
      const stats = getSessionStats(selectedISO);
      const firstPlank = stats.rounds[0] && stats.rounds[0].exercises[4];
      if (firstPlank) {
        timer.configure(
          firstPlank.timerSeconds,
          makeTimerMeta({
            kind: 'plank',
            dateISO: selectedISO,
            roundNumber: 1,
            exerciseId: firstPlank.id,
            label: `Round 1 · ${firstPlank.name}`,
            isSidePlank: false,
            sidePhase: null,
          }),
          false
        );
      }
    }

    renderAll();
  }

  function cancelResetConfirm() {
    isResetConfirming = false;
    if (resetConfirmTimer) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    dom.resetDayBtn.textContent = 'Reset Day';
    dom.resetDayBtn.classList.remove('btn-danger-confirm');
    dom.resetDayBtn.classList.add('btn-subtle');
  }

  // =========================================================================
  // 12. SETTINGS MODAL & JSON EXPORT / IMPORT BACKUP
  // =========================================================================
  function showBackupStatus(message, isError) {
    dom.backupStatusMsg.textContent = message;
    dom.backupStatusMsg.classList.remove('is-hidden', 'is-success', 'is-error');
    dom.backupStatusMsg.classList.add(isError ? 'is-error' : 'is-success');
  }

  function openSettingsModal() {
    lastModalOpener = document.activeElement;
    isModalOpen = true;
    dom.backupStatusMsg.classList.add('is-hidden');
    renderSettingsModalControls();
    dom.settingsModal.classList.remove('is-hidden');
    document.body.classList.add('modal-open');
    dom.settingsCloseBtn.focus();
  }

  function closeSettingsModal() {
    if (!isModalOpen) return;
    isModalOpen = false;
    dom.settingsModal.classList.add('is-hidden');
    document.body.classList.remove('modal-open');
    if (lastModalOpener && typeof lastModalOpener.focus === 'function') {
      lastModalOpener.focus();
    }
  }

  function exportBackupJSON() {
    try {
      const payload = {
        app: 'Daily Circuit',
        version: 3,
        exportedAt: toLocalISO(new Date()),
        settings: Object.assign({}, appState.settings, { muted: audio.isMuted() }),
        sessions: appState.sessions,
        notes: appState.notes,
      };
      const jsonStr = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `daily-circuit-backup-${toLocalISO(new Date())}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      const sessionCount = Object.keys(appState.sessions).length;
      const noteCount = Object.keys(appState.notes).length;
      showBackupStatus(
        `Exported ${sessionCount} session day${sessionCount === 1 ? '' : 's'} and ${noteCount} note${noteCount === 1 ? '' : 's'}.`,
        false
      );
    } catch (err) {
      showBackupStatus(`Export failed: ${err && err.message ? err.message : 'Unknown error'}`, true);
    }
  }

  function validateAndImportJSON(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      showBackupStatus('Invalid JSON file. Please choose a valid Daily Circuit backup.', true);
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      showBackupStatus('Backup format unrecognized. Expected a JSON object.', true);
      return;
    }

    let importedSessions = null;
    let importedNotes = null;
    let importedSettings = null;

    if (parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)) {
      // Standard v3 backup format
      importedSessions = sanitizeSessionsMap(parsed.sessions);
      importedNotes = parsed.notes ? sanitizeNotesMap(parsed.notes) : {};
      importedSettings = parsed.settings ? sanitizeSettings(parsed.settings) : null;
    } else {
      // Support raw v2 sessions map { "YYYY-MM-DD": { "r1-pushups": true } }
      const keys = Object.keys(parsed);
      const looksLikeV2 = keys.length === 0 || keys.some((k) => ISO_DATE_RE.test(k));
      if (!looksLikeV2) {
        showBackupStatus('JSON does not contain valid Daily Circuit workout data.', true);
        return;
      }
      importedSessions = sanitizeSessionsMap(parsed);
      importedNotes = Object.assign({}, appState.notes);
    }

    appState.sessions = importedSessions;
    appState.notes = importedNotes;
    if (importedSettings) {
      appState.settings = importedSettings;
      audio.setMuted(appState.settings.muted);
    }

    persistAppState(appState);
    renderAll();

    const dayCount = Object.keys(appState.sessions).length;
    const noteCount = Object.keys(appState.notes).length;
    showBackupStatus(
      `Restored ${dayCount} session day${dayCount === 1 ? '' : 's'} and ${noteCount} note${noteCount === 1 ? '' : 's'}.`,
      false
    );
  }

  // =========================================================================
  // 13. EVENT LISTENERS
  // =========================================================================

  // Header & View Navigation
  dom.tabCircuit.addEventListener('click', () => switchView('circuit'));
  dom.tabHistory.addEventListener('click', () => switchView('history'));
  dom.prevDayBtn.addEventListener('click', () => selectDate(addDaysISO(selectedISO, -1)));
  dom.nextDayBtn.addEventListener('click', () => selectDate(addDaysISO(selectedISO, 1)));
  dom.returnTodayBtn.addEventListener('click', () => {
    todayISO = toLocalISO(new Date());
    selectDate(todayISO);
  });
  dom.jumpDay1Btn.addEventListener('click', () => selectDate(PLAN_START_ISO));
  dom.settingsBtn.addEventListener('click', openSettingsModal);

  // Timer Controls
  dom.timerToggleBtn.addEventListener('click', () => {
    audio.unlock();
    timer.toggle();
  });

  dom.timerResetBtn.addEventListener('click', () => {
    otherSideReady = false;
    timer.reset();
  });

  dom.timerAdd15Btn.addEventListener('click', () => {
    timer.addSeconds(15);
  });

  dom.otherSideBtn.addEventListener('click', () => {
    const prevMeta = timer.getState().meta || {};
    otherSideReady = false;
    timer.configure(
      30,
      makeTimerMeta({
        kind: 'plank',
        dateISO: prevMeta.dateISO || selectedISO,
        roundNumber: prevMeta.roundNumber,
        exerciseId: prevMeta.exerciseId,
        label: prevMeta.roundNumber
          ? `Round ${prevMeta.roundNumber} · Side Plank (Other Side)`
          : 'Side Plank · Other Side (0:30)',
        isSidePlank: true,
        sidePhase: 'other',
      }),
      true
    );
  });

  dom.sideSwitchSkipBtn.addEventListener('click', () => {
    const prevMeta = timer.getState().meta || {};
    audio.unlock();
    startRightSidePlank(prevMeta);
  });

  dom.restPromptStartBtn.addEventListener('click', () => {
    audio.unlock();
    startRestTimer(true);
  });

  dom.restPromptDismissBtn.addEventListener('click', () => {
    restPromptState = null;
    updateTimerUI();
    updateNextUpBar();
  });

  dom.presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.getAttribute('data-preset');
      otherSideReady = false;
      restPromptState = null;

      if (preset === 'rest') {
        startRestTimer(false);
        return;
      }

      const secs = Number(preset);
      const isSide = secs === 30;
      const isSequential = isSide && appState.settings.sidePlankMode === 'each30';
      timer.configure(
        secs,
        makeTimerMeta({
          kind: 'plank',
          dateISO: selectedISO,
          roundNumber: null,
          exerciseId: null,
          label: isSide
            ? isSequential
              ? 'Side Plank · Left (0:30)'
              : 'Side Plank · 0:30'
            : 'Front Plank · 1:00',
          isSidePlank: isSide,
          sidePhase: isSequential ? 'left' : null,
        }),
        false
      );
    });
  });

  function toggleMuteSetting() {
    const nextMuted = audio.toggleMuted();
    appState.settings.muted = nextMuted;
    persistAppState(appState);
    updateSoundUI();
  }

  dom.muteBtn.addEventListener('click', toggleMuteSetting);

  // Reset Day (2-tap confirm + Undo toast)
  dom.resetDayBtn.addEventListener('click', () => {
    const stats = getSessionStats(selectedISO);
    if (stats.completedMoves === 0) {
      cancelResetConfirm();
      return;
    }

    if (!isResetConfirming) {
      isResetConfirming = true;
      dom.resetDayBtn.textContent = 'Confirm Reset?';
      dom.resetDayBtn.classList.remove('btn-subtle');
      dom.resetDayBtn.classList.add('btn-danger-confirm');
      resetConfirmTimer = setTimeout(cancelResetConfirm, 3200);
    } else {
      const targetISO = selectedISO;
      const prevSnapshot = cloneSessionSnapshot(targetISO);
      delete appState.sessions[targetISO];
      restPromptState = null;
      persistAppState(appState);
      cancelResetConfirm();
      renderAll();

      showUndoToast(`Reset day (${formatDisplayDate(targetISO)})`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }
  });

  // Sticky Next Up Bar Actions
  dom.nextUpCtaBtn.addEventListener('click', () => {
    const tState = timer.getState();
    const meta = tState.meta || {};

    if (tState.running) {
      timer.pause();
      return;
    }

    if (restPromptState && restPromptState.dateISO === selectedISO) {
      audio.unlock();
      startRestTimer(true);
      return;
    }

    const stats = getSessionStats(selectedISO);
    if (!stats.nextUnchecked) {
      switchView('history');
      return;
    }

    const { round, exercise } = stats.nextUnchecked;
    if (exercise.timerSeconds) {
      audio.unlock();
      launchExercisePlankTimer(round, exercise, true);
    } else {
      toggleSingleExercise(round, exercise, true);
    }
  });

  dom.nextUpSecondaryBtn.addEventListener('click', () => {
    const tState = timer.getState();
    const meta = tState.meta || {};

    if (tState.running) {
      if (meta.kind === 'switch') {
        audio.unlock();
        startRightSidePlank(meta);
      } else if (meta.kind === 'rest') {
        timer.reset();
        // Restore idle plank context after skipping rest
        const stats = getSessionStats(selectedISO);
        const firstPlank = stats.rounds[0] && stats.rounds[0].exercises[4];
        if (firstPlank) {
          timer.configure(
            firstPlank.timerSeconds,
            makeTimerMeta({
              kind: 'plank',
              dateISO: selectedISO,
              roundNumber: 1,
              exerciseId: firstPlank.id,
              label: `Round 1 · ${firstPlank.name}`,
              isSidePlank: false,
              sidePhase: null,
            }),
            false
          );
        }
      } else {
        timer.reset();
      }
      return;
    }

    if (restPromptState && restPromptState.dateISO === selectedISO) {
      restPromptState = null;
      updateTimerUI();
      updateNextUpBar();
      return;
    }

    // Direct mark done for plank move
    completeNextUpMoveDirect();
  });

  // Per-Day Session Notes
  function saveCurrentSessionNote(showBadge) {
    const val = dom.sessionNoteInput.value.trim().slice(0, 600);
    if (val) {
      appState.notes[selectedISO] = val;
    } else {
      delete appState.notes[selectedISO];
    }
    persistAppState(appState);

    if (showBadge) {
      dom.sessionNoteSaved.classList.remove('is-hidden');
      if (noteSavedBadgeTimer) clearTimeout(noteSavedBadgeTimer);
      noteSavedBadgeTimer = setTimeout(() => {
        dom.sessionNoteSaved.classList.add('is-hidden');
      }, 1600);
    }

    if (activeView === 'history') {
      // Update note dots in timeline & recent notes list without stealing textarea focus
      const cells = dom.timelineGrid.querySelectorAll('.timeline-cell');
      cells.forEach((cell) => {
        if (cell.getAttribute('data-date-iso') === selectedISO) {
          const existingDot = cell.querySelector('.timeline-cell-note-dot');
          if (val && !existingDot) {
            const dot = document.createElement('span');
            dot.className = 'timeline-cell-note-dot';
            dot.setAttribute('aria-hidden', 'true');
            cell.appendChild(dot);
          } else if (!val && existingDot) {
            existingDot.parentNode.removeChild(existingDot);
          }
        }
      });
      renderSessionNotesSection();
    }
  }

  dom.sessionNoteInput.addEventListener('input', () => {
    if (noteSaveDebounce) clearTimeout(noteSaveDebounce);
    noteSaveDebounce = setTimeout(() => {
      saveCurrentSessionNote(true);
    }, 280);
  });

  dom.sessionNoteInput.addEventListener('blur', () => {
    if (noteSaveDebounce) {
      clearTimeout(noteSaveDebounce);
      noteSaveDebounce = null;
    }
    saveCurrentSessionNote(false);
  });

  // Settings Modal Controls
  dom.settingsCloseBtn.addEventListener('click', closeSettingsModal);
  dom.settingsModal.addEventListener('click', (e) => {
    if (e.target === dom.settingsModal) {
      closeSettingsModal();
    }
  });

  dom.restDurationBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const secs = Number(btn.getAttribute('data-rest-seconds'));
      if (ALLOWED_REST_SECONDS.indexOf(secs) === -1) return;
      appState.settings.restSeconds = secs;
      persistAppState(appState);

      const tState = timer.getState();
      if (!tState.running && tState.meta && tState.meta.kind === 'rest') {
        startRestTimer(false);
      }
      renderSettingsModalControls();
      updateTimerUI();
      updateNextUpBar();
    });
  });

  dom.autoRestToggle.addEventListener('click', () => {
    appState.settings.autoRestPrompt = !appState.settings.autoRestPrompt;
    if (!appState.settings.autoRestPrompt) {
      restPromptState = null;
    }
    persistAppState(appState);
    renderSettingsModalControls();
    updateTimerUI();
    updateNextUpBar();
  });

  dom.sidePlankModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.getAttribute('data-sideplank-mode');
      if (mode !== 'total30' && mode !== 'each30') return;
      if (appState.settings.sidePlankMode === mode) return;
      appState.settings.sidePlankMode = mode;
      otherSideReady = false;
      persistAppState(appState);
      renderAll();
    });
  });

  dom.soundToggle.addEventListener('click', toggleMuteSetting);

  dom.exportJsonBtn.addEventListener('click', exportBackupJSON);

  dom.importJsonBtn.addEventListener('click', () => {
    dom.importJsonInput.value = '';
    dom.importJsonInput.click();
  });

  dom.importJsonInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      validateAndImportJSON(String(reader.result || ''));
      dom.importJsonInput.value = '';
    };
    reader.onerror = function () {
      showBackupStatus('Unable to read selected file.', true);
      dom.importJsonInput.value = '';
    };
    reader.readAsText(file);
  });

  // =========================================================================
  // 14. KEYBOARD SHORTCUTS
  // =========================================================================
  function isTypingTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      Boolean(el.isContentEditable)
    );
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isModalOpen) {
      e.preventDefault();
      closeSettingsModal();
      return;
    }

    if (isModalOpen) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      audio.unlock();
      timer.toggle();
      return;
    }

    if (e.key === 'Enter' && activeView === 'circuit') {
      // Allow Enter to activate nav/settings/tab buttons if explicitly focused there
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.closest &&
        (activeEl.closest('.app-header') || activeEl.closest('.timer-card') || activeEl.closest('.toast'))
      ) {
        return;
      }
      e.preventDefault();
      completeNextUpMoveDirect();
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectDate(addDaysISO(selectedISO, -1));
      return;
    }

    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectDate(addDaysISO(selectedISO, 1));
      return;
    }

    if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      toggleMuteSetting();
    }
  });

  // =========================================================================
  // 15. AUTOMATIC MIDNIGHT ROLLOVER DETECTION
  // =========================================================================
  function checkDateRollover() {
    const nowISO = toLocalISO(new Date());
    if (nowISO !== todayISO) {
      const wasViewingToday = selectedISO === todayISO;
      todayISO = nowISO;
      if (wasViewingToday) {
        selectedISO = todayISO;
        restPromptState = null;
        otherSideReady = false;
      }
      renderAll();
    }
  }

  setInterval(checkDateRollover, 30000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkDateRollover();
    }
  });
  window.addEventListener('focus', checkDateRollover);

  // =========================================================================
  // 16. BOOTSTRAP
  // =========================================================================
  function init() {
    timer.configure(
      60,
      makeTimerMeta({
        kind: 'plank',
        dateISO: selectedISO,
        roundNumber: 1,
        exerciseId: 'r1-plank',
        label: 'Round 1 · Front Plank',
        isSidePlank: false,
        sidePhase: null,
      }),
      false
    );

    updateSoundUI();
    renderAll();
    bloom.resize();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
