import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, INVITE_FUNCTION } from './config.js';

// Merken, ob die Seite über einen Einladungs- oder Passwort-Link geöffnet wurde,
// bevor Supabase die Adresse aufräumt.
const linkType = new URLSearchParams(location.hash.slice(1)).get('type');
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* ---------- Hilfsfunktionen ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const fd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pd = s => { const [a, b, c] = String(s).split('-').map(Number); return new Date(a, b - 1, c); };
const dn = s => { const [a, b, c] = String(s).split('-').map(Number); return Math.round(Date.UTC(a, b - 1, c) / 864e5); };
const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const nights = b => dn(b.out) - dn(b.in);
const dShort = s => pd(s).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const money = n => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 }).format(+n || 0);
const ST = { anfrage: 'Anfrage', bestaetigt: 'Bestätigt', angezahlt: 'Angezahlt', bezahlt: 'Bezahlt', storniert: 'Storniert' };
const CH = { direkt: 'Direkt', booking: 'Booking.com', airbnb: 'Airbnb', telefon: 'Telefon/E-Mail' };
const ROLES = { admin: 'Admin', rezeption: 'Rezeption', reinigung: 'Reinigung' };
const COLORS = ['#4f8a5b', '#3b78a8', '#c27a1f'];
const today = () => fd(new Date());

/* ---------- Zustand ---------- */
let me = null, profile = null, canWrite = false, canAdmin = false;
let villas = [], bookings = [], users = [], loaded = false;
let editing = null, undoRow = null, toastT = null, delArmed = false, channel = null;
let month = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

const vById = id => villas.find(v => v.id === id) || { id, name: id, cap: 6, gap: 0 };
const gapOf = id => Math.max(0, +vById(id).gap || 0);
const vColor = id => COLORS[Math.max(0, villas.findIndex(v => v.id === id)) % COLORS.length];
const active = b => b.status !== 'storniert';

/* ---------- Datenbank <-> App ---------- */
const fromRow = r => ({ id: r.id, villa: r.villa, in: r.check_in, out: r.check_out, name: r.name, email: r.email || '', phone: r.phone || '', country: r.country || '', adults: r.adults, kids: r.kids, channel: r.channel, price: +r.price || 0, paid: +r.paid || 0, status: r.status, note: r.note || '', updated: r.updated_at, updatedBy: r.updated_by });
const toRow = o => ({ villa: o.villa, check_in: o.in, check_out: o.out, name: o.name, email: o.email || null, phone: o.phone || null, country: o.country || null, adults: o.adults, kids: o.kids, channel: o.channel, price: o.price, paid: o.paid, status: o.status, note: o.note || null });
const villaFromRow = r => ({ id: r.id, name: r.name, cap: r.max_persons, gap: r.buffer_days, sort: r.sort });

async function loadVillas() {
  const { data, error } = await sb.from('villas').select('*').order('sort');
  if (!error) villas = data.map(villaFromRow);
}
async function loadBookings() {
  const { data, error } = await sb.from('bookings').select('*').order('check_in');
  if (error) { setStatus('error'); return; }
  bookings = data.map(fromRow); loaded = true;
  if (!$('dlg').hidden && editing && !bookings.some(b => b.id === editing)) closeForm();
  render();
}
async function loadUsers() {
  if (!canAdmin) return;
  const { data } = await sb.from('profiles').select('*').order('name');
  users = data || [];
  if (view === 'benutzer') renderUsers();
}

