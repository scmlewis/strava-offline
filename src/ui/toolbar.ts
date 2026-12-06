import type { Activity, Preferences, Units } from '../data/types.ts';
import { computeTypeBreakdown, formatStorageMeter } from '../data/db.ts';
import { t } from '../i18n.ts';
import { icon } from '../icons.ts';
import { esc } from '../utils.ts';
import type { Filters } from './store.ts';

export interface ToolbarRenderDeps {
  acts: Activity[];
  matched: Activity[];
  filters: Filters;
  units: Units;
  prefs: Preferences;
  activeCount: number;
  collapsed: boolean;
}

function fmtSecAsPace(sec: number): string {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface ActiveChip {
  key: string;
  label: string;
}

const WEEKDAY_LABELS: Record<string, string> = {
  weekday: 'Weekdays',
  weekend: 'Weekends',
  '0': 'Sun',
  '1': 'Mon',
  '2': 'Tue',
  '3': 'Wed',
  '4': 'Thu',
  '5': 'Fri',
  '6': 'Sat',
};

const RANGE_LABELS: Record<string, string> = {
  all: 'All',
  '90': '90d',
  '180': '180d',
  '365': '1y',
};

export function buildActiveChips(filters: Filters): ActiveChip[] {
  const chips: ActiveChip[] = [];
  if (filters.search) chips.push({ key: 'search', label: `"${filters.search}"` });
  if (filters.type) chips.push({ key: 'type', label: filters.type });
  if (filters.range !== 'all') {
    chips.push({ key: 'range', label: t(`last_${filters.range}`) });
  }
  if (filters.weekday) {
    chips.push({ key: 'weekday', label: WEEKDAY_LABELS[filters.weekday] ?? filters.weekday });
  }
  if (filters.intensity) {
    chips.push({
      key: 'intensity',
      label: filters.intensity === 'easy' ? t('intensity_easy') : t('intensity_hard'),
    });
  }
  if (filters.hasRoute !== null) {
    chips.push({
      key: 'hasRoute',
      label: filters.hasRoute ? t('route_yes') : t('route_no'),
    });
  }
  if (filters.minKm > 0) chips.push({ key: 'minKm', label: `≥ ${filters.minKm} km` });
  if (filters.maxKm > 0) chips.push({ key: 'maxKm', label: `≤ ${filters.maxKm} km` });
  if (filters.minGain > 0) chips.push({ key: 'minGain', label: `Elev ≥ ${filters.minGain} m` });
  if (filters.minPace > 0) {
    chips.push({ key: 'minPace', label: `Pace ≥ ${fmtSecAsPace(filters.minPace)}/km` });
  }
  if (filters.maxPace > 0) {
    chips.push({ key: 'maxPace', label: `Pace ≤ ${fmtSecAsPace(filters.maxPace)}/km` });
  }
  if (filters.from) chips.push({ key: 'from', label: `From ${filters.from}` });
  if (filters.to) chips.push({ key: 'to', label: `To ${filters.to}` });
  return chips;
}

export function renderToolbar(toolbar: HTMLElement, deps: ToolbarRenderDeps): void {
  const { acts, matched, filters, units, prefs, activeCount, collapsed } = deps;
  const types = [...new Set(acts.map((a) => a.type).filter(Boolean))];
  const meterText = formatStorageMeter(matched.length, null, computeTypeBreakdown(matched));
  const chips = buildActiveChips(filters);

  const rangePills = (['all', '90', '180', '365'] as const)
    .map(
      (r) =>
        `<button type="button" class="tb-range-pill${filters.range === r ? ' active' : ''}" data-range="${r}" aria-pressed="${filters.range === r}">${RANGE_LABELS[r]}</button>`,
    )
    .join('');

  const presets: Array<{ id: string; label: string; ico: Parameters<typeof icon>[0]; active: boolean }> = [
    { id: 'long', label: 'Long runs ≥15k', ico: 'runner', active: filters.type === 'Run' && filters.minKm >= 15 },
    { id: 'hard', label: 'Hard workouts', ico: 'flame', active: filters.intensity === 'hard' },
    { id: 'hilly', label: 'Hilly ≥150m', ico: 'mountain', active: filters.minGain >= 150 },
    { id: 'gps', label: 'GPS routes', ico: 'map', active: filters.hasRoute === true },
    { id: '30d', label: 'Last 30d', ico: 'calendar', active: Boolean(filters.from) && !filters.to && filters.range === 'all' },
  ];

  const presetsHtml = `<div class="tb-presets" data-testid="tb-presets" role="group" aria-label="Quick runner presets">
    <span class="tb-presets-lbl">${icon('zap', 12)} Presets</span>
    ${presets
      .map(
        (p) =>
          `<button type="button" class="tb-preset-pill${p.active ? ' active' : ''}" data-preset="${p.id}" aria-pressed="${p.active}">${icon(p.ico, 13)}<span>${esc(p.label)}</span></button>`,
      )
      .join('')}
  </div>`;

  const chipsHtml = chips.length
    ? `<div class="tb-chips" data-testid="tb-chips">
        ${chips
          .map(
            (c) =>
              `<button type="button" class="tb-chip" data-clear-filter="${c.key}" title="Remove filter: ${esc(c.label)}"><span>${esc(c.label)}</span>${icon('x', 12)}</button>`,
          )
          .join('')}
        <button id="btn-reset-head" data-testid="btn-reset-head" type="button" class="tb-reset-mini">${t('reset')}</button>
      </div>`
    : '';

  const minPaceHint = filters.minPace ? fmtSecAsPace(filters.minPace) : '';
  const maxPaceHint = filters.maxPace ? fmtSecAsPace(filters.maxPace) : '';
  const paceHintText =
    minPaceHint || maxPaceHint
      ? ` (${minPaceHint || '…'}–${maxPaceHint || '…'} /km)`
      : ' (e.g. 300 = 5:00)';

  toolbar.innerHTML = `
    <div class="tb-quick">
      <div class="tb-search-wrap">
        <span class="tb-search-ico">${icon('search', 15)}</span>
        <input id="t-search" data-testid="t-search" class="tb-input" type="search" placeholder="${t('search_placeholder')}" value="${esc(filters.search)}" aria-label="${t('search_placeholder')}" />
      </div>

      <div class="tb-range-pills" role="group" aria-label="${t('time_range')}">
        ${rangePills}
      </div>
      <select id="t-range" data-testid="t-range" class="sr-only-select" aria-label="${t('time_range')}" tabindex="-1">
        <option value="all" ${filters.range === 'all' ? 'selected' : ''}>${t('all_time')}</option>
        <option value="90" ${filters.range === '90' ? 'selected' : ''}>${t('last_90')}</option>
        <option value="180" ${filters.range === '180' ? 'selected' : ''}>${t('last_180')}</option>
        <option value="365" ${filters.range === '365' ? 'selected' : ''}>${t('last_365')}</option>
      </select>

      <label class="tb-select-pill" title="${t('type')}">
        ${icon('tag', 14)}
        <select id="t-type" data-testid="t-type" aria-label="${t('type')}">
          <option value="">${t('all_types')}</option>
          ${types.map((ty) => `<option ${filters.type === ty ? 'selected' : ''}>${esc(ty)}</option>`).join('')}
        </select>
      </label>

      <button id="t-toggle" data-testid="t-toggle" type="button" class="tb-toggle${!collapsed ? ' open' : ''}" aria-expanded="${!collapsed}">
        ${icon('sliders', 14)}
        <span>${t('filter')}</span>
        ${activeCount ? `<span class="tb-badge">${activeCount}</span>` : ''}
        <span class="caret">${collapsed ? icon('chevron-right', 13) : icon('chevron-down', 13)}</span>
      </button>

      <span class="tb-meter">${esc(meterText)}</span>
    </div>

    ${presetsHtml}
    ${chipsHtml}

    <div class="tb-body${collapsed ? ' collapsed' : ''}">
      <div class="tb-adv-grid">
        <div class="tb-field">
          <label class="tb-field-label" for="t-weekday">${t('weekday')}</label>
          <select id="t-weekday" data-testid="t-weekday">
            <option value="" ${filters.weekday === '' ? 'selected' : ''}>${t('weekday_any')}</option>
            <option value="weekday" ${filters.weekday === 'weekday' ? 'selected' : ''}>${t('weekday_weekday')}</option>
            <option value="weekend" ${filters.weekday === 'weekend' ? 'selected' : ''}>${t('weekday_weekend')}</option>
            <option value="6" ${filters.weekday === '6' ? 'selected' : ''}>${t('weekday_sat')}</option>
            <option value="0" ${filters.weekday === '0' ? 'selected' : ''}>${t('weekday_sun')}</option>
            <option value="1" ${filters.weekday === '1' ? 'selected' : ''}>${t('weekday_mon')}</option>
            <option value="2" ${filters.weekday === '2' ? 'selected' : ''}>${t('weekday_tue')}</option>
            <option value="3" ${filters.weekday === '3' ? 'selected' : ''}>${t('weekday_wed')}</option>
            <option value="4" ${filters.weekday === '4' ? 'selected' : ''}>${t('weekday_thu')}</option>
            <option value="5" ${filters.weekday === '5' ? 'selected' : ''}>${t('weekday_fri')}</option>
          </select>
        </div>

        <div class="tb-field">
          <label class="tb-field-label" for="t-intensity">${t('intensity')}</label>
          <select id="t-intensity" data-testid="t-intensity">
            <option value="" ${filters.intensity === '' ? 'selected' : ''}>${t('intensity_any')}</option>
            <option value="easy" ${filters.intensity === 'easy' ? 'selected' : ''}>${t('intensity_easy')}</option>
            <option value="hard" ${filters.intensity === 'hard' ? 'selected' : ''}>${t('intensity_hard')}</option>
          </select>
        </div>

        <div class="tb-field">
          <label class="tb-field-label" for="t-route">${t('route')}</label>
          <select id="t-route" data-testid="t-route">
            <option value="" ${filters.hasRoute === null ? 'selected' : ''}>${t('route_any')}</option>
            <option value="yes" ${filters.hasRoute === true ? 'selected' : ''}>${t('route_yes')}</option>
            <option value="no" ${filters.hasRoute === false ? 'selected' : ''}>${t('route_no')}</option>
          </select>
        </div>

        <div class="tb-field">
          <span class="tb-field-label">${t('distance')} (km)</span>
          <div class="tb-pair">
            <input id="t-minkm" data-testid="t-minkm" type="number" min="0" step="1" value="${filters.minKm || ''}" placeholder="${t('min')}" aria-label="${t('distance')} ${t('min')}" />
            <span class="tb-dash">–</span>
            <input id="t-maxkm" data-testid="t-maxkm" type="number" min="0" step="1" value="${filters.maxKm || ''}" placeholder="${t('max')}" aria-label="${t('distance')} ${t('max')}" />
          </div>
        </div>

        <div class="tb-field">
          <label class="tb-field-label" for="t-mingain">${t('elev_gain')} (m)</label>
          <input id="t-mingain" data-testid="t-mingain" type="number" min="0" step="10" value="${filters.minGain || ''}" placeholder="e.g. 100" />
        </div>

        <div class="tb-field">
          <span class="tb-field-label">${t('pace')} (${t('sec_per_km')})<span class="tb-field-hint">${esc(paceHintText)}</span></span>
          <div class="tb-pair">
            <input id="t-minpace" data-testid="t-minpace" type="number" min="0" step="5" value="${filters.minPace || ''}" placeholder="${t('slower')}" aria-label="${t('pace')} ${t('slower')}" />
            <span class="tb-dash">–</span>
            <input id="t-maxpace" data-testid="t-maxpace" type="number" min="0" step="5" value="${filters.maxPace || ''}" placeholder="${t('faster')}" aria-label="${t('pace')} ${t('faster')}" />
          </div>
        </div>

        <div class="tb-field">
          <label class="tb-field-label" for="t-from">${t('from')}</label>
          <input id="t-from" data-testid="t-from" type="date" value="${filters.from}" />
        </div>

        <div class="tb-field">
          <label class="tb-field-label" for="t-to">${t('to')}</label>
          <input id="t-to" data-testid="t-to" type="date" value="${filters.to}" />
        </div>

        <div class="tb-field tb-field-prefs">
          <span class="tb-field-label">Display preferences</span>
          <div class="tb-pair">
            <select id="t-unit" data-testid="t-unit" aria-label="${t('unit')}">
              <option value="km" ${units.dist === 'km' ? 'selected' : ''}>km</option>
              <option value="mi" ${units.dist === 'mi' ? 'selected' : ''}>mi</option>
            </select>
            <select id="t-weekstart" data-testid="t-weekstart" aria-label="${t('week_start')}">
              <option value="sun" ${prefs.weekStart === 'sun' ? 'selected' : ''}>${t('week_start')}: ${t('week_sun')}</option>
              <option value="mon" ${prefs.weekStart === 'mon' ? 'selected' : ''}>${t('week_start')}: ${t('week_mon')}</option>
            </select>
            <button id="btn-reset" data-testid="btn-reset" type="button" class="act-reset"${activeCount ? '' : ' disabled'}>
              ${icon('refresh', 14)} ${t('reset')}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}
