/* Public settings: everyone who opens the site can read these. Secrets are in the project's environment
   variables, never here. */
window.TODAY_CONFIG = {
  // The Oura app's Client ID, the same app as the old platform's (public, never the secret).
  // That app must list <site>/onboarding as a redirect URI, or Oura answers 400.
  ouraClientId: '1ff2f448-2fbf-4756-91fa-01189dfe627a',
  // The product's own WhatsApp number (not a person's), country code first, digits only. Everyone who reaches the screen sees it.
  whatsappNumber: '',
};