/* ---------- Anmeldung ---------- */
function showAuth(which) {
  $('app').hidden = true; $('authBox').hidden = false;
  $('loginForm').hidden = which !== 'login'; $('pwForm').hidden = which !== 'pw';
  setTimeout(() => $(which === 'pw' ? 'pNew' : 'lEmail').focus(), 0);
}
async function startApp(session) {
  me = session.user.id;
  const { data, error } = await sb.from('profiles').select('*').eq('id', me).maybeSingle();
  profile = data;
  if (error || !profile || !profile.active) {
    await sb.auth.signOut();
    $('lErr').textContent = error ? 'Profil konnte nicht geladen werden: ' + error.message
      : !profile ? 'Für dieses Konto gibt es noch kein Profil. Bitte wenden Sie sich an den Admin.'
      : 'Ihr Zugang ist gesperrt. Bitte wenden Sie sich an den Admin.';
    showAuth('login'); return;
  }
  canAdmin = profile.role === 'admin';
  canWrite = canAdmin || profile.role === 'rezeption';
  document.body.classList.toggle('ro', !canWrite);
  $('who').textContent = (profile.name || profile.email) + ' · ' + ROLES[profile.role];
  $('navUsers').hidden = !canAdmin;
  $('saveV').hidden = !canAdmin;
  $('authBox').hidden = true; $('app').hidden = false;
  await loadVillas();
  route();
  await loadBookings();
  loadUsers();
  if (!channel) {
    channel = sb.channel('aenderungen')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, loadBookings)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'villas' }, () => loadVillas().then(render))
      .subscribe();
  }
}
let started = false;
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY' || (session && (linkType === 'invite' || linkType === 'recovery') && !sessionStorage.getItem('pwSet'))) { showAuth('pw'); return; }
  if (event === 'SIGNED_OUT' || !session) { started = false; if (channel) { sb.removeChannel(channel); channel = null; } showAuth('login'); return; }
  if (!started && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) { started = true; setTimeout(() => startApp(session), 0); }
});
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('lErr').textContent = ''; $('lOk').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPw').value });
  if (error) $('lErr').textContent = 'Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen.';
  $('lPw').value = '';
});
$('forgot').addEventListener('click', async () => {
  const email = $('lEmail').value.trim(); $('lErr').textContent = ''; $('lOk').textContent = '';
  if (!email) { $('lErr').textContent = 'Bitte zuerst Ihre E-Mail eintragen.'; return; }
  await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $('lOk').textContent = 'Falls die Adresse bekannt ist, kommt gleich eine E-Mail mit einem Link.';
});
$('pwForm').addEventListener('submit', async e => {
  e.preventDefault(); $('pErr').textContent = '';
  const a = $('pNew').value, b = $('pNew2').value;
  if (a.length < 10) { $('pErr').textContent = 'Bitte mindestens 10 Zeichen verwenden.'; return; }
  if (a !== b) { $('pErr').textContent = 'Die beiden Passwörter stimmen nicht überein.'; return; }
  const { error } = await sb.auth.updateUser({ password: a });
  if (error) { $('pErr').textContent = 'Speichern fehlgeschlagen: ' + error.message; return; }
  $('pNew').value = $('pNew2').value = '';
  try { sessionStorage.setItem('pwSet', '1'); } catch (x) {}
  history.replaceState(null, '', location.pathname);
  const { data } = await sb.auth.getSession();
  if (data.session) { started = true; startApp(data.session); } else showAuth('login');
});
$('logout').addEventListener('click', () => sb.auth.signOut());

