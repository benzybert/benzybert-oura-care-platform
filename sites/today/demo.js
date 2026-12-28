/* /demo: one made-up patient, drawn by the same code as a therapist's /patients. Open to anyone with the link.
   It never talks to the server, so nothing real can show here, not even for somebody who is signed in. */
import { $, element, heading, show } from './dom.mjs';
import { latestNight, nightsView } from './nights-view.mjs';
import { samplePatients } from './sample-patients.mjs';

const { name, nights } = samplePatients(new Date().toLocaleDateString('en-CA')).find(({ id }) => id === 'b');
show($('view'), [
  heading(name),
  element('p', { class: 'sub' }, latestNight(nights)),
  element('p', { class: 'warn' }, element('strong', {}, 'Sample data. '), 'The patient and the numbers are made up. A therapist sees a real patient’s nights this way only after the patient agrees.'),
  ...nightsView(nights, 'their'),
]);
