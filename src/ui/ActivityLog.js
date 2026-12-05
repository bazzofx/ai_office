// Newest-first list of agent activity from the bus.
const MAX_ENTRIES = 60;

export function mountActivityLog(list, bus) {
  bus.on('agent:activity', ({ name, text, time, level }) => {
    const item = document.createElement('li');
    item.className = `log-${level}`;
    const stamp = new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    item.append(
      Object.assign(document.createElement('time'), { textContent: stamp }),
      Object.assign(document.createElement('strong'), { textContent: name }),
      ` ${text}`,
    );
    list.prepend(item);
    while (list.children.length > MAX_ENTRIES) list.lastElementChild.remove();
  });
}
