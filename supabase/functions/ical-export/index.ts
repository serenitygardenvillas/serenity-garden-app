// Gibt die Belegung einer Villa als Kalender (iCal) aus, damit Booking.com und Airbnb
// die Tage automatisch sperren. Aufruf ohne Anmeldung, geschützt durch den geheimen Schlüssel im Link:
//   .../functions/v1/ical-export?t=<Schlüssel>&fuer=booking   (bzw. fuer=airbnb)
// Enthalten: alle nicht stornierten Buchungen der Villa, außer denen, die von der Plattform selbst stammen,
// jeweils verlängert um die freien Puffertage vor und nach dem Aufenthalt.
// WICHTIG: In Supabase bei dieser Funktion "Verify JWT" ausschalten, sonst können die Plattformen sie nicht abrufen.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = (s: string, add: number) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + add); return d.toISOString().slice(0, 10).replace(/-/g, ''); };
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const token = u.searchParams.get('t') || '';
  const fuer = u.searchParams.get('fuer') || '';
  if (!UUID.test(token)) return new Response('Not found', { status: 404 });

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: ex } = await db.from('ical_export').select('villa').eq('token', token).maybeSingle();
  if (!ex) return new Response('Not found', { status: 404 });
  const { data: villa } = await db.from('villas').select('id, name, buffer_days').eq('id', ex.villa).single();
  const gap = Math.max(0, villa?.buffer_days ?? 0);
  const today = new Date().toISOString().slice(0, 10);

  const { data: rows } = await db.from('bookings')
    .select('id, check_in, check_out, status, source, channel, ical_kind')
    .eq('villa', ex.villa).neq('status', 'storniert').gte('check_out', today);

  const list = (rows ?? []).filter(b =>
    // Was von der Plattform selbst kommt, schicken wir nicht zurück
    !(b.source === 'ical' && b.channel === fuer) &&
    // Von Hand als Sperre markierte Einträge sind keine Belegung
    !(b.source === 'ical' && b.ical_kind === 'sperre'));

  const now = stamp();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Serenity Garden//Belegung//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const b of list) {
    lines.push('BEGIN:VEVENT', `UID:${b.id}@serenity-garden`, `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${day(b.check_in, -gap)}`, `DTEND;VALUE=DATE:${day(b.check_out, gap)}`,
      'SUMMARY:Belegt', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store' },
  });
});
