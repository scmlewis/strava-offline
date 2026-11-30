import { esc } from '../utils';

export const STALE_DAYS = 14;

export interface BannerInput {
  totalCount: number;
  matchedCount: number;
  /** Newest activity date (YYYY-MM-DD) across all stored activities, or null. */
  newestDate: string | null;
  /** Today as YYYY-MM-DD (local). */
  today: string;
}

export type BannerState =
  | { kind: 'none' }
  | { kind: 'empty' }
  | { kind: 'stale'; days: number; newestDate: string };

/** Whole calendar days between two YYYY-MM-DD strings (b - a). */
export function daysBetween(a: string, b: string): number {
  const ms = new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime();
  return Math.round(ms / 86400000);
}

/** Decide which banner (if any) to show. Pure, so it is unit-testable. */
export function bannerState(input: BannerInput): BannerState {
  if (input.totalCount > 0 && input.matchedCount === 0) return { kind: 'empty' };
  if (input.newestDate) {
    const days = daysBetween(input.newestDate, input.today);
    if (days > STALE_DAYS) return { kind: 'stale', days, newestDate: input.newestDate };
  }
  return { kind: 'none' };
}

/** Render (or hide) the banner element. `onReset` wires the "Reset filters" action. */
export function renderBanner(el: HTMLElement, input: BannerInput, onReset: () => void): void {
  const state = bannerState(input);
  el.innerHTML = '';
  el.classList.remove('banner-empty', 'banner-stale');
  if (state.kind === 'none') {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  if (state.kind === 'empty') {
    el.classList.add('banner-empty');
    el.innerHTML = `<span>No activities match the current filters.</span>
      <button type="button" class="banner-action" data-banner-reset>Reset filters</button>`;
    el.querySelector<HTMLButtonElement>('[data-banner-reset]')!.addEventListener('click', onReset);
  } else {
    el.classList.add('banner-stale');
    // innerHTML is safe here: the only dynamic values (date string, day count) are
    // escaped/numeric; the rest is static markup.
    el.innerHTML = `<span>Your newest activity is <strong>${esc(state.newestDate)}</strong>
      (${state.days} days ago). Form and streak figures are as of today, so they reflect rest.
      Import a newer export to update the data.</span>`;
  }
}
