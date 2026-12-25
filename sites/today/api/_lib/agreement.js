// What a patient agrees to, word for word. The version is saved with each agreement, so change the version
// whenever the text changes. A lawyer has not checked this text: see "Before a real patient" in docs/MESSAGES.md.
const version = '2026-12-25-bed-times';
module.exports = {
  version,
  // The versions whose text names bedtime and wake time. Under any other, they are neither kept nor shown.
  withBedTimes: [version],
  sees: [
    'Five numbers for each night: HRV, lowest heart rate, hours of sleep, sleep score and readiness score.',
    'When you went to bed and when you got up, as your ring recorded it.',
    'The 60 nights before you connect Oura, and every night after that.',
    'Whether your Oura is connected, and when it last sent data.',
  ],
  limits: [
    'Nothing else from Oura, and not your Google account.',
    'Nobody watches your nights live. In an emergency, call your local emergency number.',
    'You can stop sharing at any time. It works right away.',
  ],
};
