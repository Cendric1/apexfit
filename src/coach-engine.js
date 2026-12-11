// Smart Coach Readiness, Auto-Regulation, Re-Entry Protocol & Periodized Goal Plan Engine

export const FEELING_RULES = {
  fit: {
    key: 'fit',
    label: 'Fit (100%)',
    multiplier: 1.0,
    badgeClass: 'badge-green',
    allowDropsets: true,
    allowHardCardio: true,
    note: 'Volles geplantes Volumen, Dropsätze aktiv und reguläre Progression.'
  },
  reentry: {
    key: 'reentry',
    label: 'Wiedereinstieg (70%)',
    multiplier: 0.7,
    badgeClass: 'badge-amber',
    allowDropsets: false,
    allowHardCardio: false,
    note: 'Re-Entry-Schutz nach Infekt/Schnupfen: 70% Volumen, keine Dropsätze und lockeres Zone-2-Cardio für 1–2 Einheiten.'
  },
  tired: {
    key: 'tired',
    label: 'Müde / Schwer (80%)',
    multiplier: 0.8,
    badgeClass: 'badge-amber',
    allowDropsets: false,
    allowHardCardio: false,
    note: 'Volumen wird um 1 Arbeitssatz pro Übung reduziert; Dropsätze deaktiviert; Intervalle werden zu lockerem Zone-2-Training.'
  },
  cold: {
    key: 'cold',
    label: 'Schnupfen (40%)',
    multiplier: 0.4,
    badgeClass: 'badge-amber',
    allowDropsets: false,
    allowHardCardio: false,
    note: 'Neck-Check aktiv: Keine schweren Bein-/Grundübungen, keine Schwellenintervalle. Maximal leichtes Oberkörper-/Mobility-Training oder 30 Min. Zone 1.'
  },
  sick: {
    key: 'sick',
    label: 'Krank / Fieber (0%)',
    multiplier: 0.0,
    badgeClass: 'badge-red',
    allowDropsets: false,
    allowHardCardio: false,
    note: 'Trainingsstopp (Rest Mode). Der Ausdauerplan pausiert automatisch und verschiebt Einheiten nach vorne.'
  }
};

export function evaluateSmartCoach({ todayHealth, recentHealth, subjectiveStatus, recentActivities, recentGymSessions, activeReentry }) {
  let statusKey = subjectiveStatus?.status || 'fit';
  if (statusKey === 'fit' && activeReentry) {
    statusKey = 'reentry';
  }
  const rule = FEELING_RULES[statusKey] || FEELING_RULES.fit;

  // Compute HRV baseline delta
  const hrvValues = recentHealth.map((d) => d.hrv).filter(Boolean);
  const avgHrv = hrvValues.length ? hrvValues.reduce((a, b) => a + b, 0) / hrvValues.length : 68;
  const currentHrv = todayHealth?.hrv || avgHrv;
  const hrvRatio = currentHrv / avgHrv;

  // Check if heavy leg cardio (Zwift / Run > 45min) occurred in the last 36h
  const now = Date.now();
  const recentHardCardio = recentActivities.find((a) => {
    const ageHours = (now - new Date(a.startTime).getTime()) / 3600000;
    return ageHours >= 0 && ageHours <= 36 && a.sportType !== 'strength' && a.durationSec >= 2700;
  });

  // Determine next PPL split in rotation
  const lastGym = [...recentGymSessions].sort((a, b) => new Date(b.date) - new Date(a.date))[0];
  const rotation = { push: 'pull', pull: 'legs', legs: 'push' };
  let recommendedSplit = lastGym ? (rotation[lastGym.split] || 'push') : 'push';

  let cardioConflictNote = '';
  if (recommendedSplit === 'legs' && recentHardCardio) {
    recommendedSplit = 'push';
    cardioConflictNote = `Bein-Schutz: Da vor kurzem "${recentHardCardio.title}" absolviert wurde, wurde Legs zugunsten der Erholung auf Push geschoben.`;
  }

  if (statusKey === 'sick') {
    return {
      headline: 'Vollständige Regeneration (Rest Mode)',
      recommendedSplit: null,
      volumePct: 0,
      effectiveRuleKey: 'sick',
      reasons: ['Subjektives Befinden: Krank / Infekt', 'Kein Kraft- oder Ausdauerreiz empfohlen'],
      actionText: 'Fokus auf Schlaf, Flüssigkeit und Elektrolyte. Dein Ziel-Plan pausiert automatisch.'
    };
  }

  if (statusKey === 'cold') {
    return {
      headline: 'Leichte Bewegung / Mobility (40% Volumen)',
      recommendedSplit: 'push',
      volumePct: 40,
      effectiveRuleKey: 'cold',
      reasons: ['Schnupfen / Angeschlagen (Neck-Check)', 'Kein Muskelversagen, Puls unter Zone 2 halten'],
      actionText: 'Optional 25–30 Min. lockeres Oberkörper-Pump-Training ohne Dropsätze oder komplette Pause.'
    };
  }

  let effectivePct = Math.round(rule.multiplier * 100);
  const reasons = [];

  if (statusKey === 'reentry') {
    reasons.push('Re-Entry-Protokoll aktiv nach vorangegangenem Infekt/Schnupfen');
  }

  if (hrvRatio < 0.88) {
    effectivePct = Math.min(effectivePct, 80);
    reasons.push(`HRV (${currentHrv} ms) liegt ${Math.round((1 - hrvRatio) * 100)}% unter deiner 7-Tage-Baseline`);
  } else {
    reasons.push(`HRV stabil (${currentHrv} ms) & Schlafscore ${todayHealth?.sleepScore || 85}/100`);
  }

  if ((todayHealth?.bodyBattery || 80) < 45) {
    effectivePct = Math.min(effectivePct, 80);
    reasons.push(`Niedrige Body Battery (${todayHealth.bodyBattery})`);
  }

  if (cardioConflictNote) reasons.push(cardioConflictNote);

  const splitNames = { push: 'Push-Tag', pull: 'Pull-Tag', legs: 'Legs-Tag' };
  return {
    headline: `${splitNames[recommendedSplit]} (${effectivePct}% Volumen)`,
    recommendedSplit,
    volumePct: effectivePct,
    effectiveRuleKey: effectivePct < 100 && statusKey === 'fit' ? 'tired' : statusKey,
    reasons,
    actionText: effectivePct === 100
      ? 'Top-Bereitschaft: Reguläre Arbeitssätze, Dropsätze und progressive Steigerung freigegeben.'
      : 'Auto-Regulation aktiv: Reduzierte Satzzahl und keine Dropsätze für optimale Erholung.'
  };
}

