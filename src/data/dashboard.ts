import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import type { Activity, Units, Goals, Preferences } from './types';
import { loadZones, zoneBpm, zoneForHr, type ZonesConfig } from './zones';
import { icon, type IconName } from '../icons';
import { t } from '../i18n';
import {
  computeSummary,
  computeWeeklyVolume,
  computeDailyVolume,
  computeEasy,
  computeZoneDistribution,
  computePaceTrend,
  computeLoad,
  computePRs,
  computeRiegel,
  computeVO2max,
  computeClimbScore,
  computeStreaks,
  computeYoYCumulative,
  computeAerobicEfficiency,
  computeACWR,
  activityTSS,
  secondsInZone,
  histogramSeconds,
} from './analyze';
import { esc, toLocalDate, todayLocal } from '../utils';
import { card, heroCard } from '../ui/cards.ts';
import { chartLegendHtml, tooltipPlugin, type TooltipPluginOpts } from '../ui/chart-tooltip.ts';
import { renderFormGauge, renderTrackGoalCard } from '../ui/running-widgets.ts';
import { renderAcwrCard } from '../ui/intelligence-widgets.ts';
import { getSpatialAtlas } from '../ui/spatial-atlas.ts';
import { renderRaceSimulator } from '../ui/race-simulator.ts';
import { createRoutePlayer, type RoutePlayerHandle } from '../ui/route-player.ts';
import { createSyncedSplitsPanel } from '../ui/route-splits.ts';
import { renderMatchedRoutesCard } from '../ui/matched-routes-ui.ts';
import { downloadRunCardPng, formatCadence } from '../ui/run-card-export.ts';
import { destroyHeatmap, renderHeatmapTab } from '../ui/heatmap-view.ts';
import { showToast } from '../toast.ts';
import { coachNote } from './coach.ts';

let plots: uPlot[] = [];
let currentCfg: ZonesConfig = loadZones();
let units: Units = { dist: 'km', pace: 'min/km' };
let goals: Goals = { weeklyKm: null, easyPct: 80, riegelExp: 1.06, easyZones: 2 };
let prefs: Preferences = { weekStart: 'sun' };
let lastActs: Activity[] = [];

// ResizeObserver keeps each uPlot sized to its (responsive) container column,
// so charts never overflow a narrow grid cell or stay too wide on resize.
const chartRO = new ResizeObserver((entries) => {
  for (const e of entries) {
    const host = e.target as HTMLElement;
    const plot = plots.find(
      (p) =>
        p.root?.parentElement === host || (p as unknown as { _host?: HTMLElement })._host === host,
    );
    if (!plot) continue;
    const w = Math.max(220, Math.floor(host.clientWidth));
    if (w > 0 && w !== plot.width) plot.setSize({ width: w, height: plot.height });
  }
});

function makeChart(host: HTMLElement, opts: uPlot.Options, data: uPlot.AlignedData): uPlot {
  const plot = new uPlot(opts, data, host);
  (plot as unknown as { _host?: HTMLElement })._host = host;
  chartRO.observe(host);
  plots.push(plot);
  requestAnimationFrame(() => {
    const w = Math.max(220, Math.floor(host.clientWidth));
    if (w > 0 && w !== plot.width) plot.setSize({ width: w, height: plot.height });
  });
  return plot;
}

const ZONE_COLORS = ['#7a8299', '#34d399', '#fbbf24', '#fb923c', '#f87171'];
export type TabId = 'overview' | 'heatmap' | 'volume' | 'load' | 'zones' | 'perf' | 'log';

export interface DashCtx {
  tab: TabId;
  sortKey: string;
  sortDir: 'asc' | 'desc';
  search: string;
  page: number;
}

// ---- Theme-aware CSS token helper ----
function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

// ---- Unit-aware formatters ----
const KM_PER_MI = 1.60934;
function toDist(km: number | null): number | null {
  if (km == null) return null;
  return units.dist === 'mi' ? km / KM_PER_MI : km;
}
function fmtDistance(km: number | null): string {
  const v = toDist(km);
  if (v == null) return '—';
  const unit = units.dist === 'mi' ? ' mi' : ' km';
  return `${v.toFixed(1)}${unit}`;
}
function fmtPaceMin(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = units.pace === 'min/mi' ? sec * KM_PER_MI : sec;
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  if (r === 60) return `${m + 1}:00`;
  return `${m}:${r.toString().padStart(2, '0')}`;
}
function fmtPaceMinFloat(minPerKm: number): string {
  const minPerUnit = units.pace === 'min/mi' ? minPerKm * KM_PER_MI : minPerKm;
  return `${fmtPaceMin(minPerUnit * 60)} ${units.pace}`;
}
function fmtHours(h: number): string {
  const totalMin = Math.round(h * 60);
  if (totalMin < 60) return `${totalMin} min`;
  const mins = totalMin % 60;
  const totalH = Math.floor(totalMin / 60);
  const hours = totalH % 24;
  const totalDays = Math.floor(totalH / 24);
  const days = totalDays % 7;
  const weeks = Math.floor(totalDays / 7);
  const parts: string[] = [];
  if (weeks) parts.push(`${weeks}w`);
  if (days) parts.push(`${days}d`);
  if (hours && parts.length < 2) parts.push(`${hours}h`);
  if (mins && parts.length < 2) parts.push(`${mins}m`);
  return parts.join(' ');
}
function fmtElev(m: number | null): string {
  if (m == null) return '—';
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}
function fmtTSS(tss: number | null): string {
  return tss == null ? '—' : tss.toFixed(0);
}
function fmtIsoWeek(tsMs: number): string {
  const d = new Date(tsMs);
  const onejan = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - onejan.getTime()) / 86400000 + onejan.getUTCDay() + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}
function fmtShortDate(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
}

// ---- Shared building blocks ----

function plotOpts(
  series: uPlot.Series[],
  height = 220,
  yValues?: number[],
  tooltip?: TooltipPluginOpts,
): uPlot.Options {
  let yScale: uPlot.Scale | undefined;
  if (yValues && yValues.length) {
    const lo = Math.min(...yValues);
    const hi = Math.max(...yValues);
    const dataLo = Math.min(0, lo);
    const dataHi = hi <= 0 ? Math.max(hi, 10) : hi;
    const span = dataHi - dataLo;
    const pad = span * 0.08 || Math.max(2, dataHi * 0.1);
    const minSpan = Math.max(10, dataHi * 0.25);
    let top = dataHi + pad;
    if (top - dataLo < minSpan) top = dataLo + minSpan;
    yScale = { range: [Math.floor(dataLo), Math.ceil(top)] };
  }
  const grid = cssVar('--chart-grid', 'rgba(226,234,248,0.06)');
  const tick = cssVar('--chart-tick', 'rgba(226,234,248,0.1)');
  const axis = cssVar('--chart-axis', '#7d8ba1');

  return {
    width: 320,
    height,
    scales: { x: { time: true }, ...(yScale ? { y: yScale } : {}) },
    series,
    axes: [
      {
        stroke: axis,
        grid: { stroke: grid, width: 1 },
        ticks: { stroke: tick },
      },
      {
        stroke: axis,
        grid: { stroke: grid, width: 1 },
        ticks: { stroke: tick },
      },
    ],
    legend: { show: false },
    cursor: {
      drag: { x: false, y: false },
      focus: { prox: 24 },
    },
    plugins: tooltip ? [tooltipPlugin(tooltip)] : [],
  };
}

function sportIcon(type: string | null | undefined): IconName {
  if (/run/i.test(type || '')) return 'runner';
  if (/ride|bike|cycl/i.test(type || '')) return 'bike';
  return 'activity';
}

function sportChipHtml(type: string | null | undefined): string {
  const label = type || 'Activity';
  const isRun = /run/i.test(label);
  return `<span class="type-chip${isRun ? ' type-chip-run' : ''}">${icon(sportIcon(label), 12)}<span>${esc(label)}</span></span>`;
}

