// The settings of one key or dial in the Stream Deck software. The list comes from the White Rabbit app.
const TEXTS = {
  en: { title: 'What it does', auto: 'As laid out in White Rabbit', none: 'Choose…', off: 'Start White Rabbit on this computer to see the list. If it asks, allow the Stream Deck there.' },
  fr: { title: 'Ce que cela fait', auto: 'Selon la disposition de White Rabbit', none: 'Choisir…', off: 'Lancez White Rabbit sur cet ordinateur pour voir la liste. S’il le demande, autorisez-y le Stream Deck.' },
};
/** The Stream Deck software calls this when the page opens. */
function connectElgatoStreamDeckSocket(port, uuid, register, info, action) {
  const text = TEXTS[JSON.parse(info).application.language] ?? TEXTS.en, { action: name, payload: { settings = {} } } = JSON.parse(action);
  const socket = new WebSocket(`ws://127.0.0.1:${port}`), list = document.getElementById('does'), note = document.getElementById('note');
  const option = (value, label) => Object.assign(document.createElement('option'), { value, textContent: label });
  const ask = () => socket.send(JSON.stringify({ event: 'sendToPlugin', action: name, context: uuid, payload: { choices: true } }));
  document.getElementById('title').textContent = text.title;
  socket.onopen = () => { socket.send(JSON.stringify({ event: register, uuid })); ask(); };
  socket.onmessage = ({ data }) => {
    const { event, payload } = JSON.parse(data);
    if (event !== 'sendToPropertyInspector') return;
    note.textContent = payload.choices ? '' : text.off;
    list.disabled = !payload.choices;
    if (!payload.choices) return setTimeout(ask, 3000);
    list.replaceChildren(option('', text.none), option('auto', text.auto), ...payload.choices.map(([group, items]) => { const g = Object.assign(document.createElement('optgroup'), { label: group }); g.append(...items.map(([id, label]) => option(id, label))); return g; }));
    list.value = settings.auto ? 'auto' : settings.does ?? '';
  };
  list.onchange = () => {
    const chosen = list.value === 'auto' ? { auto: true } : { does: list.value };
    socket.send(JSON.stringify({ event: 'setSettings', action: name, context: uuid, payload: chosen }));
  };
}
