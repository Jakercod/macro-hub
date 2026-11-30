/* MacroHub — Verified APIs (Open Food Facts v2, USDA FDC), BarcodeDetector, Zepp Sleep Sync & Gemini AI */
(function (global) {
  'use strict';

  const round0 = (n) => Math.round(Number(n) || 0);
  const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  // ==================== IMAGE COMPRESSION ====================
  function compressImageFile(file, maxDim = 1280, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read image file'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image format'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve({ dataUrl, base64: dataUrl.split(',')[1] || '', mimeType: 'image/jpeg' });
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
  }

  // ==================== OPEN FOOD FACTS UK API v2 ====================
  function parseServingGrams(servingStr) {
    if (!servingStr) return 100;
    const m = String(servingStr).match(/(\d+(?:\.\d+)?)\s*(g|ml)/i);
    if (m) {
      const val = Number(m[1]);
      if (val >= 5 && val <= 1500) return Math.round(val);
    }
    return 100;
  }

  function parseOFFNutriments(nutriments, productName) {
    const n = nutriments || {};
    // CRITICAL GUARDRAIL: Never read raw nutriments.energy (often kJ).
    let kcal = 0;
    if (n['energy-kcal_100g'] !== undefined && n['energy-kcal_100g'] !== null && n['energy-kcal_100g'] !== '' && Number.isFinite(Number(n['energy-kcal_100g']))) {
      kcal = Math.round(Number(n['energy-kcal_100g']));
    } else if (n['energy-kj_100g'] !== undefined && n['energy-kj_100g'] !== null && n['energy-kj_100g'] !== '' && Number.isFinite(Number(n['energy-kj_100g']))) {
      kcal = Math.round(Number(n['energy-kj_100g']) / 4.184);
    }

    const num = (v) => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) ? round2(Number(v)) : 0;

    const micros = global.MacroDB ? global.MacroDB.emptyMicros() : {};
    const matched = global.MacroDB ? global.MacroDB.matchCofidFood(productName) : null;
    if (matched) {
      global.MacroDB.MICRO_KEYS.forEach(k => { micros[k] = Number(matched[k]) || 0; });
    }

    const packSatFat = num(n['saturated-fat_100g']);
    const packSalt = num(n['salt_100g']) || round2(num(n['sodium_100g']) * 2.5);
    const packSugars = num(n['sugars_100g']);
    if (packSatFat > 0) micros.satFat = packSatFat;
    if (packSalt > 0) micros.salt = packSalt;

    // Preserve 0g free sugars for plain milk / plain Greek yoghurt / whole produce
    const isPlainIntrinsic = matched && matched.freeSugars === 0 && (matched.aisle === 'Produce' || matched.aisle === 'Dairy & Eggs');
    if (packSugars > 0 && !isPlainIntrinsic) {
      micros.freeSugars = round1(packSugars);
    }

    if (n['iron_100g'] && Number(n['iron_100g']) < 0.2) micros.iron = round2(Number(n['iron_100g']) * 1000);
    if (n['calcium_100g'] && Number(n['calcium_100g']) < 3) micros.calcium = round1(Number(n['calcium_100g']) * 1000);

    return {
      kcal,
      protein: round1(num(n['proteins_100g'])),
      carbs: round1(num(n['carbohydrates_100g'])),
      fat: round1(num(n['fat_100g'])),
      fiber: round1(num(n['fiber_100g'])),
      micros
    };
  }

  async function lookupOffBarcode(barcode, signal) {
    if (!navigator.onLine) throw new Error('Offline — barcode lookup needs internet access.');
    const clean = String(barcode || '').replace(/\D/g, '');
    if (clean.length < 8) throw new Error('Enter a valid 8–14 digit barcode.');

    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json?fields=code,product_name,brands,nutriments,serving_size`;
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(`Open Food Facts HTTP ${resp.status}`);
    const data = await resp.json();

    if (data.status !== 1 || !data.product) return null;

    const p = data.product;
    const name = p.product_name || 'UK Packaged Product';
    const nuts = parseOFFNutriments(p.nutriments, name);
    return {
      source: 'Open Food Facts UK',
      code: clean,
      name,
      brand: p.brands || '',
      servingSize: p.serving_size || '',
      defaultGrams: parseServingGrams(p.serving_size),
      aisle: 'Other',
      ...nuts
    };
  }

  async function searchOffUK(query, signal) {
    if (!navigator.onLine) throw new Error('Offline — UK supermarket pack search needs internet access.');
    const q = String(query || '').trim();
    if (!q) return [];
    if (/^\d{8,14}$/.test(q)) {
      const single = await lookupOffBarcode(q, signal);
      return single ? [single] : [];
    }

    const url = `https://world.openfoodfacts.org/api/v2/search?search_terms=${encodeURIComponent(q)}&countries_tags_en=united-kingdom&page_size=8&fields=code,product_name,brands,nutriments,serving_size`;
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(`Open Food Facts HTTP ${resp.status}`);
    const data = await resp.json();
    const list = Array.isArray(data.products) ? data.products : [];

    return list
      .filter(p => p && (p.product_name || p.brands))
      .map(p => {
        const name = p.product_name || 'UK Product';
        const nuts = parseOFFNutriments(p.nutriments, name);
        return {
          source: 'Open Food Facts UK',
          code: p.code || '',
          name,
          brand: p.brands || '',
          servingSize: p.serving_size || '',
          defaultGrams: parseServingGrams(p.serving_size),
          aisle: 'Other',
          ...nuts
        };
      });
  }

  // ==================== USDA FOODDATA CENTRAL API (FULL MICRONUTRIENTS) ====================
  function mapUsdaFood(food) {
    const byNum = {};
    (food.foodNutrients || []).forEach(fn => {
      const numKey = String(fn.nutrientNumber || fn.nutrientId || '');
      if (numKey) byNum[numKey] = Number(fn.value) || 0;
    });

    const getVal = (nums) => {
      for (const k of nums) {
        if (byNum[k] !== undefined && byNum[k] > 0) return byNum[k];
      }
      return 0;
    };

    let kcal = getVal(['208', '957', '958']);
    if (!kcal && byNum['268']) kcal = byNum['268'] / 4.184;

    const sodiumMg = getVal(['307']);
    const omega3 = round2(getVal(['851']) + getVal(['629']) + getVal(['621']) + getVal(['631']));
    const addedSugars = getVal(['539']);
    const matched = global.MacroDB ? global.MacroDB.matchCofidFood(food.description) : null;
    const freeSugars = addedSugars > 0
      ? round1(addedSugars)
      : (matched ? Number(matched.freeSugars) || 0 : 0);

    const micros = {
      satFat: round2(getVal(['606'])),
      salt: round2((sodiumMg * 2.5) / 1000),
      freeSugars,
      iron: round2(getVal(['303'])),
      calcium: round1(getVal(['301'])),
      magnesium: round1(getVal(['304'])),
      potassium: round1(getVal(['306'])),
      zinc: round2(getVal(['309'])),
      vitC: round1(getVal(['401'])),
      vitD: round2(getVal(['328'])),
      vitB12: round2(getVal(['418'])),
      folate: round1(getVal(['417', '435'])),
      omega3
    };

    return {
      source: `USDA (${food.dataType || 'Lab'})`,
      code: String(food.fdcId || ''),
      name: food.description || 'USDA Food',
      brand: food.brandOwner || '',
      servingSize: '100g lab reference',
      defaultGrams: 100,
      aisle: matched ? matched.aisle : 'Other',
      kcal: round0(kcal),
      protein: round1(getVal(['203'])),
      carbs: round1(getVal(['205'])),
      fat: round1(getVal(['204'])),
      fiber: round1(getVal(['291'])),
      micros
    };
  }

  async function searchUsda(query, apiKey, signal) {
    if (!navigator.onLine) throw new Error('Offline — USDA search needs internet access (switch to UK Offline tab).');
    const q = String(query || '').trim();
    if (!q) return [];
    const key = (apiKey || '').trim() || 'DEMO_KEY';
    const url = `https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${encodeURIComponent(key)}&query=${encodeURIComponent(q)}&dataType=Foundation,SR%20Legacy&pageSize=10`;
    const resp = await fetch(url, { signal });
    if (resp.status === 429) {
      throw new Error('USDA DEMO_KEY rate limit reached — add a free key from api.data.gov in Settings.');
    }
    if (!resp.ok) throw new Error(`USDA API HTTP ${resp.status}`);
    const data = await resp.json();
    return (data.foods || []).map(mapUsdaFood);
  }

  // ==================== NATIVE CHROME BARCODE DETECTOR ====================
  const BarcodeScanner = {
    stream: null,
    rafId: null,
    active: false,

    isSupported() {
      return typeof window !== 'undefined' && 'BarcodeDetector' in window && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
    },

    async start(videoEl, onDetect, onError) {
      this.stop();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        onError('Camera access requires HTTPS (GitHub Pages / Netlify) on Android Chrome. Use manual barcode entry below.');
        return;
      }
      if (!('BarcodeDetector' in window)) {
        onError('Live BarcodeDetector requires Android Chrome over HTTPS. Type the barcode below or switch to Pack Label OCR.');
        return;
      }

      try {
        const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        videoEl.srcObject = this.stream;
        await videoEl.play();
        this.active = true;

        let lastScanTs = 0;
        const scanLoop = async (ts) => {
          if (!this.active) return;
          if (ts - lastScanTs > 260 && videoEl.readyState >= 2) {
            lastScanTs = ts;
            try {
              const codes = await detector.detect(videoEl);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                const raw = codes[0].rawValue;
                this.stop();
                onDetect(raw);
                return;
              }
            } catch (_) { /* ignore transient frame error */ }
          }
          this.rafId = requestAnimationFrame(scanLoop);
        };
        this.rafId = requestAnimationFrame(scanLoop);
      } catch (err) {
        this.stop();
        onError(err.message || 'Could not start rear camera. Check browser camera permissions.');
      }
    },

    stop() {
      this.active = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.stream) {
        this.stream.getTracks().forEach(t => t.stop());
        this.stream = null;
      }
    }
  };

  // ==================== OFFLINE SLEEP CSV PARSER (ZEPP / HEALTH CONNECT) ====================
  function normalizeTimeHHMM(raw) {
    const s = String(raw || '').trim();
    // Matches "23:15", "2026-11-29 23:15:00", "2026-11-29T23:15:00Z"
    const m = s.match(/(?:^|[T\s])(\d{1,2}):(\d{2})(?::\d{2})?/);
    if (!m) return '';
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return '';
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  function normalizeDateYMD(raw) {
    const s = String(raw || '').trim();
    const iso = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (iso) {
      return `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`;
    }
    const uk = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (uk) {
      return `${uk[3]}-${String(uk[2]).padStart(2, '0')}-${String(uk[1]).padStart(2, '0')}`;
    }
    return '';
  }

  function parseSleepCsv(csvText) {
    const lines = String(csvText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return [];

    const splitRow = (line) => line.split(',').map(c => c.replace(/^"|"$/g, '').trim());
    const headers = splitRow(lines[0]).map(h => h.toLowerCase());

    const findCol = (patterns) => headers.findIndex(h => patterns.some(p => h.includes(p)));
    const idxDate = findCol(['date', 'day']);
    const idxStart = findCol(['start', 'bedtime', 'bed', 'fall_asleep', 'asleep']);
    const idxEnd = findCol(['stop', 'end', 'wake', 'rise']);
    const idxDur = findCol(['duration', 'sleep_hrs', 'hours', 'total', 'minutes', 'deep']);

    const out = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitRow(lines[i]);
      const dateStr = normalizeDateYMD(cols[idxDate >= 0 ? idxDate : 0]) || normalizeDateYMD(cols[idxEnd >= 0 ? idxEnd : -1]);
      if (!dateStr) continue;

      const bedtime = idxStart >= 0 ? normalizeTimeHHMM(cols[idxStart]) : '';
      const wakeTime = idxEnd >= 0 ? normalizeTimeHHMM(cols[idxEnd]) : '';
      let sleepHrs = null;
      if (idxDur >= 0 && cols[idxDur]) {
        const n = Number(cols[idxDur]);
        if (Number.isFinite(n) && n > 0) {
          // Convert minutes (>24) to hours automatically
          sleepHrs = n > 24 ? round2(n / 60) : round2(n);
        }
      }

      if (bedtime || wakeTime || sleepHrs) {
        out.push({ date: dateStr, bedtime, wakeTime, sleepHrs });
      }
    }
    return out;
  }

  // ==================== GEMINI AI CLIENT ====================
  function extractJson(text) {
    const cleaned = String(text || '').replace(/```json|```/gi, '').trim();
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s === -1 || e === -1) throw new Error('AI response did not contain valid JSON.');
    return JSON.parse(cleaned.slice(s, e + 1));
  }

  async function callGemini({ parts, schema, apiKey, model }) {
    if (!navigator.onLine) throw new Error('You are offline — connect to use AI features.');
    const key = String(apiKey || '').trim();
    if (!key) throw new Error('Add your free Google AI Studio API key in Settings first.');

    const chosenModel = model || 'gemini-3.8-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(key)}`;

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: schema
        }
      })
    });

    if (!resp.ok) {
      let msg = `Gemini API HTTP ${resp.status}`;
      try {
        const ej = await resp.json();
        if (ej.error && ej.error.message) msg = ej.error.message;
      } catch (_) {}
      throw new Error(msg);
    }

    const data = await resp.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return extractJson(raw);
  }

  // Decoupled Vision -> UK CoFID Verified Macro/Micro Enrichment
  async function analyzePlatePhotos({ mainBase64, sideBase64, crockeryLabel, note, apiKey, model }) {
    const parts = [{ inlineData: { mimeType: 'image/jpeg', data: mainBase64 } }];
    if (sideBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: sideBase64 } });
    }

    const prompt = [
      'You are a precision UK nutrition vision analyst.',
      'Identify each distinct food item visible on the plate/bowl and estimate its cooked/served weight in grams (or ml for drinks).',
      crockeryLabel ? `Physical scale reference: ${crockeryLabel}. Use this to calibrate portion volume accurately.` : '',
      sideBase64 ? 'Two angles are provided (top-down and 45-degree side) to judge pile height and bowl depth.' : '',
      note ? `User note: ${note}.` : '',
      'Do NOT invent hidden cooking oils unless clearly pooled/visible (the user will toggle oil/sauce chips separately).',
      'Return concise JSON with meal_name, confidence_note, and items array (name, grams, aisle, fallback kcal/protein/carbs/fat/fiber).'
    ].filter(Boolean).join(' ');

    parts.push({ text: prompt });

    const schema = {
      type: 'OBJECT',
      properties: {
        meal_name: { type: 'STRING' },
        confidence_note: { type: 'STRING' },
        items: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              grams: { type: 'NUMBER' },
              aisle: { type: 'STRING', enum: global.MacroDB.AISLES },
              kcal: { type: 'NUMBER' },
              protein: { type: 'NUMBER' },
              carbs: { type: 'NUMBER' },
              fat: { type: 'NUMBER' },
              fiber: { type: 'NUMBER' }
            },
            required: ['name', 'grams', 'aisle', 'kcal', 'protein', 'carbs', 'fat', 'fiber']
          }
        }
      },
      required: ['meal_name', 'items']
    };

    const result = await callGemini({ parts, schema, apiKey, model });

    const enrichedItems = (result.items || []).map(it => {
      const grams = Math.max(1, round0(it.grams));
      const matched = global.MacroDB.matchCofidFood(it.name);
      if (matched) {
        const scaled = global.MacroDB.scaleCofidNutrients(matched, grams);
        return {
          name: it.name,
          grams,
          aisle: it.aisle || matched.aisle,
          kcal: scaled.kcal,
          protein: scaled.protein,
          carbs: scaled.carbs,
          fat: scaled.fat,
          fiber: scaled.fiber,
          micros: scaled.micros,
          verifiedSource: `UK CoFID (${matched.name})`
        };
      }
      return {
        name: it.name,
        grams,
        aisle: it.aisle || 'Other',
        kcal: round0(it.kcal),
        protein: round1(it.protein),
        carbs: round1(it.carbs),
        fat: round1(it.fat),
        fiber: round1(it.fiber),
        micros: global.MacroDB.emptyMicros(),
        verifiedSource: 'AI Vision Estimate'
      };
    });

    return {
      meal_name: result.meal_name || 'Snapped Meal',
      confidence_note: result.confidence_note || '',
      items: enrichedItems
    };
  }

  // Back-of-Pack UK Nutrition Label OCR (includes sugars_100g)
  async function extractNutritionLabelOcr({ base64, apiKey, model }) {
    const prompt = [
      'Read the UK back-of-pack nutrition table from this photo with strict accuracy.',
      'Extract values PER 100g (or 100ml). NEVER confuse kJ with kcal—extract the kcal number (or divide kJ by 4.184 if kcal is absent).',
      'Extract product_name if visible, typical serving_grams (default 100 if unclear), and per-100g kcal, protein, carbs, sugars_100g (of which sugars), fat, satFat, fiber, and salt (in grams).'
    ].join(' ');

    const schema = {
      type: 'OBJECT',
      properties: {
        product_name: { type: 'STRING' },
        serving_grams: { type: 'NUMBER' },
        kcal_100g: { type: 'NUMBER' },
        protein_100g: { type: 'NUMBER' },
        carbs_100g: { type: 'NUMBER' },
        sugars_100g: { type: 'NUMBER' },
        fat_100g: { type: 'NUMBER' },
        satFat_100g: { type: 'NUMBER' },
        fiber_100g: { type: 'NUMBER' },
        salt_100g: { type: 'NUMBER' }
      },
      required: ['kcal_100g', 'protein_100g', 'carbs_100g', 'fat_100g']
    };

    const res = await callGemini({
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: base64 } },
        { text: prompt }
      ],
      schema,
      apiKey,
      model
    });

    const micros = global.MacroDB.emptyMicros();
    micros.satFat = round2(res.satFat_100g);
    micros.salt = round2(res.salt_100g);
    micros.freeSugars = round1(res.sugars_100g);

    return {
      name: res.product_name || 'UK Supermarket Product',
      defaultGrams: Math.max(5, round0(res.serving_grams || 100)),
      kcal: round0(res.kcal_100g),
      protein: round1(res.protein_100g),
      carbs: round1(res.carbs_100g),
      fat: round1(res.fat_100g),
      fiber: round1(res.fiber_100g),
      micros
    };
  }

  // Zepp Smartwatch App Sleep Screenshot OCR (single night or weekly view)
  async function extractZeppSleepFromScreenshot({ base64, referenceDate, apiKey, model }) {
    const prompt = [
      'You are reading a screenshot from the Zepp smartwatch sleep tracking app (or similar wearable sleep summary).',
      `Today's reference date is ${referenceDate} (YYYY-MM-DD).`,
      'Extract every visible sleep record with: date (YYYY-MM-DD, inferring the most recent matching calendar date relative to the reference date if only weekday/day-of-month is shown—anchor each record to the morning wake-up date), bedtime (24-hour HH:MM), wakeTime (24-hour HH:MM), and sleepHrs (decimal hours if shown, e.g. 7h 45m -> 7.75).',
      'If only duration is shown on a weekly bar chart without exact clock times, leave bedtime and wakeTime as empty strings and fill sleepHrs accurately.'
    ].join(' ');

    const schema = {
      type: 'OBJECT',
      properties: {
        note: { type: 'STRING' },
        entries: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              date: { type: 'STRING' },
              bedtime: { type: 'STRING' },
              wakeTime: { type: 'STRING' },
              sleepHrs: { type: 'NUMBER' }
            },
            required: ['date']
          }
        }
      },
      required: ['entries']
    };

    const res = await callGemini({
      parts: [
        { inlineData: { mimeType: 'image/jpeg', data: base64 } },
        { text: prompt }
      ],
      schema,
      apiKey,
      model
    });

    const cleaned = (res.entries || [])
      .map(item => ({
        date: normalizeDateYMD(item.date),
        bedtime: normalizeTimeHHMM(item.bedtime),
        wakeTime: normalizeTimeHHMM(item.wakeTime),
        sleepHrs: Number(item.sleepHrs) > 0 ? round2(Number(item.sleepHrs)) : null
      }))
      .filter(x => x.date && (x.bedtime || x.wakeTime || x.sleepHrs));

    return {
      note: res.note || `Extracted ${cleaned.length} sleep record${cleaned.length === 1 ? '' : 's'}.`,
      entries: cleaned
    };
  }

  // AI Plan & Morning Energy Coach
  async function runAiNutritionCoach({ mode, profile, targets, recentDays, nutrientAudit, weekSummary, meals, apiKey, model }) {
    const flaggedNutrients = (nutrientAudit || [])
      .filter(n => n.status === 'low' || n.status === 'warn' || n.status === 'high')
      .map(n => ({ key: n.key, label: n.label, avg: n.avg, target: n.target, unit: n.unit, status: n.status }));

    const mealCatalog = meals.map(m => ({
      id: m.id,
      name: m.name,
      isPantryFix: !!m.isPantryFix,
      defaultSlot: m.defaultSlot || 'lunch',
      kcal: m.perServing.kcal,
      protein: m.perServing.protein,
      fiber: m.perServing.fiber
    }));

    const prompt = [
      `Act as a pragmatic UK sports nutrition coach for a lean-bulking athlete (4x gym, 2x hockey/week) focused on muscle gain and morning readiness (${mode}).`,
      `User profile: ${JSON.stringify(profile)}.`,
      `Daily targets: ${JSON.stringify(targets)}.`,
      `Recent 7-day logs (macros, weight, waist, activityTag, caffeineCutoff, mealBedtimeGapHrs, bedtime/wakeTime, morningReadiness 1-5, dailyEnergy 1-5): ${JSON.stringify(recentDays)}.`,
      `Rolling nutrient flags: ${JSON.stringify(flaggedNutrients)}.`,
      `Current 7-day plan totals: ${JSON.stringify(weekSummary)}.`,
      `Saved UK meal catalog (use these exact mealIds in recommended_week): ${JSON.stringify(mealCatalog)}.`,
      'Give a sharp headline, a concise summary connecting intake/meal-timing/sleep to muscle gain and morning readiness, 3-5 concrete UK food or timing swaps, and an improved 7-day schedule using valid mealIds.'
    ].join('\n');

    const slotArr = {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { mealId: { type: 'STRING' }, mult: { type: 'NUMBER' } },
        required: ['mealId', 'mult']
      }
    };
    const dayObj = {
      type: 'OBJECT',
      properties: { breakfast: slotArr, lunch: slotArr, dinner: slotArr, snacks: slotArr },
      required: ['breakfast', 'lunch', 'dinner', 'snacks']
    };

    const schema = {
      type: 'OBJECT',
      properties: {
        headline: { type: 'STRING' },
        summary: { type: 'STRING' },
        swaps: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              impact: { type: 'STRING' },
              detail: { type: 'STRING' }
            },
            required: ['title', 'impact', 'detail']
          }
        },
        recommended_week: {
          type: 'OBJECT',
          properties: {
            mon: dayObj, tue: dayObj, wed: dayObj, thu: dayObj, fri: dayObj, sat: dayObj, sun: dayObj
          },
          required: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
        }
      },
      required: ['headline', 'summary', 'swaps', 'recommended_week']
    };

    return callGemini({ parts: [{ text: prompt }], schema, apiKey, model });
  }

  global.MacroAPIs = {
    compressImageFile,
    lookupOffBarcode,
    searchOffUK,
    searchUsda,
    BarcodeScanner,
    parseSleepCsv,
    analyzePlatePhotos,
    extractNutritionLabelOcr,
    extractZeppSleepFromScreenshot,
    runAiNutritionCoach
  };
})(window);