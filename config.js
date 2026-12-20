// Werte aus Supabase: Project Settings > API Keys > Legacy API Keys.
// Der "anon public" Schlüssel darf öffentlich sein; der Zugriff wird über Login und Datenbank-Regeln geschützt.
// Den "service_role" Schlüssel NIEMALS hier eintragen.
export const SUPABASE_URL = 'https://hjfwhksaisuumhjrztdb.supabase.co';
export const SUPABASE_ANON_KEY = 'IHR-ANON-KEY';
// Name der Edge Function für Einladungen (so, wie sie in Supabase heißt)
export const INVITE_FUNCTION = 'clever-action';
