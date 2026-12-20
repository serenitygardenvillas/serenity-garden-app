-- 007: Kalender-Export der App für Booking.com und Airbnb.
-- Pro Villa ein geheimer Schlüssel; nur Admins sehen ihn (er steckt im Export-Link).
create table if not exists public.ical_export (
  villa text primary key references public.villas on delete cascade,
  token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now()
);
insert into public.ical_export (villa) select id from public.villas on conflict do nothing;

alter table public.ical_export enable row level security;
drop policy if exists "Admin liest Export-Links" on public.ical_export;
create policy "Admin liest Export-Links" on public.ical_export for select to authenticated using (public.my_role() = 'admin');
drop policy if exists "Admin erneuert Export-Links" on public.ical_export;
create policy "Admin erneuert Export-Links" on public.ical_export for update to authenticated using (public.my_role() = 'admin') with check (public.my_role() = 'admin');
grant select, update on public.ical_export to authenticated;
grant all on public.ical_export to service_role;
