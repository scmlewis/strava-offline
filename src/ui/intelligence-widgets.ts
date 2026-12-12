import type { AcwrResult, AcwrZone } from '../data/analyze';
import type { Units } from '../data/types';
import { icon } from '../icons';
import { esc } from '../utils';

const KM_PER_MI = 1.60934;

function fmtDist(km: number, units: Units): string {
  const v = units.dist === 'mi' ? km / KM_PER_MI : km;
  return `${v.toFixed(1)} ${units.dist}`;
}

/** Maps an ACWR value (0..2.0+) to a clamped percentage (2..98%) along the 4-zone guardrail bar. */
export function acwrMarkerPct(acwr: number): number {
  return Math.max(2, Math.min(98, (acwr / 2.0) * 100));
}

function zoneTone(zone: AcwrZone): 'ok' | 'warn' | 'danger' | 'neutral' {
  if (zone === 'optimal') return 'ok';
  if (zone === 'caution') return 'warn';
  if (zone === 'danger') return 'danger';
  return 'neutral';
}

function zoneColor(zone: AcwrZone): string {
  if (zone === 'optimal') return 'var(--accent)';
  if (zone === 'caution') return 'var(--warn)';
  if (zone === 'danger') return 'var(--danger)';
  if (zone === 'undertraining') return '#38bdf8';
  return 'var(--muted)';
}

function buildSparklineSvg(series: Array<{ date: string; acwr: number }>, strokeColor: string): string {
  const recent = series.slice(-42);
  if (recent.length < 3) return '';
  const W = 280;
  const H = 48;
  const padX = 4;
  const padY = 5;
  const maxY = Math.max(1.8, ...recent.map((p) => p.acwr));
  const yOf = (v: number) => padY + (1 - Math.min(maxY, Math.max(0, v)) / maxY) * (H - 2 * padY);

  const sweetTop = yOf(1.3);
  const sweetBot = yOf(0.8);
  const sweetH = Math.max(2, sweetBot - sweetTop);

  const pts = recent
    .map((p, i) => {
      const x = padX + (i / (recent.length - 1)) * (W - 2 * padX);
      const y = yOf(p.acwr);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const last = recent[recent.length - 1];
  const lastX = W - padX;
  const lastY = yOf(last.acwr);

  return `
    <div class="acwr-spark-wrap">
      <div class="acwr-spark-head">
        <span>Last ${recent.length}d Ratio Trend</span>
        <span>Sweet spot 0.80–1.30</span>
      </div>
      <svg class="acwr-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="${sweetTop.toFixed(1)}" width="${W}" height="${sweetH.toFixed(1)}" fill="var(--accent)" fill-opacity="0.11" rx="2"/>
        <line x1="0" y1="${yOf(1.5).toFixed(1)}" x2="${W}" y2="${yOf(1.5).toFixed(1)}" stroke="var(--danger)" stroke-opacity="0.32" stroke-dasharray="3 3" stroke-width="1"/>
        <polyline points="${pts}" fill="none" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3.2" fill="${strokeColor}"/>
      </svg>
    </div>`;
}

/**
 * Renders the ACWR Injury-Risk Guardrail & Weekly Volume Ramp Rate card.
 */
export function renderAcwrCard(res: AcwrResult, units: Units): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chart-wrap acwr-card';
  el.dataset.testid = 'acwr-card';

  const tone = zoneTone(res.zone);
  const accent = zoneColor(res.zone);
  const ratioText = res.acwr != null ? res.acwr.toFixed(2) : '—';
  const markerHtml =
    res.acwr != null
      ? `<div class="acwr-marker" style="left:${acwrMarkerPct(res.acwr).toFixed(1)}%;--marker-color:${accent}" title="Current ACWR: ${ratioText}"></div>`
      : '';

  let rampBadgeHtml = `<span class="kpi-badge kpi-badge-neutral">No prior week</span>`;
  let rampSub = `Last week: ${fmtDist(res.lastWeekKm, units)}`;
  if (res.rampPct != null) {
    const sign = res.rampPct > 0 ? '+' : '';
    const rTone =
      res.rampStatus === 'spike' ? 'danger' : res.rampStatus === 'caution' ? 'warn' : 'ok';
    const rText =
      res.rampStatus === 'spike'
        ? `${sign}${res.rampPct}% Spike`
        : res.rampStatus === 'caution'
          ? `${sign}${res.rampPct}% Caution`
          : `${sign}${res.rampPct}% Safe`;
    rampBadgeHtml = `<span class="kpi-badge kpi-badge-${rTone}">${esc(rText)}</span>`;
    rampSub = `${fmtDist(res.prevWeekKm, units)} → ${fmtDist(res.lastWeekKm, units)}`;
  }

  el.innerHTML = `
    <div class="chart-head">
      <h3 class="has-ico"><span class="sec-ico">${icon('shield', 15)}</span>Injury-Risk Guardrail (ACWR)</h3>
      <span class="kpi-badge kpi-badge-${tone}" data-testid="acwr-zone-badge">${esc(res.label)}</span>
    </div>

    <div class="acwr-hero-row">
      <div class="acwr-main-stat">
        <div class="acwr-num" style="color:${accent}" data-testid="acwr-value">${ratioText}</div>
        <div class="acwr-sub-pills">
          <span class="acwr-pill">ATL <strong>${res.atl.toFixed(1)}</strong></span>
          <span class="acwr-pill">CTL <strong>${res.ctl.toFixed(1)}</strong></span>
        </div>
      </div>

      <div class="acwr-ramp-box" data-testid="acwr-ramp">
        <div class="acwr-ramp-k">Weekly Volume Ramp</div>
        <div class="acwr-ramp-v">${rampBadgeHtml}</div>
        <div class="acwr-ramp-sub">${esc(rampSub)}</div>
      </div>
    </div>

    <div class="acwr-meter">
      <div class="acwr-bar" role="img" aria-label="ACWR risk scale from 0.0 to 2.0, current value ${ratioText}">
        <div class="acwr-seg acwr-seg-low" style="width:40%" title="Low Load (<0.80)"></div>
        <div class="acwr-seg acwr-seg-opt" style="width:25%" title="Sweet Spot (0.80–1.30)"></div>
        <div class="acwr-seg acwr-seg-warn" style="width:10%" title="Elevated Ramp (1.30–1.50)"></div>
        <div class="acwr-seg acwr-seg-danger" style="width:25%" title="High Spike Risk (>1.50)"></div>
        ${markerHtml}
      </div>
      <div class="acwr-scale">
        <span style="left:0%">0.0</span>
        <span style="left:40%">0.8</span>
        <span style="left:65%">1.3</span>
        <span style="left:75%">1.5</span>
        <span style="left:100%">2.0+</span>
      </div>
    </div>

    ${buildSparklineSvg(res.series, accent)}

    <p class="acwr-tip">${icon('info', 13)}<span>${esc(res.tip)}</span></p>
  `;

  return el;
}
