import { createClient } from '@supabase/supabase-js';

// Auth only. All data reads and writes go through the API.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321',
  import.meta.env.VITE_SUPABASE_ANON_KEY ?? 'anon-key-not-set',
);
