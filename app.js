/* MacroHub v5 — Part 2A: State, Core Math, Food Bank, Pre-Log Engine & Renderers */
(function () {
  'use strict';

  const DB = window.MacroDB;
  const API = window.MacroAPIs;
  const STORAGE_KEY = 'macroHub_v2';

  const LOG_SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  const SLOT_KEY_MAP = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snacks: 'Snacks' };
  const GOAL_LABELS = { lean_bulk: 'Lean Bulk', steady_bulk: 'Steady Bulk', maintain: 'Maintain', cut: 'Fat Loss' };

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

  // ==================== UTILITIES ====================
  const uid = () => 'id_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const round0 = (n) => Math.round(Number(n) || 0);
  const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function getLocalDateStr(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function getCurrentHHMM(d = new Date()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function parseLocalDate(ds) { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d); }
  function shiftDate(ds, delta) { const d = parseLocalDate(ds); d.setDate(d.getDate() + delta); return getLocalDateStr(d); }
  function formatDateHuman(ds) {
    return parseLocalDate(ds).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }
  function getWeekdayKey(ds) { return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][parseLocalDate(ds).getDay()]; }

  function parseTimeToMins(hhmm) {
    const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    return (h >= 0 && h <= 23 && min >= 0 && min <= 59) ? h * 60 + min : null;
  }
  function formatMinsAsHHMM(mins) {
    const w = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${String(Math.floor(w / 60)).padStart(2, '0')}:${String(w % 60).padStart(2, '0')}`;
  }
  function formatDurationHM(mins) {
    if (mins === null || mins === undefined || !Number.isFinite(mins)) return '—';
    const c = Math.max(0, Math.round(mins));
    return `${Math.floor(c / 60)}h ${String(c % 60).padStart(2, '0')}m`;
  }
  function normalizeSlotName(raw) { return raw ? (SLOT_KEY_MAP[String(raw).trim().toLowerCase()] || null) : null; }
  function inferSlotFromTime(hhmm) {
    const mins = parseTimeToMins(hhmm);
    if (mins === null) return 'Snacks';
    if (mins < 660) return 'Breakfast';
    if (mins < 930) return 'Lunch';
    if (mins < 1230) return 'Dinner';
    return 'Snacks';
  }
  function resolveEntryMeta(entry) {
    let timeEaten = entry && parseTimeToMins(entry.timeEaten) !== null ? entry.timeEaten : '';
    if (!timeEaten) timeEaten = (entry && entry.ts && Number.isFinite(Number(entry.ts))) ? getCurrentHHMM(new Date(Number(entry.ts))) : '12:00';
    return { slot: normalizeSlotName(entry && entry.slot) || inferSlotFromTime(timeEaten), timeEaten };
  }

  function addMicros(a, b, mult = 1) {
    const out = DB.emptyMicros();
    DB.MICRO_KEYS.forEach(k => { out[k] = round2((Number(a && a[k]) || 0) + (Number(b && b[k]) || 0) * mult); });
    return out;
  }
  function scaleMicros(m, mult) {
    const out = DB.emptyMicros();
    DB.MICRO_KEYS.forEach(k => { out[k] = round2((Number(m && m[k]) || 0) * mult); });
    return out;
  }

  // ==================== ANALYTICAL HELPERS ====================
  function computeEwmaWeights(weighIns, alpha = 0.25) {
    const sorted = (weighIns || []).filter(w => w && Number(w.kg) > 0).slice().sort((a, b) => a.date.localeCompare(b.date));
    const out = [];
    let prev = null;
    for (const w of sorted) {
      const rawKg = Number(w.kg);
      let damp = rawKg, wasDampened = false;
      if (prev !== null) {
        const maxD = prev * 0.015, delta = rawKg - prev;
        if (Math.abs(delta) > maxD) { damp = prev + Math.sign(delta) * maxD; wasDampened = true; }
        prev = alpha * damp + (1 - alpha) * prev;
      } else prev = rawKg;
      out.push({ date: w.date, idx: w.idx, rawKg: round2(rawKg), ewma: round2(prev), wasDampened });
    }
    return out;
  }

  function computeSleepHours(bedtime, wakeTime) {
    const b = parseTimeToMins(bedtime), w = parseTimeToMins(wakeTime);
    if (b === null || w === null) return null;
    let diff = w - b;
    if (diff <= 0) diff += 1440;
    return round2(diff / 60);
  }

  function computeMealBedtimeGap(entries, bedtime) {
    const bedMins = parseTimeToMins(bedtime);
    if (bedMins === null || !Array.isArray(entries) || !entries.length) return null;
    const bedNorm = bedMins < 360 ? bedMins + 1440 : bedMins;
    const norm = entries.map(e => {
      const { timeEaten } = resolveEntryMeta(e);
      const mins = parseTimeToMins(timeEaten);
      if (mins === null) return null;
      return { kcal: Number(e.kcal) || 0, mins: (mins < 240 && bedMins < 360) ? mins + 1440 : mins, rawTime: timeEaten };
    }).filter(Boolean).sort((a, b) => a.mins - b.mins);
    if (!norm.length) return null;

    const occasions = [];
    for (const it of norm) {
      const prev = occasions[occasions.length - 1];
      if (prev && (it.mins - prev.endMins) <= 30) { prev.endMins = it.mins; prev.endTime = it.rawTime; prev.kcal += it.kcal; }
      else occasions.push({ startMins: it.mins, endMins: it.mins, endTime: it.rawTime, kcal: it.kcal });
    }
    const big = occasions.filter(o => o.kcal >= 400);
    if (!big.length) return null;
    const last = big[big.length - 1];
    const gapMins = Math.max(0, bedNorm - last.endMins);
    return { gapMins, gapHrs: round2(gapMins / 60), occasionKcal: round0(last.kcal), occasionTime: last.endTime, bedtime, isShort: gapMins < 120 };
  }

  function computeWakeDrift(list) {
    const mins = (list || []).map(c => parseTimeToMins(c && c.wakeTime)).filter(m => m !== null);
    if (mins.length < 2) return { count: mins.length, spreadMins: null, minTime: null, maxTime: null, isJetLag: false };
    const minM = Math.min(...mins), maxM = Math.max(...mins), spreadMins = maxM - minM;
    return { count: mins.length, spreadMins, minTime: formatMinsAsHHMM(minM), maxTime: formatMinsAsHHMM(maxM), isJetLag: spreadMins > 45 };
  }

  function mealPerServing(meal) {
    const serv = Math.max(1, Number(meal.servings) || 1);
    if (Array.isArray(meal.ingredients) && meal.ingredients.length) {
      let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0, micros = DB.emptyMicros();
      meal.ingredients.forEach(ing => {
        kcal += Number(ing.kcal) || 0; protein += Number(ing.protein) || 0;
        carbs += Number(ing.carbs) || 0; fat += Number(ing.fat) || 0; fiber += Number(ing.fiber) || 0;
        micros = addMicros(micros, DB.resolveIngredientMicros(ing), 1);
      });
      return { kcal: round0(kcal / serv), protein: round1(protein / serv), carbs: round1(carbs / serv), fat: round1(fat / serv), fiber: round1(fiber / serv), micros: scaleMicros(micros, 1 / serv) };
    }
    return { kcal: round0(meal.kcal), protein: round1(meal.protein), carbs: round1(meal.carbs), fat: round1(meal.fat), fiber: round1(meal.fiber), micros: scaleMicros(meal.micros || DB.emptyMicros(), 1) };
  }

  function scaleNutrition(n, mult) {
    return {
      kcal: round0((Number(n.kcal) || 0) * mult), protein: round1((Number(n.protein) || 0) * mult),
      carbs: round1((Number(n.carbs) || 0) * mult), fat: round1((Number(n.fat) || 0) * mult),
      fiber: round1((Number(n.fiber) || 0) * mult), micros: scaleMicros(n.micros || DB.emptyMicros(), mult)
    };
  }

  async function copyClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) { try { await navigator.clipboard.writeText(text); return true; } catch (_) {} }
    const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta); return ok;
  }

  // ==================== STATE & MIGRATION ====================
  // Life OS link: url + token of Jake's Life OS bridge (set from the "Connect MacroHub" link)
  const LIFEOS_DEFAULT = { url: '', token: '', useTargets: true, lastSyncAt: 0, lastError: '', dayType: '', targetsDate: '' };
  function loadState() {
    const def = DB.getDefaultStarterState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('macroHub_v1');
      if (!raw) return { ...def, lifeos: { ...LIFEOS_DEFAULT } };
      const p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return def;
      const meals = Array.isArray(p.meals) && p.meals.length ? p.meals : def.meals;
      const foodBank = Array.isArray(p.foodBank) && p.foodBank.length
        ? p.foodBank
        : DB.buildFoodBankFromMeals(meals, []);
      return {
        version: 4,
        theme: p.theme === 'light' ? 'light' : 'dark',
        profile: { ...def.profile, ...(p.profile || {}) },
        crockery: { ...def.crockery, ...(p.crockery || {}) },
        supplements: { ...def.supplements, ...(p.supplements || {}) },
        tdeeResetDate: typeof p.tdeeResetDate === 'string' && p.tdeeResetDate ? p.tdeeResetDate : null,
        ai: { ...def.ai, ...(p.ai || {}) },
        targets: { ...def.targets, ...(p.targets || {}) },
        foodBank,
        meals,
        logs: p.logs && typeof p.logs === 'object' ? p.logs : {},
        checkins: p.checkins && typeof p.checkins === 'object' ? p.checkins : {},
        weekPlan: p.weekPlan && typeof p.weekPlan === 'object' ? p.weekPlan : def.weekPlan,
        weekTemplates: Array.isArray(p.weekTemplates) ? p.weekTemplates : def.weekTemplates,
        shoppingChecked: p.shoppingChecked && typeof p.shoppingChecked === 'object' ? p.shoppingChecked : {},
        lifeos: { ...LIFEOS_DEFAULT, ...(p.lifeos && typeof p.lifeos === 'object' ? p.lifeos : {}) }
      };
    } catch (_) { return def; }
  }

  let state = loadState();
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (_) { showToast('Storage warning: browser localStorage is full'); }
    if (typeof lifeOsMarkDirty === 'function') lifeOsMarkDirty();
  }
  // Saves without queueing a Life OS sync (used by the sync itself)
  function saveStateQuiet() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  const ui = {
    activeTab: 'today',
    activeDate: getLocalDateStr(),
    checkinOpen: false,
    quickMult: 1,
    quickFilter: 'all',
    kitchenSub: 'foodbank',
    fbFilter: 'all',
    mealFilter: 'all',
    weekSub: 'planner',
    hideCheckedShop: false,
    healthSub: 'audit',
    insightsRange: 7,
    historyDate: getLocalDateStr(),
    assignTarget: { day: 'mon', slot: 'breakfast', mult: 1 },
    captureMode: 'photo',
    snapMainB64: '', snapSideB64: '', snapItemsData: [], oilIdx: 0, sauceIdx: 0,
    ocrB64: '', ocrParsed: null, barcodeFound: null,
    shopScanMode: 'barcode', shopOcrB64: '',
    zeppShotB64: '',
    lastCoachResult: null,
    showSnacksWhenHit: false,
    speechRec: null, isRecording: false,
    parsedRecipe: null,
    preLog: null, // Universal Pre-Log draft state
    toastTimer: null, undoFn: null
  };

  // ==================== TOAST & MODALS ====================
  function showToast(msg, undoFn = null) {
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = msg;
    ui.undoFn = undoFn;
    document.getElementById('toastUndo').style.display = undoFn ? 'inline-flex' : 'none';
    toast.classList.add('show');
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => { toast.classList.remove('show'); ui.undoFn = null; }, undoFn ? 4500 : 2800);
  }

  function openModal(id) {
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
    document.getElementById(id).classList.add('open');
  }

  function stopMicIfActive() {
    if (ui.speechRec && ui.isRecording) {
      try { ui.speechRec.stop(); } catch (_) {}
    }
    ui.isRecording = false;
    const btn = document.getElementById('btnToggleMic');
    if (btn) btn.classList.remove('recording');
    const lbl = document.getElementById('micBtnLabel');
    if (lbl) lbl.textContent = 'Start Voice Input';
    const st = document.getElementById('micStatusText');
    if (st) st.style.display = 'none';
  }

  function closeAllModals() {
    document.documentElement.classList.remove('modal-open');
    document.body.classList.remove('modal-open');
    stopMicIfActive();
    API.BarcodeScanner.stop();
    ['barcodeStage', 'shopBarcodeStage'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    ['btnStopBarcodeCam', 'btnStopShopCam'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
    document.querySelectorAll('.modal-backdrop.open').forEach(el => el.classList.remove('open'));
  }

  // ==================== DATA & LOGGING HELPERS ====================
  const getDayLog = (ds) => Array.isArray(state.logs[ds]) ? state.logs[ds] : [];
  const getDayCheckin = (ds) => (state.checkins && state.checkins[ds]) ? state.checkins[ds] : {};
  const getCheckinSleepHrs = (ci) => {
    if (!ci) return null;
    const c = computeSleepHours(ci.bedtime, ci.wakeTime);
    return c !== null ? c : (Number(ci.sleepHrs) > 0 ? round2(Number(ci.sleepHrs)) : null);
  };
  const getCheckinDailyEnergy = (ci) => ci ? (Number(ci.dailyEnergy) || Number(ci.energy) || null) : null;
  const getCheckinWaterTarget = (ci) => ((ci && ci.activityTag) || 'Rest') === 'Rest' ? 3000 : 3500;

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
    if (matched) return DB.scaleCofidNutrients(matched, entry.kcal && matched.kcal > 0 ? (entry.kcal / matched.kcal) * 100 : 120).micros;
    return DB.emptyMicros();
  }

  function getDayTotals(ds) {
    const log = getDayLog(ds);
    let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0, micros = DB.emptyMicros();
    log.forEach(item => {
      kcal += Number(item.kcal) || 0; protein += Number(item.protein) || 0;
      carbs += Number(item.carbs) || 0; fat += Number(item.fat) || 0; fiber += Number(item.fiber) || 0;
      micros = addMicros(micros, resolveEntryMicros(item), 1);
    });
    const ci = getDayCheckin(ds);
    const supps = ci.supps || {};
    const doses = state.supplements || { creatineG: 5, vitDUg: 25, omega3G: 1.0 };
    if (supps.vitD) micros.vitD = round2(micros.vitD + (Number(doses.vitDUg) || 25));
    if (supps.omega3) micros.omega3 = round2(micros.omega3 + (Number(doses.omega3G) || 1.0));
    return { kcal: round0(kcal), protein: round1(protein), carbs: round1(carbs), fat: round1(fat), fiber: round1(fiber), micros, count: log.length };
  }

  function addLogEntries(ds, entries, toastMsg) {
    if (!state.logs[ds]) state.logs[ds] = [];
    const addedIds = [];
    const nowTime = getCurrentHHMM();
    entries.forEach(e => {
      const timeEaten = (e.timeEaten && parseTimeToMins(e.timeEaten) !== null) ? e.timeEaten : nowTime;
      const slot = normalizeSlotName(e.slot) || inferSlotFromTime(timeEaten);
      const rec = {
        id: uid(), name: e.name, kcal: round0(e.kcal), protein: round1(e.protein),
        carbs: round1(e.carbs), fat: round1(e.fat), fiber: round1(e.fiber),
        micros: e.micros ? scaleMicros(e.micros, 1) : DB.emptyMicros(),
        mult: e.mult || 1, slot, timeEaten, sourceMealId: e.sourceMealId || null, ts: Date.now()
      };
      state.logs[ds].push(rec);
      addedIds.push(rec.id);
    });
    saveState(); renderAll();
    showToast(toastMsg, () => {
      state.logs[ds] = getDayLog(ds).filter(x => !addedIds.includes(x.id));
      saveState(); renderAll();
    });
  }

  function updateLogEntry(ds, id, patch) {
    const item = getDayLog(ds).find(e => e.id === id);
    if (!item) return;
    Object.assign(item, patch); saveState(); renderAll();
  }

  function deleteLogEntry(ds, id) {
    const list = getDayLog(ds), idx = list.findIndex(e => e.id === id);
    if (idx === -1) return;
    const rm = list.splice(idx, 1)[0];
    saveState(); renderAll();
    showToast(`Removed ${rm.name}`, () => { state.logs[ds].splice(idx, 0, rm); saveState(); renderAll(); });
  }

  function saveDailyCheckin(ds, patch) {
    const merged = { ...getDayCheckin(ds), ...patch };
    if (patch.bedtime !== undefined || patch.wakeTime !== undefined) {
      const h = computeSleepHours(merged.bedtime, merged.wakeTime);
      if (h !== null) merged.sleepHrs = h;
    }
    state.checkins[ds] = merged;
    if (patch.weightKg && Number(patch.weightKg) >= 30 && ds === getLocalDateStr()) state.profile.weightKg = Number(patch.weightKg);
    saveState();
  }

  function needsWeeklyWaistCheckin(refDate) {
    for (let i = 0; i < 7; i++) if (Number(getDayCheckin(shiftDate(refDate, -i)).waistCm) > 0) return false;
    return true;
  }

  function upsertFoodBankItem(item) {
    const cleanName = String(item.name || '').trim();
    if (!cleanName) return null;
    const byBarcode = item.barcode ? state.foodBank.find(x => x.barcode && x.barcode === item.barcode) : null;
    const byName = state.foodBank.find(x => x.name.toLowerCase() === cleanName.toLowerCase());
    const existing = item.id ? state.foodBank.find(x => x.id === item.id) : (byBarcode || byName);

    const record = {
      id: existing ? existing.id : ('fb_' + uid()),
      name: cleanName,
      brand: item.brand || (existing ? existing.brand : ''),
      barcode: item.barcode || (existing ? existing.barcode : ''),
      aisle: DB.AISLES.includes(item.aisle) ? item.aisle : (existing ? existing.aisle : 'Other'),
      inStock: item.inStock !== undefined ? Boolean(item.inStock) : true,
      defaultState: 'raw',
      cookedFactor: Number(item.cookedFactor) || DB.inferCookedFactor(cleanName),
      unitName: item.unitName || (existing ? existing.unitName : 'unit'),
      unitGrams: Math.max(1, round0(item.unitGrams || (existing ? existing.unitGrams : DB.inferUnitWeightHint(cleanName, 'unit')))),
      kcal: round0(item.kcal),
      protein: round1(item.protein),
      carbs: round1(item.carbs),
      fat: round1(item.fat),
      fiber: round1(item.fiber),
      micros: item.micros ? scaleMicros(item.micros, 1) : DB.resolveIngredientMicros({ name: cleanName, qty: 100, unit: 'g' }),
      updatedAt: Date.now()
    };

    if (existing) Object.assign(existing, record);
    else state.foodBank.unshift(record);
    saveState();
    return record;
  }

  // ==================== UNIVERSAL PRE-LOG IMPACT & SHORTFALL ENGINE ====================
  function openPreLogPreview({ mealName, slot, timeEaten, mult = 1, items, sourceMealId = null, allowSaveFoodBank = false, defaultSaveMeal = false }) {
    const now = getCurrentHHMM();
    const t = (timeEaten && parseTimeToMins(timeEaten) !== null) ? timeEaten : now;
    const resolvedSlot = normalizeSlotName(slot) || inferSlotFromTime(t);

    ui.preLog = {
      mealName: mealName || 'Meal',
      slot: resolvedSlot,
      timeEaten: t,
      mult: Number(mult) || 1,
      sourceMealId,
      allowSaveFoodBank,
      items: (items || []).map(it => ({
        rawName: it.rawName || it.name || 'Item',
        qty: Math.max(0.1, Number(it.qty) || 100),
        unit: DB.UNITS.includes(it.unit) ? it.unit : 'g',
        weightState: it.weightState === 'cooked' ? 'cooked' : 'raw',
        isAmbiguous: Boolean(it.isAmbiguous && Array.isArray(it.candidates) && it.candidates.length > 1),
        ambiguityNote: it.ambiguityNote || '',
        selectedIdx: Number(it.selectedIdx) || 0,
        candidates: Array.isArray(it.candidates) && it.candidates.length ? it.candidates : [{
          sourceType: 'custom', sourceId: '', label: it.name || 'Item', name: it.name || 'Item',
          aisle: it.aisle || 'Other', unitName: 'unit',
          unitGrams: DB.inferUnitWeightHint(it.name, it.unit),
          defaultState: 'raw', cookedFactor: DB.inferCookedFactor(it.name),
          kcal: round0(it.kcal100 ?? it.kcal), protein: round1(it.protein100 ?? it.protein),
          carbs: round1(it.carbs100 ?? it.carbs), fat: round1(it.fat100 ?? it.fat),
          fiber: round1(it.fiber100 ?? it.fiber), micros: it.micros100 || it.micros || DB.emptyMicros()
        }]
      }))
    };

    document.getElementById('plMealName').value = ui.preLog.mealName;
    document.getElementById('plSlot').value = ui.preLog.slot;
    document.getElementById('plTime').value = ui.preLog.timeEaten;
    document.getElementById('plSaveToMeals').checked = Boolean(defaultSaveMeal);
    document.getElementById('plSaveBankRow').style.display = allowSaveFoodBank ? 'flex' : 'none';
    document.getElementById('plSaveToFoodBank').checked = true;

    document.querySelectorAll('#plMultGroup .seg-btn').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.plmult) === ui.preLog.mult);
    });

    closeAllModals();
    renderPreLogModal();
    openModal('modalPreLog');
  }

  function computePreLogTotals() {
    const pl = ui.preLog;
    if (!pl) return { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, micros: DB.emptyMicros(), scaledItems: [] };
    let kcal = 0, protein = 0, carbs = 0, fat = 0, fiber = 0, micros = DB.emptyMicros();
    const scaledItems = pl.items.map(it => {
      const cand = it.candidates[it.selectedIdx] || it.candidates[0];
      const sc = DB.scaleFoodBankItem(cand, it.qty * pl.mult, it.unit, it.weightState);
      kcal += sc.kcal; protein += sc.protein; carbs += sc.carbs; fat += sc.fat; fiber += sc.fiber;
      micros = addMicros(micros, sc.micros, 1);
      return { it, cand, sc };
    });
    return { kcal: round0(kcal), protein: round1(protein), carbs: round1(carbs), fat: round1(fat), fiber: round1(fiber), micros, scaledItems };
  }

  function renderPreLogModal() {
    const pl = ui.preLog;
    if (!pl) return;
    const mealTot = computePreLogTotals();
    const dayTot = getDayTotals(ui.activeDate);
    const ci = getDayCheckin(ui.activeDate);
    const isHockey = DB.isHockeyActivity(ci.activityTag) && !lifeOsTargetsActive();
    const t = isHockey ? { ...state.targets, kcal: state.targets.kcal + 175, carbs: state.targets.carbs + 44 } : state.targets;

    const after = {
      kcal: round0(dayTot.kcal + mealTot.kcal),
      protein: round1(dayTot.protein + mealTot.protein),
      carbs: round1(dayTot.carbs + mealTot.carbs),
      fat: round1(dayTot.fat + mealTot.fat),
      fiber: round1(dayTot.fiber + mealTot.fiber)
    };

    // 1. Meal Macros Gained
    document.getElementById('plMealPills').innerHTML = `
      <span class="mpill">+${mealTot.kcal} kcal</span>
      <span class="mpill p">+${mealTot.protein}g P</span>
      <span class="mpill c">+${mealTot.carbs}g C</span>
      <span class="mpill f">+${mealTot.fat}g F</span>
      <span class="mpill fib">+${mealTot.fiber}g Fib</span>
      ${mealTot.micros.iron >= 0.8 ? `<span class="mpill">Fe ${round1(mealTot.micros.iron)}mg</span>` : ''}
      ${mealTot.micros.magnesium >= 25 ? `<span class="mpill">Mg ${round0(mealTot.micros.magnesium)}mg</span>` : ''}
      ${mealTot.micros.salt >= 0.5 ? `<span class="mpill">Salt ${round1(mealTot.micros.salt)}g</span>` : ''}
    `;

    // 2. Post-Meal Daily Impact Bars
    const rows = [
      { label: 'Calories', val: after.kcal, target: t.kcal, unit: ' kcal', col: 'var(--kcal)' },
      { label: 'Protein', val: after.protein, target: t.protein, unit: 'g', col: 'var(--prot)' },
      { label: 'Carbs', val: after.carbs, target: t.carbs, unit: 'g', col: 'var(--carb)' },
      { label: 'Fat', val: after.fat, target: t.fat, unit: 'g', col: 'var(--fat)' },
      { label: 'Fibre', val: after.fiber, target: t.fiber, unit: 'g', col: 'var(--fiber)' }
    ];
    document.getElementById('plImpactBars').innerHTML = rows.map(r => {
      const pct = Math.min(100, Math.round((r.val / Math.max(1, r.target)) * 100));
      const rem = round1(r.target - r.val);
      return `
        <div class="impact-row">
          <div class="impact-row-head">
            <span>${r.label}: <strong>${r.val}${r.unit}</strong> / ${r.target}${r.unit}</span>
            <span class="muted">${rem > 0 ? `${rem}${r.unit} short` : 'Hit'}</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%; background:${r.col};"></div></div>
        </div>
      `;
    }).join('');

    // 3. Where You're Still Falling Short (Today Macros + 7d Rolling Micros)
    const shortMsgs = [];
    if (t.kcal - after.kcal > 80) shortMsgs.push(`<strong>${round0(t.kcal - after.kcal)} kcal</strong> short today`);
    if (t.protein - after.protein > 8) shortMsgs.push(`<strong>${round1(t.protein - after.protein)}g protein</strong> short`);
    if (t.carbs - after.carbs > 25) shortMsgs.push(`<strong>${round0(t.carbs - after.carbs)}g carbs</strong> short`);
    if (30 - after.fiber > 5) shortMsgs.push(`<strong>${round1(30 - after.fiber)}g fibre</strong> below 30g floor`);

    const audit = computeRollingAudit(7);
    const lowMicros = audit.loggedDays > 0
      ? audit.items.filter(x => x.category === 'micro' && (x.status === 'low' || (x.energyCritical && x.status === 'warn'))).slice(0, 3)
      : [];

    const sfBox = document.getElementById('plShortfallsBox');
    sfBox.classList.toggle('all-good', shortMsgs.length === 0 && lowMicros.length === 0);
    sfBox.innerHTML = `
      <div class="small-strong mb-4">${shortMsgs.length ? 'Still Falling Short After This Meal' : 'Daily Macro Targets On Track'}</div>
      <div class="small">${shortMsgs.length ? shortMsgs.join(' · ') : 'This meal puts you right on track for today\'s calorie & protein goals.'}</div>
      ${lowMicros.length ? `<div class="small muted mt-6">7d Micro Gaps: ${lowMicros.map(m => `<strong>${esc(m.label.split(' ')[0])}</strong> (${m.pct}%)`).join(', ')}</div>` : ''}
    `;

    // 4. Editable Ingredient Rows with Raw/Cooked Toggle & Food Bank Ambiguity Switches
    document.getElementById('plIngredientsList').innerHTML = mealTot.scaledItems.map(({ it, cand, sc }, idx) => {
      const hasRawCooked = cand.cookedFactor && cand.cookedFactor !== 1;
      const ambHtml = it.candidates.length > 1 ? `
        <div class="small" style="color:var(--warn); font-weight:700; margin-bottom:4px;">
          Choose exact Food Bank match${it.ambiguityNote ? ` (${esc(it.ambiguityNote)})` : ''}:
        </div>
        <div class="ambiguity-pills">
          ${it.candidates.map((c, ciIdx) => `
            <button type="button" class="amb-pill ${ciIdx === it.selectedIdx ? 'active' : ''}" data-pl-cand="${idx}|${ciIdx}">
              ${esc(c.label)} (${c.kcal} kcal/100g)
            </button>
          `).join('')}
        </div>
      ` : '';

      return `
        <div class="ing-card ${it.isAmbiguous ? 'ambiguity-card' : ''}" data-pl-idx="${idx}">
          ${ambHtml}
          <div class="flex-between mb-6">
            <div>
              <strong class="small-strong">${esc(cand.name)}</strong>
              <span class="badge ${cand.sourceType === 'foodBank' ? 'badge-accent' : 'badge-ai'}" style="margin-left:5px;">
                ${cand.sourceType === 'foodBank' ? 'Food Bank' : (cand.sourceType === 'cofid' ? 'UK CoFID' : 'Est')}
              </span>
            </div>
            <button type="button" class="btn btn-xs btn-danger" data-pl-del="${idx}">&times;</button>
          </div>
          <div class="flex-gap mb-4">
            <input type="number" class="mini-input pl-qty" step="0.5" min="0.1" value="${it.qty}" data-pl-qty="${idx}" style="width:78px;" />
            <select class="mini-input pl-unit" data-pl-unit="${idx}" style="width:86px;">
              ${DB.UNITS.map(u => `<option value="${u}" ${u === it.unit ? 'selected' : ''}>${u}</option>`).join('')}
            </select>
            ${hasRawCooked ? `
              <button type="button" class="raw-cooked-btn ${it.weightState === 'cooked' ? 'cooked' : ''}" data-pl-state="${idx}" title="Switch between raw/dry and cooked weight">
                ${it.weightState === 'cooked' ? 'Cooked (Auto-Conv)' : 'Raw / Dry'}
              </button>
            ` : ''}
            <span class="small muted" style="margin-left:auto;"><strong>${sc.kcal} kcal</strong> · ${sc.protein}g P</span>
          </div>
        </div>
      `;
    }).join('');
  }
/* ==================== PART 2B: AUDIT, TDEE, RENDERERS & EVENT WIRING ==================== */

  function computeRollingAudit(days = 7) {
    const end = ui.activeDate;
    const totals = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, micros: DB.emptyMicros() };
    let loggedDays = 0, hockeyDays = 0;
    for (let i = 0; i < days; i++) {
      const ds = shiftDate(end, -i);
      const t = getDayTotals(ds);
      if (t.count > 0 || t.kcal > 0) {
        loggedDays++;
        totals.kcal += t.kcal; totals.protein += t.protein; totals.carbs += t.carbs;
        totals.fat += t.fat; totals.fiber += t.fiber;
        totals.micros = addMicros(totals.micros, t.micros, 1);
        if (DB.isHockeyActivity(getDayCheckin(ds).activityTag)) hockeyDays++;
      }
    }
    const div = Math.max(1, loggedDays);
    const avgActivity = hockeyDays >= Math.ceil(days / 4) ? 'Hockey' : 'Rest';
    const keys = ['kcal', 'protein', 'carbs', 'fat', 'fiber', ...DB.MICRO_KEYS];
    const items = keys.map(key => {
      const meta = DB.NUTRIENT_GUIDE[key] || { key, label: key, unit: '', category: 'micro', mode: 'min' };
      const band = DB.getNutrientBand(key, state.profile, state.targets, avgActivity);
      const rawVal = ['kcal', 'protein', 'carbs', 'fat', 'fiber'].includes(key) ? totals[key] : totals.micros[key];
      const avg = round1(rawVal / div);
      const pct = band.target > 0 ? Math.round((avg / band.target) * 100) : 0;
      let status = 'good';
      if (loggedDays === 0) status = 'info';
      else if (band.mode === 'info') status = 'info';
      else if (band.mode === 'max') status = avg > band.target * 1.15 ? 'high' : (avg > band.target ? 'warn' : 'good');
      else if (band.mode === 'band') status = avg < (band.lowWarn || band.min * 0.8) ? 'low' : (avg < band.min || avg > band.max ? 'warn' : 'good');
      else status = pct < 70 ? 'low' : (pct < 90 ? 'warn' : 'good');
      return { ...meta, avg, target: band.target, band, pct, status };
    });
    return { days, loggedDays, items };
  }

  function computeAdaptiveTdee() {
    const end = ui.activeDate;
    const minDate = state.tdeeResetDate || shiftDate(end, -28);
    const weighIns = [], kcalDays = [];
    for (let i = 28; i >= 0; i--) {
      const ds = shiftDate(end, -i);
      if (ds < minDate) continue;
      const ci = getDayCheckin(ds);
      if (Number(ci.weightKg) > 0) weighIns.push({ date: ds, kg: Number(ci.weightKg), idx: 28 - i });
      const tot = getDayTotals(ds);
      if (tot.kcal >= 800) kcalDays.push({ date: ds, kcal: tot.kcal });
    }
    const ewma = computeEwmaWeights(weighIns);
    if (ewma.length < 4 || kcalDays.length < 5) {
      return { ready: false, ewma, kcalDays, msg: `Log at least 4 weigh-ins & 5 full days of food (${ewma.length}/4 weigh-ins, ${kcalDays.length}/5 food days).` };
    }
    const first = ewma[0], last = ewma[ewma.length - 1];
    const spanDays = Math.max(1, Math.round((parseLocalDate(last.date) - parseLocalDate(first.date)) / 86400000));
    if (spanDays < 6) return { ready: false, ewma, kcalDays, msg: `Need at least 7 days between first & latest weigh-in (${spanDays}d so far).` };

    const avgKcal = round0(kcalDays.reduce((s, d) => s + d.kcal, 0) / kcalDays.length);
    const deltaKg = last.ewma - first.ewma;
    const weeklyRateKg = round2((deltaKg / spanDays) * 7);
    const dailyBalance = (deltaKg * 7700) / spanDays;
    const rawTdee = round0(avgKcal - dailyBalance);
    const goalOffset = { lean_bulk: 300, steady_bulk: 450, maintain: 0, cut: -350 }[state.profile.goal] || 450;
    const idealTarget = rawTdee + goalOffset;
    const cappedTarget = Math.max(state.targets.kcal - 200, Math.min(state.targets.kcal + 200, round0(idealTarget / 10) * 10));
    return { ready: true, ewma, avgKcal, deltaKg: round2(deltaKg), weeklyRateKg, rawTdee, suggestedKcal: cappedTarget, spanDays };
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme === 'light' ? 'light' : 'dark');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', state.theme === 'light' ? '#ffffff' : '#090e1a');
  }

  function updateOnlineBadge() {
    const pill = document.getElementById('onlineStatus');
    const txt = document.getElementById('onlineStatusText');
    if (!pill || !txt) return;
    pill.classList.toggle('offline', !navigator.onLine);
    txt.textContent = navigator.onLine ? 'Online' : 'Offline';
  }

  // ==================== RENDER: TODAY ====================
  function renderToday() {
    const ds = ui.activeDate, isToday = ds === getLocalDateStr();
    const tot = getDayTotals(ds), ci = getDayCheckin(ds);
    const isHockey = DB.isHockeyActivity(ci.activityTag) && !lifeOsTargetsActive();
    const t = isHockey ? { ...state.targets, kcal: state.targets.kcal + 175, carbs: state.targets.carbs + 44 } : state.targets;

    document.getElementById('headerGoalTag').textContent = GOAL_LABELS[state.profile.goal] || 'Steady Bulk';
    document.getElementById('nonTodayBanner').style.display = isToday ? 'none' : 'flex';
    document.getElementById('nonTodayText').textContent = `Editing ${formatDateHuman(ds)}`;
    document.getElementById('todayHeading').textContent = isToday ? 'Today' : formatDateHuman(ds);
    document.getElementById('todaySubheading').textContent = `${formatDateHuman(ds)} · ${state.profile.weightKg} kg → ${state.profile.targetWeightKg || 70} kg`;

    // Hero Macro Bars
    const remKcal = round0(t.kcal - tot.kcal);
    const kPct = Math.min(100, Math.round((tot.kcal / Math.max(1, t.kcal)) * 100));
    const tiles = [
      { k: 'protein', l: 'Protein', v: tot.protein, tgt: t.protein, col: 'var(--prot)' },
      { k: 'carbs', l: 'Carbs', v: tot.carbs, tgt: t.carbs, col: 'var(--carb)' },
      { k: 'fat', l: 'Fat', v: tot.fat, tgt: t.fat, col: 'var(--fat)' },
      { k: 'fiber', l: 'Fibre', v: tot.fiber, tgt: t.fiber, col: 'var(--fiber)' }
    ];
    document.getElementById('deficitContainer').innerHTML = `
      ${isHockey ? `<div class="hockey-buffer-cue">Hockey Fuel Buffer Active (+175 kcal / +44g carbs)</div>` : ''}
      <div class="kcal-row">
        <div><span class="kcal-main">${tot.kcal.toLocaleString()}</span> <span class="kcal-sub">/ ${t.kcal.toLocaleString()} kcal</span></div>
        <span class="kcal-pill ${remKcal < -150 ? 'over' : ''}">${remKcal >= 0 ? `${remKcal.toLocaleString()} left` : `${Math.abs(remKcal).toLocaleString()} over`}</span>
      </div>
      <div class="bar-track lg"><div class="bar-fill" style="width:${kPct}%; background:var(--kcal);"></div></div>
      <div class="macro-grid">
        ${tiles.map(m => {
          const pct = Math.min(100, Math.round((m.v / Math.max(1, m.tgt)) * 100));
          const rem = round1(m.tgt - m.v);
          const cls = rem <= 0 ? 'hit' : (pct < 40 ? 'warn' : '');
          return `
            <div class="macro-tile">
              <div class="macro-tile-head"><span>${m.l}</span><span>${pct}%</span></div>
              <div class="macro-tile-val">${m.v}g <span>/ ${m.tgt}g</span></div>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%; background:${m.col};"></div></div>
              <div class="macro-tile-rem ${cls}">${rem > 0 ? `${rem}g left` : 'Target hit'}</div>
            </div>`;
        }).join('')}
      </div>
    `;

    // Hydration
    const waterMl = Number(ci.waterMl) || 0, waterTgt = getCheckinWaterTarget(ci);
    const wPct = Math.min(100, Math.round((waterMl / waterTgt) * 100));
    document.getElementById('waterText').textContent = `${waterMl.toLocaleString()} / ${waterTgt.toLocaleString()} ml (${wPct}%)`;
    document.getElementById('waterBarFill').style.width = `${wPct}%`;
    document.getElementById('waterTargetTag').textContent = `${ci.activityTag || 'Rest'} day target: ${waterTgt.toLocaleString()} ml`;
    document.getElementById('ciMorningWater').checked = Boolean(ci.morningWater);

    // Collapsible Check-In Summary & Fields
    const supps = ci.supps || {};
    const suppCount = [supps.creatine, supps.vitD, supps.omega3].filter(Boolean).length;
    const wTxt = ci.weightKg ? `${ci.weightKg} kg` : `${state.profile.weightKg} kg`;
    const rTxt = ci.morningReadiness ? `${ci.morningReadiness}/5` : '—';
    document.getElementById('checkinSummaryLine').textContent = `${wTxt} · ${ci.activityTag || 'Rest'} · Ready: ${rTxt} · Supps: ${suppCount}/3`;
    document.getElementById('checkinCollapsibleBody').style.display = ui.checkinOpen ? 'block' : 'none';
    document.getElementById('checkinChevron').innerHTML = ui.checkinOpen ? 'Hide &#9652;' : 'Edit &#9662;';

    const doses = state.supplements || { creatineG: 5, vitDUg: 25, omega3G: 1.0 };
    document.getElementById('lblSuppCreatine').textContent = `Creatine (${doses.creatineG}g)`;
    document.getElementById('lblSuppVitD').textContent = `Vit D (${doses.vitDUg}µg)`;
    document.getElementById('lblSuppOmega3').textContent = `Omega-3 (${doses.omega3G}g)`;
    document.getElementById('ciSuppCreatine').checked = Boolean(supps.creatine);
    document.getElementById('ciSuppVitD').checked = Boolean(supps.vitD);
    document.getElementById('ciSuppOmega3').checked = Boolean(supps.omega3);
    document.getElementById('ciWeight').value = ci.weightKg || '';
    document.getElementById('ciWaist').value = ci.waistCm || '';
    document.getElementById('waistWeeklyBadge').style.display = needsWeeklyWaistCheckin(ds) ? 'inline-flex' : 'none';
    const slp = getCheckinSleepHrs(ci);
    document.getElementById('ciSleepSummary').textContent = slp ? `${slp}h (${ci.bedtime || '?'}→${ci.wakeTime || '?'})` : 'Sync Watch →';

    document.querySelectorAll('#ciActivityGroup .c-pill').forEach(b => b.classList.toggle('active', b.dataset.activity === (ci.activityTag || 'Rest')));
    document.querySelectorAll('#ciCaffeineGroup .c-pill').forEach(b => b.classList.toggle('active', b.dataset.caffeine === (ci.caffeineCutoff || 'None')));
    document.querySelectorAll('#ciMorningReadinessGroup .e-pill').forEach(b => b.classList.toggle('active', Number(b.dataset.mr) === Number(ci.morningReadiness)));
    document.querySelectorAll('#ciDailyEnergyGroup .e-pill').forEach(b => b.classList.toggle('active', Number(b.dataset.de) === Number(getCheckinDailyEnergy(ci))));

    // One-Tap Favorites
    const q = (document.getElementById('quickSearch').value || '').toLowerCase().trim();
    const filteredMeals = state.meals.filter(m => {
      if (ui.quickFilter === 'meals' && m.isPantryFix) return false;
      if (ui.quickFilter === 'pantry' && !m.isPantryFix) return false;
      return !q || m.name.toLowerCase().includes(q);
    });
    document.getElementById('quickLogGrid').innerHTML = filteredMeals.length ? filteredMeals.map(m => {
      const sc = scaleNutrition(mealPerServing(m), ui.quickMult);
      return `
        <button type="button" class="quick-row" data-quick-meal="${m.id}">
          <div style="min-width:0;">
            <div class="quick-title">${esc(m.name)}</div>
            <div class="quick-meta"><strong>${sc.kcal} kcal</strong> · ${sc.protein}g P · ${sc.carbs}g C · ${sc.fat}g F</div>
          </div>
          <span class="plus-icon">+</span>
        </button>`;
    }).join('') : `<div class="empty-state">No saved meals match "${esc(q)}".</div>`;

    // Logged Today (Grouped by Slot)
    const log = getDayLog(ds);
    document.getElementById('logCountBadge').textContent = String(log.length);
    document.getElementById('btnClearDay').style.display = log.length ? 'inline-flex' : 'none';
    if (!log.length) {
      document.getElementById('todayLogList').innerHTML = `<div class="empty-state">Nothing logged yet. Tap <strong>Talk</strong>, <strong>Snap</strong>, <strong>Recipe</strong>, or a favourite above.</div>`;
    } else {
      const grouped = { Breakfast: [], Lunch: [], Dinner: [], Snacks: [] };
      log.forEach(e => { const m = resolveEntryMeta(e); grouped[m.slot].push({ ...e, _slot: m.slot, _time: m.timeEaten }); });
      document.getElementById('todayLogList').innerHTML = LOG_SLOTS.filter(s => grouped[s].length).map(s => {
        const sKcal = grouped[s].reduce((a, x) => a + x.kcal, 0);
        const sProt = round1(grouped[s].reduce((a, x) => a + x.protein, 0));
        return `
          <div class="slot-log-group">
            <div class="slot-log-head">
              <span class="slot-log-title">${s}</span>
              <span>${sKcal} kcal · ${sProt}g P</span>
            </div>
            ${grouped[s].map(e => `
              <div class="slot-entry">
                <div class="flex-between">
                  <strong class="small-strong">${esc(e.name)}</strong>
                  <button type="button" class="btn btn-xs btn-danger" data-del-log="${e.id}">&times;</button>
                </div>
                <div class="flex-between">
                  <span class="small muted">${e.kcal} kcal · ${e.protein}g P · ${e.carbs}g C · ${e.fat}g F</span>
                  <div class="entry-inline-edits">
                    <select class="chip-input" data-edit-slot="${e.id}">
                      ${LOG_SLOTS.map(opt => `<option value="${opt}" ${opt === e._slot ? 'selected' : ''}>${opt}</option>`).join('')}
                    </select>
                    <input type="time" class="chip-input" value="${e._time}" data-edit-time="${e.id}" />
                  </div>
                </div>
              </div>
            `).join('')}
          </div>`;
      }).join('');
    }

    // Fill the Gap + Health Pulse
    const remProt = round1(t.protein - tot.protein);
    const audit = computeRollingAudit(7);
    const lowMicros = audit.loggedDays ? audit.items.filter(x => x.category === 'micro' && (x.status === 'low' || x.status === 'warn')).map(x => x.key) : [];
    const fixes = state.meals.filter(m => m.isPantryFix).map(m => {
      const ps = mealPerServing(m);
      let score = 0;
      if (remKcal > 100) score += Math.max(0, 100 - Math.abs(remKcal - ps.kcal) / 6);
      if (remProt > 10) score += Math.min(40, ps.protein * 1.4);
      lowMicros.forEach(k => { if ((ps.micros[k] || 0) > 0) score += 8; });
      return { m, ps, score };
    }).sort((a, b) => b.score - a.score).slice(0, 3);

    document.getElementById('gapContainer').innerHTML = (remKcal <= 80 && remProt <= 8)
      ? `<div class="empty-state">Daily calories &amp; protein are on target!</div>`
      : fixes.map(({ m, ps }) => `
        <div class="gap-card">
          <div>
            <strong class="small-strong">${esc(m.name)}</strong>
            <div class="small muted">+${ps.kcal} kcal · +${ps.protein}g P · +${ps.carbs}g C</div>
          </div>
          <button type="button" class="btn btn-xs btn-primary" data-quick-meal="${m.id}">Preview</button>
        </div>`).join('');

    const pulseFlags = audit.loggedDays
      ? audit.items.filter(x => x.category === 'micro' && (x.status === 'low' || (x.energyCritical && x.status === 'warn'))).slice(0, 3)
      : [];
    const gapInfo = computeMealBedtimeGap(log, ci.bedtime);
    document.getElementById('todayHealthPulse').innerHTML = `
      ${gapInfo && gapInfo.isShort ? `<div class="small mb-6" style="color:var(--warn);">Last big meal (${gapInfo.occasionTime}) was only <strong>${gapInfo.gapHrs}h</strong> before bedtime (${gapInfo.bedtime}).</div>` : ''}
      ${pulseFlags.length ? pulseFlags.map(f => `
        <div class="flex-between mb-6">
          <span class="small"><strong>${esc(f.label)}</strong> (${f.avg}${f.unit} / ${f.band.labelText})</span>
          <span class="badge ${f.status === 'low' ? 'badge-danger' : 'badge-warn'}">${f.pct}%</span>
        </div>`).join('') : `<div class="small muted">${audit.loggedDays ? '7-day energy micronutrients are looking solid.' : 'Log meals to activate your 7-day micronutrient pulse.'}</div>`}
    `;
  }

  // ==================== RENDER: KITCHEN (FOOD BANK & MEALS) ====================
  function renderKitchen() {
    document.getElementById('kitchenFoodBankView').style.display = ui.kitchenSub === 'foodbank' ? 'block' : 'none';
    document.getElementById('kitchenMealsView').style.display = ui.kitchenSub === 'meals' ? 'block' : 'none';
    document.querySelectorAll('#kitchenSubNav .pill').forEach(b => b.classList.toggle('active', b.dataset.ksub === ui.kitchenSub));

    // Food Bank
    const fq = (document.getElementById('fbSearch').value || '').toLowerCase().trim();
    const fbFiltered = state.foodBank.filter(x => {
      if (ui.fbFilter === 'instock' && x.inStock === false) return false;
      if (ui.fbFilter === 'out' && x.inStock !== false) return false;
      return !fq || `${x.name} ${x.brand || ''} ${x.aisle || ''}`.toLowerCase().includes(fq);
    });
    document.getElementById('fbCount').textContent = `${fbFiltered.length} household items (${state.foodBank.filter(x => x.inStock !== false).length} in stock)`;
    document.getElementById('foodBankList').innerHTML = fbFiltered.length ? fbFiltered.map(fb => `
      <div class="meal-card">
        <div class="flex-between mb-4">
          <div>
            <strong class="small-strong">${esc(fb.name)}</strong>
            ${fb.brand ? `<span class="badge badge-soft" style="margin-left:5px;">${esc(fb.brand)}</span>` : ''}
          </div>
          <button type="button" class="badge ${fb.inStock !== false ? 'badge-accent' : 'badge-soft'}" data-fb-stock="${fb.id}">
            ${fb.inStock !== false ? 'In Stock' : 'Out'}
          </button>
        </div>
        <div class="small muted mb-8">
          Per 100g: <strong>${fb.kcal} kcal</strong> · ${fb.protein}g P · ${fb.carbs}g C · ${fb.fat}g F · 1 ${esc(fb.unitName || 'unit')} = ${fb.unitGrams || 100}g
        </div>
        <div class="btn-group">
          <button type="button" class="btn btn-xs btn-primary" data-fb-log="${fb.id}">Preview &amp; Log</button>
          <button type="button" class="btn btn-xs btn-ghost" data-fb-edit="${fb.id}">Edit</button>
          <button type="button" class="btn btn-xs btn-danger" data-fb-del="${fb.id}">Delete</button>
        </div>
      </div>
    `).join('') : `<div class="empty-state">No Food Bank items yet. Tap <strong>Weekly Shop Scan</strong> to scan your groceries in.</div>`;

    // Meals Library
    const mq = (document.getElementById('librarySearch').value || '').toLowerCase().trim();
    const mFiltered = state.meals.filter(m => {
      if (ui.mealFilter === 'meals' && m.isPantryFix) return false;
      if (ui.mealFilter === 'pantry' && !m.isPantryFix) return false;
      return !mq || m.name.toLowerCase().includes(mq);
    });
    document.getElementById('libraryCount').textContent = `${mFiltered.length} saved meals & fixes`;
    document.getElementById('mealsLibraryList').innerHTML = mFiltered.map(m => {
      const ps = mealPerServing(m);
      return `
        <div class="meal-card">
          <div class="flex-between mb-4">
            <strong class="small-strong">${esc(m.name)}</strong>
            <span class="badge ${m.isPantryFix ? 'badge-ai' : 'badge-accent'}">${m.isPantryFix ? 'Pantry Fix' : 'Meal'}</span>
          </div>
          <div class="small muted mb-8">${ps.kcal} kcal · ${ps.protein}g P · ${ps.carbs}g C · ${ps.fat}g F · ${ps.fiber}g Fib</div>
          <div class="btn-group">
            <button type="button" class="btn btn-xs btn-primary" data-quick-meal="${m.id}">Preview &amp; Log</button>
            <button type="button" class="btn btn-xs btn-ghost" data-edit-meal="${m.id}">Edit</button>
            <button type="button" class="btn btn-xs btn-danger" data-del-meal="${m.id}">Delete</button>
          </div>
        </div>`;
    }).join('');
  }

  // ==================== RENDER: PLAN & SHOPPING ====================
  function computeWeekSummary() {
    let totalKcal = 0, totalProt = 0, totalCarb = 0, totalFat = 0;
    const perDay = {};
    DB.DAYS.forEach(d => {
      let dk = 0, dp = 0, dc = 0, df = 0;
      const dpObj = state.weekPlan[d.key] || {};
      DB.SLOTS.forEach(s => {
        (dpObj[s.key] || []).forEach(entry => {
          const m = state.meals.find(x => x.id === entry.mealId);
          if (!m) return;
          const sc = scaleNutrition(mealPerServing(m), entry.mult || 1);
          dk += sc.kcal; dp += sc.protein; dc += sc.carbs; df += sc.fat;
        });
      });
      perDay[d.key] = { kcal: round0(dk), protein: round1(dp), carbs: round1(dc), fat: round1(df) };
      totalKcal += dk; totalProt += dp; totalCarb += dc; totalFat += df;
    });
    return { avgKcal: round0(totalKcal / 7), avgProt: round1(totalProt / 7), avgCarb: round1(totalCarb / 7), avgFat: round1(totalFat / 7), perDay };
  }

  function buildShoppingList() {
    const map = new Map();
    DB.DAYS.forEach(d => {
      const dpObj = state.weekPlan[d.key] || {};
      DB.SLOTS.forEach(s => {
        (dpObj[s.key] || []).forEach(entry => {
          const m = state.meals.find(x => x.id === entry.mealId);
          if (!m) return;
          const factor = (entry.mult || 1) / Math.max(1, Number(m.servings) || 1);
          (m.ingredients || []).forEach(ing => {
            const key = `${(ing.name || '').toLowerCase().trim()}|${ing.unit || 'g'}`;
            const cur = map.get(key) || { key, name: ing.name, unit: ing.unit || 'g', aisle: ing.aisle || 'Other', qty: 0 };
            cur.qty = round1(cur.qty + (Number(ing.qty) || 0) * factor);
            map.set(key, cur);
          });
        });
      });
    });
    return Array.from(map.values());
  }

  function renderWeek() {
    document.getElementById('weekPlannerView').style.display = ui.weekSub === 'planner' ? 'block' : 'none';
    document.getElementById('weekShopView').style.display = ui.weekSub === 'shop' ? 'block' : 'none';
    document.querySelectorAll('#weekSubNav .pill').forEach(b => b.classList.toggle('active', b.dataset.wsub === ui.weekSub));

    const sum = computeWeekSummary();
    document.getElementById('weekSummaryBar').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Avg kcal/day</div><div class="kpi-val">${sum.avgKcal}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Protein</div><div class="kpi-val">${sum.avgProt}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Carbs</div><div class="kpi-val">${sum.avgCarb}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Fat</div><div class="kpi-val">${sum.avgFat}g</div></div>
    `;

    document.getElementById('weekPlannerView').innerHTML = DB.DAYS.map(d => {
      const dayPlan = state.weekPlan[d.key] || { breakfast: [], lunch: [], dinner: [], snacks: [] };
      const ds = sum.perDay[d.key];
      return `
        <div class="day-card">
          <div class="day-head">
            <strong>${d.label}</strong>
            <span class="small muted"><strong>${ds.kcal} kcal</strong> · ${ds.protein}g P · ${ds.carbs}g C</span>
          </div>
          <div class="slot-grid">
            ${DB.SLOTS.map(s => `
              <div class="slot-box">
                <div class="slot-head">
                  <span>${s.label}</span>
                  <button type="button" class="btn btn-xs btn-soft" data-assign-slot="${d.key}|${s.key}">+ Add</button>
                </div>
                ${(dayPlan[s.key] || []).map((entry, idx) => {
                  const m = state.meals.find(x => x.id === entry.mealId);
                  if (!m) return '';
                  return `<div class="slot-item"><span>${esc(m.name)} (${entry.mult || 1}x)</span><button type="button" class="btn btn-xs btn-danger" data-rm-slot="${d.key}|${s.key}|${idx}">&times;</button></div>`;
                }).join('')}
              </div>`).join('')}
          </div>
        </div>`;
    }).join('');

    const shopItems = buildShoppingList();
    document.getElementById('shopBadgeCount').textContent = shopItems.length ? `(${shopItems.length})` : '';
    const byAisle = {};
    shopItems.forEach(it => {
      if (ui.hideCheckedShop && state.shoppingChecked[it.key]) return;
      if (!byAisle[it.aisle]) byAisle[it.aisle] = [];
      byAisle[it.aisle].push(it);
    });
    document.getElementById('shoppingListContainer').innerHTML = Object.keys(byAisle).length
      ? DB.AISLES.filter(a => byAisle[a]).map(a => `
          <div class="aisle-title">${a}</div>
          ${byAisle[a].map(it => {
            const chk = Boolean(state.shoppingChecked[it.key]);
            return `<div class="shop-item ${chk ? 'checked' : ''}" data-shop-toggle="${esc(it.key)}">
              <span class="shop-box">${chk ? '&#10003;' : ''}</span>
              <span>${esc(it.name)}</span>
              <span class="shop-qty">${it.qty} ${esc(it.unit)}</span>
            </div>`;
          }).join('')}`).join('')
      : `<div class="empty-state">No shopping items. Add meals to your 7-Day Plan first.</div>`;
  }

  // ==================== RENDER: HEALTH (AUDIT, TDEE & SLEEP) ====================
  function renderBarSvg(points, targetVal, color) {
    const W = 360, H = 150, pad = 22, bw = Math.max(10, Math.floor((W - pad * 2) / Math.max(1, points.length)) - 6);
    const maxV = Math.max(targetVal * 1.2, ...points.map(p => p.val), 10);
    const yTgt = H - pad - (targetVal / maxV) * (H - pad * 2);
    return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}">
      <line x1="${pad}" y1="${yTgt}" x2="${W - pad}" y2="${yTgt}" stroke="var(--text-dim)" stroke-dasharray="4 3" stroke-width="1"/>
      ${points.map((p, i) => {
        const h = (p.val / maxV) * (H - pad * 2);
        const x = pad + i * ((W - pad * 2) / points.length) + 3;
        const y = H - pad - h;
        return `<g data-inspect-day="${p.date}" style="cursor:pointer;">
          <rect x="${x}" y="${y}" width="${bw}" height="${Math.max(2, h)}" rx="4" fill="${color}" opacity="0.85"/>
          <text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" fill="var(--text-muted)" font-size="9">${p.label}</text>
        </g>`;
      }).join('')}
    </svg>`;
  }

  function renderHealth() {
    document.getElementById('healthAuditView').style.display = ui.healthSub === 'audit' ? 'block' : 'none';
    document.getElementById('healthTrendsView').style.display = ui.healthSub === 'trends' ? 'block' : 'none';
    document.getElementById('healthSleepView').style.display = ui.healthSub === 'sleep' ? 'block' : 'none';
    document.querySelectorAll('#healthSubNav .pill').forEach(b => b.classList.toggle('active', b.dataset.hsub === ui.healthSub));
    document.querySelectorAll('#insightsRangeGroup .seg-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.range) === ui.insightsRange));

    // A. Nutrient Audit
    const audit = computeRollingAudit(ui.insightsRange);
    const onTrack = audit.items.filter(x => x.status === 'good').length;
    const flagged = audit.items.filter(x => x.status === 'low' || x.status === 'high').length;
    document.getElementById('auditSummaryStrip').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Days Logged</div><div class="kpi-val">${audit.loggedDays}/${audit.days}</div></div>
      <div class="kpi-tile"><div class="kpi-label">On Track</div><div class="kpi-val" style="color:var(--good);">${onTrack}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Low / High</div><div class="kpi-val" style="color:${flagged ? 'var(--danger)' : 'var(--good)'};">${flagged}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Supplements</div><div class="kpi-val">Auto</div></div>
    `;
    const renderNutCards = (list) => list.map(n => `
      <button type="button" class="nut-card status-${n.status}" data-nut-key="${n.key}">
        <div class="nut-top">
          <span class="nut-name">${esc(n.label)}</span>
          <span class="badge ${n.status === 'good' ? 'badge-accent' : (n.status === 'warn' ? 'badge-warn' : (n.status === 'info' ? 'badge-ai' : 'badge-danger'))}">
            ${n.status === 'good' ? 'On Track' : (n.status === 'warn' ? 'Borderline' : (n.status === 'info' ? 'Info' : (n.status === 'high' ? 'High' : 'Low')))}
          </span>
        </div>
        <div class="nut-nums"><strong>${n.avg}${n.unit}</strong> / ${n.band.labelText} (${n.pct}%)</div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, n.pct)}%; background:${n.status === 'good' ? 'var(--good)' : (n.status === 'warn' ? 'var(--warn)' : 'var(--danger)')};"></div></div>
      </button>`).join('');
    document.getElementById('macroAuditGrid').innerHTML = renderNutCards(audit.items.filter(x => x.category === 'macro'));
    document.getElementById('microAuditGrid').innerHTML = renderNutCards(audit.items.filter(x => x.category === 'micro'));

    // B. Adaptive TDEE & Charts
    const tdee = computeAdaptiveTdee();
    document.getElementById('adaptiveTdeeContainer').innerHTML = tdee.ready ? `
      <div class="kpi-grid mb-10">
        <div class="kpi-tile"><div class="kpi-label">Est. TDEE</div><div class="kpi-val">${tdee.rawTdee}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Weekly Rate</div><div class="kpi-val">${tdee.weeklyRateKg >= 0 ? '+' : ''}${tdee.weeklyRateKg} kg</div></div>
        <div class="kpi-tile"><div class="kpi-label">Avg Intake</div><div class="kpi-val">${tdee.avgKcal}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Suggested</div><div class="kpi-val" style="color:var(--accent-text);">${tdee.suggestedKcal}</div></div>
      </div>
      ${tdee.suggestedKcal !== state.targets.kcal ? `<button type="button" class="btn btn-sm btn-primary" id="btnApplySuggestedKcal" data-kcal="${tdee.suggestedKcal}">Apply ${tdee.suggestedKcal} kcal Target</button>` : `<div class="small accent-text">Your current ${state.targets.kcal} kcal target matches your adaptive TDEE.</div>`}
    ` : `<div class="empty-state">${tdee.msg}</div>`;

    const ptsK = [], ptsP = [];
    for (let i = ui.insightsRange - 1; i >= 0; i--) {
      const ds = shiftDate(ui.activeDate, -i), t = getDayTotals(ds);
      const lbl = parseLocalDate(ds).toLocaleDateString('en-GB', { weekday: 'narrow' });
      ptsK.push({ date: ds, label: lbl, val: t.kcal });
      ptsP.push({ date: ds, label: lbl, val: t.protein });
    }
    document.getElementById('kcalTargetLineLabel').textContent = `Target: ${state.targets.kcal}`;
    document.getElementById('protTargetLineLabel').textContent = `Target: ${state.targets.protein}g`;
    document.getElementById('kcalChartContainer').innerHTML = renderBarSvg(ptsK, state.targets.kcal, 'var(--kcal)');
    document.getElementById('protChartContainer').innerHTML = renderBarSvg(ptsP, state.targets.protein, 'var(--prot)');

    const avgK = round0(ptsK.reduce((s, x) => s + x.val, 0) / Math.max(1, ptsK.filter(x => x.val > 0).length));
    const avgP = round1(ptsP.reduce((s, x) => s + x.val, 0) / Math.max(1, ptsP.filter(x => x.val > 0).length));
    document.getElementById('trendsKpis').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Avg kcal</div><div class="kpi-val">${avgK}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Protein</div><div class="kpi-val">${avgP}g</div></div>
      <div class="kpi-tile"><div class="kpi-label">Latest Weight</div><div class="kpi-val">${state.profile.weightKg}kg</div></div>
      <div class="kpi-tile"><div class="kpi-label">Goal Weight</div><div class="kpi-val">${state.profile.targetWeightKg || 70}kg</div></div>
    `;
    document.getElementById('weightChartContainer').innerHTML = tdee.ewma.length >= 2
      ? `<div class="small muted">EWMA Weight Trend: <strong>${tdee.ewma[0].ewma} kg</strong> (${tdee.ewma[0].date}) &rarr; <strong>${tdee.ewma[tdee.ewma.length - 1].ewma} kg</strong> (${tdee.ewma[tdee.ewma.length - 1].date})</div>`
      : `<div class="empty-state">Log at least 2 morning weigh-ins to see your EWMA weight curve.</div>`;

    // C. Sleep & History Inspector
    const recentCis = [];
    for (let i = 0; i < ui.insightsRange; i++) recentCis.push({ date: shiftDate(ui.activeDate, -i), ci: getDayCheckin(shiftDate(ui.activeDate, -i)) });
    const sleepHrsList = recentCis.map(x => getCheckinSleepHrs(x.ci)).filter(Boolean);
    const avgSleep = sleepHrsList.length ? round1(sleepHrsList.reduce((a, b) => a + b, 0) / sleepHrsList.length) : null;
    const drift = computeWakeDrift(recentCis.map(x => x.ci));
    const readyList = recentCis.map(x => Number(x.ci.morningReadiness)).filter(Boolean);
    const avgReady = readyList.length ? round1(readyList.reduce((a, b) => a + b, 0) / readyList.length) : null;

    document.getElementById('sleepSummaryStrip').innerHTML = `
      <div class="kpi-tile"><div class="kpi-label">Avg Sleep</div><div class="kpi-val">${avgSleep ? `${avgSleep}h` : '—'}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Wake Drift</div><div class="kpi-val">${drift.spreadMins !== null ? `${drift.spreadMins}m` : '—'}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Avg Readiness</div><div class="kpi-val">${avgReady ? `${avgReady}/5` : '—'}</div></div>
      <div class="kpi-tile"><div class="kpi-label">Zepp Nights</div><div class="kpi-val">${sleepHrsList.length}</div></div>
    `;
    document.getElementById('readinessDriversGrid').innerHTML = `
      <div class="driver-card"><strong class="small-strong">Wake Time Consistency</strong><div class="small muted mt-4">${drift.spreadMins !== null ? `Range: ${drift.minTime}–${drift.maxTime} (${drift.isJetLag ? 'High drift >45m' : 'Steady'})` : 'Sync Zepp sleep to track wake drift.'}</div></div>
      <div class="driver-card"><strong class="small-strong">Hydration &amp; Electrolytes</strong><div class="small muted mt-4">Tick Morning 500ml water + salt on hockey days to prevent morning sluggishness.</div></div>
    `;

    // History Day Inspector
    const hd = ui.historyDate, ht = getDayTotals(hd), hlog = getDayLog(hd);
    document.getElementById('histDatePicker').value = hd;
    document.getElementById('histSelectedLabel').textContent = formatDateHuman(hd);
    document.getElementById('histDaySummary').innerHTML = `<div class="macro-pills"><span class="mpill">${ht.kcal} kcal</span><span class="mpill p">${ht.protein}g P</span><span class="mpill c">${ht.carbs}g C</span><span class="mpill f">${ht.fat}g F</span></div>`;
    document.getElementById('histDayLogList').innerHTML = hlog.length
      ? hlog.map(e => `<div class="entry-row"><strong>${esc(e.name)}</strong><span class="small muted">${e.kcal} kcal · ${e.protein}g P</span></div>`).join('')
      : `<div class="empty-state">No entries logged on ${formatDateHuman(hd)}.</div>`;
  }

  function renderAll() {
    applyTheme();
    renderToday();
    renderKitchen();
    renderWeek();
    renderHealth();
  }

  // ==================== MODAL HELPERS & WORKFLOWS ====================
  function openMealInPreLog(mealId, mult = 1) {
    const m = state.meals.find(x => x.id === mealId);
    if (!m) return;
    const serv = Math.max(1, Number(m.servings) || 1);
    const items = (m.ingredients || []).map(ing => {
      const totalG = Math.max(1, DB.estimateGramsFromQtyUnit(ing.name, ing.qty, ing.unit));
      const f100 = 100 / totalG;
      return {
        name: ing.name, qty: round1((Number(ing.qty) || 0) / serv), unit: ing.unit || 'g', weightState: 'raw',
        aisle: ing.aisle || 'Other',
        kcal100: round0((Number(ing.kcal) || 0) * f100), protein100: round1((Number(ing.protein) || 0) * f100),
        carbs100: round1((Number(ing.carbs) || 0) * f100), fat100: round1((Number(ing.fat) || 0) * f100),
        fiber100: round1((Number(ing.fiber) || 0) * f100), micros100: scaleMicros(DB.resolveIngredientMicros(ing), f100)
      };
    });
    openPreLogPreview({ mealName: m.name, slot: m.defaultSlot, mult, items, sourceMealId: m.id, defaultSaveMeal: false });
  }

  function openFoodBankEdit(fbId = null) {
    const fb = fbId ? state.foodBank.find(x => x.id === fbId) : null;
    document.getElementById('fbEditTitle').textContent = fb ? 'Edit Food Bank Item' : 'Add Food Bank Item';
    document.getElementById('fbEditId').value = fb ? fb.id : '';
    document.getElementById('fbName').value = fb ? fb.name : '';
    document.getElementById('fbBrand').value = fb ? (fb.brand || '') : '';
    document.getElementById('fbUnitName').value = fb ? (fb.unitName || 'unit') : 'unit';
    document.getElementById('fbUnitGrams').value = fb ? (fb.unitGrams || 100) : 100;
    document.getElementById('fbAisle').value = fb ? (fb.aisle || 'Other') : 'Other';
    document.getElementById('fbKcal').value = fb ? fb.kcal : '';
    document.getElementById('fbProt').value = fb ? fb.protein : '';
    document.getElementById('fbCarb').value = fb ? fb.carbs : 0;
    document.getElementById('fbFat').value = fb ? fb.fat : 0;
    document.getElementById('fbFiber').value = fb ? fb.fiber : 0;
    document.getElementById('fbInStock').checked = fb ? fb.inStock !== false : true;
    openModal('modalFoodBankEdit');
  }

  function openMealBuilder(mealId = null) {
    const m = mealId ? state.meals.find(x => x.id === mealId) : null;
    document.getElementById('mealBuilderTitle').textContent = m ? 'Edit Meal / Fix' : 'Create Meal / Fix';
    document.getElementById('mbId').value = m ? m.id : '';
    document.getElementById('mbName').value = m ? m.name : '';
    document.getElementById('mbServings').value = m ? (m.servings || 1) : 1;
    document.getElementById('mbDefaultSlot').value = m ? (m.defaultSlot || 'lunch') : 'lunch';
    document.getElementById('mbIsPantry').checked = m ? Boolean(m.isPantryFix) : false;
    const list = document.getElementById('mbIngredientsList');
    list.innerHTML = '';
    const ings = m && m.ingredients && m.ingredients.length ? m.ingredients : [{ name: '', qty: 100, unit: 'g', aisle: 'Other', kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }];
    ings.forEach(ing => appendMbIngRow(ing));
    updateMbPreview();
    openModal('modalMealBuilder');
  }

  function appendMbIngRow(ing = {}) {
    const div = document.createElement('div');
    div.className = 'ing-card mb-ing-row';
    div.innerHTML = `
      <div class="flex-gap mb-6">
        <input type="text" class="mini-input mb-in-name" placeholder="Ingredient name" value="${esc(ing.name || '')}" style="flex:1;" required />
        <button type="button" class="btn btn-xs btn-danger mb-in-del">&times;</button>
      </div>
      <div class="form-row-3 mb-6">
        <input type="number" class="mini-input mb-in-qty" step="0.5" value="${ing.qty ?? 100}" placeholder="Qty" />
        <select class="mini-input mb-in-unit">${DB.UNITS.map(u => `<option value="${u}" ${u === (ing.unit || 'g') ? 'selected' : ''}>${u}</option>`).join('')}</select>
        <select class="mini-input mb-in-aisle">${DB.AISLES.map(a => `<option value="${a}" ${a === (ing.aisle || 'Other') ? 'selected' : ''}>${a}</option>`).join('')}</select>
      </div>
      <div class="form-row-5">
        <input type="number" class="mini-input mb-in-kcal" step="1" value="${ing.kcal ?? 0}" placeholder="kcal" />
        <input type="number" class="mini-input mb-in-p" step="0.1" value="${ing.protein ?? 0}" placeholder="P" />
        <input type="number" class="mini-input mb-in-c" step="0.1" value="${ing.carbs ?? 0}" placeholder="C" />
        <input type="number" class="mini-input mb-in-f" step="0.1" value="${ing.fat ?? 0}" placeholder="F" />
        <input type="number" class="mini-input mb-in-fib" step="0.1" value="${ing.fiber ?? 0}" placeholder="Fib" />
      </div>`;
    document.getElementById('mbIngredientsList').appendChild(div);
  }

  function updateMbPreview() {
    const serv = Math.max(1, Number(document.getElementById('mbServings').value) || 1);
    let k = 0, p = 0, c = 0, f = 0, fib = 0;
    document.querySelectorAll('.mb-ing-row').forEach(r => {
      k += Number(r.querySelector('.mb-in-kcal').value) || 0;
      p += Number(r.querySelector('.mb-in-p').value) || 0;
      c += Number(r.querySelector('.mb-in-c').value) || 0;
      f += Number(r.querySelector('.mb-in-f').value) || 0;
      fib += Number(r.querySelector('.mb-in-fib').value) || 0;
    });
    document.getElementById('mbPreviewMacros').innerHTML = `
      <span class="mpill">${round0(k / serv)} kcal</span>
      <span class="mpill p">${round1(p / serv)}g P</span>
      <span class="mpill c">${round1(c / serv)}g C</span>
      <span class="mpill f">${round1(f / serv)}g F</span>
      <span class="mpill fib">${round1(fib / serv)}g Fib</span>`;
  }

  function openSleepSyncModal() {
    const box = document.getElementById('sleepBatchList');
    let html = '';
    for (let i = 0; i < 7; i++) {
      const ds = shiftDate(ui.activeDate, -i), ci = getDayCheckin(ds);
      const hrs = getCheckinSleepHrs(ci);
      html += `<div class="sleep-row" data-sdate="${ds}">
        <span class="small-strong">${parseLocalDate(ds).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</span>
        <input type="time" class="slp-bed" value="${ci.bedtime || ''}" />
        <input type="time" class="slp-wake" value="${ci.wakeTime || ''}" />
        <span class="sleep-dur-pill">${hrs ? `${hrs}h` : '—'}</span>
      </div>`;
    }
    box.innerHTML = html;
    openModal('modalSleepSync');
  }

  function openCaptureModal(mode = 'photo') {
    ui.captureMode = mode;
    document.querySelectorAll('#captureModeGroup .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.cmode === mode));
    document.getElementById('capturePhotoPane').style.display = mode === 'photo' ? 'block' : 'none';
    document.getElementById('captureOcrPane').style.display = mode === 'ocr' ? 'block' : 'none';
    document.getElementById('captureBarcodePane').style.display = mode === 'barcode' ? 'block' : 'none';
    document.getElementById('btnConfirmCapture').style.display = 'none';
    const c = state.crockery || { plateCm: 27, bowlMl: 600, shakerMl: 700 };
    document.getElementById('snapCrockery').innerHTML = `
      <option value="Dinner plate (${c.plateCm} cm)">Dinner Plate (${c.plateCm} cm)</option>
      <option value="Bowl (${c.bowlMl} ml)">Bowl (${c.bowlMl} ml)</option>
      <option value="Shaker / Glass (${c.shakerMl} ml)">Shaker / Glass (${c.shakerMl} ml)</option>`;
    openModal('modalCapture');
  }

  // ==================== EVENT LISTENERS ====================
  function wireEvents() {
    // Primary 4-Tab Nav
    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        ui.activeTab = btn.dataset.tab;
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === ui.activeTab));
        document.querySelectorAll('.tab-view').forEach(v => v.classList.toggle('active', v.id === `tab-${ui.activeTab}`));
        renderAll();
      });
    });

    // Global Modal Close & Toast Undo
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-close-modal]') || e.target.classList.contains('modal-backdrop')) closeAllModals();
    });
    document.getElementById('toastUndo').addEventListener('click', () => { if (ui.undoFn) { const fn = ui.undoFn; ui.undoFn = null; fn(); } });

    // Today Controls
    document.getElementById('btnBackToToday').addEventListener('click', () => { ui.activeDate = getLocalDateStr(); renderAll(); });
    document.getElementById('btnToggleCheckin').addEventListener('click', () => { ui.checkinOpen = !ui.checkinOpen; renderToday(); });
    document.getElementById('btnEditGoalsInline').addEventListener('click', openProfileModal);
    document.getElementById('btnOpenProfile').addEventListener('click', openProfileModal);
    document.getElementById('btnOpenProfileFromTrends').addEventListener('click', openProfileModal);
    document.getElementById('btnOpenSettings').addEventListener('click', openSettingsModal);
    document.getElementById('btnJumpToAudit').addEventListener('click', () => { ui.activeTab = 'health'; ui.healthSub = 'audit'; document.querySelector('.nav-btn[data-tab="health"]').click(); });

    // Hydration & Check-In
    const adjWater = (d) => { const cur = Number(getDayCheckin(ui.activeDate).waterMl) || 0; saveDailyCheckin(ui.activeDate, { waterMl: Math.max(0, cur + d) }); renderToday(); };
    document.getElementById('btnWaterSub250').addEventListener('click', () => adjWater(-250));
    document.getElementById('btnWaterAdd250').addEventListener('click', () => adjWater(250));
    document.getElementById('btnWaterAdd500').addEventListener('click', () => adjWater(500));
    document.getElementById('ciMorningWater').addEventListener('change', (e) => {
      const ci = getDayCheckin(ui.activeDate);
      const cur = Number(ci.waterMl) || 0;
      saveDailyCheckin(ui.activeDate, { morningWater: e.target.checked, waterMl: e.target.checked ? cur + 500 : Math.max(0, cur - 500) });
      renderToday();
    });
    const saveSupp = () => {
      saveDailyCheckin(ui.activeDate, {
        supps: {
          creatine: document.getElementById('ciSuppCreatine').checked,
          vitD: document.getElementById('ciSuppVitD').checked,
          omega3: document.getElementById('ciSuppOmega3').checked
        }
      });
      renderAll();
    };
    ['ciSuppCreatine', 'ciSuppVitD', 'ciSuppOmega3'].forEach(id => document.getElementById(id).addEventListener('change', saveSupp));
    document.getElementById('ciWeight').addEventListener('change', (e) => { saveDailyCheckin(ui.activeDate, { weightKg: Number(e.target.value) || null }); renderAll(); });
    document.getElementById('ciWaist').addEventListener('change', (e) => { saveDailyCheckin(ui.activeDate, { waistCm: Number(e.target.value) || null }); renderAll(); });
    document.getElementById('ciActivityGroup').addEventListener('click', (e) => { const b = e.target.closest('.c-pill'); if (!b) return; saveDailyCheckin(ui.activeDate, { activityTag: b.dataset.activity }); renderToday(); });
    document.getElementById('ciCaffeineGroup').addEventListener('click', (e) => { const b = e.target.closest('.c-pill'); if (!b) return; saveDailyCheckin(ui.activeDate, { caffeineCutoff: b.dataset.caffeine }); renderToday(); });
    document.getElementById('ciMorningReadinessGroup').addEventListener('click', (e) => { const b = e.target.closest('.e-pill'); if (!b) return; saveDailyCheckin(ui.activeDate, { morningReadiness: Number(b.dataset.mr) }); renderToday(); });
    document.getElementById('ciDailyEnergyGroup').addEventListener('click', (e) => { const b = e.target.closest('.e-pill'); if (!b) return; saveDailyCheckin(ui.activeDate, { dailyEnergy: Number(b.dataset.de) }); renderToday(); });
    document.getElementById('btnOpenSleepSyncFromToday').addEventListener('click', openSleepSyncModal);
    document.getElementById('btnOpenSleepSync').addEventListener('click', openSleepSyncModal);
    document.getElementById('btnOpenSleepSyncFromDrivers').addEventListener('click', openSleepSyncModal);

    // Load Planned Day
    document.getElementById('btnLoadPlannedDay').addEventListener('click', () => {
      const dp = state.weekPlan[getWeekdayKey(ui.activeDate)] || {};
      const entries = [];
      DB.SLOTS.forEach(s => {
        (dp[s.key] || []).forEach(item => {
          const m = state.meals.find(x => x.id === item.mealId);
          if (!m) return;
          const sc = scaleNutrition(mealPerServing(m), item.mult || 1);
          entries.push({ name: m.name, ...sc, mult: item.mult || 1, slot: s.label, sourceMealId: m.id });
        });
      });
      if (!entries.length) { showToast('No meals planned for this weekday'); return; }
      addLogEntries(ui.activeDate, entries, `Loaded ${entries.length} planned meals`);
    });

    // 4-Way Log Bar
    document.getElementById('btnOpenTalk').addEventListener('click', () => {
      document.getElementById('talkStatus').textContent = '';
      openModal('modalTalk');
    });
    document.getElementById('btnQuickSnap').addEventListener('click', () => openCaptureModal('photo'));
    document.getElementById('btnOpenRecipe').addEventListener('click', () => {
      document.getElementById('recipeStatus').textContent = '';
      document.getElementById('recipePortionReview').style.display = 'none';
      document.getElementById('btnPreviewRecipeLog').style.display = 'none';
      openModal('modalRecipe');
    });
    document.getElementById('btnOpenQuickAdd').addEventListener('click', () => {
      document.getElementById('qaTime').value = getCurrentHHMM();
      document.getElementById('qaSlot').value = inferSlotFromTime(getCurrentHHMM());
      openModal('modalQuickAdd');
    });

    // Quick Log Filters & Clicks (-> Universal Pre-Log Preview)
    document.getElementById('quickMultGroup').addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn'); if (!b) return;
      ui.quickMult = Number(b.dataset.mult) || 1;
      document.querySelectorAll('#quickMultGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderToday();
    });
    document.getElementById('quickSearch').addEventListener('input', renderToday);
    document.getElementById('quickFilterPills').addEventListener('click', (e) => {
      const b = e.target.closest('.pill'); if (!b) return;
      ui.quickFilter = b.dataset.qfilter;
      document.querySelectorAll('#quickFilterPills .pill').forEach(x => x.classList.toggle('active', x === b));
      renderToday();
    });
    document.addEventListener('click', (e) => {
      const qm = e.target.closest('[data-quick-meal]');
      if (qm) openMealInPreLog(qm.dataset.quickMeal, ui.quickMult);
      const del = e.target.closest('[data-del-log]');
      if (del) deleteLogEntry(ui.activeDate, del.dataset.delLog);
    });
    document.getElementById('todayLogList').addEventListener('change', (e) => {
      if (e.target.dataset.editSlot) updateLogEntry(ui.activeDate, e.target.dataset.editSlot, { slot: e.target.value });
      if (e.target.dataset.editTime) updateLogEntry(ui.activeDate, e.target.dataset.editTime, { timeEaten: e.target.value });
    });
    document.getElementById('btnClearDay').addEventListener('click', () => {
      if (!confirm('Clear all entries logged for this day?')) return;
      state.logs[ui.activeDate] = []; saveState(); renderAll();
    });

    // ==================== PRE-LOG MODAL EVENTS ====================
    document.getElementById('plMultGroup').addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn'); if (!b || !ui.preLog) return;
      ui.preLog.mult = Number(b.dataset.plmult) || 1;
      document.querySelectorAll('#plMultGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      renderPreLogModal();
    });
    document.getElementById('plIngredientsList').addEventListener('input', (e) => {
      if (!ui.preLog) return;
      if (e.target.dataset.plQty !== undefined) {
        ui.preLog.items[Number(e.target.dataset.plQty)].qty = Math.max(0.1, Number(e.target.value) || 0.1);
        renderPreLogModal();
      }
    });
    document.getElementById('plIngredientsList').addEventListener('change', (e) => {
      if (!ui.preLog) return;
      if (e.target.dataset.plUnit !== undefined) {
        ui.preLog.items[Number(e.target.dataset.plUnit)].unit = e.target.value;
        renderPreLogModal();
      }
    });
    document.getElementById('plIngredientsList').addEventListener('click', (e) => {
      if (!ui.preLog) return;
      const candBtn = e.target.closest('[data-pl-cand]');
      if (candBtn) {
        const [i, c] = candBtn.dataset.plCand.split('|').map(Number);
        ui.preLog.items[i].selectedIdx = c;
        ui.preLog.items[i].isAmbiguous = false;
        renderPreLogModal();
        return;
      }
      const stBtn = e.target.closest('[data-pl-state]');
      if (stBtn) {
        const it = ui.preLog.items[Number(stBtn.dataset.plState)];
        it.weightState = it.weightState === 'cooked' ? 'raw' : 'cooked';
        renderPreLogModal();
        return;
      }
      const delBtn = e.target.closest('[data-pl-del]');
      if (delBtn) {
        ui.preLog.items.splice(Number(delBtn.dataset.plDel), 1);
        renderPreLogModal();
      }
    });
    document.getElementById('btnPlAddIng').addEventListener('click', () => {
      if (!ui.preLog) return;
      const name = prompt('Ingredient name (e.g. Salted Butter, Semi-Skimmed Milk):');
      if (!name) return;
      const qty = Number(prompt('Amount in grams/ml (e.g. 15):', '50')) || 50;
      const fb = state.foodBank.find(x => x.name.toLowerCase().includes(name.toLowerCase()));
      const cofid = DB.matchCofidFood(name);
      const src = fb || (cofid ? { ...DB.scaleCofidNutrients(cofid, 100), name: cofid.name, aisle: cofid.aisle } : { name, aisle: 'Other', kcal: 150, protein: 10, carbs: 15, fat: 5, fiber: 1, micros: DB.emptyMicros() });
      ui.preLog.items.push({
        rawName: name, qty, unit: 'g', weightState: 'raw', isAmbiguous: false, selectedIdx: 0,
        candidates: [{ sourceType: fb ? 'foodBank' : (cofid ? 'cofid' : 'custom'), sourceId: fb ? fb.id : '', label: src.name, name: src.name, aisle: src.aisle || 'Other', unitName: 'unit', unitGrams: 100, defaultState: 'raw', cookedFactor: DB.inferCookedFactor(src.name), kcal: src.kcal, protein: src.protein, carbs: src.carbs, fat: src.fat, fiber: src.fiber, micros: src.micros || DB.emptyMicros() }]
      });
      renderPreLogModal();
    });
    document.getElementById('btnConfirmPreLog').addEventListener('click', () => {
      if (!ui.preLog) return;
      const tot = computePreLogTotals();
      const name = document.getElementById('plMealName').value.trim() || ui.preLog.mealName;
      const slot = document.getElementById('plSlot').value;
      const timeEaten = document.getElementById('plTime').value || getCurrentHHMM();
      if (document.getElementById('plSaveToMeals').checked) {
        state.meals.unshift({
          id: 'meal_' + uid(), name, servings: 1, defaultSlot: slot.toLowerCase(), isPantryFix: false,
          ingredients: tot.scaledItems.map(({ it, cand, sc }) => ({
            name: cand.name, qty: round1(it.qty * ui.preLog.mult), unit: it.unit, aisle: cand.aisle || 'Other',
            kcal: sc.kcal, protein: sc.protein, carbs: sc.carbs, fat: sc.fat, fiber: sc.fiber, micros: sc.micros
          }))
        });
      }
      if (ui.preLog.allowSaveFoodBank && document.getElementById('plSaveToFoodBank').checked) {
        tot.scaledItems.forEach(({ cand }) => {
          if (cand.sourceType !== 'foodBank') upsertFoodBankItem(cand);
        });
      }
      addLogEntries(ui.activeDate, [{
        name, kcal: tot.kcal, protein: tot.protein, carbs: tot.carbs, fat: tot.fat, fiber: tot.fiber,
        micros: tot.micros, mult: ui.preLog.mult, slot, timeEaten, sourceMealId: ui.preLog.sourceMealId
      }], `Logged ${name} (+${tot.kcal} kcal)`);
      ui.preLog = null;
      closeAllModals();
    });

    // ==================== TALK TO LOG (VOICE + AI) ====================
    document.getElementById('talkExampleChips').addEventListener('click', (e) => {
      const b = e.target.closest('.pill'); if (!b) return;
      document.getElementById('talkTranscript').value = b.dataset.example;
    });
    document.getElementById('btnToggleMic').addEventListener('click', () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { showToast('Voice dictation requires Chrome on Android/Desktop — type below instead.'); return; }
      if (ui.isRecording) { stopMicIfActive(); return; }
      const rec = new SR();
      rec.lang = 'en-GB'; rec.interimResults = true; rec.continuous = false;
      ui.speechRec = rec; ui.isRecording = true;
      document.getElementById('btnToggleMic').classList.add('recording');
      document.getElementById('micBtnLabel').textContent = 'Listening... Tap to Stop';
      const st = document.getElementById('micStatusText');
      st.style.display = 'block'; st.textContent = 'Speak now (e.g. "110g pork in two Warburtons buttered slices for lunch")';
      rec.onresult = (ev) => {
        let txt = '';
        for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript;
        document.getElementById('talkTranscript').value = txt.trim();
      };
      rec.onerror = () => stopMicIfActive();
      rec.onend = () => stopMicIfActive();
      rec.start();
    });
    document.getElementById('btnParseTalk').addEventListener('click', async () => {
      stopMicIfActive();
      const transcript = document.getElementById('talkTranscript').value.trim();
      const st = document.getElementById('talkStatus');
      if (!transcript) { st.textContent = 'Say or type what you ate first.'; return; }
      st.textContent = 'Matching against your Food Bank...';
      try {
        const res = await API.parseSpokenMeal({ transcript, foodBank: state.foodBank, apiKey: state.ai.apiKey, model: state.ai.model });
        openPreLogPreview({ mealName: res.meal_name, slot: res.slot, items: res.items, allowSaveFoodBank: true });
      } catch (err) { st.textContent = err.message; }
    });

    // ==================== RECIPE IMPORTER ====================
    document.getElementById('btnParseRecipe').addEventListener('click', async () => {
      const inputText = document.getElementById('recipeInputText').value.trim();
      const st = document.getElementById('recipeStatus');
      if (!inputText) { st.textContent = 'Paste a recipe URL or recipe text first.'; return; }
      st.textContent = 'Extracting ingredients, herbs, spices & athlete portions...';
      try {
        const res = await API.parseRecipeInput({ inputText, foodBank: state.foodBank, targetMealKcal: round0(state.targets.kcal / 3.8), apiKey: state.ai.apiKey, model: state.ai.model });
        ui.parsedRecipe = res;
        st.textContent = `Extracted ${res.items.length} ingredients (including oils, herbs & spices).`;
        document.getElementById('rcpTitle').textContent = res.recipe_name;
        document.getElementById('rcpRationale').textContent = res.portion_rationale || `Stated: ${res.stated_servings} servings · Athlete bulk suggestion: ${res.athlete_servings} servings`;
        document.getElementById('rcpBatchServings').value = res.athlete_servings;
        document.getElementById('rcpQuickServingBtns').innerHTML = `
          <button type="button" class="pill active" data-rcp-s="${res.athlete_servings}">Athlete (${res.athlete_servings} serv)</button>
          <button type="button" class="pill" data-rcp-s="${res.stated_servings}">Standard (${res.stated_servings} serv)</button>`;
        document.getElementById('recipePortionReview').style.display = 'block';
        document.getElementById('btnPreviewRecipeLog').style.display = 'inline-flex';
      } catch (err) { st.textContent = err.message; }
    });
    document.getElementById('rcpQuickServingBtns').addEventListener('click', (e) => {
      const b = e.target.closest('.pill'); if (!b) return;
      document.getElementById('rcpBatchServings').value = b.dataset.rcpS;
      document.querySelectorAll('#rcpQuickServingBtns .pill').forEach(x => x.classList.toggle('active', x === b));
    });
    document.getElementById('btnPreviewRecipeLog').addEventListener('click', () => {
      if (!ui.parsedRecipe) return;
      const batch = Math.max(1, Number(document.getElementById('rcpBatchServings').value) || 1);
      const eat = Number(document.getElementById('rcpEatPortions').value) || 1;
      const scaledItems = ui.parsedRecipe.items.map(it => ({ ...it, qty: round1(it.qty / batch) }));
      openPreLogPreview({
        mealName: ui.parsedRecipe.recipe_name, slot: ui.parsedRecipe.default_slot,
        mult: eat, items: scaledItems, allowSaveFoodBank: true, defaultSaveMeal: true
      });
    });

    // ==================== KITCHEN, FOOD BANK & WEEKLY SHOP SCANNER ====================
    document.getElementById('kitchenSubNav').addEventListener('click', (e) => { const b = e.target.closest('.pill'); if (!b) return; ui.kitchenSub = b.dataset.ksub; renderKitchen(); });
    document.getElementById('fbStockFilter').addEventListener('click', (e) => {
      const b = e.target.closest('.pill'); if (!b) return;
      ui.fbFilter = b.dataset.fbfilter;
      document.querySelectorAll('#fbStockFilter .pill').forEach(x => x.classList.toggle('active', x === b));
      renderKitchen();
    });
    document.getElementById('fbSearch').addEventListener('input', renderKitchen);
    document.getElementById('librarySearch').addEventListener('input', renderKitchen);
    document.getElementById('mealTypeFilter').addEventListener('click', (e) => {
      const b = e.target.closest('.pill'); if (!b) return;
      ui.mealFilter = b.dataset.mfilter;
      document.querySelectorAll('#mealTypeFilter .pill').forEach(x => x.classList.toggle('active', x === b));
      renderKitchen();
    });
    document.getElementById('btnOpenAddFoodBank').addEventListener('click', () => openFoodBankEdit());
    document.getElementById('btnNewMeal').addEventListener('click', () => openMealBuilder());
    document.getElementById('foodBankList').addEventListener('click', (e) => {
      const st = e.target.closest('[data-fb-stock]');
      if (st) { const fb = state.foodBank.find(x => x.id === st.dataset.fbStock); if (fb) { fb.inStock = fb.inStock === false; saveState(); renderKitchen(); } return; }
      const lg = e.target.closest('[data-fb-log]');
      if (lg) {
        const fb = state.foodBank.find(x => x.id === lg.dataset.fbLog);
        if (fb) openPreLogPreview({ mealName: fb.name, items: [{ name: fb.name, qty: fb.unitGrams || 100, unit: 'g', candidates: [{ sourceType: 'foodBank', sourceId: fb.id, label: fb.name, ...fb }] }] });
        return;
      }
      const ed = e.target.closest('[data-fb-edit]');
      if (ed) { openFoodBankEdit(ed.dataset.fbEdit); return; }
      const dl = e.target.closest('[data-fb-del]');
      if (dl) { state.foodBank = state.foodBank.filter(x => x.id !== dl.dataset.fbDel); saveState(); renderKitchen(); }
    });
    document.getElementById('formFoodBankEdit').addEventListener('submit', (e) => {
      e.preventDefault();
      upsertFoodBankItem({
        id: document.getElementById('fbEditId').value || null,
        name: document.getElementById('fbName').value, brand: document.getElementById('fbBrand').value,
        unitName: document.getElementById('fbUnitName').value, unitGrams: Number(document.getElementById('fbUnitGrams').value) || 100,
        aisle: document.getElementById('fbAisle').value, kcal: Number(document.getElementById('fbKcal').value),
        protein: Number(document.getElementById('fbProt').value), carbs: Number(document.getElementById('fbCarb').value),
        fat: Number(document.getElementById('fbFat').value), fiber: Number(document.getElementById('fbFiber').value),
        inStock: document.getElementById('fbInStock').checked
      });
      closeAllModals(); renderKitchen(); showToast('Saved to Food Bank');
    });

    // Continuous Weekly Shop Scanner
    document.getElementById('btnOpenShopScan').addEventListener('click', () => {
      document.getElementById('shopScanStatus').textContent = '';
      document.getElementById('shopLastScannedCard').innerHTML = '';
      renderShopCofid('');
      openModal('modalShopScan');
    });
    document.getElementById('shopScanModeGroup').addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn'); if (!b) return;
      ui.shopScanMode = b.dataset.ssmode;
      document.querySelectorAll('#shopScanModeGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('shopBarcodePane').style.display = ui.shopScanMode === 'barcode' ? 'block' : 'none';
      document.getElementById('shopOcrPane').style.display = ui.shopScanMode === 'ocr' ? 'block' : 'none';
      document.getElementById('shopCofidPane').style.display = ui.shopScanMode === 'cofid' ? 'block' : 'none';
    });
    async function handleShopBarcode(code) {
      const st = document.getElementById('shopScanStatus');
      st.textContent = `Looking up ${code}...`;
      try {
        const p = await API.lookupOffBarcode(code);
        if (!p) { st.textContent = `Barcode ${code} not in Open Food Facts — use Label OCR tab.`; return; }
        const saved = upsertFoodBankItem({ ...p, barcode: code, unitGrams: p.defaultGrams || 100, inStock: true });
        st.textContent = `Saved: ${saved.name} (${saved.kcal} kcal/100g)`;
        document.getElementById('shopLastScannedCard').innerHTML = `
          <div class="lookup-card flex-between">
            <div><strong class="small-strong">${esc(saved.name)}</strong><div class="small muted">${saved.kcal} kcal · ${saved.protein}g P per 100g</div></div>
            <button type="button" class="btn btn-xs btn-soft" data-fb-edit="${saved.id}">Unit Wt</button>
          </div>`;
        renderKitchen();
      } catch (err) { st.textContent = err.message; }
    }
    document.getElementById('btnStartShopCam').addEventListener('click', () => {
      document.getElementById('shopBarcodeStage').style.display = 'block';
      document.getElementById('btnStopShopCam').style.display = 'inline-flex';
      API.BarcodeScanner.startContinuous(document.getElementById('shopBarcodeVideo'), handleShopBarcode, (msg) => {
        document.getElementById('shopScanStatus').textContent = msg;
      });
    });
    document.getElementById('btnStopShopCam').addEventListener('click', () => {
      API.BarcodeScanner.stop();
      document.getElementById('shopBarcodeStage').style.display = 'none';
      document.getElementById('btnStopShopCam').style.display = 'none';
    });
    document.getElementById('btnLookupShopBarcode').addEventListener('click', () => {
      const c = document.getElementById('shopManualBarcode').value.trim();
      if (c) handleShopBarcode(c);
    });
    document.getElementById('shopOcrInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const c = await API.compressImageFile(f);
      ui.shopOcrB64 = c.base64;
      const img = document.getElementById('shopOcrPreview'); img.src = c.dataUrl; img.style.display = 'block';
      document.getElementById('btnRunShopOcr').disabled = false;
    });
    document.getElementById('btnRunShopOcr').addEventListener('click', async () => {
      const st = document.getElementById('shopOcrStatus'); st.textContent = 'Reading pack label...';
      try {
        const res = await API.extractNutritionLabelOcr({ base64: ui.shopOcrB64, apiKey: state.ai.apiKey, model: state.ai.model });
        upsertFoodBankItem({ ...res, unitGrams: res.defaultGrams || 100, inStock: true });
        st.textContent = `Saved ${res.name} to Food Bank!`; renderKitchen();
      } catch (err) { st.textContent = err.message; }
    });
    function renderShopCofid(q) {
      document.getElementById('shopCofidResults').innerHTML = DB.searchCofid(q).map(c => `
        <div class="entry-row mb-6">
          <div><strong class="small-strong">${esc(c.name)}</strong><div class="small muted">${c.kcal} kcal · ${c.protein}g P</div></div>
          <button type="button" class="btn btn-xs btn-primary" data-add-cofid-fb="${c.id}">+ Bank</button>
        </div>`).join('');
    }
    document.getElementById('shopCofidQuery').addEventListener('input', (e) => renderShopCofid(e.target.value));
    document.getElementById('shopCofidResults').addEventListener('click', (e) => {
      const b = e.target.closest('[data-add-cofid-fb]'); if (!b) return;
      const c = DB.UK_COFID_DB.find(x => x.id === b.dataset.addCofidFb); if (!c) return;
      upsertFoodBankItem({ ...DB.scaleCofidNutrients(c, 100), name: c.name, aisle: c.aisle, inStock: true });
      renderKitchen(); showToast(`Added ${c.name} to Food Bank`);
    });

    // Meals Library Actions & Meal Builder
    document.getElementById('mealsLibraryList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-edit-meal]'); if (ed) { openMealBuilder(ed.dataset.editMeal); return; }
      const dl = e.target.closest('[data-del-meal]'); if (dl && confirm('Delete this saved meal?')) { state.meals = state.meals.filter(x => x.id !== dl.dataset.delMeal); saveState(); renderAll(); }
    });
    document.getElementById('btnAddIngRow').addEventListener('click', () => { appendMbIngRow(); updateMbPreview(); });
    document.getElementById('mbIngredientsList').addEventListener('input', updateMbPreview);
    document.getElementById('mbServings').addEventListener('input', updateMbPreview);
    document.getElementById('mbIngredientsList').addEventListener('click', (e) => { if (e.target.closest('.mb-in-del')) { e.target.closest('.mb-ing-row').remove(); updateMbPreview(); } });
    document.getElementById('formMealBuilder').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = document.getElementById('mbId').value || ('meal_' + uid());
      const ingredients = Array.from(document.querySelectorAll('.mb-ing-row')).map(r => ({
        name: r.querySelector('.mb-in-name').value.trim(), qty: Number(r.querySelector('.mb-in-qty').value) || 0,
        unit: r.querySelector('.mb-in-unit').value, aisle: r.querySelector('.mb-in-aisle').value,
        kcal: Number(r.querySelector('.mb-in-kcal').value) || 0, protein: Number(r.querySelector('.mb-in-p').value) || 0,
        carbs: Number(r.querySelector('.mb-in-c').value) || 0, fat: Number(r.querySelector('.mb-in-f').value) || 0,
        fiber: Number(r.querySelector('.mb-in-fib').value) || 0
      })).filter(x => x.name);
      const rec = { id, name: document.getElementById('mbName').value.trim(), servings: Math.max(1, Number(document.getElementById('mbServings').value) || 1), defaultSlot: document.getElementById('mbDefaultSlot').value, isPantryFix: document.getElementById('mbIsPantry').checked, ingredients };
      const idx = state.meals.findIndex(x => x.id === id);
      if (idx >= 0) state.meals[idx] = rec; else state.meals.unshift(rec);
      saveState(); closeAllModals(); renderAll(); showToast(`Saved ${rec.name}`);
    });

    // ==================== SNAP CAPTURE (PHOTO / OCR / BARCODE -> PRE-LOG) ====================
    document.getElementById('captureModeGroup').addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (b) openCaptureModal(b.dataset.cmode); });
    document.getElementById('snapPhotoMain').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const c = await API.compressImageFile(f); ui.snapMainB64 = c.base64;
      document.getElementById('snapPreviewPair').style.display = 'grid';
      const img = document.getElementById('snapMainImg'); img.src = c.dataUrl; img.style.display = 'block';
      document.getElementById('btnRunPhotoScan').disabled = false;
    });
    document.getElementById('snapPhotoSide').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const c = await API.compressImageFile(f); ui.snapSideB64 = c.base64;
      const img = document.getElementById('snapSideImg'); img.src = c.dataUrl; img.style.display = 'block';
    });
    document.getElementById('btnRunPhotoScan').addEventListener('click', async () => {
      const st = document.getElementById('photoScanStatus'); st.textContent = 'Analysing plate with UK CoFID...';
      try {
        const res = await API.analyzePlatePhotos({ mainBase64: ui.snapMainB64, sideBase64: ui.snapSideB64, crockeryLabel: document.getElementById('snapCrockery').value, note: document.getElementById('snapContextNote').value, apiKey: state.ai.apiKey, model: state.ai.model });
        ui.snapItemsData = res.items;
        document.getElementById('snapMealTitle').value = res.meal_name;
        document.getElementById('snapItemsList').innerHTML = res.items.map(it => `<div class="entry-row mb-6"><strong>${esc(it.name)} (${it.grams}g)</strong><span class="small muted">${it.kcal} kcal · ${it.protein}g P</span></div>`).join('');
        document.getElementById('photoReviewArea').style.display = 'block';
        document.getElementById('btnConfirmCapture').style.display = 'inline-flex';
        st.textContent = res.confidence_note || 'Ready — review hidden oils/sauces then tap Preview Impact.';
      } catch (err) { st.textContent = err.message; }
    });
    document.getElementById('oilChipGroup').addEventListener('click', (e) => { const b = e.target.closest('.pill'); if (!b) return; ui.oilIdx = Number(b.dataset.oil); document.querySelectorAll('#oilChipGroup .pill').forEach(x => x.classList.toggle('active', x === b)); });
    document.getElementById('sauceChipGroup').addEventListener('click', (e) => { const b = e.target.closest('.pill'); if (!b) return; ui.sauceIdx = Number(b.dataset.sauce); document.querySelectorAll('#sauceChipGroup .pill').forEach(x => x.classList.toggle('active', x === b)); });

    document.getElementById('ocrLabelInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const c = await API.compressImageFile(f); ui.ocrB64 = c.base64;
      const img = document.getElementById('ocrPreviewImg'); img.src = c.dataUrl; img.style.display = 'block';
      document.getElementById('btnRunLabelOcr').disabled = false;
    });
    document.getElementById('btnRunLabelOcr').addEventListener('click', async () => {
      const st = document.getElementById('ocrStatus'); st.textContent = 'Reading UK nutrition label...';
      try {
        const res = await API.extractNutritionLabelOcr({ base64: ui.ocrB64, apiKey: state.ai.apiKey, model: state.ai.model });
        ui.ocrParsed = res;
        document.getElementById('ocrProdName').value = res.name;
        document.getElementById('ocrPortionG').value = res.defaultGrams || 100;
        document.getElementById('ocrReviewArea').style.display = 'block';
        document.getElementById('btnConfirmCapture').style.display = 'inline-flex';
        st.textContent = `Extracted ${res.kcal} kcal / ${res.protein}g P per 100g.`;
      } catch (err) { st.textContent = err.message; }
    });

    async function lookupSingleBarcode(code) {
      const st = document.getElementById('barcodeStatus'); st.textContent = `Looking up ${code}...`;
      try {
        const p = await API.lookupOffBarcode(code);
        if (!p) { st.textContent = 'Not found in Open Food Facts — switch to Pack Label OCR.'; return; }
        ui.barcodeFound = p;
        st.textContent = '';
        document.getElementById('barcodeResultCard').innerHTML = `<div class="lookup-card"><strong>${esc(p.name)}</strong><div class="small muted">${p.kcal} kcal · ${p.protein}g P per 100g (default ${p.defaultGrams}g)</div></div>`;
        document.getElementById('btnConfirmCapture').style.display = 'inline-flex';
      } catch (err) { st.textContent = err.message; }
    }
    document.getElementById('btnStartBarcodeCam').addEventListener('click', () => {
      document.getElementById('barcodeStage').style.display = 'block';
      document.getElementById('btnStopBarcodeCam').style.display = 'inline-flex';
      API.BarcodeScanner.start(document.getElementById('barcodeVideo'), (code) => {
        document.getElementById('barcodeStage').style.display = 'none';
        document.getElementById('btnStopBarcodeCam').style.display = 'none';
        lookupSingleBarcode(code);
      }, (msg) => { document.getElementById('barcodeStatus').textContent = msg; });
    });
    document.getElementById('btnStopBarcodeCam').addEventListener('click', () => { API.BarcodeScanner.stop(); document.getElementById('barcodeStage').style.display = 'none'; document.getElementById('btnStopBarcodeCam').style.display = 'none'; });
    document.getElementById('btnLookupManualBarcode').addEventListener('click', () => { const c = document.getElementById('barcodeManualInput').value.trim(); if (c) lookupSingleBarcode(c); });

    document.getElementById('btnConfirmCapture').addEventListener('click', () => {
      if (ui.captureMode === 'photo') {
        const items = ui.snapItemsData.map(it => {
          const f100 = 100 / Math.max(1, it.grams);
          return { name: it.name, qty: it.grams, unit: 'g', aisle: it.aisle, kcal100: round0(it.kcal * f100), protein100: round1(it.protein * f100), carbs100: round1(it.carbs * f100), fat100: round1(it.fat * f100), fiber100: round1(it.fiber * f100), micros100: scaleMicros(it.micros, f100) };
        });
        const oil = OIL_ADJUST[ui.oilIdx], sauce = SAUCE_ADJUST[ui.sauceIdx];
        if (oil.kcal > 0) items.push({ name: oil.label, qty: 100, unit: 'g', aisle: 'Cupboards & Grains', kcal100: oil.kcal, protein100: 0, carbs100: 0, fat100: oil.fat, fiber100: 0 });
        if (sauce.kcal > 0) items.push({ name: sauce.label, qty: 100, unit: 'g', aisle: 'Cupboards & Grains', kcal100: sauce.kcal, protein100: 0, carbs100: sauce.carbs, fat100: sauce.fat, fiber100: 0 });
        openPreLogPreview({ mealName: document.getElementById('snapMealTitle').value || 'Snapped Meal', items, allowSaveFoodBank: true });
      } else if (ui.captureMode === 'ocr' && ui.ocrParsed) {
        const r = ui.ocrParsed, g = Number(document.getElementById('ocrPortionG').value) || 100;
        openPreLogPreview({ mealName: document.getElementById('ocrProdName').value || r.name, items: [{ name: r.name, qty: g, unit: 'g', aisle: document.getElementById('ocrAisle').value, kcal100: r.kcal, protein100: r.protein, carbs100: r.carbs, fat100: r.fat, fiber100: r.fiber, micros100: r.micros }], allowSaveFoodBank: true });
      } else if (ui.captureMode === 'barcode' && ui.barcodeFound) {
        const p = ui.barcodeFound;
        openPreLogPreview({ mealName: p.name, items: [{ name: p.name, qty: p.defaultGrams || 100, unit: 'g', aisle: p.aisle, kcal100: p.kcal, protein100: p.protein, carbs100: p.carbs, fat100: p.fat, fiber100: p.fiber, micros100: p.micros }], allowSaveFoodBank: true });
      }
    });

    // Manual Quick Add -> Pre-Log Preview
    document.getElementById('formQuickAdd').addEventListener('submit', (e) => {
      e.preventDefault();
      openPreLogPreview({
        mealName: document.getElementById('qaName').value.trim(),
        slot: document.getElementById('qaSlot').value,
        timeEaten: document.getElementById('qaTime').value,
        items: [{
          name: document.getElementById('qaName').value.trim(), qty: 100, unit: 'g', aisle: 'Other',
          kcal100: Number(document.getElementById('qaKcal').value) || 0,
          protein100: Number(document.getElementById('qaProt').value) || 0,
          carbs100: Number(document.getElementById('qaCarb').value) || 0,
          fat100: Number(document.getElementById('qaFat').value) || 0,
          fiber100: Number(document.getElementById('qaFiber').value) || 0
        }]
      });
    });

    // ==================== PLAN, SHOPPING & HEALTH EVENTS ====================
    document.getElementById('weekSubNav').addEventListener('click', (e) => { const b = e.target.closest('.pill'); if (!b) return; ui.weekSub = b.dataset.wsub; renderWeek(); });
    document.getElementById('weekPlannerView').addEventListener('click', (e) => {
      const add = e.target.closest('[data-assign-slot]');
      if (add) {
        const [day, slot] = add.dataset.assignSlot.split('|');
        ui.assignTarget = { day, slot, mult: 1 };
        document.getElementById('assignSlotTitle').textContent = `Add to ${day.toUpperCase()} ${slot}`;
        renderAssignModalList();
        openModal('modalAssignSlot');
      }
      const rm = e.target.closest('[data-rm-slot]');
      if (rm) {
        const [day, slot, idx] = rm.dataset.rmSlot.split('|');
        state.weekPlan[day][slot].splice(Number(idx), 1); saveState(); renderWeek();
      }
    });
    function renderAssignModalList() {
      const q = (document.getElementById('assignSearch').value || '').toLowerCase();
      document.getElementById('assignMealList').innerHTML = state.meals.filter(m => !q || m.name.toLowerCase().includes(q)).map(m => `
        <button type="button" class="quick-row" data-pick-assign="${m.id}">
          <div class="quick-title">${esc(m.name)}</div><span class="plus-icon">+</span>
        </button>`).join('');
    }
    document.getElementById('assignSearch').addEventListener('input', renderAssignModalList);
    document.getElementById('assignMultGroup').addEventListener('click', (e) => {
      const b = e.target.closest('.seg-btn'); if (!b) return;
      ui.assignTarget.mult = Number(b.dataset.amult) || 1;
      document.querySelectorAll('#assignMultGroup .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    });
    document.getElementById('assignMealList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick-assign]'); if (!b) return;
      const { day, slot, mult } = ui.assignTarget;
      if (!state.weekPlan[day]) state.weekPlan[day] = { breakfast: [], lunch: [], dinner: [], snacks: [] };
      state.weekPlan[day][slot].push({ mealId: b.dataset.pickAssign, mult });
      saveState(); renderWeek(); showToast('Added to plan');
    });

    document.getElementById('shoppingListContainer').addEventListener('click', (e) => {
      const row = e.target.closest('[data-shop-toggle]'); if (!row) return;
      const k = row.dataset.shopToggle; state.shoppingChecked[k] = !state.shoppingChecked[k]; saveState(); renderWeek();
    });
    document.getElementById('btnAddShopToFoodBank').addEventListener('click', () => {
      let n = 0;
      buildShoppingList().forEach(it => {
        if (!state.shoppingChecked[it.key]) return;
        const c = DB.matchCofidFood(it.name);
        if (c) { upsertFoodBankItem({ ...DB.scaleCofidNutrients(c, 100), name: it.name, aisle: it.aisle, inStock: true }); n++; }
      });
      renderKitchen(); showToast(n ? `Synced ${n} checked items into Food Bank` : 'Check off items on your list first');
    });
    document.getElementById('btnCopyShopList').addEventListener('click', async () => {
      const txt = buildShoppingList().map(i => `- ${i.name}: ${i.qty} ${i.unit}`).join('\n');
      await copyClipboard(txt); showToast('Shopping list copied');
    });
    document.getElementById('btnToggleHideChecked').addEventListener('click', () => { ui.hideCheckedShop = !ui.hideCheckedShop; renderWeek(); });
    document.getElementById('btnUncheckAll').addEventListener('click', () => { state.shoppingChecked = {}; saveState(); renderWeek(); });

    // Copy Day & Templates
    document.getElementById('btnOpenCopyDay').addEventListener('click', () => {
      document.getElementById('copyFromDay').innerHTML = DB.DAYS.map(d => `<option value="${d.key}">${d.label}</option>`).join('');
      document.getElementById('copyToCheckboxes').innerHTML = DB.DAYS.map(d => `<label class="pill"><input type="checkbox" value="${d.key}" style="margin-right:4px;"/>${d.short}</label>`).join('');
      openModal('modalCopyDay');
    });
    document.getElementById('btnSelectWeekdays').addEventListener('click', () => document.querySelectorAll('#copyToCheckboxes input').forEach(i => { i.checked = ['mon', 'tue', 'wed', 'thu', 'fri'].includes(i.value); }));
    document.getElementById('btnSelectAllDays').addEventListener('click', () => document.querySelectorAll('#copyToCheckboxes input').forEach(i => { i.checked = true; }));
    document.getElementById('btnConfirmCopyDay').addEventListener('click', () => {
      const src = document.getElementById('copyFromDay').value;
      document.querySelectorAll('#copyToCheckboxes input:checked').forEach(i => { if (i.value !== src) state.weekPlan[i.value] = JSON.parse(JSON.stringify(state.weekPlan[src])); });
      saveState(); closeAllModals(); renderWeek(); showToast('Day plan copied');
    });
    document.getElementById('btnOpenTemplates').addEventListener('click', () => {
      document.getElementById('templatesList').innerHTML = state.weekTemplates.map(t => `<div class="entry-row"><strong>${esc(t.name)}</strong><button type="button" class="btn btn-xs btn-primary" data-load-tpl="${t.id}">Load</button></div>`).join('');
      openModal('modalTemplates');
    });
    document.getElementById('btnSaveTemplate').addEventListener('click', () => {
      const n = document.getElementById('newTemplateName').value.trim(); if (!n) return;
      state.weekTemplates.unshift({ id: 'tpl_' + uid(), name: n, plan: JSON.parse(JSON.stringify(state.weekPlan)) });
      saveState(); closeAllModals(); showToast(`Saved template "${n}"`);
    });
    document.getElementById('templatesList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-load-tpl]'); if (!b) return;
      const t = state.weekTemplates.find(x => x.id === b.dataset.loadTpl); if (!t) return;
      state.weekPlan = JSON.parse(JSON.stringify(t.plan)); saveState(); closeAllModals(); renderWeek(); showToast(`Loaded ${t.name}`);
    });
    document.getElementById('btnClearWeekPlan').addEventListener('click', () => { if (!confirm('Clear entire 7-day plan?')) return; state.weekPlan = DB.createEmptyWeekPlan(); saveState(); closeAllModals(); renderWeek(); });

    // Health Subnav, Nutrient Detail, TDEE, Sleep & History
    document.getElementById('healthSubNav').addEventListener('click', (e) => { const b = e.target.closest('.pill'); if (!b) return; ui.healthSub = b.dataset.hsub; renderHealth(); });
    document.getElementById('insightsRangeGroup').addEventListener('click', (e) => { const b = e.target.closest('.seg-btn'); if (!b) return; ui.insightsRange = Number(b.dataset.range); renderHealth(); });
    document.getElementById('tab-health').addEventListener('click', (e) => {
      const nc = e.target.closest('[data-nut-key]');
      if (nc) {
        const g = DB.NUTRIENT_GUIDE[nc.dataset.nutKey]; if (!g) return;
        document.getElementById('ndTitle').textContent = g.label;
        document.getElementById('ndBody').innerHTML = `
          <p class="small"><strong>What it does:</strong> ${esc(g.whatItDoes)}</p>
          <p class="small"><strong>If low:</strong> ${esc(g.lowMeaning)}</p>
          <p class="small"><strong>If high:</strong> ${esc(g.highMeaning)}</p>
          <div class="section-label">Best UK Fixes</div>
          <div class="pill-row">${(g.fixes || []).map(f => `<span class="badge badge-accent">${esc(f)}</span>`).join('')}</div>`;
        openModal('modalNutrientDetail');
      }
      const apply = e.target.closest('#btnApplySuggestedKcal');
      if (apply) { state.targets.kcal = Number(apply.dataset.kcal); saveState(); renderAll(); showToast(`Updated target to ${state.targets.kcal} kcal`); }
      const bar = e.target.closest('[data-inspect-day]');
      if (bar) { ui.historyDate = bar.dataset.inspectDay; ui.healthSub = 'sleep'; renderHealth(); }
    });
    document.getElementById('btnResetTdeeBaseline').addEventListener('click', () => { state.tdeeResetDate = ui.activeDate; saveState(); renderHealth(); showToast('Adaptive TDEE baseline reset to today'); });
    document.getElementById('btnHistPrev').addEventListener('click', () => { ui.historyDate = shiftDate(ui.historyDate, -1); renderHealth(); });
    document.getElementById('btnHistNext').addEventListener('click', () => { ui.historyDate = shiftDate(ui.historyDate, 1); renderHealth(); });
    document.getElementById('btnHistToday').addEventListener('click', () => { ui.historyDate = getLocalDateStr(); renderHealth(); });
    document.getElementById('histDatePicker').addEventListener('change', (e) => { if (e.target.value) { ui.historyDate = e.target.value; renderHealth(); } });
    document.getElementById('btnEditDayInToday').addEventListener('click', () => { ui.activeDate = ui.historyDate; document.querySelector('.nav-btn[data-tab="today"]').click(); });

    // Zepp Sleep Sync
    document.getElementById('zeppShotInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const c = await API.compressImageFile(f); ui.zeppShotB64 = c.base64;
      const img = document.getElementById('zeppShotPreview'); img.src = c.dataUrl; img.style.display = 'block';
      document.getElementById('btnRunZeppOcr').style.display = 'block';
    });
    document.getElementById('btnRunZeppOcr').addEventListener('click', async () => {
      const st = document.getElementById('zeppOcrStatus'); st.textContent = 'Reading Zepp sleep screenshot...';
      try {
        const res = await API.extractZeppSleepFromScreenshot({ base64: ui.zeppShotB64, referenceDate: ui.activeDate, apiKey: state.ai.apiKey, model: state.ai.model });
        res.entries.forEach(en => saveDailyCheckin(en.date, { bedtime: en.bedtime || undefined, wakeTime: en.wakeTime || undefined, sleepHrs: en.sleepHrs || undefined }));
        st.textContent = res.note; openSleepSyncModal(); renderAll();
      } catch (err) { st.textContent = err.message; }
    });
    document.getElementById('sleepCsvInput').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const entries = API.parseSleepCsv(await f.text());
      entries.forEach(en => saveDailyCheckin(en.date, { bedtime: en.bedtime || undefined, wakeTime: en.wakeTime || undefined, sleepHrs: en.sleepHrs || undefined }));
      openSleepSyncModal(); renderAll(); showToast(`Imported ${entries.length} sleep nights`);
    });
    document.getElementById('btnSaveSleepBatch').addEventListener('click', () => {
      document.querySelectorAll('#sleepBatchList .sleep-row').forEach(r => {
        const bed = r.querySelector('.slp-bed').value, wake = r.querySelector('.slp-wake').value;
        if (bed || wake) saveDailyCheckin(r.dataset.sdate, { bedtime: bed, wakeTime: wake });
      });
      closeAllModals(); renderAll(); showToast('Sleep data saved');
    });

    // Profile & Settings
    function openProfileModal() {
      const p = state.profile, t = state.targets;
      document.getElementById('pWeight').value = p.weightKg; document.getElementById('pHeight').value = p.heightCm;
      document.getElementById('pAge').value = p.age; document.getElementById('pSex').value = p.sex;
      document.getElementById('pTargetWeight').value = p.targetWeightKg || 70; document.getElementById('pActivity').value = String(p.activity);
      document.getElementById('pGoal').value = p.goal;
      document.getElementById('tKcal').value = t.kcal; document.getElementById('tProt').value = t.protein;
      document.getElementById('tCarb').value = t.carbs; document.getElementById('tFat').value = t.fat; document.getElementById('tFiber').value = t.fiber;
      openModal('modalProfile');
    }
    document.getElementById('btnRecalcFromStats').addEventListener('click', () => {
      const w = Number(document.getElementById('pWeight').value) || 58, h = Number(document.getElementById('pHeight').value) || 181;
      const age = Number(document.getElementById('pAge').value) || 19, sex = document.getElementById('pSex').value;
      const act = Number(document.getElementById('pActivity').value) || 1.725, goal = document.getElementById('pGoal').value;
      const bmr = 10 * w + 6.25 * h - 5 * age + (sex === 'male' ? 5 : -161);
      const off = { lean_bulk: 300, steady_bulk: 450, maintain: 0, cut: -350 }[goal] || 450;
      const kcal = Math.round((bmr * act + off) / 50) * 50;
      const prot = Math.round(w * 2.2);
      const fat = Math.round((kcal * 0.25) / 9);
      const carb = Math.round((kcal - prot * 4 - fat * 9) / 4);
      document.getElementById('tKcal').value = kcal; document.getElementById('tProt').value = prot;
      document.getElementById('tCarb').value = carb; document.getElementById('tFat').value = fat; document.getElementById('tFiber').value = 35;
    });
    document.getElementById('formProfile').addEventListener('submit', (e) => {
      e.preventDefault();
      state.profile = {
        weightKg: Number(document.getElementById('pWeight').value), heightCm: Number(document.getElementById('pHeight').value),
        age: Number(document.getElementById('pAge').value), sex: document.getElementById('pSex').value,
        targetWeightKg: Number(document.getElementById('pTargetWeight').value), activity: Number(document.getElementById('pActivity').value),
        goal: document.getElementById('pGoal').value
      };
      state.targets = {
        kcal: Number(document.getElementById('tKcal').value), protein: Number(document.getElementById('tProt').value),
        carbs: Number(document.getElementById('tCarb').value), fat: Number(document.getElementById('tFat').value),
        fiber: Number(document.getElementById('tFiber').value)
      };
      saveState(); closeAllModals(); renderAll(); showToast('Stats & targets saved');
    });

    function openSettingsModal() {
      document.getElementById('setDarkTheme').checked = state.theme !== 'light';
      document.getElementById('setSuppCreatine').value = state.supplements.creatineG;
      document.getElementById('setSuppVitD').value = state.supplements.vitDUg;
      document.getElementById('setSuppOmega3').value = state.supplements.omega3G;
      document.getElementById('calPlateCm').value = state.crockery.plateCm;
      document.getElementById('calBowlMl').value = state.crockery.bowlMl;
      document.getElementById('calShakerMl').value = state.crockery.shakerMl;
      document.getElementById('aiApiKeyInput').value = state.ai.apiKey || '';
      document.getElementById('aiModelSelect').value = state.ai.model || 'gemini-3.8-flash';
      document.getElementById('usdaApiKeyInput').value = state.ai.usdaKey || '';
      renderLifeOsSettings();
      document.getElementById('storageStats').textContent = `${state.foodBank.length} Food Bank items · ${state.meals.length} Meals · ${Object.keys(state.logs).length} Days logged`;
      openModal('modalSettings');
    }
    document.getElementById('formSettings').addEventListener('submit', (e) => {
      e.preventDefault();
      state.theme = document.getElementById('setDarkTheme').checked ? 'dark' : 'light';
      state.supplements = { creatineG: Number(document.getElementById('setSuppCreatine').value) || 5, vitDUg: Number(document.getElementById('setSuppVitD').value) || 25, omega3G: Number(document.getElementById('setSuppOmega3').value) || 1 };
      state.crockery = { plateCm: Number(document.getElementById('calPlateCm').value) || 27, bowlMl: Number(document.getElementById('calBowlMl').value) || 600, shakerMl: Number(document.getElementById('calShakerMl').value) || 700 };
      state.ai = { apiKey: document.getElementById('aiApiKeyInput').value.trim(), model: document.getElementById('aiModelSelect').value, usdaKey: document.getElementById('usdaApiKeyInput').value.trim() };
      state.lifeos.useTargets = document.getElementById('lifeOsUseTargets').checked;
      const pasted = document.getElementById('lifeOsLinkInput').value.trim();
      if (pasted && !lifeOsAcceptLink(pasted)) { showToast('That Life OS link is not valid'); return; }
      saveState(); closeAllModals(); renderAll(); showToast('Settings saved');
      if (lifeOsLinked()) lifeOsSync(true);
    });
    document.getElementById('btnExportJson').addEventListener('click', () => {
      const exportState = { ...state, lifeos: { ...state.lifeos, token: '' } };
      const blob = new Blob([JSON.stringify(exportState, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `macro-hub-backup-${getLocalDateStr()}.json`; a.click();
    });
    document.getElementById('importJsonFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { state = JSON.parse(await f.text()); saveState(); closeAllModals(); renderAll(); showToast('Backup restored'); }
      catch (_) { showToast('Invalid JSON backup file'); }
    });
    document.getElementById('btnResetDefaults').addEventListener('click', () => {
      if (!confirm('Reset all MacroHub data to starter defaults?')) return;
      localStorage.removeItem(STORAGE_KEY); state = DB.getDefaultStarterState(); saveState(); closeAllModals(); renderAll();
    });

    // AI Coach (Week & Health)
    async function triggerCoach(outId, mode) {
      const box = document.getElementById(outId);
      box.innerHTML = `<div class="coach-box small muted">Analysing your 7-day logs, sleep &amp; nutrient audit...</div>`;
      try {
        const res = await API.runAiNutritionCoach({
          mode, profile: state.profile, targets: state.targets, recentDays: [],
          nutrientAudit: computeRollingAudit(7).items, weekSummary: computeWeekSummary(),
          meals: state.meals.map(m => ({ ...m, perServing: mealPerServing(m) })),
          apiKey: state.ai.apiKey, model: state.ai.model
        });
        box.innerHTML = `<div class="coach-box"><strong class="small-strong">${esc(res.headline)}</strong><p class="small mt-4 mb-6">${esc(res.summary)}</p>${(res.swaps || []).map(s => `<div class="coach-swap"><strong>${esc(s.title)}</strong> <span class="badge badge-accent">${esc(s.impact)}</span><div class="small muted mt-4">${esc(s.detail)}</div></div>`).join('')}</div>`;
      } catch (err) { box.innerHTML = `<div class="coach-box small" style="color:var(--danger);">${esc(err.message)}</div>`; }
    }
    document.getElementById('btnCoachWeek').addEventListener('click', () => triggerCoach('weekCoachOutput', 'weekly_plan'));
    document.getElementById('btnCoachInsights').addEventListener('click', () => triggerCoach('insightsCoachOutput', 'morning_energy_and_micros'));

    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);
  }


  // ==================== LIFE OS LINK ====================
  // Sends each day's food log to Jake's Life OS logbook (Diet tab) through his own bridge,
  // and takes the day's calorie target (training or rest day) back. Local data stays the source
  // of truth: a day is re-sent whole and replaces that day's MacroHub rows in the logbook.
  var lifeOsDirty = new Set();
  var lifeOsTimer = null, lifeOsBusy = false;

  function lifeOsLinked() { return !!(state.lifeos && state.lifeos.url && state.lifeos.token); }
  function lifeOsTargetsActive() {
    return lifeOsLinked() && state.lifeos.useTargets && state.lifeos.targetsDate === getLocalDateStr();
  }
  function lifeOsMarkDirty() {
    if (!lifeOsDirty || !lifeOsLinked()) return;
    lifeOsDirty.add(getLocalDateStr());
    if (ui && ui.activeDate) lifeOsDirty.add(ui.activeDate);
    clearTimeout(lifeOsTimer);
    lifeOsTimer = setTimeout(() => lifeOsSync(false), 15000);
  }
  function lifeOsAcceptLink(text) {
    // The bridge's own /exec address on its own: keep the saved key, fix the address
    const bare = String(text).trim();
    if (/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(bare)) {
      if (!state.lifeos || !state.lifeos.token) return false;
      state.lifeos = { ...LIFEOS_DEFAULT, ...state.lifeos, url: bare, lastError: '' };
      saveStateQuiet();
      return true;
    }
    const m = String(text).match(/lifeos=([A-Za-z0-9_\-=]+)/);
    const code = m ? m[1] : String(text).trim();
    try {
      const json = JSON.parse(atob(code.replace(/-/g, '+').replace(/_/g, '/')));
      if (!json.u || !/^https:\/\/script\.google(usercontent)?\.com\//.test(json.u) || !json.t) return false;
      state.lifeos = { ...LIFEOS_DEFAULT, ...state.lifeos, url: json.u, token: json.t, lastError: '' };
      saveStateQuiet();
      return true;
    } catch (_) { return false; }
  }
  function lifeOsEntryRows(ds) {
    return getDayLog(ds).map(e => ({
      time: e.timeEaten || '12:00', meal: e.slot || 'Snacks', food: e.name,
      amount: (Number(e.mult) && Number(e.mult) !== 1) ? `${round2(Number(e.mult))} x serving` : '',
      kcal: Number(e.kcal) || 0, protein: Number(e.protein) || 0, carbs: Number(e.carbs) || 0,
      fat: Number(e.fat) || 0, fibre: Number(e.fiber) || 0
    }));
  }
  async function lifeOsSync(showResult) {
    if (!lifeOsLinked() || lifeOsBusy) return;
    if (!navigator.onLine) { if (showResult) showToast('Offline: Life OS will sync when you are back online'); return; }
    lifeOsBusy = true;
    const today = getLocalDateStr();
    const days = new Set([today, shiftDate(today, -1), ...lifeOsDirty]);
    const list = [...days].sort().slice(-7);
    const ops = list.map(ds => {
      const op = { op: 'diet', uid: `mh-${ds}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, date: ds, rows: lifeOsEntryRows(ds) };
      const w = Number(getDayCheckin(ds).weightKg);
      if (w >= 30) op.weightKg = w;
      return op;
    });
    try {
      const res = await fetch(state.lifeos.url, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: state.lifeos.token, client: 'macrohub', want: 'dietTargets', ops })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error === 'bad token' ? 'The bridge refused the key: reconnect from Life OS > Connect MacroHub' : (data.error || 'Bridge error'));
      const failed = (data.results || []).filter(r => !r.ok);
      if (failed.length) throw new Error(failed[0].error || 'A day did not save');
      list.forEach(ds => lifeOsDirty.delete(ds));
      state.lifeos.lastSyncAt = Date.now(); state.lifeos.lastError = '';
      const changed = lifeOsApplyTargets(data.dietTargets);
      saveStateQuiet();
      if (changed) renderAll();
      if (showResult) showToast(`Synced ${list.length} days to Life OS`);
    } catch (err) {
      const msg = String(err && err.message || err);
      state.lifeos.lastError = /failed to fetch|networkerror|load failed|unexpected token|json/i.test(msg)
        ? "Couldn't reach the Life OS bridge. Update the bridge, then reconnect from Life OS > Connect MacroHub."
        : msg;
      saveStateQuiet();
      if (showResult) showToast(state.lifeos.lastError.startsWith("Couldn't") ? state.lifeos.lastError : `Life OS sync failed: ${state.lifeos.lastError}`);
    } finally {
      lifeOsBusy = false;
      renderLifeOsSettings();
    }
  }
  function lifeOsApplyTargets(t) {
    const today = getLocalDateStr();
    const day = t && t.days && t.days[today];
    if (!day) return false;
    state.lifeos.dayType = day.dayType; state.lifeos.targetsDate = today;
    if (!state.lifeos.useTargets) return false;
    const before = JSON.stringify(state.targets);
    const kcal = Math.round(Number(day.kcal)), protein = Math.round(Number(t.protein) || state.targets.protein);
    const fat = Number(state.targets.fat) || Math.round(kcal * 0.25 / 9);
    state.targets = { ...state.targets, kcal, protein, fiber: Math.round(Number(t.fibre) || state.targets.fiber),
      carbs: Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4)) };
    return JSON.stringify(state.targets) !== before;
  }
  function renderLifeOsSettings() {
    const el = document.getElementById('lifeOsStatus');
    if (!el) return;
    const L = state.lifeos;
    document.getElementById('lifeOsUseTargets').checked = !!L.useTargets;
    document.getElementById('lifeOsLinkInput').value = '';
    if (!lifeOsLinked()) { el.textContent = 'Not linked. In the Life OS logbook use Life OS > Connect MacroHub, then open or paste that link.'; return; }
    const when = L.lastSyncAt ? new Date(L.lastSyncAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'not yet';
    el.textContent = (/\/exec$/.test(L.url) ? '' : 'Bridge address looks wrong (not /exec): paste the /exec address into Connection link. ') + `Linked. Last sync: ${when}.` + (L.dayType && L.targetsDate === getLocalDateStr() ? ` Today is a ${L.dayType.toLowerCase()} day.` : '') + (L.lastError ? ` Last error: ${L.lastError}` : '');
  }
  function lifeOsWire() {
    const syncBtn = document.getElementById('btnLifeOsSync');
    if (syncBtn) syncBtn.addEventListener('click', () => {
      const pasted = document.getElementById('lifeOsLinkInput').value.trim();
      if (pasted && !lifeOsAcceptLink(pasted)) { showToast('That Life OS link is not valid'); return; }
      if (!lifeOsLinked()) { showToast('Link Life OS first'); return; }
      lifeOsSync(true);
    });
    const unlink = document.getElementById('btnLifeOsUnlink');
    if (unlink) unlink.addEventListener('click', () => {
      state.lifeos = { ...LIFEOS_DEFAULT }; saveStateQuiet(); renderLifeOsSettings(); renderAll(); showToast('Life OS unlinked');
    });
    window.addEventListener('online', () => lifeOsSync(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && lifeOsDirty.size) lifeOsSync(false);
      if (document.visibilityState === 'visible' && lifeOsLinked() && state.lifeos.targetsDate !== getLocalDateStr()) lifeOsSync(false);
    });
  }
  function lifeOsFromUrl() {
    const m = window.location.hash.match(/lifeos=([A-Za-z0-9_\-=]+)/);
    if (!m) return;
    const ok = lifeOsAcceptLink(m[1]);
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    showToast(ok ? 'Linked to Life OS. Syncing your food log...' : 'That Life OS link is not valid');
    if (ok) lifeOsSync(true);
  }

  // ==================== BOOT & ANDROID SHARE TARGET HANDLER ====================
  function handleIncomingShare() {
    const params = new URLSearchParams(window.location.search);
    const shared = [params.get('shared_title'), params.get('shared_text'), params.get('shared_url')].filter(Boolean).join('\n').trim();
    if (!shared) return;
    document.getElementById('recipeInputText').value = shared;
    openModal('modalRecipe');
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  function init() {
    const aisleHtml = DB.AISLES.map(a => `<option value="${a}">${a}</option>`).join('');
    ['fbAisle', 'ocrAisle'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = aisleHtml; });
    wireEvents();
    lifeOsWire();
    updateOnlineBadge();
    renderAll();
    handleIncomingShare();
    // A link pasted into the address bar of an open MacroHub only changes the #, so listen for it too
    window.addEventListener('hashchange', lifeOsFromUrl);
    if (/lifeos=/.test(window.location.hash)) lifeOsFromUrl();
    else if (lifeOsLinked()) lifeOsSync(false);
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})();