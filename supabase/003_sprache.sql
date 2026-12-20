-- Serenity Garden, Erweiterung 3: Sprache pro Benutzer (Deutsch / Polnisch)
-- Einmal im Supabase SQL Editor ausführen. Bestehende Daten bleiben erhalten.

-- Sprache im Profil. Neue Mitarbeiter bekommen Polnisch, bestehende Konten Deutsch.
alter table public.profiles add column lang text not null default 'pl' check (lang in ('de', 'pl'));
update public.profiles set lang = 'de';

-- Polnische Namen für Ressourcen und Aufgaben
alter table public.resources add column name_pl text;
alter table public.task_templates add column title_pl text;
alter table public.tasks add column title_pl text;

update public.resources set name_pl = case id
  when 'sauna-sv'   then 'Sauna Serenity Villa'
  when 'hotpot-sv'  then 'Balia Serenity Villa'
  when 'jacuzzi-gv' then 'Jacuzzi Garden Villa'
  when 'spa-sauna'  then 'Sauna SPA'
  else name_pl end;

update public.task_templates set title_pl = case title
  when 'Wasser einfüllen'                then 'Napełnić wodą'
  when 'Holz bereitstellen und anheizen' then 'Przygotować drewno i rozpalić'
  when 'Wasser ablassen und reinigen'    then 'Spuścić wodę i wyczyścić'
  when 'Sauna anheizen'                  then 'Nagrzać saunę'
  when 'Sauna reinigen'                  then 'Wyczyścić saunę'
  when 'Wasser prüfen und aufheizen'     then 'Sprawdzić wodę i podgrzać'
  when 'Reinigen und abdecken'           then 'Wyczyścić i przykryć'
  when 'SPA Sauna anheizen'              then 'Nagrzać saunę SPA'
  when 'SPA Sauna reinigen'              then 'Wyczyścić saunę SPA'
  else title_pl end;

update public.tasks k set title_pl = t.title_pl
  from public.task_templates t where t.resource = k.resource and t.title = k.title;

-- Aufgaben übernehmen künftig auch den polnischen Titel
create or replace function public.gen_tasks() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.resource = old.resource and new.day = old.day
     and new.start_time = old.start_time and new.end_time = old.end_time and new.status = old.status then
    return new;
  end if;
  delete from tasks where extra = new.id and not done;
  if new.status <> 'storniert' then
    insert into tasks (extra, resource, title, title_pl, due_at, sort)
    select new.id, new.resource, t.title, t.title_pl,
           (new.day + case when t.anchor = 'start' then new.start_time else new.end_time end) + make_interval(mins => t.offset_minutes),
           t.sort
      from task_templates t
     where t.resource = new.resource
       and not exists (select 1 from tasks d where d.extra = new.id and d.done and d.title = t.title);
  end if;
  return new;
end $$;
