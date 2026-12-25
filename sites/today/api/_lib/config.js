// Settings, read when they are used. Secrets come from the project's environment variables only.
const env = (name) => (process.env[name] || '').trim();

const config = {
  // Never taken from the request: links and redirects must not depend on a header someone else can set.
  siteUrl: () => env('SITE_URL') || 'https://today-health-context.vercel.app',
  databaseUrl: () => env('DATABASE_URL') || env('POSTGRES_URL'),
  encryptionKey: () => env('TOKEN_ENCRYPTION_KEY'),
  googleId: () => env('GOOGLE_CLIENT_ID'),
  googleSecret: () => env('GOOGLE_CLIENT_SECRET'),
  adminEmail: () => env('ADMIN_EMAIL').toLowerCase(),
  // Accounts exist only when all of these are set. Until then the pages are a preview.
  configured: () => Boolean(config.databaseUrl() && config.encryptionKey() && config.googleId() && config.googleSecret()),
};
module.exports = config;