function section(title: string, rightHtml = '', iconName?: IconName): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chart-wrap';
  const titleInner = iconName
    ? `<span class="sec-ico">${icon(iconName, 15)}</span><span>${esc(title)}</span>`
    : esc(title);
  const hCls = iconName ? ' class="has-ico"' : '';
  if (rightHtml) {
    const head = document.createElement('div');
    head.className = 'chart-head';
    head.innerHTML = `<h3${hCls}>${titleInner}</h3>${rightHtml}`;
    el.appendChild(head);
  } else {
    const h = document.createElement('h3');
    if (iconName) h.className = 'has-ico';
    h.innerHTML = titleInner;
    el.appendChild(h);
  }
  return el;
}

function emptyChartBox(title: string, message: string, iconName: IconName = 'activity'): HTMLElement {
  const el = section(title, '', iconName);
  el.innerHTML += `<div class="chart-empty">${icon(iconName, 22)}<span>${esc(message)}</span></div>`;
  return el;
}

function wrapPair(a: HTMLElement | null, b: HTMLElement | null): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'grid-2';
  if (a) wrap.appendChild(a);
  if (b) wrap.appendChild(b);
  return wrap;
}

// ---- Per-tab renderers ----

function renderCoachNote(acts: Activity[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'chart-wrap coach-note';
  const out = coachNote(acts, currentCfg, goals, units);
  const load = computeLoad(acts, currentCfg, todayLocal());
  const tsb = load.length ? load[load.length - 1].tsb : null;

  let badgeHtml = '';
  if (tsb != null) {
    const formLabel =
      tsb > 5 ? t('form_fresh') : tsb < -10 ? t('form_fatigued') : t('form_optimal');
    const tone = tsb < -10 ? 'danger' : tsb > 5 ? 'ok' : 'neutral';
    badgeHtml = `<span class="kpi-badge kpi-badge-${tone}">${icon('zap', 11)} ${esc(formLabel)} · TSB ${tsb.toFixed(0)}</span>`;
  }

  const artSvg = `<svg class="coach-art" viewBox="0 0 420 130" fill="none" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
    <path d="M20 112 L88 86 L142 98 L205 56 L262 72 L328 32 L385 48 L420 26 L420 130 L20 130 Z" fill="var(--accent)" fill-opacity="0.06"/>
    <path d="M20 112 L88 86 L142 98 L205 56 L262 72 L328 32 L385 48 L420 26" stroke="var(--accent)" stroke-width="1.6" stroke-opacity="0.32" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="328" cy="32" r="3.5" fill="var(--accent)" fill-opacity="0.65"/>
    <circle cx="205" cy="56" r="2.5" fill="#fbbf24" fill-opacity="0.6"/>
  </svg>`;

  if ('empty' in out) {
    el.innerHTML = `${artSvg}<div class="coach-inner"><div class="coach-note-head"><p class="coach-kicker">${icon('sparkles', 13)} COACH'S NOTE</p></div>
      <h3 class="coach-headline">Too early to read.</h3>
      <p class="coach-body">${esc(out.empty)}</p></div>`;
    return el;
  }
  el.innerHTML = `${artSvg}<div class="coach-inner"><div class="coach-note-head">
      <p class="coach-kicker">${icon('sparkles', 13)} WEEK ${out.week} · COACH'S NOTE</p>
      ${badgeHtml}
    </div>
    <h3 class="coach-headline">${esc(out.headline)}</h3>
    <p class="coach-body">${esc(out.body)}</p>
    ${out.focus ? `<p class="coach-focus">${icon('target', 14)} Focus: ${esc(out.focus)}</p>` : ''}
    ${out.secondary ? `<p class="coach-secondary">${esc(out.secondary)}</p>` : ''}</div>`;
  return el;
}

function renderOverview(acts: Activity[]): HTMLElement {
  const frag = document.createElement('div');
  frag.className = 'stack';
  frag.appendChild(renderCoachNote(acts));
  frag.appendChild(renderCards(acts));

  // Athletic Telemetry Row: Form Readiness Arc Gauge + Weekly 400m Track & Streaks
  const load = computeLoad(acts, currentCfg, todayLocal());
  const latestLoad = load.length ? load[load.length - 1] : null;
  const vol = computeWeeklyVolume(acts);
  const lastWeekKm = vol.length ? vol[vol.length - 1].distanceKm : 0;

  const metaRow = document.createElement('div');
  metaRow.className = 'overview-meta-row';
  metaRow.appendChild(
    renderFormGauge(
      latestLoad ? latestLoad.tsb : null,
      latestLoad ? latestLoad.ctl : 0,
      latestLoad ? latestLoad.atl : 0,
    ),
  );
  const rightCol = document.createElement('div');
  rightCol.className = 'stack';
  rightCol.appendChild(renderTrackGoalCard(lastWeekKm, goals.weeklyKm, units));
  rightCol.appendChild(renderStreakBar(acts));
  metaRow.appendChild(rightCol);
  frag.appendChild(metaRow);

  frag.appendChild(renderHeatmap(acts));
  frag.appendChild(wrapPair(renderWeekly(acts), renderLoad(acts)));
  return frag;
}

function renderCards(acts: Activity[]): HTMLElement {
  const s = computeSummary(acts);
  const easy = computeEasy(acts, currentCfg, goals.easyZones);
  const load = computeLoad(acts, currentCfg, todayLocal());
  const tsb = load.length ? load[load.length - 1].tsb : null;
  const ctl = load.length ? load[load.length - 1].ctl : 0;
  const emerald = cssVar('--chart-ctl', '#34d399');
  const warn = cssVar('--warn', '#fbbf24');
  const danger = cssVar('--danger', '#f87171');

  const primaryCards: string[] = [
    heroCard({
      label: t('card_total_dist'),
      value: fmtDistance(s.totalDistanceKm),
      sub: s.avgDistanceKm ? `${t('card_avg')} ${fmtDistance(s.avgDistanceKm)} / activity` : undefined,
      accent: emerald,
      iconName: 'footprints',
    }),
  ];

  if (tsb != null) {
    const formLabel =
      tsb > 5 ? t('form_fresh') : tsb < -10 ? t('form_fatigued') : t('form_optimal');
    const tone = tsb < -10 ? 'danger' : tsb > 5 ? 'ok' : 'neutral';
    primaryCards.push(
      heroCard({
        label: t('card_form'),
        value: tsb > 0 ? `+${tsb.toFixed(0)}` : tsb.toFixed(0),
        sub: `${t('card_ctl')} ${ctl.toFixed(0)} · Fitness index`,
        accent: tsb < -10 ? danger : emerald,
        iconName: 'gauge',
        badge: { text: formLabel, tone },
      }),
    );
  } else {
    primaryCards.push(
      heroCard({
        label: t('card_form'),
        value: '—',
        sub: 'Needs HR or distance data',
        iconName: 'gauge',
      }),
    );
  }

  if (easy.pct != null) {
    const ok = easy.pct >= goals.easyPct * 0.9;
    primaryCards.push(
      heroCard({
        label: t('card_easy_pct'),
        value: `${easy.pct.toFixed(0)}%`,
        sub: `Target ${goals.easyPct}% · ${easy.basis === 'histogram' ? t('basis_histogram') : t('basis_avg')}`,
        accent: ok ? emerald : warn,
        iconName: 'heart',
        badge: { text: ok ? t('goal_met') : t('goal_unmet'), tone: ok ? 'ok' : 'warn' },
        progressPct: easy.pct,
      }),
    );
  } else {
    primaryCards.push(
      heroCard({
        label: t('card_easy_pct'),
        value: '—',
        sub: 'Import activities with HR',
        iconName: 'heart',
      }),
    );
  }

  primaryCards.push(
    heroCard({
      label: t('card_moving_time'),
      value: fmtHours(s.totalMovingHours),
      sub: `${s.count} logged ${s.count === 1 ? 'session' : 'sessions'}`,
      iconName: 'clock',
    }),
  );

  const secondaryCards: string[] = [
    card(t('card_activities'), String(s.count), undefined, emerald, true, 'runner'),
    card(
      t('card_total_elev'),
      s.totalElevM ? fmtElev(s.totalElevM) : '—',
      undefined,
      warn,
      true,
      'mountain',
    ),
  ];

  if (s.firstDate && s.lastDate) {
    const fmtShort = (d: string) => {
      const dt = new Date(d + 'T00:00:00');
      return `${dt.toLocaleString('en', { month: 'short' })} ${dt.getFullYear()}`;
    };
    secondaryCards.push(
      card(
        t('card_date_range'),
        `${fmtShort(s.firstDate)} → ${fmtShort(s.lastDate)}`,
        undefined,
        undefined,
        true,
        'calendar',
      ),
    );
  }

  const wrap = document.createElement('div');
  wrap.className = 'stack';
  wrap.innerHTML = `
    <div class="kpi-primary-grid">${primaryCards.join('')}</div>
    <div class="kpi-secondary-grid">${secondaryCards.join('')}</div>
  `;
  return wrap;
}

function renderHeatmap(acts: Activity[]): HTMLElement {
  const daily = computeDailyVolume(acts);
  const el = section(t('training_calendar'), '', 'calendar');
  if (daily.length === 0) {
    el.innerHTML += `<p class="hint">${t('import_to_show')}</p>`;
    return el;
  }
  const map = new Map(daily.map((d) => [d.date, d.distanceKm]));
  const start = new Date(daily[0].date + 'T00:00:00');
  const end = new Date(daily[daily.length - 1].date + 'T00:00:00');
  const totalDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
  const firstDow = prefs.weekStart === 'mon' ? (start.getDay() + 6) % 7 : start.getDay();
  const cellCount = firstDow + totalDays;
  const weekCols = Math.ceil(cellCount / 7);

  const kms = daily.map((d) => d.distanceKm).sort((a, b) => a - b);
  const q = (p: number) => kms[Math.min(kms.length - 1, Math.floor(p * kms.length))] || 0;
  const thresholds = [q(0.5), q(0.8), q(0.92), q(0.98)];
  const levelFor = (km: number): number => {
    if (km <= 0) return 0;
    if (km >= thresholds[3]) return 4;
    if (km >= thresholds[2]) return 3;
    if (km >= thresholds[1]) return 2;
    if (km >= thresholds[0]) return 1;
    return 1;
  };

  const byDate = new Map<string, Activity[]>();
  for (const a of acts) {
    if (!a.date) continue;
    const list = byDate.get(a.date) ?? [];
    list.push(a);
    byDate.set(a.date, list);
  }

  const grid = document.createElement('div');
  grid.className = 'heatmap';
  for (let i = 0; i < firstDow; i++) {
    const c = document.createElement('div');
    c.className = 'hm-cell empty';
    grid.appendChild(c);
  }
  for (let ms = start.getTime(); ms <= end.getTime(); ms += 86400000) {
    const key = toLocalDate(ms);
    const km = map.get(key) || 0;
    const dayActs = byDate.get(key) || [];
    const lvl = levelFor(km);
    const c = document.createElement('button');
    c.type = 'button';
    c.className = `hm-cell lvl-${lvl}${dayActs.length ? ' hm-clickable' : ''}`;
    const distLabel =
      dayActs.length > 0
        ? `${fmtDistance(km)} (${dayActs.length} ${dayActs.length === 1 ? 'activity' : 'activities'})`
        : 'Rest day';
    c.dataset.hmDate = key;
    c.dataset.info = `${key} · ${distLabel}`;
    c.title = `${key} · ${distLabel}`;
    c.setAttribute('aria-label', `${key}: ${distLabel}`);
    grid.appendChild(c);
  }

  // Month axis (14px cell + 3px gap = 17px stride) — clickable to filter to that month
  const STRIDE = 17;
  const months: Array<{ left: number; label: string; year: number; month: number }> = [];
  let lastMonth = -1;
  for (let w = 0; w < weekCols; w++) {
    const dayIdx = w * 7 - firstDow;
    const dt = new Date(start.getTime() + dayIdx * 86400000);
    if (dt < start) continue;
    const m = dt.getMonth();
    if (m !== lastMonth) {
      months.push({
        left: w * STRIDE,
        label: `${dt.toLocaleString('en', { month: 'short' })} ${String(dt.getFullYear()).slice(2)}`,
        year: dt.getFullYear(),
        month: m,
      });
      lastMonth = m;
    }
  }
  const axis = document.createElement('div');
  axis.className = 'hm-axis';
  axis.style.width = `${weekCols * STRIDE}px`;
  axis.innerHTML = months
    .map(
      (m) =>
        `<button type="button" class="hm-month hm-month-btn" style="left:${m.left}px" data-hm-year="${m.year}" data-hm-month="${m.month}" title="Filter to ${m.label}">${m.label}</button>`,
    )
    .join('');

  const weekdays = document.createElement('div');
  weekdays.className = 'hm-weekdays';
  weekdays.setAttribute('aria-hidden', 'true');
  const labels =
    prefs.weekStart === 'mon'
      ? ['Mon', '', 'Wed', '', 'Fri', '', '']
      : ['', 'Mon', '', 'Wed', '', 'Fri', ''];
  weekdays.innerHTML = labels.map((l) => `<span>${l}</span>`).join('');

  const wrap = document.createElement('div');
  wrap.className = 'hm-wrap';
  wrap.appendChild(axis);
  wrap.appendChild(grid);

  const outer = document.createElement('div');
  outer.className = 'hm-outer';
  outer.appendChild(weekdays);
  outer.appendChild(wrap);
  el.appendChild(outer);

  const inspector = document.createElement('div');
  inspector.className = 'hm-day-inspector';
  inspector.dataset.testid = 'hm-day-inspector';
  inspector.hidden = true;
  el.appendChild(inspector);

  const footer = document.createElement('div');
  footer.className = 'hm-footer';
  footer.innerHTML = `
    <span class="hm-hover-readout">Click any active day to inspect runs, or a month to filter</span>
    <div class="hm-legend">
      <span>${t('hm_less')}</span>
      <span class="hm-cell lvl-0"></span><span class="hm-cell lvl-1"></span><span class="hm-cell lvl-2"></span><span class="hm-cell lvl-3"></span><span class="hm-cell lvl-4"></span>
      <span>${t('hm_more')}</span>
      <span class="hm-info" title="${esc(t('hm_hint'))}">${icon('info', 14)}</span>
    </div>`;
  el.appendChild(footer);

  const readout = footer.querySelector<HTMLSpanElement>('.hm-hover-readout')!;
  grid.addEventListener('mouseover', (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('.hm-cell[data-info]');
    if (cell?.dataset.info) readout.textContent = cell.dataset.info;
  });
  grid.addEventListener('mouseleave', () => {
    readout.textContent = 'Click any active day to inspect runs, or a month to filter';
  });

  grid.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLButtonElement>('.hm-cell[data-hm-date]');
    if (!cell?.dataset.hmDate) return;
    const dateKey = cell.dataset.hmDate;
    const list = byDate.get(dateKey) || [];
    grid.querySelectorAll('.hm-cell.selected').forEach((n) => n.classList.remove('selected'));
    if (list.length === 0) {
      inspector.hidden = true;
      return;
    }
    cell.classList.add('selected');
    inspector.hidden = false;
    inspector.innerHTML = `
      <div class="hm-insp-head">
        <span class="hm-insp-date">${esc(dateKey)} · ${list.length} ${list.length === 1 ? 'activity' : 'activities'}</span>
        <button type="button" class="hm-insp-close" aria-label="Close day details">${icon('x', 13)}</button>
      </div>
      <div class="hm-insp-list">
        ${list
          .map((a) => {
            const pace =
              a.distanceKm && a.movingTimeMin
                ? `${fmtPaceMin((a.movingTimeMin * 60) / a.distanceKm)} ${units.pace}`
                : '—';
            return `<button type="button" class="hm-insp-item" data-open-act="${esc(a.id)}">
              ${sportChipHtml(a.type)}
              <span class="hm-insp-name">${esc(a.name || a.type || 'Activity')}</span>
              <span class="hm-insp-metrics">${fmtDistance(a.distanceKm)} · ${pace}${a.avgHr != null ? ` · ${Math.round(a.avgHr)} bpm` : ''}</span>
            </button>`;
          })
          .join('')}
      </div>`;
    inspector.querySelector('.hm-insp-close')?.addEventListener('click', () => {
      inspector.hidden = true;
      cell.classList.remove('selected');
    });
    inspector.querySelectorAll<HTMLButtonElement>('[data-open-act]').forEach((b) => {
      b.addEventListener('click', () => {
        if (b.dataset.openAct) openActivityDetail(b.dataset.openAct);
      });
      b.addEventListener('mouseenter', () => {
        const act = list.find((item) => item.id === b.dataset.openAct);
        if (act?.route && act.route.length > 1) getSpatialAtlas().focusActivity(act);
      });
    });
    inspector.addEventListener(
      'mouseleave',
      () => {
        getSpatialAtlas().focusActivity(null);
      },
      { once: true },
    );
  });

  axis.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.hm-month-btn');
    if (!btn) return;
    const year = Number(btn.dataset.hmYear);
    const month = Number(btn.dataset.hmMonth);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return;
    const from = `${year}-${String(month + 1).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month + 1, 0).getDate();
    const to = `${year}-${String(month + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    el.dispatchEvent(new CustomEvent('applymonthfilter', { detail: { from, to }, bubbles: true }));
  });

  // Scroll to the most recent weeks by default
  requestAnimationFrame(() => {
    wrap.scrollLeft = wrap.scrollWidth;
  });

  return el;
}

