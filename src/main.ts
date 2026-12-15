import './styles.css';
import { runIngest } from './data/ingestClient';
import {
  saveActivities,
  loadActivities,
  deleteActivity,
  exportBackup,
  importBackup,
  clearActivities,
  clearAllData,
  clearSettings,
  bulkDeleteActivities,
  buildFilteredBundle,
  computeTypeBreakdown,
  formatStorageMeter,
} from './data/db';
import { renderDashboard, setCtx, onCtxChange, type TabId, type DashCtx } from './data/dashboard';
import { generateDemoActivities } from './data/demo';
import { loadZones, saveZones, DEFAULT_ZONES, type ZonesConfig } from './data/zones';
import type { Activity, Units, Goals, Preferences } from './data/types';
import { computeEasy } from './data/analyze';
import { t } from './i18n';
import { icon } from './icons';
import { showToast } from './toast';
import { matchesFilters, countActiveFilters, DEFAULT_FILTERS, type Filters } from './ui/store.ts';
import { parseHash, toHash, TABS } from './ui/router.ts';
import { buildNav as buildNavView } from './ui/nav.ts';
import { renderToolbar } from './ui/toolbar.ts';
import { renderMenuPanel, initMenu } from './ui/menu.ts';
import { renderBanner } from './ui/banner.ts';
import { getSpatialAtlas } from './ui/spatial-atlas.ts';
import { openSeasonWrapped } from './ui/season-wrapped.ts';
import { TimelineScrubberController } from './ui/timeline-scrubber.ts';
import { toLocalDate, todayLocal } from './utils';
import {
  applyShellI18n,
  setDropzoneCompact,
  setAppHasData,
  setStatus,
  showProgress,
  hideProgress,
} from './ui/shell.ts';
import {
  openZoneSettings,
  openGoalsDialog,
  openClearData,
  openBulkDelete,
  openDeleteConfirm,
  openAbout,
  openShortcutsOverlay,
  openConfirmDialog,
} from './ui/modals.ts';

const dropzone = document.getElementById('dropzone') as HTMLDivElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const pickBtn = document.getElementById('pick-btn') as HTMLButtonElement;
const demoBtn = document.getElementById('demo-btn') as HTMLButtonElement | null;
const demoBannerEl = document.getElementById('demo-banner') as HTMLDivElement | null;
const statusEl = document.getElementById('status') as HTMLDivElement;
const dashboard = document.getElementById('dashboard') as HTMLElement;
const nav = document.getElementById('nav') as HTMLElement;
const toolbar = document.getElementById('toolbar') as HTMLElement;

const topbarWrappedBtn = document.getElementById('topbar-wrapped') as HTMLButtonElement | null;
const topbarImportBtn = document.getElementById('topbar-import') as HTMLButtonElement | null;
const topbarUnitBtn = document.getElementById('topbar-unit') as HTMLButtonElement | null;
const topbarThemeBtn = document.getElementById('topbar-theme') as HTMLButtonElement | null;
const topbarShortcutsBtn = document.getElementById('topbar-shortcuts') as HTMLButtonElement | null;
const atlas = getSpatialAtlas();
const timelineHost = document.createElement('div');
timelineHost.id = 'timeline-scrubber';
timelineHost.className = 'timeline-scrubber';
timelineHost.dataset.testid = 'timeline-scrubber';
timelineHost.hidden = true;
toolbar.parentElement!.insertBefore(timelineHost, toolbar.nextSibling);
const timelineScrubber = new TimelineScrubberController(timelineHost, (toDate) => {
  filters.range = 'all';
  filters.to = toDate;
  buildToolbar();
  refresh();
});

let allActs: Activity[] = [];
let demoMode = false;
let cfg: ZonesConfig = loadZones();
let units: Units = loadUnits();
let goals: Goals = loadGoals();
let prefs: Preferences = loadPrefs();
let theme: 'dark' | 'light' | 'system' = loadTheme();
type AccentId = 'emerald' | 'blaze' | 'volt' | 'cobalt';
let accent: AccentId = loadAccent();

function loadAccent(): AccentId {
  try {
    const raw = localStorage.getItem('accent');
    if (raw === 'emerald' || raw === 'blaze' || raw === 'volt' || raw === 'cobalt') return raw;
  } catch {
    /* ignore */
  }
  return 'emerald';
}

function applyAccent() {
  if (accent === 'emerald') {
    document.documentElement.removeAttribute('data-accent');
  } else {
    document.documentElement.setAttribute('data-accent', accent);
  }
  atlas.redrawTheme();
}

