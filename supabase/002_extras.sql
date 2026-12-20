-- Serenity Garden, Erweiterung 2: Facility Management, Ressourcen, Extras und Aufgaben
-- Einmal im Supabase SQL Editor ausführen (nach schema.sql). Bestehende Daten bleiben erhalten.

-- Neue Rolle
alter type public.rolle add value if not exists 'facility';

-- Ressourcen (Sauna, Hot Pot, Jacuzzi, SPA Sauna)
create table public.resources (
  id text primary key,
  name text not null,
  villa text references public.villas,          -- leer = gehört zu keiner Villa
  active boolean not null default true,
  sort int not null default 0
);
insert into public.resources (id, name, villa, sort) values
  ('sauna-sv',   'Sauna Serenity Villa',   'v1', 1),
  ('hotpot-sv',  'Hot Pot Serenity Villa', 'v1', 2),
  ('jacuzzi-gv', 'Jacuzzi Garden Villa',   'v2', 3),
  ('spa-sauna',  'SPA Sauna',              null, 4);

-- Aufgaben-Vorlagen je Ressource. offset_minutes: negativ = vorher, positiv = danach.
-- anchor: 'start' = bezogen auf Beginn, 'end' = bezogen auf Ende.
create table public.task_templates (
  id uuid primary key default gen_random_uuid(),
  resource text not null references public.resources on delete cascade,
  title text not null,
  anchor text not null default 'start' check (anchor in ('start', 'end')),
  offset_minutes int not null default 0,
  sort int not null default 0
);
insert into public.task_templates (resource, title, anchor, offset_minutes, sort) values
  ('hotpot-sv',  'Wasser einfüllen',                  'start', -360, 1),
  ('hotpot-sv',  'Holz bereitstellen und anheizen',   'start', -180, 2),
  ('hotpot-sv',  'Wasser ablassen und reinigen',      'end',    720, 3),
  ('sauna-sv',   'Sauna anheizen',                    'start',  -60, 1),
  ('sauna-sv',   'Sauna reinigen',                    'end',     60, 2),
  ('jacuzzi-gv', 'Wasser prüfen und aufheizen',       'start', -240, 1),
  ('jacuzzi-gv', 'Reinigen und abdecken',             'end',     60, 2),
  ('spa-sauna',  'SPA Sauna anheizen',                'start',  -60, 1),
  ('spa-sauna',  'SPA Sauna reinigen',                'end',     60, 2);

-- Gebuchte Extras. Zeiten sind Ortszeit Polen.
create table public.extras (
  id uuid primary key default gen_random_uuid(),
  resource text not null references public.resources,
  booking uuid references public.bookings on delete set null,
  day date not null,
  start_time time not null,
  end_time time not null,
  guest_name text,
  persons int not null default 2 check (persons >= 0),
  price numeric(10,2) not null default 0,
  status text not null default 'bestaetigt' check (status in ('angefragt', 'bestaetigt', 'storniert')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users default auth.uid()
);
create index extras_resource_day on public.extras (resource, day);

-- Aufgaben, automatisch aus den Vorlagen erzeugt
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  extra uuid not null references public.extras on delete cascade,
  resource text not null references public.resources,
  title text not null,
  due_at timestamp not null,                   -- Ortszeit Polen
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid references auth.users,
  sort int not null default 0
);
create index tasks_due on public.tasks (due_at);

-- Prüfung: Ende nach Beginn, keine Überschneidung auf derselben Ressource
create function public.check_extra() returns trigger
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if new.end_time <= new.start_time then raise exception 'Das Ende muss nach dem Beginn liegen.'; end if;
  if new.status = 'storniert' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('extra-' || new.resource));
  select * into c from extras e
   where e.resource = new.resource and e.id <> new.id and e.status <> 'storniert'
     and e.day = new.day and e.start_time < new.end_time and e.end_time > new.start_time
   limit 1;
  if found then
    raise exception 'Schon gebucht von % bis % (%).', to_char(c.start_time, 'HH24:MI'), to_char(c.end_time, 'HH24:MI'), coalesce(c.guest_name, 'ohne Name');
  end if;
  return new;
end $$;
create trigger extras_check before insert or update on public.extras
  for each row execute function public.check_extra();

-- Aufgaben erzeugen oder bei Änderung neu berechnen. Erledigte Aufgaben bleiben erhalten.
create function public.gen_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.resource = old.resource and new.day = old.day
     and new.start_time = old.start_time and new.end_time = old.end_time and new.status = old.status then
    return new;
  end if;
  delete from tasks where extra = new.id and not done;
  if new.status <> 'storniert' then
    insert into tasks (extra, resource, title, due_at, sort)
    select new.id, new.resource, t.title,
           (new.day + case when t.anchor = 'start' then new.start_time else new.end_time end) + make_interval(mins => t.offset_minutes),
           t.sort
      from task_templates t
     where t.resource = new.resource
       and not exists (select 1 from tasks d where d.extra = new.id and d.done and d.title = t.title);
  end if;
  return new;
end $$;
create trigger extras_tasks after insert or update on public.extras
  for each row execute function public.gen_tasks();

-- Zugriffsregeln
alter table public.resources enable row level security;
alter table public.task_templates enable row level security;
alter table public.extras enable row level security;
alter table public.tasks enable row level security;

create policy "Team liest Ressourcen" on public.resources for select to authenticated using (public.my_role() is not null);
create policy "Admin pflegt Ressourcen" on public.resources for all to authenticated
  using (public.my_role()::text = 'admin') with check (public.my_role()::text = 'admin');

create policy "Team liest Vorlagen" on public.task_templates for select to authenticated using (public.my_role() is not null);
create policy "Admin pflegt Vorlagen" on public.task_templates for all to authenticated
  using (public.my_role()::text = 'admin') with check (public.my_role()::text = 'admin');

create policy "Team liest Extras" on public.extras for select to authenticated using (public.my_role() is not null);
create policy "Extras anlegen" on public.extras for insert to authenticated
  with check (public.my_role()::text in ('admin', 'rezeption', 'facility'));
create policy "Extras ändern" on public.extras for update to authenticated
  using (public.my_role()::text in ('admin', 'rezeption', 'facility'))
  with check (public.my_role()::text in ('admin', 'rezeption', 'facility'));
create policy "Extras löschen" on public.extras for delete to authenticated
  using (public.my_role()::text in ('admin', 'rezeption', 'facility'));

create policy "Team liest Aufgaben" on public.tasks for select to authenticated using (public.my_role() is not null);
create policy "Team hakt Aufgaben ab" on public.tasks for update to authenticated
  using (public.my_role() is not null) with check (public.my_role() is not null);

grant select, insert, update, delete on public.resources, public.task_templates, public.extras to authenticated;
grant select, update on public.tasks to authenticated;

alter publication supabase_realtime add table public.resources, public.task_templates, public.extras, public.tasks;
