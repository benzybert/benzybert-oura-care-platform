(() => {
  const auth = window.todayAuth, note = document.getElementById('note'), preview = document.getElementById('preview');
  const say = (text) => { note.textContent = text; note.hidden = false; };
  if (new URLSearchParams(location.search).has('failed')) say('Sign-in didn’t finish. Please try again.');
  auth.session().then((s) => { if (s) location.replace('/onboarding'); }).catch(() => {});
  const on = auth.providers();
  document.querySelectorAll('[data-provider]').forEach((button) => button.addEventListener('click', async () => {
    if ((await on)[button.dataset.provider]) return auth.signIn(button.dataset.provider);
    say('Sign in with ' + button.dataset.name + ' isn’t connected yet. Nothing was sent.');
    preview.hidden = false;
  }));
})();
