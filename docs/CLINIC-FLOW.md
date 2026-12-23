# Clinic flow: one product, many clinics

Update (Dec 2026): the owner decided that this is a **new system, separate from the existing platform** (`sites/today`, its own database). Read the parts below about reusing the platform's tables and pages as background, not as the plan. Built so far: sign-in screens and patient onboarding.

Status: **proposal.** The first customer is a private biofeedback clinic. The clinical flow below is a hypothesis until the clinic confirms it (questions at the end).

The goal: a clinic gives a patient a home-practice plan, the patient does it in about ten minutes a day, and the therapist opens one page before the next visit. A second clinic of another kind (sleep, dietitian, cardiac rehab) must be set up **without a code change**.

## What exists and what is missing

| Already in the app | Missing for a clinic |
| --- | --- |
| `organizations.kind = clinic`, `care_team` role, `care_assignments`, audit log | Any feature-flag or per-clinic settings mechanism. The nearest thing is `wantsHeart()`, a rule repeated by hand in every page and action |
| `/care`: one table (HRV, sleep, alerts) | A page per patient, visits, a treatment plan, home practice |
| `care_team` consent, append-only | Consent **per clinic**: `consents` has no clinic column, so one yes would cover every clinic the member is assigned to |
| Members belong to exactly one organization (`members.org_id`) | A person treated in a clinic who also has their own account, or in two clinics |
| Email-link and Oura sign-in | Inviting a therapist or a patient |
| Alert rules in `src/lib/alerts.ts` (ring only, fixed thresholds) | Attention rules a clinic can choose, including ones that need no ring |

`muse/today-site` holds one static marketing page (`muse-site/index.html`) and no app logic. What we take from it is the promise, "the one page, read in a minute before the visit", and its visual tone.

## 1. The flow

| Step | Patient | Therapist |
| --- | --- | --- |
| 1. Invite | Opens a personal link, reads who will see what, says yes | Types a name and a phone number, picks a program |
| 2. Intake | A few short questions: why now, goal in their own words, how it feels today (0 to 10) | Reads it before the first visit |
| 3. First visit | | Records the baseline and sets the plan: two or three practices at most |
| 4. Between visits | One screen: today's practice, start, one rating, done | A list of who needs a look, nothing else |
| 5. Before a visit | Optional: "what do you want to talk about?" | **One page**: practice done, how it felt, what changed, what the patient wrote |
| 6. In the visit | Agrees on the plan for the next week | Types the few numbers that matter, adjusts the plan |
| 7. End | Keeps the plan and the data; sharing stops | A closing summary; optional check-in after a month |

Two rules shape all of it:

