// The office's Admin panel: a window with one section per thing that can be configured.
// Add a section by adding an entry to `sections` in mountAdminPanel.
import { el, holdKeyboard, releaseFocus } from './dom.js';
import { bulmaSection } from './admin/bulmaSection.js';
import { elliotModelSection } from './admin/elliotModelSection.js';

export function mountAdminPanel(host, toggle, bus, client) {
  const sections = [bulmaSection(bus, client), elliotModelSection(bus, client)]; // { id, name, about, root, onOpen() }
  let current = sections[0];

  const nav = el('nav', { className: 'admin-nav', ariaLabel: 'Admin sections' });
  const main = el('div', { className: 'admin-main' });
  const closeBtn = el('button', { type: 'button', className: 'icon', textContent: '✕', title: 'Close (Esc)', ariaLabel: 'Close the Admin panel' });
  const box = el('dialog', { className: 'admin-panel' },
    el('header', { className: 'admin-head' }, el('h2', { id: 'admin-title', textContent: 'Admin panel' }), closeBtn),
    el('div', { className: 'admin-cols' }, nav, main));
  box.setAttribute('aria-labelledby', 'admin-title');
  host.append(box);

  function show(section) {
    current = section;
    nav.replaceChildren(...sections.map((s) => {
      const b = el('button', { type: 'button', className: s === current ? 'active' : '', onclick: () => show(s) },
        el('strong', { textContent: s.name }), el('small', { textContent: s.about }));
      if (s === current) b.setAttribute('aria-current', 'page');
      return b;
    }));
    main.replaceChildren(section.root);
    section.onOpen();
  }

  function open(id) {
    show(sections.find((s) => s.id === id) ?? current);
    if (!box.open) box.showModal();
    bus.emit('ui:typing', true);
  }

  toggle.addEventListener('click', () => open());
  closeBtn.addEventListener('click', () => box.close());
  box.addEventListener('close', () => releaseFocus(box, bus));
  holdKeyboard(box, bus);
  bus.on('admin:open', ({ section } = {}) => open(section));
}
