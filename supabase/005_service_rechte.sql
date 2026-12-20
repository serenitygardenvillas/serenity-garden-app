-- 005: Rechte für die Server-Funktionen (Edge Functions laufen als "service_role").
-- In neuen Supabase-Projekten bekommt service_role keine Tabellenrechte automatisch.
-- Ohne diese Zeilen antwortet der Booking.com/Airbnb-Abgleich mit "403: Kein Zugriff".
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
