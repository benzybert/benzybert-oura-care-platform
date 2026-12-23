# today: the public site

Source of https://today-health-context.vercel.app (Vercel project `today-health-context`, root directory `sites/today`). Plain HTML, CSS and JS, no build step.

- `index.html`, `page.css`, `main.js`: the home page.
- `join.html`, `join.css`, `join.js`: `/join`, opened by "Join now" in the header. Two choices, therapist or patient.
- "Log in" (header, and under the choices on `/join`) is for people who already joined. It goes to `/login` on this site, not to the old platform.
- `login.html`, `onboarding.html`, `app.css`, `auth.js`: the new system's first screens: Continue with Apple or Google, then "Connect your devices" and "How should we reach you?". Its database is its own Supabase project: put the URL and publishable key in `config.js`, apply `docs/today-db.sql`, and switch the providers on in that project. Until then there is no account and nothing is saved to a server.
- Connect Oura uses Oura's browser-only flow (`ouraClientId` in `config.js`; redirect URI `<site>/onboarding`). The token is thrown away: only the approval is remembered on the device for 30 days, and nobody else sees anything. With a database this moves to the server flow.
- WhatsApp is a `wa.me` link to `whatsappNumber` in `config.js`; the patient sends the first message. No API, nothing automatic.
- `/messages` (`messages.html`, `messages.js`, `messages.css`): a preview of the message rules, not linked from the site. Admin switches Messages on and sets limits; Therapist writes rules and tests them on made-up patients (`sample-patients.mjs`). It keeps everything in the tab: nothing is saved, sent or requested. The logic is `rules.mjs`, tested in `sites/today-tests`. Design: `docs/MESSAGES.md`.
- `api/request.js`: the "Request" buttons. One email per service per day, with the service's name only.
- `api/signup.js`: the email form. It needs `RESEND_API_KEY` and `SIGNUP_TO` in the project's environment variables.

Not the same site as the static export on the branch `muse/today-site`.
