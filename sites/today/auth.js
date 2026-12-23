/* Google and Apple sign-in through Supabase Auth (authorization code with PKCE), with no library. */
window.todayAuth = (() => {
  const { supabaseUrl: url, supabaseKey: key } = window.TODAY_CONFIG || {};
  const configured = Boolean(url && key);
  const SESSION = 'today_session', VERIFIER = 'today_pkce';
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const api = (path, { token, headers, ...options } = {}) => fetch(url + path, {
    ...options,
    headers: { apikey: key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
  });
  const read = () => { try { return JSON.parse(localStorage.getItem(SESSION)); } catch { return null; } };
  const keep = (s) => {
    const session = { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: Date.now() / 1000 + s.expires_in, user_id: s.user.id };
    localStorage.setItem(SESSION, JSON.stringify(session));
    return session;
  };

  /* which providers are switched on in the project: a button for one that is off says so */
  async function providers() {
    if (!configured) return {};
    try {
      const r = await api('/auth/v1/settings');
      return r.ok ? (await r.json()).external || {} : {};
    } catch { return {}; }
  }

  async function signIn(provider) {
    const verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(VERIFIER, verifier);
    const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const query = new URLSearchParams({ provider, redirect_to: location.origin + '/onboarding', code_challenge: challenge, code_challenge_method: 's256' });
    location.assign(url + '/auth/v1/authorize?' + query);
  }

  async function finish(code) {
    const verifier = localStorage.getItem(VERIFIER);
    if (!configured || !verifier) return null;
    const r = await api('/auth/v1/token?grant_type=pkce', { method: 'POST', body: JSON.stringify({ auth_code: code, code_verifier: verifier }) });
    localStorage.removeItem(VERIFIER);
    return r.ok ? keep(await r.json()) : null;
  }

  async function session() {
    const s = configured && read();
    if (!s) return null;
    if (s.expires_at - 60 > Date.now() / 1000) return s;
    const r = await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: s.refresh_token }) });
    if (r.ok) return keep(await r.json());
    if (r.status < 500) localStorage.removeItem(SESSION);
    return null;
  }

  async function profile(s) {
    const r = await api('/rest/v1/profiles?select=completed_at&id=eq.' + encodeURIComponent(s.user_id), { token: s.access_token });
    if (!r.ok) throw new Error('profile ' + r.status);
    return (await r.json())[0] || null;
  }

  async function saveProfile(data) {
    const s = await session();
    if (!s) throw new Error('signed out');
    const r = await api('/rest/v1/profiles', { method: 'POST', token: s.access_token, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ id: s.user_id, ...data }) });
    if (!r.ok) throw new Error('save ' + r.status);
  }

  async function signOut() {
    const s = read();
    localStorage.removeItem(SESSION);
    if (s) await api('/auth/v1/logout?scope=local', { method: 'POST', token: s.access_token }).catch(() => {});
  }

  return { configured, providers, signIn, finish, session, profile, saveProfile, signOut };
})();
