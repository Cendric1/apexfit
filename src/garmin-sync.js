// Real Garmin Connect Personal API Client (via user's private Cloudflare Worker Proxy)
import { dbGet, dbGetAll, dbPut, todayISO } from './db.js';
import { parseFitBinary } from './fit-parser.js';

export async function getProxyConfig() {
  const workerUrl = await dbGet('settings', 'workerUrl');
  const appPin = await dbGet('settings', 'appPin');
  return {
    workerUrl: workerUrl?.value?.trim() || '',
    appPin: appPin?.value?.trim() || ''
  };
}

export async function saveProxyConfig(workerUrl, appPin) {
  await dbPut('settings', { key: 'workerUrl', value: workerUrl.replace(/\/+$/, '') });
  await dbPut('settings', { key: 'appPin', value: appPin });
}

async function proxyFetchJSON(workerUrl, appPin, garminPath) {
  const url = `${workerUrl}?path=${encodeURIComponent(garminPath)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-App-Pin': appPin,
      'Accept': 'application/json'
    }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Garmin Sync Fehler (${res.status}): ${errText || res.statusText}`);
  }
  return res.json();
}

async function proxyFetchBinary(workerUrl, appPin, garminPath) {
  const url = `${workerUrl}?path=${encodeURIComponent(garminPath)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'X-App-Pin': appPin
    }
  });
  if (!res.ok) return null;
  return res.arrayBuffer();
}

function dateOffsetISO(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export async function syncWithGarminPersonalAPI(onProgress = () => {}) {
  const { workerUrl, appPin } = await getProxyConfig();
  if (!workerUrl || !appPin) {
    throw new Error('Bitte hinterlege zuerst deine Cloudflare Worker URL und deinen App-PIN unter Einstellungen (⚙️).');
  }

  const endDate = todayISO();
  const startDate7d = dateOffsetISO(6);

  onProgress('Rufe Garmin Gesundheitsdaten & HRV ab...');

  // 1. Fetch Daily Summaries, HRV, Sleep & VO2max in parallel
  const [summariesRes, hrvRes, sleepRes, vo2Res, weightRes] = await Promise.allSettled([
    proxyFetchJSON(workerUrl, appPin, `/usersummary-service/v2/dailysummaries?startDate=${startDate7d}&endDate=${endDate}`),
    proxyFetchJSON(workerUrl, appPin, `/hrv-service/hrv/daily/${startDate7d}/${endDate}`),
    proxyFetchJSON(workerUrl, appPin, `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${startDate7d}&endDate=${endDate}`),
    proxyFetchJSON(workerUrl, appPin, `/metrics-service/metrics/maxmet/daily/${startDate7d}/${endDate}`),
    proxyFetchJSON(workerUrl, appPin, `/weight-service/weight/range/${dateOffsetISO(30)}/${endDate}`)
  ]);

  const summaries = summariesRes.status === 'fulfilled' && Array.isArray(summariesRes.value) ? summariesRes.value : [];
  const hrvList = hrvRes.status === 'fulfilled'
    ? (Array.isArray(hrvRes.value?.hrvSummaries) ? hrvRes.value.hrvSummaries : Array.isArray(hrvRes.value) ? hrvRes.value : [])
    : [];
  const sleepList = sleepRes.status === 'fulfilled' && Array.isArray(sleepRes.value) ? sleepRes.value : [];
  const vo2List = vo2Res.status === 'fulfilled' && Array.isArray(vo2Res.value) ? vo2Res.value : [];

  const latestVo2 = vo2List.length
    ? (vo2List[vo2List.length - 1]?.generic?.vo2MaxPreciseValue || vo2List[vo2List.length - 1]?.cycling?.vo2MaxPreciseValue || 54)
    : 54;

  // Merge by calendarDate into IndexedDB dailyHealth
  for (let i = 6; i >= 0; i--) {
    const date = dateOffsetISO(i);
    const sum = summaries.find((s) => s.calendarDate === date) || {};
    const hrv = hrvList.find((h) => h.calendarDate === date) || {};
    const slp = sleepList.find((s) => s.calendarDate === date) || {};

    const deepMin = Math.round((slp.deepSleepSeconds || 0) / 60);
    const remMin = Math.round((slp.remSleepSeconds || 0) / 60);
    const lightMin = Math.round((slp.lightSleepSeconds || 0) / 60);
    const awakeMin = Math.round((slp.awakeSleepSeconds || 0) / 60);
    const totalMin = deepMin + remMin + lightMin;

    if (sum.calendarDate || hrv.calendarDate || slp.calendarDate) {
      await dbPut('dailyHealth', {
        date,
        isDemo: false,
        hrv: hrv.lastNightAvg || hrv.weeklyAvg || 65,
        hrvBaselineLow: hrv.baseline?.balancedLow || 58,
        hrvBaselineHigh: hrv.baseline?.balancedUpper || 78,
        restingHr: sum.restingHeartRate || 49,
        bodyBattery: sum.bodyBatteryMostRecentValue || sum.bodyBatteryHighestValue || 75,
        bodyBatteryHourly: [
          sum.bodyBatteryLowestValue || 35,
          Math.round(((sum.bodyBatteryLowestValue || 35) + (sum.bodyBatteryHighestValue || 85)) / 2),
          sum.bodyBatteryHighestValue || 85,
          sum.bodyBatteryMostRecentValue || 65
        ],
        sleepScore: slp.sleepScores?.overall?.value || 80,
        sleepTotalMin: totalMin || 440,
        sleepStages: {
          deepMin: deepMin || 80,
          remMin: remMin || 95,
          lightMin: lightMin || 250,
          awakeMin: awakeMin || 15
        },
        steps: sum.totalSteps || 0,
        stressAvg: sum.averageStressLevel || 25,
        intensityMinutesWeek: (sum.moderateIntensityMinutes || 0) + (sum.vigorousIntensityMinutes || 0) * 2,
        intensityMinutesDay: (sum.moderateIntensityMinutes || 0) + (sum.vigorousIntensityMinutes || 0) * 2,
        vo2max: Math.round(latestVo2)
      });
    }
  }

  // Weight entries
  if (weightRes.status === 'fulfilled' && Array.isArray(weightRes.value?.dailyWeightSummaries)) {
    for (const w of weightRes.value.dailyWeightSummaries) {
      const entry = w.latestWeight || w;
      if (entry?.weight && entry?.calendarDate) {
        await dbPut('weightLogs', {
          date: entry.calendarDate,
          weightKg: Math.round((entry.weight / 1000) * 10) / 10,
          bodyFatPct: entry.bodyFat || null
        });
      }
    }
  }

  // 2. Fetch Activities (Garmin + Zwift via Garmin)
  onProgress('Lade Aktivitäten & Zwift-Einheiten...');
  const rawActivities = await proxyFetchJSON(
    workerUrl,
    appPin,
    '/activitylist-service/activities/search/activities?start=0&limit=25'
  );

  const existingActivities = await dbGetAll('activities');
  const existingMap = new Map(existingActivities.map((a) => [String(a.id), a]));
  let importedCount = 0;

  if (Array.isArray(rawActivities)) {
    for (const act of rawActivities) {
      const id = String(act.activityId);
      const startTime = act.startTimeGMT ? new Date(act.startTimeGMT + 'Z').toISOString() : new Date().toISOString();
      const durationSec = Math.round(act.duration || 0);

      // Deduplication check (±120s start time & ±15s duration)
      const isDuplicate = existingActivities.some((ex) => {
        if (String(ex.id) === id) return true;
        const dt = Math.abs(new Date(ex.startTime).getTime() - new Date(startTime).getTime());
        const dd = Math.abs((ex.durationSec || 0) - durationSec);
        return dt < 120000 && dd < 15;
      });

      const typeKey = (act.activityType?.typeKey || '').toLowerCase();
      const nameLower = (act.activityName || '').toLowerCase();
      let isZwift = typeKey.includes('virtual') || nameLower.includes('zwift');
      let sportType = 'cycling';
      if (typeKey.includes('run')) sportType = 'running';
      else if (typeKey.includes('strength') || typeKey.includes('fitness')) sportType = 'strength';
      else if (isZwift) sportType = 'virtual_ride';

      // Download original .FIT file for high-resolution HR / Watt / Elevation curves
      if (!existingMap.has(id) && sportType !== 'strength') {
        onProgress(`Parse Telemetrie: ${act.activityName || id}...`);
        const fitBuffer = await proxyFetchBinary(workerUrl, appPin, `/download-service/files/activity/${id}`);
        if (fitBuffer) {
          try {
            const parsed = parseFitBinary(fitBuffer, 150);
            if (parsed.isZwift) {
              isZwift = true;
              if (sportType === 'cycling') sportType = 'virtual_ride';
            }
            if (parsed.points.length > 5) {
              await dbPut('telemetry', { activityId: id, points: parsed.points });
            }
          } catch {
            // Fallback if FIT is zipped or unavailable
          }
        }
      }

      if (!isDuplicate) {
        await dbPut('activities', {
          id,
          source: isZwift ? 'zwift' : 'garmin',
          sportType,
          title: act.activityName || 'Garmin Aktivität',
          startTime,
          durationSec,
          distanceKm: Math.round(((act.distance || 0) / 1000) * 100) / 100,
          elevationGainM: Math.round(act.elevationGain || 0),
          avgHr: Math.round(act.averageHR || 0),
          maxHr: Math.round(act.maxHR || 0),
          avgWatts: Math.round(act.avgPower || act.normPower || 0),
          normalizedWatts: Math.round(act.normPower || act.avgPower || 0),
          maxWatts: Math.round(act.maxPower || 0),
          isDemo: false
        });
        importedCount++;
      }
    }
  }

  await dbPut('settings', { key: 'lastSync', value: new Date().toISOString() });
  return { importedCount };
}
