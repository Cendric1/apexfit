// ApexFit Main Application Controller
import {
  openDB,
  requestPersistentStorage,
  dbGet,
  dbGetAll,
  dbPut,
  dbDelete,
  dbClearStore,
  exportAllDataJSON,
  importAllDataJSON,
  seedInitialDataIfEmpty,
  todayISO
} from './db.js';
import { syncWithGarminPersonalAPI, getProxyConfig, saveProxyConfig } from './garmin-sync.js';
import { FEELING_RULES, evaluateSmartCoach, generatePeriodizedGoalPlan } from './coach-engine.js';
import {
  renderBarChartSVG,
  renderLineChartSVG,
  renderSleepStagesBar,
  renderTelemetryScrubberHTML
} from './charts.js';

const state = {
  activeTab: 'health',
  activeSubTab: 'overview',
  activeSplit: 'push',
  activityFilter: 'all',
  restTimerSec: 0,
  restTimerInterval: null
};

// Register Service Worker for Offline iOS PWA capability
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

function formatDuration(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m} Min.`;
}

function formatMinToHM(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

// Navigation & Sub-Tab Wiring
function setupNavigation() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.activeTab = tab;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
      document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
      renderAll();
    });
  });

  document.querySelectorAll('.sub-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = btn.dataset.subtab;
      state.activeSubTab = sub;
      document.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b.dataset.subtab === sub));
      document.querySelectorAll('.sub-view').forEach((v) => v.classList.toggle('active', v.id === `subview-${sub}`));
      renderHealthView();
    });
  });

  document.querySelectorAll('.split-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeSplit = btn.dataset.split;
      document.querySelectorAll('.split-pill').forEach((b) => b.classList.toggle('active', b.dataset.split === state.activeSplit));
      renderTrainingView();
    });
  });

  document.querySelectorAll('.feeling-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const status = btn.dataset.status;
      await dbPut('subjectiveStatus', { date: todayISO(), status, updatedAt: new Date().toISOString() });
      if (status === 'cold' || status === 'sick') {
        await dbPut('settings', { key: 'reentryRemaining', value: 1 });
      }
      showToast(`Befinden gespeichert: ${FEELING_RULES[status].label}`);
      renderAll();
    });
  });

  document.querySelectorAll('.filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activityFilter = btn.dataset.filter;
      document.querySelectorAll('.filter-chip').forEach((b) => b.classList.toggle('active', b.dataset.filter === state.activityFilter));
      renderActivitiesView();
    });
  });

  document.getElementById('btn-close-modal').addEventListener('click', closeModal);
  document.getElementById('modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'modal-overlay') closeModal();
  });

  document.getElementById('btn-sync-garmin').addEventListener('click', handleGarminSync);
  document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
  document.getElementById('btn-open-catalog').addEventListener('click', openExerciseCatalogModal);
}

function openModal(title, htmlContent) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = htmlContent;
  document.getElementById('modal-overlay').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
}

// Garmin Sync Handler
async function handleGarminSync() {
  const spinner = document.getElementById('sync-spinner');
  spinner.classList.add('spinning');
  try {
    const res = await syncWithGarminPersonalAPI((statusMsg) => {
      document.getElementById('header-subtitle').textContent = statusMsg;
    });
    showToast(`Garmin Sync fertig (${res.importedCount} neue Einheiten)`);
    renderAll();
  } catch (err) {
    showToast(err.message);
    openSettingsModal();
  } finally {
    spinner.classList.remove('spinning');
  }
}

// Rest Timer Controls
function startRestTimer(seconds) {
  clearInterval(state.restTimerInterval);
  state.restTimerSec = seconds;
  const bar = document.getElementById('rest-timer-bar');
  bar.classList.remove('hidden');
  updateRestTimerUI();

  state.restTimerInterval = setInterval(() => {
    state.restTimerSec -= 1;
    if (state.restTimerSec <= 0) {
      clearInterval(state.restTimerInterval);
      bar.classList.add('hidden');
      showToast('Satzpause beendet — nächster Satz!');
    } else {
      updateRestTimerUI();
    }
  }, 1000);
}

function updateRestTimerUI() {
  const m = Math.floor(state.restTimerSec / 60);
  const s = state.restTimerSec % 60;
  document.getElementById('rest-timer-display').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

document.getElementById('btn-timer-minus').addEventListener('click', () => {
  state.restTimerSec = Math.max(5, state.restTimerSec - 15);
  updateRestTimerUI();
});
document.getElementById('btn-timer-plus').addEventListener('click', () => {
  state.restTimerSec += 30;
  updateRestTimerUI();
});
document.getElementById('btn-timer-stop').addEventListener('click', () => {
  clearInterval(state.restTimerInterval);
  document.getElementById('rest-timer-bar').classList.add('hidden');
});

// TAB 1: GESUNDHEIT
async function renderHealthView() {
  const healthList = (await dbGetAll('dailyHealth')).sort((a, b) => a.date.localeCompare(b.date));
  const latest = healthList[healthList.length - 1] || {};
  const weightLogs = (await dbGetAll('weightLogs')).sort((a, b) => a.date.localeCompare(b.date));
  const latestWeight = weightLogs[weightLogs.length - 1];
  const avgSteps = healthList.length
    ? Math.round(healthList.reduce((sum, d) => sum + (d.steps || 0), 0) / healthList.length)
    : 0;

  const lastSync = await dbGet('settings', 'lastSync');
  document.getElementById('last-sync-label').textContent = lastSync
    ? `Sync: ${new Date(lastSync.value).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}`
    : (latest.isDemo ? 'Demo-Daten' : 'Lokal');

  // 9 Garmin Connect Metric Tiles
  const tiles = [
    {
      id: 'sleep',
      wide: true,
      icon: '😴',
      label: 'Schlaf & Schlafphasen',
      value: formatMinToHM(latest.sleepTotalMin || 450),
      sub: `Score ${latest.sleepScore || 85} · Tief ${latest.sleepStages?.deepMin || 85}m · REM ${latest.sleepStages?.remMin || 100}m`,
      accent: '#a855f7'
    },
    {
      id: 'hrv',
      icon: '💓',
      label: 'HRV-Status',
      value: `${latest.hrv || 70} ms`,
      sub: `Baseline ${latest.hrvBaselineLow || 60}–${latest.hrvBaselineHigh || 78} ms`,
      accent: '#22c55e'
    },
    {
      id: 'bodyBattery',
      icon: '⚡',
      label: 'Body Battery',
      value: `${latest.bodyBattery || 84} / 100`,
      sub: 'Tippen für Tagesverlauf',
      accent: '#38bdf8'
    },
    {
      id: 'restingHr',
      icon: '❤️',
      label: 'Ruhepuls',
      value: `${latest.restingHr || 48} bpm`,
      sub: '7-Tage-Trend',
      accent: '#ef4444'
    },
    {
      id: 'vo2max',
      icon: '🫁',
      label: 'VO2max',
      value: `${latest.vo2max || 55}`,
      sub: 'Ausdauer-Fitness',
      accent: '#38bdf8'
    },
    {
      id: 'intensity',
      icon: '🔥',
      label: 'Intensitätsminuten',
      value: `${latest.intensityMinutesWeek || 210} Min.`,
      sub: 'Wochenziel: 150 Min.',
      accent: '#f59e0b'
    },
    {
      id: 'steps',
      icon: '👟',
      label: 'Ø Schritte (7T)',
      value: `${avgSteps.toLocaleString('de-CH')}`,
      sub: `Heute: ${(latest.steps || 0).toLocaleString('de-CH')}`,
      accent: '#22c55e'
    },
    {
      id: 'stress',
      icon: '🧘',
      label: 'Stresslevel',
      value: `${latest.stressAvg || 22}`,
      sub: (latest.stressAvg || 22) < 30 ? 'Niedrig / Erholt' : 'Moderat',
      accent: '#38bdf8'
    },
    {
      id: 'weight',
      icon: '⚖️',
      label: 'Gewicht',
      value: latestWeight ? `${latestWeight.weightKg.toFixed(1)} kg` : '-- kg',
      sub: latestWeight?.bodyFatPct ? `KFA ${latestWeight.bodyFatPct.toFixed(1)}%` : 'Tippen für Verlauf',
      accent: '#a855f7'
    }
  ];

  const grid = document.getElementById('garmin-metrics-grid');
  grid.innerHTML = tiles.map((t) => `
    <button class="metric-tile ${t.wide ? 'wide' : ''}" data-metric-id="${t.id}">
      <div class="metric-top">
        <span class="metric-label">${t.label}</span>
        <span>${t.icon}</span>
      </div>
      <div class="metric-value" style="color:${t.accent};">${t.value}</div>
      <div class="metric-sub">${t.sub}</div>
    </button>
  `).join('');

  grid.querySelectorAll('.metric-tile').forEach((tile) => {
    tile.addEventListener('click', () => openMetricDetailModal(tile.dataset.metricId, healthList, weightLogs));
  });

  // Subjective Status ("Befinden")
  const subStatus = (await dbGet('subjectiveStatus', todayISO())) || { status: 'fit' };
  const reentrySetting = await dbGet('settings', 'reentryRemaining');
  const effectiveStatusKey = (subStatus.status === 'fit' && (reentrySetting?.value || 0) > 0) ? 'reentry' : subStatus.status;
  const rule = FEELING_RULES[effectiveStatusKey] || FEELING_RULES.fit;
  document.querySelectorAll('.feeling-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.status === rule.key);
  });
  const badge = document.getElementById('volume-multiplier-badge');
  badge.textContent = `${Math.round(rule.multiplier * 100)}% Volumen`;
  badge.className = `badge ${rule.badgeClass}`;
  document.getElementById('feeling-effect-note').textContent = rule.note;

  // Smart Coach Recommendation
  const activities = await dbGetAll('activities');
  const gymSessions = await dbGetAll('gymSessions');
  const activeReentry = (subStatus.status === 'fit' && (reentrySetting?.value || 0) > 0);
  const coach = evaluateSmartCoach({
    todayHealth: latest,
    recentHealth: healthList,
    subjectiveStatus: subStatus,
    recentActivities: activities,
    recentGymSessions: gymSessions,
    activeReentry
  });

  document.getElementById('header-subtitle').textContent = coach.headline;
  document.getElementById('smart-coach-card').innerHTML = `
    <div class="card-title-row">
      <div>
        <span class="badge badge-garmin">Smart Coach Vorschlag</span>
        <h3 style="margin-top:6px;">${coach.headline}</h3>
      </div>
    </div>
    <ul style="margin:6px 0 10px;padding-left:18px;font-size:13px;color:#cbd5e1;">
      ${coach.reasons.map((r) => `<li>${r}</li>`).join('')}
    </ul>
    <p class="muted-small" style="margin-bottom:12px;">${coach.actionText}</p>
    ${coach.recommendedSplit ? `<button id="btn-coach-start" class="btn btn-primary btn-full">Training starten (${coach.recommendedSplit.toUpperCase()}) →</button>` : ''}
  `;

  const coachStartBtn = document.getElementById('btn-coach-start');
  if (coachStartBtn) {
    coachStartBtn.addEventListener('click', () => {
      state.activeSplit = coach.recommendedSplit;
      document.querySelectorAll('.split-pill').forEach((b) => b.classList.toggle('active', b.dataset.split === state.activeSplit));
      document.querySelector('.nav-item[data-tab="training"]').click();
    });
  }

  // Sub-Tab: Schlafphasen
  document.getElementById('sleep-detail-container').innerHTML = `
    <div class="card">
      <div class="card-title-row">
        <div>
          <h3>Letzte Nacht — Schlafarchitektur</h3>
          <p class="muted-small">Gesamtschlaf: ${formatMinToHM(latest.sleepTotalMin || 450)} · Score ${latest.sleepScore || 85}/100</p>
        </div>
        <span class="badge badge-green">Erholsam</span>
      </div>
      ${renderSleepStagesBar(latest.sleepStages)}
    </div>
    <div class="card">
      <h3>7-Tage Schlafdauer (Minuten)</h3>
      ${renderBarChartSVG(
        healthList.map((d) => d.sleepTotalMin || 0),
        healthList.map((d) => d.date.slice(5)),
        '#a855f7',
        150
      )}
    </div>
  `;

  // Sub-Tab: Gewicht
  document.getElementById('weight-chart-container').innerHTML = `
    <h3>Gewichtsverlauf (kg)</h3>
    ${renderLineChartSVG(
      weightLogs.map((w) => w.weightKg),
      weightLogs.map((w) => w.date.slice(5)),
      '#a855f7',
      150
    )}
  `;

  document.getElementById('weight-history-list').innerHTML = `
    <h3>Messwerte</h3>
    ${[...weightLogs].reverse().map((w) => `
      <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #1e293b;font-size:13.5px;">
        <span>${w.date}</span>
        <strong>${w.weightKg.toFixed(1)} kg ${w.bodyFatPct ? `(${w.bodyFatPct.toFixed(1)}% KFA)` : ''}</strong>
      </div>
    `).join('')}
  `;
}

// Interactive Metric Detail Window (Modal)
function openMetricDetailModal(metricId, healthList, weightLogs) {
  const latest = healthList[healthList.length - 1] || {};
  const labels7d = healthList.map((d) => d.date.slice(5));

  if (metricId === 'sleep') {
    openModal('Schlaf & Schlafphasen — Detailanalyse', `
      <p class="muted-small">Letzte Nacht: <strong>${formatMinToHM(latest.sleepTotalMin || 450)}</strong> (Schlafscore ${latest.sleepScore || 85})</p>
      ${renderSleepStagesBar(latest.sleepStages)}
      <h4 style="margin:16px 0 6px;">Verlauf der letzten 7 Tage (Minuten)</h4>
      ${renderBarChartSVG(healthList.map((d) => d.sleepTotalMin || 0), labels7d, '#a855f7', 160)}
    `);
    return;
  }

  if (metricId === 'bodyBattery') {
    const hourly = latest.bodyBatteryHourly || [45, 55, 68, 82, 89, 81, 74, 65, 58, 50];
    const hourLabels = hourly.map((_, i) => `${(i * 2) % 24}h`);
    openModal('Body Battery — Tages- & 7-Tage-Verlauf', `
      <div style="display:flex;gap:8px;margin-bottom:10px;">
        <button id="bb-mode-day" class="btn btn-xs btn-primary">Heute (Stunden)</button>
        <button id="bb-mode-7d" class="btn btn-xs btn-secondary">Letzte 7 Tage</button>
      </div>
      <div id="bb-chart-slot">${renderLineChartSVG(hourly, hourLabels, '#38bdf8', 165)}</div>
      <p class="muted-small" style="margin-top:8px;">Aktuell: <strong>${latest.bodyBattery || 84}/100</strong> · Peak heute: <strong>${Math.max(...hourly)}</strong></p>
    `);
    document.getElementById('bb-mode-day').addEventListener('click', () => {
      document.getElementById('bb-chart-slot').innerHTML = renderLineChartSVG(hourly, hourLabels, '#38bdf8', 165);
    });
    document.getElementById('bb-mode-7d').addEventListener('click', () => {
      document.getElementById('bb-chart-slot').innerHTML = renderBarChartSVG(healthList.map((d) => d.bodyBattery || 0), labels7d, '#38bdf8', 165);
    });
    return;
  }

  const configs = {
    hrv: { title: 'HRV-Status (ms)', vals: healthList.map((d) => d.hrv || 0), color: '#22c55e', unit: 'ms' },
    restingHr: { title: 'Ruhepuls (bpm)', vals: healthList.map((d) => d.restingHr || 0), color: '#ef4444', unit: 'bpm' },
    vo2max: { title: 'VO2max Trend', vals: healthList.map((d) => d.vo2max || 55), color: '#38bdf8', unit: '' },
    intensity: { title: 'Intensitätsminuten pro Tag', vals: healthList.map((d) => d.intensityMinutesDay || 0), color: '#f59e0b', unit: 'Min.' },
    steps: { title: 'Tägliche Schritte', vals: healthList.map((d) => d.steps || 0), color: '#22c55e', unit: 'Schritte' },
    stress: { title: 'Durchschnittlicher Stress', vals: healthList.map((d) => d.stressAvg || 0), color: '#38bdf8', unit: 'Pkt' },
    weight: { title: 'Gewichtsverlauf (kg)', vals: weightLogs.map((w) => w.weightKg), color: '#a855f7', unit: 'kg', customLabels: weightLogs.map((w) => w.date.slice(5)) }
  };

  const cfg = configs[metricId];
  if (!cfg) return;
  const min = cfg.vals.length ? Math.min(...cfg.vals) : 0;
  const max = cfg.vals.length ? Math.max(...cfg.vals) : 0;
  const avg = cfg.vals.length ? Math.round((cfg.vals.reduce((a, b) => a + b, 0) / cfg.vals.length) * 10) / 10 : 0;

  const quickWeightForm = metricId === 'weight' ? `
    <form id="modal-quick-weight-form" class="inline-form" style="margin-top:14px;padding-top:12px;border-top:1px solid #1e293b;">
      <div class="input-group">
        <label>Aktuelles Gewicht (kg)</label>
        <input type="number" id="modal-weight-kg" step="0.1" min="35" max="250" placeholder="z.B. 74.5" required />
      </div>
      <div class="input-group">
        <label>KFA % (opt.)</label>
        <input type="number" id="modal-weight-bf" step="0.1" min="3" max="60" placeholder="12.0" />
      </div>
      <button type="submit" class="btn btn-primary">Speichern</button>
    </form>
  ` : '';

  openModal(cfg.title, `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;text-align:center;">
      <div class="card" style="margin:0;padding:8px;"><span class="muted-small">Min</span><br><strong>${min} ${cfg.unit}</strong></div>
      <div class="card" style="margin:0;padding:8px;"><span class="muted-small">Ø Schnitt</span><br><strong>${avg} ${cfg.unit}</strong></div>
      <div class="card" style="margin:0;padding:8px;"><span class="muted-small">Max</span><br><strong>${max} ${cfg.unit}</strong></div>
    </div>
    ${renderBarChartSVG(cfg.vals, cfg.customLabels || labels7d, cfg.color, 170)}
    ${quickWeightForm}
  `);

  if (metricId === 'weight') {
    document.getElementById('modal-quick-weight-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const kg = parseFloat(document.getElementById('modal-weight-kg').value);
      const bfRaw = document.getElementById('modal-weight-bf').value;
      if (!kg) return;
      // Clean demo weight logs when user enters their real weight
      const existingW = await dbGetAll('weightLogs');
      const demoPairs = new Set(['79.2:13.4', '79:13.3', '78.8:13.2', '78.6:13.1', '78.5:13']);
      for (const ew of existingW) {
        const sig = `${ew.weightKg}:${ew.bodyFatPct != null ? Math.round(ew.bodyFatPct * 10) / 10 : ''}`;
        if (ew.isDemo || demoPairs.has(sig)) await dbDelete('weightLogs', ew.date);
      }
      await dbPut('weightLogs', {
        date: todayISO(),
        weightKg: kg,
        bodyFatPct: bfRaw ? parseFloat(bfRaw) : null,
        isDemo: false
      });
      showToast(`Gewicht (${kg.toFixed(1)} kg) gespeichert`);
      closeModal();
      renderHealthView();
    });
  }
}

// Weight Form Handler
document.getElementById('weight-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kg = parseFloat(document.getElementById('input-weight-kg').value);
  const bfRaw = document.getElementById('input-weight-bf').value;
  if (!kg) return;
  await dbPut('weightLogs', {
    date: todayISO(),
    weightKg: kg,
    bodyFatPct: bfRaw ? parseFloat(bfRaw) : null
  });
  e.target.reset();
  showToast(`Gewicht (${kg.toFixed(1)} kg) gespeichert`);
  renderHealthView();
});

// TAB 2: ABEND-CHECK (Pre-Sleep Body Battery)
async function renderEveningCheckView() {
  const healthList = (await dbGetAll('dailyHealth')).sort((a, b) => a.date.localeCompare(b.date));
  const latest = healthList[healthList.length - 1] || {};
  const checkins = (await dbGetAll('eveningCheckins')).sort((a, b) => b.date.localeCompare(a.date));
  const todayCheck = checkins.find((c) => c.date === todayISO());
  const currentBB = todayCheck ? todayCheck.eveningBb : Math.max(15, (latest.bodyBattery || 84) - 42);

  document.getElementById('evening-checkin-container').innerHTML = `
    <div class="card">
      <div class="card-title-row">
        <div>
          <h3>Abend-Check vor dem Schlafen</h3>
          <p class="muted-small">Vergleiche deine abendliche Rest-Energie mit deiner Morgen-Erholung</p>
        </div>
        <span class="badge badge-garmin">Body Battery</span>
      </div>
      <div style="text-align:center;padding:14px 0;">
        <div style="font-size:42px;font-weight:800;color:#38bdf8;">${currentBB} <span style="font-size:16px;color:#94a3b8;">/ 100</span></div>
        <p class="muted-small">${currentBB < 25 ? 'Stark entladen — mindestens 8h Schlaf anpeilen' : 'Gute Restreserve für erholsamen Tiefschlaf'}</p>
      </div>
      <form id="evening-form" class="stacked-form">
        <div class="form-row-2">
          <div class="input-group">
            <label for="evening-bb-input">Abend Body Battery</label>
            <input type="number" id="evening-bb-input" min="5" max="100" value="${currentBB}" required />
          </div>
          <div class="input-group">
            <label for="evening-note-input">Notiz (optional)</label>
            <input type="text" id="evening-note-input" placeholder="z.B. Spätes Zwift-Training" value="${todayCheck?.note || ''}" />
          </div>
        </div>
        <button type="submit" class="btn btn-primary btn-full">Abendwert vor dem Schlafen loggen</button>
      </form>
    </div>

    <div class="card">
      <h3>Letzte Abend-Check-ins</h3>
      ${checkins.length === 0 ? '<p class="muted-small" style="margin-top:8px;">Noch keine Abend-Check-ins eingetragen.</p>' : checkins.map((c) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid #1e293b;">
          <div>
            <strong>${c.date}</strong>
            <div class="muted-small">${c.note || 'Regulärer Tag'}</div>
          </div>
          <span class="badge badge-garmin">Abend: ${c.eveningBb}</span>
        </div>
      `).join('')}
    </div>
  `;

  document.getElementById('evening-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = parseInt(document.getElementById('evening-bb-input').value, 10);
    const note = document.getElementById('evening-note-input').value.trim();
    await dbPut('eveningCheckins', {
      date: todayISO(),
      eveningBb: val,
      note,
      loggedAt: new Date().toISOString()
    });
    showToast(`Abend-Body-Battery (${val}) gespeichert`);
    renderEveningCheckView();
  });
}

