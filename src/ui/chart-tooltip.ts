import type uPlot from 'uplot';
import { esc } from '../utils';

export interface TooltipSeriesSpec {
  label: string;
  color: string;
  format: (v: number) => string;
}

export interface TooltipPluginOpts {
  formatX: (tsMs: number) => string;
  series: TooltipSeriesSpec[];
}

/**
 * Lightweight uPlot plugin that renders a floating hover tooltip inside the plot
 * area, displaying the hovered timestamp and formatted series values.
 */
export function tooltipPlugin(opts: TooltipPluginOpts): uPlot.Plugin {
  let tip: HTMLDivElement | null = null;
  let over: HTMLElement | null = null;

  return {
    hooks: {
      init(u: uPlot) {
        over = u.over;
        tip = document.createElement('div');
        tip.className = 'u-tip';
        tip.hidden = true;
        over.appendChild(tip);
      },
      setCursor(u: uPlot) {
        if (!tip || !over) return;
        const idx = u.cursor.idx;
        const left = u.cursor.left;
        const top = u.cursor.top;
        if (idx == null || left == null || top == null || left < 0 || top < 0) {
          tip.hidden = true;
          return;
        }
        const xVal = u.data[0]?.[idx];
        if (xVal == null) {
          tip.hidden = true;
          return;
        }

        const rows = opts.series
          .map((s, i) => {
            const raw = u.data[i + 1]?.[idx];
            if (raw == null || !Number.isFinite(raw)) return '';
            return `<div class="u-tip-row">
              <span class="u-tip-key"><i class="u-tip-dot" style="background:${s.color}"></i>${esc(s.label)}</span>
              <span class="u-tip-val">${esc(s.format(raw))}</span>
            </div>`;
          })
          .filter(Boolean)
          .join('');

        if (!rows) {
          tip.hidden = true;
          return;
        }

        tip.innerHTML = `<div class="u-tip-head">${esc(opts.formatX(xVal))}</div>${rows}`;
        tip.hidden = false;

        const overW = over.clientWidth;
        const overH = over.clientHeight;
        const tipW = tip.offsetWidth;
        const tipH = tip.offsetHeight;
        const pad = 12;

        const x = left + pad + tipW > overW ? Math.max(6, left - tipW - pad) : left + pad;
        const y = Math.min(Math.max(6, top - tipH / 2), Math.max(6, overH - tipH - 6));
        tip.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      },
      destroy() {
        tip?.remove();
        tip = null;
        over = null;
      },
    },
  };
}

export interface LegendItem {
  label: string;
  color: string;
}

export function chartLegendHtml(items: LegendItem[]): string {
  return `<div class="chart-legend">${items
    .map(
      (item) =>
        `<span class="chart-leg-item"><i class="chart-leg-dot" style="background:${item.color}"></i>${esc(item.label)}</span>`,
    )
    .join('')}</div>`;
}
