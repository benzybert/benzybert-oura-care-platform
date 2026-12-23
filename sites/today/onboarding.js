(() => {
  const auth = window.todayAuth, $ = (id) => document.getElementById(id);
  const steps = [...document.querySelectorAll('.step')];
  const questions = steps.length - 1; // the last one is "done"
  const back = $('back'), progress = $('progress'), status = $('status');
  let index = 0, preview = true;

  const say = (text, error) => { status.textContent = text; status.className = error ? 'note error' : 'note'; status.hidden = !text; };
  const pressed = (id) => [...$(id).querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent);

  const month = $('month'), day = $('day'), year = $('year');
  const option = (select, value, label) => select.add(new Option(label, value));
  for (let m = 0; m < 12; m++) option(month, m + 1, new Date(2000, m, 1).toLocaleString('en-US', { month: 'long' }));
  for (let d = 1; d <= 31; d++) option(day, d, d);
  for (let y = new Date().getFullYear(), last = y - 110; y >= last; y--) option(year, y, y);

  /* a real day that is not in the future, as YYYY-MM-DD, or '' */
  const birthDate = () => {
    const [y, m, d] = [year, month, day].map((s) => Number(s.value));
    if (!y || !m || !d) return '';
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 && date <= new Date() ? date.toISOString().slice(0, 10) : '';
  };

  const valid = {
    name: () => $('first-name').value.trim() !== '',
    birth: () => birthDate() !== '',
    reasons: () => pressed('reasons').length > 0,
    goal: () => true,
    feeling: () => pressed('feeling').length === 1,
  };

  function refresh() {
    const step = steps[index], check = valid[step.dataset.step];
    if (check) step.querySelector('[type="submit"]').disabled = !check();
  }

  function show(i, focus) {
    index = i;
    steps.forEach((s, n) => { s.hidden = n !== i; });
    const done = i === questions;
    back.hidden = progress.hidden = done;
    progress.style.setProperty('--done', (i + 1) / (questions + 1));
    progress.setAttribute('aria-valuenow', i + 1);
    say(preview && !done ? 'Preview: nothing you enter is saved.' : '');
    refresh();
    if (focus) steps[i].querySelector('h1').focus();
  }

  function finished(name) {
    $('done-title').textContent = name ? 'You’re all set, ' + name + '.' : 'You’re all set.';
    $('done-sub').textContent = preview ? 'That’s the whole flow. Nothing was saved.' : 'Only you can see this for now.';
    $('logout').hidden = preview;
    show(questions, true);
  }

  $('reasons').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
    refresh();
  });
  $('feeling').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) e.currentTarget.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
    refresh();
  });
  document.addEventListener('input', refresh);
  document.addEventListener('change', refresh);

  steps.slice(0, questions).forEach((form, n) => form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!valid[form.dataset.step]()) return;
    if (n < questions - 1) return show(n + 1, true);
    const name = $('first-name').value.trim();
    if (preview) return finished(name);
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await auth.saveProfile({ first_name: name, birth_date: birthDate(), reasons: pressed('reasons'), goal: $('goal').value.trim(), feeling: Number(pressed('feeling')[0]) });
      finished(name);
    } catch {
      button.disabled = false;
      say('Could not save. Please try again.', true);
    }
  }));

  back.addEventListener('click', () => (index ? show(index - 1, true) : location.assign('/login')));
  $('logout').addEventListener('click', async () => { await auth.signOut(); location.assign('/'); });

  (async () => {
    const params = new URLSearchParams(location.search), code = params.get('code');
    if (params.has('error') || location.hash.includes('error=')) return location.replace('/login?failed');
    let s = null;
    if (code) {
      history.replaceState(null, '', '/onboarding');
      s = await auth.finish(code);
      if (!s) return location.replace('/login?failed');
    } else s = await auth.session();
    if (!s && auth.configured && !params.has('preview')) return location.replace('/login');
    preview = !s;
    const saved = s && await auth.profile(s);
    if (saved) return finished(saved.first_name);
    show(0);
  })().catch(() => say('Something went wrong. Reload the page to try again.', true));
})();
