import type { Activity } from '../data/types';
import { icon } from '../icons';
import { esc } from '../utils';

export interface TimelineMonth {
  ym: string; // YYYY-MM
  label: string; // e.g. "Aug 2025"
  endDate: string; // YYYY-MM-DD (last day of month)
  cumCount: number;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function endOfMonth(year: number, month1: number): string {
  const lastDay = new Date(year, month1, 0).getDate();
  return `${year}-${String(month1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Builds an ordered list of calendar months spanned by the user's activity history
 * along with cumulative activity counts for chronological timeline scrubbing.
 */
export function buildTimelineMonths(acts: Activity[]): TimelineMonth[] {
  const byMonth = new Map<string, number>();
  for (const a of acts) {
    if (!a.date || a.date.length < 7) continue;
    const ym = a.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    byMonth.set(ym, (byMonth.get(ym) || 0) + 1);
  }
  const keys = [...byMonth.keys()].sort();
  if (keys.length < 2) return [];

  const [y0, m0] = keys[0].split('-').map(Number);
  const [y1, m1] = keys[keys.length - 1].split('-').map(Number);
  const totalSpanMonths = (y1 - y0) * 12 + (m1 - m0) + 1;

  const sequence: string[] = [];
  if (totalSpanMonths <= 48) {
    let y = y0;
    let m = m0;
    for (let i = 0; i < totalSpanMonths; i++) {
      sequence.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
  } else {
    sequence.push(...keys);
  }

  let running = 0;
  return sequence.map((ym) => {
    const [y, m] = ym.split('-').map(Number);
    running += byMonth.get(ym) || 0;
    return {
      ym,
      label: `${SHORT_MONTHS[m - 1] ?? m} ${y}`,
      endDate: endOfMonth(y, m),
      cumCount: running,
    };
  });
}

export class TimelineScrubberController {
  private host: HTMLElement;
  private months: TimelineMonth[] = [];
  private activeIdx = 0;
  private playing = false;
  private timerId: number | null = null;
  private onScrub: (toDate: string) => void;

  constructor(host: HTMLElement, onScrub: (toDate: string) => void) {
    this.host = host;
    this.onScrub = onScrub;
  }

  public stopPlayback(): void {
    if (this.timerId != null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.playing) {
      this.playing = false;
      this.syncDomState();
    }
  }

  public update(allActs: Activity[], currentToDate: string): void {
    const nextMonths = buildTimelineMonths(allActs);
    const sameMonths =
      nextMonths.length === this.months.length &&
      nextMonths.every((m, i) => m.ym === this.months[i].ym && m.cumCount === this.months[i].cumCount);

    this.months = nextMonths;

    if (this.months.length < 2) {
      this.stopPlayback();
      this.host.hidden = true;
      this.host.innerHTML = '';
      return;
    }

    this.host.hidden = false;

    // Resolve active index from current filters.to
    let idx = this.months.length - 1;
    if (currentToDate) {
      const ym = currentToDate.slice(0, 7);
      const exact = this.months.findIndex((m) => m.ym === ym);
      if (exact >= 0) {
        idx = exact;
      } else {
        const found = this.months.findIndex((m) => m.endDate >= currentToDate);
        idx = found >= 0 ? found : this.months.length - 1;
      }
    }
    this.activeIdx = idx;

    if (sameMonths && this.host.querySelector('[data-testid="timeline-range"]')) {
      this.syncDomState();
      return;
    }

    this.render();
  }

  private render(): void {
    const first = this.months[0];
    const last = this.months[this.months.length - 1];
    const maxIdx = this.months.length - 1;

    this.host.innerHTML = `
      <div class="tl-inner">
        <button type="button" class="tl-play-btn" data-testid="timeline-play-btn" aria-label="Play timeline growth" title="Watch your running map grow over time">
          ${icon(this.playing ? 'pause' : 'play', 13)}
        </button>
        <div class="tl-meta">
          <span class="tl-kicker">${icon('clock', 12)} Timeline</span>
          <strong class="tl-current" data-testid="timeline-label"></strong>
        </div>
        <div class="tl-track-wrap">
          <span class="tl-edge">${esc(first.label)}</span>
          <input type="range" class="tl-range" data-testid="timeline-range" min="0" max="${maxIdx}" value="${this.activeIdx}" aria-label="Scrub history timeline" />
          <span class="tl-edge">${esc(last.label)}</span>
        </div>
        <button type="button" class="tl-reset-btn" data-testid="timeline-reset" hidden>All</button>
      </div>`;

    const playBtn = this.host.querySelector<HTMLButtonElement>('[data-testid="timeline-play-btn"]')!;
    const range = this.host.querySelector<HTMLInputElement>('[data-testid="timeline-range"]')!;
    const resetBtn = this.host.querySelector<HTMLButtonElement>('[data-testid="timeline-reset"]')!;

    playBtn.addEventListener('click', () => {
      if (this.playing) {
        this.stopPlayback();
        return;
      }
      if (this.activeIdx >= this.months.length - 1) {
        this.activeIdx = 0;
        this.emitIndex(0);
      }
      this.playing = true;
      this.syncDomState();
      this.timerId = window.setInterval(() => {
        if (this.activeIdx < this.months.length - 1) {
          this.activeIdx++;
          this.emitIndex(this.activeIdx);
        } else {
          this.stopPlayback();
        }
      }, 650);
    });

    range.addEventListener('input', () => {
      this.stopPlayback();
      const idx = Number(range.value);
      if (idx !== this.activeIdx) {
        this.activeIdx = idx;
        this.emitIndex(idx);
      }
    });

    resetBtn.addEventListener('click', () => {
      this.stopPlayback();
      const lastIdx = this.months.length - 1;
      this.activeIdx = lastIdx;
      this.emitIndex(lastIdx);
    });

    this.syncDomState();
  }

  private emitIndex(idx: number): void {
    const isEnd = idx >= this.months.length - 1;
    this.syncDomState();
    this.onScrub(isEnd ? '' : this.months[idx].endDate);
  }

  private syncDomState(): void {
    const cur = this.months[this.activeIdx];
    if (!cur) return;
    const isEnd = this.activeIdx >= this.months.length - 1;

    const range = this.host.querySelector<HTMLInputElement>('[data-testid="timeline-range"]');
    if (range) range.value = String(this.activeIdx);

    const lbl = this.host.querySelector<HTMLElement>('[data-testid="timeline-label"]');
    if (lbl) {
      lbl.textContent = isEnd
        ? `All Time (${this.months.length} mo)`
        : `Through ${cur.label} · ${cur.cumCount} acts`;
    }

    const playBtn = this.host.querySelector<HTMLButtonElement>('[data-testid="timeline-play-btn"]');
    if (playBtn) {
      playBtn.innerHTML = icon(this.playing ? 'pause' : 'play', 13);
      playBtn.classList.toggle('playing', this.playing);
      playBtn.setAttribute('aria-label', this.playing ? 'Pause timeline growth' : 'Play timeline growth');
    }

    const resetBtn = this.host.querySelector<HTMLButtonElement>('[data-testid="timeline-reset"]');
    if (resetBtn) resetBtn.hidden = isEnd;
  }
}
