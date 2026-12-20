// Lädt eine neue Person per E-Mail ein und setzt ihre Rolle.
// Nur angemeldete Admins dürfen das. Läuft auf dem Server, damit der
// service_role Schlüssel nie im Browser landet.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = Deno.env.get('SUPABASE_URL')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: 'Nicht angemeldet.' }, 401);

  const admin = createClient(url, service);
  const { data: me } = await admin.from('profiles').select('role, active').eq('id', user.id).single();
  if (!me || me.role !== 'admin' || !me.active) return json({ error: 'Nur Admins dürfen Benutzer einladen.' }, 403);

  const { email, name, role, redirectTo } = await req.json().catch(() => ({}));
  if (typeof email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Ungültige E-Mail.' }, 400);
  if (!['admin', 'rezeption', 'facility', 'reinigung'].includes(role)) return json({ error: 'Ungültige Rolle.' }, 400);

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { name: typeof name === 'string' ? name.slice(0, 100) : '' },
    redirectTo: typeof redirectTo === 'string' ? redirectTo : undefined,
  });
  if (error) return json({ error: error.message }, 400);

  await admin.from('profiles').update({ role, name: typeof name === 'string' ? name.slice(0, 100) : '' }).eq('id', data.user.id);
  return json({ ok: true });
});
