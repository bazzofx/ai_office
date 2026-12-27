// Small DOM helpers shared by the office's panels.

/** Create an element: props are assigned, null children skipped. Text is never parsed as HTML. */
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};

/** Stop the game from reading the keyboard while focus is inside `box`. */
export function holdKeyboard(box, bus) {
  box.addEventListener('focusin', () => bus.emit('ui:typing', true));
  box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) bus.emit('ui:typing', false); });
}

/** Release focus (and with it the keyboard) from a panel that is closing. */
export function releaseFocus(box, bus) {
  if (box.contains(document.activeElement)) document.activeElement.blur();
  bus.emit('ui:typing', false);
}

/** "just now", "12 min ago", "3 h ago", "5 d ago" / "in 12 min" */
export function relativeTime(iso, now = Date.now()) {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return 'unknown';
  const mins = Math.round(Math.abs(now - t) / 60000);
  if (mins < 1) return t > now ? 'in a moment' : 'just now';
  const text = mins < 60 ? `${mins} min` : mins < 2880 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`;
  return t > now ? `in ${text}` : `${text} ago`;
}
