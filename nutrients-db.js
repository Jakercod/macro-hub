/* MacroHub — Offline UK CoFID Database, Food Bank Schema, Raw/Cooked Helpers & Athlete Bands */
(function (global) {
  'use strict';

  const DAYS = [
    { key: 'mon', label: 'Monday', short: 'Mon' },
    { key: 'tue', label: 'Tuesday', short: 'Tue' },
    { key: 'wed', label: 'Wednesday', short: 'Wed' },
    { key: 'thu', label: 'Thursday', short: 'Thu' },
    { key: 'fri', label: 'Friday', short: 'Fri' },
    { key: 'sat', label: 'Saturday', short: 'Sat' },
    { key: 'sun', label: 'Sunday', short: 'Sun' }
  ];

  const SLOTS = [
    { key: 'breakfast', label: 'Breakfast' },
    { key: 'lunch', label: 'Lunch' },
    { key: 'dinner', label: 'Dinner' },
    { key: 'snacks', label: 'Snacks' }
  ];

  const AISLES = [
    'Produce',
    'Meat & Fish',
    'Dairy & Eggs',
    'Bakery',
    'Cupboards & Grains',
    'Frozen',
    'Other'
  ];

  const UNITS = ['g', 'ml', 'unit', 'slice', 'scoop', 'tbsp', 'tsp', 'pot', 'tin', 'serving'];

  const MICRO_KEYS = [
    'satFat', 'salt', 'freeSugars', 'iron', 'calcium', 'magnesium',
    'potassium', 'zinc', 'vitC', 'vitD', 'vitB12', 'folate', 'omega3'
  ];

  // Cooked-to-raw weight multipliers (e.g. 100g raw chicken -> 75g cooked; 100g dry rice -> 280g cooked)
  const RAW_COOKED_FACTORS = {
    meat: 0.75,
    fish: 0.80,
    rice: 2.80,
    pasta: 2.30,
    oats: 3.00,
    none: 1.0
  };

  function emptyMicros() {
    return {
      satFat: 0, salt: 0, freeSugars: 0, iron: 0, calcium: 0, magnesium: 0,
      potassium: 0, zinc: 0, vitC: 0, vitD: 0, vitB12: 0, folate: 0, omega3: 0
    };
  }

  const UNIT_GRAM_HINTS = {
    egg: 60,
    banana: 118,
    apple: 150,
    orange: 140,
    potato: 250,
    wrap: 62,
    tortilla: 62,
    bagel: 85,
    weetabix: 19,
    biscuit: 19,
    slice: 40,
    bread: 40,
    rasher: 25,
    breast: 165,
    thigh: 120,
    steak: 150,
    fillet: 150,
    scoop: 30,
    tbsp: 15,
    tsp: 5,
    tin: 112,
    pot: 150,
    bottle: 500,
    serving: 100,
    unit: 80
  };

  // ==================== UK COFID CORE OFFLINE DATABASE (PER 100g / 100ml) ====================
  // Units: kcal, protein(g), carbs(g), fat(g), fiber(g), satFat(g), salt(g), freeSugars(g),
  // iron(mg), calcium(mg), magnesium(mg), potassium(mg), zinc(mg), vitC(mg), vitD(µg), vitB12(µg), folate(µg), omega3(g)
  const UK_COFID_DB = [
    // Meat & Fish
    { id: 'cof_chicken_breast', name: 'Chicken Breast Fillet (Raw)', aisle: 'Meat & Fish', kw: ['chicken breast', 'chicken fillet', 'chicken'], kcal: 110, protein: 24.0, carbs: 0, fat: 1.5, fiber: 0, satFat: 0.4, salt: 0.15, freeSugars: 0, iron: 0.5, calcium: 6, magnesium: 28, potassium: 340, zinc: 0.7, vitC: 0, vitD: 0.1, vitB12: 0.3, folate: 7, omega3: 0.03 },
    { id: 'cof_chicken_thigh', name: 'Chicken Thigh (Skinless, Raw)', aisle: 'Meat & Fish', kw: ['chicken thigh'], kcal: 132, protein: 20.0, carbs: 0, fat: 5.8, fiber: 0, satFat: 1.6, salt: 0.2, freeSugars: 0, iron: 0.9, calcium: 9, magnesium: 23, potassium: 270, zinc: 1.8, vitC: 0, vitD: 0.2, vitB12: 0.5, folate: 9, omega3: 0.06 },
    { id: 'cof_turkey_breast', name: 'Turkey Breast / Mince (Lean, Raw)', aisle: 'Meat & Fish', kw: ['turkey breast', 'turkey mince', 'turkey'], kcal: 108, protein: 24.2, carbs: 0, fat: 1.2, fiber: 0, satFat: 0.3, salt: 0.16, freeSugars: 0, iron: 0.6, calcium: 8, magnesium: 27, potassium: 315, zinc: 1.4, vitC: 0, vitD: 0.2, vitB12: 1.0, folate: 8, omega3: 0.04 },
    { id: 'cof_turkey_bacon', name: 'Turkey Bacon Rashers', aisle: 'Meat & Fish', kw: ['turkey bacon'], kcal: 140, protein: 21.0, carbs: 1.5, fat: 5.0, fiber: 0, satFat: 1.5, salt: 2.3, freeSugars: 0.8, iron: 1.1, calcium: 12, magnesium: 20, potassium: 280, zinc: 1.8, vitC: 0, vitD: 0.2, vitB12: 0.9, folate: 5, omega3: 0.05 },
    { id: 'cof_pork_loin_lean', name: 'Pork Loin Steak / Medallion (Lean, Raw)', aisle: 'Meat & Fish', kw: ['pork loin', 'pork medallion', 'lean pork', 'pork'], kcal: 110, protein: 23.2, carbs: 0, fat: 1.9, fiber: 0, satFat: 0.6, salt: 0.12, freeSugars: 0, iron: 0.44, calcium: 5, magnesium: 26, potassium: 380, zinc: 1.5, vitC: 0, vitD: 0.6, vitB12: 0.5, folate: 4, omega3: 0.02 },
    { id: 'cof_pork_chop', name: 'Pork Loin Chop / Steak (Lean & Fat, Raw)', aisle: 'Meat & Fish', kw: ['pork chop', 'pork steak', 'pork shoulder'], kcal: 187, protein: 21.0, carbs: 0, fat: 11.0, fiber: 0, satFat: 4.1, salt: 0.12, freeSugars: 0, iron: 0.45, calcium: 5, magnesium: 23, potassium: 360, zinc: 1.4, vitC: 0, vitD: 0.6, vitB12: 0.5, folate: 4, omega3: 0.04 },
    { id: 'cof_beef_5', name: '5% Fat Lean Beef Mince (Raw)', aisle: 'Meat & Fish', kw: ['beef mince', '5% beef', 'lean beef', 'steak', 'sirloin', 'beef'], kcal: 124, protein: 21.5, carbs: 0, fat: 4.5, fiber: 0, satFat: 1.9, salt: 0.18, freeSugars: 0, iron: 2.2, calcium: 7, magnesium: 22, potassium: 350, zinc: 4.5, vitC: 0, vitD: 0.5, vitB12: 2.2, folate: 10, omega3: 0.08 },
    { id: 'cof_pork_sausage', name: 'Pork Sausages (Standard UK)', aisle: 'Meat & Fish', kw: ['sausage', 'pork sausage'], kcal: 278, protein: 14.0, carbs: 7.5, fat: 21.5, fiber: 0.8, satFat: 7.8, salt: 1.7, freeSugars: 1.2, iron: 1.1, calcium: 25, magnesium: 16, potassium: 220, zinc: 1.8, vitC: 0, vitD: 0.7, vitB12: 1.1, folate: 5, omega3: 0.12 },
    { id: 'cof_salmon', name: 'Scottish Salmon Fillet (Raw)', aisle: 'Meat & Fish', kw: ['salmon'], kcal: 208, protein: 20.2, carbs: 0, fat: 14.0, fiber: 0, satFat: 2.6, salt: 0.12, freeSugars: 0, iron: 0.4, calcium: 21, magnesium: 27, potassium: 360, zinc: 0.6, vitC: 0, vitD: 8.6, vitB12: 4.1, folate: 26, omega3: 2.2 },
    { id: 'cof_mackerel', name: 'Mackerel Fillet (Smoked / Fresh)', aisle: 'Meat & Fish', kw: ['mackerel'], kcal: 245, protein: 19.0, carbs: 0, fat: 18.5, fiber: 0, satFat: 4.0, salt: 0.8, freeSugars: 0, iron: 1.0, calcium: 15, magnesium: 30, potassium: 360, zinc: 0.9, vitC: 0, vitD: 8.2, vitB12: 8.7, folate: 5, omega3: 2.6 },
    { id: 'cof_sardines', name: 'Sardines in Tomato Sauce / Spring Water', aisle: 'Meat & Fish', kw: ['sardine'], kcal: 175, protein: 21.0, carbs: 1.0, fat: 9.8, fiber: 0, satFat: 2.6, salt: 0.9, freeSugars: 0.4, iron: 2.7, calcium: 400, magnesium: 39, potassium: 390, zinc: 1.7, vitC: 1, vitD: 4.8, vitB12: 8.9, folate: 12, omega3: 1.6 },
    { id: 'cof_tuna_water', name: 'Tuna Chunks in Spring Water (Drained)', aisle: 'Cupboards & Grains', kw: ['tuna'], kcal: 112, protein: 26.0, carbs: 0, fat: 0.7, fiber: 0, satFat: 0.2, salt: 0.75, freeSugars: 0, iron: 1.1, calcium: 10, magnesium: 30, potassium: 250, zinc: 0.8, vitC: 0, vitD: 1.7, vitB12: 3.0, folate: 6, omega3: 0.28 },
    { id: 'cof_cod', name: 'Cod / White Fish Fillet (Raw)', aisle: 'Meat & Fish', kw: ['cod', 'haddock', 'white fish'], kcal: 78, protein: 17.8, carbs: 0, fat: 0.6, fiber: 0, satFat: 0.1, salt: 0.18, freeSugars: 0, iron: 0.3, calcium: 14, magnesium: 25, potassium: 350, zinc: 0.4, vitC: 0, vitD: 1.0, vitB12: 1.1, folate: 12, omega3: 0.22 },
    { id: 'cof_prawns', name: 'King Prawns (Cooked)', aisle: 'Meat & Fish', kw: ['prawn', 'shrimp'], kcal: 70, protein: 15.5, carbs: 0.2, fat: 0.7, fiber: 0, satFat: 0.15, salt: 1.1, freeSugars: 0, iron: 0.5, calcium: 65, magnesium: 34, potassium: 190, zinc: 1.3, vitC: 0, vitD: 0.1, vitB12: 1.4, folate: 14, omega3: 0.3 },

    // Dairy & Eggs
    { id: 'cof_eggs', name: 'Large Free-Range Eggs (Whole)', aisle: 'Dairy & Eggs', kw: ['egg', 'omelette'], kcal: 131, protein: 12.6, carbs: 0.6, fat: 9.0, fiber: 0, satFat: 2.5, salt: 0.36, freeSugars: 0, iron: 2.0, calcium: 46, magnesium: 13, potassium: 147, zinc: 1.3, vitC: 0, vitD: 3.2, vitB12: 2.7, folate: 47, omega3: 0.12 },
    { id: 'cof_milk_semi', name: 'Semi-Skimmed Milk', aisle: 'Dairy & Eggs', kw: ['semi-skimmed milk', 'semi skimmed milk', 'milk'], kcal: 47, protein: 3.5, carbs: 4.8, fat: 1.7, fiber: 0, satFat: 1.1, salt: 0.11, freeSugars: 0, iron: 0.02, calcium: 124, magnesium: 11, potassium: 156, zinc: 0.4, vitC: 2, vitD: 0.05, vitB12: 0.9, folate: 9, omega3: 0.02 },
    { id: 'cof_milk_whole', name: 'Whole Milk', aisle: 'Dairy & Eggs', kw: ['whole milk', 'full fat milk'], kcal: 63, protein: 3.4, carbs: 4.6, fat: 3.6, fiber: 0, satFat: 2.3, salt: 0.11, freeSugars: 0, iron: 0.02, calcium: 120, magnesium: 11, potassium: 152, zinc: 0.4, vitC: 2, vitD: 0.06, vitB12: 0.9, folate: 8, omega3: 0.04 },
    { id: 'cof_greek_yog', name: '0% Fat Greek Yoghurt', aisle: 'Dairy & Eggs', kw: ['greek yoghurt', 'greek yogurt', 'fage', 'skyr'], kcal: 57, protein: 10.0, carbs: 4.0, fat: 0.2, fiber: 0, satFat: 0.1, salt: 0.1, freeSugars: 0, iron: 0.1, calcium: 120, magnesium: 12, potassium: 150, zinc: 0.6, vitC: 0, vitD: 0, vitB12: 0.5, folate: 12, omega3: 0 },
    { id: 'cof_cottage', name: 'Natural Cottage Cheese', aisle: 'Dairy & Eggs', kw: ['cottage cheese'], kcal: 86, protein: 12.0, carbs: 3.5, fat: 2.5, fiber: 0, satFat: 1.5, salt: 0.65, freeSugars: 0, iron: 0.1, calcium: 90, magnesium: 9, potassium: 120, zinc: 0.5, vitC: 0, vitD: 0.05, vitB12: 0.7, folate: 20, omega3: 0.02 },
    { id: 'cof_cheddar', name: 'Mature Cheddar Cheese', aisle: 'Dairy & Eggs', kw: ['cheddar', 'mature cheese', 'cheese'], kcal: 416, protein: 25.4, carbs: 0.1, fat: 34.9, fiber: 0, satFat: 21.7, salt: 1.8, freeSugars: 0, iron: 0.3, calcium: 739, magnesium: 29, potassium: 75, zinc: 4.1, vitC: 0, vitD: 0.3, vitB12: 2.4, folate: 33, omega3: 0.25 },
    { id: 'cof_light_cheddar', name: 'Light / 30% Less Fat Cheddar', aisle: 'Dairy & Eggs', kw: ['light cheddar', 'reduced fat cheddar'], kcal: 310, protein: 31.5, carbs: 0.5, fat: 20.0, fiber: 0, satFat: 12.5, salt: 1.75, freeSugars: 0, iron: 0.3, calcium: 820, magnesium: 32, potassium: 85, zinc: 4.5, vitC: 0, vitD: 0.2, vitB12: 2.5, folate: 30, omega3: 0.15 },
    { id: 'cof_cream_cheese', name: 'Light Soft Cream Cheese', aisle: 'Dairy & Eggs', kw: ['cream cheese', 'philadelphia'], kcal: 160, protein: 8.0, carbs: 4.8, fat: 12.0, fiber: 0, satFat: 7.8, salt: 0.75, freeSugars: 0, iron: 0.1, calcium: 110, magnesium: 10, potassium: 140, zinc: 0.6, vitC: 0, vitD: 0.1, vitB12: 0.4, folate: 12, omega3: 0.05 },
    { id: 'cof_butter', name: 'Salted Butter', aisle: 'Dairy & Eggs', kw: ['butter', 'buttered', 'lurpak'], kcal: 744, protein: 0.6, carbs: 0.6, fat: 82.2, fiber: 0, satFat: 52.1, salt: 1.6, freeSugars: 0, iron: 0.05, calcium: 18, magnesium: 2, potassium: 27, zinc: 0.1, vitC: 0, vitD: 0.9, vitB12: 0.2, folate: 0, omega3: 0.45 },

    // Grains, Bakery & Cupboards
    { id: 'cof_whey', name: 'Whey Protein Powder', aisle: 'Cupboards & Grains', kw: ['whey', 'protein powder', 'protein shake'], kcal: 400, protein: 80.0, carbs: 7.0, fat: 6.5, fiber: 0.5, satFat: 3.5, salt: 0.5, freeSugars: 2.0, iron: 1.0, calcium: 450, magnesium: 65, potassium: 480, zinc: 1.2, vitC: 0, vitD: 0, vitB12: 1.8, folate: 15, omega3: 0.05 },
    { id: 'cof_oats', name: 'Rolled Porridge Oats (Dry)', aisle: 'Cupboards & Grains', kw: ['oats', 'porridge'], kcal: 375, protein: 12.0, carbs: 61.0, fat: 8.0, fiber: 8.5, satFat: 1.4, salt: 0.02, freeSugars: 0, iron: 3.8, calcium: 52, magnesium: 138, potassium: 350, zinc: 3.3, vitC: 0, vitD: 0, vitB12: 0, folate: 55, omega3: 0.11 },
    { id: 'cof_weetabix', name: 'Weetabix Wholegrain Biscuits', aisle: 'Cupboards & Grains', kw: ['weetabix'], kcal: 362, protein: 12.0, carbs: 69.0, fat: 2.0, fiber: 10.0, satFat: 0.6, salt: 0.28, freeSugars: 3.2, iron: 11.9, calcium: 35, magnesium: 115, potassium: 380, zinc: 2.8, vitC: 0, vitD: 0, vitB12: 0, folate: 170, omega3: 0.08 },
    { id: 'cof_basmati_dry', name: 'Basmati / White Rice (Dry)', aisle: 'Cupboards & Grains', kw: ['basmati', 'white rice', 'rice'], kcal: 352, protein: 7.5, carbs: 78.0, fat: 0.8, fiber: 1.4, satFat: 0.2, salt: 0.01, freeSugars: 0, iron: 0.6, calcium: 12, magnesium: 32, potassium: 115, zinc: 1.3, vitC: 0, vitD: 0, vitB12: 0, folate: 18, omega3: 0.02 },
    { id: 'cof_rice_cooked', name: 'Boiled White / Basmati Rice (Cooked)', aisle: 'Cupboards & Grains', kw: ['cooked rice', 'boiled rice'], kcal: 130, protein: 2.8, carbs: 28.5, fat: 0.3, fiber: 0.5, satFat: 0.08, salt: 0.01, freeSugars: 0, iron: 0.2, calcium: 5, magnesium: 12, potassium: 42, zinc: 0.5, vitC: 0, vitD: 0, vitB12: 0, folate: 7, omega3: 0.01 },
    { id: 'cof_pasta_dry', name: 'Penne / Durum Pasta (Dry)', aisle: 'Cupboards & Grains', kw: ['pasta', 'penne', 'spaghetti'], kcal: 356, protein: 12.0, carbs: 72.0, fat: 1.8, fiber: 3.5, satFat: 0.4, salt: 0.02, freeSugars: 0, iron: 1.6, calcium: 24, magnesium: 52, potassium: 220, zinc: 1.5, vitC: 0, vitD: 0, vitB12: 0, folate: 28, omega3: 0.03 },
    { id: 'cof_pasta_cooked', name: 'Boiled Pasta (Cooked)', aisle: 'Cupboards & Grains', kw: ['cooked pasta', 'boiled pasta'], kcal: 155, protein: 5.2, carbs: 31.0, fat: 0.8, fiber: 1.5, satFat: 0.15, salt: 0.01, freeSugars: 0, iron: 0.7, calcium: 10, magnesium: 22, potassium: 95, zinc: 0.6, vitC: 0, vitD: 0, vitB12: 0, folate: 12, omega3: 0.01 },
    { id: 'cof_white_bread', name: 'White Sliced / Toastie Bread (e.g. Warburtons)', aisle: 'Bakery', kw: ['white bread', 'warburtons', 'toastie', 'white slice', 'bread'], kcal: 244, protein: 9.1, carbs: 46.4, fat: 2.0, fiber: 2.3, satFat: 0.5, salt: 1.0, freeSugars: 3.0, iron: 1.7, calcium: 120, magnesium: 26, potassium: 120, zinc: 0.8, vitC: 0, vitD: 0, vitB12: 0, folate: 24, omega3: 0.03 },
    { id: 'cof_wholemeal_bread', name: 'Wholemeal Bread', aisle: 'Bakery', kw: ['wholemeal bread', 'wholemeal toast', 'brown bread'], kcal: 233, protein: 10.0, carbs: 40.0, fat: 2.5, fiber: 6.8, satFat: 0.6, salt: 0.98, freeSugars: 1.8, iron: 2.4, calcium: 110, magnesium: 76, potassium: 230, zinc: 1.8, vitC: 0, vitD: 0, vitB12: 0, folate: 40, omega3: 0.08 },
    { id: 'cof_sourdough', name: 'Sourdough Bread', aisle: 'Bakery', kw: ['sourdough', 'toast'], kcal: 255, protein: 9.0, carbs: 49.0, fat: 1.7, fiber: 3.8, satFat: 0.4, salt: 1.05, freeSugars: 1.0, iron: 1.8, calcium: 95, magnesium: 32, potassium: 135, zinc: 0.9, vitC: 0, vitD: 0, vitB12: 0, folate: 28, omega3: 0.04 },
    { id: 'cof_bagel', name: 'Wholemeal Bagel', aisle: 'Bakery', kw: ['wholemeal bagel'], kcal: 285, protein: 11.5, carbs: 55.0, fat: 1.8, fiber: 5.3, satFat: 0.4, salt: 0.95, freeSugars: 3.5, iron: 2.3, calcium: 90, magnesium: 55, potassium: 195, zinc: 1.5, vitC: 0, vitD: 0, vitB12: 0, folate: 38, omega3: 0.05 },
    { id: 'cof_white_bagel', name: 'Plain / White Bagel (Fast Training Carbs)', aisle: 'Bakery', kw: ['white bagel', 'plain bagel', 'bagel'], kcal: 270, protein: 9.8, carbs: 53.0, fat: 1.5, fiber: 2.4, satFat: 0.3, salt: 1.0, freeSugars: 4.2, iron: 2.0, calcium: 80, magnesium: 25, potassium: 110, zinc: 0.9, vitC: 0, vitD: 0, vitB12: 0, folate: 26, omega3: 0.02 },
    { id: 'cof_wrap', name: 'Wholemeal Tortilla Wrap', aisle: 'Bakery', kw: ['tortilla', 'wrap', 'fajita'], kcal: 305, protein: 9.8, carbs: 51.0, fat: 6.2, fiber: 6.0, satFat: 1.4, salt: 1.15, freeSugars: 2.2, iron: 2.2, calcium: 110, magnesium: 48, potassium: 185, zinc: 1.3, vitC: 0, vitD: 0, vitB12: 0, folate: 32, omega3: 0.06 },
    { id: 'cof_kidney_beans', name: 'Red Kidney Beans (Tinned, Drained)', aisle: 'Cupboards & Grains', kw: ['kidney bean', 'beans'], kcal: 110, protein: 7.7, carbs: 15.8, fat: 0.5, fiber: 6.5, satFat: 0.1, salt: 0.05, freeSugars: 0, iron: 2.0, calcium: 38, magnesium: 37, potassium: 340, zinc: 0.8, vitC: 1, vitD: 0, vitB12: 0, folate: 52, omega3: 0.12 },
    { id: 'cof_black_beans', name: 'Black Beans (Tinned, Drained)', aisle: 'Cupboards & Grains', kw: ['black bean'], kcal: 113, protein: 7.5, carbs: 18.0, fat: 0.6, fiber: 6.8, satFat: 0.15, salt: 0.08, freeSugars: 0, iron: 2.1, calcium: 34, magnesium: 55, potassium: 320, zinc: 1.0, vitC: 0, vitD: 0, vitB12: 0, folate: 70, omega3: 0.1 },
    { id: 'cof_lentils', name: 'Green / Puy Lentils (Cooked)', aisle: 'Cupboards & Grains', kw: ['lentil'], kcal: 112, protein: 8.8, carbs: 17.0, fat: 0.5, fiber: 5.5, satFat: 0.1, salt: 0.02, freeSugars: 0, iron: 3.3, calcium: 19, magnesium: 36, potassium: 360, zinc: 1.3, vitC: 1.5, vitD: 0, vitB12: 0, folate: 180, omega3: 0.04 },
    { id: 'cof_peanut_butter', name: 'Smooth 100% Peanut Butter', aisle: 'Cupboards & Grains', kw: ['peanut butter', 'peanuts'], kcal: 618, protein: 25.0, carbs: 13.0, fat: 51.0, fiber: 7.0, satFat: 9.0, salt: 0.05, freeSugars: 0, iron: 2.0, calcium: 45, magnesium: 175, potassium: 650, zinc: 3.0, vitC: 0, vitD: 0, vitB12: 0, folate: 92, omega3: 0.08 },
    { id: 'cof_almonds', name: 'Roasted Almonds', aisle: 'Cupboards & Grains', kw: ['almond', 'nuts'], kcal: 600, protein: 21.2, carbs: 10.0, fat: 51.5, fiber: 11.4, satFat: 4.1, salt: 0.02, freeSugars: 0, iron: 3.5, calcium: 260, magnesium: 270, potassium: 730, zinc: 3.2, vitC: 0, vitD: 0, vitB12: 0, folate: 48, omega3: 0.02 },
    { id: 'cof_pumpkin_seeds', name: 'Pumpkin Seeds', aisle: 'Cupboards & Grains', kw: ['pumpkin seed', 'seeds'], kcal: 574, protein: 30.0, carbs: 11.0, fat: 49.0, fiber: 6.0, satFat: 8.7, salt: 0.04, freeSugars: 0, iron: 8.8, calcium: 46, magnesium: 550, potassium: 800, zinc: 7.8, vitC: 2, vitD: 0, vitB12: 0, folate: 58, omega3: 0.12 },
    { id: 'cof_chia', name: 'Chia / Flax Seeds', aisle: 'Cupboards & Grains', kw: ['chia', 'flax', 'linseed'], kcal: 486, protein: 16.5, carbs: 8.0, fat: 31.0, fiber: 34.0, satFat: 3.3, salt: 0.04, freeSugars: 0, iron: 7.7, calcium: 630, magnesium: 335, potassium: 410, zinc: 4.6, vitC: 1.6, vitD: 0, vitB12: 0, folate: 49, omega3: 17.8 },
    { id: 'cof_olive_oil', name: 'Extra Virgin Olive Oil', aisle: 'Cupboards & Grains', kw: ['olive oil', 'vegetable oil', 'rapeseed oil', 'oil'], kcal: 884, protein: 0, carbs: 0, fat: 100.0, fiber: 0, satFat: 14.0, salt: 0, freeSugars: 0, iron: 0.5, calcium: 1, magnesium: 0, potassium: 1, zinc: 0, vitC: 0, vitD: 0, vitB12: 0, folate: 0, omega3: 0.76 },
    { id: 'cof_honey', name: 'Clear Honey', aisle: 'Cupboards & Grains', kw: ['honey', 'syrup'], kcal: 304, protein: 0.3, carbs: 82.0, fat: 0, fiber: 0, satFat: 0, salt: 0.01, freeSugars: 82.0, iron: 0.4, calcium: 6, magnesium: 2, potassium: 52, zinc: 0.2, vitC: 0.5, vitD: 0, vitB12: 0, folate: 2, omega3: 0 },
    { id: 'cof_jam', name: 'Strawberry / Fruit Jam', aisle: 'Cupboards & Grains', kw: ['jam', 'preserve'], kcal: 250, protein: 0.4, carbs: 61.0, fat: 0.1, fiber: 1.0, satFat: 0, salt: 0.02, freeSugars: 58.0, iron: 0.3, calcium: 12, magnesium: 5, potassium: 60, zinc: 0.1, vitC: 5, vitD: 0, vitB12: 0, folate: 4, omega3: 0 },
    { id: 'cof_sports_drink', name: 'Isotonic Sports Drink (e.g. Lucozade Sport)', aisle: 'Cupboards & Grains', kw: ['lucozade', 'sports drink', 'isotonic', 'gatorade', 'powerade'], kcal: 28, protein: 0, carbs: 6.4, fat: 0, fiber: 0, satFat: 0, salt: 0.13, freeSugars: 3.5, iron: 0, calcium: 0, magnesium: 0, potassium: 15, zinc: 0, vitC: 0, vitD: 0, vitB12: 0, folate: 0, omega3: 0 },
    { id: 'cof_chopped_tom', name: 'Tinned Chopped Tomatoes', aisle: 'Cupboards & Grains', kw: ['chopped tomato', 'passata', 'tomato sauce'], kcal: 23, protein: 1.1, carbs: 4.0, fat: 0.2, fiber: 1.1, satFat: 0.04, salt: 0.08, freeSugars: 0, iron: 0.6, calcium: 24, magnesium: 13, potassium: 260, zinc: 0.15, vitC: 15, vitD: 0, vitB12: 0, folate: 15, omega3: 0.01 },
    { id: 'cof_sweetcorn', name: 'Sweetcorn (Tinned, Drained)', aisle: 'Cupboards & Grains', kw: ['sweetcorn', 'corn'], kcal: 90, protein: 3.1, carbs: 16.5, fat: 1.5, fiber: 3.0, satFat: 0.25, salt: 0.25, freeSugars: 0, iron: 0.5, calcium: 4, magnesium: 22, potassium: 210, zinc: 0.6, vitC: 4, vitD: 0, vitB12: 0, folate: 42, omega3: 0.02 },
    { id: 'cof_light_mayo', name: 'Light Mayonnaise', aisle: 'Cupboards & Grains', kw: ['mayo', 'mayonnaise'], kcal: 265, protein: 0.9, carbs: 8.5, fat: 25.0, fiber: 0.2, satFat: 2.0, salt: 1.5, freeSugars: 4.5, iron: 0.2, calcium: 10, magnesium: 3, potassium: 20, zinc: 0.1, vitC: 0, vitD: 0.2, vitB12: 0.1, folate: 4, omega3: 1.2 },

    // Herbs, Spices & Recipe Seasonings (Per 100g — small tsp portions still add iron, potassium, sodium & calories)
    { id: 'cof_garlic_powder', name: 'Garlic Powder / Granules', aisle: 'Cupboards & Grains', kw: ['garlic powder', 'garlic granules'], kcal: 331, protein: 16.5, carbs: 72.7, fat: 0.7, fiber: 9.0, satFat: 0.2, salt: 0.15, freeSugars: 0, iron: 5.6, calcium: 79, magnesium: 77, potassium: 1193, zinc: 3.0, vitC: 1, vitD: 0, vitB12: 0, folate: 47, omega3: 0.04 },
    { id: 'cof_paprika', name: 'Smoked / Sweet Paprika', aisle: 'Cupboards & Grains', kw: ['paprika', 'smoked paprika', 'cayenne'], kcal: 282, protein: 14.1, carbs: 53.9, fat: 12.9, fiber: 34.9, satFat: 2.1, salt: 0.17, freeSugars: 0, iron: 21.1, calcium: 229, magnesium: 178, potassium: 2280, zinc: 4.3, vitC: 1, vitD: 0, vitB12: 0, folate: 49, omega3: 0.6 },
    { id: 'cof_dried_herbs', name: 'Mixed Dried Herbs / Oregano / Basil', aisle: 'Cupboards & Grains', kw: ['oregano', 'basil', 'thyme', 'rosemary', 'mixed herbs', 'italian herbs', 'parsley', 'coriander'], kcal: 265, protein: 9.0, carbs: 60.0, fat: 4.3, fiber: 42.5, satFat: 1.5, salt: 0.06, freeSugars: 0, iron: 36.8, calcium: 1597, magnesium: 270, potassium: 1260, zinc: 3.9, vitC: 2, vitD: 0, vitB12: 0, folate: 237, omega3: 0.6 },
    { id: 'cof_cumin_curry', name: 'Ground Cumin / Curry / Chilli Powder', aisle: 'Cupboards & Grains', kw: ['cumin', 'curry powder', 'chilli powder', 'garam masala', 'turmeric', 'fajita seasoning', 'cajun'], kcal: 325, protein: 14.0, carbs: 55.0, fat: 14.0, fiber: 28.0, satFat: 1.6, salt: 0.42, freeSugars: 0, iron: 29.0, calcium: 520, magnesium: 260, potassium: 1450, zinc: 4.1, vitC: 1, vitD: 0, vitB12: 0, folate: 35, omega3: 0.3 },
    { id: 'cof_black_pepper', name: 'Ground Black Pepper', aisle: 'Cupboards & Grains', kw: ['black pepper', 'peppercorn'], kcal: 251, protein: 10.4, carbs: 63.9, fat: 3.3, fiber: 25.3, satFat: 1.4, salt: 0.05, freeSugars: 0, iron: 9.7, calcium: 443, magnesium: 171, potassium: 1329, zinc: 1.2, vitC: 0, vitD: 0, vitB12: 0, folate: 17, omega3: 0.15 },
    { id: 'cof_salt', name: 'Table / Sea Salt', aisle: 'Cupboards & Grains', kw: ['sea salt', 'table salt', 'pinch of salt', 'salt'], kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, satFat: 0, salt: 99.8, freeSugars: 0, iron: 0.3, calcium: 24, magnesium: 1, potassium: 8, zinc: 0.1, vitC: 0, vitD: 0, vitB12: 0, folate: 0, omega3: 0 },
    { id: 'cof_soy_sauce', name: 'Light / Dark Soy Sauce', aisle: 'Cupboards & Grains', kw: ['soy sauce', 'teriyaki'], kcal: 53, protein: 8.1, carbs: 4.9, fat: 0.6, fiber: 0.8, satFat: 0.1, salt: 14.2, freeSugars: 1.5, iron: 1.5, calcium: 33, magnesium: 74, potassium: 435, zinc: 0.9, vitC: 0, vitD: 0, vitB12: 0, folate: 14, omega3: 0.02 },
    { id: 'cof_tomato_puree', name: 'Tomato Puree (Double Concentrated)', aisle: 'Cupboards & Grains', kw: ['tomato puree', 'tomato paste'], kcal: 82, protein: 4.3, carbs: 18.9, fat: 0.5, fiber: 4.1, satFat: 0.1, salt: 0.15, freeSugars: 0, iron: 3.0, calcium: 36, magnesium: 42, potassium: 1014, zinc: 0.6, vitC: 22, vitD: 0, vitB12: 0, folate: 12, omega3: 0.02 },
    { id: 'cof_stock_cube', name: 'Chicken / Beef Stock Cube (Dry Weight)', aisle: 'Cupboards & Grains', kw: ['stock cube', 'bouillon', 'gravy granules'], kcal: 235, protein: 12.0, carbs: 24.0, fat: 9.5, fiber: 0.5, satFat: 4.5, salt: 42.0, freeSugars: 4.0, iron: 1.2, calcium: 40, magnesium: 25, potassium: 320, zinc: 0.5, vitC: 0, vitD: 0, vitB12: 0.3, folate: 5, omega3: 0.05 },
    { id: 'cof_sweet_chilli', name: 'Sweet Chilli / BBQ Sauce', aisle: 'Cupboards & Grains', kw: ['sweet chilli', 'bbq sauce', 'ketchup', 'sriracha', 'peri peri sauce'], kcal: 165, protein: 0.8, carbs: 39.0, fat: 0.3, fiber: 1.0, satFat: 0.05, salt: 2.4, freeSugars: 35.0, iron: 0.5, calcium: 15, magnesium: 12, potassium: 190, zinc: 0.2, vitC: 6, vitD: 0, vitB12: 0, folate: 6, omega3: 0.01 },

    // Produce & Frozen
    { id: 'cof_potato', name: 'Baking / White Potato (Raw)', aisle: 'Produce', kw: ['potato', 'jacket potato', 'mash'], kcal: 84, protein: 2.1, carbs: 18.5, fat: 0.15, fiber: 1.8, satFat: 0.04, salt: 0.02, freeSugars: 0, iron: 0.5, calcium: 7, magnesium: 20, potassium: 420, zinc: 0.3, vitC: 11, vitD: 0, vitB12: 0, folate: 22, omega3: 0.01 },
    { id: 'cof_sweet_potato', name: 'Sweet Potato (Raw)', aisle: 'Produce', kw: ['sweet potato'], kcal: 87, protein: 1.4, carbs: 19.8, fat: 0.2, fiber: 2.8, satFat: 0.06, salt: 0.08, freeSugars: 0, iron: 0.6, calcium: 24, magnesium: 18, potassium: 370, zinc: 0.3, vitC: 20, vitD: 0, vitB12: 0, folate: 14, omega3: 0.01 },
    { id: 'cof_onion_garlic', name: 'Brown / Red Onion & Fresh Garlic', aisle: 'Produce', kw: ['onion', 'garlic clove', 'fresh garlic', 'shallot', 'spring onion'], kcal: 42, protein: 1.3, carbs: 9.0, fat: 0.2, fiber: 1.8, satFat: 0.04, salt: 0.01, freeSugars: 0, iron: 0.3, calcium: 25, magnesium: 11, potassium: 165, zinc: 0.2, vitC: 8, vitD: 0, vitB12: 0, folate: 19, omega3: 0.01 },
    { id: 'cof_broccoli', name: 'Broccoli Florets', aisle: 'Produce', kw: ['broccoli'], kcal: 35, protein: 3.1, carbs: 4.0, fat: 0.4, fiber: 3.0, satFat: 0.1, salt: 0.03, freeSugars: 0, iron: 1.0, calcium: 47, magnesium: 21, potassium: 340, zinc: 0.5, vitC: 79, vitD: 0, vitB12: 0, folate: 90, omega3: 0.05 },
    { id: 'cof_spinach', name: 'Baby Spinach', aisle: 'Produce', kw: ['spinach', 'greens', 'kale'], kcal: 25, protein: 2.9, carbs: 1.6, fat: 0.5, fiber: 2.4, satFat: 0.1, salt: 0.2, freeSugars: 0, iron: 2.7, calcium: 119, magnesium: 79, potassium: 558, zinc: 0.6, vitC: 28, vitD: 0, vitB12: 0, folate: 194, omega3: 0.14 },
    { id: 'cof_peas', name: 'Frozen Garden Peas', aisle: 'Frozen', kw: ['peas', 'garden peas'], kcal: 80, protein: 5.4, carbs: 12.2, fat: 0.6, fiber: 5.0, satFat: 0.1, salt: 0.02, freeSugars: 0, iron: 1.6, calcium: 28, magnesium: 30, potassium: 210, zinc: 0.8, vitC: 18, vitD: 0, vitB12: 0, folate: 58, omega3: 0.04 },
    { id: 'cof_tomato', name: 'Cherry / Vine Tomatoes', aisle: 'Produce', kw: ['tomato', 'tomatoes'], kcal: 21, protein: 0.9, carbs: 3.6, fat: 0.2, fiber: 1.2, satFat: 0.04, salt: 0.02, freeSugars: 0, iron: 0.4, calcium: 10, magnesium: 11, potassium: 250, zinc: 0.15, vitC: 22, vitD: 0, vitB12: 0, folate: 18, omega3: 0.01 },
    { id: 'cof_pepper', name: 'Red / Yellow Bell Pepper', aisle: 'Produce', kw: ['pepper', 'capsicum'], kcal: 31, protein: 1.0, carbs: 6.0, fat: 0.3, fiber: 2.1, satFat: 0.05, salt: 0.01, freeSugars: 0, iron: 0.4, calcium: 8, magnesium: 12, potassium: 211, zinc: 0.25, vitC: 128, vitD: 0, vitB12: 0, folate: 46, omega3: 0.02 },
    { id: 'cof_banana', name: 'Banana', aisle: 'Produce', kw: ['banana'], kcal: 89, protein: 1.1, carbs: 22.8, fat: 0.3, fiber: 2.6, satFat: 0.1, salt: 0.01, freeSugars: 0, iron: 0.3, calcium: 6, magnesium: 27, potassium: 358, zinc: 0.15, vitC: 9, vitD: 0, vitB12: 0, folate: 20, omega3: 0.03 },
    { id: 'cof_berries', name: 'Frozen Mixed Berries', aisle: 'Frozen', kw: ['berries', 'blueberries', 'strawberries', 'raspberries'], kcal: 45, protein: 0.9, carbs: 9.0, fat: 0.3, fiber: 3.2, satFat: 0.03, salt: 0.01, freeSugars: 0, iron: 0.6, calcium: 20, magnesium: 14, potassium: 150, zinc: 0.25, vitC: 32, vitD: 0, vitB12: 0, folate: 22, omega3: 0.06 },
    { id: 'cof_orange', name: 'Orange / Kiwi / Citrus', aisle: 'Produce', kw: ['orange', 'kiwi', 'satsuma', 'clementine'], kcal: 47, protein: 0.9, carbs: 10.5, fat: 0.2, fiber: 2.2, satFat: 0.03, salt: 0.01, freeSugars: 0, iron: 0.2, calcium: 40, magnesium: 10, potassium: 181, zinc: 0.1, vitC: 53, vitD: 0, vitB12: 0, folate: 30, omega3: 0.01 },
    { id: 'cof_avocado', name: 'Avocado', aisle: 'Produce', kw: ['avocado'], kcal: 160, protein: 2.0, carbs: 2.0, fat: 15.0, fiber: 6.7, satFat: 2.1, salt: 0.02, freeSugars: 0, iron: 0.6, calcium: 12, magnesium: 29, potassium: 485, zinc: 0.6, vitC: 10, vitD: 0, vitB12: 0, folate: 81, omega3: 0.11 },
    { id: 'cof_mushroom', name: 'Chestnut Mushrooms', aisle: 'Produce', kw: ['mushroom'], kcal: 22, protein: 3.1, carbs: 0.4, fat: 0.4, fiber: 1.5, satFat: 0.07, salt: 0.02, freeSugars: 0, iron: 0.5, calcium: 5, magnesium: 10, potassium: 320, zinc: 0.5, vitC: 2, vitD: 0.5, vitB12: 0.05, folate: 20, omega3: 0 }
  ];

  // ==================== PLAIN-ENGLISH ATHLETE NUTRIENT GUIDE ====================
  const NUTRIENT_GUIDE = {
    kcal: {
      key: 'kcal', label: 'Daily Energy (Calories)', unit: 'kcal', category: 'macro', mode: 'range',
      whatItDoes: 'Fuels resting metabolism, gym/hockey workload, daytime alertness, and new muscle tissue synthesis.',
      lowMeaning: 'Accidentally eating at maintenance is the #1 reason skinny athletes stall on a bulk and feel flat in training and mornings.',
      highMeaning: 'Consistently far above your +450 kcal lean-bulk surplus speeds up fat gain relative to muscle.',
      fixes: ['Peanut Butter on Toast', 'Oats & Milk', 'Pint of Semi-Skimmed Milk', 'White Bagel + Honey pre-hockey']
    },
    protein: {
      key: 'protein', label: 'Protein', unit: 'g', category: 'macro', mode: 'min',
      whatItDoes: 'Repairs muscle fibres after lifting and hockey sprints, builds enzymes, and supports recovery.',
      lowMeaning: 'Slows recovery between sessions, increases soreness, and limits lean muscle gain. Spread ~30–35g across 4 meals.',
      highMeaning: 'Going far past ~2.2–2.5g/kg can unnecessarily blunt appetite when trying to eat 3,250+ kcal.',
      fixes: ['Chicken Breast / Pork Loin / 5% Beef', 'Whey Protein Shake', '0% Greek Yoghurt or Cottage Cheese', '4-Egg Omelette']
    },
    carbs: {
      key: 'carbs', label: 'Carbohydrates', unit: 'g', category: 'macro', mode: 'min',
      whatItDoes: 'Primary fuel for hockey sprints, heavy lifting volume, muscle glycogen replenishment, and brain energy.',
      lowMeaning: 'Leaves legs heavy during hockey, blunts lifting output, and triggers afternoon energy slumps.',
      highMeaning: 'Great around heavy sessions—keep faster carbs near gym/hockey and slower wholegrains earlier/later.',
      fixes: ['Basmati Rice & Penne Pasta', 'Plain/White Bagels & Honey', 'Rolled Oats & Weetabix', 'Bananas & Baking Potatoes']
    },
    fat: {
      key: 'fat', label: 'Total Fat', unit: 'g', category: 'macro', mode: 'range',
      whatItDoes: 'Supports hormone production (including testosterone), joint health, and calorie density (9 kcal/g) on a bulk.',
      lowMeaning: 'Dropping too low (<0.7g/kg) impairs hormone balance and makes hitting high daily calories much harder.',
      highMeaning: 'Very high fat right before gym or hockey slows gastric emptying and can crowd out training carbs.',
      fixes: ['Scottish Salmon / Mackerel', 'Whole Free-Range Eggs', 'Extra Virgin Olive Oil', 'Peanut Butter, Almonds & Avocado']
    },
    fiber: {
      key: 'fiber', label: 'Dietary Fibre', unit: 'g', category: 'macro', mode: 'band',
      whatItDoes: 'Keeps digestion smooth, feeds gut bacteria, and steadies blood glucose between meals.',
      lowMeaning: 'Below 30g/day slows digestion and causes sharper post-meal energy swings.',
      highMeaning: 'Above 50g/day on a high-calorie bulk often causes bloating and kills appetite—use faster lower-fibre carbs (white rice, bagels, bananas) around training.',
      fixes: ['Keep oats, beans & veg away from training', 'Use white rice, pasta & plain bagels near gym/hockey']
    },
    satFat: {
      key: 'satFat', label: 'Saturated Fat', unit: 'g', category: 'micro', mode: 'max',
      whatItDoes: 'Normal in moderate amounts, while keeping it <=10% of daily calories supports long-term cardiovascular health.',
      lowMeaning: 'Leaves more calorie room for anti-inflammatory unsaturated and omega-3 fats.',
      highMeaning: 'Consistently above ~10% of daily calories (butter, heavy cheese, sausages) can push LDL cholesterol upward over time.',
      fixes: ['Use 5% Lean Beef Mince or Lean Pork Loin', 'Cook with Extra Virgin Olive Oil', 'Swap some Cheddar for Light Cheddar or Avocado']
    },
    salt: {
      key: 'salt', label: 'Salt (Sodium)', unit: 'g', category: 'micro', mode: 'band', energyCritical: true,
      whatItDoes: 'Critical electrolyte for nerve firing, fluid retention, gym pumps, and replacing heavy sweat loss during hockey (6.0–9.0g salt = ~2,400–3,600mg sodium; 6.5–10.5g on hockey days).',
      lowMeaning: 'Below ~4.0–6.0g salt/day when training 6x/week commonly causes flat lifts, headaches, cramps, and sluggish mornings. Add a pinch of salt to morning water and meals.',
      highMeaning: 'Consistently above 9–10.5g/day adds unnecessary blood-pressure load and excess water retention.',
      fixes: ['Pinch of salt in morning 500ml water', 'Salt your rice/pasta/meat meals freely', 'Electrolytes or isotonic drink on hockey days']
    },
    freeSugars: {
      key: 'freeSugars', label: 'Free / Added Sugars', unit: 'g', category: 'micro', mode: 'info',
      whatItDoes: 'Quick-absorbing glucose/fructose from honey, jam, sauces, and sports drinks. Tracked neutrally as a 7-day sanity check—peri-workout fast carbs are intentional for hockey and lifting.',
      lowMeaning: 'Low free sugars means most of your carbs are coming from starches, whole grains, dairy, and whole fruit.',
      highMeaning: 'Fine when timed around hockey/gym for quick glycogen fuel; if high on rest days or late at night, shift some toward oats, rice, potatoes, and fruit to keep energy steady.',
      fixes: ['Time honey, jam & sports drinks 30–60 min pre/intra hockey or gym', 'Use oats, rice, potatoes & fruit away from sessions']
    },
    iron: {
      key: 'iron', label: 'Iron', unit: 'mg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Builds haemoglobin to carry oxygen to working muscles and brain tissue during hard hockey and gym blocks.',
      lowMeaning: 'Low iron intake is a classic contributor to morning fatigue, heavy legs, and poor endurance. Pair plant iron with Vitamin C to boost uptake.',
      highMeaning: 'High dietary iron from whole foods is rarely an issue; only supplement if blood work confirms low ferritin.',
      fixes: ['5% Lean Beef Mince', 'Weetabix & Rolled Oats', 'Baby Spinach & Kidney/Black Beans', 'Pumpkin Seeds & Sardines']
    },
    vitD: {
      key: 'vitD', label: 'Vitamin D', unit: 'µg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Drives calcium uptake, immune defence, mood, and fast muscle-fibre function. Athlete target set to 25 µg (1,000 IU/day).',
      lowMeaning: 'Very common in the UK (especially Oct–Mar) and strongly tied to low daytime energy and frequent colds. Tick your daily Vitamin D3 checkbox on Today to count supplementation.',
      highMeaning: 'Daily supplementation of 25–50 µg (1,000–2,000 IU) is well within UK safe limits.',
      fixes: ['Daily Vitamin D3 supplement (25 µg / 1,000 IU)', 'Scottish Salmon or Mackerel (2x/week)', 'Whole Free-Range Eggs', 'Tinned Sardines']
    },
    magnesium: {
      key: 'magnesium', label: 'Magnesium', unit: 'mg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Powers 300+ reactions including cellular ATP energy, muscle relaxation, and restorative sleep. Athlete male target: 400 mg/day.',
      lowMeaning: 'Sweat loss plus low intake often correlates with lighter sleep, cramping, and waking up feeling unrefreshed.',
      highMeaning: 'Food-based magnesium is completely safe and well regulated.',
      fixes: ['Pumpkin Seeds & Roasted Almonds', 'Rolled Oats & Peanut Butter', 'Baby Spinach & Black Beans', 'Wholemeal Bread']
    },
    potassium: {
      key: 'potassium', label: 'Potassium', unit: 'mg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Balances sodium for intracellular hydration, muscle glycogen storage, and crisp muscle contractions.',
      lowMeaning: 'Low potassium leaves muscles feeling flat or cramp-prone during repeated sprints.',
      highMeaning: 'Healthy kidneys clear abundant food potassium easily.',
      fixes: ['Baking & Sweet Potatoes', 'Bananas & Avocados', 'Baby Spinach & Broccoli', 'Scottish Salmon & Beans']
    },
    zinc: {
      key: 'zinc', label: 'Zinc', unit: 'mg', category: 'micro', mode: 'min',
      whatItDoes: 'Supports protein synthesis, hormone production, immune resilience, and tissue repair.',
      lowMeaning: 'Chronically low zinc slows recovery from heavy training weeks and raises cold/illness susceptibility.',
      highMeaning: 'Whole-food zinc is safe; avoid chronic high-dose pills (>25 mg/day).',
      fixes: ['5% Lean Beef Mince', 'Pumpkin Seeds', 'Cheddar Cheese', 'Rolled Oats & Eggs']
    },
    calcium: {
      key: 'calcium', label: 'Calcium', unit: 'mg', category: 'micro', mode: 'min',
      whatItDoes: 'Builds bone density against impact sports (hockey + heavy lifting) and triggers every muscle contraction. Athlete target: 1,000 mg/day.',
      lowMeaning: 'Falling short long-term stresses bone mineral stores under high weekly impact loads.',
      highMeaning: '1,000–1,400 mg/day from dairy, fish, and greens is ideal for active young athletes.',
      fixes: ['Semi-Skimmed Milk & 0% Greek Yoghurt', 'Cheddar & Cottage Cheese', 'Tinned Sardines', 'Chia Seeds & Spinach']
    },
    vitB12: {
      key: 'vitB12', label: 'Vitamin B12', unit: 'µg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Essential for red blood cell formation, nerve health, and turning carbs/fats into usable energy.',
      lowMeaning: 'Low B12 causes sluggish mornings, brain fog, and reduced training output.',
      highMeaning: 'Water-soluble; excess from food is safely excreted.',
      fixes: ['Salmon, Mackerel & Sardines', '5% Lean Beef Mince', 'Whole Eggs & Milk', 'Greek Yoghurt & Cheddar']
    },
    folate: {
      key: 'folate', label: 'Folate (Vitamin B9)', unit: 'µg', category: 'micro', mode: 'min', energyCritical: true,
      whatItDoes: 'Partners with B12 to build red blood cells and support rapid cell turnover during muscle growth.',
      lowMeaning: 'Low folate contributes to fatigue and poor endurance—common when leafy greens and legumes are skipped.',
      highMeaning: 'Natural food folate has no toxicity concern.',
      fixes: ['Baby Spinach & Broccoli', 'Lentils & Kidney/Black Beans', 'Weetabix', 'Avocado & Eggs']
    },
    vitC: {
      key: 'vitC', label: 'Vitamin C', unit: 'mg', category: 'micro', mode: 'min',
      whatItDoes: 'Drives tendon/collagen repair after lifting & hockey and boosts iron absorption. Athlete male target: 90 mg/day.',
      lowMeaning: 'Reduces plant-iron uptake and can slow connective-tissue recovery.',
      highMeaning: 'Water-soluble; generous fruit and veg intake is great.',
      fixes: ['Red/Yellow Bell Peppers', 'Broccoli Florets', 'Oranges, Kiwi & Mixed Berries', 'Tomatoes & Sweet Potato']
    },
    omega3: {
      key: 'omega3', label: 'Omega-3 Fatty Acids', unit: 'g', category: 'micro', mode: 'min',
      whatItDoes: 'Anti-inflammatory fats supporting joint comfort, brain focus, and post-session recovery. Tick Omega-3 on Today to include supplements.',
      lowMeaning: 'Skipping oily fish and seeds leaves training inflammation unbuffered, worsening stiffness.',
      highMeaning: '1.1–2.5 g/day from oily fish, chia/flax, or fish oil is an ideal athletic range.',
      fixes: ['Daily Omega-3 supplement (1.0 g)', 'Scottish Salmon / Mackerel / Sardines', 'Chia / Flax Seeds in Oats or Yoghurt']
    }
  };

  function isHockeyActivity(activityTag) {
    return activityTag === 'Hockey' || activityTag === 'Both';
  }

  function getNutrientTargets(profile, macroTargets, activityTag) {
    const sex = (profile && profile.sex === 'female') ? 'female' : 'male';
    const kcal = Math.max(1200, Number(macroTargets && macroTargets.kcal) || 3250);
    const hockey = isHockeyActivity(activityTag);

    return {
      kcal,
      protein: Number(macroTargets && macroTargets.protein) || 130,
      carbs: Number(macroTargets && macroTargets.carbs) || 480,
      fat: Number(macroTargets && macroTargets.fat) || 90,
      fiber: Number(macroTargets && macroTargets.fiber) || 35,
      satFat: Math.round((kcal * 0.10) / 9),
      salt: hockey ? 8.5 : 7.5,
      freeSugars: Math.round((kcal * 0.10) / 4),
      iron: sex === 'female' ? 14.8 : 8.7,
      calcium: 1000,
      magnesium: sex === 'female' ? 310 : 400,
      potassium: 3500,
      zinc: sex === 'female' ? 7.0 : 9.5,
      vitC: sex === 'female' ? 75 : 90,
      vitD: 25,
      vitB12: 1.5,
      folate: 200,
      omega3: 1.1
    };
  }

  function getNutrientBand(key, profile, macroTargets, activityTag) {
    const targets = getNutrientTargets(profile, macroTargets, activityTag);
    const target = targets[key];
    const meta = NUTRIENT_GUIDE[key] || { mode: 'min' };

    if (key === 'fiber') {
      return {
        mode: 'band',
        target: Math.max(30, target),
        min: 30,
        max: 50,
        lowWarn: 24,
        labelText: '30–50g'
      };
    }
    if (key === 'salt') {
      const hockey = isHockeyActivity(activityTag);
      const min = hockey ? 6.5 : 6.0;
      const max = hockey ? 10.5 : 9.0;
      return {
        mode: 'band',
        target: (min + max) / 2,
        min,
        max,
        lowWarn: 4.0,
        labelText: `${min}–${max}g`
      };
    }
    if (key === 'freeSugars') {
      return {
        mode: 'info',
        target,
        min: 0,
        max: target,
        labelText: 'Info only'
      };
    }
    return {
      mode: meta.mode || 'min',
      target,
      min: target,
      max: target,
      labelText: meta.mode === 'max' ? `max ${target}${meta.unit || ''}` : `${target}${meta.unit || ''}`
    };
  }

  // ==================== COFID MATCHING, UNIT WEIGHTS & RAW/COOKED CONVERSION ====================
  function matchCofidFood(name) {
    const clean = String(name || '').toLowerCase().trim();
    if (!clean) return null;

    let best = null;
    let bestScore = 0;

    for (const item of UK_COFID_DB) {
      let score = 0;
      const itemName = item.name.toLowerCase();
      if (itemName === clean) return item;
      if (itemName.includes(clean) || clean.includes(itemName)) score += 6;

      for (const kw of item.kw || []) {
        if (clean.includes(kw)) {
          score += kw.length >= 8 ? 5 : 3;
        }
      }

      const words = clean.split(/[^a-z0-9]+/).filter(w => w.length >= 3);
      for (const w of words) {
        if (itemName.includes(w)) score += 1.5;
      }

      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }
    return bestScore >= 3 ? best : null;
  }

  function inferUnitWeightHint(name, unit) {
    const u = String(unit || 'unit').toLowerCase();
    if (u === 'g' || u === 'ml') return 1;
    const lower = String(name || '').toLowerCase();
    if (u === 'unit' || u === 'serving' || u === 'slice') {
      for (const [k, g] of Object.entries(UNIT_GRAM_HINTS)) {
        if (lower.includes(k)) return g;
      }
    }
    return UNIT_GRAM_HINTS[u] || 80;
  }

  function estimateGramsFromQtyUnit(name, qty, unit) {
    const q = Number(qty) || 0;
    const u = String(unit || 'g').toLowerCase();
    if (u === 'g' || u === 'ml') return q;
    return q * inferUnitWeightHint(name, u);
  }

  function inferCookedFactor(name) {
    const lower = String(name || '').toLowerCase();
    if (/\b(cooked|boiled|grilled|roasted|fried|baked)\b/.test(lower)) return 1.0;
    if (/\b(chicken|turkey|beef|pork|steak|mince|lamb|bacon|sausage)\b/.test(lower)) return RAW_COOKED_FACTORS.meat;
    if (/\b(salmon|cod|haddock|fish|prawn|mackerel)\b/.test(lower)) return RAW_COOKED_FACTORS.fish;
    if (/\b(rice|basmati|couscous|quinoa)\b/.test(lower)) return RAW_COOKED_FACTORS.rice;
    if (/\b(pasta|penne|spaghetti|fusilli|macaroni)\b/.test(lower)) return RAW_COOKED_FACTORS.pasta;
    if (/\b(oats|porridge)\b/.test(lower)) return RAW_COOKED_FACTORS.oats;
    return 1.0;
  }

  /**
   * Converts between raw/dry weight and cooked weight using a cooked-to-raw factor.
   * factor < 1 (e.g. 0.75 meat): 100g raw = 75g cooked; 75g cooked = 100g raw.
   * factor > 1 (e.g. 2.80 rice): 100g dry = 280g cooked; 280g cooked = 100g dry.
   */
  function convertRawCookedGrams(grams, factor, fromState, toState) {
    const g = Number(grams) || 0;
    const f = Number(factor) || 1;
    if (!g || f === 1 || fromState === toState) return Math.round(g);
    if (fromState === 'cooked' && toState === 'raw') return Math.round(g / f);
    if (fromState === 'raw' && toState === 'cooked') return Math.round(g * f);
    return Math.round(g);
  }

  function scaleCofidNutrients(cofidItem, grams) {
    const f = Math.max(0, Number(grams) || 0) / 100;
    const out = {
      kcal: Math.round(cofidItem.kcal * f),
      protein: Math.round(cofidItem.protein * f * 10) / 10,
      carbs: Math.round(cofidItem.carbs * f * 10) / 10,
      fat: Math.round(cofidItem.fat * f * 10) / 10,
      fiber: Math.round(cofidItem.fiber * f * 10) / 10,
      micros: emptyMicros()
    };
    MICRO_KEYS.forEach(k => {
      out.micros[k] = Math.round((Number(cofidItem[k]) || 0) * f * 100) / 100;
    });
    return out;
  }

  function resolveIngredientMicros(ing) {
    const hasExplicit = ing && ing.micros && MICRO_KEYS.some(k => Number(ing.micros[k]) > 0);
    const matched = matchCofidFood(ing && ing.name);
    const grams = estimateGramsFromQtyUnit(ing && ing.name, ing && ing.qty, ing && ing.unit);
    const fallback = matched ? scaleCofidNutrients(matched, grams).micros : emptyMicros();

    if (hasExplicit) {
      const m = emptyMicros();
      MICRO_KEYS.forEach(k => {
        const val = ing.micros[k];
        m[k] = (val !== undefined && val !== null) ? (Number(val) || 0) : (Number(fallback[k]) || 0);
      });
      return m;
    }
    return fallback;
  }

  function searchCofid(query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return UK_COFID_DB.slice(0, 14);
    const terms = q.split(/\s+/).filter(Boolean);
    return UK_COFID_DB
      .map(item => {
        const hay = `${item.name} ${(item.kw || []).join(' ')} ${item.aisle}`.toLowerCase();
        let hits = 0;
        terms.forEach(t => { if (hay.includes(t)) hits++; });
        return { item, hits };
      })
      .filter(x => x.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 16)
      .map(x => x.item);
  }

  // ==================== FOOD BANK HELPERS ====================
  function scaleFoodBankItem(fbItem, qty, unit = 'g', weightState = 'raw') {
    const q = Math.max(0, Number(qty) || 0);
    const u = String(unit || 'g').toLowerCase();
    const unitG = Math.max(1, Number(fbItem && fbItem.unitGrams) || inferUnitWeightHint(fbItem && fbItem.name, u));
    const enteredGrams = (u === 'g' || u === 'ml') ? q : q * unitG;

    const baseState = (fbItem && fbItem.defaultState) || 'raw';
    const factor = (fbItem && Number(fbItem.cookedFactor)) || inferCookedFactor(fbItem && fbItem.name);
    const effectiveGrams = convertRawCookedGrams(enteredGrams, factor, weightState, baseState);
    const f = effectiveGrams / 100;

    const micros = emptyMicros();
    MICRO_KEYS.forEach(k => {
      micros[k] = Math.round((Number(fbItem && fbItem.micros && fbItem.micros[k]) || 0) * f * 100) / 100;
    });

    return {
      enteredGrams: Math.round(enteredGrams),
      effectiveGrams: Math.round(effectiveGrams),
      kcal: Math.round((Number(fbItem && fbItem.kcal) || 0) * f),
      protein: Math.round((Number(fbItem && fbItem.protein) || 0) * f * 10) / 10,
      carbs: Math.round((Number(fbItem && fbItem.carbs) || 0) * f * 10) / 10,
      fat: Math.round((Number(fbItem && fbItem.fat) || 0) * f * 10) / 10,
      fiber: Math.round((Number(fbItem && fbItem.fiber) || 0) * f * 10) / 10,
      micros
    };
  }

  function buildFoodBankFromMeals(meals, existingBank = []) {
    const map = new Map();
    (Array.isArray(existingBank) ? existingBank : []).forEach(item => {
      if (item && item.name) {
        map.set(item.name.toLowerCase().trim(), {
          inStock: true,
          defaultState: 'raw',
          unitName: 'unit',
          unitGrams: 100,
          cookedFactor: inferCookedFactor(item.name),
          ...item
        });
      }
    });

    // Seed from ingredients inside existing meals if not already in Food Bank
    (Array.isArray(meals) ? meals : []).forEach(meal => {
      (meal.ingredients || []).forEach(ing => {
        const cleanName = String(ing.name || '').trim();
        const key = cleanName.toLowerCase();
        if (!cleanName || map.has(key)) return;

        const u = String(ing.unit || 'g').toLowerCase();
        const unitGrams = (u === 'g' || u === 'ml')
          ? inferUnitWeightHint(cleanName, 'unit')
          : Math.max(5, Math.round(inferUnitWeightHint(cleanName, u)));
        const unitName = (u === 'g' || u === 'ml') ? 'unit' : u;
        const totalGrams = Math.max(1, estimateGramsFromQtyUnit(cleanName, ing.qty, ing.unit));
        const multTo100 = 100 / totalGrams;
        const resolvedMicros = resolveIngredientMicros(ing);
        const micros100 = emptyMicros();
        MICRO_KEYS.forEach(k => {
          micros100[k] = Math.round((Number(resolvedMicros[k]) || 0) * multTo100 * 100) / 100;
        });

        map.set(key, {
          id: 'fb_' + key.replace(/[^a-z0-9]+/g, '_').slice(0, 28),
          name: cleanName,
          brand: '',
          barcode: '',
          aisle: AISLES.includes(ing.aisle) ? ing.aisle : 'Other',
          inStock: true,
          defaultState: 'raw',
          cookedFactor: inferCookedFactor(cleanName),
          unitName,
          unitGrams,
          kcal: Math.round((Number(ing.kcal) || 0) * multTo100),
          protein: Math.round((Number(ing.protein) || 0) * multTo100 * 10) / 10,
          carbs: Math.round((Number(ing.carbs) || 0) * multTo100 * 10) / 10,
          fat: Math.round((Number(ing.fat) || 0) * multTo100 * 10) / 10,
          fiber: Math.round((Number(ing.fiber) || 0) * multTo100 * 10) / 10,
          micros: micros100,
          updatedAt: Date.now()
        });
      });
    });

    // Ensure staple household items like White Bread, Butter & Pork Loin are present on fresh installs
    const starterStaples = [
      { cofidId: 'cof_white_bread', name: 'White Sliced / Toastie Bread (e.g. Warburtons)', brand: 'Warburtons', unitName: 'slice', unitGrams: 40 },
      { cofidId: 'cof_butter', name: 'Salted Butter', brand: '', unitName: 'tbsp', unitGrams: 15 },
      { cofidId: 'cof_pork_loin_lean', name: 'Pork Loin Steak / Medallion (Lean, Raw)', brand: '', unitName: 'steak', unitGrams: 150 }
    ];
    starterStaples.forEach(st => {
      if (!map.has(st.name.toLowerCase())) {
        const c = UK_COFID_DB.find(x => x.id === st.cofidId);
        if (c) {
          const scaled = scaleCofidNutrients(c, 100);
          map.set(st.name.toLowerCase(), {
            id: 'fb_' + st.cofidId,
            name: st.name,
            brand: st.brand,
            barcode: '',
            aisle: c.aisle,
            inStock: true,
            defaultState: 'raw',
            cookedFactor: inferCookedFactor(st.name),
            unitName: st.unitName,
            unitGrams: st.unitGrams,
            ...scaled,
            updatedAt: Date.now()
          });
        }
      }
    });

    return Array.from(map.values());
  }

  function buildIngredient(name, qty, unit, aisle, kcal, protein, carbs, fat, fiber) {
    const ing = { name, qty, unit, aisle, kcal, protein, carbs, fat, fiber };
    ing.micros = resolveIngredientMicros(ing);
    return ing;
  }

  function createEmptyWeekPlan() {
    const plan = {};
    DAYS.forEach(d => {
      plan[d.key] = { breakfast: [], lunch: [], dinner: [], snacks: [] };
    });
    return plan;
  }

  // ==================== DEFAULT STARTER STATE (ATHLETE CALIBRATED) ====================
  function getDefaultStarterState() {
    const meals = [
      {
        id: 'meal_omelette',
        name: 'Loaded 4-Egg Omelette, Cheddar & Sourdough Toast',
        servings: 1,
        defaultSlot: 'breakfast',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Large Free-Range Eggs', 4, 'unit', 'Dairy & Eggs', 312, 26, 2, 22, 0),
          buildIngredient('Mature Cheddar Cheese', 40, 'g', 'Dairy & Eggs', 166, 10, 0.5, 14, 0),
          buildIngredient('Sourdough Bread', 2, 'slice', 'Bakery', 230, 8, 44, 1.5, 3.5),
          buildIngredient('Baby Spinach', 50, 'g', 'Produce', 13, 1.5, 1, 0.2, 1.2),
          buildIngredient('Cherry Tomatoes', 80, 'g', 'Produce', 18, 0.8, 3, 0.2, 1)
        ]
      },
      {
        id: 'meal_weetabix',
        name: 'Protein Weetabix Bowl (3 Biscuits, Whey & Milk)',
        servings: 1,
        defaultSlot: 'breakfast',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Weetabix Biscuits', 3, 'unit', 'Cupboards & Grains', 204, 6.8, 39, 1.2, 5.7),
          buildIngredient('Whey Protein Powder', 1, 'scoop', 'Cupboards & Grains', 120, 24, 2, 2, 0),
          buildIngredient('Semi-Skimmed Milk', 300, 'ml', 'Dairy & Eggs', 141, 10.5, 14.4, 5.1, 0),
          buildIngredient('Banana', 1, 'unit', 'Produce', 105, 1.3, 27, 0.3, 3)
        ]
      },
      {
        id: 'meal_chicken_rice',
        name: 'Peri-Peri Chicken, Basmati Rice & Broccoli Bowl',
        servings: 1,
        defaultSlot: 'lunch',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Chicken Breast Fillet', 220, 'g', 'Meat & Fish', 242, 52.8, 0, 3.3, 0),
          buildIngredient('Basmati Rice (Dry)', 100, 'g', 'Cupboards & Grains', 352, 7.5, 78, 0.8, 1.4),
          buildIngredient('Broccoli Florets', 120, 'g', 'Produce', 42, 3.7, 4.8, 0.5, 3.6),
          buildIngredient('Extra Virgin Olive Oil', 1, 'tbsp', 'Cupboards & Grains', 120, 0, 0, 13.5, 0),
          buildIngredient('Red Bell Pepper', 80, 'g', 'Produce', 25, 0.8, 4.8, 0.2, 1.7)
        ]
      },
      {
        id: 'meal_burrito',
        name: 'High-Protein Breakfast Burrito',
        servings: 1,
        defaultSlot: 'breakfast',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Wholemeal Tortilla Wrap', 1, 'unit', 'Bakery', 205, 6.5, 35, 4, 4),
          buildIngredient('Large Free-Range Eggs', 3, 'unit', 'Dairy & Eggs', 234, 19.5, 1.5, 16.5, 0),
          buildIngredient('Turkey Bacon Rashers', 3, 'slice', 'Meat & Fish', 105, 16, 1, 3.5, 0),
          buildIngredient('Light Cheddar Cheese', 30, 'g', 'Dairy & Eggs', 93, 9.5, 0.5, 5.8, 0),
          buildIngredient('Black Beans (Drained)', 60, 'g', 'Cupboards & Grains', 68, 4.5, 11, 0.4, 4)
        ]
      },
      {
        id: 'meal_pancakes',
        name: 'Oat & Whey Protein Pancakes with Berries',
        servings: 1,
        defaultSlot: 'breakfast',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Rolled Porridge Oats', 75, 'g', 'Cupboards & Grains', 281, 9, 46, 6, 6.4),
          buildIngredient('Whey Protein Powder', 1, 'scoop', 'Cupboards & Grains', 120, 24, 2, 2, 0),
          buildIngredient('Large Free-Range Eggs', 1, 'unit', 'Dairy & Eggs', 78, 6.5, 0.5, 5.5, 0),
          buildIngredient('Semi-Skimmed Milk', 100, 'ml', 'Dairy & Eggs', 47, 3.5, 4.8, 1.7, 0),
          buildIngredient('Frozen Mixed Berries', 100, 'g', 'Frozen', 45, 0.9, 9, 0.3, 3.2),
          buildIngredient('Clear Honey', 1, 'tbsp', 'Cupboards & Grains', 46, 0, 12.3, 0, 0)
        ]
      },
      {
        id: 'meal_salmon_pasta',
        name: 'Creamy Salmon, Penne Pasta & Spinach Bowl',
        servings: 1,
        defaultSlot: 'dinner',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Scottish Salmon Fillet', 160, 'g', 'Meat & Fish', 333, 32.3, 0, 22.4, 0),
          buildIngredient('Penne Pasta (Dry)', 100, 'g', 'Cupboards & Grains', 356, 12, 72, 1.8, 3.5),
          buildIngredient('Light Soft Cream Cheese', 40, 'g', 'Dairy & Eggs', 64, 3.2, 2, 4.8, 0),
          buildIngredient('Baby Spinach', 60, 'g', 'Produce', 15, 1.8, 1, 0.3, 1.5),
          buildIngredient('Frozen Garden Peas', 60, 'g', 'Frozen', 48, 3.2, 7.3, 0.4, 3)
        ]
      },
      {
        id: 'meal_beef_chilli',
        name: '5% Lean Beef Chilli Con Carne & Rice',
        servings: 1,
        defaultSlot: 'dinner',
        isPantryFix: false,
        ingredients: [
          buildIngredient('5% Fat Lean Beef Mince', 200, 'g', 'Meat & Fish', 248, 43, 0, 9, 0),
          buildIngredient('Basmati Rice (Dry)', 95, 'g', 'Cupboards & Grains', 334, 7.1, 74, 0.8, 1.3),
          buildIngredient('Red Kidney Beans', 120, 'g', 'Cupboards & Grains', 132, 9.2, 19, 0.6, 7.8),
          buildIngredient('Tinned Chopped Tomatoes', 200, 'g', 'Cupboards & Grains', 46, 2.2, 8, 0.4, 2.2),
          buildIngredient('Mature Cheddar Cheese', 20, 'g', 'Dairy & Eggs', 83, 5, 0.1, 7, 0)
        ]
      },
      {
        id: 'meal_tuna_spud',
        name: 'Tuna, Sweetcorn & Light Mayo Jacket Potato',
        servings: 1,
        defaultSlot: 'lunch',
        isPantryFix: false,
        ingredients: [
          buildIngredient('Baking Potato (Large)', 320, 'g', 'Produce', 269, 6.7, 59, 0.5, 5.8),
          buildIngredient('Tuna Chunks in Spring Water', 1, 'tin', 'Cupboards & Grains', 125, 29.1, 0, 0.8, 0),
          buildIngredient('Sweetcorn (Drained)', 80, 'g', 'Cupboards & Grains', 72, 2.5, 13.2, 1.2, 2.4),
          buildIngredient('Light Mayonnaise', 2, 'tbsp', 'Cupboards & Grains', 80, 0.3, 2.6, 7.5, 0),
          buildIngredient('Light Cheddar Cheese', 25, 'g', 'Dairy & Eggs', 78, 7.9, 0.2, 5, 0)
        ]
      },

      // Quick Pantry Fixes (12 UK Gap Fillers)
      {
        id: 'fix_whey', name: 'Whey Protein Shake (1 Scoop)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [buildIngredient('Whey Protein Powder', 1, 'scoop', 'Cupboards & Grains', 120, 24, 2.1, 2, 0.2)]
      },
      {
        id: 'fix_pre_bagel', name: 'Plain Bagel + Honey & Banana (Pre-Hockey Fuel)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Plain White Bagel', 1, 'unit', 'Bakery', 230, 8.3, 45, 1.3, 2.0),
          buildIngredient('Clear Honey', 1, 'tbsp', 'Cupboards & Grains', 46, 0, 12.3, 0, 0),
          buildIngredient('Banana', 1, 'unit', 'Produce', 105, 1.3, 26.9, 0.4, 3.1)
        ]
      },
      {
        id: 'fix_greek_berries', name: '0% Greek Yoghurt (200g) + Berries & Chia', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('0% Fat Greek Yoghurt', 200, 'g', 'Dairy & Eggs', 114, 20, 8, 0.4, 0),
          buildIngredient('Frozen Mixed Berries', 75, 'g', 'Frozen', 34, 0.7, 6.8, 0.2, 2.4),
          buildIngredient('Chia Seeds', 10, 'g', 'Cupboards & Grains', 49, 1.7, 0.8, 3.1, 3.4)
        ]
      },
      {
        id: 'fix_pb_toast', name: 'Peanut Butter on 2 Wholemeal Toast', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Wholemeal Bread', 2, 'slice', 'Bakery', 186, 8, 32, 2, 5.4),
          buildIngredient('Smooth Peanut Butter', 30, 'g', 'Cupboards & Grains', 185, 7.5, 3.9, 15.3, 2.1)
        ]
      },
      {
        id: 'fix_sardines_toast', name: 'Sardines on 2 Wholemeal Toast (Vit D + Omega-3)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Sardines in Tomato Sauce', 120, 'g', 'Meat & Fish', 210, 25.2, 1.2, 11.8, 0),
          buildIngredient('Wholemeal Bread', 2, 'slice', 'Bakery', 186, 8, 32, 2, 5.4)
        ]
      },
      {
        id: 'fix_boiled_eggs', name: '2 Boiled Free-Range Eggs', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [buildIngredient('Large Free-Range Eggs', 2, 'unit', 'Dairy & Eggs', 157, 15.1, 0.7, 10.8, 0)]
      },
      {
        id: 'fix_oats_milk', name: 'Porridge Oats (60g) & Semi-Skimmed Milk', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Rolled Porridge Oats', 60, 'g', 'Cupboards & Grains', 225, 7.2, 36.6, 4.8, 5.1),
          buildIngredient('Semi-Skimmed Milk', 250, 'ml', 'Dairy & Eggs', 118, 8.8, 12, 4.3, 0)
        ]
      },
      {
        id: 'fix_banana', name: 'Large Banana', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [buildIngredient('Banana', 1, 'unit', 'Produce', 105, 1.3, 26.9, 0.4, 3.1)]
      },
      {
        id: 'fix_cottage', name: 'High-Protein Cottage Cheese (200g)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [buildIngredient('Natural Cottage Cheese', 200, 'g', 'Dairy & Eggs', 172, 24, 7, 5, 0)]
      },
      {
        id: 'fix_milk_pint', name: 'Pint of Semi-Skimmed Milk (500ml)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [buildIngredient('Semi-Skimmed Milk', 500, 'ml', 'Dairy & Eggs', 235, 17.5, 24, 8.5, 0)]
      },
      {
        id: 'fix_bagel', name: 'Wholemeal Bagel & Light Cream Cheese', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Wholemeal Bagel', 1, 'unit', 'Bakery', 242, 9.8, 46.8, 1.5, 4.5),
          buildIngredient('Light Soft Cream Cheese', 40, 'g', 'Dairy & Eggs', 64, 3.2, 1.9, 4.8, 0)
        ]
      },
      {
        id: 'fix_seeds_almonds', name: 'Almonds & Pumpkin Seeds Mix (35g)', servings: 1, defaultSlot: 'snacks', isPantryFix: true,
        ingredients: [
          buildIngredient('Roasted Almonds', 20, 'g', 'Cupboards & Grains', 120, 4.2, 2, 10.3, 2.3),
          buildIngredient('Pumpkin Seeds', 15, 'g', 'Cupboards & Grains', 86, 4.5, 1.7, 7.4, 0.9)
        ]
      }
    ];

    const starterWeek = {
      mon: {
        breakfast: [{ mealId: 'meal_weetabix', mult: 1 }],
        lunch: [{ mealId: 'meal_chicken_rice', mult: 1 }],
        dinner: [{ mealId: 'meal_beef_chilli', mult: 1 }],
        snacks: [{ mealId: 'fix_pre_bagel', mult: 1 }, { mealId: 'fix_pb_toast', mult: 1 }, { mealId: 'fix_milk_pint', mult: 1 }]
      },
      tue: {
        breakfast: [{ mealId: 'meal_omelette', mult: 1 }],
        lunch: [{ mealId: 'meal_chicken_rice', mult: 1 }],
        dinner: [{ mealId: 'meal_salmon_pasta', mult: 1 }],
        snacks: [{ mealId: 'fix_oats_milk', mult: 1 }, { mealId: 'fix_pre_bagel', mult: 1 }, { mealId: 'fix_seeds_almonds', mult: 1 }]
      },
      wed: {
        breakfast: [{ mealId: 'meal_burrito', mult: 1 }],
        lunch: [{ mealId: 'meal_tuna_spud', mult: 1 }],
        dinner: [{ mealId: 'meal_beef_chilli', mult: 1 }],
        snacks: [{ mealId: 'fix_pb_toast', mult: 1 }, { mealId: 'fix_cottage', mult: 1 }, { mealId: 'fix_pre_bagel', mult: 1 }]
      },
      thu: {
        breakfast: [{ mealId: 'meal_pancakes', mult: 1 }],
        lunch: [{ mealId: 'meal_chicken_rice', mult: 1 }],
        dinner: [{ mealId: 'meal_salmon_pasta', mult: 1 }],
        snacks: [{ mealId: 'fix_bagel', mult: 1 }, { mealId: 'fix_milk_pint', mult: 1 }, { mealId: 'fix_greek_berries', mult: 1 }]
      },
      fri: {
        breakfast: [{ mealId: 'meal_weetabix', mult: 1 }],
        lunch: [{ mealId: 'meal_chicken_rice', mult: 1 }],
        dinner: [{ mealId: 'meal_beef_chilli', mult: 1 }],
        snacks: [{ mealId: 'fix_sardines_toast', mult: 1 }, { mealId: 'fix_pre_bagel', mult: 1 }, { mealId: 'fix_greek_berries', mult: 1 }]
      },
      sat: {
        breakfast: [{ mealId: 'meal_omelette', mult: 1 }],
        lunch: [{ mealId: 'meal_tuna_spud', mult: 1 }],
        dinner: [{ mealId: 'meal_salmon_pasta', mult: 1 }],
        snacks: [{ mealId: 'fix_oats_milk', mult: 1 }, { mealId: 'fix_pre_bagel', mult: 1 }, { mealId: 'fix_milk_pint', mult: 1 }]
      },
      sun: {
        breakfast: [{ mealId: 'meal_pancakes', mult: 1 }],
        lunch: [{ mealId: 'meal_burrito', mult: 1 }],
        dinner: [{ mealId: 'meal_beef_chilli', mult: 1 }],
        snacks: [{ mealId: 'fix_milk_pint', mult: 1 }, { mealId: 'fix_pb_toast', mult: 1 }, { mealId: 'fix_seeds_almonds', mult: 1 }]
      }
    };

    const foodBank = buildFoodBankFromMeals(meals, []);

    return {
      version: 4,
      theme: 'dark',
      profile: {
        weightKg: 58,
        heightCm: 181,
        age: 19,
        sex: 'male',
        targetWeightKg: 70,
        activity: 1.725,
        goal: 'steady_bulk'
      },
      crockery: {
        plateCm: 27,
        bowlMl: 600,
        shakerMl: 700
      },
      supplements: {
        creatineG: 5,
        vitDUg: 25,
        omega3G: 1.0
      },
      tdeeResetDate: null,
      ai: {
        apiKey: '',
        model: 'gemini-3.8-flash',
        usdaKey: ''
      },
      targets: { kcal: 3250, protein: 130, carbs: 480, fat: 90, fiber: 35 },
      foodBank,
      meals,
      logs: {},
      checkins: {},
      weekPlan: JSON.parse(JSON.stringify(starterWeek)),
      weekTemplates: [
        { id: 'tpl_athlete_bulk', name: 'UK Athlete Bulk (~3,250 kcal)', plan: JSON.parse(JSON.stringify(starterWeek)) }
      ],
      shoppingChecked: {}
    };
  }

  global.MacroDB = {
    DAYS,
    SLOTS,
    AISLES,
    UNITS,
    MICRO_KEYS,
    RAW_COOKED_FACTORS,
    UK_COFID_DB,
    NUTRIENT_GUIDE,
    emptyMicros,
    isHockeyActivity,
    getNutrientTargets,
    getNutrientBand,
    matchCofidFood,
    inferUnitWeightHint,
    estimateGramsFromQtyUnit,
    inferCookedFactor,
    convertRawCookedGrams,
    scaleCofidNutrients,
    resolveIngredientMicros,
    searchCofid,
    scaleFoodBankItem,
    buildFoodBankFromMeals,
    createEmptyWeekPlan,
    getDefaultStarterState
  };
})(window);