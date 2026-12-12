import { TABS } from './router.ts';
import type { TabId } from './store.ts';
import { t } from '../i18n.ts';
import { icon, type IconName } from '../icons.ts';

const NAV_ICONS: Record<TabId, IconName> = {
  overview: 'overview',
  heatmap: 'map',
  volume: 'activity',
  load: 'flame',
  zones: 'heart',
  perf: 'star',
  log: 'list',
};

const NAV_LABEL_KEYS: Record<TabId, string> = {
  overview: 'nav_overview',
  heatmap: 'nav_heatmap',
  volume: 'nav_volume',
  load: 'nav_load',
  zones: 'nav_zones',
  perf: 'nav_perf',
  log: 'nav_log',
};

/**
 * Phone bottom bar shows these four; the rest move into the "More" sheet on
 * narrow screens (CSS in responsive.css). The desktop sidebar always lists all.
 */
const PRIMARY: TabId[] = ['overview', 'heatmap', 'load', 'log'];

let outsideClickBound = false;

function closeSheet(nav: HTMLElement): void {
  const sheet = nav.querySelector<HTMLElement>('.nav-sheet');
  const more = nav.querySelector<HTMLButtonElement>('.nav-more');
  if (sheet) sheet.hidden = true;
  if (more) more.setAttribute('aria-expanded', 'false');
}

export interface NavDockOpts {
  peekActive?: boolean;
  onTogglePeek?: () => void;
}

export function buildNav(
  nav: HTMLElement,
  active: TabId,
  onSelect: (t: TabId) => void,
  opts?: NavDockOpts,
): void {
  // Static icon markup and i18n labels only; no user-provided text reaches innerHTML here.
  const tabButton = (id: TabId, extraClass: string) => {
    const shortcutNum = TABS.indexOf(id) + 1;
    return `<button type="button" class="${extraClass}${active === id ? ' active' : ''}" data-tab="${id}" data-testid="nav-tab-${id}" style="--tab-order:${shortcutNum}"${active === id ? ' aria-current="page"' : ''}>
      <span class="nav-ico">${icon(NAV_ICONS[id], 18)}</span><span class="nav-lbl">${t(NAV_LABEL_KEYS[id])}</span><span class="nav-kbd" aria-hidden="true">${shortcutNum}</span>
    </button>`;
  };

  const secondary = TABS.filter((id) => !PRIMARY.includes(id));
  const moreActive = secondary.includes(active);
  const peekHtml = opts?.onTogglePeek
    ? `<span class="nav-dock-sep" aria-hidden="true"></span><button type="button" class="nav-peek-btn${opts.peekActive ? ' active' : ''}" data-testid="map-peek-btn" aria-pressed="${Boolean(opts.peekActive)}" title="Peek behind glass sheets to admire your glowing GPS atlas (Esc to return)">${icon('eye', 16)}<span>${opts.peekActive ? 'Exit Peek' : 'Peek Map'}</span></button>`
    : '';

  nav.innerHTML =
    TABS.filter((id) => PRIMARY.includes(id))
      .map((id) => tabButton(id, 'nav-tab'))
      .join('') +
    `<button type="button" class="nav-more${moreActive ? ' active' : ''}" data-testid="nav-more" aria-haspopup="true" aria-expanded="false">
      <span class="nav-ico">${icon('more', 18)}</span><span class="nav-lbl">More</span>
    </button>` +
    `<div class="nav-sheet" data-testid="nav-sheet" hidden>${secondary
      .map((id) => tabButton(id, 'nav-tab nav-sheet-item'))
      .join('')}</div>` +
    peekHtml;

  nav.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      closeSheet(nav);
      onSelect(b.dataset.tab as TabId);
    });
  });

  if (opts?.onTogglePeek) {
    nav.querySelector<HTMLButtonElement>('[data-testid="map-peek-btn"]')?.addEventListener('click', () => {
      opts.onTogglePeek?.();
    });
  }

  const more = nav.querySelector<HTMLButtonElement>('.nav-more');
  const sheet = nav.querySelector<HTMLElement>('.nav-sheet');
  more?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = sheet?.hidden ?? false;
    if (sheet) sheet.hidden = !opening;
    more.setAttribute('aria-expanded', String(opening));
  });

  if (!outsideClickBound) {
    outsideClickBound = true;
    document.addEventListener('click', (e) => {
      const target = e.target as Element | null;
      const navEl = document.getElementById('nav');
      if (navEl && target && !target.closest?.('#nav .nav-sheet, #nav .nav-more')) {
        closeSheet(navEl);
      }
    });
  }
}
