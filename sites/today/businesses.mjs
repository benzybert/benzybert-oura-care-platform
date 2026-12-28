/* The kinds of business that use today, and what each one starts with. The page and the server read this same file.
   The ticks are a starting guess that the admin changes, not medical advice. `missing` is what such a business may
   also ask for and today doesn't collect: it is only ever shown as missing, never as something to switch on.
   A new kind is a new entry here. */
export const MEASURE_IDS = ['hrv', 'lowestHeartRate', 'sleepHours', 'sleepScore', 'readinessScore'];
export const TYPES = {
  sleep: { label: 'Sleep clinic', gets: ['sleepHours', 'sleepScore', 'lowestHeartRate'], missing: ['Bedtime and wake time', 'Sleep stages', 'Breathing and oxygen at night'] },
  heart: { label: 'Heart patients', gets: ['lowestHeartRate', 'hrv', 'sleepHours'], missing: ['Blood pressure', 'ECG', 'Heart rate during the day', 'Steps and activity'] },
  biofeedback: { label: 'Biofeedback clinic', gets: ['hrv', 'lowestHeartRate', 'sleepHours'], missing: ['Home practice', 'Measurements from the visit'] },
  other: { label: 'Something else', gets: [...MEASURE_IDS], missing: [] },
};