export function generatePeriodizedGoalPlan({ goalType, goalDate, discipline, targetTime, vo2max = 54 }) {
  const today = new Date();
  const race = new Date(goalDate + 'T08:00:00');
  const diffWeeks = Math.max(4, Math.min(36, Math.round((race.getTime() - today.getTime()) / (7 * 86400000))));

  const goalNames = {
    hm: 'Halbmarathon (21.1 km)',
    marathon: 'Marathon (42.2 km)',
    im703: 'Ironman 70.3',
    imfull: 'Ironman Full',
    granfondo: 'Rad-Marathon / Zwift Gran Fondo'
  };

  const basePeakHours = {
    hm: 6.5,
    marathon: 9.0,
    im703: 11.5,
    imfull: 15.5,
    granfondo: 10.5
  }[goalType] || 7.5;

  const weeks = [];
  for (let w = 1; w <= diffWeeks; w++) {
    const progress = w / diffWeeks;
    let phase = 'Base';
    let volFactor = 0.65 + progress * 0.35;
    let pplRule = 'Regulär: Push / Pull / Legs (100% Volumen)';
    let keyWorkout = 'Zone 2 Grundlagenausdauer + Technik/Kadenz';

    if (w > diffWeeks - 2) {
      phase = 'Taper';
      volFactor = w === diffWeeks ? 0.45 : 0.6;
      pplRule = w === diffWeeks
        ? 'Legs pausiert! Push & Pull je 50% Volumen (Erhalt)'
        : 'Legs reduziert (-50%), Push & Pull 70% Volumen';
      keyWorkout = 'Kurze Renntempo-Öffner + maximale Frische';
    } else if (progress > 0.72) {
      phase = 'Peak';
      volFactor = 1.0;
      pplRule = 'Legs -30% Volumen (48h vor Long Run/Ride platzieren)';
      keyWorkout = discipline === 'bike'
        ? 'Zwift FTP-Sweet-Spot + langer Renntempo-Block'
        : discipline === 'run'
        ? 'Schwellen-Intervalle + langer Long Run im Zieltempo'
        : 'Koppeltraining (Zwift Tempo-Ride → direkt 20 Min. Koppellauf)';
    } else if (progress > 0.38) {
      phase = 'Build';
      volFactor = 0.85 + ((progress - 0.38) / 0.34) * 0.15;
      pplRule = 'Voller PPL-Split; Legs mind. 48h vor Schlüsseleinheit';
      keyWorkout = discipline === 'bike'
        ? 'VO2max-Intervalle auf Zwift + 2.5–3h Ausfahrt'
        : 'Tempodauerlauf + steigender Long Run am Wochenende';
    }

    const isDeload = phase !== 'Taper' && w % 4 === 0;
    if (isDeload) {
      volFactor *= 0.72;
      keyWorkout = 'Entlastungswoche (Deload): Lockeres Zone-2-Volumen';
    }

    const weekStart = new Date(today.getTime() + (w - 1) * 7 * 86400000);
    weeks.push({
      weekNumber: w,
      startDate: weekStart.toISOString().slice(0, 10),
      phase: isDeload ? `${phase} (Deload)` : phase,
      cardioHours: Math.round(basePeakHours * volFactor * 10) / 10,
      keyWorkout,
      pplRule
    });
  }

  return {
    id: 'active_goal_plan',
    goalType,
    goalTitle: goalNames[goalType] || goalType,
    goalDate,
    discipline,
    targetTime: targetTime || 'Finishen & Bestform',
    totalWeeks: diffWeeks,
    estimatedFitnessVo2: vo2max,
    createdAt: new Date().toISOString(),
    weeks
  };
}
