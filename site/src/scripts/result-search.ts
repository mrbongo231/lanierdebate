/**
 * Progressive enhancement for the results archive.
 * Without JavaScript, every result and year link stays visible and usable.
 */
function setupSearch(): void {
  const form = document.querySelector<HTMLFormElement>('[data-result-search]');
  if (!form) return;
  const input = form.querySelector<HTMLInputElement>('input[type="search"]');
  const clearButton = form.querySelector<HTMLButtonElement>('[data-result-clear]');
  const list = document.querySelector<HTMLElement>('[data-result-list]');
  const countEl = document.querySelector<HTMLElement>('[data-result-count]');
  const emptyEl = document.querySelector<HTMLElement>('[data-result-empty]');
  if (!input) return;
  form.hidden = false;
  input.value = new URLSearchParams(window.location.search).get('q') ?? '';

  const items = Array.from(document.querySelectorAll<HTMLElement>('[data-result-item]'));
  const total = items.length;

  const apply = () => {
    const query = input.value.trim().toLowerCase().replace(/\s+/gu, ' ');
    const tokens = query ? query.split(' ') : [];
    let visible = 0;
    for (const item of items) {
      const haystack = item.dataset.search ?? '';
      const matches = tokens.every((token) => haystack.includes(token));
      if (matches) {
        item.closest('li')?.removeAttribute('hidden');
        item.removeAttribute('hidden');
        visible += 1;
      } else {
        item.closest('li')?.setAttribute('hidden', '');
        item.setAttribute('hidden', '');
      }
    }
    if (countEl) {
      countEl.textContent = query
        ? `Showing ${visible} of ${total} ${total === 1 ? 'result' : 'results'} for “${input.value.trim()}”.`
        : `Showing all ${total} ${total === 1 ? 'result' : 'results'}.`;
    }
    if (emptyEl) emptyEl.hidden = !(query && visible === 0);
    if (list) list.hidden = false;
    if (clearButton) clearButton.hidden = !query;
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    apply();
  });
  input.addEventListener('input', apply);
  clearButton?.addEventListener('click', () => {
    input.value = '';
    apply();
    input.focus();
  });
  if (clearButton) clearButton.hidden = !input.value.trim();
  apply();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupSearch);
} else {
  setupSearch();
}
