/* The new system's own Supabase project, separate from the old platform. Both values are public by
   design: row-level security (docs/today-db.sql) is what protects the data. While they are empty,
   sign-in is off and the screens run as a preview that saves nothing. */
window.TODAY_CONFIG = { supabaseUrl: '', supabaseKey: '' };
