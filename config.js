// Werte aus Supabase: Project Settings > API Keys > API Keys (Publishable key).
// Der Publishable key darf öffentlich sein; der Zugriff wird über Login und Datenbank-Regeln geschützt.
// Den "service_role" Schlüssel NIEMALS hier eintragen.
export const SUPABASE_URL = 'https://hjfwhksaisuumhjrztdb.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_x1oUb8TJDAwtdGHXM1KW-A_VfHHIidw';
// Name der Edge Function für Einladungen (so, wie sie in Supabase heißt)
export const INVITE_FUNCTION = 'clever-action';
// Name der Edge Function für den Abgleich mit Booking.com und Airbnb
export const ICAL_FUNCTION = 'ical-sync';
// Name der Funktion, die den Kalender der App für Booking.com und Airbnb ausgibt
export const EXPORT_FUNCTION = 'ical-export';
