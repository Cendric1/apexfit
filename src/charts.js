// Crisp, Zero-Dependency SVG Chart & Synchronized Telemetry Scrubber Renderer

export function renderBarChartSVG(values, labels, accentColor = '#38bdf8', height = 140) {
  if (!values || values.length === 0) return '<p class="muted-small">Keine Verlaufsdaten vorhanden.</p>';
  const max = Math.max(...values, 1);
  const w = 360;
  const padBottom = 22;
  const plotH = height - padBottom - 10;
  const step = w / values.length;
  const barW = Math.max(8, Math.min(28, step * 0.58));

  const bars = values.map((v, i) => {
    const barH = Math.max(4, (v / max) * plotH);
    const x = i * step + (step - barW) / 2;
    const y = 10 + (plotH - barH);
    const lbl = labels[i] || '';
    return `
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="5" fill="${accentColor}" opacity="${i === values.length - 1 ? '1' : '0.68'}" />
      <text x="${(x + barW / 2).toFixed(1)}" y="${height - 5}" fill="#94a3b8" font-size="10" text-anchor="middle">${lbl}</text>
    `;
  }).join('');

  return `<svg viewBox="0 0 ${w} ${height}" style="width:100%;height:${height}px;display:block;">${bars}</svg>`;
}

export function renderLineChartSVG(values, labels, accentColor = '#22c55e', height = 140) {
  if (!values || values.length < 2) return renderBarChartSVG(values, labels, accentColor, height);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const w = 360;
  const padX = 16;
  const padTop = 14;
  const padBottom = 22;
  const plotW = w - padX * 2;
  const plotH = height - padTop - padBottom;

  const coords = values.map((v, i) => {
    const x = padX + (i / (values.length - 1)) * plotW;
    const y = padTop + plotH - ((v - min) / span) * plotH;
    return { x, y, v, lbl: labels[i] || '' };
  });

  const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const dots = coords.map((c, i) => `
    <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${i === coords.length - 1 ? 4.5 : 3}" fill="${accentColor}" />
    ${(i === 0 || i === coords.length - 1 || i === Math.floor(coords.length / 2))
      ? `<text x="${c.x.toFixed(1)}" y="${height - 5}" fill="#94a3b8" font-size="10" text-anchor="middle">${c.lbl}</text>`
      : ''}
  `).join('');

  return `
    <svg viewBox="0 0 ${w} ${height}" style="width:100%;height:${height}px;display:block;">
      <path d="${pathD}" fill="none" stroke="${accentColor}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
    </svg>
  `;
}

export function renderSleepStagesBar(stages) {
  const deep = stages?.deepMin || 0;
  const rem = stages?.remMin || 0;
  const light = stages?.lightMin || 0;
  const awake = stages?.awakeMin || 0;
  const total = Math.max(1, deep + rem + light + awake);

  const pDeep = (deep / total) * 100;
  const pRem = (rem / total) * 100;
  const pLight = (light / total) * 100;
  const pAwake = (awake / total) * 100;

  return `
    <div style="display:flex;height:14px;border-radius:8px;overflow:hidden;background:#0b1120;margin:10px 0;">
      <div style="width:${pDeep.toFixed(1)}%;background:#3b82f6;" title="Tiefschlaf"></div>
      <div style="width:${pRem.toFixed(1)}%;background:#a855f7;" title="REM"></div>
      <div style="width:${pLight.toFixed(1)}%;background:#38bdf8;" title="Leichtschlaf"></div>
      <div style="width:${pAwake.toFixed(1)}%;background:#f59e0b;" title="Wach"></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;font-size:11.5px;">
      <div><span style="color:#3b82f6;">●</span> Tief: <strong>${deep}m</strong></div>
      <div><span style="color:#a855f7;">●</span> REM: <strong>${rem}m</strong></div>
      <div><span style="color:#38bdf8;">●</span> Leicht: <strong>${light}m</strong></div>
      <div><span style="color:#f59e0b;">●</span> Wach: <strong>${awake}m</strong></div>
    </div>
  `;
}

