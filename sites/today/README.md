# today: the public site

Source of https://today-health-context.vercel.app (Vercel project `today-health-context`, root directory `sites/today`). Plain HTML, CSS and JS, no build step.

- `index.html`, `page.css`, `main.js`: the home page.
- `join.html`, `join.css`, `join.js`: `/join`, opened by "Join now" in the header. Two choices, therapist or patient.
- "Log in" (header, and under the choices on `/join`) is for people who already joined. It goes to `/login` on this site, not to the old platform.
- Accounts: `login.html` (Continue with Google; Apple is marked "Later"), `invite.html` (a personal link: who sent it, then after Google what they will see and "I agree"; for a patient in Hebrew, or English with one press), `onboarding.html` (connect a ring, or skip), `home.html`, `nights.html`, `patients.html`, `manage.html`. They talk to `api/` through `server.mjs`. The admin is also a therapist, with their own patients. Becoming a patient always takes a personal link and "I agree". Until the project has its settings (below) there are no accounts, and `/login` says so.
- `api/`: small functions, each checks who is asking on every request. Shared code is in `api/_lib/`. The tables are in `api/_lib/migrations.js` and set themselves up on first use; never edit an entry that has been applied, add a new one. One dependency, `postgres`.
- Connect Oura (`api/oura.js`, `api/_lib/oura.js`): Oura's page sends the person back to `<site>/onboarding` with a code, and the server keeps the encrypted tokens. It brings in 60 nights at first, then the days since, on visits (at most every 15 minutes) and once a day (`api/cron.js`). For as long as Oura is connected, whether or not anyone else sees them. Only somebody who joined can connect. Disconnecting forgets the tokens and tells Oura nothing, because the old platform uses the same Oura app.
- `/home`: the admin sees Manage first, then Patients; a therapist sees Patients first; their own ring is the last row ("Connect your own ring", then "My nights"). A patient sees My nights, then who sees their nights.
- `/nights`, "My nights", is everyone's own page: connect and disconnect Oura, and the last 30 nights against their usual. `/patients` shows a therapist the same view of one patient (`nights-view.mjs`, `nights-chart.mjs`, `nights.css`).
- `/messages` (`messages.html`, `messages.js`, `messages.css`): the message rules. Admin switches Messages on and sets limits; Therapist writes rules and tests them on their own patients or on made-up ones (`sample-patients.mjs`). Signed in, settings and rules are saved. Signed out it is a preview that keeps everything in the tab. Nothing is ever sent. The logic is `rules.mjs`, tested in `sites/today-tests`. Design: `docs/MESSAGES.md`.
- `/manage` (`manage.html`, `manage.js`, `api/manage.js`), the admin's page: the businesses, the step each of their own patients is at, therapists with their patients only counted by step (never a name), invite or remove a therapist, and the switches.
- A business (`/manage#<id>`, `businesses.mjs`, `api/_lib/businesses.js`): which of the five numbers its therapists get, and whether they get message rules. Its kind only suggests where to start. A therapist gets a number when their business gets it **and** the patient agreed to it: the agreement names the business's numbers, and its saved version lists them (`api/_lib/agreement.js`). The admin, and therapists invited before there were businesses, get everything.
- The switches (`api/_lib/features.js`): message rules and other devices, each off, only for the admin, or for everyone. Checked on the server with `requireFeature`. A part nobody switched is on for everyone. Off hides and deletes nothing.
- `api/request.js`: the "Request" buttons, for people who are signed in and only while "Other devices" is on for them. One email per service per day, with the service's name only.
- `api/signup.js`: the email form. It needs `RESEND_API_KEY` and `SIGNUP_TO` in the project's environment variables.

## Settings (Vercel, project `today-health-context`, Production)

| Name | What | Who sets it |
| --- | --- | --- |
| `DATABASE_URL` | Postgres (Neon, Frankfurt) | added by Neon's Vercel integration |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the Google sign-in client. Its redirect address is `<site>/api/auth` | set by the owner |
| `OURA_CLIENT_SECRET` | the Oura app's secret. Its id is in `api/_lib/config.js`, its redirect address is `<site>/onboarding` | set by the owner |
| `TOKEN_ENCRYPTION_KEY` | encrypts names, emails and tokens. Changing it makes everything stored unreadable | set |
| `ADMIN_EMAIL` | the Google account that becomes the admin | set |
| `CRON_SECRET` | lets Vercel call `api/cron` once a day | set |

There are no accounts until the database, the key and the Google client are all there (`configured()`), and Oura can't be connected until its secret is.

## Trying it here

`node sites/today-tests/site.mjs 4173` serves the site with its functions, as Vercel does. The server tests need a Postgres on this machine: `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npx vitest run sites/today-tests`. Each file makes and drops its own database there. Without the setting they are skipped. Google and Oura are imitated.

Not the same site as the static export on the branch `muse/today-site`.
