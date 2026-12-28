for (const { id, name, picture } of await window.setup.screens()) {
  const button = document.createElement('button'), image = new Image(), label = document.createElement('span');
  image.src = picture;
  image.alt = '';
  label.textContent = name;
  button.append(image, label);
  button.addEventListener('click', () => window.setup.screen(id));
  document.getElementById('list').append(button);
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') window.setup.screen(null); });
