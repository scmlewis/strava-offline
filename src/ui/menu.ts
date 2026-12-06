import { t } from '../i18n.ts';
import { icon, type IconName } from '../icons.ts';

/**
 * Topbar Menu: markup and behaviour.
 *
 * Markup is rendered from one source on every toolbar build, so the actions are
 * never moved around the DOM (the old approach detached them on re-render).
 * Element ids are unchanged, so the handlers wired in main.ts keep working.
 *
 * Behaviour is a controlled disclosure: open state lives in `data-open`, not in
 * a native <details>. It closes on outside click, Escape, choosing an item, and
 * route change. Arrow keys move between items. Closing returns focus to the
 * toggle when focus was inside the menu.
 */

export interface MenuRenderDeps {
  theme: string;
  accent?: string;
  matchedCount: number;
  allCount: number;
}

interface MenuItemSpec {
  id: string;
  label: string;
  icon: IconName;
  disabled?: boolean;
  danger?: boolean;
}

function itemHtml(spec: MenuItemSpec): string {
  const cls = `menu-item${spec.danger ? ' menu-item-danger' : ''}`;
  return `<button id="${spec.id}" data-testid="${spec.id}" data-menu-item type="button" class="${cls}"${spec.disabled ? ' disabled' : ''}>
      <span class="menu-item-ico">${icon(spec.icon, 18)}</span><span class="menu-item-label">${spec.label}</span>
    </button>`;
}

function groupHtml(key: string, title: string, items: MenuItemSpec[], danger = false): string {
  return `<section class="menu-group${danger ? ' menu-group-danger' : ''}" data-testid="menu-group-${key}" aria-labelledby="menu-h-${key}">
      <h3 class="menu-group-title" id="menu-h-${key}">${title}</h3>
      <div class="menu-group-items">${items.map(itemHtml).join('')}</div>
    </section>`;
}

/** Render the menu's contents into the panel element. Called on every toolbar build. */
export function renderMenuPanel(panel: HTMLElement, d: MenuRenderDeps): void {
  // innerHTML is safe here: the markup is static, and only t() strings, the theme
  // key (a fixed set) and integer counts are interpolated. No user-provided text.
  const themeLabel = `Theme: ${t(`theme_${d.theme}`)}`;
  const accentNames: Record<string, string> = {
    emerald: 'Emerald',
    blaze: 'Strava Blaze',
    volt: 'Track Volt',
    cobalt: 'Pace Cobalt',
  };
  const accentLabel = `Accent: ${accentNames[d.accent || 'emerald'] || 'Emerald'}`;
  const deleteEnabled = d.matchedCount > 0 && d.matchedCount < d.allCount;

  panel.innerHTML = `<div class="menu-panel-inner">
    ${groupHtml('data', 'Data', [
      { id: 'btn-backup', label: t('backup'), icon: 'download' },
      { id: 'btn-restore', label: t('restore'), icon: 'upload' },
      { id: 'btn-export-filtered', label: t('export_filtered'), icon: 'download', disabled: d.matchedCount === 0 },
      { id: 'btn-diag', label: t('diagnostics'), icon: 'list' },
    ])}
    ${groupHtml('settings', 'Settings', [
      { id: 'btn-zones', label: t('zones'), icon: 'heart' },
      { id: 'btn-goals', label: t('goals'), icon: 'target' },
      { id: 'btn-theme', label: themeLabel, icon: 'contrast' },
      { id: 'btn-accent', label: accentLabel, icon: 'palette' },
      { id: 'btn-about', label: t('about'), icon: 'info' },
    ])}
    ${groupHtml(
      'danger-zone',
      'Danger zone',
      [
        { id: 'btn-bulk-del', label: `${t('bulk_delete')} (${d.matchedCount})`, icon: 'trash', disabled: !deleteEnabled, danger: true },
        { id: 'btn-clear', label: t('clear_data'), icon: 'trash', danger: true },
      ],
      true,
    )}
  </div>`;

  // Keep the theme button's accessible name in sync with the current theme.
  const theme = panel.querySelector<HTMLButtonElement>('#btn-theme');
  if (theme) theme.setAttribute('aria-label', themeLabel);
}

function items(panel: HTMLElement): HTMLButtonElement[] {
  return [...panel.querySelectorAll<HTMLButtonElement>('button[data-menu-item]:not([disabled])')];
}

/** Wire the disclosure once at startup. Safe to call once; re-renders keep the listeners. */
export function initMenu(): void {
  const root = document.getElementById('topbar-menu');
  const toggle = document.getElementById('topbar-menu-toggle') as HTMLButtonElement | null;
  const panel = document.getElementById('topbar-actions');
  if (!root || !toggle || !panel) return;

  // Phone: the panel and backdrop move to <body>, so no ancestor transform or
  // overflow can clip the bottom sheet. Desktop: the panel stays in the header
  // and expands in place.
  const phone = window.matchMedia('(max-width: 899px)');
  const backdrop = document.createElement('div');
  backdrop.className = 'menu-backdrop';
  backdrop.dataset.open = 'false';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.addEventListener('click', () => setOpen(false));

  const place = () => {
    if (phone.matches) {
      document.body.append(backdrop, panel);
    } else {
      root.append(panel);
    }
  };
  phone.addEventListener('change', place);
  document.body.append(backdrop);
  place();

  const isOpen = () => panel.dataset.open === 'true';

  const setOpen = (open: boolean) => {
    if (open === isOpen()) return;
    panel.dataset.open = String(open);
    backdrop.dataset.open = String(open);
    root.dataset.open = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    panel.inert = !open;
    if (!open && panel.contains(document.activeElement)) toggle.focus();
  };

  toggle.addEventListener('click', () => setOpen(!isOpen()));

  // Outside click closes. The panel may live in <body> on phones, so check both.
  document.addEventListener('click', (e) => {
    const target = e.target as Node;
    if (isOpen() && !root.contains(target) && !panel.contains(target)) setOpen(false);
  });

  document.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.key === 'Escape') {
      setOpen(false);
      toggle.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = items(panel);
    if (list.length === 0) return;
    const current = list.indexOf(document.activeElement as HTMLButtonElement);
    if (current === -1 && document.activeElement === toggle) {
      e.preventDefault();
      list[e.key === 'ArrowDown' ? 0 : list.length - 1].focus();
      return;
    }
    if (current === -1) return;
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? (current + 1) % list.length : (current - 1 + list.length) % list.length;
    list[next].focus();
  });

  // Choosing an action closes the menu (the action itself still runs).
  panel.addEventListener('click', (e) => {
    if ((e.target as Element).closest('button[data-menu-item]')) setOpen(false);
  });

  window.addEventListener('hashchange', () => setOpen(false));

  panel.inert = true;
}
