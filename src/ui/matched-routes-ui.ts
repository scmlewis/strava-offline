import type { Activity, Units } from '../data/types';
import { computeMatchedRoutes, type MatchedRouteCluster } from '../data/matched-routes';
import { icon } from '../icons';
import { esc } from '../utils';
import { getSpatialAtlas } from './spatial-atlas';

const KM_PER_MI = 1.60934;

function fmtDist(km: number, units: Units): string {
  const v = units.dist === 'mi' ? km / KM_PER_MI : km;
  return `${v.toFixed(1)} ${units.dist}`;
}

function fmtPace(secPerKm: number, units: Units): string {
  const s = units.pace === 'min/mi' ? secPerKm * KM_PER_MI : secPerKm;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  if (r === 60) return `${m + 1}:00`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function miniRouteSvg(route: [number, number][], W = 48, H = 34): string {
  const lats = route.map((p) => p[0]);
  const lons = route.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const cosLat = Math.max(0.2, Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180));
  const spanY = maxLat - minLat || 1e-6;
  const spanX = (maxLon - minLon) * cosLat || 1e-6;
  const pad = 4;
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const ox = (W - spanX * scale) / 2;
  const oy = (H - spanY * scale) / 2;
  const pts = route
    .map(([lat, lon]) => {
      const x = ox + (lon - minLon) * cosLat * scale;
      const y = oy + (maxLat - lat) * scale;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" class="mr-mini-svg" aria-hidden="true">
    <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function buildPaceSparkline(cluster: MatchedRouteCluster, units: Units): string {
  const pts = cluster.efforts;
  if (pts.length < 2) return '';
  const W = 380;
  const H = 82;
  const padX = 12;
  const padY = 12;
  const paces = pts.map((p) => p.paceSecPerKm);
  const minP = Math.min(...paces);
  const maxP = Math.max(...paces);
  const span = Math.max(12, maxP - minP);

  // Note: faster pace (lower sec/km) sits HIGHER on the visual chart!
  const yOf = (sec: number) => padY + ((sec - minP) / span) * (H - 2 * padY);
  const xOf = (i: number) => padX + (i / (pts.length - 1)) * (W - 2 * padX);

  const linePts = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.paceSecPerKm).toFixed(1)}`).join(' ');
  const areaPts = `${xOf(0).toFixed(1)},${H - padY} ${linePts} ${xOf(pts.length - 1).toFixed(1)},${H - padY}`;

  const dots = pts
    .map((p, i) => {
      const cx = xOf(i).toFixed(1);
      const cy = yOf(p.paceSecPerKm).toFixed(1);
      if (p.isPr) {
        return `<circle cx="${cx}" cy="${cy}" r="4.8" fill="#fbbf24" stroke="var(--surface-container-low)" stroke-width="1.5"><title>PR: ${p.date} · ${fmtPace(p.paceSecPerKm, units)} ${units.pace}</title></circle>`;
      }
      return `<circle cx="${cx}" cy="${cy}" r="3" fill="var(--accent)"><title>${p.date} · ${fmtPace(p.paceSecPerKm, units)} ${units.pace}</title></circle>`;
    })
    .join('');

  return `
    <div class="mr-spark-box">
      <div class="mr-spark-head">
        <span>Course Pace Progression (higher = faster)</span>
        <span>${pts[0].date} → ${pts[pts.length - 1].date}</span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" class="mr-spark-svg" preserveAspectRatio="none">
        <polygon points="${areaPts}" fill="var(--accent)" fill-opacity="0.1"/>
        <polyline points="${linePts}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>
    </div>`;
}

/**
 * Renders the offline Matched Routes (Personal Segments) interactive explorer card.
 */
export function renderMatchedRoutesCard(
  acts: Activity[],
  units: Units,
  onOpenActivity: (id: string) => void,
): HTMLElement {
  const clusters = computeMatchedRoutes(acts);
  const el = document.createElement('div');
  el.className = 'chart-wrap matched-routes-card';
  el.dataset.testid = 'matched-routes-card';

  if (clusters.length === 0) {
    el.innerHTML = `
      <div class="chart-head">
        <h3 class="has-ico"><span class="sec-ico">${icon('layers', 15)}</span>Matched Routes (Personal Segments)</h3>
      </div>
      <div class="chart-empty">
        ${icon('compass', 22)}
        <span>Log at least 2 GPS runs along the same corridor to unlock automatic course PRs and pace progression.</span>
      </div>`;
    return el;
  }

  const byId = new Map(acts.map((a) => [a.id, a]));
  let selectedIdx = 0;

  const renderBody = () => {
    const cur = clusters[selectedIdx];
    const prEffort = cur.efforts.find((e) => e.isPr) ?? cur.efforts[0];
    const deltaUnitSec = Math.round(
      units.pace === 'min/mi' ? cur.trendDeltaSec * KM_PER_MI : cur.trendDeltaSec,
    );
    const improved = deltaUnitSec <= 0;
    const trendLabel =
      deltaUnitSec === 0
        ? 'Steady pace'
        : `${deltaUnitSec < 0 ? '−' : '+'}${Math.abs(deltaUnitSec)}s/${units.dist} vs first`;

    const listHtml = clusters
      .map(
        (c, i) => `
        <button type="button" class="mr-corridor-btn${i === selectedIdx ? ' active' : ''}" data-mr-idx="${i}" data-testid="mr-corridor-${i}">
          <span class="mr-mini-wrap">${miniRouteSvg(c.representativeRoute)}</span>
          <span class="mr-corridor-info">
            <strong class="mr-corridor-name">${esc(c.name)}</strong>
            <span class="mr-corridor-sub">${fmtDist(c.avgDistKm, units)} · PR ${fmtPace(c.bestPaceSecPerKm, units)}</span>
          </span>
          <span class="mr-count-pill">${c.effortCount}×</span>
        </button>`,
      )
      .join('');

    const effortsHtml = cur.efforts
      .slice()
      .reverse()
      .map(
        (e) => `
        <button type="button" class="mr-effort-row${e.isPr ? ' is-pr' : ''}" data-mr-act="${esc(e.id)}">
          <span class="mr-eff-date">${esc(e.date)}</span>
          <span class="mr-eff-pace">
            ${e.isPr ? `<span class="mr-pr-tag">${icon('trophy', 11)} PR</span>` : ''}
            <strong>${fmtPace(e.paceSecPerKm, units)}</strong> <small>${units.pace}</small>
          </span>
          <span class="mr-eff-hr">${e.avgHr != null ? `${e.avgHr} bpm` : '—'}</span>
          <span class="mr-eff-ef">${e.ef != null ? `EF ${e.ef.toFixed(2)}` : '—'}</span>
        </button>`,
      )
      .join('');

    el.innerHTML = `
      <div class="chart-head">
        <h3 class="has-ico"><span class="sec-ico">${icon('layers', 15)}</span>Matched Routes (Personal Segments)</h3>
        <span class="kpi-badge kpi-badge-ok">${clusters.length} detected ${clusters.length === 1 ? 'corridor' : 'corridors'}</span>
      </div>

      <div class="mr-grid">
        <div class="mr-list" role="listbox" aria-label="Detected route corridors">
          ${listHtml}
        </div>

        <div class="mr-detail" data-testid="mr-detail">
          <div class="mr-detail-head">
            <div>
              <h4 class="mr-detail-title">${esc(cur.name)}</h4>
              <div class="mr-detail-sub">${cur.effortCount} matched efforts · Avg ${fmtDist(cur.avgDistKm, units)}</div>
            </div>
            <span class="kpi-badge kpi-badge-${improved ? 'ok' : 'warn'}">${esc(trendLabel)}</span>
          </div>

          <div class="mr-stats-strip">
            <div class="mr-stat">
              <span>Course PR</span>
              <strong class="mr-stat-pr">${fmtPace(cur.bestPaceSecPerKm, units)} <small>${units.pace}</small></strong>
              <small>${esc(prEffort.date)}</small>
            </div>
            <div class="mr-stat">
              <span>Average Pace</span>
              <strong>${fmtPace(cur.avgPaceSecPerKm, units)} <small>${units.pace}</small></strong>
              <small>${cur.avgHr != null ? `Avg ${cur.avgHr} bpm` : 'No HR'}</small>
            </div>
            <div class="mr-stat">
              <span>Best Efficiency</span>
              <strong>${cur.bestEf != null ? cur.bestEf.toFixed(2) : '—'}</strong>
              <small>m/min/bpm</small>
            </div>
          </div>

          ${buildPaceSparkline(cur, units)}

          <div class="mr-efforts-list">
            ${effortsHtml}
          </div>
        </div>
      </div>`;

    el.querySelectorAll<HTMLButtonElement>('[data-mr-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.mrIdx);
      btn.addEventListener('click', () => {
        selectedIdx = idx;
        renderBody();
        const latestAct = byId.get(clusters[idx].efforts[clusters[idx].efforts.length - 1].id);
        if (latestAct) getSpatialAtlas().focusActivity(latestAct);
      });
      btn.addEventListener('mouseenter', () => {
        const latestAct = byId.get(clusters[idx].efforts[clusters[idx].efforts.length - 1].id);
        if (latestAct) getSpatialAtlas().focusActivity(latestAct);
      });
    });

    el.querySelector('.mr-list')?.addEventListener('mouseleave', () => {
      getSpatialAtlas().focusActivity(null);
    });

    el.querySelectorAll<HTMLButtonElement>('[data-mr-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mrAct) onOpenActivity(btn.dataset.mrAct);
      });
    });
  };

  renderBody();
  return el;
}
