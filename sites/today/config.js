/* The new system's own Supabase project, separate from the old platform. Both values are public by
   design: row-level security (docs/today-db.sql) is what protects the data. While they are empty,
   sign-in is off and the screens run as a preview that saves nothing. */
window.TODAY_CONFIG = {
  supabaseUrl: '',
  supabaseKey: '',
  // The Oura app's Client ID, the same app as the old platform's (public, never the secret).
  // That app must list <site>/onboarding as a redirect URI, or Oura answers 400.
  ouraClientId: '1ff2f448-2fbf-4756-91fa-01189dfe627a',
  // The product's own WhatsApp number (not a person's), country code first, digits only. Everyone who reaches the screen sees it.
  whatsappNumber: '',
};
