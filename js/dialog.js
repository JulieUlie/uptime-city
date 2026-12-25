// A real dialog: focus moves into it when it opens, Tab stays inside, and focus goes back when it closes.
export function makeDialog(el, onOpen) {
  const card = el.querySelector('.card');
  let back = null;
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const all = [...card.querySelectorAll('button, select, input, summary, a[href], [tabindex="0"]')].filter((x) => !x.disabled && x.getClientRects().length);
    if (!all.length) { e.preventDefault(); return; }
    const first = all[0], last = all[all.length - 1], at = document.activeElement;
    if (e.shiftKey && (at === first || at === card)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  });
  return {
    isOpen: () => !el.hidden,
    open() {
      if (!el.hidden) return;
      back = document.activeElement;
      el.hidden = false;
      onOpen?.();
      card.focus({ preventScroll: true });
      el.scrollTop = 0;
    },
    close() {
      if (el.hidden) return;
      el.hidden = true;
      if (back && back !== document.body && document.contains(back)) back.focus({ preventScroll: true });
      back = null;
    },
  };
}
