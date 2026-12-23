# today: the public site

Source of https://today-health-context.vercel.app (Vercel project `today-health-context`, root directory `sites/today`). Plain HTML, CSS and JS, no build step.

- `index.html`, `page.css`, `main.js`: the home page.
- `join.html`, `join.css`, `join.js`: `/join`, opened by "Join now" in the header. Two choices, therapist or patient.
- "Log in" (header, and under the choices on `/join`) is for people who already joined. It goes to the main app's `/login`.
- `api/signup.js`: the email form. It needs `RESEND_API_KEY` and `SIGNUP_TO` in the project's environment variables.

Not the same site as the static export on the branch `muse/today-site`.