- **It works with no wearable at all.** A ring measures nights. It does not measure a biofeedback visit or whether an exercise was done well. The clinic's own equipment does that. Ring or watch data is an extra block on the page.
- **Practice between visits is the problem to solve.** In a therapist-independent migraine biofeedback app, 40% of planned sessions were done in weeks 5 to 8 ([Stubberud 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC7882181/)). In a mindfulness course, participants did a median of 3 of 6 sessions a week ([Parsons 2020](https://pmc.ncbi.nlm.nih.gov/articles/PMC6996728/)). Therapists name forgetting and juggling several tools as barriers ([Bunnell 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11671782/)).

## 2. Three layers, never mixed

"Not hard-coded" means three different things, and each has its own home:

| Layer | Question it answers | Where it lives | Example |
| --- | --- | --- | --- |
| **Feature flag** | Is this module on for this clinic? | Registry in code, value per clinic in the database | `home_practice: on` |
| **Clinic settings** | How does it look and speak? | `org_settings` | name, logo, colour, "patient" or "client", quiet hours |
| **Program template** | What is the treatment? | `program_templates`, versioned data | "HRV biofeedback, 8 visits" |

Clinical content never sits in code or in a flag. No code may compare an organization id, name or slug.

## 3. Feature flags

The registry is typed code (`src/lib/features/registry.ts`): id, default per organization kind, the flags it needs, and a schema for its options.

```ts
home_practice: {
  default: { clinic: false, self_serve: false },
  requires: [],
  options: z.object({ maxItemsPerDay: z.number().int().min(1).max(5).default(3) }),
}
```

The value per clinic is a row in `org_features (org_id, feature, enabled, options, updated_by, updated_at)`. `resolveFeatures(org)` is pure and tested, in this order: global kill switch, clinic row, registry default, then `requires`.

Rules:

- **A flag is not a permission and not a consent.** Access = role **and** assignment **and** flag **and** the patient's consent. Turning a flag on never shows anyone's data.
- **Fails closed.** Unknown flag, broken options or a missing dependency means off.
- **One gate, on the server.** `requireFeature()` in pages, actions, API routes and scheduled jobs. The navigation reads the same result. A test fails when a clinic route has no gate.
- **Off hides and stops sending. It never deletes.** Turning it on again brings everything back.
- **Existing members see no change.** Today's tabs get flags that default to on for the self-serve organization. A clinic's patient starts with a short menu instead of fifteen tabs.
- Every change is written to `audit_log`.

We keep flags in our own database and not in an outside flag service: they are product data, they are read next to clinic data and in scheduled jobs, and nothing about a clinic leaves the system.

| Flag | What it switches | First clinic |
| --- | --- | --- |
| `home_practice` | Plan, today's practice, practice log | on |
| `visits` | Visit log with the clinic's own measures | on |
| `visit_brief` | The one page | on |
| `check_ins` | Before and after ratings, a weekly question | on |
| `message_handoff` | A ready text the therapist sends from their own WhatsApp | on |
| `wearables` | Ring or watch block; options list the allowed sources | on, optional per patient |
| `auto_reminders` | Messages the system sends by itself | off until the pilot works |
| `ai_brief` | AI drafts the summary, the therapist approves | off |
| `questionnaires` | Standard questionnaires | off (see section 8) |

## 4. Program template

A template is a versioned document. Publishing freezes a version; an enrolment keeps the version it started with, and the therapist adjusts the patient's own copy.

- **Phases and visits**: how many, how far apart.
- **Practices**: name, one sentence of *why*, instructions, schedule, target, and for paced breathing the rate, inhale to exhale ratio and length.
- **Measures**: what is recorded in a visit (label, unit, range), so one clinic logs HRV amplitude and another logs finger temperature or muscle tension.
- **Attention rules**: chosen from a fixed list with their own numbers, for example "no practice for 4 days".

The defaults must stay editable because the field has no single protocol: a review of 143 studies found three families of protocols and no agreement on weeks, minutes or the mix of clinic and home ([Lalanza 2023](https://pmc.ncbi.nlm.nih.gov/articles/PMC10412682/)). A meta-analysis of remote training linked **less** than twenty minutes a day with better results ([Vann-Adibe 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC13525029/)); that is an association, not a reason to set a number for the therapist.

## 5. Data

Additive migration, row-level security and an `oura_app` policy on every table.

| Table | Holds |
| --- | --- |
| `org_settings`, `org_features` | Section 2 and 3 |
| `program_templates` | Shared library (`org_id` null) or a clinic's own; version, status, definition |
| `care_enrollments` | Member, clinic, template version, status (`invited`, `active`, `paused`, `completed`), the name the clinic uses (encrypted) |
| `plan_items` | The patient's practices: why, schedule, target, dates, who set it |
| `practice_logs` | Item, day, state, minutes, rating before and after, source; a client-made id so a retry never counts twice |
| `clinic_visits` | Number, date, measures, private note, summary shared with the patient |
| `invites` | Staff and patients: token hash, expiry, single use |
| `consents.org_id` | New column. Existing rows without it count only for the member's own organization |

`care_enrollments` leaves `members.org_id` alone. That lets one person keep their own account, join a clinic, leave it, or be in two.

## 6. The screens

- **Patient, today**: the practice, why it matters to them, start (timer or breathing guide), one rating, done. Then "my plan" and "who sees what". Nothing else.
- **Therapist, this week**: visits coming up, then who needs a look and the reason in words.
- **Therapist, the one page**, in reading order: what the patient wrote; practice (5 of 7 days); ratings before and after; sleep and heart rate against the patient's own usual, if shared; last visit's note; next week's plan with "same again" as the first button. Targets: read in one minute, plan updated in two.

A practice day has five states: done, partly, missed, **excused** (ill, travelling) and **no information**. "No information" is never shown as missed. We show "5 of 7" and no score out of 100, because a grade for relaxing works against relaxing.

## 7. What we take from Miora

Seen on its public pages and in the plan structure its connector returns. The screens behind its login were not reviewed.

| Miora | Here |
| --- | --- |
| A protocol: goals, then items, each with a reason tied to the person | The same shape in `plan_items`. The therapist writes it |
| Free text becomes a measurable schedule ("2x/week" to `per_week, min 2`) | The same, with the therapist confirming what was understood |
| Hit, partial, miss, no signal; excused days; pausing the plan | Taken as they are |
| Short messages with one question, where people already chat | One message a day at most, quiet hours, no health content |
| Weekly review that adjusts the plan | The visit does this; the one page prepares it |
| Concierge: clinicians design, the software runs it daily | This is the clinic model |
| AI builds and changes the plan by itself; suggests supplements; books and buys | **Not taken.** AI drafts, a person approves |
| Session replay on its site | **Not taken.** No analytics on health pages |

## 8. Messages, AI and safety

**Messages, in two steps.** First, `message_handoff`: the app prepares the text and the therapist sends it from their own WhatsApp. No cost, no approval process, and it comes from a person the patient knows. Later, `auto_reminders` through the WhatsApp Business Platform. Its [policy](https://whatsappbusiness.com/policy/) requires opt-in, allows a business to start a conversation only with an approved template, and bars health information where regulation prohibits it. Our messages therefore say "a reminder from the clinic" with a link, and never a symptom, a number or the kind of treatment.

After several unanswered days the system tells the therapist. It does not send more messages.

**AI** drafts and never decides. `ai_brief` needs its own yes from the patient, because the text goes to an outside company. Every sentence in a draft points to the row it came from. The page works fully without it.

**Safety.** Every patient page says that nobody reads it in real time and shows the emergency number the clinic set. Attention rules are reminders to look, not medical alarms. `questionnaires` stays off until the clinic has a written procedure for a worrying answer: PHQ-9, for example, asks about self-harm.

## 9. Consent and names

- Two separate yeses, each per clinic: **the program** (practice, ratings, what I write) and **my wearable data**. Someone with no ring needs only the first.
- Stopping takes effect at once and does not end the treatment.
- `org_settings.identity_mode` is `coded` (default, as today) or `named`. A private therapist knows their patients by name, and a code would only cause mistakes. **This changes the rule "no names in the care view" and needs the owner's decision.** The name sits on the enrolment, encrypted, so no other clinic or organization query can load it.
- Medications, labs, Apple Health and the detailed Oura tables stay member-only. Showing any of them to a clinic is a separate decision.

## 10. Order of work

1. **Foundation**: registry, `org_features`, `org_settings`, consent per clinic, enrolments, invites. Nothing changes for current members.
2. **The loop**: template, today's practice, visits, the one page, message handoff. Shown with synthetic patients only.
3. **Pilot**: three to five patients for four weeks.
4. **Second clinic of another kind**, set up with data only. Then, by what the pilot shows: automatic reminders, AI draft, watch data, a template editor.

**The second-clinic test** runs from step 1: two made-up clinics with different flags, wording and templates go through the same pages in one test suite. If either needs an `if`, the design is wrong.

The pilot answers four questions: do patients still practise in week 4, does the therapist open the page before visits, how long it takes, and did it change what was said in the room.

### Before the first real patient

- [ ] The repository is private (it is public today)
- [ ] A verified sending domain (sign-in emails reach only the account owner today)
- [ ] A paid Vercel plan (Hobby is for non-commercial use)
- [ ] Staff sign-in by invitation, and the demo login off or on a separate deployment
- [ ] Export and deletion on request, and how long data is kept
- [ ] Children: what happens when the birth date says under 18 (parent consent)
- [ ] Legal review: the agreement between us and the clinic, the consent text, Amendment 13 to the Privacy Protection Law, and whether any part counts as a medical device

## Open questions for the clinic

1. What happens from the first phone call to the last visit, and how many visits is typical?
2. What do patients practise at home, how do they get the instructions, and how do you find out whether they did it?
3. Which equipment and which three to five numbers do you write down in a visit? Can the software export them?
4. What do you wish you knew in the minute before a patient walks in?
5. How many patients already wear a watch or a ring, and which one?
6. Where are notes and appointments kept today, and what must not be duplicated?
7. How do patients reach you between visits, and when is it too much?
