import { esc } from '../utils';

export function card(
  label: string,
  value: string,
  sub?: string,
  accent?: string,
  small?: boolean,
): string {
  const style = accent ? ` style="--card-accent:${accent}"` : '';
  const cls = small ? 'card card-sm' : 'card';
  return `<div class="${cls}"${style}>
    <div class="card-label">${label}</div>
    <div class="card-value">${value}</div>
    ${sub ? `<div class="card-sub">${sub}</div>` : ''}
  </div>`;
}

export interface HeroCardOpts {
  label: string;
  value: string;
  sub?: string;
  accent?: string;
  badge?: { text: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' };
  progressPct?: number;
}

export function heroCard(opts: HeroCardOpts): string {
  const style = opts.accent ? ` style="--card-accent:${opts.accent}"` : '';
  const badgeHtml = opts.badge
    ? `<span class="kpi-badge kpi-badge-${opts.badge.tone}">${esc(opts.badge.text)}</span>`
    : '';
  const barHtml =
    opts.progressPct != null
      ? `<div class="kpi-bar"><div class="kpi-bar-fill" style="width:${Math.max(0, Math.min(100, opts.progressPct)).toFixed(0)}%;background:var(--card-accent, var(--accent))"></div></div>`
      : '';
  return `<div class="card kpi-hero"${style}>
    <div class="kpi-head">
      <div class="card-label">${opts.label}</div>
      ${badgeHtml}
    </div>
    <div class="card-value">${opts.value}</div>
    ${barHtml}
    ${opts.sub ? `<div class="card-sub">${opts.sub}</div>` : ''}
  </div>`;
}
