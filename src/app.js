(function () {
  'use strict';

  // =========================================================================
  // 1. CONSTANTS & LOCAL-TIME DATE UTILITIES (ASIA/BANGKOK UTC+7 SAFE)
  // =========================================================================
  const LEGACY_V2_KEY = 'calisthenics_circuit_sessions_v2';
  const LEGACY_V3_KEY = 'calisthenics_circuit_state_v3';
  const STORAGE_KEY_V4 = 'calisthenics_circuit_state_v4';
  const PLAN_START_ISO = '2026-12-21'; // Monday, December 21, 2026 = Day 1
  const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const ALLOWED_REST_SECONDS = [60, 90, 120];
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

  /**
   * Verified Weekly Schedule:
   * - Normal Day (3 rounds, ~20 min): Mon (1), Tue (2), Thu (4)
   * - Weekend Heavy (5 rounds + Side Plank Finisher, ~35 min): Sat (6)
   * - Scheduled Rest Day (Streak Protected): Wed (3), Fri (5), Sun (0)
   */
  function getScheduledDayType(iso) {
    const day = parseLocalISO(iso).getDay();
    if (day === 6) return 'weekend';
    if (day === 1 || day === 2 || day === 4) return 'normal';
    return 'rest';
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
  // 2. VERIFIED WORKOUT ROUTINE DEFINITIONS (WARM-UP, CORE, COOL-DOWN)
  // =========================================================================
  const WARMUP_ITEMS = [
    { id: 'wu-arm-circles', name: 'Arm circles', metric: '~45s' },
    { id: 'wu-torso-twists', name: 'Torso twists', metric: '~45s' },
    { id: 'wu-half-squats', name: '15 half-squats', metric: '15 reps' },
    { id: 'wu-shoulder-taps', name: '10 slow plank shoulder taps', metric: '10 reps' },
  ];

  const COOLDOWN_ITEMS = [
    { id: 'cd-chest', name: 'Chest stretch', timerLabel: 'Chest stretch', seconds: 30 },
    { id: 'cd-quad', name: 'Quad stretch', timerLabel: 'Quad stretch', seconds: 30 },
    { id: 'cd-childs-pose', name: "Child's pose / back", timerLabel: "Child's pose", seconds: 30 },
    { id: 'cd-cobra', name: 'Cobra / abs', timerLabel: 'Cobra stretch', seconds: 30 },
  ];

  const FORM_CUES = {
    pushups: 'Elbows ~45°, chest close to floor',
    squats: 'Hips back & down to at least parallel',
    situps: 'Hands on chest or light behind ears; swap half for dead bugs if back tightens',
    angels: 'Face down, lift chest slightly, sweep straight arms overhead to hips (alt: table inverted rows)',
    frontPlank: 'Squeeze glutes, tuck ribs down; pause 10s if lower back sags',
    sidePlank: 'Stack hips and shoulders; 0:30 Left → 5s switch → 0:30 Right',
  };

  function getDayModifiers(iso) {
    const raw = appState.dayModifiers && appState.dayModifiers[iso];
    return {
      restOverride:
        raw && (raw.restOverride === 'normal' || raw.restOverride === 'quick')
          ? raw.restOverride
          : null,
      soreLegs: Boolean(raw && raw.soreLegs),
      shortTime: Boolean(raw && raw.shortTime),
    };
  }

  function updateDayModifiers(iso, patch) {
    const current = getDayModifiers(iso);
    const next = Object.assign({}, current, patch);

    // Keep restOverride & shortTime consistent on scheduled Rest Days
    const scheduled = getScheduledDayType(iso);
    if (scheduled === 'rest') {
      if (!next.restOverride) {
        next.shortTime = false;
      } else if (patch.shortTime === true) {
        next.restOverride = 'quick';
      } else if (patch.shortTime === false && next.restOverride === 'quick') {
        next.restOverride = 'normal';
      } else if (patch.restOverride === 'quick') {
        next.shortTime = true;
      } else if (patch.restOverride === 'normal') {
        next.shortTime = false;
      }
    } else {
      next.restOverride = null;
    }

    if (!next.restOverride && !next.soreLegs && !next.shortTime) {
      delete appState.dayModifiers[iso];
    } else {
      appState.dayModifiers[iso] = next;
    }
    persistAppState(appState);
    return next;
  }

  function getEffectiveDayMode(iso) {
    const scheduledType = getScheduledDayType(iso);
    const mods = getDayModifiers(iso);

    if (scheduledType === 'rest') {
      if (!mods.restOverride) return 'rest';
      if (mods.shortTime || mods.restOverride === 'quick') return 'quick';
      return 'normal';
    }

    if (mods.shortTime) return 'quick';
    return scheduledType; // 'normal' | 'weekend'
  }

  function buildWorkoutForDate(iso) {
    const scheduledType = getScheduledDayType(iso);
    const modifiers = getDayModifiers(iso);
    const effectiveMode = getEffectiveDayMode(iso);
    const isRestDay = effectiveMode === 'rest';
    const isWeekendHeavy = effectiveMode === 'weekend';
    const isQuick = effectiveMode === 'quick';
    const isRestOverridden = scheduledType === 'rest' && !isRestDay;

    if (isRestDay) {
      return {
        scheduledType,
        effectiveMode,
        modifiers,
        isRestDay: true,
        isRestOverridden: false,
        isWeekendHeavy: false,
        isQuick: false,
        hasFinisher: false,
        roundCount: 0,
        estMinutes: 0,
        rounds: [],
        finisher: null,
        allSections: [],
      };
    }

    const roundCount = isWeekendHeavy ? 5 : isQuick ? 2 : 3;
    const estMinutes = isWeekendHeavy ? 35 : isQuick ? 14 : 20;
    const squatReps = modifiers.soreLegs ? 10 : 20;
    const rounds = [];

    for (let r = 1; r <= roundCount; r++) {
      const isFinalRound = r === roundCount;
      // Normal Day (3R): Round 3 swaps front plank -> Side Planks (0:30 L + 0:30 R).
      // Short on Time (2R): Round 2 swaps front plank -> Side Planks (0:30 L + 0:30 R).
      // Weekend Heavy (Sat, 5R): ALL 5 rounds have 1:00 Front Plank + separate Side Plank Finisher!
      const swapToSidePlank = !isWeekendHeavy && isFinalRound;

      const subtitle = swapToSidePlank
        ? 'Final round · Side planks (0:30 Left → 5s switch → 0:30 Right)'
        : isWeekendHeavy && isFinalRound
        ? 'Round 5 of 5 · Full 1:00 Front Plank before Side Plank Finisher'
        : 'Standard 5-move circuit';

      rounds.push({
        id: `r${r}`,
        number: r,
        isFinal: isFinalRound && !isWeekendHeavy,
        isFinisher: false,
        title: isFinalRound && !isWeekendHeavy ? `Round ${r} — Final` : `Round ${r}`,
        subtitle,
        exercises: [
          {
            id: `r${r}-pushups`,
            name: 'Push-ups',
            metric: '10 reps',
            cue: FORM_CUES.pushups,
            category: 'pushups',
            value: 10,
            isModified: false,
          },
          {
            id: `r${r}-squats`,
            name: 'Squats',
            metric: `${squatReps} reps`,
            cue: FORM_CUES.squats,
            category: 'squats',
            value: squatReps,
            isModified: modifiers.soreLegs,
          },
          {
            id: `r${r}-situps`,
            name: 'Sit-ups',
            metric: '20 reps',
            cue: FORM_CUES.situps,
            category: 'situps',
            value: 20,
            isModified: false,
          },
          {
            id: `r${r}-angels`,
            name: 'Prone Snow Angels',
            metric: '12 reps',
            cue: FORM_CUES.angels,
            category: 'angels',
            value: 12,
            isModified: false,
          },
          swapToSidePlank
            ? {
                id: `r${r}-plank`,
                name: 'Side Planks (Swap)',
                metric: '0:30 L + R',
                buttonLabel: 'Start 0:30 × 2',
                cue: FORM_CUES.sidePlank,
                category: 'plank',
                value: 60,
                timerSeconds: 30,
                isSidePlank: true,
                isModified: false,
              }
            : {
                id: `r${r}-plank`,
                name: 'Front Plank',
                metric: '1:00',
                buttonLabel: 'Start 1:00',
                cue: FORM_CUES.frontPlank,
                category: 'plank',
                value: 60,
                timerSeconds: 60,
                isSidePlank: false,
                isModified: false,
              },
        ],
      });
    }

    let finisher = null;
    if (isWeekendHeavy) {
      finisher = {
        id: 'finisher',
        number: 6,
        isFinal: true,
        isFinisher: true,
        title: 'Side Plank Finisher',
        subtitle: 'Post-Round-5 core lock · 0:30 Left → 5s switch → 0:30 Right (6:00 total plank)',
        exercises: [
          {
            id: 'finisher-side-plank',
            name: 'Side Planks (L + R)',
            metric: '0:30 L + R',
            buttonLabel: 'Start 0:30 × 2',
            cue: FORM_CUES.sidePlank,
            category: 'plank',
            value: 60,
            timerSeconds: 30,
            isSidePlank: true,
            isModified: false,
          },
        ],
      };
    }

    const allSections = finisher ? rounds.concat([finisher]) : rounds.slice();

    return {
      scheduledType,
      effectiveMode,
      modifiers,
      isRestDay: false,
      isRestOverridden,
      isWeekendHeavy,
      isQuick,
      hasFinisher: Boolean(finisher),
      roundCount,
      estMinutes,
      rounds,
      finisher,
      allSections,
    };
  }

  // =========================================================================
  // 3. PERSISTENT STATE & SEAMLESS v2 / v3 -> v4 MIGRATION
  // =========================================================================
  const DEFAULT_SETTINGS = {
    restSeconds: 90,
    autoRestPrompt: true,
    showFormCues: true,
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

  function sanitizeDayModifiersMap(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
    Object.keys(raw).forEach((iso) => {
      if (!ISO_DATE_RE.test(iso)) return;
      const entry = raw[iso];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      const restOverride =
        entry.restOverride === 'normal' || entry.restOverride === 'quick'
          ? entry.restOverride
          : null;
      const soreLegs = Boolean(entry.soreLegs);
      const shortTime = Boolean(entry.shortTime);
      if (restOverride || soreLegs || shortTime) {
        clean[iso] = { restOverride, soreLegs, shortTime };
      }
    });
    return clean;
  }

  function sanitizeSettings(raw, isLegacyV3) {
    const s = Object.assign({}, DEFAULT_SETTINGS);
    if (!raw || typeof raw !== 'object') return s;

    const restVal = Number(raw.restSeconds);
    if (ALLOWED_REST_SECONDS.indexOf(restVal) !== -1) {
      // If migrating from legacy v3 where 60s was the hardcoded default, upgrade to 90s default unless user picked 90/120
      if (isLegacyV3 && restVal === 60) {
        s.restSeconds = 90;
      } else {
        s.restSeconds = restVal;
      }
    }
    if (typeof raw.autoRestPrompt === 'boolean') {
      s.autoRestPrompt = raw.autoRestPrompt;
    }
    if (typeof raw.showFormCues === 'boolean') {
      s.showFormCues = raw.showFormCues;
    }
    if (typeof raw.muted === 'boolean') {
      s.muted = raw.muted;
    }
    return s;
  }

  function mergeSessionMaps(baseMap, overlayMap) {
    const merged = {};
    Object.keys(baseMap).forEach((iso) => {
      merged[iso] = Object.assign({}, baseMap[iso]);
    });
    Object.keys(overlayMap).forEach((iso) => {
      merged[iso] = Object.assign({}, merged[iso] || {}, overlayMap[iso]);
    });
    return merged;
  }

  function loadAppState() {
    let v4Raw = null;
    let v3Raw = null;
    let v2Raw = null;

    try {
      const str = localStorage.getItem(STORAGE_KEY_V4);
      if (str) v4Raw = JSON.parse(str);
    } catch (err) {
      console.warn('Unable to parse v4 state:', err);
    }

    try {
      const str = localStorage.getItem(LEGACY_V3_KEY);
      if (str) v3Raw = JSON.parse(str);
    } catch (err) {
      console.warn('Unable to parse legacy v3 state:', err);
    }

    try {
      const str = localStorage.getItem(LEGACY_V2_KEY);
      if (str) v2Raw = JSON.parse(str);
    } catch (err) {
      console.warn('Unable to parse legacy v2 sessions:', err);
    }

    const v2Sessions = sanitizeSessionsMap(v2Raw);
    const v3Sessions = v3Raw && typeof v3Raw === 'object' ? sanitizeSessionsMap(v3Raw.sessions) : {};
    const v3Notes = v3Raw && typeof v3Raw === 'object' ? sanitizeNotesMap(v3Raw.notes) : {};

    let sessions = {};
    let notes = {};
    let dayModifiers = {};
    let settings = Object.assign({}, DEFAULT_SETTINGS);
    let needsSave = false;

    if (v4Raw && typeof v4Raw === 'object') {
      sessions = sanitizeSessionsMap(v4Raw.sessions);
      notes = sanitizeNotesMap(v4Raw.notes);
      dayModifiers = sanitizeDayModifiersMap(v4Raw.dayModifiers);
      settings = sanitizeSettings(v4Raw.settings, false);

      if (!v4Raw.migratedFromLegacy) {
        if (Object.keys(v2Sessions).length > 0) {
          sessions = mergeSessionMaps(v2Sessions, sessions);
          needsSave = true;
        }
        if (Object.keys(v3Sessions).length > 0) {
          sessions = mergeSessionMaps(v3Sessions, sessions);
          needsSave = true;
        }
        if (Object.keys(v3Notes).length > 0) {
          notes = Object.assign({}, v3Notes, notes);
          needsSave = true;
        }
      }
    } else if (v3Raw && typeof v3Raw === 'object') {
      sessions = mergeSessionMaps(v2Sessions, v3Sessions);
      notes = v3Notes;
      settings = sanitizeSettings(v3Raw.settings, true);
      needsSave = true;
    } else if (Object.keys(v2Sessions).length > 0) {
      sessions = v2Sessions;
      needsSave = true;
    }

    const state = {
      version: 4,
      migratedFromLegacy: true,
      sessions,
      notes,
      dayModifiers,
      settings,
    };

    if (needsSave) {
      persistAppState(state);
    }

    return state;
  }

  function persistAppState(state) {
    try {
      localStorage.setItem(STORAGE_KEY_V4, JSON.stringify(state));
    } catch (err) {
      console.warn('Unable to save v4 state:', err);
    }
    // Keep v2 sessions key synchronized for backwards safety
    try {
      localStorage.setItem(LEGACY_V2_KEY, JSON.stringify(state.sessions));
    } catch (_) {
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
  let justCompletedRoundId = null;

  let isResetConfirming = false;
  let resetConfirmTimer = null;

  let restPromptState = null; // { roundNumber, dateISO } | null
  let warmupSkippedDateISO = null;

  let warmupCollapsed = false;
  let cooldownCollapsed = false;

  let activeToast = null; // { el, dismissTimer }
  let noteSaveDebounce = null;
  let noteSavedBadgeTimer = null;
  let isModalOpen = false;
  let lastModalOpener = null;

  // =========================================================================
  // 5. SESSION HELPERS, PHASE STATS & REST-SAFE STREAKS
  // =========================================================================
  function getSessionChecked(iso) {
    const entry = appState.sessions[iso];
    return entry && typeof entry === 'object' ? entry : {};
  }

  function cloneSessionSnapshot(iso) {
    const entry = appState.sessions[iso];
    if (!entry || typeof entry !== 'object') return null;
    if (Object.keys(entry).length === 0) return null;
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

  function getWarmupStats(iso) {
    const checked = getSessionChecked(iso);
    let doneCount = 0;
    let nextItem = null;
    WARMUP_ITEMS.forEach((item) => {
      if (checked[item.id]) {
        doneCount += 1;
      } else if (!nextItem) {
        nextItem = item;
      }
    });
    return {
      total: WARMUP_ITEMS.length,
      done: doneCount,
      isComplete: doneCount === WARMUP_ITEMS.length,
      nextItem,
    };
  }

  function getCooldownStats(iso) {
    const checked = getSessionChecked(iso);
    let doneCount = 0;
    let nextItem = null;
    COOLDOWN_ITEMS.forEach((item) => {
      if (checked[item.id]) {
        doneCount += 1;
      } else if (!nextItem) {
        nextItem = item;
      }
    });
    return {
      total: COOLDOWN_ITEMS.length,
      done: doneCount,
      isComplete: doneCount === COOLDOWN_ITEMS.length,
      nextItem,
    };
  }

  function getSessionStats(iso) {
    const workout = buildWorkoutForDate(iso);
    const checked = getSessionChecked(iso);

    let completedMoves = 0;
    let completedRounds = 0;
    let finisherComplete = false;
    let totalMoves = 0;
    let nextUnchecked = null;

    const done = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };
    const target = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };

    workout.allSections.forEach((section) => {
      let sectionDone = true;
      section.exercises.forEach((ex, exIdx) => {
        totalMoves += 1;
        target[ex.category] += ex.value;
        if (checked[ex.id]) {
          completedMoves += 1;
          done[ex.category] += ex.value;
        } else {
          sectionDone = false;
          if (!nextUnchecked) {
            nextUnchecked = { round: section, exercise: ex, index: exIdx };
          }
        }
      });

      if (section.isFinisher) {
        finisherComplete = sectionDone;
      } else if (sectionDone) {
        completedRounds += 1;
      }
    });

    const progress = totalMoves > 0 ? completedMoves / totalMoves : 0;
    const isComplete = !workout.isRestDay && totalMoves > 0 && completedMoves === totalMoves;

    return {
      scheduledType: workout.scheduledType,
      effectiveMode: workout.effectiveMode,
      modifiers: workout.modifiers,
      isRestDay: workout.isRestDay,
      isRestOverridden: workout.isRestOverridden,
      isWeekendHeavy: workout.isWeekendHeavy,
      isQuick: workout.isQuick,
      hasFinisher: workout.hasFinisher,
      roundCount: workout.roundCount,
      estMinutes: workout.estMinutes,
      rounds: workout.rounds,
      finisher: workout.finisher,
      allSections: workout.allSections,
      totalMoves,
      completedMoves,
      completedRounds,
      finisherComplete,
      progress,
      isComplete,
      done,
      target,
      nextUnchecked,
    };
  }

  function isSectionCompleteForDate(iso, sectionId) {
    const stats = getSessionStats(iso);
    const section = stats.allSections.find((s) => s.id === sectionId);
    if (!section) return false;
    const checked = getSessionChecked(iso);
    return section.exercises.every((ex) => Boolean(checked[ex.id]));
  }

  /**
   * Returns true if every calendar day strictly between isoEarlier and isoLater
   * is a scheduled Rest Day (Wed, Fri, Sun).
   */
  function onlyRestDaysBetween(isoEarlier, isoLater) {
    const gap = diffDaysISO(isoLater, isoEarlier);
    if (gap <= 1) return gap === 1;
    for (let step = 1; step < gap; step++) {
      const midISO = addDaysISO(isoEarlier, step);
      if (getScheduledDayType(midISO) !== 'rest') {
        return false;
      }
    }
    return true;
  }

  /**
   * Rest-day-aware streak engine:
   * - Counts completed workout days (including optional workouts completed on Rest Days).
   * - Scheduled Rest Days (Wed, Fri, Sun) NEVER break a streak — they bridge cleanly!
   */
  function computeStreaksAndLifetime() {
    const savedDates = Object.keys(appState.sessions).sort();
    const completedDates = [];
    const completedSet = {};
    const lifetime = { pushups: 0, squats: 0, situps: 0, angels: 0, plank: 0 };

    savedDates.forEach((iso) => {
      const stats = getSessionStats(iso);
      if (stats.isComplete) {
        completedDates.push(iso);
        completedSet[iso] = true;
      }
      lifetime.pushups += stats.done.pushups;
      lifetime.squats += stats.done.squats;
      lifetime.situps += stats.done.situps;
      lifetime.angels += stats.done.angels;
      lifetime.plank += stats.done.plank;
    });

    if (completedDates.length === 0) {
      return {
        currentStreak: 0,
        bestStreak: 0,
        completedDays: 0,
        lifetime,
      };
    }

    const earliestCompletedISO = completedDates[0];
    const latestCompletedISO = completedDates[completedDates.length - 1];

    // Anchor at todayISO normally, or latestCompletedISO if user logged ahead (e.g. pre-start preview)
    const streakAnchorISO =
      diffDaysISO(latestCompletedISO, todayISO) > 0 ? latestCompletedISO : todayISO;

    // Current streak walking backward from streakAnchorISO (bridging scheduled rest days)
    let currentStreak = 0;
    let cursor = streakAnchorISO;

    if (completedSet[cursor]) {
      currentStreak += 1;
      cursor = addDaysISO(cursor, -1);
    } else {
      // Anchor day is still in progress or a rest day; walk back starting from previous day
      cursor = addDaysISO(cursor, -1);
    }

    while (diffDaysISO(cursor, earliestCompletedISO) >= 0) {
      if (completedSet[cursor]) {
        currentStreak += 1;
        cursor = addDaysISO(cursor, -1);
      } else if (getScheduledDayType(cursor) === 'rest') {
        // Scheduled Rest Day bridges cleanly without incrementing or breaking
        cursor = addDaysISO(cursor, -1);
      } else {
        // Missed a scheduled workout day -> streak ends
        break;
      }
    }

    // Best streak across all completed dates, bridging scheduled rest days
    let bestStreak = 0;
    let runningStreak = 0;
    let prevISO = null;

    completedDates.forEach((iso) => {
      if (prevISO && onlyRestDaysBetween(prevISO, iso)) {
        runningStreak += 1;
      } else {
        runningStreak = 1;
      }
      if (runningStreak > bestStreak) {
        bestStreak = runningStreak;
      }
      prevISO = iso;
    });

    if (currentStreak > bestStreak) {
      bestStreak = currentStreak;
    }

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

    // Views & Hero
    viewCircuit: document.getElementById('view-circuit'),
    viewHistory: document.getElementById('view-history'),
    heroStage: document.getElementById('hero-stage'),
    totalsStrip: document.getElementById('totals-strip'),

    // Bloom & Timer
    bloomStateLabel: document.getElementById('bloom-state-label'),
    heroPercentLabel: document.getElementById('hero-percent-label'),
    timerCard: document.getElementById('timer-card'),
    timerModeBadge: document.getElementById('timer-mode-badge'),
    wakelockIndicator: document.getElementById('wakelock-indicator'),
    timerContextLabel: document.getElementById('timer-context-label'),
    presetBtns: Array.prototype.slice.call(document.querySelectorAll('.preset-btn')),
    presetRestLabel: document.getElementById('preset-rest-label'),
    muteBtn: document.getElementById('mute-btn'),
    iconSoundOn: document.getElementById('icon-sound-on'),
    iconSoundOff: document.getElementById('icon-sound-off'),
    timerRingSvg: document.getElementById('timer-ring-svg'),
    timerRingProgress: document.getElementById('timer-ring-progress'),
    timerDisplay: document.getElementById('timer-display'),
    timerToggleBtn: document.getElementById('timer-toggle-btn'),
    timerPlayIcon: document.getElementById('timer-play-icon'),
    timerPauseIcon: document.getElementById('timer-pause-icon'),
    timerToggleText: document.getElementById('timer-toggle-text'),
    timerAdd15Btn: document.getElementById('timer-add15-btn'),
    timerResetBtn: document.getElementById('timer-reset-btn'),
    timerProgressBar: document.getElementById('timer-progress-bar'),

    // Timer Subbars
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

    // Rest Day Card & Session Modifiers
    restDayCard: document.getElementById('rest-day-card'),
    restTrainNormalBtn: document.getElementById('rest-train-normal-btn'),
    restTrainQuickBtn: document.getElementById('rest-train-quick-btn'),
    sessionModifiers: document.getElementById('session-modifiers'),
    modSoreLegsBtn: document.getElementById('mod-sore-legs-btn'),
    modShortTimeBtn: document.getElementById('mod-short-time-btn'),
    modFormCuesBtn: document.getElementById('mod-form-cues-btn'),
    restReturnBtn: document.getElementById('rest-return-btn'),

    // Warm-up & Cool-down Cards
    warmupSection: document.getElementById('warmup-section'),
    warmupToggleBtn: document.getElementById('warmup-toggle-btn'),
    warmupCount: document.getElementById('warmup-count'),
    warmupCheckAllBtn: document.getElementById('warmup-check-all-btn'),
    warmupBody: document.getElementById('warmup-body'),
    warmupList: document.getElementById('warmup-list'),

    cooldownSection: document.getElementById('cooldown-section'),
    cooldownToggleBtn: document.getElementById('cooldown-toggle-btn'),
    cooldownCount: document.getElementById('cooldown-count'),
    cooldownCheckAllBtn: document.getElementById('cooldown-check-all-btn'),
    cooldownBody: document.getElementById('cooldown-body'),
    cooldownList: document.getElementById('cooldown-list'),

    // Rounds Container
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
    soundToggle: document.getElementById('setting-sound-toggle'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    importJsonBtn: document.getElementById('import-json-btn'),
    importJsonInput: document.getElementById('import-json-input'),
    backupStatusMsg: document.getElementById('backup-status-msg'),
  };

  const RING_CIRCUMFERENCE =
    dom.timerRingSvg && dom.timerRingSvg.getAttribute('data-circumference')
      ? parseFloat(dom.timerRingSvg.getAttribute('data-circumference')) || 150.796
      : 150.796;

  // =========================================================================
  // 7. AUDIO, BLOOM & PRECISION TIMER ENGINES
  // =========================================================================
  const timerLib = window.DailyCircuitTimer;
  const bloomLib = window.DailyCircuitBloom;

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
        playStretchDone: function () {},
        playComplete: function () {},
        playSessionComplete: function () {},
        playCheck: function () {},
      };

  appState.settings.muted = audio.isMuted();

  const bloom = bloomLib
    ? bloomLib.createBloomController(dom.bloomCanvas, dom.pageGrainCanvas)
    : {
        resize: function () {},
        setProgress: function () {},
        setTimerProgress: function () {},
        setMode: function () {},
        pulse: function () {},
        celebrate: function () {},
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
        kind: 'plank', // 'plank' | 'rest' | 'switch' | 'stretch'
        dateISO: selectedISO,
        sectionId: 'r1',
        roundNumber: 1,
        exerciseId: 'r1-plank',
        stretchId: null,
        label: 'Round 1 · Front Plank',
        isSidePlank: false,
        sidePhase: null, // null | 'left' | 'switch' | 'right'
      },
      overrides || {}
    );
  }

  function updateRingProgress(remainingRatio) {
    if (!dom.timerRingProgress) return;
    const clamped = Math.max(0, Math.min(1, remainingRatio));
    const offset = RING_CIRCUMFERENCE * (1 - clamped);
    dom.timerRingProgress.style.strokeDashoffset = offset.toFixed(3);
  }

  function handleWakeLockChange(active) {
    if (dom.wakelockIndicator) {
      dom.wakelockIndicator.classList.toggle('is-hidden', !active);
    }
  }

  function handleTimerProgress(state) {
    const pct = Math.max(0, Math.min(100, state.remainingRatio * 100));
    dom.timerProgressBar.style.width = `${pct.toFixed(2)}%`;
    updateRingProgress(state.remainingRatio);
    if (typeof bloom.setTimerProgress === 'function') {
      bloom.setTimerProgress(state.running ? state.progress : null);
    }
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
      restPromptState = null;
      audio.unlock();
      const meta = state.meta || {};
      if (meta.kind !== 'switch') {
        audio.playStart();
      }
      bloom.pulse(meta.kind === 'rest' || meta.kind === 'stretch' ? 0.35 : 0.65);
    }

    if (typeof bloom.setTimerProgress === 'function') {
      bloom.setTimerProgress(state.running ? state.progress : null);
    }

    updateTimerUI(state);
    updateBloomAndLabels(state);
    updateNextUpBar();
    updateActiveTimerButtonHighlights(state);
    updateLiveSidePlankPills(state);
  }

  function triggerCelebrationIfJustCompleted(dateISO, wasDayCompleteBefore) {
    const nowStats = getSessionStats(dateISO);
    if (!wasDayCompleteBefore && nowStats.isComplete) {
      if (typeof audio.playSessionComplete === 'function') {
        audio.playSessionComplete();
      } else {
        audio.playComplete();
      }
      if (typeof bloom.celebrate === 'function') {
        bloom.celebrate(1.0);
      } else {
        bloom.pulse(1.35);
      }
      return true;
    }
    return false;
  }

  function handleTimerComplete(state) {
    const meta = state.meta || {};
    if (typeof bloom.setTimerProgress === 'function') {
      bloom.setTimerProgress(null);
    }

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

    // Case 3: Cool-down stretch timer finished -> warm chime + auto-check stretch
    if (meta.kind === 'stretch') {
      if (typeof audio.playStretchDone === 'function') {
        audio.playStretchDone();
      } else {
        audio.playComplete();
      }
      bloom.pulse(0.7);
      if (meta.stretchId && meta.dateISO) {
        setExerciseChecked(meta.dateISO, meta.stretchId, true);
        justCheckedId = meta.stretchId;
        renderAll();
      } else {
        updateTimerUI(state);
        updateBloomAndLabels(state);
        updateNextUpBar();
      }
      return;
    }

    // Case 4: Left side plank finished -> launch 5s switch banner & beacon
    if (meta.kind === 'plank' && meta.isSidePlank && meta.sidePhase === 'left') {
      audio.playSwitchSide();
      bloom.pulse(0.85);
      const switchTitle =
        meta.sectionId === 'finisher'
          ? 'Finisher · Switch to Right Side'
          : meta.roundNumber
          ? `Round ${meta.roundNumber} · Switch to Right Side`
          : 'Switch to Right Side';

      timer.configure(
        SIDE_SWITCH_SECONDS,
        makeTimerMeta({
          kind: 'switch',
          dateISO: meta.dateISO,
          sectionId: meta.sectionId,
          roundNumber: meta.roundNumber,
          exerciseId: meta.exerciseId,
          label: switchTitle,
          isSidePlank: true,
          sidePhase: 'switch',
        }),
        true
      );
      return;
    }

    // Case 5: Front plank or Right side plank finished -> check off exercise
    if (meta.exerciseId && meta.dateISO) {
      const wasDayComplete = getSessionStats(meta.dateISO).isComplete;
      const wasSectionDone = meta.sectionId
        ? isSectionCompleteForDate(meta.dateISO, meta.sectionId)
        : false;

      setExerciseChecked(meta.dateISO, meta.exerciseId, true);
      justCheckedId = meta.exerciseId;

      if (meta.sectionId && !wasSectionDone && isSectionCompleteForDate(meta.dateISO, meta.sectionId)) {
        justCompletedRoundId = meta.sectionId;
      }

      const celebrated = triggerCelebrationIfJustCompleted(meta.dateISO, wasDayComplete);
      if (!celebrated) {
        audio.playComplete();
        bloom.pulse(1.15);
      }

      maybeOfferRestPrompt(meta.dateISO, meta.sectionId, meta.roundNumber, wasSectionDone);
      renderAll();
    } else {
      audio.playComplete();
      bloom.pulse(1.15);
      updateTimerUI(state);
      updateBloomAndLabels(state);
      updateNextUpBar();
    }
  }

  function startRightSidePlank(prevMeta) {
    const rightTitle =
      prevMeta.sectionId === 'finisher'
        ? 'Finisher · Side Plank (Right 0:30)'
        : prevMeta.roundNumber
        ? `Round ${prevMeta.roundNumber} · Side Plank (Right 0:30)`
        : 'Side Plank · Right (0:30)';

    timer.configure(
      30,
      makeTimerMeta({
        kind: 'plank',
        dateISO: prevMeta.dateISO || selectedISO,
        sectionId: prevMeta.sectionId || null,
        roundNumber: prevMeta.roundNumber || null,
        exerciseId: prevMeta.exerciseId || null,
        label: rightTitle,
        isSidePlank: true,
        sidePhase: 'right',
      }),
      true
    );
  }

  function launchExercisePlankTimer(section, exercise, scrollToTop) {
    restPromptState = null;

    const isSide = Boolean(exercise.isSidePlank);
    const label = isSide
      ? section.isFinisher
        ? 'Finisher · Side Plank (Left 0:30)'
        : `Round ${section.number} · Side Plank (Left 0:30)`
      : `Round ${section.number} · ${exercise.name}`;

    timer.configure(
      exercise.timerSeconds || 60,
      makeTimerMeta({
        kind: 'plank',
        dateISO: selectedISO,
        sectionId: section.id,
        roundNumber: section.isFinisher ? null : section.number,
        exerciseId: exercise.id,
        label,
        isSidePlank: isSide,
        sidePhase: isSide ? 'left' : null,
      }),
      true
    );

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function launchStretchTimer(stretchItem, scrollToTop) {
    restPromptState = null;
    timer.configure(
      stretchItem.seconds || 30,
      makeTimerMeta({
        kind: 'stretch',
        dateISO: selectedISO,
        sectionId: null,
        roundNumber: null,
        exerciseId: null,
        stretchId: stretchItem.id,
        label: `Cool-Down · ${stretchItem.timerLabel || stretchItem.name}`,
        isSidePlank: false,
        sidePhase: null,
      }),
      true
    );

    if (scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  function startRestTimer(autoStart) {
    restPromptState = null;
    const secs = appState.settings.restSeconds;
    timer.configure(
      secs,
      makeTimerMeta({
        kind: 'rest',
        dateISO: selectedISO,
        sectionId: null,
        roundNumber: null,
        exerciseId: null,
        stretchId: null,
        label: `Between-Round Rest · ${formatMSS(secs)}`,
        isSidePlank: false,
        sidePhase: null,
      }),
      Boolean(autoStart)
    );
  }

  function configureIdleDefaultTimerForDate(iso) {
    const stats = getSessionStats(iso);
    if (stats.isRestDay) {
      timer.configure(
        appState.settings.restSeconds,
        makeTimerMeta({
          kind: 'rest',
          dateISO: iso,
          sectionId: null,
          roundNumber: null,
          exerciseId: null,
          label: `Recovery Timer · ${formatMSS(appState.settings.restSeconds)}`,
          isSidePlank: false,
          sidePhase: null,
        }),
        false
      );
      return;
    }

    const firstPlank = stats.rounds[0] && stats.rounds[0].exercises[4];
    if (firstPlank) {
      timer.configure(
        firstPlank.timerSeconds || 60,
        makeTimerMeta({
          kind: 'plank',
          dateISO: iso,
          sectionId: stats.rounds[0].id,
          roundNumber: 1,
          exerciseId: firstPlank.id,
          label: `Round 1 · ${firstPlank.name}`,
          isSidePlank: Boolean(firstPlank.isSidePlank),
          sidePhase: firstPlank.isSidePlank ? 'left' : null,
        }),
        false
      );
    }
  }

  function maybeOfferRestPrompt(iso, sectionId, roundNumber, wasSectionDoneBefore) {
    if (!appState.settings.autoRestPrompt) return;
    if (iso !== selectedISO || !sectionId || roundNumber == null) return;
    if (wasSectionDoneBefore) return;

    const stats = getSessionStats(iso);
    if (stats.isComplete || stats.isRestDay) {
      restPromptState = null;
      return;
    }

    const section = stats.allSections.find((s) => s.id === sectionId);
    if (!section || section.isFinisher || section.isFinal) return;

    const checked = getSessionChecked(iso);
    const isNowDone = section.exercises.every((ex) => Boolean(checked[ex.id]));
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
  // 9. UI RENDERING: HEADER, TIMER, BLOOM, PHASES, CIRCUIT, NEXT-UP, HISTORY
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

    bloom.setProgress(stats.isRestDay ? 0 : stats.progress);

    if (stats.isRestDay && !tState.running) {
      dom.heroPercentLabel.textContent = 'STREAK PROTECTED';
    } else {
      dom.heroPercentLabel.textContent = `${pct}% COMPLETE`;
    }

    let bloomMode = 'resting';
    let labelText = 'RESTING';
    let stateClass = 'state-resting';

    if (tState.running) {
      if (meta.kind === 'rest') {
        bloomMode = 'rest';
        labelText = 'REST BREAK';
        stateClass = 'state-rest';
      } else if (meta.kind === 'switch') {
        bloomMode = 'switch';
        labelText = 'SWITCH SIDES';
        stateClass = 'state-switch';
      } else if (meta.kind === 'stretch') {
        bloomMode = 'timing';
        labelText = 'STRETCH';
        stateClass = 'state-stretch';
      } else {
        bloomMode = 'timing';
        labelText = 'TIMING';
        stateClass = 'state-timing';
      }
    } else if (stats.isRestDay) {
      bloomMode = 'rest-day';
      labelText = 'REST DAY';
      stateClass = 'state-rest-day';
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

    if (dom.heroStage) {
      dom.heroStage.classList.toggle('is-rest-day', stats.isRestDay);
      dom.heroStage.classList.toggle('is-day-complete', !stats.isRestDay && stats.isComplete);
    }
    if (dom.viewCircuit) {
      dom.viewCircuit.classList.toggle('is-day-complete', !stats.isRestDay && stats.isComplete);
    }
  }

  function updateTimerUI(timerStateOverride) {
    const state = timerStateOverride || timer.getState();
    const meta = state.meta || makeTimerMeta();
    const restFormatted = formatMSS(appState.settings.restSeconds);

    dom.timerDisplay.textContent = formatMMSS(state.remainingSeconds);
    dom.timerContextLabel.textContent = meta.label || 'Plank Timer';

    const pct = Math.max(0, Math.min(100, state.remainingRatio * 100));
    dom.timerProgressBar.style.width = `${pct.toFixed(2)}%`;
    updateRingProgress(state.remainingRatio);

    if (dom.presetRestLabel) {
      dom.presetRestLabel.textContent = `${restFormatted} Rest`;
    }

    // Timer card visual state (drives SVG ring color & animated glow pulses)
    let cardState = 'idle';
    if (meta.kind === 'switch' && state.remainingSeconds > 0) {
      cardState = 'switch';
    } else if (state.remainingSeconds === 0) {
      cardState = 'done';
    } else if (meta.kind === 'rest' && state.running) {
      cardState = 'rest';
    } else if (meta.kind === 'stretch' && state.running) {
      cardState = 'stretch';
    } else if (state.running) {
      cardState = 'running';
    } else if (meta.kind === 'rest') {
      cardState = 'idle';
    } else if (state.remainingSeconds < state.totalSeconds) {
      cardState = 'paused';
    }
    dom.timerCard.setAttribute('data-timer-state', cardState);

    // Timer mode badge
    if (meta.kind === 'switch') {
      dom.timerModeBadge.textContent = 'Switch Sides';
    } else if (meta.kind === 'rest') {
      dom.timerModeBadge.textContent = 'Rest Timer';
    } else if (meta.kind === 'stretch') {
      dom.timerModeBadge.textContent = 'Stretch Timer';
    } else {
      dom.timerModeBadge.textContent = 'Plank Timer';
    }

    // Wake Lock indicator
    if (dom.wakelockIndicator) {
      dom.wakelockIndicator.classList.toggle('is-hidden', !state.wakeLockActive);
    }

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

    // Subbar 1: Sequential L -> R 5s switch countdown banner
    const showSwitch = meta.kind === 'switch' && state.remainingSeconds > 0;
    dom.sideSwitchBanner.classList.toggle('is-hidden', !showSwitch);
    if (showSwitch) {
      dom.sideSwitchText.textContent = `Switch to Right Side — starting in ${state.remainingSeconds}s`;
    }

    // Subbar 2: Between-round Rest prompt banner
    const showRestPrompt =
      Boolean(restPromptState) &&
      restPromptState.dateISO === selectedISO &&
      !state.running &&
      !showSwitch;
    dom.restPromptBanner.classList.toggle('is-hidden', !showRestPrompt);
    if (showRestPrompt) {
      dom.restPromptText.textContent = `Round ${restPromptState.roundNumber} complete — take a ${restFormatted} rest?`;
      dom.restPromptStartBtn.textContent = `Start ${restFormatted} Rest`;
    }
  }

  function updateActiveTimerButtonHighlights(timerStateOverride) {
    const state = timerStateOverride || timer.getState();
    const meta = state.meta || {};

    // Core plank / side-plank buttons
    const plankBtns = dom.roundsContainer.querySelectorAll('.start-plank-btn');
    plankBtns.forEach((btn) => {
      const exId = btn.getAttribute('data-exercise-id');
      const isThisActive =
        state.running &&
        (meta.kind === 'plank' || meta.kind === 'switch') &&
        meta.dateISO === selectedISO &&
        meta.exerciseId === exId;
      btn.classList.toggle('is-active', isThisActive);
    });

    // Cool-down stretch buttons
    if (dom.cooldownList) {
      const stretchBtns = dom.cooldownList.querySelectorAll('.stretch-timer-btn');
      stretchBtns.forEach((btn) => {
        const stretchId = btn.getAttribute('data-stretch-id');
        const isThisActive =
          state.running &&
          meta.kind === 'stretch' &&
          meta.dateISO === selectedISO &&
          meta.stretchId === stretchId;
        btn.classList.toggle('is-active', isThisActive);
      });
    }
  }

  function applySidePillState(pillGroup, exId, isChecked, timerState) {
    if (!pillGroup) return;
    const leftPill = pillGroup.querySelector('.side-pill[data-side="left"]');
    const rightPill = pillGroup.querySelector('.side-pill[data-side="right"]');
    if (!leftPill || !rightPill) return;

    leftPill.classList.remove('is-active', 'is-switching', 'is-done');
    rightPill.classList.remove('is-active', 'is-switching', 'is-done');

    if (isChecked) {
      leftPill.classList.add('is-done');
      rightPill.classList.add('is-done');
      return;
    }

    const meta = (timerState && timerState.meta) || {};
    const matchesThis =
      timerState &&
      (timerState.running || meta.kind === 'switch') &&
      meta.dateISO === selectedISO &&
      meta.exerciseId === exId;

    if (!matchesThis) return;

    if (meta.sidePhase === 'left') {
      leftPill.classList.add('is-active');
    } else if (meta.sidePhase === 'switch' || meta.kind === 'switch') {
      leftPill.classList.add('is-done');
      rightPill.classList.add('is-switching');
    } else if (meta.sidePhase === 'right') {
      leftPill.classList.add('is-done');
      rightPill.classList.add('is-active');
    }
  }

  function updateLiveSidePlankPills(timerStateOverride) {
    const state = timerStateOverride || timer.getState();
    const checked = getSessionChecked(selectedISO);
    const pillGroups = dom.roundsContainer.querySelectorAll('.side-plank-pills');
    pillGroups.forEach((group) => {
      const exId = group.getAttribute('data-exercise-id');
      applySidePillState(group, exId, Boolean(checked[exId]), state);
    });
  }

  function renderHeader() {
    const dayDiff = diffDaysISO(selectedISO, PLAN_START_ISO);
    const stats = getSessionStats(selectedISO);

    let modeShort = '';
    let modeDetail = '';
    if (stats.isRestDay) {
      modeShort = 'Rest Day';
      modeDetail = 'Rest Day · Streak Protected';
    } else if (stats.isWeekendHeavy) {
      modeShort = 'Weekend · 5R + Finisher';
      modeDetail = 'Weekend Heavy · 5 Rounds + Side Plank Finisher · ~35 min';
    } else if (stats.isQuick) {
      modeShort = stats.isRestOverridden ? 'Rest Override · 2R' : 'Short on Time · 2R';
      modeDetail = `${modeShort} · ~${stats.estMinutes} min`;
    } else {
      modeShort = stats.isRestOverridden ? 'Rest Override · 3R' : 'Normal · 3 Rounds';
      modeDetail = `${stats.isRestOverridden ? 'Optional Training' : 'Normal Day'} · 3 Rounds · ~${stats.estMinutes} min`;
    }

    if (dayDiff >= 0) {
      dom.dayHeadline.textContent = `DAY ${dayDiff + 1}`;
      dom.daySubtitle.textContent = modeDetail;
      dom.prestartBanner.classList.add('is-hidden');
    } else {
      dom.dayHeadline.textContent = 'PRE-START';
      dom.daySubtitle.textContent = `Day 1 starts Mon, Dec 21 · ${modeShort}`;
      dom.prestartBanner.classList.remove('is-hidden');
    }

    dom.navDateLabel.textContent = formatDisplayDate(selectedISO);
    dom.navVolumeLabel.textContent =
      selectedISO === todayISO ? `Today · ${modeShort}` : modeShort;

    dom.returnTodayBtn.classList.toggle('is-hidden', selectedISO === todayISO);
  }

  function renderModifiersStrip(stats) {
    if (!dom.sessionModifiers) return;

    dom.sessionModifiers.classList.toggle('is-hidden', stats.isRestDay);
    if (dom.restDayCard) {
      dom.restDayCard.classList.toggle('is-hidden', !stats.isRestDay);
    }

    // Form cues visibility attribute on #view-circuit
    const showCues = Boolean(appState.settings.showFormCues);
    if (dom.viewCircuit) {
      dom.viewCircuit.setAttribute('data-show-cues', String(showCues));
    }

    if (dom.modSoreLegsBtn) {
      const sore = Boolean(stats.modifiers.soreLegs);
      dom.modSoreLegsBtn.setAttribute('aria-pressed', String(sore));
      dom.modSoreLegsBtn.classList.toggle('is-active', sore);
    }

    if (dom.modShortTimeBtn) {
      const shortOn = Boolean(stats.isQuick);
      dom.modShortTimeBtn.setAttribute('aria-pressed', String(shortOn));
      dom.modShortTimeBtn.classList.toggle('is-active', shortOn);
    }

    if (dom.modFormCuesBtn) {
      dom.modFormCuesBtn.setAttribute('aria-pressed', String(showCues));
      dom.modFormCuesBtn.classList.toggle('is-active', showCues);
    }

    if (dom.restReturnBtn) {
      dom.restReturnBtn.classList.toggle('is-hidden', !stats.isRestOverridden);
    }
  }

  function renderPhaseCards(stats) {
    const hidePhases = stats.isRestDay;
    if (dom.warmupSection) dom.warmupSection.classList.toggle('is-hidden', hidePhases);
    if (dom.cooldownSection) dom.cooldownSection.classList.toggle('is-hidden', hidePhases);
    if (hidePhases) return;

    const checked = getSessionChecked(selectedISO);
    const wu = getWarmupStats(selectedISO);
    const cd = getCooldownStats(selectedISO);
    const tState = timer.getState();

    // Warm-up card state
    if (dom.warmupSection) {
      dom.warmupSection.classList.toggle('is-complete', wu.isComplete);
      dom.warmupSection.classList.toggle('is-collapsed', warmupCollapsed);
      dom.warmupToggleBtn.setAttribute('aria-expanded', String(!warmupCollapsed));
      dom.warmupCount.textContent = `${wu.done}/${wu.total}`;
      dom.warmupCheckAllBtn.classList.toggle('is-complete', wu.isComplete);
      dom.warmupCheckAllBtn.textContent = wu.isComplete ? 'Done' : 'Check All';

      const wuRows = dom.warmupList.querySelectorAll('.phase-row');
      wuRows.forEach((row) => {
        const itemId = row.getAttribute('data-item-id');
        const isChecked = Boolean(checked[itemId]);
        const isNext =
          !isChecked &&
          stats.completedMoves === 0 &&
          warmupSkippedDateISO !== selectedISO &&
          wu.nextItem &&
          wu.nextItem.id === itemId;

        row.classList.toggle('is-checked', isChecked);
        row.classList.toggle('is-next-up', Boolean(isNext));
        row.classList.toggle('just-checked', justCheckedId === itemId && isChecked);

        const toggle = row.querySelector('.exercise-toggle');
        if (toggle) toggle.setAttribute('aria-checked', String(isChecked));
      });
    }

    // Cool-down card state
    if (dom.cooldownSection) {
      dom.cooldownSection.classList.toggle('is-complete', cd.isComplete);
      dom.cooldownSection.classList.toggle('is-collapsed', cooldownCollapsed);
      dom.cooldownToggleBtn.setAttribute('aria-expanded', String(!cooldownCollapsed));
      dom.cooldownCount.textContent = `${cd.done}/${cd.total}`;
      dom.cooldownCheckAllBtn.classList.toggle('is-complete', cd.isComplete);
      dom.cooldownCheckAllBtn.textContent = cd.isComplete ? 'Done' : 'Check All';

      const cdRows = dom.cooldownList.querySelectorAll('.phase-row');
      cdRows.forEach((row) => {
        const itemId = row.getAttribute('data-item-id');
        const isChecked = Boolean(checked[itemId]);
        const isNext =
          !isChecked &&
          stats.isComplete &&
          cd.nextItem &&
          cd.nextItem.id === itemId;

        row.classList.toggle('is-checked', isChecked);
        row.classList.toggle('is-next-up', Boolean(isNext));
        row.classList.toggle('just-checked', justCheckedId === itemId && isChecked);

        const toggle = row.querySelector('.exercise-toggle');
        if (toggle) toggle.setAttribute('aria-checked', String(isChecked));
      });
    }

    updateActiveTimerButtonHighlights(tState);
  }

  function renderCircuit() {
    const stats = getSessionStats(selectedISO);
    const checked = getSessionChecked(selectedISO);
    const tState = timer.getState();
    const tMeta = tState.meta || {};
    const pct = Math.round(stats.progress * 100);

    renderModifiersStrip(stats);
    renderPhaseCards(stats);

    // Rest Day layout
    if (stats.isRestDay) {
      dom.roundsCompletedCount.textContent = 'REST';
      dom.roundsTotalLabel.textContent = 'RECOVERY DAY';
      dom.movesCompletedLabel.textContent = 'Streak protected';
      dom.overallProgressBar.style.width = '0%';
      dom.sessionCompleteNote.classList.add('is-hidden');
      dom.resetDayBtn.classList.add('is-hidden');
      if (dom.totalsStrip) dom.totalsStrip.classList.add('is-hidden');
      dom.roundsContainer.classList.add('is-hidden');
      dom.roundsContainer.innerHTML = '';
      lastRenderedDateISO = selectedISO;
      justCheckedId = null;
      justCompletedRoundId = null;
      return;
    }

    // Active Training Day layout
    dom.resetDayBtn.classList.remove('is-hidden');
    if (dom.totalsStrip) dom.totalsStrip.classList.remove('is-hidden');
    dom.roundsContainer.classList.remove('is-hidden');

    dom.roundsCompletedCount.textContent = String(stats.completedRounds);
    dom.roundsTotalLabel.textContent = stats.hasFinisher
      ? `/ ${stats.roundCount} ROUNDS + FINISHER`
      : `/ ${stats.roundCount} ROUNDS`;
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

    const activeSectionIndex = stats.allSections.findIndex(
      (s) => !s.exercises.every((ex) => Boolean(checked[ex.id]))
    );
    const nextUpId = stats.nextUnchecked ? stats.nextUnchecked.exercise.id : null;

    dom.roundsContainer.innerHTML = '';

    stats.allSections.forEach((section, idx) => {
      const doneInSection = section.exercises.filter((ex) => Boolean(checked[ex.id])).length;
      const isSectionComplete = doneInSection === section.exercises.length;
      const isActive = idx === activeSectionIndex;

      const cardClasses = ['round-card', 'matte-card'];
      if (shouldStagger) cardClasses.push('stagger-in');
      if (isActive) cardClasses.push('round-card-active');
      else if (isSectionComplete) cardClasses.push('round-card-complete');
      if (section.isFinal && !section.isFinisher) cardClasses.push('is-final');
      if (section.isFinisher) cardClasses.push('is-finisher');
      if (justCompletedRoundId === section.id && isSectionComplete) {
        cardClasses.push('just-completed');
      }

      const card = document.createElement('section');
      card.className = cardClasses.join(' ');
      card.setAttribute('data-section-id', section.id);
      if (shouldStagger) {
        card.style.animationDelay = `${idx * 38}ms`;
      }

      // Section Header
      const header = document.createElement('div');
      header.className = 'round-card-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'round-title-group';

      const titleRow = document.createElement('div');
      titleRow.className = 'round-title-row';

      const h2 = document.createElement('h2');
      h2.className = 'editorial-title round-title';
      h2.textContent = section.title;
      titleRow.appendChild(h2);

      if (section.isFinisher) {
        const badge = document.createElement('span');
        badge.className = 'finisher-badge';
        badge.textContent = 'SAT FINISHER';
        titleRow.appendChild(badge);
      }

      const countEl = document.createElement('span');
      countEl.className = 'round-count tabular-nums';
      countEl.textContent = `${doneInSection}/${section.exercises.length}`;
      titleRow.appendChild(countEl);

      const sub = document.createElement('p');
      sub.className = 'round-subtitle';
      sub.textContent = section.subtitle;

      titleGroup.appendChild(titleRow);
      titleGroup.appendChild(sub);

      const roundBtn = document.createElement('button');
      roundBtn.type = 'button';
      const roundBtnClasses = ['round-complete-btn'];
      if (isSectionComplete) roundBtnClasses.push('is-complete');
      else if (isActive) roundBtnClasses.push('is-active');
      roundBtn.className = roundBtnClasses.join(' ');

      const completeBtnText = section.isFinisher
        ? isSectionComplete
          ? 'Finisher Done'
          : 'Complete Finisher'
        : isSectionComplete
        ? 'Round Complete'
        : 'Complete Round';

      roundBtn.innerHTML = isSectionComplete
        ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg><span>${completeBtnText}</span>`
        : `<span>${completeBtnText}</span>`;

      roundBtn.addEventListener('click', () => {
        toggleWholeSection(section, !isSectionComplete);
      });

      header.appendChild(titleGroup);
      header.appendChild(roundBtn);
      card.appendChild(header);

      // Exercise List
      const ul = document.createElement('ul');
      ul.className = 'exercise-list';

      section.exercises.forEach((ex, exIdx) => {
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
          toggleSingleExercise(section, ex, !isChecked);
        });

        const checkBox = document.createElement('span');
        checkBox.className = 'check-box';
        checkBox.setAttribute('aria-hidden', 'true');
        checkBox.innerHTML =
          '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path class="check-path" d="M3.2 8.4L6.4 11.6L12.8 4.4" /></svg>';

        const textCol = document.createElement('span');
        textCol.className = 'exercise-text-col';

        const info = document.createElement('span');
        info.className = 'exercise-info';

        const numSpan = document.createElement('span');
        numSpan.className = 'exercise-num tabular-nums';
        numSpan.textContent = section.isFinisher ? 'FIN' : `0${exIdx + 1}`;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'exercise-name';
        nameSpan.textContent = ex.name;

        info.appendChild(numSpan);
        info.appendChild(nameSpan);
        textCol.appendChild(info);

        if (ex.cue) {
          const cueWrap = document.createElement('span');
          cueWrap.className = 'exercise-cue-wrap';
          const cueSpan = document.createElement('span');
          cueSpan.className = 'exercise-cue';
          cueSpan.textContent = ex.cue;
          cueWrap.appendChild(cueSpan);
          textCol.appendChild(cueWrap);
        }

        if (ex.isSidePlank) {
          const pillsWrap = document.createElement('span');
          pillsWrap.className = 'side-plank-pills';
          pillsWrap.setAttribute('data-exercise-id', ex.id);

          const leftPill = document.createElement('span');
          leftPill.className = 'side-pill';
          leftPill.setAttribute('data-side', 'left');
          leftPill.innerHTML = '<span class="side-pill-dot" aria-hidden="true"></span><span>Left 0:30</span>';

          const rightPill = document.createElement('span');
          rightPill.className = 'side-pill';
          rightPill.setAttribute('data-side', 'right');
          rightPill.innerHTML = '<span class="side-pill-dot" aria-hidden="true"></span><span>Right 0:30</span>';

          pillsWrap.appendChild(leftPill);
          pillsWrap.appendChild(rightPill);
          applySidePillState(pillsWrap, ex.id, isChecked, tState);
          textCol.appendChild(pillsWrap);
        }

        toggleBtn.appendChild(checkBox);
        toggleBtn.appendChild(textCol);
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
            `<span>${ex.buttonLabel || `Start ${ex.metric}`}</span>`;

          startPlankBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            launchExercisePlankTimer(section, ex, true);
          });

          rightWrap.appendChild(startPlankBtn);
        } else {
          const metricSpan = document.createElement('span');
          metricSpan.className =
            'exercise-metric tabular-nums' + (ex.isModified ? ' is-modified' : '');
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
    justCompletedRoundId = null;
  }

  function updateNextUpBar() {
    const tState = timer.getState();
    const meta = tState.meta || {};
    const stats = getSessionStats(selectedISO);
    const wu = getWarmupStats(selectedISO);
    const cd = getCooldownStats(selectedISO);

    // Hide on History view unless a timer is actively running
    const hideBar = activeView !== 'circuit' && !tState.running;
    dom.nextUpBar.classList.toggle('is-hidden', hideBar);
    if (hideBar) return;

    // 1. Active Rest Timer
    if (tState.running && meta.kind === 'rest') {
      dom.nextUpBar.setAttribute('data-bar-state', 'rest');
      dom.nextUpEyebrow.textContent = `REST BREAK · ${formatMMSS(tState.remainingSeconds)}`;
      if (stats.nextUnchecked) {
        const secLabel = stats.nextUnchecked.round.isFinisher
          ? 'Finisher'
          : `R${stats.nextUnchecked.round.number}`;
        dom.nextUpTitle.textContent = `Up next: ${secLabel} · ${stats.nextUnchecked.exercise.name}`;
      } else {
        dom.nextUpTitle.textContent = 'Recover before your next set';
      }
      dom.nextUpSecondaryBtn.textContent = 'Skip Rest';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Pause';
      return;
    }

    // 2. Active Stretch Timer
    if (tState.running && meta.kind === 'stretch') {
      dom.nextUpBar.setAttribute('data-bar-state', 'stretch');
      dom.nextUpEyebrow.textContent = `STRETCH · ${formatMMSS(tState.remainingSeconds)}`;
      dom.nextUpTitle.textContent = meta.label || 'Cool-Down Stretch';
      dom.nextUpSecondaryBtn.textContent = 'Reset';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Pause';
      return;
    }

    // 3. Active Plank or Side-Switch Timer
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

    // 4. Un-overridden Rest Day
    if (stats.isRestDay) {
      dom.nextUpBar.setAttribute('data-bar-state', 'rest-day');
      dom.nextUpEyebrow.textContent = 'REST DAY · STREAK PROTECTED';
      dom.nextUpTitle.textContent = 'Scheduled recovery — or train optional';
      dom.nextUpSecondaryBtn.textContent = 'Quick (2R)';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Train Normal (3R)';
      return;
    }

    // 5. Rest Prompt Offered After Completing a Round
    if (restPromptState && restPromptState.dateISO === selectedISO) {
      const restFormatted = formatMSS(appState.settings.restSeconds);
      dom.nextUpBar.setAttribute('data-bar-state', 'rest');
      dom.nextUpEyebrow.textContent = `ROUND ${restPromptState.roundNumber} COMPLETE`;
      dom.nextUpTitle.textContent = `Take a ${restFormatted} rest break?`;
      dom.nextUpSecondaryBtn.textContent = 'Skip';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = `Start ${restFormatted} Rest`;
      return;
    }

    // 6. Warm-Up Phase (guided before core moves begin, skippable anytime)
    if (
      stats.completedMoves === 0 &&
      !wu.isComplete &&
      wu.nextItem &&
      warmupSkippedDateISO !== selectedISO
    ) {
      dom.nextUpBar.setAttribute('data-bar-state', 'move');
      dom.nextUpEyebrow.textContent = `WARM-UP · ${wu.done + 1} OF ${wu.total}`;
      dom.nextUpTitle.textContent = `${wu.nextItem.name} · ${wu.nextItem.metric}`;
      dom.nextUpSecondaryBtn.textContent = 'Skip Warm-Up';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Mark Done';
      return;
    }

    // 7. Next Unchecked Core Move / Weekend Finisher
    if (stats.nextUnchecked) {
      const { round, exercise } = stats.nextUnchecked;
      dom.nextUpBar.setAttribute('data-bar-state', 'move');
      dom.nextUpEyebrow.textContent = round.isFinisher
        ? 'FINISHER · SIDE PLANK'
        : `NEXT UP · ROUND ${round.number}${round.isFinal ? ' (FINAL)' : ''}`;
      dom.nextUpTitle.textContent = `${exercise.name} · ${exercise.metric}`;

      if (exercise.timerSeconds) {
        dom.nextUpSecondaryBtn.textContent = 'Mark Done';
        dom.nextUpSecondaryBtn.classList.remove('is-hidden');
        dom.nextUpCtaText.textContent = exercise.buttonLabel || `Start ${exercise.metric}`;
      } else {
        dom.nextUpSecondaryBtn.classList.add('is-hidden');
        dom.nextUpCtaText.textContent = 'Mark Done';
      }
      return;
    }

    // 8. Cool-Down Phase (after Core Circuit hits 100%)
    if (stats.isComplete && !cd.isComplete && cd.nextItem) {
      dom.nextUpBar.setAttribute('data-bar-state', 'cooldown');
      dom.nextUpEyebrow.textContent = `COOL-DOWN · ${cd.done + 1} OF ${cd.total}`;
      dom.nextUpTitle.textContent = `${cd.nextItem.name} · 0:30`;
      dom.nextUpSecondaryBtn.textContent = 'Mark Done';
      dom.nextUpSecondaryBtn.classList.remove('is-hidden');
      dom.nextUpCtaText.textContent = 'Start 0:30';
      return;
    }

    // 9. Everything Complete
    dom.nextUpBar.setAttribute('data-bar-state', 'complete');
    dom.nextUpEyebrow.textContent = 'SESSION COMPLETE';
    dom.nextUpTitle.textContent = `${stats.roundCount} Rounds${
      stats.hasFinisher ? ' + Finisher' : ''
    } · ${stats.totalMoves} Moves Logged`;
    dom.nextUpSecondaryBtn.classList.add('is-hidden');
    dom.nextUpCtaText.textContent = 'View History';
  }

  function computeTimelineStartMonday() {
    const selectedMonday = getMondayOfWeekISO(selectedISO);
    const diffFromPlanStart = diffDaysISO(selectedMonday, PLAN_START_ISO);

    if (diffFromPlanStart < 0) {
      return selectedMonday;
    }
    if (diffFromPlanStart <= 7) {
      return PLAN_START_ISO;
    }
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

    // 28-day Mon-Sun aligned grid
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
      else if (stats.isRestDay) classes.push('is-rest-day');

      if (stats.scheduledType === 'weekend') classes.push('is-weekend');
      if (isSelected) classes.push('is-selected');
      if (isPreStart) classes.push('is-prestart');

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = classes.join(' ');
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('data-date-iso', iso);

      const typeLabel = stats.isRestDay
        ? 'Rest Day (streak protected)'
        : stats.isWeekendHeavy
        ? '5 rounds + finisher'
        : `${stats.roundCount} rounds`;

      const statusLabel = stats.isRestDay
        ? 'Recovery'
        : stats.isComplete
        ? 'Complete'
        : stats.completedMoves > 0
        ? `${stats.completedMoves} of ${stats.totalMoves} moves`
        : 'Not started';

      cell.setAttribute(
        'aria-label',
        `${formatDisplayDate(iso)}, ${typeLabel}, ${statusLabel}`
      );

      const monthSpan = document.createElement('span');
      monthSpan.className = 'timeline-cell-month';
      monthSpan.textContent = formatShortMonth(iso);

      const daySpan = document.createElement('span');
      daySpan.className = 'timeline-cell-day tabular-nums';
      daySpan.textContent = String(dt.getDate());

      const tagSpan = document.createElement('span');
      tagSpan.className = 'timeline-cell-tag tabular-nums';
      tagSpan.textContent = isToday
        ? 'TODAY'
        : stats.isRestDay
        ? 'REST'
        : stats.isWeekendHeavy
        ? '5R'
        : stats.isQuick
        ? '2R'
        : '3R';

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
  // 10. CHECKLIST MUTATION ACTIONS (CORE, WARM-UP, COOL-DOWN + UNDO TOAST)
  // =========================================================================
  function toggleSingleExercise(section, exercise, nextChecked) {
    const targetISO = selectedISO;
    const prevSnapshot = cloneSessionSnapshot(targetISO);
    const wasDayComplete = getSessionStats(targetISO).isComplete;
    const wasSectionDone = isSectionCompleteForDate(targetISO, section.id);

    setExerciseChecked(targetISO, exercise.id, nextChecked);

    if (nextChecked) {
      justCheckedId = exercise.id;
      audio.unlock();

      const isNowSectionDone = isSectionCompleteForDate(targetISO, section.id);
      if (!wasSectionDone && isNowSectionDone) {
        justCompletedRoundId = section.id;
      }

      const celebrated = triggerCelebrationIfJustCompleted(targetISO, wasDayComplete);
      if (!celebrated) {
        audio.playCheck();
        bloom.pulse(isNowSectionDone && !wasSectionDone ? 0.9 : 0.55);
      }

      maybeOfferRestPrompt(
        targetISO,
        section.id,
        section.isFinisher ? null : section.number,
        wasSectionDone
      );
    } else {
      restPromptState = null;
      const whereLabel = section.isFinisher ? 'Finisher' : `Round ${section.number}`;
      showUndoToast(`Unchecked ${exercise.name} (${whereLabel})`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function toggleWholeSection(section, markComplete) {
    const targetISO = selectedISO;
    const prevSnapshot = cloneSessionSnapshot(targetISO);
    const wasDayComplete = getSessionStats(targetISO).isComplete;
    const wasSectionDone = isSectionCompleteForDate(targetISO, section.id);

    section.exercises.forEach((ex) => {
      setExerciseChecked(targetISO, ex.id, markComplete);
    });

    const sectionName = section.isFinisher ? 'Side Plank Finisher' : `Round ${section.number}`;

    if (markComplete) {
      justCompletedRoundId = section.id;
      audio.unlock();
      const celebrated = triggerCelebrationIfJustCompleted(targetISO, wasDayComplete);
      if (!celebrated) {
        audio.playCheck();
        bloom.pulse(0.95);
      }
      maybeOfferRestPrompt(
        targetISO,
        section.id,
        section.isFinisher ? null : section.number,
        wasSectionDone
      );
      showUndoToast(`Completed ${sectionName}`, () => {
        restPromptState = null;
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    } else {
      restPromptState = null;
      showUndoToast(`Cleared ${sectionName}`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function togglePhaseItem(phase, itemId) {
    const targetISO = selectedISO;
    const checked = getSessionChecked(targetISO);
    const nextChecked = !checked[itemId];
    const prevSnapshot = cloneSessionSnapshot(targetISO);

    setExerciseChecked(targetISO, itemId, nextChecked);

    if (nextChecked) {
      justCheckedId = itemId;
      audio.unlock();
      audio.playCheck();
      bloom.pulse(0.42);
    } else {
      const list = phase === 'warmup' ? WARMUP_ITEMS : COOLDOWN_ITEMS;
      const found = list.find((i) => i.id === itemId);
      showUndoToast(`Unchecked ${found ? found.name : 'item'}`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function toggleAllPhaseItems(phase) {
    const targetISO = selectedISO;
    const items = phase === 'warmup' ? WARMUP_ITEMS : COOLDOWN_ITEMS;
    const phaseStats = phase === 'warmup' ? getWarmupStats(targetISO) : getCooldownStats(targetISO);
    const markComplete = !phaseStats.isComplete;
    const prevSnapshot = cloneSessionSnapshot(targetISO);

    items.forEach((item) => {
      setExerciseChecked(targetISO, item.id, markComplete);
    });

    const label = phase === 'warmup' ? 'Warm-Up' : 'Cool-Down';
    if (markComplete) {
      audio.unlock();
      audio.playCheck();
      bloom.pulse(0.6);
      showUndoToast(`Completed ${label} (${items.length}/${items.length})`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    } else {
      showUndoToast(`Cleared ${label}`, () => {
        restoreSessionSnapshot(targetISO, prevSnapshot);
        renderAll();
      });
    }

    renderAll();
  }

  function completeNextUpMoveDirect() {
    const stats = getSessionStats(selectedISO);
    if (stats.isRestDay) return false;

    const wu = getWarmupStats(selectedISO);
    if (
      stats.completedMoves === 0 &&
      !wu.isComplete &&
      wu.nextItem &&
      warmupSkippedDateISO !== selectedISO
    ) {
      togglePhaseItem('warmup', wu.nextItem.id);
      return true;
    }

    if (stats.nextUnchecked) {
      toggleSingleExercise(stats.nextUnchecked.round, stats.nextUnchecked.exercise, true);
      return true;
    }

    const cd = getCooldownStats(selectedISO);
    if (stats.isComplete && !cd.isComplete && cd.nextItem) {
      togglePhaseItem('cooldown', cd.nextItem.id);
      return true;
    }

    return false;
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
    cancelResetConfirm();

    const tState = timer.getState();
    if (!tState.running && tState.remainingSeconds === tState.totalSeconds) {
      configureIdleDefaultTimerForDate(selectedISO);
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
        version: 4,
        exportedAt: toLocalISO(new Date()),
        settings: Object.assign({}, appState.settings, { muted: audio.isMuted() }),
        dayModifiers: appState.dayModifiers,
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
    } catch (_) {
      showBackupStatus('Invalid JSON file. Please choose a valid Daily Circuit backup.', true);
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      showBackupStatus('Backup format unrecognized. Expected a JSON object.', true);
      return;
    }

    let importedSessions = null;
    let importedNotes = null;
    let importedModifiers = null;
    let importedSettings = null;

    if (parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions)) {
      importedSessions = sanitizeSessionsMap(parsed.sessions);
      importedNotes = parsed.notes ? sanitizeNotesMap(parsed.notes) : {};
      importedModifiers = parsed.dayModifiers ? sanitizeDayModifiersMap(parsed.dayModifiers) : {};
      importedSettings = parsed.settings
        ? sanitizeSettings(parsed.settings, Number(parsed.version) === 3)
        : null;
    } else {
      const keys = Object.keys(parsed);
      const looksLikeV2 = keys.length === 0 || keys.some((k) => ISO_DATE_RE.test(k));
      if (!looksLikeV2) {
        showBackupStatus('JSON does not contain valid Daily Circuit workout data.', true);
        return;
      }
      importedSessions = sanitizeSessionsMap(parsed);
      importedNotes = Object.assign({}, appState.notes);
      importedModifiers = Object.assign({}, appState.dayModifiers);
    }

    appState.sessions = importedSessions;
    appState.notes = importedNotes;
    appState.dayModifiers = importedModifiers;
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

  // Rest Day Override Actions
  if (dom.restTrainNormalBtn) {
    dom.restTrainNormalBtn.addEventListener('click', () => {
      updateDayModifiers(selectedISO, { restOverride: 'normal', shortTime: false });
      if (!timer.getState().running) {
        configureIdleDefaultTimerForDate(selectedISO);
      }
      audio.unlock();
      bloom.pulse(0.6);
      renderAll();
    });
  }

  if (dom.restTrainQuickBtn) {
    dom.restTrainQuickBtn.addEventListener('click', () => {
      updateDayModifiers(selectedISO, { restOverride: 'quick', shortTime: true });
      if (!timer.getState().running) {
        configureIdleDefaultTimerForDate(selectedISO);
      }
      audio.unlock();
      bloom.pulse(0.6);
      renderAll();
    });
  }

  if (dom.restReturnBtn) {
    dom.restReturnBtn.addEventListener('click', () => {
      updateDayModifiers(selectedISO, { restOverride: null, shortTime: false });
      restPromptState = null;
      if (!timer.getState().running) {
        configureIdleDefaultTimerForDate(selectedISO);
      }
      renderAll();
    });
  }

  // Session Modifiers Strip
  if (dom.modSoreLegsBtn) {
    dom.modSoreLegsBtn.addEventListener('click', () => {
      const current = getDayModifiers(selectedISO);
      updateDayModifiers(selectedISO, { soreLegs: !current.soreLegs });
      renderAll();
    });
  }

  if (dom.modShortTimeBtn) {
    dom.modShortTimeBtn.addEventListener('click', () => {
      const stats = getSessionStats(selectedISO);
      updateDayModifiers(selectedISO, { shortTime: !stats.isQuick });
      restPromptState = null;
      renderAll();
    });
  }

  if (dom.modFormCuesBtn) {
    dom.modFormCuesBtn.addEventListener('click', () => {
      appState.settings.showFormCues = !appState.settings.showFormCues;
      persistAppState(appState);
      renderModifiersStrip(getSessionStats(selectedISO));
    });
  }

  // Warm-Up & Cool-Down Collapsible Headers, Check All & Row Actions
  if (dom.warmupToggleBtn) {
    dom.warmupToggleBtn.addEventListener('click', () => {
      warmupCollapsed = !warmupCollapsed;
      renderPhaseCards(getSessionStats(selectedISO));
    });
  }

  if (dom.warmupCheckAllBtn) {
    dom.warmupCheckAllBtn.addEventListener('click', () => {
      toggleAllPhaseItems('warmup');
    });
  }

  if (dom.warmupList) {
    dom.warmupList.addEventListener('click', (e) => {
      const toggle = e.target.closest('.exercise-toggle');
      if (!toggle) return;
      const row = toggle.closest('.phase-row');
      if (!row) return;
      const itemId = row.getAttribute('data-item-id');
      if (itemId) togglePhaseItem('warmup', itemId);
    });
  }

  if (dom.cooldownToggleBtn) {
    dom.cooldownToggleBtn.addEventListener('click', () => {
      cooldownCollapsed = !cooldownCollapsed;
      renderPhaseCards(getSessionStats(selectedISO));
    });
  }

  if (dom.cooldownCheckAllBtn) {
    dom.cooldownCheckAllBtn.addEventListener('click', () => {
      toggleAllPhaseItems('cooldown');
    });
  }

  if (dom.cooldownList) {
    dom.cooldownList.addEventListener('click', (e) => {
      const stretchBtn = e.target.closest('.stretch-timer-btn');
      if (stretchBtn) {
        e.stopPropagation();
        const stretchId = stretchBtn.getAttribute('data-stretch-id');
        const found = COOLDOWN_ITEMS.find((c) => c.id === stretchId);
        if (found) {
          audio.unlock();
          launchStretchTimer(found, true);
        }
        return;
      }

      const toggle = e.target.closest('.exercise-toggle');
      if (!toggle) return;
      const row = toggle.closest('.phase-row');
      if (!row) return;
      const itemId = row.getAttribute('data-item-id');
      if (itemId) togglePhaseItem('cooldown', itemId);
    });
  }

  // Timer Controls
  dom.timerToggleBtn.addEventListener('click', () => {
    audio.unlock();
    timer.toggle();
  });

  dom.timerResetBtn.addEventListener('click', () => {
    timer.reset();
  });

  dom.timerAdd15Btn.addEventListener('click', () => {
    timer.addSeconds(15);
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
      restPromptState = null;

      if (preset === 'rest') {
        startRestTimer(false);
        return;
      }

      const secs = Number(preset);
      const isSide = secs === 30;
      timer.configure(
        secs,
        makeTimerMeta({
          kind: 'plank',
          dateISO: selectedISO,
          sectionId: null,
          roundNumber: null,
          exerciseId: null,
          stretchId: null,
          label: isSide ? 'Side Plank · Left (0:30 → 5s → Right)' : 'Front Plank · 1:00',
          isSidePlank: isSide,
          sidePhase: isSide ? 'left' : null,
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
    const checkedKeys = Object.keys(getSessionChecked(selectedISO));
    if (checkedKeys.length === 0) {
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
      warmupSkippedDateISO = null;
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

    if (tState.running) {
      timer.pause();
      return;
    }

    const stats = getSessionStats(selectedISO);

    // Rest Day CTA -> Train Normal (3R)
    if (stats.isRestDay) {
      updateDayModifiers(selectedISO, { restOverride: 'normal', shortTime: false });
      configureIdleDefaultTimerForDate(selectedISO);
      audio.unlock();
      bloom.pulse(0.6);
      renderAll();
      return;
    }

    if (restPromptState && restPromptState.dateISO === selectedISO) {
      audio.unlock();
      startRestTimer(true);
      return;
    }

    const wu = getWarmupStats(selectedISO);
    if (
      stats.completedMoves === 0 &&
      !wu.isComplete &&
      wu.nextItem &&
      warmupSkippedDateISO !== selectedISO
    ) {
      togglePhaseItem('warmup', wu.nextItem.id);
      return;
    }

    if (stats.nextUnchecked) {
      const { round, exercise } = stats.nextUnchecked;
      if (exercise.timerSeconds) {
        audio.unlock();
        launchExercisePlankTimer(round, exercise, true);
      } else {
        toggleSingleExercise(round, exercise, true);
      }
      return;
    }

    const cd = getCooldownStats(selectedISO);
    if (stats.isComplete && !cd.isComplete && cd.nextItem) {
      audio.unlock();
      launchStretchTimer(cd.nextItem, true);
      return;
    }

    switchView('history');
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
        configureIdleDefaultTimerForDate(selectedISO);
      } else {
        timer.reset();
      }
      return;
    }

    const stats = getSessionStats(selectedISO);

    // Rest Day Secondary -> Quick Session (2R)
    if (stats.isRestDay) {
      updateDayModifiers(selectedISO, { restOverride: 'quick', shortTime: true });
      configureIdleDefaultTimerForDate(selectedISO);
      audio.unlock();
      bloom.pulse(0.6);
      renderAll();
      return;
    }

    if (restPromptState && restPromptState.dateISO === selectedISO) {
      restPromptState = null;
      updateTimerUI();
      updateNextUpBar();
      return;
    }

    const wu = getWarmupStats(selectedISO);
    if (
      stats.completedMoves === 0 &&
      !wu.isComplete &&
      wu.nextItem &&
      warmupSkippedDateISO !== selectedISO
    ) {
      warmupSkippedDateISO = selectedISO;
      renderPhaseCards(stats);
      updateNextUpBar();
      return;
    }

    // Direct mark done for plank move or cool-down stretch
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
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.closest &&
        (activeEl.closest('.app-header') ||
          activeEl.closest('.timer-card') ||
          activeEl.closest('.toast') ||
          activeEl.closest('.rest-day-card') ||
          activeEl.closest('.modifiers-strip'))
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
    configureIdleDefaultTimerForDate(selectedISO);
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
