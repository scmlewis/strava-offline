import { esc } from './utils';
import { icon } from './icons';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

let container: HTMLDivElement | null = null;

function ensureContainer(): HTMLDivElement {
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    document.body.appendChild(container);
  }
  return container;
}

export function showToast(
  message: string,
  type: ToastType = 'info',
  durationMs = 4000,
  action?: ToastAction,
): void {
  const c = ensureContainer();
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');

  const actionHtml = action
    ? `<button type="button" class="toast-action-btn" data-toast-action>${esc(action.label)}</button>`
    : '';
  toast.innerHTML = `<span>${esc(message)}</span><div class="toast-actions">${actionHtml}<button type="button" class="toast-dismiss" aria-label="Dismiss">${icon('x', 14)}</button></div>`;
  c.appendChild(toast);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    window.clearTimeout(timer);
    toast.classList.remove('toast-visible');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
    // Fallback removal when reduced-motion disables transitions
    window.setTimeout(() => toast.remove(), 300);
  };

  if (action) {
    toast.querySelector<HTMLButtonElement>('[data-toast-action]')?.addEventListener('click', () => {
      action.onClick();
      dismiss();
    });
  }
  toast.querySelector<HTMLButtonElement>('.toast-dismiss')?.addEventListener('click', dismiss);

  requestAnimationFrame(() => toast.classList.add('toast-visible'));
  const timer = window.setTimeout(dismiss, durationMs);
}