function cycleAccent() {
  const order: AccentId[] = ['emerald', 'blaze', 'volt', 'cobalt'];
  const names: Record<AccentId, string> = {
    emerald: 'Emerald',
    blaze: 'Strava Blaze',
    volt: 'Track Volt',
    cobalt: 'Pace Cobalt',
  };
  accent = order[(order.indexOf(accent) + 1) % order.length];
  localStorage.setItem('accent', accent);
  applyAccent();
  const menuPanel = document.getElementById('topbar-actions');
  if (allActs.length) {
    buildToolbar();
    refresh();
  } else if (menuPanel) {
    renderMenuPanel(menuPanel, { theme, accent, matchedCount: 0, allCount: 0 });
    bindEmptyMenuHandlers();
  }
  showToast(`Accent: ${names[accent]}`, 'info');
}

applyAccent();

function loadTheme(): 'dark' | 'light' | 'system' {
  try {
    const raw = localStorage.getItem('theme');
    if (raw === 'light' || raw === 'dark') return raw;
  } catch {
    /* ignore */
  }
  return 'system';
}

function saveTheme(nextTheme: 'dark' | 'light' | 'system') {
  theme = nextTheme;
  localStorage.setItem('theme', nextTheme);
  applyTheme();
  if (allActs.length) {
    buildToolbar();
    refresh();
  }
}

function updateTopbarThemeIcon() {
  if (!topbarThemeBtn) return;
  const ico = theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'contrast';
  topbarThemeBtn.innerHTML = icon(ico, 16);
  topbarThemeBtn.title = `Theme: ${t(`theme_${theme}`)} (click to switch)`;
  topbarThemeBtn.setAttribute('aria-label', `Theme: ${t(`theme_${theme}`)}`);
}

function updateTopbarUnitLabel() {
  if (!topbarUnitBtn) return;
  topbarUnitBtn.textContent = units.dist;
}

function applyTheme() {
  if (theme === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', theme);
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    const isLight =
      theme === 'light' ||
      (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: light)').matches);
    meta.content = isLight ? '#f4f6f9' : '#090c10';
  }
  updateTopbarThemeIcon();
  atlas.redrawTheme();
}

applyTheme();

function cycleTheme() {
  const order: Array<'dark' | 'light' | 'system'> = ['dark', 'light', 'system'];
  const next = order[(order.indexOf(theme) + 1) % order.length];
  saveTheme(next);
  showToast(t('theme_changed', { theme: t(`theme_${next}`) }), 'info');
}

let filters: Filters = { ...DEFAULT_FILTERS };
const ctx: DashCtx = { tab: 'overview', sortKey: 'date', sortDir: 'desc', search: '', page: 0 };