/* ---------- Zeitleiste ---------- */
function timeline(el, start, n) {
  const d0 = dn(fd(start)), td = today();
  const days = [...Array(n)].map((_, i) => addD(start, i));
  const cls = d => [d.getDay() % 6 === 0 ? 'we' : '', fd(d) === td ? 'td' : ''].join(' ');
  let h = `<div class="tl" style="grid-template-columns:minmax(110px,140px) repeat(${n},minmax(34px,1fr));min-width:${140 + n * 34}px">`;
  h += `<div class="h vl" style="grid-row:1;grid-column:1"></div>`;
  h += days.map((d, i) => `<div class="h ${cls(d)}" style="grid-row:1;grid-column:${i + 2}">${d.toLocaleDateString('de-DE', { weekday: 'short' }).slice(0, 2)}<b>${d.getDate()}</b></div>`).join('');
  villas.forEach((v, r) => {
    const row = r + 2;
    const occ = bookings.some(b => active(b) && b.villa === v.id && b.in <= td && b.out > td);
    h += `<div class="vl" style="grid-row:${row};grid-column:1"><i style="background:${vColor(v.id)}"></i><div>${esc(v.name)}<small>${occ ? 'belegt' : 'frei'} heute</small></div></div>`;
    h += days.map((d, i) => `<button type="button" class="cell ${cls(d)}" style="grid-row:${row};grid-column:${i + 2}" data-new="${esc(v.id)}|${fd(d)}" aria-label="${esc(v.name)}, ${d.toLocaleDateString('de-DE')}${canWrite ? ': neue Buchung' : ''}"></button>`).join('');
    const bars = bookings.filter(b => active(b) && b.villa === v.id).map(b => {
      let s = dn(b.in) - d0 + .55, e = dn(b.out) - d0 + .45;
      const g = gapOf(v.id); let buf = '';
      if (g) { let bs = dn(b.out) - d0 + .45, be = bs + g + .1; if (be > 0 && bs < n) { bs = Math.max(0, bs); be = Math.min(n, be); buf = `<div class="buf" style="left:${bs / n * 100}%;width:${(be - bs) / n * 100}%" title="Puffertag für Reinigung"><span>Puffer</span></div>`; } }
      if (e <= 0 || s >= n) return buf;
      s = Math.max(0, s); e = Math.min(n, e);
      const req = b.status === 'anfrage';
      return buf + `<button type="button" class="bar${req ? ' req' : ''}" data-id="${esc(b.id)}" style="--c:${vColor(v.id)};background-color:${vColor(v.id)};left:${s / n * 100}%;width:${(e - s) / n * 100}%" title="${esc(b.name)}, ${dShort(b.in)} bis ${dShort(b.out)}, ${ST[b.status]}"><span>${esc(b.name)} · ${nights(b)} N.</span></button>`;
    }).join('');
    h += `<div class="ov" style="grid-row:${row};grid-column:2/-1">${bars}</div>`;
  });
  el.innerHTML = h + '</div>';
}
function occupancy(start, n) {
  const d0 = dn(fd(start)); let used = 0;
  bookings.filter(active).forEach(b => { const s = Math.max(dn(b.in), d0), e = Math.min(dn(b.out), d0 + n); if (e > s) used += e - s; });
  return villas.length ? Math.round(used / (n * villas.length) * 100) : 0;
}
function revenueIn(start, n) {
  const d0 = dn(fd(start)); let sum = 0;
  bookings.filter(active).forEach(b => { const N = nights(b) || 1, s = Math.max(dn(b.in), d0), e = Math.min(dn(b.out), d0 + n); if (e > s) sum += (+b.price || 0) * (e - s) / N; });
  return sum;
}
const kpis = arr => arr.map(([a, b, hot]) => `<div class="kpi${hot ? ' hot' : ''}"><b>${a}</b><span>${b}</span></div>`).join('');

/* ---------- Übersicht ---------- */
function item(b, key, sub) {
  const d = pd(b[key]);
  return `<li><button type="button" class="item" data-id="${esc(b.id)}"><span class="d"><b>${d.getDate()}.${d.getMonth() + 1}.</b>${d.toLocaleDateString('de-DE', { weekday: 'short' })}</span><span class="dot" style="background:${vColor(b.villa)}"></span><span class="t">${esc(b.name)}<small>${esc(vById(b.villa).name)} · ${sub}</small></span><span class="pill ${esc(b.status)}">${ST[b.status] || ''}</span></button></li>`;
}
const open = b => Math.max(0, (+b.price || 0) - (+b.paid || 0));
function renderOverview() {
  const t = new Date(), td = today(), in7 = fd(addD(t, 7));
  $('todayTitle').textContent = 'Heute, ' + t.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  timeline($('tl14'), addD(t, -1), 15);
  const act = bookings.filter(active);
  const occNow = villas.filter(v => act.some(b => b.villa === v.id && b.in <= td && b.out > td)).length;
  const arrT = act.filter(b => b.in === td).length, depT = act.filter(b => b.out === td).length;
  const ms = new Date(t.getFullYear(), t.getMonth(), 1), mn = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  $('kpis').innerHTML = kpis([[occNow + ' von ' + villas.length, 'Villen heute belegt'], [arrT, 'Anreisen heute', arrT > 0], [depT, 'Abreisen heute', depT > 0], [occupancy(ms, mn) + ' %', 'Auslastung ' + t.toLocaleDateString('de-DE', { month: 'long' })]]);
  $('villaCards').innerHTML = villas.map(v => {
    const mine = act.filter(b => b.villa === v.id).sort((a, b) => a.in < b.in ? -1 : 1);
    const cur = mine.find(b => b.in <= td && b.out > td), next = mine.find(b => b !== cur && b.in >= td);
    return `<div class="card villa" style="--c:${vColor(v.id)}"><h3>${esc(v.name)}<span class="st${cur ? ' occ' : ''}">${cur ? 'Belegt' : 'Frei'}</span></h3>
      ${cur ? `<p><b>${esc(cur.name)}</b>, ${(+cur.adults || 0) + (+cur.kids || 0)} Pers.</p><p class="mute">bis ${dShort(cur.out)}, Abreise 11:00</p>` : `<p class="mute">Heute kein Gast im Haus.</p>`}
      <p>${next ? `Nächste Anreise: <b>${dShort(next.in)}</b>, ${esc(next.name)}` : '<span class="mute">Keine weitere Buchung.</span>'}</p></div>`;
  }).join('');
  const arr = act.filter(b => b.in >= td && b.in < in7).sort((a, b) => a.in < b.in ? -1 : 1);
  const dep = act.filter(b => b.out >= td && b.out < in7).sort((a, b) => a.out < b.out ? -1 : 1);
  $('arr').innerHTML = arr.map(b => item(b, 'in', `${(+b.adults || 0) + (+b.kids || 0)} Pers., ${nights(b)} Nächte`)).join('') || '<li class="empty">Keine Anreisen.</li>';
  $('dep').innerHTML = dep.map(b => item(b, 'out', `Rest ${money(open(b))}`)).join('') || '<li class="empty">Keine Abreisen.</li>';
  const todo = act.filter(b => b.out >= td && (b.status === 'anfrage' || (open(b) > 0 && b.in <= fd(addD(t, 14))))).sort((a, b) => a.in < b.in ? -1 : 1);
  $('todo').innerHTML = todo.map(b => item(b, 'in', b.status === 'anfrage' ? 'Anfrage beantworten' : `offen ${money(open(b))}`)).join('') || '<li class="empty">Alles erledigt.</li>';
}

