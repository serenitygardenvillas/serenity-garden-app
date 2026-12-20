-- 006: Gesperrte Tage aus Booking.com/Airbnb von echten Buchungen unterscheiden.
-- ical_kind: leer = automatisch (überschneidet sich eine Direktbuchung, gilt der Eintrag als Sperre),
-- 'sperre' = von Hand als Sperre markiert, 'buchung' = von Hand als echte Buchung markiert.
alter table public.bookings add column if not exists ical_kind text check (ical_kind in ('sperre', 'buchung'));
