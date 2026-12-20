// Holt die Kalender (iCal) von Booking.com und Airbnb und überträgt die Belegungen
// als Buchungen in die Datenbank. Aufruf aus der App durch angemeldete Mitarbeiter.
// Neu: anlegen. Geändert: Daten anpassen. Nicht mehr im Kalender: stornieren.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

type Ev = { uid: string; start: string; end: string; summary: string; description: string; url: string };

// iCal lesen: Zeilenfortsetzungen zusammenfügen, VEVENT-Blöcke auswerten
function parseIcs(text: string): Ev[] {
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out: Ev[] = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') {
      if (cur?.DTSTART && cur?.DTEND) {
        out.push({ uid: cur.UID || cur.DTSTART + cur.DTEND, start: toDate(cur.DTSTART), end: toDate(cur.DTEND), summary: unesc(cur.SUMMARY || ''), description: unesc(cur.DESCRIPTION || ''), url: cur.URL || '' });
      }
      cur = null; continue;
    }
    if (!cur) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const key = line.slice(0, i).split(';')[0].toUpperCase();
    cur[key] = line.slice(i + 1);
  }
  return out;
}
const toDate = (v: string) => { const d = v.replace(/[^0-9]/g, '').slice(0, 8); return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`; };
const unesc = (s: string) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: 'Nicht angemeldet.' }, 401);
  const db = createClient(url, service);
  const { data: me } = await db.from('profiles').select('role, active').eq('id', user.id).single();
  if (!me || !me.active) return json({ error: 'Kein Zugriff.' }, 403);

  const { force } = await req.json().catch(() => ({}));
  const { data: feeds } = await db.from('ical_feeds').select('*');
  const today = new Date().toISOString().slice(0, 10);
  const results: unknown[] = [];

  for (const f of feeds ?? []) {
    // Höchstens alle 10 Minuten abholen, außer ein Admin drückt "Jetzt abgleichen"
    if (!(force && me.role === 'admin') && f.last_sync_at && Date.now() - new Date(f.last_sync_at).getTime() < 10 * 60 * 1000) continue;
    let status = 'ok', count = 0;
    try {
      const r = await fetch(f.url, { headers: { 'User-Agent': 'calendar-sync' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const text = await r.text();
      if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Kein Kalender unter diesem Link');
      let events = parseIcs(text).filter(e => e.end >= today && e.end > e.start);
      // Airbnb: "Not available" sind eigene Sperren, keine Buchungen
      if (f.channel === 'airbnb') events = events.filter(e => !/not available/i.test(e.summary));
      count = events.length;

      const { data: existing } = await db.from('bookings').select('id, external_uid, check_in, check_out, status').eq('feed', f.id);
      const byUid = new Map((existing ?? []).map(b => [b.external_uid, b]));
      const label = f.channel === 'airbnb' ? 'Airbnb-Gast' : 'Booking.com-Gast';

      for (const e of events) {
        const link = e.url || (e.description.match(/https:\/\/\S+/) || [''])[0];
        const old = byUid.get(e.uid);
        if (!old) {
          await db.from('bookings').insert({
            villa: f.villa, check_in: e.start, check_out: e.end, name: label, channel: f.channel,
            status: 'bestaetigt', adults: 0, kids: 0, source: 'ical', feed: f.id, external_uid: e.uid,
            external_url: link.startsWith('https://') ? link : null,
            note: 'Automatisch aus dem Kalender übernommen. Namen und Personenzahl bitte ergänzen.',
          });
        } else if (old.check_in !== e.start || old.check_out !== e.end || old.status === 'storniert') {
          await db.from('bookings').update({ check_in: e.start, check_out: e.end, status: old.status === 'storniert' ? 'bestaetigt' : old.status }).eq('id', old.id);
        }
        byUid.delete(e.uid);
      }
      // Nicht mehr im Kalender (und noch nicht vorbei): stornieren
      for (const b of byUid.values()) {
        if (b.status !== 'storniert' && b.check_out >= today) await db.from('bookings').update({ status: 'storniert' }).eq('id', b.id);
      }
    } catch (err) {
      status = 'Fehler: ' + (err instanceof Error ? err.message : String(err));
    }
    await db.from('ical_feeds').update({ last_sync_at: new Date().toISOString(), last_status: status, event_count: count }).eq('id', f.id);
    results.push({ villa: f.villa, channel: f.channel, status, count });
  }
  return json({ ok: true, results });
});
