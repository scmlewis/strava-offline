import type { Activity, Goals } from '../data/types.ts';
import { computeTypeBreakdown } from '../data/db.ts';
import { zoneBpm, type ZonesConfig } from '../data/zones.ts';
import { t } from '../i18n.ts';
import { icon } from '../icons.ts';
import { esc } from '../utils.ts';
import { TABS } from './router.ts';

const ZONE_COLORS = ['#7a8299', '#34d399', '#fbbf24', '#fb923c', '#f87171'];

export function shouldDismissOnKey(key: string): boolean {
  return key === 'Escape';
}

export interface OpenModalOpts {
  onClose?: () => void;
  modalClass?: string;
}

export function openModal(html: string, opts: OpenModalOpts = {}): () => void {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const cls = opts.modalClass ? `modal ${opts.modalClass}` : 'modal';
  overlay.innerHTML = `<div class="${cls}" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(overlay);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (shouldDismissOnKey(e.key)) close();
  };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector<HTMLElement>('button, input')?.focus();
  return close;
}

// ---- Generic confirmation dialog (replaces window.confirm) ----
export function openConfirmDialog(
  title: string,
  message: string,
  confirmLabel = 'Continue',
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const close = openModal(
      `<h3>${esc(title)}</h3>
      <p>${esc(message)}</p>
      <div class="modal-actions">
        <button id="cfm-ok" type="button">${esc(confirmLabel)}</button>
        <button id="cfm-cancel" type="button" class="secondary">${t('zones_cancel')}</button>
      </div>`,
      { onClose: () => finish(false) },
    );
    document.getElementById('cfm-ok')!.addEventListener('click', () => {
      finish(true);
      close();
    });
    document.getElementById('cfm-cancel')!.addEventListener('click', () => {
      finish(false);
      close();
    });
  });
}

// ---- Clear data modal ----
export interface ClearDataActions {
  onBackupFirst: () => Promise<void>;
  onClearActivities: () => Promise<void>;
  onClearSettings: () => void;
  onClearAll: () => Promise<void>;
}

export function openClearData(count: number, actions: ClearDataActions): void {
  const close = openModal(`
      <h3>${icon('trash', 18)} ${t('clear_title')}</h3>
      <p>${t('clear_confirm', { n: count })}</p>
      <div class="modal-actions">
        <button id="clear-backup" type="button">${icon('download', 14)} ${t('clear_backup_first')}</button>
        <button id="clear-acts" type="button" class="secondary">${t('reset_activities')}</button>
        <button id="clear-settings" type="button" class="secondary">${t('reset_settings')}</button>
        <button id="clear-go" type="button" class="danger">${t('reset_everything')}</button>
        <button id="clear-cancel" type="button" class="secondary">${t('zones_cancel')}</button>
      </div>`);
  document.getElementById('clear-cancel')!.addEventListener('click', close);
  document.getElementById('clear-backup')!.addEventListener('click', async () => {
    await actions.onBackupFirst();
    close();
  });
  document.getElementById('clear-acts')!.addEventListener('click', async () => {
    await actions.onClearActivities();
    close();
  });
  document.getElementById('clear-settings')!.addEventListener('click', () => {
    actions.onClearSettings();
    close();
  });
  document.getElementById('clear-go')!.addEventListener('click', async () => {
    await actions.onClearAll();
    close();
  });
}

// ---- Bulk delete modal ----
export function openBulkDelete(
  ids: string[],
  acts: Activity[],
  onBackup: () => void,
  onDelete: (ids: string[]) => Promise<void>,
): void {
  if (!ids.length) return;
  const matched = acts.filter((a) => ids.includes(a.id));
  const breakdown = computeTypeBreakdown(matched)
    .map((b) => `${esc(b.type)} ${b.count}`)
    .join(' / ');
  const close = openModal(`
      <h3>${esc(t('bulk_title'))}</h3>
      <p>${esc(t('bulk_confirm'))}</p>
      <p class="hint">${ids.length} activities · ${breakdown}</p>
      <div class="modal-actions">
        <button id="bulk-backup" type="button">${icon('download', 14)} ${t('clear_backup_first')}</button>
        <button id="bulk-go" type="button" class="danger">${t('bulk_go')}</button>
        <button id="bulk-cancel" type="button" class="secondary">${t('zones_cancel')}</button>
      </div>`);
  document.getElementById('bulk-cancel')!.addEventListener('click', close);
  document.getElementById('bulk-backup')!.addEventListener('click', () => onBackup());
  let armed = ids.length <= 100;
  const goBtn = document.getElementById('bulk-go')!;
  goBtn.addEventListener('click', async () => {
    if (!armed) {
      armed = true;
      goBtn.textContent = t('bulk_go') + ' (' + ids.length + ')?';
      return;
    }
    try {
      await onDelete(ids);
    } catch {
      return;
    }
    close();
  });
}

// ---- Zone settings modal (with live BPM preview, validation & collapsible advanced model) ----
export function openZoneSettings(
  cfg: ZonesConfig,
  onSave: (c: ZonesConfig) => void,
  onReset: () => void,
): void {
  const z = cfg.zones;
  const close = openModal(`
      <h3>${icon('heart', 18)} ${t('zones_title')}</h3>
      <div id="z-err" class="field-err" hidden></div>
      <div class="zgrid">
        <label class="zfield">${t('zones_hrmax')}<input id="z-hrmax" type="number" min="100" max="240" value="${cfg.hrMax}" /></label>
        <label class="zfield">${t('zones_rest')}<input id="z-rest" type="number" min="30" max="120" value="${cfg.restHr}" /></label>
        <label class="zfield">${t('zones_fthr')}<input id="z-fthr" type="number" min="100" max="220" value="${cfg.fthr ?? ''}" placeholder="Auto" /></label>
      </div>
      <p class="det-h">${t('zone_names_and_bounds')}</p>
      ${z
        .map((zn, i) => {
          const [lo, hi] = zoneBpm(zn, cfg);
          return `<div class="zrow">
            <span class="zrow-dot" style="background:${ZONE_COLORS[i]}"></span>
            <input id="z-name${i}" type="text" value="${esc(zn.name)}" aria-label="Zone ${i + 1} name" />
            <input id="z-z${i}" type="number" step="0.01" min="0.4" max="1.01" value="${zn.hi}" aria-label="Zone ${i + 1} upper bound" />
            <span class="zrow-bpm" id="z-bpm${i}">${lo}–${hi} bpm</span>
          </div>`;
        })
        .join('')}
      <details class="modal-advanced">
        <summary>${t('training_model')} (CTL / ATL / TSS)</summary>
        <div class="zgrid">
          <label class="zfield">${t('ctl_tau')}<input id="z-ctltau" type="number" min="7" max="90" step="1" value="${cfg.ctlTau}" /></label>
          <label class="zfield">${t('atl_tau')}<input id="z-atltau" type="number" min="3" max="30" step="1" value="${cfg.atlTau}" /></label>
          <label class="zfield">${t('tss_factor')}<input id="z-tssfactor" type="number" min="0.5" max="5" step="0.01" value="${cfg.tssFactor}" /></label>
        </div>
      </details>
      <div class="modal-actions">
        <button id="z-save" type="button">${t('zones_save')}</button>
        <button id="z-reset" type="button" class="secondary">${t('zones_reset')}</button>
        <button id="z-close" type="button" class="secondary">${t('zones_cancel')}</button>
      </div>`);

  const readDraft = (): ZonesConfig => {
    const hrMax = Number((document.getElementById('z-hrmax') as HTMLInputElement).value);
    const restHr = Number((document.getElementById('z-rest') as HTMLInputElement).value);
    const fthrRaw = (document.getElementById('z-fthr') as HTMLInputElement).value;
    const fthr = fthrRaw ? Number(fthrRaw) : undefined;
    const ctlTau = Number((document.getElementById('z-ctltau') as HTMLInputElement).value) || 42;
    const atlTau = Number((document.getElementById('z-atltau') as HTMLInputElement).value) || 7;
    const tssFactor =
      Number((document.getElementById('z-tssfactor') as HTMLInputElement).value) || 2.06;
    const zones = cfg.zones.map((zn, i) => ({
      name: (document.getElementById(`z-name${i}`) as HTMLInputElement).value || zn.name,
      lo: zn.lo,
      hi: Math.min(1.01, Number((document.getElementById(`z-z${i}`) as HTMLInputElement).value)),
    }));
    for (let i = 0; i < zones.length; i++) zones[i].lo = i === 0 ? 0 : zones[i - 1].hi;
    return { ...cfg, hrMax, restHr, fthr, ctlTau, atlTau, tssFactor, zones };
  };

  const updatePreview = () => {
    const draft = readDraft();
    if (!Number.isFinite(draft.hrMax) || draft.hrMax <= draft.restHr) return;
    draft.zones.forEach((zn, i) => {
      const [lo, hi] = zoneBpm(zn, draft);
      const lbl = document.getElementById(`z-bpm${i}`);
      if (lbl) lbl.textContent = `${lo}–${hi} bpm`;
    });
  };

  ['z-hrmax', 'z-rest', 'z-z0', 'z-z1', 'z-z2', 'z-z3', 'z-z4'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updatePreview);
  });

  document.getElementById('z-close')!.addEventListener('click', close);
  document.getElementById('z-reset')!.addEventListener('click', () => {
    onReset();
    close();
  });
  document.getElementById('z-save')!.addEventListener('click', () => {
    const draft = readDraft();
    const errEl = document.getElementById('z-err')!;
    if (!Number.isFinite(draft.hrMax) || draft.hrMax < 100 || draft.hrMax > 240) {
      errEl.textContent = 'HRmax should be between 100 and 240 bpm.';
      errEl.hidden = false;
      return;
    }
    if (!Number.isFinite(draft.restHr) || draft.restHr < 30 || draft.restHr >= draft.hrMax) {
      errEl.textContent = 'Resting HR must be at least 30 bpm and lower than HRmax.';
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;
    onSave(draft);
    close();
  });
}

// ---- Goals modal ----
export function openGoalsDialog(goals: Goals, onSave: (g: Goals) => void): void {
  const close = openModal(`
      <h3>${icon('target', 18)} ${t('goals_title')}</h3>
      <label class="zfield">${t('goals_weekly')}<input id="g-wk" type="number" min="0" step="1" value="${goals.weeklyKm ?? ''}" placeholder="e.g. 40" /></label>
      <label class="zfield">${t('goals_easy')}<input id="g-easy" type="number" min="0" max="100" step="1" value="${goals.easyPct}" /></label>
      <label class="zfield">${t('easy_zones')}<input id="g-easyzones" type="number" min="1" max="5" step="1" value="${goals.easyZones}" /></label>
      <label class="zfield">${t('riegel_exp')}<input id="g-riegel" type="number" min="0.8" max="1.5" step="0.01" value="${goals.riegelExp}" /></label>
      <div class="modal-actions">
        <button id="g-save" type="button">${t('zones_save')}</button>
        <button id="g-close" type="button" class="secondary">${t('zones_cancel')}</button>
      </div>`);
  document.getElementById('g-close')!.addEventListener('click', close);
  document.getElementById('g-save')!.addEventListener('click', () => {
    const wk = (document.getElementById('g-wk') as HTMLInputElement).value;
    onSave({
      weeklyKm: wk ? Number(wk) : null,
      easyPct: Number((document.getElementById('g-easy') as HTMLInputElement).value) || 80,
      riegelExp: Number((document.getElementById('g-riegel') as HTMLInputElement).value) || 1.06,
      easyZones: Number((document.getElementById('g-easyzones') as HTMLInputElement).value) || 2,
    });
    close();
  });
}

// ---- About modal ----
export function openAbout(): void {
  const close = openModal(
    `
      <h2>${icon('info', 20)} ${t('about_title')}</h2>
      <p>${t('about_p1')}</p>
      <h3>${t('about_how')}</h3>
      <ol>
        <li>${t('about_step1')}</li>
        <li>${t('about_step2')}</li>
        <li>${t('about_step3')}</li>
        <li>${t('about_step4')}</li>
        <li>${t('about_step5')}</li>
      </ol>
      <h3>${t('about_features')}</h3>
      <ul>
        <li>${t('about_f1')}</li>
        <li>${t('about_f2')}</li>
        <li>${t('about_f3')}</li>
        <li>${t('about_f4')}</li>
        <li>${t('about_f5')}</li>
        <li>${t('about_f6')}</li>
      </ul>
      <p class="hint">${t('about_safe')}</p>
      <div class="modal-actions"><button id="about-close" type="button">${t('about_ok')}</button></div>
    `,
    { modalClass: 'about' },
  );
  document.getElementById('about-close')!.addEventListener('click', close);
}

// ---- Delete-single confirm ----
export function openDeleteConfirm(target: Activity, onConfirm: () => void): void {
  const close = openModal(`
      <h3>${icon('trash', 18)} ${esc(t('del_activity'))}</h3>
      <p>${esc(t('del_confirm'))}</p>
      <p class="hint">${esc(target.name || '—')} · ${esc(target.date)}</p>
      <div class="modal-actions">
        <button id="del-cancel" type="button" class="secondary">${t('zones_cancel')}</button>
        <button id="del-go" type="button" class="danger">${t('del_go')}</button>
      </div>`);
  document.getElementById('del-cancel')!.addEventListener('click', close);
  document.getElementById('del-go')!.addEventListener('click', () => {
    close();
    onConfirm();
  });
  document.getElementById('del-cancel')!.focus();
}

// ---- Keyboard shortcuts overlay ----
export function openShortcutsOverlay(): void {
  const close = openModal(
    `
      <h3>${icon('keyboard', 18)} ${esc(t('shortcuts_title'))}</h3>
      <div class="shortcuts-grid">
        <span class="shortcuts-keys"><kbd>?</kbd></span><span>${esc(t('shortcuts_help'))}</span>
        <span class="shortcuts-keys"><kbd>1</kbd>–<kbd>${TABS.length}</kbd></span><span>${esc(t('shortcuts_tabs'))}</span>
        <span class="shortcuts-keys"><kbd>/</kbd></span><span>${esc(t('shortcuts_search'))}</span>
        <span class="shortcuts-keys"><kbd>U</kbd></span><span>${esc(t('del_undo'))}</span>
        <span class="shortcuts-keys"><kbd>Esc</kbd></span><span>${esc(t('shortcuts_close'))}</span>
      </div>
      <div class="modal-actions">
        <button type="button" id="close-shortcuts">${esc(t('close'))}</button>
      </div>
    `,
    { modalClass: 'shortcuts-modal' },
  );
  document.getElementById('close-shortcuts')!.addEventListener('click', close);
}
