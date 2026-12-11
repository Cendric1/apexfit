// Local-only IndexedDB Persistence Layer for ApexFit (iOS Offline-First)
const DB_NAME = 'ApexFitDB';
const DB_VERSION = 1;

const STORES = [
  { name: 'activities', keyPath: 'id' },
  { name: 'telemetry', keyPath: 'activityId' },
  { name: 'dailyHealth', keyPath: 'date' },
  { name: 'eveningCheckins', keyPath: 'date' },
  { name: 'subjectiveStatus', keyPath: 'date' },
  { name: 'exercises', keyPath: 'id' },
  { name: 'templates', keyPath: 'split' },
  { name: 'gymSessions', keyPath: 'id' },
  { name: 'weightLogs', keyPath: 'date' },
  { name: 'goalPlans', keyPath: 'id' },
  { name: 'settings', keyPath: 'key' }
];

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s.name)) {
          db.createObjectStore(s.name, { keyPath: s.keyPath });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function requestPersistentStorage() {
  if (navigator.storage && navigator.storage.persist) {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function dbGet(storeName, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function dbGetAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function dbPut(storeName, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(value);
    req.onsuccess = () => resolve(value);
    req.onerror = () => reject(req.error);
  });
}

export async function dbDelete(storeName, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function dbClearStore(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function exportAllDataJSON() {
  const dump = { exportedAt: new Date().toISOString(), app: 'ApexFit', version: 1, stores: {} };
  for (const s of STORES) {
    // Do not export secret PIN in plaintext backups unless user explicitly keeps settings
    const rows = await dbGetAll(s.name);
    dump.stores[s.name] = s.name === 'settings'
      ? rows.filter((r) => r.key !== 'appPin')
      : rows;
  }
  return JSON.stringify(dump, null, 2);
}

export async function importAllDataJSON(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (!parsed || !parsed.stores) throw new Error('Ungültiges Backup-Format');
  for (const s of STORES) {
    if (Array.isArray(parsed.stores[s.name])) {
      for (const item of parsed.stores[s.name]) {
        await dbPut(s.name, item);
      }
    }
  }
}

export function todayISO() {
  const d = new Date();
  const offset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - offset).toISOString().slice(0, 10);
}

export async function seedInitialDataIfEmpty() {
  const existingExercises = await dbGetAll('exercises');
  if (existingExercises.length > 0) return;

  const defaultExercises = [
    { id: 'ex_bench', name: 'Bankdrücken Langhantel', primaryMuscle: 'Brust', secondaryMuscles: ['Trizeps', 'Vordere Schulter'], equipment: 'Langhantel', notes: 'Schulterblätter fixiert' },
    { id: 'ex_incline_db', name: 'Schrägbankdrücken Kurzhantel', primaryMuscle: 'Brust', secondaryMuscles: ['Vordere Schulter'], equipment: 'Kurzhantel', notes: '30° Bankwinkel' },
    { id: 'ex_lat_raise', name: 'Seitheben Kurzhantel', primaryMuscle: 'Seitliche Schulter', secondaryMuscles: [], equipment: 'Kurzhantel', notes: 'Kontrollierte Negative' },
    { id: 'ex_tri_push', name: 'Trizeps-Drücken Kabelzug', primaryMuscle: 'Trizeps', secondaryMuscles: [], equipment: 'Kabelzug', notes: 'Seilgriff' },
    { id: 'ex_lat_pull', name: 'Latzug Breit', primaryMuscle: 'Rücken (Lat)', secondaryMuscles: ['Bizeps'], equipment: 'Kabelzug', notes: 'Brust zum Griff ziehen' },
    { id: 'ex_row_chest', name: 'Brustgestütztes Rudern', primaryMuscle: 'Oberer Rücken', secondaryMuscles: ['Hintere Schulter', 'Bizeps'], equipment: 'Maschine', notes: '' },
    { id: 'ex_face_pull', name: 'Face Pulls', primaryMuscle: 'Hintere Schulter', secondaryMuscles: ['Trapez'], equipment: 'Kabelzug', notes: 'Außenrotation am Ende' },
    { id: 'ex_bicep_curl', name: 'SZ-Bizepscurls', primaryMuscle: 'Bizeps', secondaryMuscles: ['Unterarme'], equipment: 'SZ-Stange', notes: '' },
    { id: 'ex_squat', name: 'Kniebeugen (Back Squat)', primaryMuscle: 'Quadrizeps', secondaryMuscles: ['Gluteus', 'Core'], equipment: 'Langhantel', notes: 'Volle Tiefe' },
    { id: 'ex_rdl', name: 'Rumänisches Kreuzheben (RDL)', primaryMuscle: 'Beinbeuger', secondaryMuscles: ['Gluteus', 'Unterer Rücken'], equipment: 'Langhantel', notes: 'Hüfte nach hinten schieben' },
    { id: 'ex_leg_ext', name: 'Beinstrecker Maschine', primaryMuscle: 'Quadrizeps', secondaryMuscles: [], equipment: 'Maschine', notes: 'Ideal für Dropsätze' },
    { id: 'ex_calf', name: 'Wadenheben stehend', primaryMuscle: 'Waden', secondaryMuscles: [], equipment: 'Maschine', notes: '2s Pause unten' }
  ];
  for (const ex of defaultExercises) await dbPut('exercises', ex);

  const defaultTemplates = [
    {
      split: 'push',
      title: 'Push (Brust, Schulter, Trizeps)',
      blocks: [
        {
          id: 'blk_p1',
          type: 'normal',
          exerciseId: 'ex_bench',
          restSec: 150,
          sets: [
            { weight: 85, reps: 8, done: false },
            { weight: 85, reps: 8, done: false },
            { weight: 80, reps: 9, done: false }
          ]
        },
        {
          id: 'blk_p2',
          type: 'superset',
          label: 'Supersatz A1 / A2',
          exerciseId: 'ex_incline_db',
          secondaryExerciseId: 'ex_lat_raise',
          restSec: 90,
          rounds: [
            { aWeight: 30, aReps: 10, bWeight: 12, bReps: 15, done: false },
            { aWeight: 30, aReps: 9, bWeight: 12, bReps: 14, done: false },
            { aWeight: 28, aReps: 10, bWeight: 12, bReps: 14, done: false }
          ]
        },
        {
          id: 'blk_p3',
          type: 'dropset',
          exerciseId: 'ex_tri_push',
          restSec: 90,
          sets: [
            { weight: 32, reps: 10, done: false, drops: [{ weight: 24, reps: 8 }, { weight: 18, reps: 10 }] },
            { weight: 32, reps: 9, done: false, drops: [{ weight: 24, reps: 7 }] }
          ]
        }
      ]
    },
    {
      split: 'pull',
      title: 'Pull (Rücken, Hintere Schulter, Bizeps)',
      blocks: [
        {
          id: 'blk_pl1',
          type: 'normal',
          exerciseId: 'ex_lat_pull',
          restSec: 120,
          sets: [
            { weight: 70, reps: 10, done: false },
            { weight: 70, reps: 9, done: false },
            { weight: 65, reps: 10, done: false }
          ]
        },
        {
          id: 'blk_pl2',
          type: 'superset',
          label: 'Supersatz B1 / B2',
          exerciseId: 'ex_row_chest',
          secondaryExerciseId: 'ex_face_pull',
          restSec: 90,
          rounds: [
            { aWeight: 60, aReps: 10, bWeight: 20, bReps: 15, done: false },
            { aWeight: 60, aReps: 10, bWeight: 20, bReps: 15, done: false }
          ]
        },
        {
          id: 'blk_pl3',
          type: 'dropset',
          exerciseId: 'ex_bicep_curl',
          restSec: 75,
          sets: [
            { weight: 35, reps: 10, done: false, drops: [{ weight: 25, reps: 8 }, { weight: 17.5, reps: 10 }] }
          ]
        }
      ]
    },
    {
      split: 'legs',
      title: 'Legs (Quadrizeps, Beinbeuger, Waden)',
      blocks: [
        {
          id: 'blk_l1',
          type: 'normal',
          exerciseId: 'ex_squat',
          restSec: 180,
          sets: [
            { weight: 110, reps: 6, done: false },
            { weight: 110, reps: 6, done: false },
            { weight: 100, reps: 8, done: false }
          ]
        },
        {
          id: 'blk_l2',
          type: 'normal',
          exerciseId: 'ex_rdl',
          restSec: 150,
          sets: [
            { weight: 100, reps: 8, done: false },
            { weight: 100, reps: 8, done: false }
          ]
        },
        {
          id: 'blk_l3',
          type: 'dropset',
          exerciseId: 'ex_leg_ext',
          restSec: 90,
          sets: [
            { weight: 65, reps: 12, done: false, drops: [{ weight: 45, reps: 10 }, { weight: 30, reps: 12 }] }
          ]
        }
      ]
    }
  ];
  for (const t of defaultTemplates) await dbPut('templates', t);

  // Seed 7 days of realistic Garmin baseline health metrics
  const baseDate = new Date();
  const hrvVals = [64, 68, 61, 72, 75, 69, 74];
  const rhrVals = [49, 48, 51, 47, 47, 48, 46];
  const bbVals = [78, 84, 71, 88, 91, 82, 89];
  const stepVals = [9420, 11250, 8340, 12410, 10890, 9650, 11320];
  const stressVals = [26, 22, 34, 21, 19, 25, 20];
  const intMinVals = [35, 65, 0, 80, 45, 90, 50];

  for (let i = 6; i >= 0; i--) {
    const d = new Date(baseDate.getTime() - i * 86400000);
    const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const idx = 6 - i;
    await dbPut('dailyHealth', {
      date: iso,
      isDemo: true,
      hrv: hrvVals[idx],
      hrvBaselineLow: 60,
      hrvBaselineHigh: 78,
      restingHr: rhrVals[idx],
      bodyBattery: bbVals[idx],
      bodyBatteryHourly: [42, 48, 56, 65, 74, 83, bbVals[idx], 84, 77, 70, 62, 55, 49, 44],
      sleepScore: 84 + (idx % 6),
      sleepTotalMin: 458 + (idx * 4),
      sleepStages: {
        deepMin: 88 + (idx % 12),
        remMin: 104 + (idx % 15),
        lightMin: 248,
        awakeMin: 18
      },
      steps: stepVals[idx],
      stressAvg: stressVals[idx],
      intensityMinutesWeek: intMinVals.slice(0, idx + 1).reduce((a, b) => a + b, 0),
      intensityMinutesDay: intMinVals[idx],
      vo2max: 55
    });
  }

  // Seed Weight Logs
  const weights = [79.2, 79.0, 78.8, 78.6, 78.5];
  for (let i = 4; i >= 0; i--) {
    const d = new Date(baseDate.getTime() - i * 3 * 86400000);
    const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    await dbPut('weightLogs', { date: iso, weightKg: weights[4 - i], bodyFatPct: 13.4 - (4 - i) * 0.1 });
  }

  // Seed Sample Activities (Zwift Ride + Outdoor Run) with 120-point telemetry
  const act1Id = 'demo_zwift_1';
  const act2Id = 'demo_run_1';
  await dbPut('activities', {
    id: act1Id,
    source: 'zwift',
    sportType: 'virtual_ride',
    title: 'Zwift — Watopia Sweet Spot & Alpe Climb',
    startTime: new Date(baseDate.getTime() - 86400000).toISOString(),
    durationSec: 4680,
    distanceKm: 44.6,
    elevationGainM: 685,
    avgHr: 152,
    maxHr: 176,
    avgWatts: 242,
    normalizedWatts: 254,
    maxWatts: 485,
    isDemo: true
  });

  const pts1 = [];
  for (let i = 0; i < 120; i++) {
    const climb = i > 55 && i < 105 ? (i - 55) * 11.5 : (i >= 105 ? 575 - (i - 105) * 18 : 110 + Math.sin(i * 0.25) * 20);
    const intervalBoost = (i % 18 < 6) ? 48 : -18;
    const watts = Math.round(Math.max(135, 238 + intervalBoost + (i > 55 && i < 105 ? 24 : 0) + Math.sin(i * 0.7) * 14));
    const hr = Math.round(Math.min(181, 132 + (watts - 140) * 0.17 + (i * 0.08)));
    pts1.push({
      timeSec: Math.round((4680 / 119) * i),
      hr,
      watts,
      elevation: Math.round(climb)
    });
  }
  await dbPut('telemetry', { activityId: act1Id, points: pts1 });

  await dbPut('activities', {
    id: act2Id,
    source: 'garmin',
    sportType: 'running',
    title: 'Garmin — Grundlagenlauf Aare-Ufer',
    startTime: new Date(baseDate.getTime() - 2 * 86400000).toISOString(),
    durationSec: 3420,
    distanceKm: 11.4,
    elevationGainM: 124,
    avgHr: 144,
    maxHr: 162,
    avgWatts: 288,
    normalizedWatts: 292,
    maxWatts: 345,
    isDemo: true
  });

  const pts2 = [];
  for (let i = 0; i < 120; i++) {
    const elev = Math.round(375 + Math.sin(i * 0.09) * 32 + (i * 0.15));
    const watts = Math.round(282 + Math.sin(i * 0.14) * 22);
    const hr = Math.round(138 + Math.sin(i * 0.12) * 12 + (i * 0.06));
    pts2.push({
      timeSec: Math.round((3420 / 119) * i),
      hr,
      watts,
      elevation: elev
    });
  }
  await dbPut('telemetry', { activityId: act2Id, points: pts2 });
}
