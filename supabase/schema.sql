-- Serenity Garden: Datenbank, Rollen und Zugriffsregeln
-- Einmal im Supabase SQL Editor ausführen.

-- Rollen
create type public.rolle as enum ('admin', 'rezeption', 'reinigung');

-- Benutzerprofile (eins pro Login)
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  name text,
  role public.rolle not null default 'reinigung',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Neues Login bekommt automatisch ein Profil mit der kleinsten Rolle.
-- Die Rolle setzt danach nur ein Admin (oder die Einladungsfunktion).
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Rolle der angemeldeten Person (null, wenn gesperrt)
create function public.my_role() returns public.rolle
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and active
$$;

alter table public.profiles enable row level security;
create policy "eigenes Profil oder Admin lesen" on public.profiles for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');
create policy "Admin ändert Profile" on public.profiles for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Villen
create table public.villas (
  id text primary key,
  name text not null,
  max_persons int not null check (max_persons > 0),
  buffer_days int not null default 0 check (buffer_days between 0 and 5),
  sort int not null default 0
);
insert into public.villas (id, name, max_persons, buffer_days, sort) values
  ('v1', 'Serenity Villa', 20, 1, 1),
  ('v2', 'Garden Villa',    7, 0, 2),
  ('v3', 'Poolvilla',      11, 1, 3);

alter table public.villas enable row level security;
create policy "Team liest Villen" on public.villas for select to authenticated
  using (public.my_role() is not null);
create policy "Admin ändert Villen" on public.villas for update to authenticated
  using (public.my_role() = 'admin') with check (public.my_role() = 'admin');

-- Buchungen
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  villa text not null references public.villas,
  check_in date not null,
  check_out date not null,
  name text not null,
  email text,
  phone text,
  country text,
  adults int not null default 1 check (adults >= 0),
  kids int not null default 0 check (kids >= 0),
  channel text not null default 'direkt' check (channel in ('direkt', 'booking', 'airbnb', 'telefon')),
  price numeric(10,2) not null default 0,
  paid numeric(10,2) not null default 0,
  status text not null default 'anfrage' check (status in ('anfrage', 'bestaetigt', 'angezahlt', 'bezahlt', 'storniert')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users default auth.uid(),
  check (check_out > check_in)
);
create index bookings_villa_dates on public.bookings (villa, check_in, check_out);

-- Prüfung in der Datenbank: Personenzahl, Überschneidung und Puffertage.
-- Greift auch, wenn zwei Personen gleichzeitig buchen.
create function public.check_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare g int; cap int; c record;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if new.status = 'storniert' then return new; end if;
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
create trigger bookings_check before insert or update on public.bookings
  for each row execute function public.check_booking();

alter table public.bookings enable row level security;
create policy "Team liest Buchungen" on public.bookings for select to authenticated
  using (public.my_role() is not null);
create policy "Rezeption legt an" on public.bookings for insert to authenticated
  with check (public.my_role() in ('admin', 'rezeption'));
create policy "Rezeption ändert" on public.bookings for update to authenticated
  using (public.my_role() in ('admin', 'rezeption')) with check (public.my_role() in ('admin', 'rezeption'));
create policy "Rezeption löscht" on public.bookings for delete to authenticated
  using (public.my_role() in ('admin', 'rezeption'));

-- Live-Aktualisierung für alle offenen Browser
alter publication supabase_realtime add table public.bookings, public.villas;

-- Zugriffsrechte für angemeldete Personen (die Zeilen-Regeln oben schränken weiter ein)
grant usage on schema public to authenticated;
grant select, update on public.profiles to authenticated;
grant select, update on public.villas to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;
grant execute on function public.my_role() to authenticated;
