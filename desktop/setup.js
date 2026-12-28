const form = document.querySelector('form'), error = document.getElementById('error'), button = form.querySelector('button');
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  button.disabled = true;
  error.textContent = '';
  error.textContent = (await window.setup.choose(document.getElementById('address').value)) ?? '';
  button.disabled = false;
});
const back = document.getElementById('back');
back.addEventListener('click', () => window.setup.back());
back.hidden = !(await window.setup.canGoBack());
