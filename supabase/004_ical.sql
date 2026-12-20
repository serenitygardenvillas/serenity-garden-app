-- Serenity Garden, Erweiterung 4: Buchungen von Booking.com und Airbnb einlesen (iCal)
-- Einmal im Supabase SQL Editor ausführen. Bestehende Daten bleiben erhalten.

-- Kalender-Links je Villa und Plattform (nur Admins sehen und ändern sie)
create table public.ical_feeds (
  id uuid primary key default gen_random_uuid(),
  villa text not null references public.villas,
  channel text not null check (channel in ('booking', 'airbnb')),
  url text not null,
  last_sync_at timestamptz,
  last_status text,
  event_count int,
  unique (villa, channel)
);
alter table public.ical_feeds enable row level security;
create policy "Admin verwaltet Kalender-Links" on public.ical_feeds for all to authenticated
  using (public.my_role()::text = 'admin') with check (public.my_role()::text = 'admin');
grant select, insert, update, delete on public.ical_feeds to authenticated;

-- Herkunft der Buchungen
alter table public.bookings add column source text not null default 'manual' check (source in ('manual', 'ical'));
alter table public.bookings add column feed uuid references public.ical_feeds on delete set null;
alter table public.bookings add column external_uid text;
alter table public.bookings add column external_url text;
create unique index bookings_feed_uid on public.bookings (feed, external_uid) where external_uid is not null;

-- Zeitpunkt des letzten Abgleichs für alle sichtbar (ohne die Links selbst)
create view public.ical_status with (security_invoker = false) as
  select villa, channel, last_sync_at, last_status, event_count from public.ical_feeds;
grant select on public.ical_status to authenticated;

-- Importierte Buchungen sind Tatsachen von der Plattform: keine Sperre durch Prüfungen.
-- Konflikte zeigt die App in der Übersicht an.
create or replace function public.check_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare g int; cap int; c record;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if new.status = 'storniert' or new.source = 'ical' then return new; end if;
  perform pg_advisory_xact_lock(hashtext(new.villa));
  select buffer_days, max_persons into g, cap from villas where id = new.villa;
  if new.adults + new.kids > cap then
    raise exception 'Diese Villa ist für höchstens % Personen ausgelegt.', cap;
  end if;
  select * into c from bookings b
   where b.villa = new.villa and b.id <> new.id and b.status <> 'storniert'
     and b.check_in < new.check_out + g and b.check_out + g > new.check_in
   limit 1;
  if found then
    raise exception 'Konflikt mit % (% bis %). Zwischen zwei Buchungen müssen % freie Tage liegen.',
      c.name, to_char(c.check_in, 'DD.MM.'), to_char(c.check_out, 'DD.MM.'), g;
  end if;
  return new;
end $$;
