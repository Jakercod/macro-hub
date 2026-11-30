/* MacroHub — Athlete Lean-Bulk Engine, EWMA Adaptive TDEE, Meal Timing, Zepp Sleep Sync & Nutrient Audit */
(function () {
  'use strict';

  const DB = window.MacroDB;
  const API = window.MacroAPIs;
  const STORAGE_KEY = 'macroHub_v2'; // Preserves full backwards compatibility with existing v2 data

  const LOG_SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  const SLOT_KEY_MAP = {
    breakfast: 'Breakfast',
    lunch: 'Lunch',
    dinner: 'Dinner',
    snacks: 'Snacks'
  };

  const GOAL_LABELS = {
    lean_bulk: 'Lean Bulk',
    steady_bulk: 'Steady Bulk',
    maintain: 'Maintain',
    cut: 'Fat Loss'
  };

  const OIL_ADJUST = [
    { label: 'None', kcal: 0, fat: 0, satFat: 0 },
    { label: '1 tsp oil/butter', kcal: 40, fat: 4.5, satFat: 0.7 },
    { label: '1 tbsp oil/butter', kcal: 120, fat: 13.5, satFat: 2.0 },
    { label: 'Heavy oil/butter', kcal: 200, fat: 22.5, satFat: 3.5 }
  ];

  const SAUCE_ADJUST = [
    { label: 'None', kcal: 0, carbs: 0, fat: 0, salt: 0 },
    { label: 'Light sauce', kcal: 35, carbs: 6, fat: 1, salt: 0.6 },
    { label: 'Creamy sauce/mayo', kcal: 110, carbs: 3, fat: 11, salt: 0.7 }
  ];

  // ==================== CORE UTILITIES ====================
  const uid = () => 'id_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const round0 = (n) => Math.round(Number(n) || 0);
  const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getLocalDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getCurrentHHMM(d = new Date()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function parseLocalDate(ds) {
    const [y, m, d] = ds.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function shiftDate(ds, delta) {
    const d = parseLocalDate(ds);
    d.setDate(d.getDate() + delta);
    return getLocalDateStr(d);
  }

  function formatDateHuman(ds) {
    return parseLocalDate(ds).toLocaleDateString('en-GB', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });
  }

  function getWeekdayKey(ds) {
    return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][parseLocalDate(ds).getDay()];
  }

  function parseTimeToMins(hhmm) {
    const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) return null;
    return h * 60 + min;
  }

  function formatMinsAsHHMM(mins) {
    const wrapped = ((Math.round(mins) % 1440) + 1440) % 1440;
    const h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function formatDurationHM(mins) {
    if (mins === null || mins === undefined || !Number.isFinite(mins)) return '—';
    const clamped = Math.max(0, Math.round(mins));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }

  function normalizeSlotName(rawSlot) {
    if (!rawSlot) return null;
    const key = String(rawSlot).trim().toLowerCase();
    return SLOT_KEY_MAP[key] || null;
  }

  function inferSlotFromTime(hhmm) {
    const mins = parseTimeToMins(hhmm);
    if (mins === null) return 'Snacks';
    if (mins < 11 * 60) return 'Breakfast';
    if (mins < 15 * 60 + 30) return 'Lunch';
    if (mins < 20 * 60 + 30) return 'Dinner';
    return 'Snacks';
  }

  // Non-mutating read helper for legacy entries lacking timeEaten or slot
  function resolveEntryMeta(entry) {
    let timeEaten = entry && typeof entry.timeEaten === 'string' && parseTimeToMins(entry.timeEaten) !== null
      ? entry.timeEaten
      : '';
    if (!timeEaten) {
      if (entry && entry.ts && Number.isFinite(Number(entry.ts))) {
        timeEaten = getCurrentHHMM(new Date(Number(entry.ts)));
      } else {
        timeEaten = '12:00';
      }
    }
    const slot = normalizeSlotName(entry && entry.slot) || inferSlotFromTime(timeEaten);
    return { slot, timeEaten };
  }

  function addMicros(a, b, mult = 1) {
    const out = DB.emptyMicros();
    DB.MICRO_KEYS.forEach(k => {
      out[k] = round2((Number(a && a[k]) || 0) + (Number(b && b[k]) || 0) * mult);
    });
    return out;
  }

  function scaleMicros(m, mult) {
    const out = DB.emptyMicros();
    DB.MICRO_KEYS.forEach(k => {
      out[k] = round2((Number(m && m[k]) || 0) * mult);
    });
    return out;
  }

  // ==================== PURE ANALYTICAL HELPERS ====================

  /**
   * Computes EWMA trend weights (alpha = 0.25) with ±1.5% single-day spike dampening.
   * @param {Array<{date: string, idx: number, kg: number}>} weighIns Chronological weigh-ins
   * @param {number} alpha Smoothing factor (default 0.25)
   */
  function computeEwmaWeights(weighIns, alpha = 0.25) {
    if (!Array.isArray(weighIns) || weighIns.length === 0) return [];
    const sorted = weighIns
      .filter(w => w && Number(w.kg) > 0)
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date));

    const out = [];
    let prevEwma = null;

    for (const w of sorted) {
      const rawKg = Number(w.kg);
      let dampenedKg = rawKg;
      let wasDampened = false;

      if (prevEwma !== null) {
        const maxDelta = prevEwma * 0.015; // ±1.5% water-spike cap
        const delta = rawKg - prevEwma;
        if (Math.abs(delta) > maxDelta) {
          dampenedKg = prevEwma + Math.sign(delta) * maxDelta;
          wasDampened = true;
        }
        prevEwma = alpha * dampenedKg + (1 - alpha) * prevEwma;
      } else {
        prevEwma = rawKg;
      }

      out.push({
        date: w.date,
        idx: w.idx,
        rawKg: round2(rawKg),
        dampenedKg: round2(dampenedKg),
        ewma: round2(prevEwma),
        wasDampened
      });
    }
    return out;
  }

  /**
   * Computes sleep duration in hours from HH:MM bedtime and wakeTime, handling midnight rollover.
   */
  function computeSleepHours(bedtime, wakeTime) {
    const bed = parseTimeToMins(bedtime);
    const wake = parseTimeToMins(wakeTime);
    if (bed === null || wake === null) return null;
    let diff = wake - bed;
    if (diff <= 0) diff += 1440;
    return round2(diff / 60);
  }

  /**
   * Groups meals within 30 mins into eating occasions, finds the latest >= 400 kcal occasion,
   * and returns the gap to that night's bedtime (flagging < 2.0 hrs).
   */
  function computeMealBedtimeGap(entries, bedtime) {
    const bedMins = parseTimeToMins(bedtime);
    if (bedMins === null || !Array.isArray(entries) || entries.length === 0) return null;

    // Normalize post-midnight times (00:00–05:59) onto the same evening timeline (+1440)
    const bedNorm = bedMins < 6 * 60 ? bedMins + 1440 : bedMins;

    const normalizedEntries = entries
      .map(e => {
        const { timeEaten } = resolveEntryMeta(e);
        const mins = parseTimeToMins(timeEaten);
        if (mins === null) return null;
        // Treat 00:00–03:59 meal entries as post-midnight snacks if bedtime is late/post-midnight
        const normMins = (mins < 4 * 60 && bedMins < 6 * 60) ? mins + 1440 : mins;
        return { kcal: Number(e.kcal) || 0, mins: normMins, rawTime: timeEaten };
      })
      .filter(Boolean)
      .sort((a, b) => a.mins - b.mins);

    if (normalizedEntries.length === 0) return null;

    // Cluster entries within <= 30 min of previous item into single eating occasions
    const occasions = [];
    for (const item of normalizedEntries) {
      const prev = occasions[occasions.length - 1];
      if (prev && (item.mins - prev.endMins) <= 30) {
        prev.endMins = item.mins;
        prev.endTime = item.rawTime;
        prev.kcal += item.kcal;
      } else {
        occasions.push({
          startMins: item.mins,
          endMins: item.mins,
          endTime: item.rawTime,
          kcal: item.kcal
        });
      }
    }

    const bigOccasions = occasions.filter(o => o.kcal >= 400);
    if (bigOccasions.length === 0) return null;

    const latest = bigOccasions[bigOccasions.length - 1];
    const gapMins = Math.max(0, bedNorm - latest.endMins);
    return {
      gapMins,
      gapHrs: round2(gapMins / 60),
      occasionKcal: round0(latest.kcal),
      occasionTime: latest.endTime,
      bedtime,
      isShort: gapMins < 120
    };
  }

  /**
   * Computes min-max wakeTime spread (minutes) across provided check-in records.
   * Flags > 45 min as social jet lag.
   */
  function computeWakeDrift(checkinsList) {
    const minsArr = (checkinsList || [])
      .map(c => parseTimeToMins(c && c.wakeTime))
      .filter(m => m !== null);

    if (minsArr.length < 2) {
      return { count: minsArr.length, spreadMins: null, minTime: null, maxTime: null, isJetLag: false };
    }

    const minM = Math.min(...minsArr);
    const maxM = Math.max(...minsArr);
    const spreadMins = maxM - minM;
    return {
      count: minsArr.length,
      spreadMins,
      minTime: formatMinsAsHHMM(minM),
      maxTime: formatMinsAsHHMM(maxM),
      isJetLag: spreadMins > 45
    };
  }

  // ==================== MEAL & NUTRITION HELPERS ====================
  function mealPerServing(meal) {
    const servings = Math.max(1, Number(meal.servings) || 1);
    if (Array.isArray(meal.ingredients) && meal.ingredients.length > 0) {
      let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0;
      let micros = DB.emptyMicros();
      meal.ingredients.forEach(ing => {
        kcal += Number(ing.kcal) || 0;
        protein += Number(ing.protein) || 0;
        carbs += Number(ing.carbs) || 0;
        fat += Number(ing.fat) || 0;
        fiber += Number(ing.fiber) || 0;
        micros = addMicros(micros, DB.resolveIngredientMicros(ing), 1);
      });
      return {
        kcal: round0(kcal / servings),
        protein: round1(protein / servings),
        carbs: round1(carbs / servings),
        fat: round1(fat / servings),
        fiber: round1(fiber / servings),
        micros: scaleMicros(micros, 1 / servings)
      };
    }
    const baseMicros = meal.micros || DB.resolveIngredientMicros({ name: meal.name, qty: 1, unit: 'serving' });
    return {
      kcal: round0(meal.kcal),
      protein: round1(meal.protein),
      carbs: round1(meal.carbs),
      fat: round1(meal.fat),
      fiber: round1(meal.fiber),
      micros: scaleMicros(baseMicros, 1)
    };
  }

  function scaleNutrition(n, mult) {
    return {
      kcal: round0((Number(n.kcal) || 0) * mult),
      protein: round1((Number(n.protein) || 0) * mult),
      carbs: round1((Number(n.carbs) || 0) * mult),
      fat: round1((Number(n.fat) || 0) * mult),
      fiber: round1((Number(n.fiber) || 0) * mult),
      micros: scaleMicros(n.micros || DB.emptyMicros(), mult)
    };
  }

  async function copyClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try { await navigator.clipboard.writeText(text); return true; } catch (_) {}
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
    return ok;
  }

  // ==================== STATE & BACKWARDS-COMPATIBLE PERSISTENCE ====================
  function loadState() {
    const def = DB.getDefaultStarterState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('macroHub_v1');
      if (!raw) return def;
      const p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return def;
      return {
        version: 3,
        theme: p.theme === 'light' ? 'light' : 'dark',
        profile: { ...def.profile, ...(p.profile || {}) },
        crockery: { ...def.crockery, ...(p.crockery || {}) },
        supplements: { ...def.supplements, ...(p.supplements || {}) },
        tdeeResetDate: typeof p.tdeeResetDate === 'string' && p.tdeeResetDate ? p.tdeeResetDate : null,
        ai: { ...def.ai, ...(p.ai || {}) },
        targets: { ...def.targets, ...(p.targets || {}) },
        meals: Array.isArray(p.meals) && p.meals.length ? p.meals : def.meals,
        logs: p.logs && typeof p.logs === 'object' ? p.logs : {},
        checkins: p.checkins && typeof p.checkins === 'object' ? p.checkins : {},
        weekPlan: p.weekPlan && typeof p.weekPlan === 'object' ? p.weekPlan : def.weekPlan,
        weekTemplates: Array.isArray(p.weekTemplates) ? p.weekTemplates : def.weekTemplates,
        shoppingChecked: p.shoppingChecked && typeof p.shoppingChecked === 'object' ? p.shoppingChecked : {}
      };
    } catch (_) {
      return def;
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      showToast('Storage warning: browser localStorage is full');
    }
  }

  const ui = {
    activeTab: 'today',
    activeDate: getLocalDateStr(),
    quickMult: 1,
    quickFilter: 'all',
    foodsSub: 'meals',
    lookupSource: 'cofid',
    lookupResults: [],
    lookupAbort: null,
    lookupTimer: null,
    weekSub: 'planner',
    hideCheckedShop: false,
    insightsSub: 'audit',
    insightsRange: 7,
    historyDate: getLocalDateStr(),
    assignTarget: { day: 'mon', slot: 'breakfast', mult: 1 },
    captureMode: 'photo',
    snapMainB64: '',
    snapSideB64: '',
    snapItemsData: [],
    oilIdx: 0,
    sauceIdx: 0,
    ocrB64: '',
    ocrParsed: null,
    barcodeFound: null,
    zeppShotB64: '',
    lastCoachResult: null,
    showSnacksWhenHit: false,
    toastTimer: null,
    undoFn: null
  };

  // ==================== TOAST & MODALS ====================
  function showToast(msg, undoFn = null) {
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = msg;
    ui.undoFn = undoFn;
    document.getElementById('toastUndo').style.display = undoFn ? 'inline-flex' : 'none';
    toast.classList.add('show');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      ui.undoFn = null;
    }, undoFn ? 4500 : 2800);
  }

  function openModal(id) {
  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
  document.getElementById(id).classList.add('open');
}