// ---- persistence ----
function loadUnits(): Units {
  try {
    const raw = localStorage.getItem('unitPref');
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return { dist: 'km', pace: 'min/km' };
}
function saveUnits() {
  localStorage.setItem('unitPref', JSON.stringify(units));
  updateTopbarUnitLabel();
}
function loadGoals(): Goals {
  try {
    const raw = localStorage.getItem('goals');
    if (raw) {
      const parsed = JSON.parse(raw);
      return { weeklyKm: null, easyPct: 80, riegelExp: 1.06, easyZones: 2, ...parsed };
    }
  } catch {
    /* ignore */
  }
  return { weeklyKm: null, easyPct: 80, riegelExp: 1.06, easyZones: 2 };
}
function saveGoals() {
  localStorage.setItem('goals', JSON.stringify(goals));
}
function loadPrefs(): Preferences {
  const def: Preferences = { weekStart: 'sun' };
  try {
    const raw = localStorage.getItem('prefs');
    if (raw) return { ...def, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return def;
}
function savePrefs() {
  localStorage.setItem('prefs', JSON.stringify(prefs));
}

updateTopbarUnitLabel();

function matches(acts: Activity[]): Activity[] {
  const pre = matchesFilters(acts, filters);
  if (!filters.intensity) return pre;
  const easySet = new Set<string>();
  for (const a of acts) {
    if (isEasy(a)) easySet.add(a.id);
  }
  return pre.filter((a) => {
    const easy = easySet.has(a.id);
    if (filters.intensity === 'easy' && !easy) return false;
    if (filters.intensity === 'hard' && easy) return false;
    return true;
  });
}

function isEasy(a: Activity): boolean {
  const easy = computeEasy([a], cfg, goals.easyZones);
  return easy.basis === 'histogram' ? easy.easyCount > 0 : false;
}

function renderDemoBanner() {
  if (!demoBannerEl) return;
  if (!demoMode) {
    demoBannerEl.hidden = true;
    demoBannerEl.innerHTML = '';
    return;
  }
  demoBannerEl.hidden = false;
  demoBannerEl.innerHTML = `
    <span class="demo-banner-copy">
      ${icon('sparkles', 16)}
      <span><strong>Sample dataset</strong> — 2 seasons of demo runs &amp; rides (not saved locally).</span>
    </span>
    <span class="demo-banner-actions">
      <button type="button" class="demo-banner-btn demo-banner-btn-primary" id="demo-import-btn">Import your export</button>
      <button type="button" class="demo-banner-btn" id="demo-exit-btn">Exit sample</button>
    </span>`;
  document.getElementById('demo-import-btn')?.addEventListener('click', () => fileInput.click());
  document.getElementById('demo-exit-btn')?.addEventListener('click', exitDemoMode);
}

function enterDemoMode() {
  demoMode = true;
  allActs = generateDemoActivities();
  filters = { ...DEFAULT_FILTERS };
  ctx.page = 0;
  setAppHasData(true);
  setDropzoneCompact(true);
  renderDemoBanner();
  buildToolbar();
  refresh();
  showToast(`Loaded ${allActs.length} sample activities`, 'info');
}

function exitDemoMode() {
  demoMode = false;
  allActs = [];
  filters = { ...DEFAULT_FILTERS };
  renderDemoBanner();
  toolbar.hidden = true;
  dashboard.hidden = true;
  dashboard.innerHTML = '';
  if (bannerEl) bannerEl.hidden = true;
  setAppHasData(false);
  setDropzoneCompact(false);
  atlas.setPeekMode(false);
  atlas.updateActivities([]);
  timelineScrubber.update([], '');
  buildNav();
}

function refresh() {
  setCtx(cfg, units, goals, prefs);
  atlas.setUnits(units);
  const hasData = allActs.length > 0;
  setAppHasData(hasData);
  toolbar.hidden = !hasData;
  renderDemoBanner();

  if (!hasData) {
    dashboard.hidden = true;
    dashboard.innerHTML = '';
    if (bannerEl) bannerEl.hidden = true;
    atlas.setPeekMode(false);
    atlas.updateActivities([]);
    timelineScrubber.update([], '');
    return;
  }

  timelineScrubber.update(allActs, filters.to);
  const matched = matches(allActs);
  atlas.updateActivities(matched);
  atlas.setPaused(ctx.tab === 'heatmap');
  renderBannerFor(matched.length);
  renderDashboard(dashboard, matched, ctx);
  updateMeter();
}

let bannerEl: HTMLElement | null = null;
function renderBannerFor(matchedCount: number) {
  if (!bannerEl) {
    bannerEl = document.createElement('div');
    bannerEl.id = 'data-banner';
    dashboard.parentElement!.insertBefore(bannerEl, dashboard);
  }
  const newestDate = allActs.reduce<string | null>(
    (max, a) => (a.date && (!max || a.date > max) ? a.date : max),
    null,
  );
  renderBanner(
    bannerEl,
    { totalCount: allActs.length, matchedCount, newestDate, today: todayLocal() },
    resetFilters,
  );
}

function updateMeter() {
  const matched = matches(allActs);
  const el = toolbar.querySelector('.tb-meter');
  if (el) el.textContent = formatStorageMeter(matched.length, null, computeTypeBreakdown(matched));
  if (navigator.storage?.estimate && !demoMode) {
    navigator.storage
      .estimate()
      .then((est) => {
        const meter = toolbar.querySelector('.tb-meter');
        if (meter && typeof est.usage === 'number') {
          meter.textContent = formatStorageMeter(
            matched.length,
            est.usage,
            computeTypeBreakdown(matched),
          );
        }
      })
      .catch(() => {
        /* keep counts-only meter */
      });
  }
}

// ---- nav (tabs) ----
function toggleMapPeek() {
  const next = !atlas.isPeekMode();
  if (next && ctx.tab === 'heatmap') {
    atlas.setPeekMode(false);
    return;
  }
  atlas.setPeekMode(next);
  buildNav();
}

function buildNav() {
  applyShellI18n();
  buildNavView(nav, ctx.tab, selectTab, {
    peekActive: atlas.isPeekMode(),
    onTogglePeek: toggleMapPeek,
  });
}

function selectTab(next: TabId): void {
  if (atlas.isPeekMode()) atlas.setPeekMode(false);
  if (window.location.hash !== toHash(next)) {
    window.location.hash = toHash(next);
  } else {
    ctx.tab = next;
    buildNav();
    if (allActs.length) refresh();
  }
}

function syncTabFromHash(): void {
  const tab = parseHash(window.location.hash);
  if (tab !== ctx.tab) {
    ctx.tab = tab;
    buildNav();
    if (allActs.length) refresh();
  }
}
window.addEventListener('hashchange', syncTabFromHash);

// ---- filter clearing helper ----
function clearSingleFilter(key: string) {
  switch (key) {
    case 'search':
      filters.search = '';
      ctx.search = '';
      break;
    case 'type':
      filters.type = '';
      break;
    case 'range':
      filters.range = 'all';
      break;
    case 'weekday':
      filters.weekday = '';
      break;
    case 'intensity':
      filters.intensity = '';
      break;
    case 'hasRoute':
      filters.hasRoute = null;
      break;
    case 'minKm':
      filters.minKm = 0;
      break;
    case 'maxKm':
      filters.maxKm = 0;
      break;
    case 'minGain':
      filters.minGain = 0;
      break;
    case 'minPace':
      filters.minPace = 0;
      break;
    case 'maxPace':
      filters.maxPace = 0;
      break;
    case 'from':
      filters.from = '';
      break;
    case 'to':
      filters.to = '';
      break;
  }
  buildToolbar();
  refresh();
}

// ---- modals helpers ----
function openZones() {
  openZoneSettings(
    cfg,
    (c) => {
      cfg = c;
      saveZones(cfg);
      setCtx(cfg, units, goals, prefs);
      refresh();
      showToast(t('zones_saved'), 'success');
    },
    () => {
      cfg = JSON.parse(JSON.stringify(DEFAULT_ZONES));
      saveZones(cfg);
      refresh();
      showToast(t('zones_reset_done'), 'success');
    },
  );
}

function openGoals() {
  openGoalsDialog(goals, (g) => {
    goals = g;
    saveGoals();
    refresh();
    showToast(t('goals_saved'), 'success');
  });
}

// ---- toolbar ----
function buildToolbar() {
  const activeCount = countActiveFilters(filters);
  // Default advanced filter drawer to collapsed unless explicitly expanded
  const collapsed = localStorage.getItem('filterCollapsed') !== '0';
  const matched = matches(allActs);
  renderToolbar(toolbar, {
    acts: allActs,
    matched,
    filters,
    units,
    prefs,
    activeCount,
    collapsed,
  });
  const menuPanel = document.getElementById('topbar-actions');
  if (menuPanel) {
    renderMenuPanel(menuPanel, {
      theme,
      accent,
      matchedCount: matched.length,
      allCount: allActs.length,
    });
  }

  updateMeter();
  updateTopbarUnitLabel();

  const bind = (id: string, fn: (v: string) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) return;
    const ev =
      el instanceof HTMLInputElement && el.type === 'number'
        ? 'change'
        : el instanceof HTMLSelectElement
          ? 'change'
          : 'input';
    el.addEventListener(ev, () => fn(el.value));
  };

  const search = document.getElementById('t-search') as HTMLInputElement;
  let tmr: number | undefined;
  search.addEventListener('input', () => {
    window.clearTimeout(tmr);
    tmr = window.setTimeout(() => {
      filters.search = search.value;
      ctx.search = search.value;
      refresh();
    }, 180);
  });

  // Segmented time range pills
  toolbar.querySelectorAll<HTMLButtonElement>('.tb-range-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.range || 'all';
      filters.range = val;
      buildToolbar();
      refresh();
    });
  });

  // Quick runner filter presets
  toolbar.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.preset;
      if (id === 'long') {
        const active = filters.type === 'Run' && filters.minKm >= 15;
        filters.type = active ? '' : 'Run';
        filters.minKm = active ? 0 : 15;
      } else if (id === 'hard') {
        filters.intensity = filters.intensity === 'hard' ? '' : 'hard';
      } else if (id === 'hilly') {
        filters.minGain = filters.minGain >= 150 ? 0 : 150;
      } else if (id === 'gps') {
        filters.hasRoute = filters.hasRoute === true ? null : true;
      } else if (id === '30d') {
        const active = Boolean(filters.from) && !filters.to && filters.range === 'all';
        if (active) {
          filters.from = '';
        } else {
          const d = new Date(todayLocal() + 'T00:00:00');
          d.setDate(d.getDate() - 30);
          filters.range = 'all';
          filters.from = toLocalDate(d.getTime());
          filters.to = '';
        }
      }
      buildToolbar();
      refresh();
    });
  });

  // Removable active filter chips
  toolbar.querySelectorAll<HTMLButtonElement>('[data-clear-filter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const key = chip.dataset.clearFilter;
      if (key) clearSingleFilter(key);
    });
  });

  bind('t-type', (v) => {
    filters.type = v;
    buildToolbar();
    refresh();
  });
  bind('t-range', (v) => {
    filters.range = v;
    buildToolbar();
    refresh();
  });
  bind('t-weekday', (v) => {
    filters.weekday = v;
    buildToolbar();
    refresh();
  });
  bind('t-intensity', (v) => {
    filters.intensity = v;
    buildToolbar();
    refresh();
  });
  bind('t-route', (v) => {
    filters.hasRoute = v === '' ? null : v === 'yes';
    buildToolbar();
    refresh();
  });
  bind('t-minkm', (v) => {
    filters.minKm = Number(v) || 0;
    buildToolbar();
    refresh();
  });
  bind('t-maxkm', (v) => {
    filters.maxKm = Number(v) || 0;
    buildToolbar();
    refresh();
  });
  bind('t-mingain', (v) => {
    filters.minGain = Number(v) || 0;
    buildToolbar();
    refresh();
  });
  bind('t-minpace', (v) => {
    filters.minPace = Number(v) || 0;
    buildToolbar();
    refresh();
  });
  bind('t-maxpace', (v) => {
    filters.maxPace = Number(v) || 0;
    buildToolbar();
    refresh();
  });
  bind('t-from', (v) => {
    filters.from = v;
    buildToolbar();
    refresh();
  });
  bind('t-to', (v) => {
    filters.to = v;
    buildToolbar();
    refresh();
  });
  (document.getElementById('t-unit') as HTMLSelectElement).addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value as 'km' | 'mi';
    units = { dist: v, pace: v === 'mi' ? 'min/mi' : 'min/km' };
    saveUnits();
    refresh();
  });
  (document.getElementById('t-weekstart') as HTMLSelectElement).addEventListener('change', (e) => {
    prefs.weekStart = (e.target as HTMLSelectElement).value as 'sun' | 'mon';
    savePrefs();
    refresh();
  });
  document.getElementById('btn-reset')!.addEventListener('click', resetFilters);
  const toggle = document.getElementById('t-toggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      const body = toolbar.querySelector<HTMLElement>('.tb-body');
      const isCollapsed = body?.classList.contains('collapsed') ?? true;
      if (body) body.classList.toggle('collapsed', !isCollapsed);
      toggle.classList.toggle('open', isCollapsed);
      toggle.setAttribute('aria-expanded', String(isCollapsed));
      localStorage.setItem('filterCollapsed', isCollapsed ? '0' : '1');
      const caret = toggle.querySelector('.caret');
      if (caret)
        caret.innerHTML = isCollapsed ? icon('chevron-down', 13) : icon('chevron-right', 13);
    });
  }
  const resetHead = document.getElementById('btn-reset-head');
  if (resetHead) resetHead.addEventListener('click', resetFilters);

  // Menu actions
  const aboutBtn = document.getElementById('btn-about');
  if (aboutBtn) aboutBtn.addEventListener('click', openAbout);
  document.getElementById('btn-backup')!.addEventListener('click', onBackup);
  document.getElementById('btn-restore')!.addEventListener('click', onRestore);
  document.getElementById('btn-clear')!.addEventListener('click', () =>
    openClearData(allActs.length, {
      onBackupFirst: async () => {
        await onBackup();
        await clearAllData();
        resetAllState();
        showToast(t('clear_done'), 'success');
      },
      onClearActivities: async () => {
        if (!demoMode) await clearActivities();
        demoMode = false;
        allActs = [];
        buildToolbar();
        setDropzoneCompact(false);
        refresh();
        showToast(t('clear_done'), 'success');
      },
      onClearSettings: () => {
        clearSettings();
        cfg = loadZones();
        goals = loadGoals();
        units = loadUnits();
        prefs = loadPrefs();
        buildToolbar();
        refresh();
        showToast(t('zones_reset_done'), 'success');
      },
      onClearAll: async () => {
        if (!demoMode) await clearAllData();
        resetAllState();
        showToast(t('clear_done'), 'success');
      },
    }),
  );
  document.getElementById('btn-bulk-del')!.addEventListener('click', () => {
    const ids = matches(allActs).map((a) => a.id);
    openBulkDelete(
      ids,
      allActs,
      () => void onBackup(),
      async (delIds) => {
        try {
          if (demoMode) {
            const set = new Set(delIds);
            allActs = allActs.filter((a) => !set.has(a.id));
          } else {
            await bulkDeleteActivities(delIds);
            allActs = await loadActivities();
          }
          ctx.page = 0;
          buildToolbar();
          refresh();
          showToast(t('clear_done'), 'success');
        } catch (e) {
          showToast(t('restore_fail', { e: e instanceof Error ? e.message : String(e) }), 'error');
          throw e;
        }
      },
    );
  });
  document.getElementById('btn-export-filtered')!.addEventListener('click', async () => {
    const subset = matches(allActs);
    if (!subset.length) return;
    const bundle = buildFilteredBundle(await exportBackup(), subset);
    const json = JSON.stringify(bundle, null, 2);
    if (!(await confirmLargeExport(json))) return;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `strava-filtered-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(t('backup_done'), 'success');
  });
  document.getElementById('btn-zones')!.addEventListener('click', openZones);
  document.getElementById('btn-goals')!.addEventListener('click', openGoals);
  document.getElementById('btn-diag')!.addEventListener('click', onDiagnostics);
  document.getElementById('btn-theme')!.addEventListener('click', cycleTheme);
  document.getElementById('btn-accent')?.addEventListener('click', cycleAccent);
}

function resetFilters() {
  filters = { ...DEFAULT_FILTERS };
  ctx.search = '';
  buildToolbar();
  refresh();
}

// ---- diagnostics ----
function onDiagnostics() {
  const withDist = allActs.filter((a) => a.distanceKm != null && a.distanceKm > 0);
  const runs = allActs.filter((a) => /run/i.test(a.type || ''));
  const runsWithDist = runs.filter((a) => a.distanceKm != null && a.distanceKm > 0);
  const sampleRow = allActs[0]
    ? {
        type: allActs[0].type,
        date: allActs[0].date,
        distanceKm: allActs[0].distanceKm,
      }
    : null;
  const firstRuns = runs
    .slice(0, 5)
    .map((a) => ({ type: a.type, date: a.date, distanceKm: a.distanceKm }));
  const diag = {
    totalActivities: allActs.length,
    activitiesWithDistance: withDist.length,
    totalDistanceKm: +withDist.reduce((s, a) => s + (a.distanceKm ?? 0), 0).toFixed(1),
    runActivities: runs.length,
    runActivitiesWithDistance: runsWithDist.length,
    sampleRow,
    firstRuns,
    note: 'If activitiesWithDistance is 0 but your CSV has Distance values, the Distance column is not being parsed. Check the CSV header row.',
  };
  const blob = new Blob([JSON.stringify(diag, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `strava-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(t('diag_done', { total: allActs.length, withDist: withDist.length }), 'info');
}

// ---- backup / restore ----
async function confirmLargeExport(json: string): Promise<boolean> {
  const sizeMB = new Blob([json]).size / (1024 * 1024);
  if (sizeMB > 50) {
    return openConfirmDialog(
      'Large backup file',
      t('backup_large', { size: sizeMB.toFixed(1) }) ||
        `Backup is ${sizeMB.toFixed(1)} MB. This may take a while to download and restore. Continue?`,
      'Export anyway',
    );
  }
  return true;
}

async function onBackup() {
  const bundle = await exportBackup();
  const json = JSON.stringify(bundle, null, 2);
  if (!(await confirmLargeExport(json))) return;
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `strava-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(t('backup_done'), 'success');
}

function onRestore() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json';
  inp.addEventListener('change', async () => {
    const f = inp.files?.[0];
    if (!f) return;
    try {
      const bundle = JSON.parse(await f.text());
      const n = await importBackup(bundle);
      demoMode = false;
      allActs = await loadActivities();
      cfg = loadZones();
      goals = loadGoals();
      units = loadUnits();
      prefs = loadPrefs();
      setDropzoneCompact(true);
      buildToolbar();
      refresh();
      showToast(t('restore_done', { n }), 'success');
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const key = msg.includes('unsupported version')
        ? 'restore_bad_version'
        : msg.includes('missing activities') ||
            msg.includes('not a JSON') ||
            msg.includes('missing its id')
          ? 'restore_bad_shape'
          : null;
      showToast(key ? t(key) : t('restore_fail', { e: msg }), 'error');
    }
  });
  inp.click();
}

function resetAllState() {
  demoMode = false;
  allActs = [];
  cfg = { ...DEFAULT_ZONES, zones: DEFAULT_ZONES.zones.map((z) => ({ ...z })) };
  units = { dist: 'km', pace: 'min/km' };
  goals = { weeklyKm: null, easyPct: 80, riegelExp: 1.06, easyZones: 2 };
  prefs = { weekStart: 'sun' };
  updateTopbarUnitLabel();
  buildToolbar();
  setDropzoneCompact(false);
  refresh();
}

// ---- ingest ----
async function handleFiles(files: File[] | FileList) {
  try {
    setStatus(t('st_parsing'), 'info');
    showProgress(0, 1, '');
    const summary = await runIngest(files, (p) => showProgress(p.done, p.total, p.phase));
    hideProgress();
    const acts = summary.activities;
    if (!acts.length) {
      showToast(t('st_no_acts'), 'error');
      return;
    }
    demoMode = false;
    await saveActivities(acts);
    allActs = await loadActivities();
    cfg = loadZones();
    buildToolbar();
    setDropzoneCompact(true);
    refresh();
    if (summary.issues.length) {
      console.warn(
        `Strava Offline: skipped ${summary.issues.length} file(s) during import:`,
        summary.issues,
      );
      showToast(
        t('st_imported_skip', { n: acts.length, skipped: summary.issues.length }),
        'success',
        6000,
      );
    } else {
      showToast(t('st_imported', { n: acts.length }), 'success');
    }
  } catch (e) {
    hideProgress();
    showToast(t('st_import_fail', { e: e instanceof Error ? e.message : String(e) }), 'error');
  }
}

// ---- Topbar quick controls & Drag-and-Drop ----
pickBtn.addEventListener('click', () => fileInput.click());
demoBtn?.addEventListener('click', enterDemoMode);
topbarWrappedBtn?.addEventListener('click', () => openSeasonWrapped(allActs, cfg, units));
topbarImportBtn?.addEventListener('click', () => fileInput.click());
topbarThemeBtn?.addEventListener('click', cycleTheme);
topbarShortcutsBtn?.addEventListener('click', openShortcutsOverlay);
topbarUnitBtn?.addEventListener('click', () => {
  const nextDist = units.dist === 'km' ? 'mi' : 'km';
  units = { dist: nextDist, pace: nextDist === 'mi' ? 'min/mi' : 'min/km' };
  saveUnits();
  buildToolbar();
  refresh();
});

const pickMini = document.getElementById('pick-btn-mini');
if (pickMini) pickMini.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  if (fileInput.files) handleFiles(fileInput.files);
  fileInput.value = '';
});
['dragenter', 'dragover'].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.add('drag');
  }),
);
['dragleave', 'drop'].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag');
  }),
);
dropzone.addEventListener('drop', (e) => {
  const dt = (e as DragEvent).dataTransfer;
  if (dt && dt.files.length) handleFiles(dt.files);
});

let docDragDepth = 0;
['dragenter', 'dragover'].forEach((ev) =>
  document.addEventListener(ev, (e) => {
    const de = e as DragEvent;
    if (de.dataTransfer && Array.from(de.dataTransfer.types).includes('Files')) {
      docDragDepth++;
      dropzone.classList.add('drag');
    }
  }),
);
['dragleave', 'drop'].forEach((ev) =>
  document.addEventListener(ev, () => {
    docDragDepth = Math.max(0, docDragDepth - 1);
    if (docDragDepth === 0) {
      dropzone.classList.remove('drag');
      if (allActs.length) setDropzoneCompact(true);
    }
  }),
);

onCtxChange(dashboard, refresh);

// ---- Undoable single-activity deletion ----
let lastDeleted: Activity | null = null;
let undoTimer = 0;

function restoreLastDeleted() {
  if (!lastDeleted) return;
  const copy = lastDeleted;
  lastDeleted = null;
  window.clearTimeout(undoTimer);
  if (demoMode) {
    allActs = [...allActs, copy].sort((a, b) => b.ts - a.ts);
    setDropzoneCompact(true);
    buildToolbar();
    refresh();
    showToast(t('st_imported', { n: 1 }), 'success');
    return;
  }
  saveActivities([copy]).then(() => {
    loadActivities().then((acts) => {
      allActs = acts;
      setDropzoneCompact(true);
      buildToolbar();
      refresh();
      showToast(t('st_imported', { n: 1 }), 'success');
    });
  });
}

async function deleteSingleActivity(id: string) {
  const target = allActs.find((a) => a.id === id);
  if (!target) return;
  openDeleteConfirm(target, async () => {
    lastDeleted = { ...target };
    window.clearTimeout(undoTimer);
    try {
      if (demoMode) {
        allActs = allActs.filter((a) => a.id !== id);
      } else {
        await deleteActivity(id);
        allActs = await loadActivities();
      }
      if (allActs.length === 0) {
        demoMode = false;
        setDropzoneCompact(false);
      }
      buildToolbar();
      refresh();
      showToast('Activity deleted', 'info', 8000, {
        label: 'Undo',
        onClick: restoreLastDeleted,
      });
      undoTimer = window.setTimeout(() => {
        lastDeleted = null;
      }, 8000);
    } catch (e) {
      lastDeleted = null;
      showToast(t('restore_fail', { e: e instanceof Error ? e.message : String(e) }), 'error');
    }
  });
}

dashboard.addEventListener('delchange', (e) => {
  const id = (e as CustomEvent).detail?.id as string | undefined;
  if (id) deleteSingleActivity(id);
});
dashboard.addEventListener('openzones', openZones);
dashboard.addEventListener('opengoals', openGoals);
dashboard.addEventListener('applymonthfilter', (e) => {
  const detail = (e as CustomEvent).detail as { from?: string; to?: string } | undefined;
  if (!detail?.from || !detail?.to) return;
  filters.range = 'all';
  filters.from = detail.from;
  filters.to = detail.to;
  buildToolbar();
  refresh();
  showToast(`Filtered to ${detail.from.slice(0, 7)}`, 'info');
});

// Recover cleanly if a newly deployed build invalidates a cached Vite chunk
window.addEventListener('vite:preloadError', (ev) => {
  ev.preventDefault();
  const key = 'strava_chunk_reload';
  if (!sessionStorage.getItem(key)) {
    sessionStorage.setItem(key, '1');
    window.location.reload();
  }
});

// Global error boundary
window.addEventListener('error', (ev) => {
  const msg = ev.message || 'Unknown error';
  console.error('Uncaught error:', ev.error);
  statusEl.textContent = t('error_generic', { message: msg }) || `Error: ${msg}`;
  statusEl.className = 'status err';
  statusEl.hidden = false;
});

window.addEventListener('unhandledrejection', (ev) => {
  const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
  console.error('Unhandled rejection:', ev.reason);
  statusEl.textContent = t('error_generic', { message: msg }) || `Error: ${msg}`;
  statusEl.className = 'status err';
  statusEl.hidden = false;
});

// Keyboard shortcuts
document.addEventListener('keydown', (ev) => {
  if (
    ev.target instanceof HTMLInputElement ||
    ev.target instanceof HTMLTextAreaElement ||
    ev.target instanceof HTMLSelectElement
  )
    return;

  if (ev.key === 'Escape' && atlas.isPeekMode()) {
    ev.preventDefault();
    atlas.setPeekMode(false);
    buildNav();
    return;
  }

  if (ev.key === '?') {
    ev.preventDefault();
    openShortcutsOverlay();
    return;
  }

  if (ev.key === '/') {
    ev.preventDefault();
    const searchInput = document.querySelector(
      '.toolbar input[type="search"]',
    ) as HTMLInputElement | null;
    if (searchInput) searchInput.focus();
    return;
  }

  const num = parseInt(ev.key, 10);
  if (num >= 1 && num <= TABS.length && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    ev.preventDefault();
    ctx.page = 0;
    selectTab(TABS[num - 1]);
    return;
  }

  if ((ev.key === 'u' || ev.key === 'U') && lastDeleted) {
    restoreLastDeleted();
  }
});

// ---- boot ----
function bindEmptyMenuHandlers() {
  document.getElementById('btn-about')?.addEventListener('click', openAbout);
  document.getElementById('btn-restore')?.addEventListener('click', onRestore);
  document.getElementById('btn-zones')?.addEventListener('click', openZones);
  document.getElementById('btn-goals')?.addEventListener('click', openGoals);
  document.getElementById('btn-theme')?.addEventListener('click', cycleTheme);
  document.getElementById('btn-accent')?.addEventListener('click', cycleAccent);
}

// Render empty-state menu once so Menu button works even before importing data
const initialMenuPanel = document.getElementById('topbar-actions');
if (initialMenuPanel) {
  renderMenuPanel(initialMenuPanel, { theme, accent, matchedCount: 0, allCount: 0 });
  bindEmptyMenuHandlers();
}

ctx.tab = parseHash(window.location.hash);
loadActivities().then((acts) => {
  if (acts.length) {
    allActs = acts;
    buildToolbar();
    setDropzoneCompact(true);
    refresh();
    setStatus(t('st_loaded', { n: acts.length }), 'ok');
  }
});
buildNav();
initMenu();