// TAB 3: TRAINING (PPL Live Logger, Supersets, Dropsets, Completed List)
async function renderTrainingView() {
  const exercises = await dbGetAll('exercises');
  const exMap = new Map(exercises.map((e) => [e.id, e]));
  const template = await dbGet('templates', state.activeSplit);
  const subStatus = (await dbGet('subjectiveStatus', todayISO())) || { status: 'fit' };
  const reentrySetting = await dbGet('settings', 'reentryRemaining');
  const effectiveStatusKey = (subStatus.status === 'fit' && (reentrySetting?.value || 0) > 0) ? 'reentry' : subStatus.status;
  const rule = FEELING_RULES[effectiveStatusKey] || FEELING_RULES.fit;
  const plan = await dbGet('goalPlans', 'active_goal_plan');

  // Upcoming Workouts Strip
  const upcomingItems = [
    { tag: 'Heute · Gym', title: template?.title || state.activeSplit.toUpperCase(), sub: `Volumen: ${Math.round(rule.multiplier * 100)}%` },
    { tag: 'Morgen · Cardio', title: plan ? plan.weeks[0]?.keyWorkout : 'Zwift Zone 2 (60 Min.)', sub: 'HF 130–145 bpm' },
    { tag: 'Übermorgen · Gym', title: state.activeSplit === 'push' ? 'Pull-Tag' : state.activeSplit === 'pull' ? 'Legs-Tag' : 'Push-Tag', sub: 'Geplant' }
  ];
  document.getElementById('upcoming-workouts-strip').innerHTML = upcomingItems.map((u) => `
    <div class="upcoming-chip">
      <span class="badge badge-garmin">${u.tag}</span>
      <div style="font-weight:700;font-size:13px;margin-top:6px;">${u.title}</div>
      <div class="muted-small" style="margin-top:2px;">${u.sub}</div>
    </div>
  `).join('');

  if (!template) return;

  const completedList = [];
  const sessionContainer = document.getElementById('active-gym-session');

  if (rule.multiplier === 0) {
    sessionContainer.innerHTML = `
      <div class="card" style="border-color:#ef4444;">
        <h3>🤒 Rest Mode aktiv (Befinden: Krank)</h3>
        <p class="muted-small" style="margin-top:6px;">Das Krafttraining ist heute pausiert, damit dein Immunsystem sich erholen kann.</p>
      </div>
    `;
    document.getElementById('completed-exercises-card').innerHTML = '';
    return;
  }

  let html = `
    <div class="card-title-row">
      <div>
        <h3>${template.title}</h3>
        <p class="muted-small">${rule.multiplier < 1 ? `Auto-Regulation aktiv (${Math.round(rule.multiplier * 100)}% Volumen)` : 'Volles Volumen & Dropsätze aktiv'}</p>
      </div>
      <button id="btn-finish-workout" class="btn btn-success btn-sm">Session abschließen</button>
    </div>
  `;

  if (template.blocks.length === 0) {
    html += `
      <div class="card" style="text-align:center;padding:20px 14px;">
        <p class="muted-small" style="margin-bottom:10px;">Keine Übungen in diesem Split vorhanden.</p>
        <button type="button" class="btn btn-primary btn-sm" data-action="open-catalog-inline">+ Übung aus Katalog hinzufügen</button>
      </div>
    `;
  }

  template.blocks.forEach((blk, bIdx) => {
    const primaryEx = exMap.get(blk.exerciseId) || { name: blk.exerciseId };

    if (blk.type === 'superset') {
      const secEx = exMap.get(blk.secondaryExerciseId) || { name: blk.secondaryExerciseId };
      const roundsToShow = rule.multiplier < 1 ? blk.rounds.slice(0, Math.max(1, blk.rounds.length - 1)) : blk.rounds;
      const doneCount = roundsToShow.filter((r) => r.done).length;
      if (doneCount > 0) {
        completedList.push(`${blk.label}: ${primaryEx.name} + ${secEx.name} (${doneCount}/${roundsToShow.length} Runden)`);
      }

      html += `
        <div class="exercise-block superset-block">
          <div class="card-title-row" style="margin-bottom:6px;">
            <div>
              <span class="badge badge-gym">${blk.label || 'Supersatz'}</span>
              <div style="font-weight:700;margin-top:4px;">A1: ${primaryEx.name}</div>
              <div style="font-weight:700;color:#c084fc;">A2: ${secEx.name}</div>
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
              <span class="muted-small" style="margin-right:2px;">${blk.restSec}s</span>
              <button class="btn btn-xs btn-secondary" data-action="move-up" data-bidx="${bIdx}" ${bIdx === 0 ? 'disabled style="opacity:0.35;"' : ''} aria-label="Nach oben" title="Nach oben">↑</button>
              <button class="btn btn-xs btn-secondary" data-action="move-down" data-bidx="${bIdx}" ${bIdx === template.blocks.length - 1 ? 'disabled style="opacity:0.35;"' : ''} aria-label="Nach unten" title="Nach unten">↓</button>
              <button class="btn btn-xs btn-danger" data-action="del-block" data-bidx="${bIdx}" aria-label="Supersatz entfernen" title="Supersatz entfernen">✕</button>
            </div>
          </div>
          ${roundsToShow.map((r, rIdx) => `
            <div style="background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:8px;margin-top:8px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
                <strong style="font-size:12px;">Runde ${rIdx + 1}</strong>
                <button class="check-btn ${r.done ? 'checked' : ''}" style="width:68px;height:28px;font-size:12px;" data-action="toggle-ss" data-bidx="${bIdx}" data-ridx="${rIdx}">${r.done ? '✓ Fertig' : 'Abhaken'}</button>
              </div>
              <div class="set-row" style="grid-template-columns:36px 1fr 1fr;">
                <span class="muted-small">A1</span>
                <input type="number" step="0.5" value="${r.aWeight}" data-field="aWeight" data-bidx="${bIdx}" data-ridx="${rIdx}" placeholder="kg" />
                <input type="number" value="${r.aReps}" data-field="aReps" data-bidx="${bIdx}" data-ridx="${rIdx}" placeholder="Wdh" />
              </div>
              <div class="set-row" style="grid-template-columns:36px 1fr 1fr;">
                <span class="muted-small">A2</span>
                <input type="number" step="0.5" value="${r.bWeight}" data-field="bWeight" data-bidx="${bIdx}" data-ridx="${rIdx}" placeholder="kg" />
                <input type="number" value="${r.bReps}" data-field="bReps" data-bidx="${bIdx}" data-ridx="${rIdx}" placeholder="Wdh" />
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      // Normal or Dropset block
      const setsToShow = rule.multiplier < 1 ? blk.sets.slice(0, Math.max(1, blk.sets.length - 1)) : blk.sets;
      const doneSets = setsToShow.filter((s) => s.done);
      if (doneSets.length > 0) {
        completedList.push(`${primaryEx.name} (${doneSets.length}/${setsToShow.length} Sätze erledigt)`);
      }

      html += `
        <div class="exercise-block ${blk.type === 'dropset' ? 'dropset-block' : ''}">
          <div class="card-title-row" style="margin-bottom:4px;">
            <div>
              ${blk.type === 'dropset' ? '<span class="badge badge-amber">Dropsatz</span>' : ''}
              <div style="font-weight:700;font-size:15px;">${primaryEx.name}</div>
              ${primaryEx.notes ? `<div class="muted-small">${primaryEx.notes}</div>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
              <button class="btn btn-xs btn-secondary" data-action="move-up" data-bidx="${bIdx}" ${bIdx === 0 ? 'disabled style="opacity:0.35;"' : ''} aria-label="Nach oben" title="Nach oben">↑</button>
              <button class="btn btn-xs btn-secondary" data-action="move-down" data-bidx="${bIdx}" ${bIdx === template.blocks.length - 1 ? 'disabled style="opacity:0.35;"' : ''} aria-label="Nach unten" title="Nach unten">↓</button>
              <button class="btn btn-xs btn-secondary" data-action="add-set" data-bidx="${bIdx}">+ Satz</button>
              <button class="btn btn-xs btn-danger" data-action="del-block" data-bidx="${bIdx}" aria-label="Übung entfernen" title="Übung entfernen">✕</button>
            </div>
          </div>
          ${setsToShow.map((s, sIdx) => `
            <div class="set-row ${s.done ? 'done' : ''}">
              <span class="muted-small">Satz ${sIdx + 1}</span>
              <input type="number" step="0.5" value="${s.weight}" data-field="weight" data-bidx="${bIdx}" data-sidx="${sIdx}" placeholder="kg" />
              <input type="number" value="${s.reps}" data-field="reps" data-bidx="${bIdx}" data-sidx="${sIdx}" placeholder="Wdh" />
              <button class="check-btn ${s.done ? 'checked' : ''}" data-action="toggle-set" data-bidx="${bIdx}" data-sidx="${sIdx}">✓</button>
            </div>
            ${(rule.allowDropsets && Array.isArray(s.drops)) ? s.drops.map((d, dIdx) => `
              <div class="drop-subrow">
                <span class="muted-small" style="color:#f59e0b;">↳ Drop ${dIdx + 1}</span>
                <input type="number" step="0.5" value="${d.weight}" data-field="dropWeight" data-bidx="${bIdx}" data-sidx="${sIdx}" data-didx="${dIdx}" />
                <input type="number" value="${d.reps}" data-field="dropReps" data-bidx="${bIdx}" data-sidx="${sIdx}" data-didx="${dIdx}" />
                <button class="btn btn-xs btn-danger" data-action="del-drop" data-bidx="${bIdx}" data-sidx="${sIdx}" data-didx="${dIdx}">✕</button>
              </div>
            `).join('') : ''}
            ${rule.allowDropsets ? `
              <div style="text-align:right;margin-top:4px;">
                <button class="btn btn-xs btn-secondary" data-action="add-drop" data-bidx="${bIdx}" data-sidx="${sIdx}">+ Dropsatz-Stufe</button>
              </div>
            ` : ''}
          `).join('')}
        </div>
      `;
    }
  });

  sessionContainer.innerHTML = html;

  // Completed Exercises Summary Card
  document.getElementById('completed-exercises-card').innerHTML = `
    <div class="card-title-row" style="margin-bottom:6px;">
      <h3>Bereits erledigt in dieser Session</h3>
      <span class="badge badge-green">${completedList.length}</span>
    </div>
    ${completedList.length === 0
      ? '<p class="muted-small">Hake deine absolvierten Sätze oben ab – sie erscheinen sofort hier.</p>'
      : `<ul style="margin:4px 0 0;padding-left:18px;font-size:13.5px;color:#86efac;">${completedList.map((item) => `<li>${item}</li>`).join('')}</ul>`
    }
  `;

  // Bind Live Inputs & Actions (both 'input' and 'change' so reordering preserves typed values)
  sessionContainer.querySelectorAll('input').forEach((inp) => {
    const syncInputVal = async () => {
      const bIdx = parseInt(inp.dataset.bidx, 10);
      const blk = template.blocks[bIdx];
      if (!blk) return;
      const val = parseFloat(inp.value) || 0;
      if (blk.type === 'superset') {
        const rIdx = parseInt(inp.dataset.ridx, 10);
        blk.rounds[rIdx][inp.dataset.field] = val;
      } else {
        const sIdx = parseInt(inp.dataset.sidx, 10);
        if (inp.dataset.field === 'dropWeight') {
          blk.sets[sIdx].drops[parseInt(inp.dataset.didx, 10)].weight = val;
        } else if (inp.dataset.field === 'dropReps') {
          blk.sets[sIdx].drops[parseInt(inp.dataset.didx, 10)].reps = val;
        } else {
          blk.sets[sIdx][inp.dataset.field] = val;
        }
      }
      await dbPut('templates', template);
    };
    inp.addEventListener('input', syncInputVal);
    inp.addEventListener('change', syncInputVal);
  });

  sessionContainer.querySelectorAll('button[data-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const action = btn.dataset.action;
      if (action === 'open-catalog-inline') {
        openExerciseCatalogModal();
        return;
      }
      const bIdx = parseInt(btn.dataset.bidx, 10);
      const blk = template.blocks[bIdx];
      if (!blk) return;

      if (action === 'move-up') {
        if (bIdx > 0) {
          const temp = template.blocks[bIdx - 1];
          template.blocks[bIdx - 1] = template.blocks[bIdx];
          template.blocks[bIdx] = temp;
          await dbPut('templates', template);
          renderTrainingView();
        }
        return;
      } else if (action === 'move-down') {
        if (bIdx < template.blocks.length - 1) {
          const temp = template.blocks[bIdx + 1];
          template.blocks[bIdx + 1] = template.blocks[bIdx];
          template.blocks[bIdx] = temp;
          await dbPut('templates', template);
          renderTrainingView();
        }
        return;
      } else if (action === 'del-block') {
        const exName = exMap.get(blk.exerciseId)?.name || blk.label || 'Übung';
        if (!confirm(`"${exName}" aus diesem Trainingsblock entfernen?`)) return;
        template.blocks.splice(bIdx, 1);
        await dbPut('templates', template);
        showToast(`"${exName}" entfernt`);
        renderTrainingView();
        return;
      } else if (action === 'toggle-set') {
        const sIdx = parseInt(btn.dataset.sidx, 10);
        blk.sets[sIdx].done = !blk.sets[sIdx].done;
        if (blk.sets[sIdx].done) startRestTimer(blk.restSec || 90);
      } else if (action === 'toggle-ss') {
        const rIdx = parseInt(btn.dataset.ridx, 10);
        blk.rounds[rIdx].done = !blk.rounds[rIdx].done;
        if (blk.rounds[rIdx].done) startRestTimer(blk.restSec || 90);
      } else if (action === 'add-set') {
        const last = blk.sets[blk.sets.length - 1] || { weight: 40, reps: 10 };
        blk.sets.push({ weight: last.weight, reps: last.reps, done: false, drops: [] });
      } else if (action === 'add-drop') {
        const sIdx = parseInt(btn.dataset.sidx, 10);
        const baseW = blk.sets[sIdx].weight || 40;
        if (!Array.isArray(blk.sets[sIdx].drops)) blk.sets[sIdx].drops = [];
        blk.sets[sIdx].drops.push({ weight: Math.round(baseW * 0.75 * 2) / 2, reps: 8 });
      } else if (action === 'del-drop') {
        const sIdx = parseInt(btn.dataset.sidx, 10);
        const dIdx = parseInt(btn.dataset.didx, 10);
        blk.sets[sIdx].drops.splice(dIdx, 1);
      }
      await dbPut('templates', template);
      renderTrainingView();
    });
  });

  document.getElementById('btn-finish-workout').addEventListener('click', async () => {
    let totalVolume = 0;
    template.blocks.forEach((blk) => {
      if (blk.type === 'superset') {
        blk.rounds.forEach((r) => {
          if (r.done) totalVolume += r.aWeight * r.aReps + r.bWeight * r.bReps;
          r.done = false;
        });
      } else {
        blk.sets.forEach((s) => {
          if (s.done) {
            totalVolume += s.weight * s.reps;
            (s.drops || []).forEach((d) => { totalVolume += d.weight * d.reps; });
          }
          s.done = false;
        });
      }
    });
    await dbPut('templates', template);

    const sessionId = `gym_${Date.now()}`;
    const nowISO = new Date().toISOString();
    const reentrySetting = await dbGet('settings', 'reentryRemaining');
    if ((reentrySetting?.value || 0) > 0) {
      await dbPut('settings', { key: 'reentryRemaining', value: Math.max(0, reentrySetting.value - 1) });
    }
    await dbPut('gymSessions', {
      id: sessionId,
      date: todayISO(),
      split: state.activeSplit,
      title: template.title,
      totalVolumeKg: Math.round(totalVolume)
    });
    await dbPut('activities', {
      id: sessionId,
      source: 'gym',
      sportType: 'strength',
      title: `${template.title} (${Math.round(totalVolume).toLocaleString('de-CH')} kg Volumen)`,
      startTime: nowISO,
      durationSec: 3600,
      distanceKm: 0,
      elevationGainM: 0,
      avgHr: 124,
      maxHr: 152,
      avgWatts: 0,
      isDemo: false
    });
    showToast(`Session abgeschlossen! Volumen: ${Math.round(totalVolume)} kg`);
    renderAll();
  });
}

// Custom Exercise Catalog Modal
async function openExerciseCatalogModal() {
  const exercises = await dbGetAll('exercises');
  openModal('Eigener Übungskatalog', `
    <form id="new-exercise-form" class="stacked-form" style="margin-bottom:16px;">
      <div class="input-group">
        <label>Übungsname</label>
        <input type="text" id="cat-ex-name" placeholder="z.B. Kabelzug Fliegende" required />
      </div>
      <div class="form-row-2">
        <div class="input-group">
          <label>Hauptmuskel</label>
          <input type="text" id="cat-ex-muscle" placeholder="z.B. Brust" required />
        </div>
        <div class="input-group">
          <label>Equipment</label>
          <select id="cat-ex-eq">
            <option>Kurzhantel</option>
            <option>Langhantel</option>
            <option>Kabelzug</option>
            <option>Maschine</option>
            <option>Körpergewicht</option>
          </select>
        </div>
      </div>
      <div class="form-row-2">
        <div class="input-group">
          <label>Direkt zu Split hinzufügen</label>
          <select id="cat-ex-split">
            <option value="">Nur im Katalog speichern</option>
            <option value="push">Push-Plan hinzufügen</option>
            <option value="pull">Pull-Plan hinzufügen</option>
            <option value="legs">Legs-Plan hinzufügen</option>
          </select>
        </div>
        <div class="input-group">
          <label>Satz-Typ</label>
          <select id="cat-ex-type">
            <option value="normal">Normalsätze</option>
            <option value="dropset">Dropsatz</option>
          </select>
        </div>
      </div>
      <button type="submit" class="btn btn-primary">Übung speichern</button>
    </form>
    <h4>Gespeicherte Übungen (${exercises.length})</h4>
    ${exercises.map((ex) => `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid #1e293b;">
        <div>
          <strong>${ex.name}</strong>
          <div class="muted-small">${ex.primaryMuscle} · ${ex.equipment}</div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <button class="btn btn-xs btn-secondary" data-add-to-current="${ex.id}">+ Aktueller Split</button>
          <button class="btn btn-xs btn-danger" data-del-catalog-ex="${ex.id}" title="Aus Katalog löschen">✕</button>
        </div>
      </div>
    `).join('')}
  `);

  document.getElementById('new-exercise-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = `ex_${Date.now()}`;
    const name = document.getElementById('cat-ex-name').value.trim();
    const primaryMuscle = document.getElementById('cat-ex-muscle').value.trim();
    const equipment = document.getElementById('cat-ex-eq').value;
    const targetSplit = document.getElementById('cat-ex-split').value;
    const blockType = document.getElementById('cat-ex-type').value;

    await dbPut('exercises', { id, name, primaryMuscle, secondaryMuscles: [], equipment, notes: '' });

    if (targetSplit) {
      const tpl = await dbGet('templates', targetSplit);
      if (tpl) {
        tpl.blocks.push({
          id: `blk_${Date.now()}`,
          type: blockType,
          exerciseId: id,
          restSec: 90,
          sets: [
            { weight: 20, reps: 10, done: false, drops: blockType === 'dropset' ? [{ weight: 15, reps: 8 }] : [] },
            { weight: 20, reps: 10, done: false, drops: [] }
          ]
        });
        await dbPut('templates', tpl);
      }
    }
    showToast(`Übung "${name}" erstellt`);
    closeModal();
    renderTrainingView();
  });

  document.querySelectorAll('button[data-add-to-current]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const exId = btn.dataset.addToCurrent;
      const tpl = await dbGet('templates', state.activeSplit);
      if (tpl) {
        tpl.blocks.push({
          id: `blk_${Date.now()}`,
          type: 'normal',
          exerciseId: exId,
          restSec: 90,
          sets: [
            { weight: 25, reps: 10, done: false },
            { weight: 25, reps: 10, done: false }
          ]
        });
        await dbPut('templates', tpl);
        showToast(`Zu ${state.activeSplit.toUpperCase()} hinzugefügt`);
        closeModal();
        renderTrainingView();
      }
    });
  });

  document.querySelectorAll('button[data-del-catalog-ex]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const exId = btn.dataset.delCatalogEx;
      const ex = exercises.find((item) => item.id === exId);
      if (!confirm(`Übung "${ex?.name || exId}" aus dem Katalog löschen?`)) return;
      await dbDelete('exercises', exId);
      for (const sp of ['push', 'pull', 'legs']) {
        const tpl = await dbGet('templates', sp);
        if (tpl && Array.isArray(tpl.blocks)) {
          const filtered = tpl.blocks.filter((b) => b.exerciseId !== exId && b.secondaryExerciseId !== exId);
          if (filtered.length !== tpl.blocks.length) {
            tpl.blocks = filtered;
            await dbPut('templates', tpl);
          }
        }
      }
      showToast(`Übung "${ex?.name || ''}" gelöscht`);
      openExerciseCatalogModal();
      renderTrainingView();
    });
  });
}

// TAB 4: ZIEL-PLAN
document.getElementById('goal-plan-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const goalType = document.getElementById('goal-type').value;
  const goalDate = document.getElementById('goal-date').value;
  const discipline = document.getElementById('goal-discipline').value;
  const targetTime = document.getElementById('goal-target-time').value.trim();

  const healthList = await dbGetAll('dailyHealth');
  const vo2max = healthList[healthList.length - 1]?.vo2max || 54;

  const plan = generatePeriodizedGoalPlan({ goalType, goalDate, discipline, targetTime, vo2max });
  await dbPut('goalPlans', plan);
  showToast(`Ziel-Plan (${plan.totalWeeks} Wochen) erstellt!`);
  renderGoalPlanView();
});

async function renderGoalPlanView() {
  const dateInput = document.getElementById('goal-date');
  if (!dateInput.value) {
    const defaultTarget = new Date(Date.now() + 12 * 7 * 86400000).toISOString().slice(0, 10);
    dateInput.value = defaultTarget;
  }

  const plan = await dbGet('goalPlans', 'active_goal_plan');
  const out = document.getElementById('generated-plan-output');
  if (!plan) {
    out.innerHTML = '<div class="card"><p class="muted-small">Wähle oben dein Wettkampfziel (HM, Marathon, Ironman etc.), um deine periodisierte Roadmap inklusive PPL-Verzahnung zu berechnen.</p></div>';
    return;
  }

  out.innerHTML = `
    <div class="card coach-card">
      <div class="card-title-row">
        <div>
          <span class="badge badge-green">${plan.totalWeeks} Wochen Roadmap</span>
          <h3 style="margin-top:6px;">${plan.goalTitle}</h3>
          <p class="muted-small">Zieldatum: ${plan.goalDate} · Ziel: ${plan.targetTime}</p>
        </div>
      </div>
    </div>
    ${plan.weeks.map((w) => `
      <div class="card">
        <div class="card-title-row" style="margin-bottom:6px;">
          <div>
            <strong>Woche ${w.weekNumber}</strong> <span class="muted-small">ab ${w.startDate}</span>
          </div>
          <span class="badge ${w.phase.includes('Taper') ? 'badge-green' : w.phase.includes('Peak') ? 'badge-amber' : 'badge-garmin'}">${w.phase}</span>
        </div>
        <div style="font-size:13.5px;margin-bottom:4px;">🚴/🏃 <strong>${w.cardioHours} Std. Ausdauer</strong> — ${w.keyWorkout}</div>
        <div class="muted-small">🏋️ ${w.pplRule}</div>
      </div>
    `).join('')}
  `;
}

// TAB 5: AKTIVITÄTEN (Strava Feed + Synchronized HR / Watt / Elevation Scrubber)
async function renderActivitiesView() {
  const all = (await dbGetAll('activities')).sort((a, b) => new Date(b.startTime) - new Date(a.startTime));
  const filtered = all.filter((a) => {
    if (state.activityFilter === 'all') return true;
    if (state.activityFilter === 'zwift') return a.source === 'zwift' || a.sportType === 'virtual_ride';
    return a.sportType === state.activityFilter;
  });

  const feed = document.getElementById('activities-feed');
  if (filtered.length === 0) {
    feed.innerHTML = '<div class="card"><p class="muted-small">Keine Aktivitäten in diesem Filter vorhanden.</p></div>';
    return;
  }

  feed.innerHTML = filtered.map((a) => {
    const sourceBadge = a.source === 'zwift'
      ? '<span class="badge badge-zwift">Zwift via Garmin</span>'
      : a.sportType === 'strength'
      ? '<span class="badge badge-gym">Gym PPL</span>'
      : '<span class="badge badge-garmin">Garmin</span>';

    return `
      <article class="activity-card" data-act-id="${a.id}">
        <div class="card-title-row" style="margin-bottom:4px;">
          <div>
            ${sourceBadge}
            <h3 style="margin-top:6px;">${a.title}</h3>
            <p class="muted-small">${new Date(a.startTime).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}</p>
          </div>
          <span class="muted-small">Details →</span>
        </div>
        <div class="activity-stats-row">
          <div class="stat-mini"><span>Dauer</span><strong>${formatDuration(a.durationSec || 0)}</strong></div>
          <div class="stat-mini"><span>${a.distanceKm > 0 ? 'Distanz' : 'Ø Puls'}</span><strong>${a.distanceKm > 0 ? `${a.distanceKm} km` : `${a.avgHr || '--'} bpm`}</strong></div>
          <div class="stat-mini"><span>${a.avgWatts > 0 ? 'Ø Leistung' : 'Höhenmeter'}</span><strong>${a.avgWatts > 0 ? `${a.avgWatts} W` : `${a.elevationGainM || 0} m`}</strong></div>
        </div>
      </article>
    `;
  }).join('');

  feed.querySelectorAll('.activity-card').forEach((card) => {
    card.addEventListener('click', () => openActivityTelemetryModal(card.dataset.actId));
  });
}

async function openActivityTelemetryModal(activityId) {
  const act = await dbGet('activities', activityId);
  const telem = await dbGet('telemetry', activityId);
  if (!act) return;

  const points = telem?.points || [];
  openModal(act.title, `
    <div class="activity-stats-row" style="margin-top:0;">
      <div class="stat-mini"><span>Ø / Max HF</span><strong>${act.avgHr || '--'} / ${act.maxHr || '--'}</strong></div>
      <div class="stat-mini"><span>Ø / NP Watt</span><strong>${act.avgWatts || '--'} / ${act.normalizedWatts || '--'} W</strong></div>
      <div class="stat-mini"><span>Höhenmeter</span><strong>${act.elevationGainM || 0} m</strong></div>
    </div>
    ${renderTelemetryScrubberHTML(points)}
  `);

  const slider = document.getElementById('telemetry-range-slider');
  if (!slider || points.length === 0) return;

  const updateScrubber = (idx) => {
    const p = points[idx] || points[0];
    const mins = Math.floor((p.timeSec || 0) / 60);
    const secs = (p.timeSec || 0) % 60;
    document.getElementById('scrub-time').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    document.getElementById('scrub-hr').textContent = p.hr != null ? `${p.hr} bpm` : '--';
    document.getElementById('scrub-watts').textContent = p.watts != null ? `${p.watts} W` : '--';
    document.getElementById('scrub-elev').textContent = p.elevation != null ? `${p.elevation} m` : '--';

    const pct = idx / Math.max(1, points.length - 1);
    const svgX = (6 + pct * 348).toFixed(1);
    ['hr', 'watts', 'elevation'].forEach((key) => {
      const line = document.querySelector(`.scrubber-cursor-${key}`);
      const dot = document.querySelector(`.scrubber-dot-${key}`);
      if (line) {
        line.setAttribute('x1', svgX);
        line.setAttribute('x2', svgX);
      }
      if (dot) {
        dot.setAttribute('cx', svgX);
      }
    });
  };

  slider.addEventListener('input', () => updateScrubber(parseInt(slider.value, 10)));
  document.querySelectorAll('button[data-jump-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.jumpIdx, 10);
      slider.value = idx;
      updateScrubber(idx);
    });
  });
  updateScrubber(0);
}

// Settings, Garmin API Proxy & Encrypted Local Backup Modal
async function openSettingsModal() {
  const cfg = await getProxyConfig();
  openModal('Garmin API & Datenschutz-Backup', `
    <form id="garmin-proxy-form" class="stacked-form" style="margin-bottom:18px;">
      <p class="muted-small">Deine Daten bleiben zu 100% lokal auf deinem iPhone (IndexedDB). Der Cloudflare Worker leitet nur deine Garmin-Anfragen geschützt durch.</p>
      <div class="input-group">
        <label for="cfg-worker-url">Cloudflare Worker URL</label>
        <input type="url" id="cfg-worker-url" placeholder="https://apexfit-garmin.deinname.workers.dev" value="${cfg.workerUrl}" required />
      </div>
      <div class="input-group">
        <label for="cfg-app-pin">Dein persönlicher App-PIN</label>
        <input type="password" id="cfg-app-pin" placeholder="••••••••" value="${cfg.appPin}" required />
      </div>
      <button type="submit" class="btn btn-primary">Verbindung speichern</button>
    </form>

    <hr style="border:none;border-top:1px solid #1e293b;margin:14px 0;" />
    <h4>Lokales Backup (Apple Dateien / iCloud Drive)</h4>
    <div style="display:flex;gap:8px;margin-top:8px;">
      <button id="btn-export-json" class="btn btn-secondary" style="flex:1;">Backup exportieren (.json)</button>
      <label class="btn btn-secondary" style="flex:1;cursor:pointer;">
        Importieren
        <input type="file" id="input-import-json" accept=".json" class="hidden" />
      </label>
    </div>

    <div style="margin-top:16px;">
      <button id="btn-clear-demo" class="btn btn-danger btn-full btn-sm">Demo-Daten löschen (für echten Garmin-Start)</button>
    </div>
  `);

  document.getElementById('garmin-proxy-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveProxyConfig(
      document.getElementById('cfg-worker-url').value,
      document.getElementById('cfg-app-pin').value
    );
    showToast('Garmin Proxy-Konfiguration gespeichert');
    closeModal();
  });

  document.getElementById('btn-export-json').addEventListener('click', async () => {
    const jsonStr = await exportAllDataJSON();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apexfit-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importAllDataJSON(text);
      showToast('Backup erfolgreich wiederhergestellt!');
      closeModal();
      renderAll();
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById('btn-clear-demo').addEventListener('click', async () => {
    const acts = await dbGetAll('activities');
    for (const a of acts) {
      if (a.isDemo) {
        await dbDelete('activities', a.id);
        await dbDelete('telemetry', a.id);
      }
    }
    const health = await dbGetAll('dailyHealth');
    for (const h of health) {
      if (h.isDemo) await dbDelete('dailyHealth', h.date);
    }
    const weights = await dbGetAll('weightLogs');
    const demoPairs = new Set(['79.2:13.4', '79:13.3', '78.8:13.2', '78.6:13.1', '78.5:13']);
    for (const w of weights) {
      const sig = `${w.weightKg}:${w.bodyFatPct != null ? Math.round(w.bodyFatPct * 10) / 10 : ''}`;
      if (w.isDemo || demoPairs.has(sig)) {
        await dbDelete('weightLogs', w.date);
      }
    }
    showToast('Demo-Daten inkl. Demo-Gewicht entfernt!');
    closeModal();
    renderAll();
  });
}

async function renderAll() {
  await renderHealthView();
  await renderEveningCheckView();
  await renderTrainingView();
  await renderGoalPlanView();
  await renderActivitiesView();
}

// Bootstrap App
(async function init() {
  setupNavigation();
  try {
    await openDB();
    await requestPersistentStorage();
    await seedInitialDataIfEmpty();
    await renderAll();
  } catch (err) {
    console.error('ApexFit Init Error:', err);
    showToast('Startfehler: ' + (err?.message || err));
  }
})();