// Synchronized 3-panel SVG Telemetry Scrubber (Heart Rate top, Watts middle, Elevation bottom)
export function renderTelemetryScrubberHTML(points) {
  if (!points || points.length < 2) {
    return '<p class="muted-small">Keine hochauflösenden Telemetrie-Punkte für diese Einheit gespeichert.</p>';
  }

  const hrVals = points.map((p) => p.hr).filter((v) => v != null);
  const wattVals = points.map((p) => p.watts).filter((v) => v != null);
  const elevVals = points.map((p) => p.elevation).filter((v) => v != null);

  const avgHr = hrVals.length ? Math.round(hrVals.reduce((a, b) => a + b, 0) / hrVals.length) : 0;
  const avgWatts = wattVals.length ? Math.round(wattVals.reduce((a, b) => a + b, 0) / wattVals.length) : 0;

  const maxHrIdx = points.reduce((best, p, i) => ((p.hr || 0) > (points[best].hr || 0) ? i : best), 0);
  const maxWattIdx = points.reduce((best, p, i) => ((p.watts || 0) > (points[best].watts || 0) ? i : best), 0);
  const maxElevIdx = points.reduce((best, p, i) => ((p.elevation || -9999) > (points[best].elevation || -9999) ? i : best), 0);

  const buildLayerSVG = (key, color, avgVal, label, unit, fillArea = false) => {
    const vals = points.map((p) => p[key]).filter((v) => v != null);
    if (vals.length < 2) return '';
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(1, max - min);
    const w = 360;
    const h = 76;
    const padX = 6;
    const padY = 10;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    const coords = points.map((p, i) => {
      const val = p[key] != null ? p[key] : min;
      const x = padX + (i / (points.length - 1)) * plotW;
      const y = padY + plotH - ((val - min) / span) * plotH;
      return { x, y };
    });

    const d = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
    const areaD = `${d} L ${coords[coords.length - 1].x.toFixed(1)} ${h - padY} L ${coords[0].x.toFixed(1)} ${h - padY} Z`;
    const avgY = avgVal ? (padY + plotH - ((avgVal - min) / span) * plotH).toFixed(1) : null;

    return `
      <div style="margin-bottom:8px;background:#0b1120;border:1px solid #1e293b;border-radius:10px;padding:6px 8px;">
        <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;">
          <strong style="color:${color};">${label}</strong>
          <span style="color:#94a3b8;">${avgVal ? `Ø ${avgVal} ${unit} · ` : ''}Max ${Math.round(max)} ${unit}</span>
        </div>
        <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:${h}px;display:block;">
          ${fillArea ? `<path d="${areaD}" fill="${color}" opacity="0.18" />` : ''}
          ${avgY ? `<line x1="${padX}" y1="${avgY}" x2="${w - padX}" y2="${avgY}" stroke="${color}" stroke-dasharray="3 3" stroke-width="1" opacity="0.6" />` : ''}
          <path d="${d}" fill="none" stroke="${color}" stroke-width="2" />
          <line class="scrubber-cursor-${key}" x1="${coords[0].x.toFixed(1)}" y1="2" x2="${coords[0].x.toFixed(1)}" y2="${h - 2}" stroke="#f8fafc" stroke-width="1.5" />
          <circle class="scrubber-dot-${key}" cx="${coords[0].x.toFixed(1)}" cy="${coords[0].y.toFixed(1)}" r="4" fill="#f8fafc" stroke="${color}" stroke-width="2" />
        </svg>
      </div>
    `;
  };

  return `
    <div id="telemetry-widget" data-max-hr="${maxHrIdx}" data-max-watt="${maxWattIdx}" data-max-elev="${maxElevIdx}">
      <div class="scrubber-readout">
        <div><span>Zeit</span><strong id="scrub-time">00:00</strong></div>
        <div><span>Herzfrequenz</span><strong id="scrub-hr" style="color:#ef4444;">-- bpm</strong></div>
        <div><span>Leistung</span><strong id="scrub-watts" style="color:#f59e0b;">-- W</strong></div>
        <div><span>Höhe</span><strong id="scrub-elev" style="color:#22c55e;">-- m</strong></div>
      </div>

      ${buildLayerSVG('hr', '#ef4444', avgHr, '1. Herzfrequenz (bpm)', 'bpm', false)}
      ${buildLayerSVG('watts', '#f59e0b', avgWatts, '2. Leistung (Watt)', 'W', false)}
      ${buildLayerSVG('elevation', '#22c55e', null, '3. Höhenprofil (m)', 'm', true)}

      <input type="range" id="telemetry-range-slider" class="telemetry-scrubber" min="0" max="${points.length - 1}" value="0" />
      <div style="display:flex;gap:6px;justify-content:space-between;margin-top:4px;">
        <button type="button" class="btn btn-xs btn-secondary" data-jump-idx="${maxHrIdx}">Max HF</button>
        <button type="button" class="btn btn-xs btn-secondary" data-jump-idx="${maxWattIdx}">Max Watt</button>
        <button type="button" class="btn btn-xs btn-secondary" data-jump-idx="${maxElevIdx}">Gipfel</button>
      </div>
    </div>
  `;
}
