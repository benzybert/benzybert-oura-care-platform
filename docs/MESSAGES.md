# Messages (the new system, "today")

Status (Dec 2026): `/messages` on the new site saves the settings and the rules, and tests a rule on the therapist's real patients. Someone who isn't signed in gets a preview with made-up patients. **Nothing is sent.** The owner wants WhatsApp to be where the product talks to people, not a contact button.

## The idea

"Messages" is a feature that is switched on per clinic and has settings. Inside those limits, a rule decides what is sent:

> **When** a new night of data arrives, **if** HRV is above 60, **send** a WhatsApp to the patient and the therapist.

| Portal | Defines | Built |
| --- | --- | --- |
| Admin (the owner) | Messages on or off, quiet hours, most messages per person per day | Yes, saved |
| Therapist | The rules | Yes, saved |
| Patient | Sees what they get, can stop it | No. They can see their own nights and who else gets them, and stop that |

Decided by the owner: therapists write the rules, inside the admin's limits; "caregiver" means the therapist; the message is a fixed line and a link, without health numbers.

## A rule is data

`{ trigger, conditions: [{ measure, comparison, value, nights }], recipients, channel, message }`

Each part names an entry in a list in `sites/today/rules.mjs`. A new trigger, measure, channel or text is a new entry, and old rules keep working. That file has no page or network code, so the server can run the same file. Tests: `sites/today-tests/rules.test.mjs`.

- **Broken or unknown means "do not send"**, for rules and for settings.
- **"Their usual"** is the average give or take one standard deviation of the 28 days before that night, with at least 7 nights. A fixed number fits one person and not another: "HRV above 60" sends once in 30 nights for sample patient A and every night for sample patient B.
- Values are rounded before they are compared, so the number shown is the number used. The exact number is neither above nor below.
- A missing night breaks "nights in a row".
- Quiet hours hold a message until they end. The daily limit counts per person over all rules, in the order of the list.

## Before anything is really sent

1. **A log of what was sent.** Accounts, settings, rules and nights are in the database already.
2. **The time a night arrived.** The test on a real patient assumes 08:00, because the server doesn't yet know when a ring synced.
3. **WhatsApp**: a phone number used only for this, a Meta business account, and Meta's approval of the texts (a business may start a conversation only with an approved text; free text works for 24 hours after the person writes).
4. **The law**: WhatsApp's [policy](https://whatsappbusiness.com/policy/) bars health information where regulation prohibits it. Israeli law has not been checked. Do this before a real patient.

Rules for real sending:

- The patient agreed first, and can stop at any time.
- One message per rule per night, never twice: write the log row before sending.
- The therapist gets one combined message, not one per patient. The preview tests one patient at a time and does not show this.
- A rule reads only the numbers the therapist's business gets and that patient agreed to (`api/patients.js` does this for the page).
- The switch, the limits and the agreement are checked again on the server at the moment of sending.
- There is a clear way to reach a human.
- It is never described as live monitoring: Oura data arrives after the ring syncs.

## Before a real patient

For now only the owner, their mother and test accounts. Before anyone else:

- A legal check in Israel: the text a patient agrees to (`sites/today/api/_lib/agreement.js`), keeping health data, and WhatsApp.
- The GitHub repository made private.
- A paid Vercel plan. The free one is for non-commercial use.
- Oura's approval of the app, for more than about 10 people.
- "Delete my account and data", which isn't built. Stopping ends the therapist's access, and disconnecting Oura ends the collecting, but the nights stay in the database.
- Backups of the database.

## Later

Other triggers (a set time, no data for some days, the patient wrote), and an AI conversation in the same chat, planned separately. Meta's [terms](https://www.facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform) (4.7) do not allow an AI assistant as the main product on WhatsApp in most countries; AI that is a side part of a business's own service is not barred by that clause, and Meta decides which is which. Keep the channel replaceable.