function renderWeekly(acts: Activity[]): HTMLElement {
  const vol = computeWeeklyVolume(acts);
  const title = t('weekly_volume', { n: vol.length, unit: units.dist });
  if (vol.length === 0) {
    return emptyChartBox(title, 'Import activities with distance to see weekly volume.');
  }
  const color = cssVar('--chart-ctl', '#34d399');
  const xs = vol.map((w) => new Date(w.week + 'T00:00:00Z').getTime());
  const ys = vol.map((w) => +(toDist(w.distanceKm) ?? 0).toFixed(1));
  const el = section(
    title,
    chartLegendHtml([{ label: `Distance (${units.dist})`, color }]),
    'trend-up',
  );
  const host = document.createElement('div');
  el.appendChild(host);
  const opts = plotOpts(
    [{}, { label: units.dist, stroke: color, width: 2.2, fill: 'rgba(52,211,153,0.13)' }],
    220,
    ys,
    {
      formatX: fmtIsoWeek,
      series: [{ label: 'Volume', color, format: (v) => `${v.toFixed(1)} ${units.dist}` }],
    },
  );
  (opts.axes![0] as uPlot.Axis).values = (_u, ts) => ts.map(fmtIsoWeek);
  makeChart(host, opts, [xs, ys]);
  return el;
}