function closeAllModals() {
  document.documentElement.classList.remove('modal-open');
  document.body.classList.remove('modal-open');
  API.BarcodeScanner.stop();
  const stage = document.getElementById('barcodeStage');
  if (stage) stage.style.display = 'none';
  const stopBtn = document.getElementById('btnStopBarcodeCam');
  if (stopBtn) stopBtn.style.display = 'none';
  document.querySelectorAll('.modal-backdrop.open').forEach(el => el.classList.remove('open'));
}

  // ==================== LOGGING & CHECK-IN HELPERS ====================
  function getDayLog(ds) {
    return Array.isArray(state.logs[ds]) ? state.logs[ds] : [];
  }

  function getDayCheckin(ds) {
    return (state.checkins && state.checkins[ds]) ? state.checkins[ds] : {};
  }

  function getCheckinSleepHrs(ci) {
    if (!ci) return null;
    const calc = computeSleepHours(ci.bedtime, ci.wakeTime);
    if (calc !== null) return calc;
    return Number(ci.sleepHrs) > 0 ? round2(Number(ci.sleepHrs)) : null;
  }

  function getCheckinDailyEnergy(ci) {
    if (!ci) return null;
    if (Number(ci.dailyEnergy) > 0) return Number(ci.dailyEnergy);
    if (Number(ci.energy) > 0) return Number(ci.energy); // Legacy fallback
    return null;
  }

  function getCheckinWaterTarget(ci) {
    const act = (ci && ci.activityTag) || 'Rest';
    return act === 'Rest' ? 3000 : 3500;
  }

  function resolveEntryMicros(entry) {
    if (entry.micros && DB.MICRO_KEYS.some(k => Number(entry.micros[k]) > 0)) {
      const m = DB.emptyMicros();
      DB.MICRO_KEYS.forEach(k => { m[k] = Number(entry.micros[k]) || 0; });
      return m;
    }
    if (entry.sourceMealId) {
      const m = state.meals.find(x => x.id === entry.sourceMealId);
      if (m) return scaleMicros(mealPerServing(m).micros, entry.mult || 1);
    }
    const matched = DB.matchCofidFood(entry.name);
    if (matched) {
      const estGrams = entry.kcal && matched.kcal > 0 ? (entry.kcal / matched.kcal) * 100 : 120;
      return DB.scaleCofidNutrients(matched, estGrams).micros;
    }
    return DB.emptyMicros();
  }

  function getDayTotals(ds) {
    const log = getDayLog(ds);
    let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0;
    let micros = DB.emptyMicros();

    log.forEach(item => {
      kcal += Number(item.kcal) || 0;
      protein += Number(item.protein) || 0;
      carbs += Number(item.carbs) || 0;
      fat += Number(item.fat) || 0;
      fiber += Number(item.fiber) || 0;
      micros = addMicros(micros, resolveEntryMicros(item), 1);
    });

    // Add ticked daily supplements (Vitamin D & Omega-3) into micronutrient totals
    const ci = getDayCheckin(ds);
    const supps = ci.supps || {};
    const doses = state.supplements || { creatineG: 5, vitDUg: 25, omega3G: 1.0 };
    if (supps.vitD) micros.vitD = round2(micros.vitD + (Number(doses.vitDUg) || 25));
    if (supps.omega3) micros.omega3 = round2(micros.omega3 + (Number(doses.omega3G) || 1.0));

    return {
      kcal: round0(kcal),
      protein: round1(protein),
      carbs: round1(carbs),
      fat: round1(fat),
      fiber: round1(fiber),
      micros,
      count: log.length // Strictly food entry count
    };
  }

  function addLogEntries(ds, entries, toastMsg) {
    if (!state.logs[ds]) state.logs[ds] = [];
    const addedIds = [];
    const nowTime = getCurrentHHMM();

    entries.forEach(e => {
      const timeEaten = (e.timeEaten && parseTimeToMins(e.timeEaten) !== null) ? e.timeEaten : nowTime;
      const slot = normalizeSlotName(e.slot) || inferSlotFromTime(timeEaten);
      const rec = {
        id: uid(),
        name: e.name,
        kcal: round0(e.kcal),
        protein: round1(e.protein),
        carbs: round1(e.carbs),
        fat: round1(e.fat),
        fiber: round1(e.fiber),
        micros: e.micros ? scaleMicros(e.micros, 1) : DB.emptyMicros(),
        mult: e.mult || 1,
        slot,
        timeEaten,
        sourceMealId: e.sourceMealId || null,
        ts: Date.now()
      };
      state.logs[ds].push(rec);
      addedIds.push(rec.id);
    });
    saveState();
    renderAll();
    showToast(toastMsg, () => {
      state.logs[ds] = getDayLog(ds).filter(x => !addedIds.includes(x.id));
      saveState();
      renderAll();
    });
  }

  function updateLogEntry(ds, entryId, patch) {
    const list = getDayLog(ds);
    const item = list.find(e => e.id === entryId);
    if (!item) return;
    Object.assign(item, patch);
    saveState();
    renderAll();
  }

  function deleteLogEntry(ds, entryId) {
    const list = getDayLog(ds);
    const idx = list.findIndex(x => x.id === entryId);
    if (idx === -1) return;
    const removed = list[idx];
    state.logs[ds].splice(idx, 1);
    saveState();
    renderAll();
    showToast(`Removed ${removed.name}`, () => {
      if (!state.logs[ds]) state.logs[ds] = [];
      state.logs[ds].splice(idx, 0, removed);
      saveState();
      renderAll();
    });
  }

  function saveDailyCheckin(ds, patch) {
    const cur = getDayCheckin(ds);
    const merged = { ...cur, ...patch };
    if (patch.bedtime !== undefined || patch.wakeTime !== undefined) {
      const calcHrs = computeSleepHours(merged.bedtime, merged.wakeTime);
      if (calcHrs !== null) merged.sleepHrs = calcHrs;
    }
    state.checkins[ds] = merged;
    if (patch.weightKg && Number(patch.weightKg) >= 30 && ds === getLocalDateStr()) {
      state.profile.weightKg = Number(patch.weightKg);
    }
    saveState();
  }

  function needsWeeklyWaistCheckin(refDate) {
    for (let i = 0; i < 7; i++) {
      const ci = getDayCheckin(shiftDate(refDate, -i));
      if (Number(ci.waistCm) > 0) return false;
    }
    return true;
  }

  // ==================== PROFILE RECOMMENDATIONS & UPGRADED ADAPTIVE TDEE ====================
  function recommendTargetsFromProfile(p) {
    const w = Math.max(35, Number(p.weightKg) || 58);
    const h = Math.max(130, Number(p.heightCm) || 181);
    const age = Math.max(15, Number(p.age) || 19);
    const act = Number(p.activity) || 1.725;

    // Mifflin-St Jeor BMR
    const bmr = (10 * w) + (6.25 * h) - (5 * age) + (p.sex === 'female' ? -161 : 5);
    const maint = bmr * act;
    const deltaMap = { lean_bulk: 300, steady_bulk: 450, maintain: 0, cut: -350 };
    const kcal = Math.round((maint + (deltaMap[p.goal] ?? 450)) / 10) * 10;

    // Athlete protein: 2.2 g/kg for muscle gain/cut, 2.0 g/kg for maintenance
    const protPerKg = p.goal === 'maintain' ? 2.0 : 2.2;
    const protein = Math.max(100, Math.round((w * protPerKg) / 5) * 5);
    const fat = Math.max(Math.round(w * 0.8), Math.round((kcal * 0.25) / 9));
    const carbs = Math.max(100, Math.round((kcal - protein * 4 - fat * 9) / 4));
    const fiber = p.goal === 'steady_bulk' || p.goal === 'lean_bulk' ? 35 : 30;

    return { kcal, protein, carbs, fat, fiber, estMaint: Math.round(maint) };
  }

  function computeAdaptiveTdee() {
    const today = getLocalDateStr();
    const resetDate = state.tdeeResetDate;
    const targetKcal = Number(state.targets && state.targets.kcal) || 0;
    const minValidKcal = targetKcal > 0 ? Math.round(targetKcal * 0.55) : 1200;

    const rawWeights = [];
    const validCals = [];
    const mrScores = [];

    for (let i = 20; i >= 0; i--) {
      const ds = shiftDate(today, -i);
      if (resetDate && ds < resetDate) continue;
      const ci = getDayCheckin(ds);
      const dayIdx = 20 - i;
      if (Number(ci.weightKg) > 0) {
        rawWeights.push({ date: ds, idx: dayIdx, kg: Number(ci.weightKg) });
      }
      if (Number(ci.morningReadiness) > 0) mrScores.push(Number(ci.morningReadiness));

      const tot = getDayTotals(ds);
      if (tot.count > 0 && tot.kcal >= minValidKcal) {
        validCals.push({ date: ds, idx: dayIdx, kcal: tot.kcal });
      }
    }

    const ewmaSeries = computeEwmaWeights(rawWeights, 0.25);
    const dampenedCount = ewmaSeries.filter(p => p.wasDampened).length;
    const latestEwma = ewmaSeries.length ? ewmaSeries[ewmaSeries.length - 1].ewma : state.profile.weightKg;
    const avgReadiness = mrScores.length ? round1(mrScores.reduce((s, x) => s + x, 0) / mrScores.length) : null;

    const spanDays = ewmaSeries.length >= 2
      ? (ewmaSeries[ewmaSeries.length - 1].idx - ewmaSeries[0].idx)
      : 0;

    if (ewmaSeries.length < 4 || validCals.length < 7 || spanDays < 7) {
      return {
        ready: false,
        resetDate,
        minValidKcal,
        weightLogs: ewmaSeries.length,
        calLogs: validCals.length,
        spanDays,
        latestEwma,
        avgReadiness,
        ewmaSeries,
        formulaTdee: recommendTargetsFromProfile(state.profile).estMaint
      };
    }

    const first = ewmaSeries[0];
    const last = ewmaSeries[ewmaSeries.length - 1];

    // Average valid calories within the EWMA span (fallback to all validCals in window)
    const inSpanCals = validCals.filter(c => c.idx >= first.idx && c.idx <= last.idx);
    const useCals = inSpanCals.length >= 5 ? inSpanCals : validCals;
    const avgKcal = useCals.reduce((s, x) => s + x.kcal, 0) / useCals.length;

    const deltaEwmaKg = last.ewma - first.ewma;
    const weeklyRateKg = round2((deltaEwmaKg / spanDays) * 7);
    const rawTdee = avgKcal - ((deltaEwmaKg * 7700) / spanDays);
    const estimatedTdee = Math.max(1400, Math.min(5500, Math.round(rawTdee / 10) * 10));

    const goalDelta = { lean_bulk: 300, steady_bulk: 450, maintain: 0, cut: -350 }[state.profile.goal] ?? 450;
    const uncappedSuggested = Math.round((estimatedTdee + goalDelta) / 10) * 10;

    // Cap recommended step change to ±200 kcal from current target to prevent whiplash
    const curTarget = targetKcal || uncappedSuggested;
    const stepDelta = Math.max(-200, Math.min(200, uncappedSuggested - curTarget));
    const suggestedKcal = Math.round((curTarget + stepDelta) / 10) * 10;
    const wasStepCapped = Math.abs(uncappedSuggested - curTarget) > 200;

    return {
      ready: true,
      resetDate,
      minValidKcal,
      latestEwma,
      avgReadiness,
      avgKcal: round0(avgKcal),
      deltaEwmaKg: round2(deltaEwmaKg),
      weeklyRateKg,
      spanDays,
      dampenedCount,
      estimatedTdee,
      suggestedKcal,
      uncappedSuggested,
      wasStepCapped,
      ewmaSeries
    };
  }

  // ==================== ROLLING ATHLETE NUTRIENT AUDIT ====================
  function computeRollingAudit(daysCount) {
    const today = getLocalDateStr();
    let loggedDays = 0;
    let hockeyDays = 0;

    const sums = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
    DB.MICRO_KEYS.forEach(k => { sums[k] = 0; });

    for (let i = 0; i < daysCount; i++) {
      const ds = shiftDate(today, -i);
      const tot = getDayTotals(ds);
      if (tot.count === 0) continue;
      loggedDays++;
      const ci = getDayCheckin(ds);
      if (DB.isHockeyActivity(ci.activityTag)) hockeyDays++;
      sums.kcal += tot.kcal;
      sums.protein += tot.protein;
      sums.carbs += tot.carbs;
      sums.fat += tot.fat;
      sums.fiber += tot.fiber;
      DB.MICRO_KEYS.forEach(k => { sums[k] += Number(tot.micros[k]) || 0; });
    }

    const denom = Math.max(1, loggedDays);
    // Use Hockey salt band if >=2 hockey sessions in window or today is a hockey day
    const todayAct = getDayCheckin(today).activityTag || 'Rest';
    const auditActivity = (hockeyDays >= 2 || DB.isHockeyActivity(todayAct)) ? 'Hockey' : 'Gym';
    const allKeys = ['kcal', 'protein', 'carbs', 'fat', 'fiber', ...DB.MICRO_KEYS];

    const items = allKeys.map(key => {
      const meta = DB.NUTRIENT_GUIDE[key];
      const band = DB.getNutrientBand(key, state.profile, state.targets, auditActivity);
      const avg = loggedDays ? (key === 'kcal' ? round0(sums[key] / denom) : round1(sums[key] / denom)) : 0;
      const pct = band.target > 0 ? Math.round((avg / band.target) * 100) : 0;

      let status = 'nodata';
      let statusLabel = 'No Data';

      if (loggedDays > 0) {
        if (band.mode === 'info') {
          status = 'info';
          statusLabel = '7d Sanity Check';
        } else if (band.mode === 'band') {
          if (key === 'fiber') {
            if (avg < band.min) {
              status = avg < band.lowWarn ? 'low' : 'warn';
              statusLabel = 'Below 30g Floor';
            } else if (avg > band.max) {
              status = 'warn';
              statusLabel = 'High (>50g GI)';
            } else {
              status = 'good';
              statusLabel = 'In Bulk Band';
            }
          } else if (key === 'salt') {
            if (avg < 4.0) {
              status = 'warn';
              statusLabel = 'Low Sodium';
            } else if (avg < band.min) {
              status = 'warn';
              statusLabel = 'Slightly Low';
            } else if (avg > band.max) {
              status = 'warn';
              statusLabel = 'Above Band';
            } else {
              status = 'good';
              statusLabel = 'In Athlete Band';
            }
          }
        } else if (band.mode === 'max') {
          if (avg <= band.target) { status = 'good'; statusLabel = 'Within Limit'; }
          else if (avg <= band.target * 1.2) { status = 'warn'; statusLabel = 'Slightly High'; }
          else { status = 'high'; statusLabel = 'Over Limit'; }
        } else if (band.mode === 'range') {
          if (pct >= 90 && pct <= 112) { status = 'good'; statusLabel = 'On Track'; }
          else if (pct >= 78 && pct <= 122) { status = 'warn'; statusLabel = pct < 90 ? 'Slightly Low' : 'Slightly High'; }
          else { status = pct < 78 ? 'low' : 'high'; statusLabel = pct < 78 ? 'Under Target' : 'High'; }
        } else {
          if (pct >= 90) { status = 'good'; statusLabel = 'On Track'; }
          else if (pct >= 70) { status = 'warn'; statusLabel = 'Borderline'; }
          else { status = 'low'; statusLabel = 'Low Intake'; }
        }
      }

      return {
        key,
        ...meta,
        avg,
        target: band.target,
        band,
        pct,
        status,
        statusLabel
      };
    });

    return { loggedDays, daysCount, items };
  }

  // ==================== MORNING READINESS CORRELATIONS ====================
  function computeMorningReadinessDrivers() {
    const today = getLocalDateStr();
    const buckets = {
      sleep: { good: [], bad: [] },      // >=8.0h vs <7.5h
      mealGap: { good: [], bad: [] },    // >=2.0h vs <2.0h
      caffeine: { good: [], bad: [] },   // Before 2pm / None vs After 2pm
      wakeDrift: { good: [], bad: [] }   // <=45m vs >45m
    };

    // Scan up to 45 days back to build statistically meaningful buckets
    for (let i = 0; i < 45; i++) {
      const ds = shiftDate(today, -i);
      const ci = getDayCheckin(ds);
      const mr = Number(ci.morningReadiness);
      if (!mr || mr < 1 || mr > 5) continue;

      // 1. Sleep duration (< 7.5h vs >= 8.0h)
      const sleepH = getCheckinSleepHrs(ci);
      if (sleepH !== null) {
        if (sleepH >= 8.0) buckets.sleep.good.push(mr);
        else if (sleepH < 7.5) buckets.sleep.bad.push(mr);
      }

      // 2. Last big meal -> bedtime gap (night before this morning: ds - 1 meals vs ds bedtime, or same-day fallback)
      const prevDs = shiftDate(ds, -1);
      const prevLogs = getDayLog(prevDs);
      const sameLogs = getDayLog(ds);
      // Bedtime logged on morning `ds` corresponds to the night ending on `ds` (previous evening's meals)
      const mealEntries = prevLogs.length ? prevLogs : sameLogs;
      const gap = computeMealBedtimeGap(mealEntries, ci.bedtime);
      if (gap) {
        if (gap.isShort) buckets.mealGap.bad.push(mr);
        else buckets.mealGap.good.push(mr);
      }

      // 3. Caffeine cutoff (previous day's afternoon caffeine affects this morning, fallback to same day)
      const prevCi = getDayCheckin(prevDs);
      const caf = prevCi.caffeineCutoff || ci.caffeineCutoff;
      if (caf === 'After 2pm') buckets.caffeine.bad.push(mr);
      else if (caf === 'Before 2pm' || caf === 'None') buckets.caffeine.good.push(mr);

      // 4. Trailing 7-day wake-time drift ending on `ds`
      const trailing7 = [];
      for (let j = 0; j < 7; j++) trailing7.push(getDayCheckin(shiftDate(ds, -j)));
      const drift = computeWakeDrift(trailing7);
      if (drift.spreadMins !== null) {
        if (drift.isJetLag) buckets.wakeDrift.bad.push(mr);
        else buckets.wakeDrift.good.push(mr);
      }
    }

    const avg = (arr) => arr.length ? round1(arr.reduce((s, x) => s + x, 0) / arr.length) : null;
    const summarize = (key, title, goodLabel, badLabel) => {
      const g = buckets[key].good;
      const b = buckets[key].bad;
      const ready = g.length >= 3 && b.length >= 3;
      return {
        key, title, goodLabel, badLabel,
        goodCount: g.length, badCount: b.length,
        goodAvg: avg(g), badAvg: avg(b),
        ready
      };
    };

    return [
      summarize('sleep', 'Sleep Duration', '8.0h+ sleep', '< 7.5h sleep'),
      summarize('mealGap', 'Last Big Meal → Bed', '>= 2h gap', '< 2h gap'),
      summarize('caffeine', 'Caffeine Timing', 'None / < 2pm', 'After 2pm'),
      summarize('wakeDrift', '7d Wake Consistency', '<= 45m drift', '> 45m drift')
    ];
  }

  // ==================== FILL THE GAP ENGINE ====================
  function computeFillTheGap(totals, targets) {
    const remKcal = round0(targets.kcal - totals.kcal);
    const remProt = round1(targets.protein - totals.protein);
    const remFiber = round1(targets.fiber - totals.fiber);

    const pantryItems = state.meals
      .filter(m => m.isPantryFix)
      .map(m => ({ meal: m, nut: mealPerServing(m) }))
      .filter(x => x.nut.kcal > 0 || x.nut.protein > 0);

    if (pantryItems.length === 0) return { mode: 'empty', remKcal, remProt, suggestions: [] };

    const audit = computeRollingAudit(7);
    const laggingKeys = audit.items
      .filter(x => (x.status === 'low' || x.status === 'warn') && x.mode === 'min' && x.key !== 'kcal' && x.key !== 'protein')
      .map(x => x.key);
    const targetsAll = DB.getNutrientTargets(state.profile, state.targets, getDayCheckin(ui.activeDate).activityTag);

    let mode = 'balanced';
    if (remProt <= 5 && remKcal <= 80) mode = 'hit';
    else if (remProt > 5 && remKcal <= 80) mode = 'lean_protein';
    else if (remProt <= 5 && remKcal > 80) mode = 'calorie_topup';
    else if (remKcal > 950) mode = 'early_boost';

    const candidates = [];
    pantryItems.forEach(item => {
      candidates.push({
        items: [{ meal: item.meal, mult: 1, nut: item.nut }],
        itemKeys: [item.meal.id],
        label: item.meal.name,
        ...item.nut
      });
    });

    for (let i = 0; i < pantryItems.length; i++) {
      for (let j = i; j < pantryItems.length; j++) {
        const a = pantryItems[i];
        const b = pantryItems[j];
        const same = i === j;
        candidates.push({
          items: same
            ? [{ meal: a.meal, mult: 2, nut: scaleNutrition(a.nut, 2) }]
            : [{ meal: a.meal, mult: 1, nut: a.nut }, { meal: b.meal, mult: 1, nut: b.nut }],
          itemKeys: same ? [a.meal.id] : [a.meal.id, b.meal.id],
          label: same ? `2x ${a.meal.name}` : `${a.meal.name} + ${b.meal.name}`,
          kcal: round0(a.nut.kcal + b.nut.kcal),
          protein: round1(a.nut.protein + b.nut.protein),
          carbs: round1(a.nut.carbs + b.nut.carbs),
          fat: round1(a.nut.fat + b.nut.fat),
          fiber: round1(a.nut.fiber + b.nut.fiber),
          micros: addMicros(a.nut.micros, b.nut.micros, 1)
        });
      }
    }

    const scored = candidates.map(c => {
      let score = 0;
      let badge = 'Good Fit';

      if (mode === 'lean_protein') {
        const protShort = Math.max(0, remProt - c.protein);
        const density = c.protein / Math.max(c.kcal, 1);
        score = protShort * 3.0 + c.kcal * 0.28 - density * 140;
        badge = density >= 0.14 ? 'Ultra-Lean' : 'Lean Protein';
      } else if (mode === 'calorie_topup') {
        const under = Math.max(0, remKcal - c.kcal);
        const over = Math.max(0, c.kcal - remKcal);
        score = under * 0.14 + (over > 120 ? over * 0.45 : over * 0.16);
        badge = over <= 80 && under <= 140 ? 'Clean Top-Up' : 'Calorie Boost';
      } else if (mode === 'early_boost') {
        const targetK = Math.min(remKcal, 650);
        const targetP = Math.min(remProt, 40);
        score = Math.max(0, targetP - c.protein) * 2.4 + Math.abs(targetK - c.kcal) * 0.08;
        badge = c.protein >= 28 ? 'High-Protein' : 'Carb & Fuel';
      } else if (mode === 'hit') {
        score = c.kcal * 0.3 - c.protein * 2;
        badge = 'Light Snack';
      } else {
        const protShort = Math.max(0, remProt - c.protein);
        const protOver = Math.max(0, c.protein - remProt);
        const kcalUnder = Math.max(0, remKcal - c.kcal);
        const kcalOver = Math.max(0, c.kcal - remKcal);
        const overPen = kcalOver <= 90 ? kcalOver * 0.14 : 12.6 + (kcalOver - 90) * 0.45;
        score = protShort * 3.2 + protOver * 0.45 + kcalUnder * 0.09 + overPen;
        if (c.protein >= remProt * 0.85 && kcalOver <= 90) {
          score -= 22;
          badge = 'Best Match';
        } else if (kcalOver > 120) {
          badge = 'Slightly Over';
        } else {
          badge = 'Closes Gap';
        }
      }

      const boostedMicros = [];
      let microBonus = 0;
      laggingKeys.forEach(k => {
        const val = k === 'fiber' ? c.fiber : (c.micros ? Number(c.micros[k]) || 0 : 0);
        const t = targetsAll[k] || 1;
        const frac = Math.min(0.6, val / t);
        if (frac >= 0.15) {
          microBonus += frac * 22;
          boostedMicros.push(DB.NUTRIENT_GUIDE[k].label.split(' ')[0]);
        }
      });
      if (remFiber > 5 && totals.fiber < 45 && c.fiber >= 4 && !boostedMicros.includes('Dietary')) {
        microBonus += 6;
        boostedMicros.push('Fibre');
      }

      score -= microBonus;
      const microNote = boostedMicros.length ? `Boosts ${boostedMicros.slice(0, 2).join(' & ')}` : '';
      return { ...c, score, badge, microNote };
    });

    scored.sort((a, b) => a.score - b.score);

    const picked = [];
    const used = {};
    for (const cand of scored) {
      if (picked.length >= 5) break;
      if (pantryItems.length >= 5 && cand.itemKeys.some(k => (used[k] || 0) >= 2)) continue;
      picked.push(cand);
      cand.itemKeys.forEach(k => { used[k] = (used[k] || 0) + 1; });
    }
    return { mode, remKcal, remProt, suggestions: picked };
  }

  // ==================== RENDER TAB 1: TODAY ====================
  function renderToday() {
    const ds = ui.activeDate;
    const isToday = ds === getLocalDateStr();
    const ci = getDayCheckin(ds);
    const banner = document.getElementById('nonTodayBanner');
    banner.style.display = isToday ? 'none' : 'flex';
    if (!isToday) {
      document.getElementById('nonTodayText').textContent = `Editing ${formatDateHuman(ds)}`;
    }

    document.getElementById('headerGoalTag').textContent = GOAL_LABELS[state.profile.goal] || 'Bulk';
    document.getElementById('todayHeading').textContent = isToday ? 'Today' : formatDateHuman(ds);
    document.getElementById('todaySubheading').textContent = isToday
      ? `${formatDateHuman(ds)} · ${state.profile.weightKg} kg → ${state.profile.targetWeightKg || '—'} kg`
      : 'Changes save directly to this date';

    const totals = getDayTotals(ds);
    const isHockey = DB.isHockeyActivity(ci.activityTag);

    // Visual target adjustment for Hockey / Both (raw logged calories stay unmodified for TDEE)
    const displayTargets = isHockey
      ? { ...state.targets, kcal: state.targets.kcal + 175, carbs: state.targets.carbs + 44 }
      : state.targets;

    renderDeficitPanel(totals, displayTargets, isHockey);
    renderHydrationStrip(ci);
    renderSupplementsStrip(ci);
    renderCheckinStrip(ds, ci);
    renderQuickLogGrid();
    renderFillTheGap(totals, displayTargets);
    renderTodayHealthPulse(ds, ci);
    renderTodayLogList(ds);
  }

  function renderDeficitPanel(totals, t, isHockey) {
    const remKcal = round0(t.kcal - totals.kcal);
    const kcalPct = Math.min(100, Math.max(0, (totals.kcal / Math.max(t.kcal, 1)) * 100));
    const kcalColor = totals.kcal > t.kcal * 1.1 ? 'var(--danger)' : (totals.kcal >= t.kcal * 0.9 ? 'var(--prot)' : 'var(--kcal)');

    const macros = [
      { key: 'protein', label: 'Protein', val: totals.protein, target: t.protein, color: 'var(--prot)' },
      { key: 'carbs', label: isHockey ? 'Carbs (+44g)' : 'Carbs', val: totals.carbs, target: t.carbs, color: 'var(--carb)' },
      { key: 'fat', label: 'Fat', val: totals.fat, target: t.fat, color: 'var(--fat)' },
      { key: 'fiber', label: 'Fibre', val: totals.fiber, target: t.fiber, color: 'var(--fiber)' }
    ];

    document.getElementById('deficitContainer').innerHTML = `
      <div class="kcal-row">
        <div>
          <span class="kcal-main">${totals.kcal.toLocaleString()}</span>
          <span class="kcal-sub"> / ${t.kcal.toLocaleString()} kcal</span>
        </div>
        <span class="kcal-pill ${remKcal < 0 ? 'over' : ''}">
          ${remKcal >= 0 ? `${remKcal.toLocaleString()} left` : `+${Math.abs(remKcal).toLocaleString()} over`}
        </span>
      </div>
      ${isHockey ? `<div class="hockey-buffer-cue">+175 kcal (+44 g carbs) hockey fuel buffer active</div>` : ''}
      <div class="bar-track lg">
        <div class="bar-fill" style="width:${kcalPct}%; background:${kcalColor};"></div>
      </div>
      <div class="macro-grid">
        ${macros.map(m => {
          const rem = round1(m.target - m.val);
          const pct = Math.min(100, Math.max(0, (m.val / Math.max(m.target, 1)) * 100));
          let remTxt = `${rem}g left`;
          let cls = '';
          if (m.key === 'fiber') {
            if (m.val > 50) {
              remTxt = `${m.val}g (high >50g GI)`;
              cls = 'warn';
            } else if (m.val >= 30) {
              remTxt = 'In 30–50g band';
              cls = 'hit';
            }
          } else if (rem <= 0) {
            const over = round1(Math.abs(rem));
            if (m.key === 'protein') {
              remTxt = over === 0 ? 'Target hit' : `+${over}g (hit)`;
              cls = 'hit';
            } else {
              remTxt = over === 0 ? 'Target hit' : `+${over}g over`;
              cls = over > 15 ? 'over' : 'hit';
            }
          }
          return `
            <div class="macro-tile">
              <div class="macro-tile-head"><span>${m.label}</span><span>${Math.round(pct)}%</span></div>
              <div class="macro-tile-val">${m.val}g <span>/ ${m.target}g</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%; background:${m.color};"></div></div>
              <div class="macro-tile-rem ${cls}">${remTxt}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function renderHydrationStrip(ci) {
    const target = getCheckinWaterTarget(ci);
    const cur = Math.max(0, round0(ci.waterMl || 0));
    const pct = Math.min(100, Math.round((cur / target) * 100));
    const act = ci.activityTag || 'Rest';

    document.getElementById('waterText').textContent = `${cur.toLocaleString()} / ${target.toLocaleString()} ml (${pct}%)`;
    document.getElementById('waterBarFill').style.width = `${pct}%`;
    document.getElementById('waterBarFill').style.background = pct >= 100 ? 'var(--good)' : 'var(--carb)';
    document.getElementById('waterTargetTag').textContent = act === 'Rest'
      ? 'Rest day target: 3,000 ml'
      : `${act} day target: 3,500 ml (+500 ml sweat buffer)`;
    document.getElementById('ciMorningWater').checked = !!ci.morningWaterDone;
  }

  function renderSupplementsStrip(ci) {
    const supps = ci.supps || {};
    const d = state.supplements || { creatineG: 5, vitDUg: 25, omega3G: 1.0 };
    document.getElementById('lblSuppCreatine').textContent = `Creatine (${d.creatineG}g)`;
    document.getElementById('lblSuppVitD').textContent = `Vit D (${d.vitDUg}µg)`;
    document.getElementById('lblSuppOmega3').textContent = `Omega-3 (${d.omega3G}g)`;

    document.getElementById('ciSuppCreatine').checked = !!supps.creatine;
    document.getElementById('ciSuppVitD').checked = !!supps.vitD;
    document.getElementById('ciSuppOmega3').checked = !!supps.omega3;
  }

  function renderCheckinStrip(ds, ci) {
    document.getElementById('ciWeight').value = ci.weightKg ?? '';
    document.getElementById('ciWaist').value = ci.waistCm ?? '';
    document.getElementById('waistWeeklyBadge').style.display = needsWeeklyWaistCheckin(ds) ? 'inline-flex' : 'none';

    const sleepH = getCheckinSleepHrs(ci);
    document.getElementById('ciSleepSummary').textContent = sleepH !== null
      ? `${sleepH}h${ci.wakeTime ? ' · ' + ci.wakeTime : ''}`
      : 'Sync Watch →';

    const act = ci.activityTag || 'Rest';
    document.querySelectorAll('#ciActivityGroup .c-pill').forEach(b => {
      b.classList.toggle('active', b.dataset.activity === act);
    });

    const caf = ci.caffeineCutoff || 'None';
    document.querySelectorAll('#ciCaffeineGroup .c-pill').forEach(b => {
      b.classList.toggle('active', b.dataset.caffeine === caf);
    });

    const mr = Number(ci.morningReadiness) || 0;
    document.querySelectorAll('#ciMorningReadinessGroup .e-pill').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.mr) === mr);
    });

    const de = getCheckinDailyEnergy(ci) || 0;
    document.querySelectorAll('#ciDailyEnergyGroup .e-pill').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.de) === de);
    });
  }

  function renderQuickLogGrid() {
    const q = document.getElementById('quickSearch').value.trim().toLowerCase();
    let items = state.meals.slice();
    if (ui.quickFilter === 'meals') items = items.filter(m => !m.isPantryFix);
    if (ui.quickFilter === 'pantry') items = items.filter(m => m.isPantryFix);
    if (q) items = items.filter(m => m.name.toLowerCase().includes(q));

    const el = document.getElementById('quickLogGrid');
    if (items.length === 0) {
      el.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No matching meals or pantry fixes.</div>`;
      return;
    }

    el.innerHTML = items.map(m => {
      const sc = scaleNutrition(mealPerServing(m), ui.quickMult);
      return `
        <button type="button" class="quick-row" data-quick-log="${m.id}">
          <div style="min-width:0; flex:1;">
            <div class="quick-title">${esc(m.name)} ${m.isPantryFix ? '<span class="badge badge-ai">Fix</span>' : ''}</div>
            <div class="quick-meta"><strong>${sc.kcal} kcal</strong> · <span style="color:var(--prot);font-weight:700;">${sc.protein}g P</span> · ${sc.carbs}g C · ${sc.fat}g F</div>
          </div>
          <div class="plus-icon">+</div>
        </button>
      `;
    }).join('');
  }

  function renderFillTheGap(totals, targets) {
    const res = computeFillTheGap(totals, targets);
    const el = document.getElementById('gapContainer');
    const sub = document.getElementById('gapSubtitle');

    if (res.mode === 'empty') {
      el.innerHTML = `<div class="empty-state">Pin items as <strong>Pantry Fix</strong> in the Foods tab to unlock gap combos.</div>`;
      return;
    }

    if (res.mode === 'hit' && !ui.showSnacksWhenHit) {
      sub.textContent = 'Daily calories and protein targets are both met.';
      el.innerHTML = `
        <div class="empty-state" style="border-color:var(--accent); color:var(--text);">
          <strong>Targets Hit Today!</strong>
          <div class="small muted mt-6">${totals.kcal} / ${targets.kcal} kcal · ${totals.protein} / ${targets.protein}g protein</div>
          <button type="button" class="btn btn-xs btn-ghost mt-10" id="btnShowLightSnacks">Show light snack ideas</button>
        </div>
      `;
      return;
    }

    const labels = {
      balanced: `Remaining: ${res.remKcal} kcal & ${res.remProt}g protein — prioritises protein + lagging micronutrients.`,
      lean_protein: `Calories tight (${res.remKcal} left), need ${res.remProt}g protein — leanest fixes first.`,
      calorie_topup: `Protein hit! Need ~${res.remKcal} kcal — clean calorie top-ups.`,
      early_boost: `${res.remKcal} kcal & ${res.remProt}g protein left — top high-protein boosts.`,
      hit: 'Targets hit — light snack ideas.'
    };
    sub.textContent = labels[res.mode] || '';

    el.innerHTML = res.suggestions.map((s, idx) => {
      const lKcal = round0(res.remKcal - s.kcal);
      const lProt = round1(res.remProt - s.protein);
      return `
        <div class="gap-card">
          <div style="min-width:0; flex:1;">
            <div class="flex-gap mb-4">
              <span class="badge ${s.badge.includes('Over') ? 'badge-warn' : 'badge-accent'}">${esc(s.badge)}</span>
              ${s.microNote ? `<span class="badge badge-ai">${esc(s.microNote)}</span>` : ''}
            </div>
            <div class="quick-title">${esc(s.label)}</div>
            <div class="quick-meta"><strong>+${s.kcal} kcal</strong> · <span style="color:var(--prot);font-weight:700;">+${s.protein}g P</span> · +${s.carbs}g C · +${s.fiber}g Fib</div>
            <div class="small accent-text mt-4">After: ${lKcal >= 0 ? lKcal + ' kcal left' : '+' + Math.abs(lKcal) + ' over'} · ${lProt >= 0 ? lProt + 'g P left' : 'Protein hit'}</div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-log-gap="${idx}">+ Log</button>
        </div>
      `;
    }).join('');
    el._suggestions = res.suggestions;
  }

  function renderTodayHealthPulse(ds, ci) {
    const audit = computeRollingAudit(7);
    const el = document.getElementById('todayHealthPulse');

    // Check latest meal-to-bedtime gap if bedtime exists
    const gap = computeMealBedtimeGap(getDayLog(ds), ci.bedtime);
    const timingHtml = gap && gap.isShort ? `
      <div class="nut-card status-warn mb-6" style="cursor:default;">
        <div class="nut-top">
          <span class="nut-name">Late Big Meal &rarr; Bedtime</span>
          <span class="badge badge-warn">${formatDurationHM(gap.gapMins)} gap</span>
        </div>
        <div class="nut-nums">${gap.occasionKcal} kcal at ${gap.occasionTime} vs bedtime ${gap.bedtime} (aim for &ge; 2h for cleaner deep sleep)</div>
      </div>
    ` : '';

    if (audit.loggedDays === 0) {
      el.innerHTML = timingHtml + `<div class="empty-state">Log at least 1 day of meals to activate your 7-day athlete energy &amp; micronutrient pulse.</div>`;
      return;
    }

    const flags = audit.items
      .filter(n => n.status === 'low' || n.status === 'high' || (n.energyCritical && n.status === 'warn'))
      .slice(0, 3);

    if (flags.length === 0) {
      el.innerHTML = timingHtml + `
        <div class="inset-card">
          <strong class="accent-text">Strong 7-day rolling intake across macros &amp; energy micros.</strong>
          <div class="small muted mt-6">Keep morning hydration, salt on hockey days, and daily Vitamin D/Creatine ticked.</div>
        </div>
      `;
      return;
    }

    el.innerHTML = timingHtml + flags.map(f => `
      <button type="button" class="nut-card status-${f.status} mb-6" data-open-nutrient="${f.key}">
        <div class="nut-top">
          <span class="nut-name">${esc(f.label)}</span>
          <span class="badge ${f.status === 'warn' ? 'badge-warn' : 'badge-danger'}">${esc(f.statusLabel)}</span>
        </div>
        <div class="nut-nums">7d avg: <strong>${f.avg}${f.unit}</strong> / ${esc(f.band.labelText)}</div>
        <div class="nut-hint">Tap for what this means &amp; UK fixes &rarr;</div>
      </button>
    `).join('');
  }

  function renderTodayLogList(ds) {
    const list = getDayLog(ds);
    document.getElementById('logCountBadge').textContent = list.length;
    document.getElementById('btnClearDay').style.display = list.length ? 'inline-flex' : 'none';
    const el = document.getElementById('todayLogList');

    if (list.length === 0) {
      el.innerHTML = `<div class="empty-state">Nothing logged yet. Snap a photo, scan a barcode, or tap any meal above.</div>`;
      return;
    }

    // Group entries into Breakfast / Lunch / Dinner / Snacks
    const grouped = { Breakfast: [], Lunch: [], Dinner: [], Snacks: [] };
    list.forEach(entry => {
      const meta = resolveEntryMeta(entry);
      grouped[meta.slot].push({ ...entry, _slot: meta.slot, _time: meta.timeEaten });
    });

    el.innerHTML = LOG_SLOTS.map(slotName => {
      const items = grouped[slotName].sort((a, b) => a._time.localeCompare(b._time));
      if (items.length === 0) return '';
      const slotKcal = round0(items.reduce((s, x) => s + (Number(x.kcal) || 0), 0));
      const slotProt = round1(items.reduce((s, x) => s + (Number(x.protein) || 0), 0));

      return `
        <div class="slot-log-group">
          <div class="slot-log-head">
            <span class="slot-log-title">${slotName}</span>
            <span><strong>${slotKcal} kcal</strong> · <span style="color:var(--prot);">${slotProt}g P</span></span>
          </div>
          ${items.map(e => `
            <div class="slot-entry">
              <div class="flex-between">
                <div style="min-width:0; flex:1;">
                  <div class="quick-title">${e.mult && e.mult !== 1 ? `<span class="badge badge-accent">${e.mult}x</span> ` : ''}${esc(e.name)}</div>
                  <div class="quick-meta"><strong>${e.kcal} kcal</strong> · ${e.protein}g P · ${e.carbs}g C · ${e.fat}g F · ${e.fiber}g Fib</div>
                </div>
                <div class="btn-group" style="flex-shrink:0;">
                  <button type="button" class="btn btn-xs btn-ghost" data-dup-log="${e.id}" title="Duplicate">+1</button>
                  <button type="button" class="btn btn-xs btn-danger" data-del-log="${e.id}" title="Delete">&times;</button>
                </div>
              </div>
              <div class="entry-inline-edits">
                <input type="time" class="chip-input" value="${esc(e._time)}" data-edit-time="${e.id}" aria-label="Time eaten" />
                <select class="chip-input" data-edit-slot="${e.id}" aria-label="Meal slot">
                  ${LOG_SLOTS.map(s => `<option value="${s}" ${s === e._slot ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }).join('');
  }

  // ==================== RENDER TAB 2: FOODS & VERIFIED LOOKUP ====================
  function renderFoodsTab() {
    const isLookup = ui.foodsSub === 'lookup';
    document.getElementById('foodsLibraryView').style.display = isLookup ? 'none' : 'block';
    document.getElementById('foodsLookupView').style.display = isLookup ? 'block' : 'none';

    if (isLookup) {
      updateLookupHint();
      if (ui.lookupSource === 'cofid' && ui.lookupResults.length === 0) {
        runVerifiedLookup(document.getElementById('lookupQuery').value);
      }
      return;
    }

    const q = document.getElementById('librarySearch').value.trim().toLowerCase();
    let items = state.meals.filter(m => ui.foodsSub === 'pantry' ? m.isPantryFix : !m.isPantryFix);
    if (q) {
      items = items.filter(m =>
        m.name.toLowerCase().includes(q) ||
        (m.ingredients || []).some(i => i.name.toLowerCase().includes(q))
      );
    }

    document.getElementById('libraryCount').textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
    const listEl = document.getElementById('mealsLibraryList');
    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state">No items found. Tap <strong>+ New Meal</strong> to create one.</div>`;
      return;
    }

    listEl.innerHTML = items.map(m => {
      const n = mealPerServing(m);
      const ingTxt = (m.ingredients || []).map(i => `${i.qty}${i.unit === 'g' || i.unit === 'ml' ? i.unit : ' ' + i.unit} ${i.name}`).join(', ');
      return `
        <div class="meal-card">
          <div class="flex-between mb-6">
            <div>
              <strong>${esc(m.name)}</strong>
              <div class="flex-gap mt-4">
                <span class="badge ${m.isPantryFix ? 'badge-ai' : 'badge-accent'}">${m.isPantryFix ? 'Pantry Fix' : 'Meal'}</span>
                <span class="small muted">${m.servings || 1} serv · ${esc(normalizeSlotName(m.defaultSlot) || 'Any')}</span>
              </div>
            </div>
            <div class="btn-group">
              <button type="button" class="btn btn-xs btn-primary" data-lib-log="${m.id}">+ Log</button>
              <button type="button" class="btn btn-xs btn-ghost" data-lib-edit="${m.id}">Edit</button>
              <button type="button" class="btn btn-xs btn-ghost" data-lib-toggle="${m.id}">${m.isPantryFix ? 'Unpin' : 'Pin Fix'}</button>
              <button type="button" class="btn btn-xs btn-danger" data-lib-del="${m.id}">&times;</button>
            </div>
          </div>
          <div class="macro-pills mb-6">
            <span class="mpill">${n.kcal} kcal</span>
            <span class="mpill p">${n.protein}g P</span>
            <span class="mpill c">${n.carbs}g C</span>
            <span class="mpill f">${n.fat}g F</span>
            <span class="mpill fib">${n.fiber}g Fib</span>
            ${n.micros.iron >= 1.5 ? `<span class="mpill">Fe ${round1(n.micros.iron)}mg</span>` : ''}
            ${n.micros.vitD >= 1 ? `<span class="mpill">Vit D ${round1(n.micros.vitD)}µg</span>` : ''}
          </div>
          ${ingTxt ? `<div class="small muted">${esc(ingTxt)}</div>` : ''}
        </div>
      `;
    }).join('');
  }

  function updateLookupHint() {
    const hints = {
      cofid: 'Built-in UK CoFID whole-food database (macros + 13 micronutrients including free sugars, 100% offline).',
      off: 'Online Open Food Facts UK supermarket lookup (product name or 8–14 digit EAN barcode).',
      usda: 'Online USDA FoodData Central lab database (full micronutrient profile per 100g).'
    };
    const placeholders = {
      cofid: 'Search UK whole foods (e.g. salmon, oats, bagel, honey)...',
      off: 'Search UK supermarket pack or barcode (e.g. Weetabix, Fage)...',
      usda: 'Search USDA lab foods (e.g. chicken thigh, lentils, avocado)...'
    };
    document.getElementById('lookupHint').textContent = hints[ui.lookupSource];
    document.getElementById('lookupQuery').placeholder = placeholders[ui.lookupSource];
  }

  async function runVerifiedLookup(rawQuery) {
    const q = String(rawQuery || '').trim();
    const statusEl = document.getElementById('lookupStatus');
    const resEl = document.getElementById('lookupResults');

    if (ui.lookupSource === 'cofid') {
      const hits = DB.searchCofid(q).map(item => ({
        source: 'UK CoFID (Offline)',
        name: item.name,
        brand: item.aisle,
        aisle: item.aisle,
        defaultGrams: 100,
        kcal: item.kcal,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        fiber: item.fiber,
        micros: DB.scaleCofidNutrients(item, 100).micros
      }));
      ui.lookupResults = hits;
      statusEl.innerHTML = `<div class="small muted mb-8">Showing ${hits.length} verified UK whole foods (100% offline):</div>`;
      renderLookupCards();
      return;
    }

    if (!q) {
      statusEl.innerHTML = '';
      resEl.innerHTML = `<div class="empty-state">Type a food name or barcode and tap Search.</div>`;
      return;
    }

    if (ui.lookupAbort) ui.lookupAbort.abort();
    ui.lookupAbort = new AbortController();
    statusEl.innerHTML = `<div class="small muted mb-8">Searching ${ui.lookupSource === 'off' ? 'Open Food Facts UK' : 'USDA FoodData Central'}...</div>`;

    try {
      const results = ui.lookupSource === 'off'
        ? await API.searchOffUK(q, ui.lookupAbort.signal)
        : await API.searchUsda(q, state.ai.usdaKey, ui.lookupAbort.signal);

      ui.lookupResults = results;
      if (results.length === 0) {
        statusEl.innerHTML = '';
        resEl.innerHTML = `<div class="empty-state">No matches for "<strong>${esc(q)}</strong>".</div>`;
        return;
      }
      statusEl.innerHTML = `<div class="small muted mb-8">Found ${results.length} verified results (adjust grams below):</div>`;
      renderLookupCards();
    } catch (err) {
      if (err.name === 'AbortError') return;
      statusEl.innerHTML = '';
      resEl.innerHTML = `<div class="empty-state" style="border-color:var(--warn);">${esc(err.message)}</div>`;
    }
  }

  function renderLookupCards() {
    document.getElementById('lookupResults').innerHTML = ui.lookupResults.map((p, idx) => {
      const g = p.defaultGrams || 100;
      const f = g / 100;
      const m = p.micros || DB.emptyMicros();
      return `
        <div class="lookup-card" data-lidx="${idx}">
          <div class="flex-between mb-4">
            <div>
              <strong>${esc(p.name)}</strong>
              ${p.brand ? `<span class="small muted"> · ${esc(p.brand)}</span>` : ''}
            </div>
            <span class="badge badge-ai">${esc(p.source)}</span>
          </div>
          <div class="small muted mb-6">
            Per 100g: ${p.kcal} kcal · ${p.protein}g P · ${p.carbs}g C · ${p.fat}g F · ${p.fiber}g Fib
            ${m.iron ? ` · Fe ${round1(m.iron)}mg` : ''}${m.magnesium ? ` · Mg ${round0(m.magnesium)}mg` : ''}${m.freeSugars ? ` · Sug ${round1(m.freeSugars)}g` : ''}
          </div>
          <div class="flex-gap mb-8">
            <label class="small muted">Portion (g/ml):</label>
            <input type="number" class="mini-input lk-grams" min="1" max="2500" value="${g}" data-lk-g="${idx}" style="width:86px;" />
            <span class="small lk-live" style="font-weight:700;">
              ${round0(p.kcal * f)} kcal · ${round1(p.protein * f)}g P · ${round1(p.carbs * f)}g C · ${round1(p.fat * f)}g F
            </span>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-primary" data-lk-act="log" data-lidx="${idx}">+ Log Today</button>
            <button type="button" class="btn btn-xs btn-soft" data-lk-act="pantry" data-lidx="${idx}">Save Pantry Fix</button>
            <button type="button" class="btn btn-xs btn-ghost" data-lk-act="builder" data-lidx="${idx}">Add to Meal Builder</button>
          </div>
        </div>
      `;
    }).join('');
  }

  // ==================== RENDER TAB 3: PLAN & SHOP ====================
  function getPlannedDayTotals(dayKey) {
    const dayObj = state.weekPlan[dayKey] || { breakfast: [], lunch: [], dinner: [], snacks: [] };
    let kcal = 0, protein = 0, carbs = 0, fat = 0, count = 0;
    DB.SLOTS.forEach(s => {
      (dayObj[s.key] || []).forEach(ent => {
        const m = state.meals.find(x => x.id === ent.mealId);
        if (!m) return;
        const sc = scaleNutrition(mealPerServing(m), ent.mult || 1);
        kcal += sc.kcal; protein += sc.protein; carbs += sc.carbs; fat += sc.fat; count++;
      });
    });
    return { kcal: round0(kcal), protein: round1(protein), carbs: round1(carbs), fat: round1(fat), count };
  }

  function normalizeUnit(u) {
    const s = String(u || 'unit').trim().toLowerCase();
    if (s === 'grams' || s === 'gram') return 'g';
    if (s === 'millilitres' || s === 'mls') return 'ml';
    if (s === 'units' || s === 'pieces' || s === 'pcs') return 'unit';
    if (s === 'slices') return 'slice';
    if (s === 'scoops') return 'scoop';
    return s;
  }

  function formatQty(qty, unit) {
    const u = normalizeUnit(unit);
    if (u === 'g' && qty >= 1000) return `${round1(qty / 1000)} kg`;
    if (u === 'ml' && qty >= 1000) return `${round1(qty / 1000)} L`;
    const q = Number.isInteger(qty) ? qty : round1(qty);
    if (u === 'g' || u === 'ml') return `${q}${u}`;
    return `${q} ${q !== 1 && !u.endsWith('s') ? u + 's' : u}`;
  }

  function generateShoppingList() {
    const map = new Map();
    DB.DAYS.forEach(d => {
      const dayObj = state.weekPlan[d.key];
      if (!dayObj) return;
      DB.SLOTS.forEach(s => {
        (dayObj[s.key] || []).forEach(ent => {
          const m = state.meals.find(x => x.id === ent.mealId);
          if (!m) return;
          const mult = Number(ent.mult) || 1;
          const factor = mult / Math.max(1, Number(m.servings) || 1);
          const ings = Array.isArray(m.ingredients) && m.ingredients.length
            ? m.ingredients
            : [{ name: m.name, qty: 1, unit: 'serving', aisle: 'Other' }];

          ings.forEach(ing => {
            const unit = normalizeUnit(ing.unit);
            const key = `${ing.name.trim().toLowerCase()}|${unit}`;
            if (!map.has(key)) {
              map.set(key, {
                key,
                name: ing.name.trim(),
                qty: 0,
                unit,
                aisle: DB.AISLES.includes(ing.aisle) ? ing.aisle : 'Other'
              });
            }
            map.get(key).qty += (Number(ing.qty) || 0) * factor;
          });
        });
      });
    });

    const grouped = {};
    DB.AISLES.forEach(a => { grouped[a] = []; });
    for (const item of map.values()) {
      if (item.qty > 0) grouped[item.aisle].push(item);
    }
    DB.AISLES.forEach(a => grouped[a].sort((x, y) => x.name.localeCompare(y.name)));
    return { grouped, total: map.size };
  }

  function renderCoachCard(res) {
    if (!res) return '';
    return `
      <div class="coach-box">
        <div class="flex-between mb-6">
          <strong style="color:var(--ai); font-size:14px;">${esc(res.headline || 'AI Nutrition Coach')}</strong>
          <button type="button" class="btn btn-xs btn-primary" data-apply-coach-week>Apply Suggested Week</button>
        </div>
        <p class="small mt-0 mb-8">${esc(res.summary || '')}</p>
        ${(res.swaps || []).map(sw => `
          <div class="coach-swap">
            <div class="flex-between">
              <strong>${esc(sw.title)}</strong>
              <span class="badge badge-accent">${esc(sw.impact)}</span>
            </div>
            <div class="small muted mt-4">${esc(sw.detail)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderWeekTab() {
    const stats = DB.DAYS.map(d => ({ ...d, st: getPlannedDayTotals(d.key) }));
    const activeDays = stats.filter(d => d.st.count > 0);
    const denom = Math.max(1, activeDays.length);
    const avgK = round0(activeDays.reduce((s, d) => s + d.st.kcal, 0) / denom);
    const avgP = round1(activeDays.reduce((s, d) => s + d.st.protein, 0) / denom);
    const avgC = round1(activeDays.reduce((s, d) => s + d.st.carbs, 0) / denom);

    document.getElementById('weekSummaryBar').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Avg Kcal</div><div class="kpi-val" style="color:var(--kcal);">${avgK.toLocaleString()}</div><div class="small muted">Goal ${state.targets.kcal}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Protein</div><div class="kpi-val" style="color:var(--prot);">${avgP}g</div><div class="small muted">Goal ${state.targets.protein}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Carbs</div><div class="kpi-val" style="color:var(--carb);">${avgC}g</div><div class="small muted">Goal ${state.targets.carbs}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Days Set</div><div class="kpi-val">${activeDays.length}/7</div><div class="small muted">UK Rotator</div></div>
    `;

    document.getElementById('weekCoachOutput').innerHTML = ui.lastCoachResult ? renderCoachCard(ui.lastCoachResult) : '';

    const shop = generateShoppingList();
    document.getElementById('shopBadgeCount').textContent = shop.total ? `(${shop.total})` : '';

    const isShop = ui.weekSub === 'shop';
    document.getElementById('weekPlannerView').style.display = isShop ? 'none' : 'block';
    document.getElementById('weekShopView').style.display = isShop ? 'block' : 'none';

    if (!isShop) {
      document.getElementById('weekPlannerView').innerHTML = stats.map(d => {
        const dayObj = state.weekPlan[d.key] || { breakfast: [], lunch: [], dinner: [], snacks: [] };
        return `
          <div class="day-card">
            <div class="day-head">
              <div>
                <strong>${d.label}</strong>
                <span class="small muted" style="margin-left:8px;"><strong>${d.st.kcal} kcal</strong> · <span style="color:var(--prot);font-weight:700;">${d.st.protein}g P</span> · ${d.st.carbs}g C</span>
              </div>
              ${d.st.count ? `<button type="button" class="btn btn-xs btn-soft" data-log-week-day="${d.key}">Log &rarr; Today</button>` : ''}
            </div>
            <div class="slot-grid">
              ${DB.SLOTS.map(slot => {
                const entries = dayObj[slot.key] || [];
                return `
                  <div class="slot-box">
                    <div class="slot-head">
                      <span>${slot.label}</span>
                      <button type="button" class="btn btn-xs btn-ghost" data-add-slot="${d.key}|${slot.key}">+ Add</button>
                    </div>
                    ${entries.length === 0 ? `<div class="small muted">Empty</div>` : entries.map((ent, idx) => {
                      const m = state.meals.find(x => x.id === ent.mealId);
                      if (!m) return '';
                      const sc = scaleNutrition(mealPerServing(m), ent.mult || 1);
                      return `
                        <div class="slot-item">
                          <div style="min-width:0; flex:1;">
                            <div style="font-weight:700;">${esc(m.name)}</div>
                            <div class="small muted">${sc.kcal} kcal · ${sc.protein}g P</div>
                          </div>
                          <div class="btn-group" style="flex-shrink:0;">
                            <select class="mini-input" data-slot-mult="${d.key}|${slot.key}|${idx}" style="width:58px; height:28px; font-size:12px; padding:0 4px;">
                              ${[0.5, 1, 1.5, 2].map(v => `<option value="${v}" ${(ent.mult || 1) === v ? 'selected' : ''}>${v}x</option>`).join('')}
                            </select>
                            <button type="button" class="btn btn-xs btn-danger" data-del-slot="${d.key}|${slot.key}|${idx}">&times;</button>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }).join('');
    } else {
      const container = document.getElementById('shoppingListContainer');
      document.getElementById('btnToggleHideChecked').textContent = ui.hideCheckedShop ? 'Show All' : 'Hide Checked';
      if (shop.total === 0) {
        container.innerHTML = `<div class="empty-state">Assign meals in the 7-Day Plan to generate your UK supermarket list.</div>`;
        return;
      }
      let html = '';
      DB.AISLES.forEach(aisle => {
        let items = shop.grouped[aisle];
        if (ui.hideCheckedShop) items = items.filter(i => !state.shoppingChecked[i.key]);
        if (!items.length) return;
        html += `<div class="aisle-title">${esc(aisle)}</div>`;
        html += items.map(it => {
          const chk = !!state.shoppingChecked[it.key];
          return `
            <div class="shop-item ${chk ? 'checked' : ''}" data-shop-toggle="${esc(it.key)}">
              <div class="shop-box">${chk ? '&#10003;' : ''}</div>
              <span>${esc(it.name)}</span>
              <span class="shop-qty">${esc(formatQty(it.qty, it.unit))}</span>
            </div>
          `;
        }).join('');
      });
      container.innerHTML = html || `<div class="empty-state">Everything checked off!</div>`;
    }
  }

  // ==================== RENDER TAB 4: INSIGHTS ====================
  function renderInsightsTab() {
    document.getElementById('insightsAuditView').style.display = ui.insightsSub === 'audit' ? 'block' : 'none';
    document.getElementById('insightsTrendsView').style.display = ui.insightsSub === 'trends' ? 'block' : 'none';
    document.getElementById('insightsDaysView').style.display = ui.insightsSub === 'days' ? 'block' : 'none';

    if (ui.insightsSub === 'audit') renderNutrientAudit();
    else if (ui.insightsSub === 'trends') renderTrendsAndTdee();
    else renderPastDaysInspector();
  }

  function renderNutrientAudit() {
    const audit = computeRollingAudit(ui.insightsRange);
    const goodCount = audit.items.filter(x => x.status === 'good').length;
    const lowCount = audit.items.filter(x => x.status === 'low' || x.status === 'high').length;
    const energyGaps = audit.items.filter(x => x.energyCritical && (x.status === 'low' || x.status === 'warn')).length;

    document.getElementById('auditSubtitle').textContent = audit.loggedDays
      ? `${audit.loggedDays} logged day${audit.loggedDays === 1 ? '' : 's'} (last ${audit.daysCount}d) — athlete targets + ticked supplements included`
      : 'Log meals on Today to activate your rolling athlete nutrient audit';

    document.getElementById('insightsCoachOutput').innerHTML = ui.lastCoachResult ? renderCoachCard(ui.lastCoachResult) : '';

    document.getElementById('auditSummaryStrip').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Logged Days</div><div class="kpi-val">${audit.loggedDays}/${audit.daysCount}</div></div>
      <div class="kpi-tile"><div class="kpi-label">On Track</div><div class="kpi-val" style="color:var(--good);">${goodCount}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Action Needed</div><div class="kpi-val" style="color:${lowCount ? 'var(--danger)' : 'var(--good)'};">${lowCount}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Energy Flags</div><div class="kpi-val" style="color:${energyGaps ? 'var(--warn)' : 'var(--good)'};">${energyGaps}</div></div>
    `;

    const renderNutCard = (n) => {
      const badgeCls = n.status === 'good'
        ? 'badge-accent'
        : (n.status === 'warn' ? 'badge-warn' : (n.status === 'info' || n.status === 'nodata' ? 'badge-ai' : 'badge-danger'));
      const barW = Math.min(100, Math.max(0, n.pct));
      const barCol = n.status === 'good'
        ? 'var(--good)'
        : (n.status === 'warn' ? 'var(--warn)' : (n.status === 'info' ? 'var(--ai)' : 'var(--danger)'));

      const targetDesc = n.band.mode === 'info'
        ? 'Informational (fast peri-workout carbs ok)'
        : `${n.band.labelText} (${n.pct}%)`;

      let hintTxt = 'Tap to see role & UK food fixes';
      if (n.status === 'info') hintTxt = 'Neutral 7-day sanity check — tap for timing guidance';
      else if (n.status === 'low') hintTxt = n.lowMeaning.slice(0, 86) + '...';
      else if (n.status === 'high' || (n.key === 'fiber' && n.avg > 50)) hintTxt = n.highMeaning.slice(0, 86) + '...';

      return `
        <button type="button" class="nut-card status-${n.status}" data-open-nutrient="${n.key}">
          <div class="nut-top">
            <span class="nut-name">${esc(n.label)}</span>
            <span class="badge ${badgeCls}">${esc(n.statusLabel)}</span>
          </div>
          <div class="nut-nums">Avg: <strong>${n.avg}${n.unit}</strong> · ${esc(targetDesc)}</div>
          <div class="bar-track"><div class="bar-fill" style="width:${n.status === 'info' ? Math.min(100, n.pct) : barW}%; background:${barCol};"></div></div>
          <div class="nut-hint">${esc(hintTxt)}</div>
        </button>
      `;
    };

    document.getElementById('macroAuditGrid').innerHTML = audit.items.filter(x => x.category === 'macro').map(renderNutCard).join('');
    document.getElementById('microAuditGrid').innerHTML = audit.items.filter(x => x.category === 'micro').map(renderNutCard).join('');
  }

  function openNutrientDetailModal(key) {
    const audit = computeRollingAudit(ui.insightsRange);
    const item = audit.items.find(x => x.key === key);
    if (!item) return;

    const topUserItems = state.meals
      .map(m => {
        const ps = mealPerServing(m);
        const val = ['kcal', 'protein', 'carbs', 'fat', 'fiber'].includes(key) ? ps[key] : (ps.micros[key] || 0);
        return { name: m.name, val: round1(val) };
      })
      .filter(x => x.val > 0)
      .sort((a, b) => b.val - a.val)
      .slice(0, 3);

    document.getElementById('ndTitle').textContent = item.label;
    document.getElementById('ndBody').innerHTML = `
      <div class="card inset-card mb-10">
        <div class="flex-between mb-6">
          <span class="small muted">${audit.daysCount}-Day Rolling Average</span>
          <span class="badge ${item.status === 'good' ? 'badge-accent' : (item.status === 'warn' ? 'badge-warn' : (item.status === 'info' ? 'badge-ai' : 'badge-danger'))}">${esc(item.statusLabel)}</span>
        </div>
        <div style="font-size:22px; font-weight:900;">${item.avg}${item.unit} <span class="small muted">· ${esc(item.band.labelText)}</span></div>
      </div>

      <h4 class="section-label">What It Does</h4>
      <p class="small mt-0 mb-10">${esc(item.whatItDoes)}</p>

      <h4 class="section-label">What Falling Short Can Mean</h4>
      <p class="small mt-0 mb-10">${esc(item.lowMeaning)}</p>

      <h4 class="section-label">If Consistently High</h4>
      <p class="small mt-0 mb-10">${esc(item.highMeaning)}</p>

      <h4 class="section-label">Best UK Athlete Fixes</h4>
      <ul class="small" style="padding-left:18px; margin:0 0 12px;">
        ${(item.fixes || []).map(f => `<li style="margin-bottom:4px;">${esc(f)}</li>`).join('')}
      </ul>

      ${topUserItems.length && item.mode !== 'max' && item.mode !== 'info' ? `
        <h4 class="section-label">Richest Sources In Your Library</h4>
        <div class="entry-list">
          ${topUserItems.map(x => `
            <div class="entry-row">
              <span class="small-strong">${esc(x.name)}</span>
              <span class="badge badge-accent">${x.val}${item.unit}</span>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
    openModal('modalNutrientDetail');
  }

  function renderTrendsAndTdee() {
    const tdee = computeAdaptiveTdee();
    const tdeeEl = document.getElementById('adaptiveTdeeContainer');

    const resetBadgeHtml = tdee.resetDate ? `
      <div class="flex-between mb-8" style="padding:6px 10px; border-radius:8px; background:var(--ai-soft); font-size:12px;">
        <span>Baseline reset active from <strong>${formatDateHuman(tdee.resetDate)}</strong> (ignoring earlier weigh-ins)</span>
        <button type="button" class="btn btn-xs btn-ghost" id="btnClearTdeeReset">Clear</button>
      </div>
    ` : '';

    if (!tdee.ready) {
      tdeeEl.innerHTML = resetBadgeHtml + `
        <div class="inset-card">
          <div class="flex-between mb-6">
            <strong>Building EWMA Adaptive TDEE Baseline</strong>
            <span class="badge badge-ai">Formula Est: ${tdee.formulaTdee} kcal</span>
          </div>
          <p class="small muted mt-0 mb-8">
            Excludes incomplete days (&lt; ${tdee.minValidKcal.toLocaleString()} kcal, 55% of target) and dampens single-day water spikes (&gt;&plusmn;1.5%). Needs 4+ weigh-ins, 7+ valid calorie days, and a 7+ day span.
          </p>
          <div class="small">
            Weigh-ins: <strong>${tdee.weightLogs}/4</strong> · Valid cal days: <strong>${tdee.calLogs}/7</strong> · Span: <strong>${tdee.spanDays}/7d</strong>
          </div>
        </div>
      `;
    } else {
      const paceMsg = tdee.weeklyRateKg > 0.5
        ? 'Gaining slightly fast — trim calories slightly to keep gains lean.'
        : (tdee.weeklyRateKg >= 0.30
          ? 'Right in the +0.30 to +0.50 kg/week lean muscle-gain zone.'
          : (state.profile.goal.includes('bulk')
            ? 'Pace is below +0.30 kg/week — bump calories to avoid stalling on your bulk.'
            : 'Weight trend is steady.'));

      tdeeEl.innerHTML = resetBadgeHtml + `
        <div class="kpi-grid mb-10">
          <div class="kpi-tile"><div class="kpi-label">EWMA TDEE</div><div class="kpi-val" style="color:var(--accent-text);">${tdee.estimatedTdee}</div><div class="small muted">kcal / day</div></div>
          <div class="kpi-tile"><div class="kpi-label">Weekly Pace</div><div class="kpi-val">${tdee.weeklyRateKg >= 0 ? '+' : ''}${tdee.weeklyRateKg} kg</div><div class="small muted">EWMA slope (${tdee.spanDays}d)</div></div>
          <div class="kpi-tile"><div class="kpi-label">EWMA Weight</div><div class="kpi-val">${tdee.latestEwma} kg</div><div class="small muted">Goal ${state.profile.targetWeightKg || '—'} kg</div></div>
          <div class="kpi-tile"><div class="kpi-label">Spikes Filtered</div><div class="kpi-val">${tdee.dampenedCount}</div><div class="small muted">&gt;&plusmn;1.5% dampened</div></div>
        </div>
        <div class="inset-card flex-between">
          <div style="flex:1; min-width:200px;">
            <strong class="small-strong">${esc(paceMsg)}</strong>
            <div class="small muted mt-4">
              Recommended target: <strong>${tdee.suggestedKcal} kcal/day</strong>${tdee.wasStepCapped ? ' (capped at &plusmn;200 kcal step)' : ''} · Current: ${state.targets.kcal} kcal.
            </div>
          </div>
          <button type="button" class="btn btn-sm btn-primary" id="btnApplyAdaptiveTarget" data-kcal="${tdee.suggestedKcal}">Apply ${tdee.suggestedKcal} kcal</button>
        </div>
      `;
    }

    // Morning Readiness Drivers & 7d Sleep/Timing Strip
    const today = getLocalDateStr();
    const last7Ci = [];
    const sleepList = [];
    const gapList = [];
    const mrList = [];
    for (let i = 0; i < 7; i++) {
      const ds = shiftDate(today, -i);
      const ci = getDayCheckin(ds);
      last7Ci.push(ci);
      const sh = getCheckinSleepHrs(ci);
      if (sh !== null) sleepList.push(sh);
      if (Number(ci.morningReadiness) > 0) mrList.push(Number(ci.morningReadiness));
      const g = computeMealBedtimeGap(getDayLog(shiftDate(ds, -1)), ci.bedtime);
      if (g) gapList.push(g);
    }

    const drift7 = computeWakeDrift(last7Ci);
    const avgSleep7 = sleepList.length ? round1(sleepList.reduce((s, x) => s + x, 0) / sleepList.length) : null;
    const avgGapMins = gapList.length ? Math.round(gapList.reduce((s, x) => s + x.gapMins, 0) / gapList.length) : null;
    const avgMr7 = mrList.length ? round1(mrList.reduce((s, x) => s + x, 0) / mrList.length) : null;

    document.getElementById('sleepSummaryStrip').innerHTML = `
      <div class="kpi-tile">
        <div class="kpi-label">7d Avg Sleep</div>
        <div class="kpi-val" style="color:${avgSleep7 && avgSleep7 < 7.5 ? 'var(--warn)' : 'var(--accent-text)'};">${avgSleep7 ? avgSleep7 + 'h' : '—'}</div>
        <div class="small muted">Goal 8–9h</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">7d Wake Drift</div>
        <div class="kpi-val" style="color:${drift7.isJetLag ? 'var(--danger)' : 'var(--good)'};">${drift7.spreadMins !== null ? drift7.spreadMins + 'm' : '—'}</div>
        <div class="small muted">${drift7.isJetLag ? 'Social jet lag (&gt;45m)' : (drift7.minTime ? `${drift7.minTime}–${drift7.maxTime}` : 'Sync Zepp')}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">Meal &rarr; Bed Gap</div>
        <div class="kpi-val" style="color:${avgGapMins !== null && avgGapMins < 120 ? 'var(--warn)' : 'var(--text)'};">${avgGapMins !== null ? formatDurationHM(avgGapMins) : '—'}</div>
        <div class="small muted">Target &ge; 2h</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-label">Morning Ready</div>
        <div class="kpi-val">${avgMr7 ? avgMr7 + '/5' : '—'}</div>
        <div class="small muted">7d average</div>
      </div>
    `;

    const drivers = computeMorningReadinessDrivers();
    document.getElementById('readinessDriversGrid').innerHTML = drivers.map(d => {
      if (!d.ready) {
        return `
          <div class="driver-card">
            <div class="flex-between">
              <strong class="small-strong">${esc(d.title)}</strong>
              <span class="badge badge-ai">Collecting</span>
            </div>
            <div class="small muted mt-6">
              Unlocks at 3+ days in each bucket: <strong>${esc(d.goodLabel)}</strong> (${d.goodCount}/3) vs <strong>${esc(d.badLabel)}</strong> (${d.badCount}/3).
            </div>
          </div>
        `;
      }
      const diff = round1(d.goodAvg - d.badAvg);
      return `
        <div class="driver-card">
          <div class="flex-between">
            <strong class="small-strong">${esc(d.title)}</strong>
            <span class="badge ${diff > 0 ? 'badge-accent' : 'badge-ai'}">${diff >= 0 ? '+' : ''}${diff} readiness</span>
          </div>
          <div class="driver-split">
            <div class="driver-bucket">
              <div class="small muted">${esc(d.goodLabel)}</div>
              <div class="driver-score" style="color:var(--good);">${d.goodAvg}/5</div>
              <div class="small muted">${d.goodCount} days</div>
            </div>
            <div class="driver-bucket">
              <div class="small muted">${esc(d.badLabel)}</div>
              <div class="driver-score" style="color:var(--warn);">${d.badAvg}/5</div>
              <div class="small muted">${d.badCount} days</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Build 7d / 14d Series for Charts
    const daysCount = ui.insightsRange;
    const series = [];
    for (let i = daysCount - 1; i >= 0; i--) {
      const ds = shiftDate(today, -i);
      const tot = getDayTotals(ds);
      const ci = getDayCheckin(ds);
      const dObj = parseLocalDate(ds);
      series.push({
        dateStr: ds,
        shortLabel: daysCount <= 7 ? dObj.toLocaleDateString('en-GB', { weekday: 'short' }) : `${dObj.getDate()}/${dObj.getMonth() + 1}`,
        logged: tot.count > 0,
        kcal: tot.kcal,
        protein: tot.protein,
        weightKg: Number(ci.weightKg) || null,
        waistCm: Number(ci.waistCm) || null
      });
    }

    const logged = series.filter(d => d.logged);
    const avgKcal = logged.length ? round0(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : 0;
    const avgProt = logged.length ? round1(logged.reduce((s, d) => s + d.protein, 0) / logged.length) : 0;
    const hits = logged.filter(d => d.protein >= state.targets.protein * 0.95).length;

    let streak = 0;
    let cur = getDayLog(today).length > 0 ? today : shiftDate(today, -1);
    while (getDayLog(cur).length > 0 && streak < 365) { streak++; cur = shiftDate(cur, -1); }

    document.getElementById('trendsKpis').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Streak</div><div class="kpi-val">${streak}d</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Kcal</div><div class="kpi-val" style="color:var(--kcal);">${avgKcal.toLocaleString()}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Protein</div><div class="kpi-val" style="color:var(--prot);">${avgProt}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Protein Hits</div><div class="kpi-val" style="color:var(--accent-text);">${logged.length ? Math.round((hits / logged.length) * 100) : 0}%</div></div>
    `;

    document.getElementById('kcalTargetLineLabel').textContent = `Target: ${state.targets.kcal} kcal`;
    document.getElementById('protTargetLineLabel').textContent = `Target: ${state.targets.protein}g`;
    document.getElementById('kcalChartContainer').innerHTML = buildBarSvg(series, 'kcal', state.targets.kcal, 'kcal');
    document.getElementById('protChartContainer').innerHTML = buildBarSvg(series, 'protein', state.targets.protein, 'g');
    document.getElementById('weightChartContainer').innerHTML = buildEwmaWaistSvg(series);
  }

  function buildBarSvg(series, metric, target, unit) {
    const W = 440, H = 180, padT = 18, padB = 28, padX = 10;
    const pH = H - padT - padB, pW = W - padX * 2;
    const maxV = Math.max(target * 1.2, ...series.map(d => d[metric]), 10);
    const tY = padT + pH - (target / maxV) * pH;
    const step = pW / series.length;
    const bW = Math.min(34, Math.max(12, step * 0.6));

    const bars = series.map((d, i) => {
      const val = d[metric];
      const bh = d.logged ? Math.max(4, (val / maxV) * pH) : 3;
      const x = padX + i * step + (step - bW) / 2;
      const y = padT + pH - bh;
      let fill = 'var(--border-strong)';
      if (d.logged) {
        if (metric === 'kcal') fill = val > target * 1.12 ? 'var(--danger)' : (val >= target * 0.9 ? 'var(--prot)' : 'var(--warn)');
        else fill = val >= target * 0.95 ? 'var(--prot)' : 'var(--warn)';
      }
      return `
        <g data-pick-hist-date="${d.dateStr}" style="cursor:pointer;">
          <rect x="${x - 3}" y="${padT}" width="${bW + 6}" height="${pH + padB}" fill="transparent" />
          <rect x="${x}" y="${y}" width="${bW}" height="${bh}" rx="4" fill="${fill}" />
          ${d.logged && series.length <= 7 ? `<text x="${x + bW / 2}" y="${Math.max(12, y - 4)}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--text-muted)">${Math.round(val)}</text>` : ''}
          <text x="${x + bW / 2}" y="${H - 8}" text-anchor="middle" font-size="${series.length > 7 ? 9 : 10.5}" fill="var(--text-muted)">${esc(d.shortLabel)}</text>
          <title>${d.dateStr}: ${Math.round(val)} ${unit}</title>
        </g>
      `;
    }).join('');

    return `
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line x1="${padX}" y1="${padT + pH}" x2="${W - padX}" y2="${padT + pH}" stroke="var(--border-strong)" />
        <line x1="${padX}" y1="${tY}" x2="${W - padX}" y2="${tY}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="5 4" />
        ${bars}
      </svg>
    `;
  }

  function buildEwmaWaistSvg(series) {
    const rawW = series.map((d, i) => ({ date: d.dateStr, idx: i, kg: d.weightKg, shortLabel: d.shortLabel })).filter(x => x.kg !== null);
    const ewmaPts = computeEwmaWeights(rawW, 0.25);
    const waistPts = series.map((d, i) => ({ date: d.dateStr, idx: i, cm: d.waistCm, shortLabel: d.shortLabel })).filter(x => x.cm !== null);

    const wSummary = ewmaPts.length ? `EWMA: ${ewmaPts[ewmaPts.length - 1].ewma} kg` : 'No weigh-ins';
    const waistSummary = waistPts.length ? `Waist: ${waistPts[waistPts.length - 1].cm} cm` : 'Log weekly waist on Today';
    document.getElementById('weightTrendLabel').textContent = `${wSummary} · ${waistSummary}`;

    if (ewmaPts.length < 2 && waistPts.length < 2) {
      return `<div class="empty-state">Log at least 2 morning weights (and optional weekly waist) on Today to chart lean-bulk quality.</div>`;
    }

    const W = 520, H = 170, padT = 20, padB = 26, padX = 28;
    const pH = H - padT - padB, pW = W - padX * 2;
    const step = pW / Math.max(1, series.length - 1);

    let svgContent = `<line x1="${padX}" y1="${padT + pH}" x2="${W - padX}" y2="${padT + pH}" stroke="var(--border-strong)" />`;

    // Weight EWMA + Raw Dots
    if (ewmaPts.length >= 2) {
      const allW = ewmaPts.flatMap(p => [p.rawKg, p.ewma]);
      const minW = Math.min(...allW) - 0.5;
      const maxW = Math.max(...allW) + 0.5;
      const spanW = Math.max(1, maxW - minW);

      const coords = ewmaPts.map(p => ({
        x: padX + p.idx * step,
        yEwma: padT + pH - ((p.ewma - minW) / spanW) * pH,
        yRaw: padT + pH - ((p.rawKg - minW) / spanW) * pH,
        ...p
      }));
      const poly = coords.map(c => `${c.x.toFixed(1)},${c.yEwma.toFixed(1)}`).join(' ');
      svgContent += `<polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${poly}" />`;
      svgContent += coords.map(c => `
        <g>
          <circle cx="${c.x}" cy="${c.yRaw}" r="3" fill="var(--text-dim)" opacity="0.7" />
          <circle cx="${c.x}" cy="${c.yEwma}" r="4.2" fill="var(--accent)" />
          <text x="${c.x}" y="${Math.max(12, c.yEwma - 8)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--accent-text)">${c.ewma}</text>
        </g>
      `).join('');
    }

    // Weekly Waist Overlay (independent normalized Y-scale so lean trend is immediately clear)
    if (waistPts.length >= 1) {
      const cmVals = waistPts.map(p => p.cm);
      const minC = Math.min(...cmVals) - 2;
      const maxC = Math.max(...cmVals) + 2;
      const spanC = Math.max(3, maxC - minC);

      const wCoords = waistPts.map(p => ({
        x: padX + p.idx * step,
        y: padT + pH - ((p.cm - minC) / spanC) * pH,
        ...p
      }));
      if (wCoords.length >= 2) {
        const wPoly = wCoords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
        svgContent += `<polyline fill="none" stroke="var(--fat)" stroke-width="2" stroke-dasharray="4 3" points="${wPoly}" />`;
      }
      svgContent += wCoords.map(c => `
        <g>
          <rect x="${c.x - 3.5}" y="${c.y - 3.5}" width="7" height="7" rx="1.5" fill="var(--fat)" />
          <text x="${c.x}" y="${Math.min(padT + pH - 4, c.y + 13)}" text-anchor="middle" font-size="9" font-weight="700" fill="var(--fat)">${c.cm}cm</text>
        </g>
      `).join('');
    }

    // X-axis date ticks
    const labelStep = series.length > 7 ? 2 : 1;
    svgContent += series.map((d, i) => (i % labelStep === 0 || i === series.length - 1)
      ? `<text x="${padX + i * step}" y="${H - 7}" text-anchor="middle" font-size="9" fill="var(--text-muted)">${esc(d.shortLabel)}</text>`
      : ''
    ).join('');

    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${svgContent}</svg>`;
  }

  function renderPastDaysInspector() {
    const ds = ui.historyDate;
    document.getElementById('histDatePicker').value = ds;
    document.getElementById('histSelectedLabel').textContent = formatDateHuman(ds);
    const tot = getDayTotals(ds);
    const ci = getDayCheckin(ds);
    const log = getDayLog(ds);
    const sleepH = getCheckinSleepHrs(ci);
    const de = getCheckinDailyEnergy(ci);

    document.getElementById('histDaySummary').innerHTML = `
      <div class="macro-pills">
        <span class="mpill">${tot.kcal} / ${state.targets.kcal} kcal</span>
        <span class="mpill p">${tot.protein}g P</span>
        <span class="mpill c">${tot.carbs}g C</span>
        <span class="mpill f">${tot.fat}g F</span>
        <span class="mpill fib">${tot.fiber}g Fib</span>
        ${ci.weightKg ? `<span class="mpill">${ci.weightKg} kg</span>` : ''}
        ${ci.waistCm ? `<span class="mpill">${ci.waistCm} cm waist</span>` : ''}
        ${ci.activityTag ? `<span class="mpill">${esc(ci.activityTag)}</span>` : ''}
        ${sleepH ? `<span class="mpill">Sleep ${sleepH}h</span>` : ''}
        ${ci.morningReadiness ? `<span class="mpill">Ready ${ci.morningReadiness}/5</span>` : ''}
        ${de ? `<span class="mpill">Energy ${de}/5</span>` : ''}
      </div>
    `;

    const el = document.getElementById('histDayLogList');
    if (log.length === 0) {
      el.innerHTML = `<div class="empty-state">No food entries logged on ${formatDateHuman(ds)}.</div>`;
      return;
    }
    el.innerHTML = log.map(e => {
      const meta = resolveEntryMeta(e);
      return `
        <div class="entry-row">
          <div>
            <div class="quick-title"><span class="badge badge-ai">${esc(meta.slot)} · ${esc(meta.timeEaten)}</span> ${e.mult && e.mult !== 1 ? `${e.mult}x ` : ''}${esc(e.name)}</div>
            <div class="quick-meta"><strong>${e.kcal} kcal</strong> · ${e.protein}g P · ${e.carbs}g C · ${e.fat}g F</div>
          </div>
          <button type="button" class="btn btn-xs btn-danger" data-hist-del="${e.id}">&times;</button>
        </div>
      `;
    }).join('');
  }

  // ==================== WEEKLY ZEPP SLEEP SYNC MODAL ====================
  function openSleepSyncModal() {
    ui.zeppShotB64 = '';
    document.getElementById('zeppShotInput').value = '';
    document.getElementById('sleepCsvInput').value = '';
    document.getElementById('zeppShotPreview').style.display = 'none';
    document.getElementById('btnRunZeppOcr').style.display = 'none';
    document.getElementById('zeppOcrStatus').textContent = '';

    const today = getLocalDateStr();
    const rows = [];
    for (let i = 0; i < 7; i++) {
      const ds = shiftDate(today, -i);
      const ci = getDayCheckin(ds);
      const dLabel = parseLocalDate(ds).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      const dur = getCheckinSleepHrs(ci);
      rows.push(`
        <div class="sleep-row" data-sleep-date="${ds}">
          <div>
            <div class="small-strong">${esc(dLabel)}</div>
            <div class="small muted">${i === 0 ? 'Today' : (i === 1 ? 'Yesterday' : '')}</div>
          </div>
          <input type="time" class="sb-bed" value="${esc(ci.bedtime || '')}" title="Bedtime" aria-label="Bedtime ${ds}" />
          <input type="time" class="sb-wake" value="${esc(ci.wakeTime || '')}" title="Wake time" aria-label="Wake time ${ds}" />
          <div class="sleep-dur-pill">${dur !== null ? dur + 'h' : '—'}</div>
        </div>
      `);
    }
    document.getElementById('sleepBatchList').innerHTML = rows.join('');
    openModal('modalSleepSync');
  }

  function updateSleepRowPreview(row) {
    const bed = row.querySelector('.sb-bed').value;
    const wake = row.querySelector('.sb-wake').value;
    const dur = computeSleepHours(bed, wake);
    row.querySelector('.sleep-dur-pill').textContent = dur !== null ? `${dur}h` : '—';
  }

  // ==================== SMART CAPTURE MODAL (PHOTO / OCR / BARCODE) ====================
  function openCaptureModal(mode = 'photo') {
    ui.captureMode = mode;
    ui.snapMainB64 = '';
    ui.snapSideB64 = '';
    ui.snapItemsData = [];
    ui.oilIdx = 0;
    ui.sauceIdx = 0;
    ui.ocrB64 = '';
    ui.ocrParsed = null;
    ui.barcodeFound = null;

    const cal = state.crockery;
    document.getElementById('snapCrockery').innerHTML = `
      <option value="Dinner plate (${cal.plateCm} cm diameter)">My Dinner Plate (${cal.plateCm} cm)</option>
      <option value="Bowl (${cal.bowlMl} ml capacity)">My Bowl (${cal.bowlMl} ml)</option>
      <option value="Shaker / glass (${cal.shakerMl} ml)">My Shaker / Glass (${cal.shakerMl} ml)</option>
      <option value="Standard UK takeaway / restaurant container">Restaurant / Takeaway Box</option>
    `;
    document.getElementById('ocrAisle').innerHTML = DB.AISLES.map(a => `<option value="${a}">${a}</option>`).join('');

    document.getElementById('snapPhotoMain').value = '';
    document.getElementById('snapPhotoSide').value = '';
    document.getElementById('snapPreviewPair').style.display = 'none';
    document.getElementById('snapMainImg').style.display = 'none';
    document.getElementById('snapSideImg').style.display = 'none';
    document.getElementById('snapContextNote').value = '';
    document.getElementById('btnRunPhotoScan').disabled = true;
    document.getElementById('photoScanStatus').textContent = state.ai.apiKey
      ? 'Add a top-down photo (plus optional 45° side photo for deep bowls).'
      : 'Tip: Add your free Google AI Studio key in Settings to enable Photo & OCR scanning.';
    document.getElementById('photoReviewArea').style.display = 'none';

    document.getElementById('ocrLabelInput').value = '';
    document.getElementById('ocrPreviewImg').style.display = 'none';
    document.getElementById('btnRunLabelOcr').disabled = true;
    document.getElementById('ocrStatus').textContent = '';
    document.getElementById('ocrReviewArea').style.display = 'none';

    document.getElementById('barcodeManualInput').value = '';
    document.getElementById('barcodeStatus').textContent = '';
    document.getElementById('barcodeResultCard').innerHTML = '';
    document.getElementById('btnConfirmCapture').style.display = 'none';

    setCaptureMode(mode);
    openModal('modalCapture');
  }

  function setCaptureMode(mode) {
    ui.captureMode = mode;
    API.BarcodeScanner.stop();
    document.getElementById('barcodeStage').style.display = 'none';
    document.getElementById('btnStopBarcodeCam').style.display = 'none';

    document.querySelectorAll('#captureModeGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.cmode === mode);
    });
    document.getElementById('capturePhotoPane').style.display = mode === 'photo' ? 'block' : 'none';
    document.getElementById('captureOcrPane').style.display = mode === 'ocr' ? 'block' : 'none';
    document.getElementById('captureBarcodePane').style.display = mode === 'barcode' ? 'block' : 'none';

    const confirmBtn = document.getElementById('btnConfirmCapture');
    if (mode === 'photo') {
      confirmBtn.style.display = document.getElementById('photoReviewArea').style.display === 'block' ? 'inline-flex' : 'none';
      confirmBtn.textContent = 'Log Plate';
    } else if (mode === 'ocr') {
      confirmBtn.style.display = ui.ocrParsed ? 'inline-flex' : 'none';
      confirmBtn.textContent = 'Log Pack Portion';
    } else {
      confirmBtn.style.display = 'none';
    }
  }

  function readSnapItemsWithAdjustments() {
    const rows = Array.from(document.querySelectorAll('#snapItemsList .ing-card'));
    const items = rows.map((row, idx) => {
      const base = ui.snapItemsData[idx] || {};
      const grams = Number(row.querySelector('.sp-g').value) || 0;
      const origG = Math.max(1, Number(base.grams) || grams || 100);
      const ratio = grams / origG;
      return {
        name: row.querySelector('.sp-name').value.trim() || 'Food',
        qty: grams,
        unit: 'g',
        aisle: base.aisle || 'Other',
        kcal: Number(row.querySelector('.sp-kcal').value) || 0,
        protein: Number(row.querySelector('.sp-prot').value) || 0,
        carbs: Number(row.querySelector('.sp-carb').value) || 0,
        fat: Number(row.querySelector('.sp-fat').value) || 0,
        fiber: Number(row.querySelector('.sp-fib').value) || 0,
        micros: scaleMicros(base.micros || DB.emptyMicros(), ratio)
      };
    });

    const oil = OIL_ADJUST[ui.oilIdx] || OIL_ADJUST[0];
    const sauce = SAUCE_ADJUST[ui.sauceIdx] || SAUCE_ADJUST[0];

    let kcal = oil.kcal + sauce.kcal;
    let protein = 0;
    let carbs = sauce.carbs;
    let fat = oil.fat + sauce.fat;
    let fiber = 0;
    let micros = DB.emptyMicros();
    micros.satFat = oil.satFat;
    micros.salt = sauce.salt;

    items.forEach(it => {
      kcal += it.kcal; protein += it.protein; carbs += it.carbs; fat += it.fat; fiber += it.fiber;
      micros = addMicros(micros, it.micros, 1);
    });

    return {
      items,
      totals: { kcal: round0(kcal), protein: round1(protein), carbs: round1(carbs), fat: round1(fat), fiber: round1(fiber), micros }
    };
  }

  function renderSnapTotals() {
    const { totals } = readSnapItemsWithAdjustments();
    document.getElementById('snapTotalPills').innerHTML = `
      <span class="mpill">${totals.kcal} kcal</span>
      <span class="mpill p">${totals.protein}g P</span>
      <span class="mpill c">${totals.carbs}g C</span>
      <span class="mpill f">${totals.fat}g F</span>
      <span class="mpill fib">${totals.fiber}g Fib</span>
      ${totals.micros.iron >= 0.5 ? `<span class="mpill">Fe ${round1(totals.micros.iron)}mg</span>` : ''}
    `;
  }

  function renderOcrPreview() {
    if (!ui.ocrParsed) return;
    const g = Math.max(1, Number(document.getElementById('ocrPortionG').value) || 100);
    const f = g / 100;
    const p = ui.ocrParsed;
    document.getElementById('ocrScaledPills').innerHTML = `
      <span class="mpill">${round0(p.kcal * f)} kcal</span>
      <span class="mpill p">${round1(p.protein * f)}g P</span>
      <span class="mpill c">${round1(p.carbs * f)}g C</span>
      <span class="mpill f">${round1(p.fat * f)}g F</span>
      <span class="mpill fib">${round1(p.fiber * f)}g Fib</span>
      ${p.micros.salt ? `<span class="mpill">Salt ${round2(p.micros.salt * f)}g</span>` : ''}
    `;
  }

  async function performBarcodeLookup(code) {
    const statusEl = document.getElementById('barcodeStatus');
    const cardEl = document.getElementById('barcodeResultCard');
    statusEl.textContent = `Looking up ${code} on Open Food Facts UK...`;
    cardEl.innerHTML = '';
    try {
      const product = await API.lookupOffBarcode(code);
      if (!product) {
        statusEl.textContent = `Barcode ${code} not found in Open Food Facts. Switch to Pack Label OCR to snap the nutrition table directly!`;
        return;
      }
      ui.barcodeFound = product;
      statusEl.textContent = 'Verified UK product found:';
      const g = product.defaultGrams || 100;
      const f = g / 100;
      cardEl.innerHTML = `
        <div class="lookup-card">
          <strong>${esc(product.name)}</strong>
          ${product.brand ? `<div class="small muted">${esc(product.brand)}</div>` : ''}
          <div class="flex-gap mt-8 mb-8">
            <label class="small muted">Portion (g/ml):</label>
            <input type="number" id="bcPortionG" class="mini-input" min="1" max="2000" value="${g}" style="width:90px;" />
            <span id="bcLiveMacros" class="small" style="font-weight:700;">
              ${round0(product.kcal * f)} kcal · ${round1(product.protein * f)}g P · ${round1(product.carbs * f)}g C · ${round1(product.fat * f)}g F
            </span>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-sm btn-primary" id="btnLogBarcodeItem">+ Log Today</button>
            <button type="button" class="btn btn-sm btn-soft" id="btnSaveBarcodePantry">Save Pantry Fix</button>
          </div>
        </div>
      `;
    } catch (err) {
      statusEl.textContent = err.message || 'Barcode lookup failed.';
    }
  }

  // ==================== MEAL BUILDER, PROFILE & SETTINGS MODALS ====================
  function openMealBuilder(mealId = null, prefill = null) {
    document.getElementById('formMealBuilder').reset();
    document.getElementById('mbIngredientsList').innerHTML = '';
    document.getElementById('rcOutput').textContent = '';

    if (mealId) {
      const m = state.meals.find(x => x.id === mealId);
      if (!m) return;
      document.getElementById('mealBuilderTitle').textContent = 'Edit Meal / Fix';
      document.getElementById('mbId').value = m.id;
      document.getElementById('mbName').value = m.name;
      document.getElementById('mbServings').value = m.servings || 1;
      document.getElementById('mbDefaultSlot').value = m.defaultSlot || 'lunch';
      document.getElementById('mbIsPantry').checked = !!m.isPantryFix;
      (m.ingredients || []).forEach(ing => appendIngRow(ing));
      if (!m.ingredients || !m.ingredients.length) appendIngRow();
    } else {
      document.getElementById('mealBuilderTitle').textContent = 'Create Meal / Fix';
      document.getElementById('mbId').value = '';
      document.getElementById('mbServings').value = 1;
      document.getElementById('mbIsPantry').checked = ui.foodsSub === 'pantry';
      if (prefill) {
        document.getElementById('mbName').value = prefill.name || '';
        appendIngRow(prefill);
      } else {
        appendIngRow();
      }
    }
    updateMbPreview();
    openModal('modalMealBuilder');
  }

  function appendIngRow(ing = {}) {
    const row = document.createElement('div');
    row.className = 'ing-card';
    row._micros = ing.micros || null;
    row.innerHTML = `
      <div class="flex-between mb-6">
        <input type="text" class="input ing-name" placeholder="Ingredient name" value="${esc(ing.name || '')}" style="flex:1;" required />
        <button type="button" class="btn btn-xs btn-danger ing-remove">&times;</button>
      </div>
      <div class="form-row-3 mb-6">
        <div><label class="small muted">Qty</label><input type="number" class="input ing-qty" min="0" step="0.1" value="${ing.qty ?? 100}" required /></div>
        <div><label class="small muted">Unit</label><select class="input ing-unit">${DB.UNITS.map(u => `<option value="${u}" ${(ing.unit || 'g') === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        <div><label class="small muted">Aisle</label><select class="input ing-aisle">${DB.AISLES.map(a => `<option value="${a}" ${(ing.aisle || 'Other') === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
      </div>
      <div class="form-row-5">
        <div><label class="small muted">kcal</label><input type="number" class="input ing-kcal" min="0" step="1" value="${ing.kcal ?? 0}" /></div>
        <div><label class="small muted">Prot</label><input type="number" class="input ing-prot" min="0" step="0.1" value="${ing.protein ?? 0}" /></div>
        <div><label class="small muted">Carb</label><input type="number" class="input ing-carb" min="0" step="0.1" value="${ing.carbs ?? 0}" /></div>
        <div><label class="small muted">Fat</label><input type="number" class="input ing-fat" min="0" step="0.1" value="${ing.fat ?? 0}" /></div>
        <div><label class="small muted">Fib</label><input type="number" class="input ing-fib" min="0" step="0.1" value="${ing.fiber ?? 0}" /></div>
      </div>
    `;
    document.getElementById('mbIngredientsList').appendChild(row);
  }

  function readMbIngredients() {
    return Array.from(document.querySelectorAll('#mbIngredientsList .ing-card')).map(r => {
      const ing = {
        name: r.querySelector('.ing-name').value.trim(),
        qty: Number(r.querySelector('.ing-qty').value) || 0,
        unit: r.querySelector('.ing-unit').value,
        aisle: r.querySelector('.ing-aisle').value,
        kcal: Number(r.querySelector('.ing-kcal').value) || 0,
        protein: Number(r.querySelector('.ing-prot').value) || 0,
        carbs: Number(r.querySelector('.ing-carb').value) || 0,
        fat: Number(r.querySelector('.ing-fat').value) || 0,
        fiber: Number(r.querySelector('.ing-fib').value) || 0,
        micros: r._micros || null
      };
      if (!ing.micros) ing.micros = DB.resolveIngredientMicros(ing);
      return ing;
    }).filter(x => x.name);
  }

  function updateMbPreview() {
    const servings = Math.max(1, Number(document.getElementById('mbServings').value) || 1);
    const n = mealPerServing({ servings, ingredients: readMbIngredients() });
    document.getElementById('mbPreviewMacros').innerHTML = `
      <span class="mpill">${n.kcal} kcal</span>
      <span class="mpill p">${n.protein}g P</span>
      <span class="mpill c">${n.carbs}g C</span>
      <span class="mpill f">${n.fat}g F</span>
      <span class="mpill fib">${n.fiber}g Fib</span>
    `;
  }

  function openProfileModal() {
    const p = state.profile;
    document.getElementById('pWeight').value = p.weightKg;
    document.getElementById('pHeight').value = p.heightCm;
    document.getElementById('pAge').value = p.age;
    document.getElementById('pSex').value = p.sex;
    document.getElementById('pTargetWeight').value = p.targetWeightKg || '';
    document.getElementById('pActivity').value = String(p.activity);
    document.getElementById('pGoal').value = p.goal;

    document.getElementById('tKcal').value = state.targets.kcal;
    document.getElementById('tProt').value = state.targets.protein;
    document.getElementById('tCarb').value = state.targets.carbs;
    document.getElementById('tFat').value = state.targets.fat;
    document.getElementById('tFiber').value = state.targets.fiber;
    openModal('modalProfile');
  }

  function openSettingsModal() {
    const supps = state.supplements || { creatineG: 5, vitDUg: 25, omega3G: 1.0 };
    document.getElementById('setDarkTheme').checked = state.theme === 'dark';
    document.getElementById('setSuppCreatine').value = supps.creatineG;
    document.getElementById('setSuppVitD').value = supps.vitDUg;
    document.getElementById('setSuppOmega3').value = supps.omega3G;
    document.getElementById('calPlateCm').value = state.crockery.plateCm;
    document.getElementById('calBowlMl').value = state.crockery.bowlMl;
    document.getElementById('calShakerMl').value = state.crockery.shakerMl;
    document.getElementById('aiApiKeyInput').value = state.ai.apiKey || '';
    document.getElementById('aiModelSelect').value = state.ai.model || 'gemini-3.8-flash';
    document.getElementById('usdaApiKeyInput').value = state.ai.usdaKey || '';
    document.getElementById('importJsonFile').value = '';

    const daysLogged = Object.keys(state.logs).filter(k => (state.logs[k] || []).length > 0).length;
    const kb = round1(JSON.stringify(state).length / 1024);
    document.getElementById('storageStats').textContent = `Local data: ${state.meals.length} meals/fixes · ${daysLogged} logged days · ~${kb} KB`;
    openModal('modalSettings');
  }

  // ==================== NAVIGATION & THEME ====================
  function applyTheme(theme) {
    state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'light' ? '#ffffff' : '#0b1120');
    saveState();
  }

  function updateOnlineBadge() {
    const pill = document.getElementById('onlineStatus');
    const txt = document.getElementById('onlineStatusText');
    pill.classList.toggle('offline', !navigator.onLine);
    txt.textContent = navigator.onLine ? 'Offline Ready' : 'Offline Mode';
  }

  function switchTab(tab) {
    ui.activeTab = tab;
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.tab-view').forEach(s => s.classList.toggle('active', s.id === `tab-${tab}`));
    renderAll();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderAll() {
    renderToday();
    renderFoodsTab();
    renderWeekTab();
    renderInsightsTab();
  }

  // ==================== EVENTS ====================
  function bindEvents() {
    document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);

    document.getElementById('btnOpenProfile').addEventListener('click', openProfileModal);
    document.getElementById('btnEditGoalsInline').addEventListener('click', openProfileModal);
    document.getElementById('btnOpenProfileFromTrends').addEventListener('click', openProfileModal);
    document.getElementById('btnOpenSettings').addEventListener('click', openSettingsModal);

    document.getElementById('btnOpenSleepSync').addEventListener('click', openSleepSyncModal);
    document.getElementById('btnOpenSleepSyncFromToday').addEventListener('click', openSleepSyncModal);
    document.getElementById('btnOpenSleepSyncFromDrivers').addEventListener('click', openSleepSyncModal);

    document.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', closeAllModals));
    document.querySelectorAll('.modal-backdrop').forEach(bd => bd.addEventListener('click', e => { if (e.target === bd) closeAllModals(); }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });

    document.getElementById('toastUndo').addEventListener('click', () => {
      if (typeof ui.undoFn === 'function') {
        const fn = ui.undoFn;
        ui.undoFn = null;
        document.getElementById('toast').classList.remove('show');
        fn();
      }
    });

    document.addEventListener('click', e => {
      const nutBtn = e.target.closest('[data-open-nutrient]');
      if (nutBtn) openNutrientDetailModal(nutBtn.dataset.openNutrient);
    });

    // ---- PROFILE FORM ----
    document.getElementById('btnRecalcFromStats').addEventListener('click', () => {
      const draft = {
        weightKg: Number(document.getElementById('pWeight').value),
        heightCm: Number(document.getElementById('pHeight').value),
        age: Number(document.getElementById('pAge').value),
        sex: document.getElementById('pSex').value,
        activity: Number(document.getElementById('pActivity').value),
        goal: document.getElementById('pGoal').value
      };
      const rec = recommendTargetsFromProfile(draft);
      document.getElementById('tKcal').value = rec.kcal;
      document.getElementById('tProt').value = rec.protein;
      document.getElementById('tCarb').value = rec.carbs;
      document.getElementById('tFat').value = rec.fat;
      document.getElementById('tFiber').value = rec.fiber;
      showToast(`Maintenance ~${rec.estMaint} kcal → ${rec.kcal} kcal (${rec.protein}g P)`);
    });

    document.getElementById('formProfile').addEventListener('submit', e => {
      e.preventDefault();
      state.profile = {
        weightKg: Number(document.getElementById('pWeight').value) || 58,
        heightCm: Number(document.getElementById('pHeight').value) || 181,
        age: Number(document.getElementById('pAge').value) || 19,
        sex: document.getElementById('pSex').value,
        targetWeightKg: Number(document.getElementById('pTargetWeight').value) || null,
        activity: Number(document.getElementById('pActivity').value) || 1.725,
        goal: document.getElementById('pGoal').value
      };
      state.targets = {
        kcal: round0(document.getElementById('tKcal').value),
        protein: round0(document.getElementById('tProt').value),
        carbs: round0(document.getElementById('tCarb').value),
        fat: round0(document.getElementById('tFat').value),
        fiber: round0(document.getElementById('tFiber').value)
      };
      saveState();
      closeAllModals();
      renderAll();
      showToast('Athlete stats & targets saved');
    });

    // ---- SETTINGS & BACKUP ----
    document.getElementById('formSettings').addEventListener('submit', e => {
      e.preventDefault();
      applyTheme(document.getElementById('setDarkTheme').checked ? 'dark' : 'light');
      state.supplements = {
        creatineG: Number(document.getElementById('setSuppCreatine').value) || 5,
        vitDUg: Number(document.getElementById('setSuppVitD').value) || 25,
        omega3G: Number(document.getElementById('setSuppOmega3').value) || 1.0
      };
      state.crockery = {
        plateCm: Number(document.getElementById('calPlateCm').value) || 27,
        bowlMl: Number(document.getElementById('calBowlMl').value) || 600,
        shakerMl: Number(document.getElementById('calShakerMl').value) || 700
      };
      state.ai = {
        apiKey: document.getElementById('aiApiKeyInput').value.trim(),
        model: document.getElementById('aiModelSelect').value,
        usdaKey: document.getElementById('usdaApiKeyInput').value.trim()
      };
      saveState();
      closeAllModals();
      renderAll();
      showToast('Settings & supplement doses saved');
    });

    document.getElementById('btnExportJson').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `macro-hub-backup-${getLocalDateStr()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('JSON backup downloaded');
    });

    document.getElementById('importJsonFile').addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const r = new FileReader();
      r.onload = () => {
        try {
          const parsed = JSON.parse(String(r.result));
          if (!parsed || !Array.isArray(parsed.meals) || !parsed.targets) throw new Error('Invalid backup');
          state = { ...DB.getDefaultStarterState(), ...parsed, version: 3 };
          saveState();
          applyTheme(state.theme || 'dark');
          closeAllModals();
          renderAll();
          showToast('Backup restored!');
        } catch (_) {
          showToast('Import failed: invalid JSON file');
        }
      };
      r.readAsText(file);
    });

    document.getElementById('btnResetDefaults').addEventListener('click', () => {
      if (!confirm('Reset all meals, logs, stats, and plans back to athlete defaults?')) return;
      state = DB.getDefaultStarterState();
      saveState();
      applyTheme(state.theme);
      closeAllModals();
      renderAll();
      showToast('Reset to UK athlete defaults');
    });

    // ---- WEEKLY ZEPP SLEEP SYNC EVENTS ----
    document.getElementById('sleepBatchList').addEventListener('input', e => {
      const row = e.target.closest('.sleep-row');
      if (row) updateSleepRowPreview(row);
    });

    document.getElementById('zeppShotInput').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const img = await API.compressImageFile(f, 1400, 0.85);
        ui.zeppShotB64 = img.base64;
        const prev = document.getElementById('zeppShotPreview');
        prev.src = img.dataUrl;
        prev.style.display = 'block';
        document.getElementById('btnRunZeppOcr').style.display = 'inline-flex';
        document.getElementById('zeppOcrStatus').textContent = 'Screenshot ready — tap Extract to autofill the rows below.';
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('btnRunZeppOcr').addEventListener('click', async () => {
      if (!ui.zeppShotB64) return;
      if (!state.ai.apiKey) { openSettingsModal(); showToast('Add your free Google AI Studio key in Settings'); return; }
      const btn = document.getElementById('btnRunZeppOcr');
      const status = document.getElementById('zeppOcrStatus');
      btn.disabled = true;
      status.textContent = 'Reading Zepp sleep screenshot...';
      try {
        const res = await API.extractZeppSleepFromScreenshot({
          base64: ui.zeppShotB64,
          referenceDate: getLocalDateStr(),
          apiKey: state.ai.apiKey,
          model: state.ai.model
        });
        let applied = 0;
        (res.entries || []).forEach(ent => {
          const row = document.querySelector(`.sleep-row[data-sleep-date="${ent.date}"]`);
          if (row) {
            if (ent.bedtime) row.querySelector('.sb-bed').value = ent.bedtime;
            if (ent.wakeTime) row.querySelector('.sb-wake').value = ent.wakeTime;
            updateSleepRowPreview(row);
            if (!ent.bedtime && !ent.wakeTime && ent.sleepHrs) {
              row.querySelector('.sleep-dur-pill').textContent = `${ent.sleepHrs}h`;
              row.dataset.fallbackHrs = String(ent.sleepHrs);
            }
          }
          // Also persist entries older than 7 days directly
          if (!row && ent.date) {
            saveDailyCheckin(ent.date, {
              bedtime: ent.bedtime || undefined,
              wakeTime: ent.wakeTime || undefined,
              sleepHrs: ent.sleepHrs || computeSleepHours(ent.bedtime, ent.wakeTime)
            });
          }
          applied++;
        });
        status.textContent = `${res.note} Review below and tap Save Sleep Data.`;
        if (applied === 0) status.textContent = 'Could not read dates/times from screenshot — enter times manually below.';
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('sleepCsvInput').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const rows = API.parseSleepCsv(String(reader.result));
        if (!rows.length) return showToast('No sleep rows recognised in CSV');
        rows.forEach(ent => {
          saveDailyCheckin(ent.date, {
            bedtime: ent.bedtime || undefined,
            wakeTime: ent.wakeTime || undefined,
            sleepHrs: computeSleepHours(ent.bedtime, ent.wakeTime) ?? ent.sleepHrs
          });
          const domRow = document.querySelector(`.sleep-row[data-sleep-date="${ent.date}"]`);
          if (domRow) {
            if (ent.bedtime) domRow.querySelector('.sb-bed').value = ent.bedtime;
            if (ent.wakeTime) domRow.querySelector('.sb-wake').value = ent.wakeTime;
            updateSleepRowPreview(domRow);
          }
        });
        document.getElementById('zeppOcrStatus').textContent = `Imported ${rows.length} sleep nights from CSV.`;
        renderAll();
      };
      reader.readAsText(f);
    });

    document.getElementById('btnSaveSleepBatch').addEventListener('click', () => {
      document.querySelectorAll('#sleepBatchList .sleep-row').forEach(row => {
        const ds = row.dataset.sleepDate;
        const bedtime = row.querySelector('.sb-bed').value.trim();
        const wakeTime = row.querySelector('.sb-wake').value.trim();
        const fallbackHrs = Number(row.dataset.fallbackHrs) || null;
        if (bedtime || wakeTime || fallbackHrs) {
          saveDailyCheckin(ds, {
            bedtime: bedtime || undefined,
            wakeTime: wakeTime || undefined,
            sleepHrs: computeSleepHours(bedtime, wakeTime) ?? fallbackHrs ?? getDayCheckin(ds).sleepHrs
          });
        }
      });
      closeAllModals();
      renderAll();
      showToast('Zepp sleep schedule saved');
    });

    // ---- TAB 1: TODAY HYDRATION, SUPPS & CHECK-INS ----
    document.getElementById('btnBackToToday').addEventListener('click', () => {
      ui.activeDate = getLocalDateStr();
      ui.showSnacksWhenHit = false;
      renderToday();
    });

    const adjustWater = (delta) => {
      const ci = getDayCheckin(ui.activeDate);
      const next = Math.max(0, round0((ci.waterMl || 0) + delta));
      saveDailyCheckin(ui.activeDate, { waterMl: next });
      renderHydrationStrip(getDayCheckin(ui.activeDate));
    };
    document.getElementById('btnWaterAdd250').addEventListener('click', () => adjustWater(250));
    document.getElementById('btnWaterAdd500').addEventListener('click', () => adjustWater(500));
    document.getElementById('btnWaterSub250').addEventListener('click', () => adjustWater(-250));
    document.getElementById('ciMorningWater').addEventListener('change', e => {
      const checked = e.target.checked;
      const ci = getDayCheckin(ui.activeDate);
      const delta = checked ? 500 : -500;
      const nextWater = Math.max(0, round0((ci.waterMl || 0) + delta));
      saveDailyCheckin(ui.activeDate, { morningWaterDone: checked, waterMl: nextWater });
      renderHydrationStrip(getDayCheckin(ui.activeDate));
    });

    const bindSuppToggle = (elId, key) => {
      document.getElementById(elId).addEventListener('change', e => {
        const ci = getDayCheckin(ui.activeDate);
        const supps = { ...(ci.supps || {}), [key]: e.target.checked };
        saveDailyCheckin(ui.activeDate, { supps });
        renderAll();
      });
    };
    bindSuppToggle('ciSuppCreatine', 'creatine');
    bindSuppToggle('ciSuppVitD', 'vitD');
    bindSuppToggle('ciSuppOmega3', 'omega3');

    document.getElementById('ciWeight').addEventListener('change', e => {
      const v = Number(e.target.value);
      saveDailyCheckin(ui.activeDate, { weightKg: v > 0 ? round1(v) : null });
      renderAll();
      if (v > 0) showToast(`Logged weight: ${round1(v)} kg`);
    });
    document.getElementById('ciWaist').addEventListener('change', e => {
      const v = Number(e.target.value);
      saveDailyCheckin(ui.activeDate, { waistCm: v > 0 ? round1(v) : null });
      renderAll();
      if (v > 0) showToast(`Logged waist: ${round1(v)} cm`);
    });

    document.getElementById('ciActivityGroup').addEventListener('click', e => {
      const b = e.target.closest('.c-pill');
      if (!b) return;
      saveDailyCheckin(ui.activeDate, { activityTag: b.dataset.activity });
      renderAll();
    });
    document.getElementById('ciCaffeineGroup').addEventListener('click', e => {
      const b = e.target.closest('.c-pill');
      if (!b) return;
      saveDailyCheckin(ui.activeDate, { caffeineCutoff: b.dataset.caffeine });
      renderToday();
    });
    document.getElementById('ciMorningReadinessGroup').addEventListener('click', e => {
      const b = e.target.closest('.e-pill');
      if (!b) return;
      saveDailyCheckin(ui.activeDate, { morningReadiness: Number(b.dataset.mr) });
      renderToday();
    });
    document.getElementById('ciDailyEnergyGroup').addEventListener('click', e => {
      const b = e.target.closest('.e-pill');
      if (!b) return;
      saveDailyCheckin(ui.activeDate, { dailyEnergy: Number(b.dataset.de) });
      renderToday();
    });

    document.getElementById('btnQuickSnap').addEventListener('click', () => openCaptureModal('photo'));
    document.getElementById('btnQuickBarcode').addEventListener('click', () => openCaptureModal('barcode'));
    document.getElementById('btnOpenQuickAdd').addEventListener('click', () => {
      document.getElementById('formQuickAdd').reset();
      const now = getCurrentHHMM();
      document.getElementById('qaTime').value = now;
      document.getElementById('qaSlot').value = inferSlotFromTime(now);
      openModal('modalQuickAdd');
    });
    document.getElementById('btnJumpToAudit').addEventListener('click', () => {
      ui.insightsSub = 'audit';
      document.querySelectorAll('#insightsSubNav .pill').forEach(p => p.classList.toggle('active', p.dataset.isub === 'audit'));
      switchTab('insights');
    });

    document.getElementById('btnLoadPlannedDay').addEventListener('click', () => {
      const wk = getWeekdayKey(ui.activeDate);
      const dayObj = state.weekPlan[wk];
      if (!dayObj) return showToast('No meals planned for this weekday');
      const slotDefaultTimes = { breakfast: '08:00', lunch: '13:00', dinner: '19:00', snacks: '16:00' };
      const entries = [];
      DB.SLOTS.forEach(s => {
        (dayObj[s.key] || []).forEach(it => {
          const m = state.meals.find(x => x.id === it.mealId);
          if (!m) return;
          entries.push({
            name: m.name,
            mult: it.mult || 1,
            slot: SLOT_KEY_MAP[s.key],
            timeEaten: slotDefaultTimes[s.key] || getCurrentHHMM(),
            sourceMealId: m.id,
            ...scaleNutrition(mealPerServing(m), it.mult || 1)
          });
        });
      });
      if (!entries.length) return showToast('No meals planned for this weekday');
      addLogEntries(ui.activeDate, entries, `Loaded ${entries.length} planned meals`);
    });

    document.getElementById('quickMultGroup').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn');
      if (!b) return;
      ui.quickMult = Number(b.dataset.mult);
      document.querySelectorAll('#quickMultGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderQuickLogGrid();
    });
    document.getElementById('quickFilterPills').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.quickFilter = b.dataset.qfilter;
      document.querySelectorAll('#quickFilterPills .pill').forEach(x => x.classList.toggle('active', x === b));
      renderQuickLogGrid();
    });
    document.getElementById('quickSearch').addEventListener('input', renderQuickLogGrid);

    document.getElementById('quickLogGrid').addEventListener('click', e => {
      const btn = e.target.closest('[data-quick-log]');
      if (!btn) return;
      const m = state.meals.find(x => x.id === btn.dataset.quickLog);
      if (!m) return;
      const sc = scaleNutrition(mealPerServing(m), ui.quickMult);
      const nowTime = getCurrentHHMM();
      const slot = normalizeSlotName(m.defaultSlot) || inferSlotFromTime(nowTime);
      addLogEntries(
        ui.activeDate,
        [{ name: m.name, mult: ui.quickMult, slot, timeEaten: nowTime, sourceMealId: m.id, ...sc }],
        `Logged ${ui.quickMult !== 1 ? ui.quickMult + 'x ' : ''}${m.name}`
      );
    });

    document.getElementById('formQuickAdd').addEventListener('submit', e => {
      e.preventDefault();
      const name = document.getElementById('qaName').value.trim();
      const slot = document.getElementById('qaSlot').value || 'Snacks';
      const timeEaten = document.getElementById('qaTime').value || getCurrentHHMM();
      const kcal = round0(document.getElementById('qaKcal').value);
      const protein = round1(document.getElementById('qaProt').value);
      const carbs = round1(document.getElementById('qaCarb').value);
      const fat = round1(document.getElementById('qaFat').value);
      const fiber = round1(document.getElementById('qaFiber').value);
      const matched = DB.matchCofidFood(name);
      const micros = matched ? DB.scaleCofidNutrients(matched, kcal && matched.kcal ? (kcal / matched.kcal) * 100 : 120).micros : DB.emptyMicros();

      if (document.getElementById('qaSavePantry').checked) {
        state.meals.unshift({
          id: uid(), name, servings: 1, defaultSlot: slot.toLowerCase(), isPantryFix: true,
          ingredients: [{ name, qty: 1, unit: 'serving', aisle: 'Other', kcal, protein, carbs, fat, fiber, micros }]
        });
      }
      closeAllModals();
      addLogEntries(ui.activeDate, [{ name, slot, timeEaten, kcal, protein, carbs, fat, fiber, micros, mult: 1 }], `Logged ${name}`);
    });

    document.getElementById('gapContainer').addEventListener('click', e => {
      if (e.target.id === 'btnShowLightSnacks') { ui.showSnacksWhenHit = true; renderToday(); return; }
      const b = e.target.closest('[data-log-gap]');
      if (!b) return;
      const sug = (document.getElementById('gapContainer')._suggestions || [])[Number(b.dataset.logGap)];
      if (!sug) return;
      const nowTime = getCurrentHHMM();
      const entries = sug.items.map(it => ({
        name: it.meal.name,
        mult: it.mult,
        slot: 'Snacks',
        timeEaten: nowTime,
        sourceMealId: it.meal.id,
        ...it.nut
      }));
      addLogEntries(ui.activeDate, entries, `Logged gap fix: ${sug.label}`);
    });

    // Today grouped log actions & inline slot/time editing
    document.getElementById('todayLogList').addEventListener('click', e => {
      const del = e.target.closest('[data-del-log]');
      if (del) return deleteLogEntry(ui.activeDate, del.dataset.delLog);
      const dup = e.target.closest('[data-dup-log]');
      if (dup) {
        const orig = getDayLog(ui.activeDate).find(x => x.id === dup.dataset.dupLog);
        if (orig) addLogEntries(ui.activeDate, [{ ...orig, timeEaten: getCurrentHHMM() }], `Logged another ${orig.name}`);
      }
    });

    document.getElementById('todayLogList').addEventListener('change', e => {
      const timeInp = e.target.closest('[data-edit-time]');
      if (timeInp && timeInp.value) {
        updateLogEntry(ui.activeDate, timeInp.dataset.editTime, { timeEaten: timeInp.value });
        return;
      }
      const slotSel = e.target.closest('[data-edit-slot]');
      if (slotSel) {
        updateLogEntry(ui.activeDate, slotSel.dataset.editSlot, { slot: slotSel.value });
      }
    });

    document.getElementById('btnClearDay').addEventListener('click', () => {
      const prev = getDayLog(ui.activeDate).slice();
      if (!prev.length) return;
      state.logs[ui.activeDate] = [];
      saveState();
      renderAll();
      showToast('Cleared day', () => { state.logs[ui.activeDate] = prev; saveState(); renderAll(); });
    });

    // ---- CAPTURE MODAL EVENTS ----
    document.getElementById('captureModeGroup').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn');
      if (b) setCaptureMode(b.dataset.cmode);
    });

    document.getElementById('snapPhotoMain').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const img = await API.compressImageFile(f);
        ui.snapMainB64 = img.base64;
        document.getElementById('snapPreviewPair').style.display = 'grid';
        const el = document.getElementById('snapMainImg');
        el.src = img.dataUrl; el.style.display = 'block';
        document.getElementById('btnRunPhotoScan').disabled = false;
        document.getElementById('photoScanStatus').textContent = 'Ready — optionally add a 45° side photo or tap Identify.';
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('snapPhotoSide').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const img = await API.compressImageFile(f);
        ui.snapSideB64 = img.base64;
        document.getElementById('snapPreviewPair').style.display = 'grid';
        const el = document.getElementById('snapSideImg');
        el.src = img.dataUrl; el.style.display = 'block';
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('btnRunPhotoScan').addEventListener('click', async () => {
      if (!ui.snapMainB64) return;
      if (!state.ai.apiKey) { openSettingsModal(); showToast('Add your free Google AI Studio key first'); return; }
      const btn = document.getElementById('btnRunPhotoScan');
      const status = document.getElementById('photoScanStatus');
      btn.disabled = true;
      status.textContent = 'Identifying foods & cross-matching with UK CoFID database...';
      try {
        const res = await API.analyzePlatePhotos({
          mainBase64: ui.snapMainB64,
          sideBase64: ui.snapSideB64,
          crockeryLabel: document.getElementById('snapCrockery').value,
          note: document.getElementById('snapContextNote').value.trim(),
          apiKey: state.ai.apiKey,
          model: state.ai.model
        });
        ui.snapItemsData = res.items;
        document.getElementById('snapMealTitle').value = res.meal_name;
        document.getElementById('snapItemsList').innerHTML = res.items.map(it => `
          <div class="ing-card">
            <div class="flex-between mb-6">
              <input type="text" class="input sp-name" value="${esc(it.name)}" style="flex:1;" />
              <span class="badge badge-ai">${esc(it.verifiedSource)}</span>
            </div>
            <div class="form-row-5">
              <div><label class="small muted">Grams</label><input type="number" class="input sp-g" value="${it.grams}" /></div>
              <div><label class="small muted">kcal</label><input type="number" class="input sp-kcal" value="${it.kcal}" /></div>
              <div><label class="small muted">Prot</label><input type="number" class="input sp-prot" step="0.1" value="${it.protein}" /></div>
              <div><label class="small muted">Carb</label><input type="number" class="input sp-carb" step="0.1" value="${it.carbs}" /></div>
              <div><label class="small muted">Fat</label><input type="number" class="input sp-fat" step="0.1" value="${it.fat}" /></div>
            </div>
            <input type="hidden" class="sp-fib" value="${it.fiber}" />
          </div>
        `).join('');
        document.getElementById('photoReviewArea').style.display = 'block';
        document.getElementById('btnConfirmCapture').style.display = 'inline-flex';
        document.getElementById('btnConfirmCapture').textContent = 'Log Plate';
        status.textContent = res.confidence_note || 'Review items & toggle cooking oil/sauce chips if used:';
        renderSnapTotals();
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('oilChipGroup').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.oilIdx = Number(b.dataset.oil);
      document.querySelectorAll('#oilChipGroup .pill').forEach(x => x.classList.toggle('active', x === b));
      renderSnapTotals();
    });
    document.getElementById('sauceChipGroup').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.sauceIdx = Number(b.dataset.sauce);
      document.querySelectorAll('#sauceChipGroup .pill').forEach(x => x.classList.toggle('active', x === b));
      renderSnapTotals();
    });
    document.getElementById('snapItemsList').addEventListener('input', renderSnapTotals);

    document.getElementById('ocrLabelInput').addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const img = await API.compressImageFile(f, 1400, 0.86);
        ui.ocrB64 = img.base64;
        const prev = document.getElementById('ocrPreviewImg');
        prev.src = img.dataUrl; prev.style.display = 'block';
        document.getElementById('btnRunLabelOcr').disabled = false;
        document.getElementById('ocrStatus').textContent = 'Label captured — tap Extract Exact Pack Macros.';
      } catch (err) { showToast(err.message); }
    });

    document.getElementById('btnRunLabelOcr').addEventListener('click', async () => {
      if (!ui.ocrB64) return;
      if (!state.ai.apiKey) { openSettingsModal(); showToast('Add your free Google AI Studio key first'); return; }
      const btn = document.getElementById('btnRunLabelOcr');
      const status = document.getElementById('ocrStatus');
      btn.disabled = true;
      status.textContent = 'Reading per-100g UK nutrition table...';
      try {
        const parsed = await API.extractNutritionLabelOcr({ base64: ui.ocrB64, apiKey: state.ai.apiKey, model: state.ai.model });
        ui.ocrParsed = parsed;
        document.getElementById('ocrProdName').value = parsed.name;
        document.getElementById('ocrPortionG').value = parsed.defaultGrams;
        document.getElementById('ocrReviewArea').style.display = 'block';
        document.getElementById('btnConfirmCapture').style.display = 'inline-flex';
        document.getElementById('btnConfirmCapture').textContent = 'Log Pack Portion';
        status.textContent = `Extracted per 100g: ${parsed.kcal} kcal · ${parsed.protein}g P · ${parsed.carbs}g C · ${parsed.fat}g F`;
        renderOcrPreview();
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
      } finally {
        btn.disabled = false;
      }
    });
    document.getElementById('ocrPortionG').addEventListener('input', renderOcrPreview);

    document.getElementById('btnStartBarcodeCam').addEventListener('click', () => {
      const stage = document.getElementById('barcodeStage');
      const video = document.getElementById('barcodeVideo');
      const status = document.getElementById('barcodeStatus');
      stage.style.display = 'block';
      document.getElementById('btnStopBarcodeCam').style.display = 'inline-flex';
      status.textContent = 'Point rear camera at UK product barcode...';
      API.BarcodeScanner.start(
        video,
        (code) => {
          stage.style.display = 'none';
          document.getElementById('btnStopBarcodeCam').style.display = 'none';
          document.getElementById('barcodeManualInput').value = code;
          performBarcodeLookup(code);
        },
        (errMsg) => {
          stage.style.display = 'none';
          document.getElementById('btnStopBarcodeCam').style.display = 'none';
          status.textContent = errMsg;
        }
      );
    });
    document.getElementById('btnStopBarcodeCam').addEventListener('click', () => {
      API.BarcodeScanner.stop();
      document.getElementById('barcodeStage').style.display = 'none';
      document.getElementById('btnStopBarcodeCam').style.display = 'none';
      document.getElementById('barcodeStatus').textContent = 'Scanner stopped.';
    });
    document.getElementById('btnLookupManualBarcode').addEventListener('click', () => {
      const code = document.getElementById('barcodeManualInput').value.trim();
      if (code) performBarcodeLookup(code);
    });

    document.getElementById('barcodeResultCard').addEventListener('input', e => {
      if (e.target.id !== 'bcPortionG' || !ui.barcodeFound) return;
      const g = Math.max(1, Number(e.target.value) || 0);
      const f = g / 100;
      const p = ui.barcodeFound;
      document.getElementById('bcLiveMacros').textContent = `${round0(p.kcal * f)} kcal · ${round1(p.protein * f)}g P · ${round1(p.carbs * f)}g C · ${round1(p.fat * f)}g F`;
    });

    document.getElementById('barcodeResultCard').addEventListener('click', e => {
      if (!ui.barcodeFound) return;
      const p = ui.barcodeFound;
      const g = Math.max(1, Number(document.getElementById('bcPortionG').value) || 100);
      const sc = scaleNutrition(p, g / 100);
      const label = p.brand ? `${p.name} (${p.brand})` : p.name;

      if (e.target.id === 'btnLogBarcodeItem') {
        closeAllModals();
        addLogEntries(ui.activeDate, [{ name: `${label} (${g}g)`, mult: 1, ...sc }], `Logged ${label}`);
      } else if (e.target.id === 'btnSaveBarcodePantry') {
        state.meals.unshift({
          id: uid(), name: `${label} (${g}g)`, servings: 1, defaultSlot: 'snacks', isPantryFix: true,
          ingredients: [{ name: label, qty: g, unit: 'g', aisle: 'Other', ...sc }]
        });
        saveState(); renderAll(); showToast(`Saved "${label}" to Pantry Fixes`);
      }
    });

    document.getElementById('btnConfirmCapture').addEventListener('click', () => {
      if (ui.captureMode === 'photo') {
        const { items, totals } = readSnapItemsWithAdjustments();
        const title = document.getElementById('snapMealTitle').value.trim() || 'Snapped Meal';
        if (document.getElementById('snapSaveLibrary').checked) {
          state.meals.unshift({ id: uid(), name: title, servings: 1, defaultSlot: 'lunch', isPantryFix: false, ingredients: items });
        }
        closeAllModals();
        addLogEntries(ui.activeDate, [{ name: title, mult: 1, ...totals }], `Logged ${title} (${totals.kcal} kcal)`);
      } else if (ui.captureMode === 'ocr' && ui.ocrParsed) {
        const name = document.getElementById('ocrProdName').value.trim() || ui.ocrParsed.name;
        const g = Math.max(1, Number(document.getElementById('ocrPortionG').value) || 100);
        const aisle = document.getElementById('ocrAisle').value || 'Other';
        const sc = scaleNutrition(ui.ocrParsed, g / 100);
        if (document.getElementById('ocrSavePantry').checked) {
          state.meals.unshift({
            id: uid(), name: `${name} (${g}g)`, servings: 1, defaultSlot: 'snacks', isPantryFix: true,
            ingredients: [{ name, qty: g, unit: 'g', aisle, ...sc }]
          });
        }
        closeAllModals();
        addLogEntries(ui.activeDate, [{ name: `${name} (${g}g)`, mult: 1, ...sc }], `Logged ${name} (${sc.kcal} kcal)`);
      }
    });

    // ---- TAB 2: FOODS & LOOKUP ----
    document.getElementById('foodsSubNav').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.foodsSub = b.dataset.sub;
      document.querySelectorAll('#foodsSubNav .pill').forEach(x => x.classList.toggle('active', x === b));
      renderFoodsTab();
    });
    document.getElementById('librarySearch').addEventListener('input', renderFoodsTab);
    document.getElementById('btnNewMeal').addEventListener('click', () => openMealBuilder());

    document.getElementById('mealsLibraryList').addEventListener('click', e => {
      const logB = e.target.closest('[data-lib-log]');
      if (logB) {
        const m = state.meals.find(x => x.id === logB.dataset.libLog);
        if (m) {
          const nowTime = getCurrentHHMM();
          addLogEntries(ui.activeDate, [{ name: m.name, mult: 1, slot: normalizeSlotName(m.defaultSlot) || inferSlotFromTime(nowTime), timeEaten: nowTime, sourceMealId: m.id, ...mealPerServing(m) }], `Logged ${m.name}`);
        }
        return;
      }
      const edB = e.target.closest('[data-lib-edit]');
      if (edB) return openMealBuilder(edB.dataset.libEdit);
      const togB = e.target.closest('[data-lib-toggle]');
      if (togB) {
        const m = state.meals.find(x => x.id === togB.dataset.libToggle);
        if (m) { m.isPantryFix = !m.isPantryFix; saveState(); renderAll(); showToast(m.isPantryFix ? 'Pinned as Pantry Fix' : 'Moved to Saved Meals'); }
        return;
      }
      const delB = e.target.closest('[data-lib-del]');
      if (delB) {
        const idx = state.meals.findIndex(x => x.id === delB.dataset.libDel);
        if (idx === -1) return;
        const rm = state.meals.splice(idx, 1)[0];
        saveState(); renderAll();
        showToast(`Deleted "${rm.name}"`, () => { state.meals.splice(idx, 0, rm); saveState(); renderAll(); });
      }
    });

    document.getElementById('lookupSourceGroup').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn');
      if (!b) return;
      ui.lookupSource = b.dataset.source;
      ui.lookupResults = [];
      document.querySelectorAll('#lookupSourceGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      updateLookupHint();
      runVerifiedLookup(document.getElementById('lookupQuery').value);
    });

    const lkInput = document.getElementById('lookupQuery');
    lkInput.addEventListener('input', () => {
      clearTimeout(ui.lookupTimer);
      ui.lookupTimer = setTimeout(() => runVerifiedLookup(lkInput.value), ui.lookupSource === 'cofid' ? 120 : 520);
    });
    document.getElementById('btnRunLookup').addEventListener('click', () => runVerifiedLookup(lkInput.value));

    document.getElementById('lookupResults').addEventListener('input', e => {
      const inp = e.target.closest('.lk-grams');
      if (!inp) return;
      const p = ui.lookupResults[Number(inp.dataset.lkG)];
      if (!p) return;
      const f = Math.max(1, Number(inp.value) || 0) / 100;
      inp.closest('.lookup-card').querySelector('.lk-live').textContent =
        `${round0(p.kcal * f)} kcal · ${round1(p.protein * f)}g P · ${round1(p.carbs * f)}g C · ${round1(p.fat * f)}g F`;
    });

    document.getElementById('lookupResults').addEventListener('click', e => {
      const b = e.target.closest('[data-lk-act]');
      if (!b) return;
      const p = ui.lookupResults[Number(b.dataset.lidx)];
      if (!p) return;
      const g = Math.max(1, Number(b.closest('.lookup-card').querySelector('.lk-grams').value) || 100);
      const sc = scaleNutrition(p, g / 100);
      const act = b.dataset.lkAct;
      if (act === 'log') {
        addLogEntries(ui.activeDate, [{ name: `${p.name} (${g}g)`, mult: 1, ...sc }], `Logged ${p.name}`);
      } else if (act === 'pantry') {
        state.meals.unshift({
          id: uid(), name: `${p.name} (${g}g)`, servings: 1, defaultSlot: 'snacks', isPantryFix: true,
          ingredients: [{ name: p.name, qty: g, unit: 'g', aisle: p.aisle || 'Other', ...sc }]
        });
        saveState(); renderAll(); showToast(`Saved "${p.name}" to Pantry Fixes`);
      } else if (act === 'builder') {
        openMealBuilder(null, { name: p.name, qty: g, unit: 'g', aisle: p.aisle || 'Other', ...sc });
      }
    });

    const updateRc = () => {
      const factor = Number(document.getElementById('rcType').value) || 1;
      const g = Number(document.getElementById('rcInputG').value) || 0;
      const dir = document.getElementById('rcDir').value;
      if (!g) { document.getElementById('rcOutput').textContent = ''; return; }
      const out = dir === 'cookedToRaw' ? round0(g / factor) : round0(g * factor);
      document.getElementById('rcOutput').textContent = dir === 'cookedToRaw'
        ? `${g}g cooked ≈ ${out}g raw / dry (enter ${out}g if using raw/dry nutrition labels)`
        : `${g}g raw / dry ≈ ${out}g cooked weight`;
    };
    document.getElementById('rcType').addEventListener('change', updateRc);
    document.getElementById('rcInputG').addEventListener('input', updateRc);
    document.getElementById('rcDir').addEventListener('change', updateRc);

    document.getElementById('btnAddIngRow').addEventListener('click', () => { appendIngRow(); updateMbPreview(); });
    document.getElementById('mbIngredientsList').addEventListener('click', e => {
      const rm = e.target.closest('.ing-remove');
      if (!rm) return;
      if (document.querySelectorAll('#mbIngredientsList .ing-card').length <= 1) return showToast('Keep at least one ingredient');
      rm.closest('.ing-card').remove();
      updateMbPreview();
    });
    document.getElementById('formMealBuilder').addEventListener('input', updateMbPreview);
    document.getElementById('formMealBuilder').addEventListener('submit', e => {
      e.preventDefault();
      const id = document.getElementById('mbId').value;
      const name = document.getElementById('mbName').value.trim();
      const servings = Math.max(1, Number(document.getElementById('mbServings').value) || 1);
      const defaultSlot = document.getElementById('mbDefaultSlot').value;
      const isPantryFix = document.getElementById('mbIsPantry').checked;
      const ingredients = readMbIngredients();
      if (!name || !ingredients.length) return showToast('Add a name and ingredient');
      if (id) {
        const m = state.meals.find(x => x.id === id);
        if (m) Object.assign(m, { name, servings, defaultSlot, isPantryFix, ingredients });
      } else {
        state.meals.unshift({ id: uid(), name, servings, defaultSlot, isPantryFix, ingredients });
      }
      saveState(); closeAllModals(); renderAll(); showToast(`Saved "${name}"`);
    });

    // ---- TAB 3: PLAN & SHOP + AI COACH ----
    const runCoach = async (mode, btn) => {
      if (!state.ai.apiKey) { openSettingsModal(); showToast('Add your free Google AI Studio key in Settings'); return; }
      const orig = btn.textContent;
      btn.disabled = true; btn.textContent = 'Analysing...';
      try {
        const today = getLocalDateStr();
        const recentDays = [];
        for (let i = 6; i >= 0; i--) {
          const ds = shiftDate(today, -i);
          const tot = getDayTotals(ds);
          const ci = getDayCheckin(ds);
          const gap = computeMealBedtimeGap(getDayLog(shiftDate(ds, -1)), ci.bedtime);
          recentDays.push({
            date: ds,
            kcal: tot.kcal,
            protein: tot.protein,
            fiber: tot.fiber,
            weightKg: ci.weightKg || null,
            waistCm: ci.waistCm || null,
            activityTag: ci.activityTag || 'Rest',
            caffeineCutoff: ci.caffeineCutoff || 'None',
            bedtime: ci.bedtime || null,
            wakeTime: ci.wakeTime || null,
            sleepHrs: getCheckinSleepHrs(ci),
            mealBedtimeGapHrs: gap ? gap.gapHrs : null,
            morningReadiness: ci.morningReadiness || null,
            dailyEnergy: getCheckinDailyEnergy(ci)
          });
        }
        const audit = computeRollingAudit(7).items;
        const weekSummary = DB.DAYS.map(d => ({ day: d.label, ...getPlannedDayTotals(d.key) }));
        const mealsCatalog = state.meals.map(m => ({ ...m, perServing: mealPerServing(m) }));

        ui.lastCoachResult = await API.runAiNutritionCoach({
          mode, profile: state.profile, targets: state.targets,
          recentDays, nutrientAudit: audit, weekSummary, meals: mealsCatalog,
          apiKey: state.ai.apiKey, model: state.ai.model
        });
        renderWeekTab();
        renderInsightsTab();
        showToast('AI Coach recommendations ready');
      } catch (err) {
        showToast(err.message || 'AI Coach failed');
      } finally {
        btn.disabled = false; btn.textContent = orig;
      }
    };

    document.getElementById('btnCoachWeek').addEventListener('click', e => runCoach('weekly rotation', e.currentTarget));
    document.getElementById('btnCoachInsights').addEventListener('click', e => runCoach('energy & micronutrient audit', e.currentTarget));

    document.addEventListener('click', e => {
      if (!e.target.closest('[data-apply-coach-week]') || !ui.lastCoachResult?.recommended_week) return;
      const prev = JSON.parse(JSON.stringify(state.weekPlan));
      const validIds = new Set(state.meals.map(m => m.id));
      const next = DB.createEmptyWeekPlan();
      DB.DAYS.forEach(d => {
        const src = ui.lastCoachResult.recommended_week[d.key];
        if (!src) return;
        DB.SLOTS.forEach(s => {
          next[d.key][s.key] = (src[s.key] || [])
            .filter(it => it && validIds.has(it.mealId))
            .map(it => ({ mealId: it.mealId, mult: [0.5, 1, 1.5, 2].includes(Number(it.mult)) ? Number(it.mult) : 1 }));
        });
      });
      state.weekPlan = next;
      saveState(); renderWeekTab();
      showToast('Applied AI suggested week plan', () => { state.weekPlan = prev; saveState(); renderWeekTab(); });
    });

    document.getElementById('weekSubNav').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.weekSub = b.dataset.wsub;
      document.querySelectorAll('#weekSubNav .pill').forEach(x => x.classList.toggle('active', x === b));
      renderWeekTab();
    });

    document.getElementById('weekPlannerView').addEventListener('click', e => {
      const addB = e.target.closest('[data-add-slot]');
      if (addB) {
        const [day, slot] = addB.dataset.addSlot.split('|');
        ui.assignTarget = { day, slot, mult: 1 };
        document.getElementById('assignSlotTitle').textContent = `Add to ${day.toUpperCase()} — ${slot}`;
        document.getElementById('assignSearch').value = '';
        document.querySelectorAll('#assignMultGroup .seg-btn').forEach(x => x.classList.toggle('active', Number(x.dataset.amult) === 1));
        renderAssignList();
        openModal('modalAssignSlot');
        return;
      }
      const delB = e.target.closest('[data-del-slot]');
      if (delB) {
        const [day, slot, idx] = delB.dataset.delSlot.split('|');
        state.weekPlan[day][slot].splice(Number(idx), 1);
        saveState(); renderWeekTab(); return;
      }
      const logB = e.target.closest('[data-log-week-day]');
      if (logB) {
        const dayObj = state.weekPlan[logB.dataset.logWeekDay];
        const slotTimes = { breakfast: '08:00', lunch: '13:00', dinner: '19:00', snacks: '16:00' };
        const entries = [];
        DB.SLOTS.forEach(s => (dayObj[s.key] || []).forEach(it => {
          const m = state.meals.find(x => x.id === it.mealId);
          if (m) entries.push({ name: m.name, mult: it.mult || 1, slot: SLOT_KEY_MAP[s.key], timeEaten: slotTimes[s.key], sourceMealId: m.id, ...scaleNutrition(mealPerServing(m), it.mult || 1) });
        }));
        if (entries.length) addLogEntries(ui.activeDate, entries, `Logged ${entries.length} meals to Today`);
      }
    });

    document.getElementById('weekPlannerView').addEventListener('change', e => {
      const sel = e.target.closest('[data-slot-mult]');
      if (!sel) return;
      const [day, slot, idx] = sel.dataset.slotMult.split('|');
      state.weekPlan[day][slot][Number(idx)].mult = Number(sel.value);
      saveState(); renderWeekTab();
    });

    function renderAssignList() {
      const q = document.getElementById('assignSearch').value.trim().toLowerCase();
      const mult = ui.assignTarget.mult;
      document.getElementById('assignMealList').innerHTML = state.meals
        .filter(m => !q || m.name.toLowerCase().includes(q))
        .map(m => {
          const sc = scaleNutrition(mealPerServing(m), mult);
          return `
            <button type="button" class="quick-row" data-pick-assign="${m.id}">
              <div style="min-width:0; flex:1;">
                <div class="quick-title">${esc(m.name)}</div>
                <div class="quick-meta"><strong>${sc.kcal} kcal</strong> · ${sc.protein}g P</div>
              </div>
              <div class="plus-icon">+</div>
            </button>
          `;
        }).join('') || `<div class="empty-state">No matches.</div>`;
    }

    document.getElementById('assignMultGroup').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn');
      if (!b) return;
      ui.assignTarget.mult = Number(b.dataset.amult);
      document.querySelectorAll('#assignMultGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderAssignList();
    });
    document.getElementById('assignSearch').addEventListener('input', renderAssignList);
    document.getElementById('assignMealList').addEventListener('click', e => {
      const b = e.target.closest('[data-pick-assign]');
      if (!b) return;
      const { day, slot, mult } = ui.assignTarget;
      state.weekPlan[day][slot].push({ mealId: b.dataset.pickAssign, mult });
      saveState(); renderWeekTab(); showToast('Added to week plan');
    });

    document.getElementById('btnOpenCopyDay').addEventListener('click', () => {
      document.getElementById('copyFromDay').innerHTML = DB.DAYS.map(d => `<option value="${d.key}">${d.label}</option>`).join('');
      document.getElementById('copyToCheckboxes').innerHTML = DB.DAYS.map(d => `
        <label class="pill" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
          <input type="checkbox" class="copy-day-cb" value="${d.key}" style="accent-color:var(--accent);" /><span>${d.short}</span>
        </label>
      `).join('');
      openModal('modalCopyDay');
    });
    document.getElementById('btnSelectWeekdays').addEventListener('click', () => {
      document.querySelectorAll('.copy-day-cb').forEach(cb => { cb.checked = ['mon', 'tue', 'wed', 'thu', 'fri'].includes(cb.value); });
    });
    document.getElementById('btnSelectAllDays').addEventListener('click', () => {
      document.querySelectorAll('.copy-day-cb').forEach(cb => { cb.checked = true; });
    });
    document.getElementById('btnConfirmCopyDay').addEventListener('click', () => {
      const from = document.getElementById('copyFromDay').value;
      const targets = Array.from(document.querySelectorAll('.copy-day-cb:checked')).map(c => c.value).filter(d => d !== from);
      if (!targets.length) return showToast('Select at least one day');
      const src = JSON.stringify(state.weekPlan[from]);
      targets.forEach(t => { state.weekPlan[t] = JSON.parse(src); });
      saveState(); closeAllModals(); renderWeekTab(); showToast(`Copied ${from.toUpperCase()} to ${targets.length} days`);
    });

    const renderTemplates = () => {
      document.getElementById('templatesList').innerHTML = state.weekTemplates.map(t => `
        <div class="entry-row">
          <strong class="small-strong">${esc(t.name)}</strong>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-primary" data-load-tpl="${t.id}">Load</button>
            <button type="button" class="btn btn-xs btn-danger" data-del-tpl="${t.id}">&times;</button>
          </div>
        </div>
      `).join('') || `<div class="empty-state">No saved templates yet.</div>`;
    };
    document.getElementById('btnOpenTemplates').addEventListener('click', () => { renderTemplates(); openModal('modalTemplates'); });
    document.getElementById('btnSaveTemplate').addEventListener('click', () => {
      const name = document.getElementById('newTemplateName').value.trim();
      if (!name) return showToast('Enter a template name');
      state.weekTemplates.unshift({ id: uid(), name, plan: JSON.parse(JSON.stringify(state.weekPlan)) });
      saveState(); document.getElementById('newTemplateName').value = ''; renderTemplates(); showToast('Saved template');
    });
    document.getElementById('templatesList').addEventListener('click', e => {
      const ld = e.target.closest('[data-load-tpl]');
      if (ld) {
        const t = state.weekTemplates.find(x => x.id === ld.dataset.loadTpl);
        if (t) { state.weekPlan = JSON.parse(JSON.stringify(t.plan)); saveState(); closeAllModals(); renderWeekTab(); showToast(`Loaded "${t.name}"`); }
        return;
      }
      const dl = e.target.closest('[data-del-tpl]');
      if (dl) { state.weekTemplates = state.weekTemplates.filter(x => x.id !== dl.dataset.delTpl); saveState(); renderTemplates(); }
    });
    document.getElementById('btnClearWeekPlan').addEventListener('click', () => {
      const prev = JSON.parse(JSON.stringify(state.weekPlan));
      state.weekPlan = DB.createEmptyWeekPlan();
      saveState(); closeAllModals(); renderWeekTab();
      showToast('Cleared week plan', () => { state.weekPlan = prev; saveState(); renderWeekTab(); });
    });

    document.getElementById('shoppingListContainer').addEventListener('click', e => {
      const r = e.target.closest('[data-shop-toggle]');
      if (!r) return;
      const k = r.dataset.shopToggle;
      state.shoppingChecked[k] = !state.shoppingChecked[k];
      saveState(); renderWeekTab();
    });
    document.getElementById('btnToggleHideChecked').addEventListener('click', () => { ui.hideCheckedShop = !ui.hideCheckedShop; renderWeekTab(); });
    document.getElementById('btnUncheckAll').addEventListener('click', () => { state.shoppingChecked = {}; saveState(); renderWeekTab(); });
    document.getElementById('btnCopyShopList').addEventListener('click', async () => {
      const shop = generateShoppingList();
      if (!shop.total) return showToast('Shopping list is empty');
      const lines = ['MACROHUB UK SHOPPING LIST', ''];
      DB.AISLES.forEach(a => {
        if (!shop.grouped[a].length) return;
        lines.push(`=== ${a.toUpperCase()} ===`);
        shop.grouped[a].forEach(it => lines.push(`${state.shoppingChecked[it.key] ? '[x]' : '[ ]'} ${it.name} — ${formatQty(it.qty, it.unit)}`));
        lines.push('');
      });
      showToast((await copyClipboard(lines.join('\n').trim())) ? 'Copied shopping list!' : 'Copy failed');
    });

    // ---- TAB 4: INSIGHTS & TDEE RESET ----
    document.getElementById('insightsSubNav').addEventListener('click', e => {
      const b = e.target.closest('.pill');
      if (!b) return;
      ui.insightsSub = b.dataset.isub;
      document.querySelectorAll('#insightsSubNav .pill').forEach(x => x.classList.toggle('active', x === b));
      renderInsightsTab();
    });
    document.getElementById('insightsRangeGroup').addEventListener('click', e => {
      const b = e.target.closest('.seg-btn');
      if (!b) return;
      ui.insightsRange = Number(b.dataset.range);
      document.querySelectorAll('#insightsRangeGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderInsightsTab();
    });

    document.getElementById('btnResetTdeeBaseline').addEventListener('click', () => {
      const prev = state.tdeeResetDate;
      state.tdeeResetDate = getLocalDateStr();
      saveState();
      renderTrendsAndTdee();
      showToast('TDEE baseline reset to today (pre-creatine weights ignored)', () => {
        state.tdeeResetDate = prev;
        saveState();
        renderTrendsAndTdee();
      });
    });

    document.getElementById('adaptiveTdeeContainer').addEventListener('click', e => {
      if (e.target.closest('#btnClearTdeeReset')) {
        state.tdeeResetDate = null;
        saveState();
        renderTrendsAndTdee();
        showToast('Cleared TDEE baseline reset');
        return;
      }
      const b = e.target.closest('#btnApplyAdaptiveTarget');
      if (!b) return;
      const newKcal = Number(b.dataset.kcal);
      if (!newKcal) return;
      state.targets.kcal = newKcal;
      state.targets.carbs = Math.max(100, Math.round((newKcal - state.targets.protein * 4 - state.targets.fat * 9) / 4));
      saveState(); renderAll(); showToast(`Updated target to ${newKcal} kcal`);
    });

    const onChartBarClick = e => {
      const bar = e.target.closest('[data-pick-hist-date]');
      if (!bar) return;
      ui.historyDate = bar.dataset.pickHistDate;
      ui.insightsSub = 'days';
      document.querySelectorAll('#insightsSubNav .pill').forEach(x => x.classList.toggle('active', x.dataset.isub === 'days'));
      renderInsightsTab();
    };
    document.getElementById('kcalChartContainer').addEventListener('click', onChartBarClick);
    document.getElementById('protChartContainer').addEventListener('click', onChartBarClick);

    document.getElementById('btnHistPrev').addEventListener('click', () => { ui.historyDate = shiftDate(ui.historyDate, -1); renderPastDaysInspector(); });
    document.getElementById('btnHistNext').addEventListener('click', () => { ui.historyDate = shiftDate(ui.historyDate, 1); renderPastDaysInspector(); });
    document.getElementById('btnHistToday').addEventListener('click', () => { ui.historyDate = getLocalDateStr(); renderPastDaysInspector(); });
    document.getElementById('histDatePicker').addEventListener('change', e => { if (e.target.value) { ui.historyDate = e.target.value; renderPastDaysInspector(); } });
    document.getElementById('histDayLogList').addEventListener('click', e => {
      const d = e.target.closest('[data-hist-del]');
      if (d) deleteLogEntry(ui.historyDate, d.dataset.histDel);
    });
    document.getElementById('btnEditDayInToday').addEventListener('click', () => {
      ui.activeDate = ui.historyDate;
      ui.showSnacksWhenHit = false;
      switchTab('today');
    });
  }

  // Expose pure helpers on window.MacroCalc for console verification / unit checks
  window.MacroCalc = {
    computeEwmaWeights,
    computeSleepHours,
    computeMealBedtimeGap,
    computeWakeDrift,
    resolveEntryMeta
  };

  // ==================== INIT & SERVICE WORKER ====================
  function init() {
    applyTheme(state.theme || 'dark');
    updateOnlineBadge();
    bindEvents();
    renderAll();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();