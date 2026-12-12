import { t } from '../i18n.ts';

// ---- app shell helpers ----
// Query their own DOM elements so every call site in main.ts stays clean.

export function applyShellI18n(): void {
  const sub = document.getElementById('app-sub');
  if (sub) sub.textContent = t('app_sub');
  const title = document.getElementById('dropzone-title');
  if (title) title.textContent = t('dropzone_title');
  const pick = document.getElementById('pick-btn');
  if (pick) pick.textContent = t('choose_file');
  const pickMini = document.getElementById('pick-btn-mini');
  if (pickMini) pickMini.textContent = t('choose_file');
  document.documentElement.lang = 'en';
}

let statusTimer = 0;
export function setStatus(msg: string, kind: 'ok' | 'err' | 'info' = 'info'): void {
  const statusEl = document.getElementById('status') as HTMLDivElement;
  statusEl.hidden = false;
  statusEl.className = `status ${kind}`;
  statusEl.textContent = msg;
  // Auto-dismiss success/info after 3s
  if (kind !== 'err') {
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      statusEl.hidden = true;
    }, 3000);
  }
}

export function showProgress(done: number, total: number, phase: string): void {
  const progressEl = document.getElementById('progress') as HTMLDivElement;
  const progressFill = document.getElementById('progress-fill') as HTMLDivElement;
  const progressLabel = document.getElementById('progress-label') as HTMLSpanElement;
  progressEl.hidden = false;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  progressFill.style.width = `${pct}%`;
  progressLabel.textContent = total > 0 ? t('st_progress', { done, total }) : t('st_parsing');
  if (phase) progressLabel.textContent += ` · ${phase}`;
}

export function hideProgress(): void {
  const progressEl = document.getElementById('progress') as HTMLDivElement;
  const progressFill = document.getElementById('progress-fill') as HTMLDivElement;
  progressEl.hidden = true;
  progressFill.style.width = '0%';
}

// ---- drag & drop (compact when data present, expands on any document drag) ----
export function setDropzoneCompact(compact: boolean): void {
  const dropzone = document.getElementById('dropzone') as HTMLDivElement;
  dropzone.classList.toggle('compact', compact);
  dropzone.querySelector('.dz-full')?.classList.toggle('hidden', compact);
  dropzone.querySelector('.dz-mini')?.classList.toggle('hidden', !compact);
}

export function setAppHasData(hasData: boolean): void {
  const app = document.getElementById('app');
  if (app) app.dataset.hasData = String(hasData);
  const topbarWrapped = document.getElementById('topbar-wrapped');
  if (topbarWrapped) topbarWrapped.hidden = !hasData;
  const topbarImport = document.getElementById('topbar-import');
  if (topbarImport) topbarImport.hidden = !hasData;
  const topbarUnit = document.getElementById('topbar-unit');
  if (topbarUnit) topbarUnit.hidden = !hasData;
}