const YOY_MONTH_STARTS = [1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const YOY_MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDoyLabel(doy: number): string {
  const dt = new Date(Date.UTC(2025, 0, Math.max(1, Math.min(365, Math.round(doy)))));
  return dt.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function renderYoYCumulative(acts: Activity[]): HTMLElement {
  const yoy = computeYoYCumulative(acts, todayLocal());
  const title = `Year-over-Year Cumulative (${units.dist})`;
  if (yoy.series.length === 0) {
    const empty = emptyChartBox(
      title,
      'Import activities with distance to compare cumulative yearly progress.',
      'trend-up',
    );
    empty.dataset.testid = 'yoy-chart';
    return empty;
  }

  const palette = [
    cssVar('--chart-ctl', '#34d399'),
    cssVar('--chart-atl', '#fb923c'),
    cssVar('--chart-tsb', '#a78bfa'),
    '#38bdf8',
  ];

  const legendItems = yoy.series.map((s, i) => ({
    label: String(s.year),
    color: palette[i % palette.length],
  }));

  const el = section(title, chartLegendHtml(legendItems), 'trend-up');
  el.classList.add('yoy-card');
  el.dataset.testid = 'yoy-chart';

  // Summary strip: Latest YTD, Delta vs prior year, Projected year-end
  const stats: string[] = [
    `<div class="yoy-stat">
      <span class="yoy-stat-k">${yoy.latestYear} YTD</span>
      <span class="yoy-stat-v">${fmtDistance(yoy.latestYtdKm)}</span>
    </div>`,
  ];

  if (yoy.prevYear != null && yoy.deltaKm != null) {
    const ahead = yoy.deltaKm >= 0;
    const sign = ahead ? '+' : '−';
    const absDist = fmtDistance(Math.abs(yoy.deltaKm));
    const pctStr =
      yoy.deltaPct != null ? ` (${yoy.deltaPct >= 0 ? '+' : ''}${yoy.deltaPct.toFixed(1)}%)` : '';
    stats.push(
      `<div class="yoy-stat">
        <span class="yoy-stat-k">vs ${yoy.prevYear} · ${fmtDoyLabel(yoy.latestDoy)}</span>
        <span class="yoy-stat-v ${ahead ? 'yoy-ahead' : 'yoy-behind'}">${sign}${absDist}${pctStr}</span>
      </div>`,
    );
  }

  if (yoy.projectedYearEndKm != null) {
    const projVal = Math.round(toDist(yoy.projectedYearEndKm) ?? 0).toLocaleString('en');
    stats.push(
      `<div class="yoy-stat">
        <span class="yoy-stat-k">Projected ${yoy.latestYear}</span>
        <span class="yoy-stat-v">${projVal} ${units.dist}</span>
      </div>`,
    );
  }

  const strip = document.createElement('div');
  strip.className = 'yoy-summary-strip';
  strip.innerHTML = stats.join('');
  el.appendChild(strip);

  const host = document.createElement('div');
  el.appendChild(host);

  const uSeries: uPlot.Series[] = [{ label: 'Day' }];
  const dataCols: Array<Array<number | null>> = [];
  const allY: number[] = [];

  yoy.series.forEach((s, i) => {
    const color = palette[i % palette.length];
    const col = s.cumulative.map((v) => {
      if (v == null) return null;
      const converted = +(toDist(v) ?? 0).toFixed(1);
      allY.push(converted);
      return converted;
    });
    dataCols.push(col);
    uSeries.push({
      label: String(s.year),
      stroke: color,
      width: i === 0 ? 2.6 : i === 1 ? 1.9 : 1.5,
      fill: i === 0 ? 'rgba(52,211,153,0.10)' : undefined,
    });
  });

  const opts = plotOpts(uSeries, 230, allY, {
    formatX: fmtDoyLabel,
    series: yoy.series.map((s, i) => ({
      label: String(s.year),
      color: palette[i % palette.length],
      format: (v) => `${v.toFixed(1)} ${units.dist}`,
    })),
  });
  opts.scales = {
    ...opts.scales,
    x: { time: false, range: [1, 365] },
  };
  (opts.axes![0] as uPlot.Axis).splits = () => YOY_MONTH_STARTS;
  (opts.axes![0] as uPlot.Axis).values = (_u, vals) =>
    vals.map((v) => {
      const idx = YOY_MONTH_STARTS.indexOf(v);
      return idx >= 0 ? YOY_MONTH_LABELS[idx] : '';
    });

  makeChart(host, opts, [yoy.days, ...dataCols] as uPlot.AlignedData);
  return el;
}

function renderEfficiencyChart(acts: Activity[]): HTMLElement {
  const eff = computeAerobicEfficiency(acts);
  const title = 'Aerobic Efficiency (Speed / HR)';
  if (eff.points.length < 2) {
    const empty = emptyChartBox(
      title,
      'Needs at least 2 runs (≥ 2 km, ≥ 10 min) with heart rate to track aerobic efficiency.',
      'zap',
    );
    empty.dataset.testid = 'efficiency-chart';
    return empty;
  }

  const cTrend = cssVar('--chart-ctl', '#34d399');
  const cRun = cssVar('--chart-pace', '#fbbf24');

  let deltaBadge = '';
  if (eff.deltaPct != null) {
    const pos = eff.deltaPct >= 0;
    const tone = pos ? 'ok' : 'warn';
    const sign = pos ? '+' : '';
    deltaBadge = `<span class="kpi-badge kpi-badge-${tone}" data-testid="efficiency-delta">${sign}${eff.deltaPct.toFixed(1)}% vs prior</span>`;
  }

  const rightHtml = `<div class="eff-head-right">${chartLegendHtml([
    { label: 'Run EF', color: cRun },
    { label: '28d Trend', color: cTrend },
  ])}${deltaBadge}</div>`;

  const el = section(title, rightHtml, 'zap');
  el.classList.add('eff-card');
  el.dataset.testid = 'efficiency-chart';

  const meta = document.createElement('div');
  meta.className = 'eff-meta-row';
  meta.innerHTML = `
    <span class="eff-metric">Recent <strong>${eff.recentAvg != null ? eff.recentAvg.toFixed(2) : '—'}</strong> <small>m/min/bpm</small></span>
    ${eff.baselineAvg != null ? `<span class="eff-metric">Baseline <strong>${eff.baselineAvg.toFixed(2)}</strong></span>` : ''}
    <span class="eff-formula">Higher = faster / bpm</span>
  `;
  el.appendChild(meta);

  const host = document.createElement('div');
  el.appendChild(host);

  const xs = eff.points.map((p) => p.ts);
  const rawEf = eff.points.map((p) => p.ef);
  const rollEf = eff.points.map((p) => p.rollingEf);
  const allVals = [...rawEf, ...rollEf];
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const span = Math.max(0.14, maxVal - minVal);
  const yLo = Math.max(0, +(minVal - span * 0.16).toFixed(2));
  const yHi = +(maxVal + span * 0.16).toFixed(2);

  const opts = plotOpts(
    [
      { label: 'Date' },
      {
        label: 'Run EF',
        stroke: 'rgba(251,191,36,0.45)',
        width: 1.2,
        points: { show: true, size: 4, fill: cRun, stroke: cRun },
      },
      {
        label: '28d Trend',
        stroke: cTrend,
        width: 2.5,
        fill: 'rgba(52,211,153,0.11)',
      },
    ],
    210,
    undefined,
    {
      formatX: fmtShortDate,
      series: [
        { label: 'Run EF', color: cRun, format: (v) => `${v.toFixed(2)} m/min/bpm` },
        { label: '28d Trend', color: cTrend, format: (v) => `${v.toFixed(2)} m/min/bpm` },
      ],
    },
  );
  opts.scales = {
    x: { time: true },
    y: { range: [yLo, yHi] },
  };
  (opts.axes![1] as uPlot.Axis).values = (_u, vals) => vals.map((v) => v.toFixed(2));

  makeChart(host, opts, [xs, rawEf, rollEf]);
  return el;
}

function renderLoad(acts: Activity[]): HTMLElement {
  const load = computeLoad(acts, currentCfg, todayLocal());
  const title = t('training_load');
  if (load.length < 2) {
    return emptyChartBox(title, 'Needs at least 2 days of training data to plot CTL / ATL / TSB.');
  }
  const cCtl = cssVar('--chart-ctl', '#34d399');
  const cAtl = cssVar('--chart-atl', '#fb923c');
  const cTsb = cssVar('--chart-tsb', '#a78bfa');
  const xs = load.map((l) => new Date(l.date + 'T00:00:00Z').getTime());
  const ctl = load.map((l) => +l.ctl.toFixed(1));
  const atl = load.map((l) => +l.atl.toFixed(1));
  const tsb = load.map((l) => +l.tsb.toFixed(1));
  const el = section(
    title,
    chartLegendHtml([
      { label: 'CTL (Fitness)', color: cCtl },
      { label: 'ATL (Fatigue)', color: cAtl },
      { label: 'TSB (Form)', color: cTsb },
    ]),
    'flame',
  );
  const host = document.createElement('div');
  el.appendChild(host);
  const allY = [...ctl, ...atl, ...tsb];
  makeChart(
    host,
    plotOpts(
      [
        {},
        { label: 'CTL', stroke: cCtl, width: 2.2 },
        { label: 'ATL', stroke: cAtl, width: 2 },
        { label: 'TSB', stroke: cTsb, width: 1.6, fill: 'rgba(167,139,250,0.14)' },
      ],
      230,
      allY,
      {
        formatX: fmtShortDate,
        series: [
          { label: 'CTL', color: cCtl, format: (v) => v.toFixed(1) },
          { label: 'ATL', color: cAtl, format: (v) => v.toFixed(1) },
          { label: 'TSB', color: cTsb, format: (v) => (v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)) },
        ],
      },
    ),
    [xs, ctl, atl, tsb],
  );
  return el;
}

function renderPace(acts: Activity[]): HTMLElement {
  const pts = computePaceTrend(acts);
  const title = t('pace_trend', { unit: units.pace });
  if (pts.length < 2) {
    return emptyChartBox(title, 'Needs at least 2 runs with distance and moving time to plot pace trend.');
  }
  const cPace = cssVar('--chart-pace', '#fbbf24');
  const xs = pts.map((p) => p.ts);
  const ys = pts.map((p) => +(p.paceMinPerKm ?? 0));
  const el = section(title, chartLegendHtml([{ label: `Pace (${units.pace})`, color: cPace }]), 'runner');
  const host = document.createElement('div');
  el.appendChild(host);
  const opts = plotOpts(
    [{ label: 'date' }, { label: 'pace', stroke: cPace, width: 2.2 }],
    230,
    ys,
    {
      formatX: fmtShortDate,
      series: [{ label: 'Pace', color: cPace, format: fmtPaceMinFloat }],
    },
  );
  (opts.axes![1] as uPlot.Axis).values = (_u, vals) =>
    vals.map((v) => fmtPaceMin((units.pace === 'min/mi' ? v * KM_PER_MI : v) * 60));
  makeChart(host, opts, [xs, ys]);
  return el;
}

function renderZonesTab(acts: Activity[]): HTMLElement {
  const dist = computeZoneDistribution(acts, currentCfg);
  const easy = computeEasy(acts, currentCfg, goals.easyZones);

  const left = section(
    dist.basis === 'histogram' ? t('zones_by_time') : t('zones_by_activity'),
    '',
    'heart',
  );
  const bar = document.createElement('div');
  bar.className = 'zone-bars';
  const items: Array<[number, number]> = [];
  if (dist.basis === 'histogram') {
    const total = Object.values(dist.byTime).reduce((s, v) => s + v, 0);
    for (let z = 1; z <= 5; z++) items.push([z, total ? ((dist.byTime[z] || 0) / total) * 100 : 0]);
  } else {
    const total = Object.values(dist.byActivity).reduce((s, v) => s + v, 0);
    for (let z = 1; z <= 5; z++)
      items.push([z, total ? ((dist.byActivity[z] || 0) / total) * 100 : 0]);
  }
  for (const [z, pct] of items) {
    const cfg = currentCfg.zones[z - 1];
    const [lo, hi] = zoneBpm(cfg, currentCfg);
    const row = document.createElement('div');
    row.className = 'zone-row';
    row.innerHTML = `
      <span class="zone-name">${esc(cfg.name)}</span>
      <span class="zone-bpm">${lo}–${hi}</span>
      <div class="zone-track"><div class="zone-fill" style="width:${pct.toFixed(1)}%;background:${ZONE_COLORS[z - 1]}"></div></div>
      <span class="zone-pct">${pct.toFixed(0)}%</span>`;
    bar.appendChild(row);
  }
  left.appendChild(bar);

  // Right summary & quick settings card
  const right = document.createElement('div');
  right.className = 'chart-wrap zones-summary';
  const easyPctStr = easy.pct != null ? `${easy.pct.toFixed(0)}%` : '—';
  const ok = easy.pct != null && easy.pct >= goals.easyPct * 0.9;
  right.innerHTML = `
    <div class="chart-head">
      <h3 class="has-ico"><span class="sec-ico">${icon('target', 15)}</span>Polarized Balance</h3>
      <button type="button" class="chart-action-btn" data-open-zones>${icon('sliders', 13)} Edit zones</button>
    </div>
    <div>
      <div class="zones-big-stat">${easyPctStr}</div>
      <p class="zones-summary-copy">
        ${
          easy.pct != null
            ? `Time in Z1–Z${goals.easyZones} vs your <strong>${goals.easyPct}%</strong> easy target (${ok ? 'on track' : 'slightly intensity-heavy'}).`
            : 'Import activities with heart rate to track your easy/hard training split.'
        }
      </p>
    </div>
    <div class="zones-config-list">
      <div class="zones-config-item"><span class="zones-config-k">HRmax</span><span class="zones-config-v">${currentCfg.hrMax} bpm</span></div>
      <div class="zones-config-item"><span class="zones-config-k">Resting HR</span><span class="zones-config-v">${currentCfg.restHr} bpm</span></div>
      <div class="zones-config-item"><span class="zones-config-k">FTHR</span><span class="zones-config-v">${currentCfg.fthr ? `${currentCfg.fthr} bpm` : 'Auto'}</span></div>
      <div class="zones-config-item"><span class="zones-config-k">Easy zones</span><span class="zones-config-v">Z1 – Z${goals.easyZones}</span></div>
    </div>`;

  right.querySelector('[data-open-zones]')?.addEventListener('click', () => {
    right.dispatchEvent(new CustomEvent('openzones', { bubbles: true }));
  });

  const layout = document.createElement('div');
  layout.className = 'zones-layout';
  layout.appendChild(left);
  layout.appendChild(right);
  return layout;
}

function renderRoutes(acts: Activity[]): HTMLElement {
  const withRoute = acts.filter((a) => a.route && a.route.length > 1);
  const el = section(t('routes_shape', { n: withRoute.length }), '', 'compass');
  if (withRoute.length === 0) {
    el.innerHTML += `<div class="chart-empty">${icon('map', 22)}<span>${esc(t('routes_hint'))}</span></div>`;
    return el;
  }
  const grid = document.createElement('div');
  grid.className = 'route-grid';
  withRoute.slice(0, 12).forEach((a) => {
    const svg = buildRouteSvg(a.route!);
    const wrap = document.createElement('div');
    wrap.className = 'route-cell';
    wrap.dataset.actId = a.id;
    const pace =
      a.distanceKm && a.movingTimeMin ? fmtPaceMin((a.movingTimeMin * 60) / a.distanceKm) : '';
    wrap.innerHTML = `${svg}
      <div class="route-meta">
        <span class="route-name" title="${esc(a.name || a.type || '')}">${esc(a.name || a.type || 'Route')}</span>
        <div class="route-cap"><span>${esc(a.date)}</span><span>${a.distanceKm ? fmtDistance(a.distanceKm) : pace}</span></div>
      </div>`;
    wrap.addEventListener('click', () => openActivityDetail(a.id));
    wrap.addEventListener('mouseenter', () => getSpatialAtlas().focusActivity(a));
    grid.appendChild(wrap);
  });
  grid.addEventListener('mouseleave', () => getSpatialAtlas().focusActivity(null));
  el.appendChild(grid);
  return el;
}

function renderPRs(acts: Activity[]): HTMLElement {
  const prs = computePRs(acts);
  const el = section(t('personal_records'), '', 'trophy');
  const medalTones = ['#fbbf24', '#34d399', '#38bdf8', '#a78bfa'];
  const rows = prs
    .map(
      (p, i) =>
        `<tr><td><span class="pr-dist-cell"><span class="pr-medal" style="color:${medalTones[i % medalTones.length]}">${icon('award', 14)}</span>${esc(p.label)}</span></td><td class="num">${p.bestSec != null ? fmtPaceMin(p.bestSec) : '—'}</td><td class="num">${esc(p.date || '—')}</td></tr>`,
    )
    .join('');
  el.innerHTML += `<div class="table-scroll"><table class="act-table">
    <thead><tr><th>${t('col_distance')}</th><th class="num">${t('col_best_time')}</th><th class="num">${t('col_date')}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
  return el;
}

function renderRiegel(acts: Activity[]): HTMLElement {
  const preds = computeRiegel(acts, goals.riegelExp);
  const el = section(t('race_predictions'), '', 'trend-up');
  const rows = preds
    .map(
      (p) =>
        `<tr><td>${esc(p.label)}</td><td class="num">${p.predictedSec != null ? fmtPaceMin(p.predictedSec) : '—'}</td><td>${esc(p.anchorLabel || '—')}</td></tr>`,
    )
    .join('');
  el.innerHTML += `<div class="table-scroll"><table class="act-table">
    <thead><tr><th>${t('col_distance')}</th><th class="num">${t('col_predicted')}</th><th>${t('col_anchor')}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
  return el;
}

function renderVO2(acts: Activity[]): HTMLElement {
  const r = computeVO2max(acts);
  const el = section(t('vo2max'), '', 'star');
  if (r.vdot == null) {
    el.innerHTML += `<div class="chart-empty">${icon('star', 22)}<span>${esc(t('vo2need'))}</span></div>`;
    return el;
  }
  const pills = r.pacesSecPerKm
    ? (['E', 'M', 'T', 'I', 'R'] as const)
        .map(
          (k) =>
            `<div class="vdot-pill"><span class="vdot-pill-k">${k}</span><span class="vdot-pill-v">${fmtPaceMin(r.pacesSecPerKm![k])}</span></div>`,
        )
        .join('')
    : '';
  el.innerHTML += `
    <div class="vdot-hero">
      <div class="vdot-num">${r.vdot.toFixed(1)}</div>
      <span class="vdot-unit">VDOT · ${units.pace}</span>
    </div>
    <p class="hint">${t('vo2anchor', { label: esc(r.anchorLabel ?? '—') })}</p>
    <div class="vdot-pills">${pills}</div>
    <p class="hint">${t('vdot_zones')}</p>`;
  return el;
}

function renderClimb(acts: Activity[]): HTMLElement {
  const scores = computeClimbScore(acts);
  const el = section(t('climb_score', { n: scores.length }), '', 'mountain');
  if (scores.length === 0) {
    el.innerHTML += `<div class="chart-empty">${icon('mountain', 22)}<span>${esc(t('climb_need'))}</span></div>`;
    return el;
  }
  const rows = scores
    .slice(0, 12)
    .map(
      (s) =>
        `<tr><td class="num">${s.date}</td><td class="num">${s.score}</td><td class="num">${fmtElev(s.gainM)}</td><td class="num">${(s.grad * 100).toFixed(1)}%</td></tr>`,
    )
    .join('');
  el.innerHTML += `<div class="table-scroll climb-scroll"><table class="act-table">
    <thead><tr><th class="num">${t('col_date')}</th><th class="num">${t('col_score')}</th><th class="num">${t('col_gain')}</th><th class="num">${t('col_grade')}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="hint">${t('climb_formula')}</p>`;
  return el;
}

function renderStreakBar(acts: Activity[]): HTMLElement {
  const s = computeStreaks(acts);
  const el = document.createElement('div');
  el.className = 'chart-wrap streak-card';
  el.innerHTML = `<h3 class="has-ico"><span class="sec-ico">${icon('flame', 15)}</span>${t('streak_title')}</h3>
    <div class="streak-row">
      <div class="streak-box streak-box-current${s.current > 0 ? ' is-active' : ''}">
        <span class="streak-ico streak-ico-flame">${icon('flame', 18)}</span>
        <div class="streak-num">${s.current}</div>
        <div class="streak-lbl">${t('streak_current')}</div>
      </div>
      <div class="streak-box streak-box-best">
        <span class="streak-ico streak-ico-trophy">${icon('trophy', 18)}</span>
        <div class="streak-num">${s.longest}</div>
        <div class="streak-lbl">${t('streak_longest')}</div>
      </div>
    </div>`;
  return el;
}

/**
 * Geographic aspect-ratio preserving SVG route preview with cosine-latitude correction
 * and start/end markers so tracks are never stretched or squashed.
 */
function buildRouteSvg(route: [number, number][], W = 140, H = 86): string {
  const lats = route.map((r) => r[0]);
  const lons = route.map((r) => r[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));

  const pad = 9;
  const spanY = maxLat - minLat || 1e-6;
  const spanX = (maxLon - minLon) * cosLat || 1e-6;
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const offsetX = (W - spanX * scale) / 2;
  const offsetY = (H - spanY * scale) / 2;

  const projected = route.map(([lat, lon]) => {
    const x = offsetX + (lon - minLon) * cosLat * scale;
    const y = offsetY + (maxLat - lat) * scale;
    return [x, y] as const;
  });
  const pts = projected.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const start = projected[0];
  const end = projected[projected.length - 1];

  return `<svg viewBox="0 0 ${W} ${H}" class="route-svg" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${start[0].toFixed(1)}" cy="${start[1].toFixed(1)}" r="2.6" fill="#34d399"/>
    <circle cx="${end[0].toFixed(1)}" cy="${end[1].toFixed(1)}" r="2.6" fill="#fbbf24"/>
  </svg>`;
}

// ---- Activity Detail Slide-Over Drawer ----
export function openActivityDetail(id: string): void {
  const a = lastActs.find((x) => x.id === id);
  if (!a) return;
  const overlay = document.createElement('div');
  overlay.className = 'overlay drawer-overlay';

  const tss = activityTSS(a, currentCfg);
  const histTotal = a.hrHistogram ? histogramSeconds(a.hrHistogram) : 0;
  const hasHist = a.hrHistogram != null;

  let zoneBar = `<p class="hint">${t('det_no_hr')}</p>`;
  if (hasHist) {
    const segs = [1, 2, 3, 4, 5]
      .map((z) => {
        const sec = secondsInZone(a.hrHistogram, z, currentCfg);
        const pct = histTotal ? (sec / histTotal) * 100 : 0;
        if (pct <= 0) return '';
        const [lo, hi] = zoneBpm(currentCfg.zones[z - 1], currentCfg);
        return `<div class="zb-seg" style="flex:${pct.toFixed(1)};background:${ZONE_COLORS[z - 1]}" title="Z${z} ${lo}-${hi} bpm · ${Math.round(sec)}s (${pct.toFixed(0)}%)"></div>`;
      })
      .join('');
    const legend = [1, 2, 3, 4, 5]
      .map((z) => {
        const sec = secondsInZone(a.hrHistogram, z, currentCfg);
        const pct = histTotal ? (sec / histTotal) * 100 : 0;
        const [lo, hi] = zoneBpm(currentCfg.zones[z - 1], currentCfg);
        return `<span class="zb-leg"><i style="background:${ZONE_COLORS[z - 1]}"></i>Z${z} ${lo}-${hi} · ${pct.toFixed(0)}%</span>`;
      })
      .join('');
    zoneBar = `<div class="zone-bar">${segs}</div><div class="zb-legend">${legend}</div>`;
  } else if (a.avgHr != null) {
    const z = zoneForHr(a.avgHr, currentCfg);
    zoneBar = `<p class="hint">${t('det_avg_hr_only', { hr: Math.round(a.avgHr), z: z ?? '—' })}</p>`;
  }

  const paceStr =
    a.distanceKm && a.movingTimeMin
      ? `${fmtPaceMin((a.movingTimeMin * 60) / a.distanceKm)} ${units.pace}`
      : '—';

  const stats: Array<[string, string]> = [
    [t('col_distance'), a.distanceKm != null ? fmtDistance(a.distanceKm) : '—'],
    [t('col_pace'), paceStr],
    [t('col_moving_time'), a.movingTimeMin != null ? fmtHours(a.movingTimeMin / 60) : '—'],
    [t('col_elevation_gain'), a.elevationGainM != null ? fmtElev(a.elevationGainM) : '—'],
    [t('col_avg_hr'), a.avgHr != null ? `${Math.round(a.avgHr)} bpm` : '—'],
    [t('col_max_hr'), a.maxHr != null ? `${Math.round(a.maxHr)} bpm` : '—'],
    ['Cadence', formatCadence(a)],
    [t('col_tss'), tss != null ? tss.toFixed(0) : '—'],
  ];
  const statGrid = stats
    .map(
      ([k, v]) =>
        `<div class="det-stat"><span class="det-k">${k}</span><span class="det-v">${v}</span></div>`,
    )
    .join('');

  const hasRoute = Boolean(a.route && a.route.length > 1);
  let routePlayer: RoutePlayerHandle | null = null;

  overlay.innerHTML = `
    <div class="modal detail detail-drawer" role="dialog" aria-modal="true" aria-label="${esc(a.name || t('activity'))}">
      <div class="drawer-header">
        <div class="drawer-title-group">
          <div class="drawer-meta-row">
            ${sportChipHtml(a.type)}
            <span class="drawer-date">${esc(a.date || '')}</span>
          </div>
          <h2>${esc(a.name || a.type || t('activity'))}</h2>
        </div>
        <button class="modal-x" type="button" aria-label="${t('close')}">${icon('x', 16)}</button>
      </div>
      <div class="drawer-body">
        <div class="det-stats">${statGrid}</div>
        <h3 class="det-h">${t('det_hr_zones')}</h3>
        ${zoneBar}
        <h3 class="det-h">${t('det_route')}</h3>
        <div class="det-route-host">${hasRoute ? '' : `<p class="hint">${t('det_no_route')}</p>`}</div>
        <div class="det-splits-host"></div>
      </div>
      <div class="drawer-footer">
        <button class="drawer-share-btn" type="button" data-export-card data-testid="export-run-card">${icon('share', 14)} Run Card PNG</button>
        <button class="act-reset" type="button" data-del-detail="${esc(a.id)}">${icon('trash', 14)} ${t('del_activity')}</button>
      </div>
    </div>`;

  const splitsPanel = createSyncedSplitsPanel(a, units, (f) => {
    routePlayer?.seekTo(f);
  });
  if (splitsPanel) {
    overlay.querySelector('.det-splits-host')!.appendChild(splitsPanel.el);
  }

  if (hasRoute) {
    routePlayer = createRoutePlayer(a, units, (f) => {
      splitsPanel?.setProgress(f);
    });
    overlay.querySelector('.det-route-host')!.appendChild(routePlayer.el);
    getSpatialAtlas().focusActivity(a);
  }

  const close = () => {
    routePlayer?.destroy();
    getSpatialAtlas().focusActivity(null);
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector<HTMLButtonElement>('.modal-x')!.addEventListener('click', close);
  overlay.querySelector<HTMLButtonElement>('[data-export-card]')?.addEventListener('click', () => {
    downloadRunCardPng(a, currentCfg, units);
    showToast('Run Card PNG downloaded', 'success');
  });
  overlay.querySelector<HTMLButtonElement>('[data-del-detail]')?.addEventListener('click', () => {
    const actId = (overlay.querySelector('[data-del-detail]') as HTMLElement).dataset.delDetail;
    close();
    document
      .getElementById('dashboard')!
      .dispatchEvent(new CustomEvent('delchange', { detail: { id: actId }, bubbles: true }));
  });
  document.body.appendChild(overlay);
  overlay.querySelector<HTMLButtonElement>('.modal-x')?.focus();
}

// ---- Activity log (sortable, with Pace column & responsive mobile cards) ----
const COLS: Array<{ key: string; label: string; numeric?: boolean }> = [
  { key: 'date', label: t('col_date') },
  { key: 'name', label: t('col_name') },
  { key: 'type', label: t('col_type') },
  { key: 'distanceKm', label: t('col_distance'), numeric: true },
  { key: 'pace', label: t('col_pace'), numeric: true },
  { key: 'movingTimeMin', label: t('col_moving'), numeric: true },
  { key: 'avgHr', label: t('col_avg_hr'), numeric: true },
  { key: 'tss', label: t('col_tss'), numeric: true },
];

function sortVal(a: Activity, key: string): number | string {
  if (key === 'tss') return activityTSS(a, currentCfg) ?? -1;
  if (key === 'pace') {
    return a.distanceKm && a.movingTimeMin ? (a.movingTimeMin * 60) / a.distanceKm : 999999;
  }
  const v = (a as unknown as Record<string, unknown>)[key];
  if (typeof v === 'number') return v;
  return (v as string) ?? '';
}

function renderLog(acts: Activity[], ctx: DashCtx): HTMLElement {
  const PAGE = 50;
  const totalPages = Math.max(1, Math.ceil(acts.length / PAGE));
  if (ctx.page >= totalPages) ctx.page = totalPages - 1;
  if (ctx.page < 0) ctx.page = 0;
  const el = section(t('activity_log', { n: acts.length }), '', 'list');
  const sorted = acts.slice().sort((a, b) => {
    const va = sortVal(a, ctx.sortKey);
    const vb = sortVal(b, ctx.sortKey);
    const cmp =
      typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb));
    return ctx.sortDir === 'asc' ? cmp : -cmp;
  });
  const head = COLS.map((c) => {
    const arrow = ctx.sortKey === c.key ? (ctx.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    return `<th data-key="${c.key}" class="sortable${c.numeric ? ' num' : ''}">${c.label}${arrow}</th>`;
  }).join('');
  const pageActs = sorted.slice(ctx.page * PAGE, ctx.page * PAGE + PAGE);
  const rows = pageActs
    .map((a) => {
      const tss = activityTSS(a, currentCfg);
      const paceSec = a.distanceKm && a.movingTimeMin ? (a.movingTimeMin * 60) / a.distanceKm : null;
      return `<tr data-act-id="${esc(a.id)}" data-has-route="${a.route && a.route.length > 1 ? 'true' : 'false'}" class="act-row">
        <td class="col-date num">${a.date}</td>
        <td class="col-name">${esc(a.name || '—')}</td>
        <td class="col-type">${sportChipHtml(a.type)}</td>
        <td class="col-metric num" data-label="Dist">${fmtDistance(a.distanceKm)}</td>
        <td class="col-metric num" data-label="Pace">${paceSec != null ? fmtPaceMin(paceSec) : '—'}</td>
        <td class="col-metric num" data-label="Time">${a.movingTimeMin ? a.movingTimeMin.toFixed(0) + ' ' + t('unit_min') : '—'}</td>
        <td class="col-metric num" data-label="HR">${a.avgHr != null ? a.avgHr.toFixed(0) : '—'}</td>
        <td class="col-metric num" data-label="TSS">${fmtTSS(tss)}</td>
        <td class="col-actions"><button type="button" class="row-del" data-del-id="${esc(a.id)}" title="${t('del_activity')}" aria-label="${t('del_activity')}">×</button></td>
      </tr>`;
    })
    .join('');

  el.innerHTML += `<div class="table-scroll"><table class="act-table act-log-table">
    <thead><tr>${head}<th aria-hidden="true"></th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <div class="pager">
      <button type="button" data-pg="prev" ${ctx.page === 0 ? 'disabled' : ''}>${icon('chevron-left', 14)} ${t('prev')}</button>
      <span class="pg-info">${t('page_info', { cur: ctx.page + 1, total: totalPages })}</span>
      <button type="button" data-pg="next" ${ctx.page >= totalPages - 1 ? 'disabled' : ''}>${t('next')} ${icon('chevron-right', 14)}</button>
      <label class="pg-jump">${t('jump_to')} <input id="pg-input" type="number" min="1" max="${totalPages}" value="${ctx.page + 1}" /> ${t('page_noun')}</label>
      <button type="button" data-pg="jump">${t('jump')}</button>
    </div>`;

  el.querySelectorAll<HTMLTableCellElement>('th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.key!;
      if (ctx.sortKey === key) ctx.sortDir = ctx.sortDir === 'asc' ? 'desc' : 'asc';
      else {
        ctx.sortKey = key;
        ctx.sortDir = key === 'date' || key === 'name' || key === 'type' ? 'asc' : 'desc';
      }
      ctx.page = 0;
      el.dispatchEvent(new CustomEvent('ctxchange'));
    });
  });
  el.querySelectorAll<HTMLButtonElement>('.pager button').forEach((b) => {
    b.addEventListener('click', () => {
      const pg = b.dataset.pg;
      if (pg === 'prev') ctx.page = Math.max(0, ctx.page - 1);
      else if (pg === 'next') ctx.page = Math.min(totalPages - 1, ctx.page + 1);
      else if (pg === 'jump') {
        const input = el.querySelector<HTMLInputElement>('#pg-input');
        const v = input ? Math.min(totalPages, Math.max(1, Number(input.value) || 1)) : 1;
        ctx.page = v - 1;
      }
      el.dispatchEvent(new CustomEvent('ctxchange'));
    });
  });
  const byId = new Map(pageActs.map((a) => [a.id, a]));
  el.querySelectorAll<HTMLTableRowElement>('tr.act-row').forEach((tr) => {
    tr.addEventListener('click', () => {
      const actId = tr.dataset.actId;
      if (actId) openActivityDetail(actId);
    });
    if (tr.dataset.hasRoute === 'true') {
      tr.addEventListener('mouseenter', () => {
        const act = tr.dataset.actId ? byId.get(tr.dataset.actId) : undefined;
        if (act) getSpatialAtlas().focusActivity(act);
      });
    }
  });
  el.querySelector('tbody')?.addEventListener('mouseleave', () => {
    getSpatialAtlas().focusActivity(null);
  });
  el.querySelectorAll<HTMLButtonElement>('.row-del').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const actId = btn.dataset.delId;
      if (actId) el.dispatchEvent(new CustomEvent('delchange', { detail: { id: actId }, bubbles: true }));
    });
  });
  return el;
}