/* ---------- Kalender ---------- */
function renderMonth() {
  const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  $('monthTitle').textContent = month.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
  timeline($('tlM'), month, n);
  const d0 = fd(month), d1 = fd(addD(month, n));
  const act = bookings.filter(b => active(b) && b.in < d1 && b.out > d0);
  $('mkpis').innerHTML = kpis([[occupancy(month, n) + ' %', 'Auslastung im Monat'], [act.filter(b => b.in >= d0 && b.in < d1).length, 'Anreisen im Monat'], [money(revenueIn(month, n)), 'Umsatz (anteilig nach Nächten)'], [act.filter(b => b.status === 'anfrage').length, 'Offene Anfragen', act.some(b => b.status === 'anfrage')]]);
}

/* ---------- Buchungen ---------- */
function renderBookings() {
  const q = $('q').value.trim().toLowerCase(), st = $('fStatus').value, vf = $('fVilla').value, past = $('fPast').checked, td = today();
  const rows = bookings.filter(b => (past || b.out >= td) && (!st || b.status === st) && (!vf || b.villa === vf) && (!q || [b.name, b.email, b.phone, b.note, b.country].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => a.in < b.in ? -1 : a.in > b.in ? 1 : 0);
  $('bBody').innerHTML = rows.map(b => `<tr data-id="${esc(b.id)}" class="${b.status === 'storniert' ? 'cx' : ''}"><td>${dShort(b.in)} – ${dShort(b.out)}<br><span class="mute">${nights(b)} Nächte</span></td><td><span class="dot" style="display:inline-block;background:${vColor(b.villa)}"></span> ${esc(vById(b.villa).name)}</td><td>${esc(b.name)}<br><span class="mute">${esc(b.email || b.phone)}</span></td><td>${+b.adults || 0} Erw.${+b.kids ? ', ' + (+b.kids) + ' Ki.' : ''}</td><td>${CH[b.channel] || ''}</td><td><span class="pill ${esc(b.status)}">${ST[b.status] || ''}</span></td><td class="num">${money(b.price)}${open(b) > 0 && b.status !== 'storniert' ? `<br><span class="mute">offen ${money(open(b))}</span>` : ''}</td></tr>`).join('');
  $('bEmpty').hidden = rows.length > 0;
}

/* ---------- Gäste ---------- */
function renderGuests() {
  const q = $('gq').value.trim().toLowerCase(), m = new Map();
  bookings.forEach(b => {
    const k = (b.email || b.name || '').trim().toLowerCase(); if (!k) return;
    const g = m.get(k) || { name: b.name, email: b.email, phone: b.phone, country: b.country, stays: 0, n: 0, rev: 0, last: '' };
    if (active(b)) { g.stays++; g.n += nights(b); g.rev += +b.price || 0; if (b.in > g.last) g.last = b.in; }
    if (!g.phone) g.phone = b.phone; if (!g.country) g.country = b.country;
    m.set(k, g);
  });
  const rows = [...m.values()].filter(g => !q || [g.name, g.email, g.phone].join(' ').toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  $('gBody').innerHTML = rows.map(g => `<tr data-guest="${esc(g.email || g.name)}"><td><b>${esc(g.name)}</b>${g.stays > 1 ? ' <span class="pill bezahlt">Stammgast</span>' : ''}</td><td>${esc(g.email)}<br><span class="mute">${esc(g.phone)}</span></td><td>${esc(g.country)}</td><td class="num">${g.stays}</td><td class="num">${g.n}</td><td class="num">${money(g.rev)}</td><td>${g.last ? pd(g.last).toLocaleDateString('de-DE') : '–'}</td></tr>`).join('') || '<tr><td colspan="7" class="mute">Noch keine Gäste.</td></tr>';
}

/* ---------- Einstellungen ---------- */
function renderSettings() {
  $('vset').innerHTML = villas.map((v, i) => `<div class="vset"><i style="background:${COLORS[i % 3]}"></i><input id="vn${i}" value="${esc(v.name)}" aria-label="Name Villa ${i + 1}" ${canAdmin ? '' : 'disabled'}><input id="vc${i}" type="number" min="1" max="50" value="${+v.cap || 1}" aria-label="Max. Personen Villa ${i + 1}" ${canAdmin ? '' : 'disabled'}><input id="vg${i}" type="number" min="0" max="5" value="${+v.gap || 0}" aria-label="Puffertage Villa ${i + 1}" ${canAdmin ? '' : 'disabled'}></div>`).join('');
}
$('saveV').addEventListener('click', async () => {
  for (const [i, v] of villas.entries()) {
    const { error } = await sb.from('villas').update({ name: $('vn' + i).value.trim() || v.name, max_persons: Math.max(1, +$('vc' + i).value || 1), buffer_days: Math.max(0, Math.min(5, +$('vg' + i).value || 0)) }).eq('id', v.id);
    if (error) { $('savedV').textContent = 'Speichern fehlgeschlagen.'; return; }
  }
  $('savedV').textContent = 'Gespeichert.'; setTimeout(() => $('savedV').textContent = '', 3000);
  await loadVillas(); render();
});

/* ---------- Benutzer ---------- */
function renderUsers() {
  $('uBody').innerHTML = users.map(u => {
    const self = u.id === me;
    return `<tr><td><b>${esc(u.name || '–')}</b>${self ? ' <span class="mute">(Sie)</span>' : ''}</td><td>${esc(u.email)}</td>
      <td><select data-role="${esc(u.id)}" aria-label="Rolle" ${self ? 'disabled' : ''}>${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td>${self ? '<span class="mute">aktiv</span>' : `<button type="button" class="btn sm ${u.active ? 'danger' : ''}" data-toggle="${esc(u.id)}">${u.active ? 'Sperren' : 'Freigeben'}</button>`}</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="mute">Noch keine Benutzer.</td></tr>';
}
$('uBody').addEventListener('change', async e => {
  const id = e.target.dataset.role; if (!id) return;
  const { error } = await sb.from('profiles').update({ role: e.target.value }).eq('id', id);
  $('iErr').textContent = error ? 'Rolle konnte nicht geändert werden.' : '';
  $('iOk').textContent = error ? '' : 'Rolle geändert.';
  loadUsers();
});
$('uBody').addEventListener('click', async e => {
  const id = e.target.dataset.toggle; if (!id) return;
  const u = users.find(x => x.id === id); if (!u) return;
  const { error } = await sb.from('profiles').update({ active: !u.active }).eq('id', id);
  $('iErr').textContent = error ? 'Änderung fehlgeschlagen.' : '';
  $('iOk').textContent = error ? '' : (u.active ? 'Zugang gesperrt.' : 'Zugang freigegeben.');
  loadUsers();
});
$('invForm').addEventListener('submit', async e => {
  e.preventDefault(); $('iErr').textContent = ''; $('iOk').textContent = '';
  const email = $('iEmail').value.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('iErr').textContent = 'Bitte eine gültige E-Mail eintragen.'; return; }
  const { data, error } = await sb.functions.invoke(INVITE_FUNCTION || 'invite-user', { body: { email, name: $('iName').value.trim(), role: $('iRole').value, redirectTo: location.origin + location.pathname } });
  if (error || data?.error) { $('iErr').textContent = 'Einladung fehlgeschlagen: ' + (data?.error || error.message); return; }
  $('iOk').textContent = `Einladung an ${email} verschickt.`;
  $('iEmail').value = $('iName').value = '';
  loadUsers();
});

/* ---------- Status / Routing ---------- */
const VIEWS = ['uebersicht', 'kalender', 'buchungen', 'gaeste', 'einstellungen', 'benutzer'];
let view = 'uebersicht';
function setStatus(kind) {
  const s = $('status');
  if (kind === 'error') s.innerHTML = '<span class="demo">Die Buchungen konnten nicht geladen werden. Bitte Seite neu laden.</span>';
  else if (loaded) s.innerHTML = `<b>${bookings.filter(active).length}</b> aktive Buchungen${canWrite ? '' : ' · nur Ansicht'}`;
  else s.textContent = 'Lade Buchungen …';
}
function render() {
  setStatus();
  const fv = $('fVilla'), keep = fv.value;
  fv.innerHTML = '<option value="">Alle Villen</option>' + villas.map(v => `<option value="${esc(v.id)}">${esc(v.name)}</option>`).join('');
  fv.value = keep;
  if (view === 'uebersicht') renderOverview();
  if (view === 'kalender') renderMonth();
  if (view === 'buchungen') renderBookings();
  if (view === 'gaeste') renderGuests();
  if (view === 'einstellungen' && !document.activeElement?.closest?.('#vset')) renderSettings();
  if (view === 'benutzer') renderUsers();
}
function route() {
  const h = location.hash.slice(1);
  view = VIEWS.includes(h) && (h !== 'benutzer' || canAdmin) ? h : 'uebersicht';
  VIEWS.forEach(v => $('v-' + v).hidden = v !== view);
  document.querySelectorAll('#nav a').forEach(a => a.getAttribute('href') === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  render();
}
addEventListener('hashchange', route);

/* ---------- Formular ---------- */
const F = { villa: 'fVillaSel', status: 'fSt', in: 'fIn', out: 'fOut', name: 'fName', email: 'fMail', phone: 'fTel', country: 'fCountry', channel: 'fCh', adults: 'fAd', kids: 'fKi', price: 'fPrice', paid: 'fPaid', note: 'fNote' };
function openForm(b, preset) {
  editing = b ? b.id : null; delArmed = false;
  $('fVillaSel').innerHTML = villas.map(v => `<option value="${esc(v.id)}">${esc(v.name)} (max. ${+v.cap})</option>`).join('');
  const t = new Date();
  const d = b || { villa: villas[0]?.id, status: 'bestaetigt', in: fd(t), out: fd(addD(t, 3)), channel: 'direkt', adults: 2, kids: 0, ...preset };
  for (const k in F) $(F[k]).value = d[k] ?? '';
  $('fTitle').textContent = b ? (canWrite ? 'Buchung bearbeiten' : 'Buchung') : 'Neue Buchung';
  $('fDel').hidden = !b; $('fDel').textContent = 'Löschen';
  $('fErr').textContent = '';
  $('form').querySelectorAll('input,select,textarea').forEach(x => x.disabled = !canWrite);
  $('dlg').hidden = false; updSum(); showChanged(b);
  setTimeout(() => $(b ? 'fClose' : 'fIn').focus(), 0);
}
function closeForm() { $('dlg').hidden = true; editing = null; }
function showChanged(b) {
  const el = $('fChanged'); el.textContent = '';
  if (!b || !b.updated) return;
  const who = users.find(u => u.id === b.updatedBy) || (b.updatedBy === me ? profile : null);
  el.textContent = 'Zuletzt geändert am ' + new Date(b.updated).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) + (who ? ' von ' + (who.name || who.email) : '');
}
function readForm() { const o = {}; for (const k in F) o[k] = $(F[k]).value.trim(); ['adults', 'kids', 'price', 'paid'].forEach(k => o[k] = o[k] === '' ? 0 : +o[k]); return o; }
function check(o) {
  if (!o.in || !o.out) return 'Bitte An- und Abreise angeben.';
  if (o.out <= o.in) return 'Die Abreise muss nach der Anreise liegen.';
  if (!o.name) return 'Bitte den Namen des Gastes eintragen.';
  const v = vById(o.villa);
  if (o.adults + o.kids > +v.cap) return `${v.name} ist für höchstens ${v.cap} Personen ausgelegt.`;
  if (o.status !== 'storniert') {
    const g = gapOf(o.villa), c = bookings.find(b => b.id !== editing && active(b) && b.villa === o.villa && dn(b.in) < dn(o.out) + g && dn(b.out) + g > dn(o.in));
    if (c) { const hard = c.in < o.out && c.out > o.in; return hard ? `Überschneidung mit ${c.name} (${dShort(c.in)} bis ${dShort(c.out)}) in ${v.name}.` : `${v.name} braucht ${g === 1 ? 'einen freien Tag' : g + ' freie Tage'} zwischen zwei Buchungen. Konflikt mit ${c.name} (${dShort(c.in)} bis ${dShort(c.out)}).`; }
  }
  return '';
}
function updSum() {
  const o = readForm();
  if (o.in && o.out && o.out > o.in) { const n = nights(o); $('fSum').textContent = `${n} ${n === 1 ? 'Nacht' : 'Nächte'}${o.price ? `, ${money(o.price / n)} pro Nacht, offen ${money(Math.max(0, o.price - o.paid))}` : ''}. Check-in ${dShort(o.in)} ab 15:00, Check-out ${dShort(o.out)} bis 11:00.`; }
  else $('fSum').textContent = '';
}
function toast(msg, canUndo) {
  $('toastMsg').textContent = msg; $('undo').hidden = !canUndo; $('toast').hidden = false; clearTimeout(toastT);
  toastT = setTimeout(() => { $('toast').hidden = true; undoRow = null; }, 8000);
}

/* ---------- Ereignisse ---------- */
document.addEventListener('click', e => {
  if (e.target.closest('#dlg')) return;
  const bar = e.target.closest('[data-id]');
  if (bar) { const b = bookings.find(x => x.id === bar.dataset.id); if (b) openForm(b); return; }
  const cell = e.target.closest('[data-new]');
  if (cell && canWrite) { const [v, d] = cell.dataset.new.split('|'); openForm(null, { villa: v, in: d, out: fd(addD(pd(d), 2)) }); return; }
  const g = e.target.closest('[data-guest]');
  if (g) { $('q').value = g.dataset.guest; $('fPast').checked = true; $('fStatus').value = ''; location.hash = 'buchungen'; }
});
$('newBtn').addEventListener('click', () => openForm(null));
$('fClose').addEventListener('click', closeForm); $('fCancel').addEventListener('click', closeForm);
$('dlg').addEventListener('click', e => { if (e.target === $('dlg')) closeForm(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('dlg').hidden) closeForm(); });
$('form').addEventListener('input', () => { updSum(); $('fErr').textContent = ''; });
$('fIn').addEventListener('change', () => { if ($('fIn').value && $('fOut').value <= $('fIn').value) $('fOut').value = fd(addD(pd($('fIn').value), 1)); updSum(); });
$('form').addEventListener('submit', async e => {
  e.preventDefault(); if (!canWrite) return;
  const o = readForm(), err = check(o);
  if (err) { $('fErr').textContent = err; return; }
  const q = editing ? sb.from('bookings').update(toRow(o)).eq('id', editing) : sb.from('bookings').insert(toRow(o));
  const { error } = await q;
  if (error) { $('fErr').textContent = error.message || 'Speichern fehlgeschlagen.'; return; }
  closeForm(); loadBookings();
});
$('fDel').addEventListener('click', async () => {
  if (!delArmed) { delArmed = true; $('fDel').textContent = 'Wirklich löschen?'; return; }
  const b = bookings.find(x => x.id === editing); closeForm(); if (!b) return;
  const { error } = await sb.from('bookings').delete().eq('id', b.id);
  if (error) { toast('Löschen fehlgeschlagen.'); return; }
  undoRow = { id: b.id, ...toRow(b) };
  toast(`Buchung von ${b.name} gelöscht.`, true); loadBookings();
});
$('undo').addEventListener('click', async () => {
  if (!undoRow) return; const r = undoRow; undoRow = null; $('toast').hidden = true;
  const { error } = await sb.from('bookings').insert(r);
  if (error) toast('Wiederherstellen fehlgeschlagen: ' + error.message); else loadBookings();
});
$('prevM').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); render(); });
$('nextM').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); render(); });
$('thisM').addEventListener('click', () => { month = new Date(new Date().getFullYear(), new Date().getMonth(), 1); render(); });
['q', 'fStatus', 'fPast', 'fVilla'].forEach(id => $(id).addEventListener('input', renderBookings));
$('gq').addEventListener('input', renderGuests);