function renderTab(tab: TabId, acts: Activity[], ctx: DashCtx): HTMLElement {
  switch (tab) {
    case 'overview':
      return renderOverview(acts);
    case 'heatmap':
      return renderHeatmapTab(acts);
    case 'volume': {
      const frag = document.createElement('div');
      frag.className = 'stack';
      frag.appendChild(renderYoYCumulative(acts));
      frag.appendChild(renderMatchedRoutesCard(acts, units, openActivityDetail));
      frag.appendChild(wrapPair(renderWeekly(acts), renderRoutes(acts)));
      return frag;
    }
    case 'load': {
      const frag = document.createElement('div');
      frag.className = 'stack';
      const acwr = computeACWR(acts, currentCfg, todayLocal());
      frag.appendChild(wrapPair(renderAcwrCard(acwr, units), renderEfficiencyChart(acts)));
      frag.appendChild(wrapPair(renderLoad(acts), renderPace(acts)));
      return frag;
    }
    case 'zones':
      return renderZonesTab(acts);
    case 'perf': {
      const frag = document.createElement('div');
      frag.className = 'stack';
      const preds = computeRiegel(acts, goals.riegelExp);
      const vo2 = computeVO2max(acts);
      frag.appendChild(
        renderRaceSimulator({ predictions: preds, currentVdot: vo2.vdot, units }),
      );
      frag.appendChild(wrapPair(renderPRs(acts), renderRiegel(acts)));
      frag.appendChild(wrapPair(renderVO2(acts), renderClimb(acts)));
      return frag;
    }
    case 'log':
      return renderLog(acts, ctx);
  }
}

export function renderDashboard(root: HTMLElement, acts: Activity[], ctx: DashCtx): void {
  plots.forEach((p) => {
    const host = (p as unknown as { _host?: HTMLElement })._host;
    if (host) chartRO.unobserve(host);
    p.destroy();
  });
  plots = [];
  destroyHeatmap();
  root.innerHTML = '';
  root.hidden = false;
  lastActs = acts;

  const content = renderTab(ctx.tab, acts, ctx);
  content.classList.add('enter');
  requestAnimationFrame(() => content.classList.add('enter-active'));
  root.appendChild(content);

  content.addEventListener('ctxchange', () => {
    const cb = (root as unknown as { __onCtx?: () => void }).__onCtx;
    cb?.();
  });
}

export function setCtx(cfg: ZonesConfig, u: Units, g: Goals, p?: Preferences): void {
  currentCfg = cfg;
  units = u;
  goals = g;
  if (p) prefs = p;
}

export function onCtxChange(root: HTMLElement, cb: () => void): void {
  (root as unknown as { __onCtx?: () => void }).__onCtx = cb;
}
