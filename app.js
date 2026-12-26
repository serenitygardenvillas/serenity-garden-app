import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import * as CFG from './config.js';
const { SUPABASE_URL, SUPABASE_ANON_KEY, INVITE_FUNCTION } = CFG;
const ICAL_FUNCTION = CFG.ICAL_FUNCTION || 'ical-sync';
const EXPORT_FUNCTION = CFG.EXPORT_FUNCTION || 'ical-export';
import { PL, PL_PATTERNS, plNoc } from './i18n.js';

/* ---------- Sprache ---------- */
// Die Sprache steht im Benutzerprofil. Bis zur Anmeldung gilt die zuletzt benutzte Sprache.
const store = { get: k => { try { return localStorage.getItem(k); } catch (x) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (x) {} } };
const preview = () => { try { return sessionStorage.getItem('preview') === 'pl'; } catch (x) { return false; } };
let LANG = preview() ? 'pl' : (store.get('lang') || ((navigator.language || '').startsWith('pl') ? 'pl' : 'de'));
const L = (de, pl) => LANG === 'pl' ? pl : de;
const LOC = () => LANG === 'pl' ? 'pl-PL' : 'de-DE';
function trText(text) {
  const key = text.replace(/\s+/g, ' ').trim();
  if (!key) return null;
  const lead = text.match(/^\s*/)[0], trail = text.match(/\s*$/)[0];
  if (PL[key] !== undefined) return lead + PL[key] + trail;
  for (const [re, rep] of PL_PATTERNS) if (re.test(key)) return lead + key.replace(re, rep) + trail;
  return null;
}
const ATTRS = ['placeholder', 'aria-label', 'title'];
const skip = el => !el || el.closest('script,style,textarea,[data-notr]');
function trNode(n) {
  if (LANG !== 'pl') return;
  if (n.nodeType === 3) { if (!skip(n.parentElement)) { const t = trText(n.nodeValue); if (t !== null && t !== n.nodeValue) n.nodeValue = t; } return; }
  if (n.nodeType !== 1 || skip(n)) return;
  for (const el of [n, ...n.querySelectorAll('*')]) {
    if (skip(el)) continue;
    for (const a of ATTRS) if (el.hasAttribute(a)) { const t = trText(el.getAttribute(a)); if (t !== null && t !== el.getAttribute(a)) el.setAttribute(a, t); }
  }
  const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
  let t; while ((t = w.nextNode())) trNode(t);
}
function applyLang() {
  document.documentElement.lang = LANG;
  if (LANG === 'pl') { trNode(document.body); document.title = trText(document.title) || document.title; }
}
new MutationObserver(ms => {
  if (LANG !== 'pl') return;
  for (const m of ms) {
    if (m.type === 'characterData') trNode(m.target);
    else if (m.type === 'attributes') { const v = m.target.getAttribute(m.attributeName); const t = v && trText(v); if (t && t !== v) m.target.setAttribute(m.attributeName, t); }
    else m.addedNodes.forEach(trNode);
  }
}).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
applyLang();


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
const dShort = s => pd(s).toLocaleDateString(LOC(), { weekday: 'short', day: '2-digit', month: '2-digit' });
const money = n => new Intl.NumberFormat(LOC(), { style: 'currency', currency: 'PLN', maximumFractionDigits: 0 }).format(+n || 0);
const ST = { anfrage: 'Anfrage', bestaetigt: 'Bestätigt', angezahlt: 'Angezahlt', bezahlt: 'Bezahlt', storniert: 'Storniert' };
const CH = { direkt: 'Direkt', booking: 'Booking.com', airbnb: 'Airbnb', telefon: 'Telefon/E-Mail' };
const ROLES = { admin: 'Admin', rezeption: 'Rezeption', facility: 'Facility Management', reinigung: 'Reinigung' };
const roleName = k => L(ROLES[k], PL[ROLES[k]] || ROLES[k]);
const LANGS = { de: 'Deutsch', pl: 'Polnisch' };
const COLORS = ['#4f8a5b', '#3b78a8', '#c27a1f'];
// Alle Tage und Uhrzeiten gelten in Ortszeit Polen, egal wo man die App öffnet.
const nowP = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); return new Date(+p.year, p.month - 1, +p.day, +p.hour, +p.minute); };
const fdt = d => fd(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
const today = () => fd(nowP());

/* ---------- Zustand ---------- */
let me = null, profile = null, canWrite = false, canAdmin = false, canExtras = false;
let resources = [], templates = [], extras = [], tasks = [], xEditing = null, xDelArmed = false;
let feeds = [], icalStatus = [], syncing = false;
let villas = [], bookings = [], users = [], loaded = false;
let editing = null, undoRow = null, toastT = null, delArmed = false, channel = null;
let month = new Date(nowP().getFullYear(), nowP().getMonth(), 1);

const vById = id => villas.find(v => v.id === id) || { id, name: id, cap: 6, gap: 0 };
const gapOf = id => Math.max(0, +vById(id).gap || 0);
const vColor = id => COLORS[Math.max(0, villas.findIndex(v => v.id === id)) % COLORS.length];
// Ein Eintrag aus Booking.com/Airbnb gilt als Sperre (keine echte Buchung), wenn er von Hand so markiert ist
// oder (nur Booking.com: dessen Kalender gibt Sperren und Buchungen gleich aus) sich mit einer Direktbuchung derselben Villa überschneidet.
const isBlock = b => b.source === 'ical' && b.kind !== 'buchung' && (b.kind === 'sperre' || b.channel === 'booking' && bookings.some(d => d.status !== 'storniert' && d.villa === b.villa && d.in < b.out && d.out > b.in && !(d.source === 'ical' && (d.channel === 'booking' || d.kind === 'sperre'))));
const active = b => b.status !== 'storniert' && !isBlock(b);

/* ---------- Datenbank <-> App ---------- */
const fromRow = r => ({ id: r.id, villa: r.villa, in: r.check_in, out: r.check_out, name: r.name, email: r.email || '', phone: r.phone || '', country: r.country || '', adults: r.adults, kids: r.kids, channel: r.channel, price: +r.price || 0, paid: +r.paid || 0, status: r.status, note: r.note || '', updated: r.updated_at, updatedBy: r.updated_by, source: r.source || 'manual', extUrl: r.external_url || '', kind: r.ical_kind || '' });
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
const extraFromRow = r => ({ id: r.id, resource: r.resource, booking: r.booking || '', day: r.day, start: String(r.start_time).slice(0, 5), end: String(r.end_time).slice(0, 5), guest: r.guest_name || '', persons: r.persons, price: +r.price || 0, status: r.status, note: r.note || '' });
const extraToRow = o => ({ resource: o.resource, booking: o.booking || null, day: o.day, start_time: o.start, end_time: o.end, guest_name: o.guest || null, persons: o.persons, price: o.price, status: o.status, note: o.note || null });
const taskFromRow = r => ({ id: r.id, extra: r.extra, resource: r.resource, title: r.title, title_pl: r.title_pl, due: String(r.due_at).slice(0, 16), done: r.done, doneAt: r.done_at, doneBy: r.done_by, sort: r.sort });
let extrasTimer = null;
function loadExtras() {
  clearTimeout(extrasTimer);
  return new Promise(res => { extrasTimer = setTimeout(async () => {
    const [a, b, c, d] = await Promise.all([
      sb.from('resources').select('*').order('sort'),
      sb.from('task_templates').select('*').order('sort'),
      sb.from('extras').select('*').order('day').order('start_time'),
      sb.from('tasks').select('*').order('due_at')
    ]);
    if (!a.error) resources = a.data;
    if (!b.error) templates = b.data;
    if (!c.error) extras = c.data.map(extraFromRow);
    if (!d.error) tasks = d.data.map(taskFromRow);
    if (!$('xdlg').hidden && xEditing && !extras.some(x => x.id === xEditing)) closeExtra();
    render(); res();
  }, 150); });
}
const rById = id => resources.find(r => r.id === id) || { id, name: id };
const rName = r => L(r.name, r.name_pl || r.name);
const tTitle = k => L(k.title, k.title_pl || k.title);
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
  const want = preview() && profile.role === 'admin' ? 'pl' : (profile.lang || 'de');
  store.set('lang', profile.lang || 'de');
  if (want !== LANG) { if (LANG === 'pl') { location.reload(); return; } LANG = want; applyLang(); }
  $('previewBtn').hidden = profile.role !== 'admin';
  $('previewBtn').textContent = preview() ? L('Vorschau beenden', 'Zakończ podgląd') : 'Vorschau auf Polnisch';
  canAdmin = profile.role === 'admin';
  canWrite = canAdmin || profile.role === 'rezeption';
  canExtras = canWrite || profile.role === 'facility';
  $('xNew').hidden = !canExtras;
  document.body.classList.toggle('ro', !canWrite);
  $('who').textContent = (profile.name || profile.email) + ' · ' + roleName(profile.role);
  $('navUsers').hidden = !canAdmin;
  $('saveV').hidden = !canAdmin;
  $('authBox').hidden = true; $('app').hidden = false;
  await loadVillas();
  route();
  await Promise.all([loadBookings(), loadExtras()]);
  loadUsers();
  loadFeeds().then(() => syncIcal(false));
  setInterval(() => syncIcal(false), 15 * 60 * 1000);
  if (!channel) {
    channel = sb.channel('aenderungen')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, loadBookings)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'villas' }, () => loadVillas().then(render))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'extras' }, loadExtras)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, loadExtras)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'resources' }, loadExtras)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'task_templates' }, loadExtras)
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
$('previewBtn').addEventListener('click', () => { try { preview() ? sessionStorage.removeItem('preview') : sessionStorage.setItem('preview', 'pl'); } catch (x) {} location.reload(); });

/* ---------- Zeitleiste ---------- */
function timeline(el, start, n) {
  const d0 = dn(fd(start)), td = today();
  const days = [...Array(n)].map((_, i) => addD(start, i));
  const cls = d => [d.getDay() % 6 === 0 ? 'we' : '', fd(d) === td ? 'td' : ''].join(' ');
  let h = `<div class="tl" style="grid-template-columns:minmax(110px,140px) repeat(${n},minmax(34px,1fr));min-width:${140 + n * 34}px">`;
  h += `<div class="h vl" style="grid-row:1;grid-column:1"></div>`;
  h += days.map((d, i) => `<div class="h ${cls(d)}" style="grid-row:1;grid-column:${i + 2}">${d.toLocaleDateString(LOC(), { weekday: 'short' }).slice(0, 2)}<b>${d.getDate()}</b></div>`).join('');
  villas.forEach((v, r) => {
    const row = r + 2;
    const occ = bookings.some(b => active(b) && b.villa === v.id && b.in <= td && b.out > td);
    h += `<div class="vl" style="grid-row:${row};grid-column:1"><i style="background:${vColor(v.id)}"></i><div>${esc(v.name)}<small>${occ ? 'belegt' : 'frei'} heute</small></div></div>`;
    h += days.map((d, i) => `<button type="button" class="cell ${cls(d)}" style="grid-row:${row};grid-column:${i + 2}" data-new="${esc(v.id)}|${fd(d)}" aria-label="${esc(v.name)}, ${d.toLocaleDateString(LOC())}${canWrite ? L(': neue Buchung', ': nowa rezerwacja') : ''}"></button>`).join('');
    const bars = bookings.filter(b => active(b) && b.villa === v.id).map(b => {
      let s = dn(b.in) - d0 + .55, e = dn(b.out) - d0 + .45;
      const g = gapOf(v.id); let buf = '';
      if (g) { let bs = dn(b.out) - d0 + .45, be = bs + g + .1; if (be > 0 && bs < n) { bs = Math.max(0, bs); be = Math.min(n, be); buf = `<div class="buf" style="left:${bs / n * 100}%;width:${(be - bs) / n * 100}%" title="Puffertag für Reinigung"><span>Puffer</span></div>`; } }
      if (e <= 0 || s >= n) return buf;
      s = Math.max(0, s); e = Math.min(n, e);
      const req = b.status === 'anfrage';
      return buf + `<button type="button" class="bar${req ? ' req' : ''}" data-id="${esc(b.id)}" style="--c:${vColor(v.id)};background-color:${vColor(v.id)};left:${s / n * 100}%;width:${(e - s) / n * 100}%" title="${esc(b.name)}, ${dShort(b.in)} – ${dShort(b.out)}, ${esc(L(ST[b.status] || '', PL[ST[b.status]] || ST[b.status] || ''))}"><span>${esc(b.name)} · ${nights(b)} N.</span></button>`;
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
  return `<li><button type="button" class="item" data-id="${esc(b.id)}"><span class="d"><b>${d.getDate()}.${d.getMonth() + 1}.</b>${d.toLocaleDateString(LOC(), { weekday: 'short' })}</span><span class="dot" style="background:${vColor(b.villa)}"></span><span class="t">${esc(b.name)}<small>${esc(vById(b.villa).name)} · ${sub}</small></span><span class="pill ${esc(b.status)}">${ST[b.status] || ''}</span></button></li>`;
}
const open = b => Math.max(0, (+b.price || 0) - (+b.paid || 0));
// Überschneidungen (inkl. Puffertage), z. B. wenn eine Plattform etwas einträgt, das schon vergeben ist
function conflicts() {
  const td = today(), out = [];
  const act = bookings.filter(b => active(b) && b.out >= td).sort((a, b) => a.in < b.in ? -1 : 1);
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j]; if (a.villa !== b.villa) continue;
    const g = gapOf(a.villa);
    if (dn(b.in) < dn(a.out) + g && dn(a.in) < dn(b.out) + g) out.push([a, b]);
  }
  return out;
}
function renderOverview() {
  const t = nowP(), td = today(), in7 = fd(addD(t, 7));
  $('todayTitle').textContent = L('Heute, ', 'Dziś, ') + t.toLocaleDateString(LOC(), { weekday: 'long', day: 'numeric', month: 'long' });
  timeline($('tl14'), addD(t, -1), 15);
  const act = bookings.filter(active);
  const occNow = villas.filter(v => act.some(b => b.villa === v.id && b.in <= td && b.out > td)).length;
  const arrT = act.filter(b => b.in === td).length, depT = act.filter(b => b.out === td).length;
  const ms = new Date(t.getFullYear(), t.getMonth(), 1), mn = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  $('kpis').innerHTML = kpis([[occNow + ' von ' + villas.length, 'Villen heute belegt'], [arrT, 'Anreisen heute', arrT > 0], [depT, 'Abreisen heute', depT > 0], [occupancy(ms, mn) + ' %', 'Auslastung ' + t.toLocaleDateString(LOC(), { month: 'long' })], [tasks.filter(k => !k.done && k.due.slice(0, 10) <= td).length, 'Aufgaben heute offen', tasks.some(k => !k.done && k.due.slice(0, 10) <= td)]]);
  $('villaCards').innerHTML = villas.map(v => {
    const mine = act.filter(b => b.villa === v.id).sort((a, b) => a.in < b.in ? -1 : 1);
    const cur = mine.find(b => b.in <= td && b.out > td), next = mine.find(b => b !== cur && b.in >= td);
    return `<div class="card villa" style="--c:${vColor(v.id)}"><h3>${esc(v.name)}<span class="st${cur ? ' occ' : ''}">${cur ? 'Belegt' : 'Frei'}</span></h3>
      ${cur ? `<p><b>${esc(cur.name)}</b>, ${(+cur.adults || 0) + (+cur.kids || 0)} Pers.</p><p class="mute">bis ${dShort(cur.out)}, Abreise 11:00</p>` : `<p class="mute">Heute kein Gast im Haus.</p>`}
      <p>${next ? `Nächste Anreise: <b>${dShort(next.in)}</b>, ${esc(next.name)}` : '<span class="mute">Keine weitere Buchung.</span>'}</p></div>`;
  }).join('');
  const arr = act.filter(b => b.in >= td && b.in < in7).sort((a, b) => a.in < b.in ? -1 : 1);
  const dep = act.filter(b => b.out >= td && b.out < in7).sort((a, b) => a.out < b.out ? -1 : 1);
  $('arr').innerHTML = arr.map(b => item(b, 'in', L(`${(+b.adults || 0) + (+b.kids || 0)} Pers., ${nights(b)} Nächte`, `${(+b.adults || 0) + (+b.kids || 0)} os., ${nights(b)} ${plNoc(nights(b))}`))).join('') || '<li class="empty">Keine Anreisen.</li>';
  $('dep').innerHTML = dep.map(b => item(b, 'out', L(`Rest ${money(open(b))}`, `pozostało ${money(open(b))}`))).join('') || '<li class="empty">Keine Abreisen.</li>';
  const todo = act.filter(b => b.out >= td && (b.status === 'anfrage' || (open(b) > 0 && b.in <= fd(addD(t, 14))))).sort((a, b) => a.in < b.in ? -1 : 1);
  const cf = conflicts().map(([a, b]) => `<li><button type="button" class="item" data-id="${esc(b.id)}"><span class="d"><b>${pd(b.in).getDate()}.${pd(b.in).getMonth() + 1}.</b>${pd(b.in).toLocaleDateString(LOC(), { weekday: 'short' })}</span><span class="dot" style="background:#c23a1c"></span><span class="t" data-notr>${L('Konflikt', 'Konflikt')}: ${esc(a.name)} / ${esc(b.name)}<small>${esc(vById(b.villa).name)} · ${L('bitte prüfen', 'proszę sprawdzić')}</small></span></button></li>`).join('');
  $('todo').innerHTML = cf + (todo.map(b => item(b, 'in', b.status === 'anfrage' ? L('Anfrage beantworten', 'odpowiedzieć na zapytanie') : L(`offen ${money(open(b))}`, `do zapłaty ${money(open(b))}`))).join('') || (cf ? '' : '<li class="empty">Alles erledigt.</li>'));
}

/* ---------- Kalender ---------- */
function renderMonth() {
  const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  $('monthTitle').textContent = month.toLocaleDateString(LOC(), { month: 'long', year: 'numeric' });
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
  $('bBody').innerHTML = rows.map(b => `<tr data-id="${esc(b.id)}" class="${b.status === 'storniert' || isBlock(b) ? 'cx' : ''}"><td>${dShort(b.in)} – ${dShort(b.out)}<br><span class="mute">${nights(b)} Nächte</span></td><td><span class="dot" style="display:inline-block;background:${vColor(b.villa)}"></span> ${esc(vById(b.villa).name)}</td><td>${esc(b.name)}<br><span class="mute">${esc(b.email || b.phone)}</span></td><td>${+b.adults || 0} Erw.${+b.kids ? ', ' + (+b.kids) + ' Ki.' : ''}</td><td>${CH[b.channel] || ''}</td><td>${isBlock(b) && b.status !== 'storniert' ? '<span class="pill storniert">Sperre</span>' : `<span class="pill ${esc(b.status)}">${ST[b.status] || ''}</span>`}</td><td class="num">${money(b.price)}${open(b) > 0 && b.status !== 'storniert' ? `<br><span class="mute">offen ${money(open(b))}</span>` : ''}</td></tr>`).join('');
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
  $('gBody').innerHTML = rows.map(g => `<tr data-guest="${esc(g.email || g.name)}"><td><b>${esc(g.name)}</b>${g.stays > 1 ? ' <span class="pill bezahlt">Stammgast</span>' : ''}</td><td>${esc(g.email)}<br><span class="mute">${esc(g.phone)}</span></td><td>${esc(g.country)}</td><td class="num">${g.stays}</td><td class="num">${g.n}</td><td class="num">${money(g.rev)}</td><td>${g.last ? pd(g.last).toLocaleDateString(LOC()) : '–'}</td></tr>`).join('') || '<tr><td colspan="7" class="mute">Noch keine Gäste.</td></tr>';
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
      <td><select data-lang="${esc(u.id)}" aria-label="Sprache">${Object.entries(LANGS).map(([k, l]) => `<option value="${k}" ${(u.lang || 'de') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td>${self ? '<span class="mute">aktiv</span>' : `<button type="button" class="btn sm ${u.active ? 'danger' : ''}" data-toggle="${esc(u.id)}">${u.active ? 'Sperren' : 'Freigeben'}</button>`}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="mute">Noch keine Benutzer.</td></tr>';
}
$('uBody').addEventListener('change', async e => {
  const lid = e.target.dataset.lang;
  if (lid) {
    const { error } = await sb.from('profiles').update({ lang: e.target.value }).eq('id', lid);
    $('iErr').textContent = error ? 'Änderung fehlgeschlagen.' : '';
    $('iOk').textContent = error ? '' : 'Sprache geändert.';
    if (!error && lid === me) store.set('lang', e.target.value);
    loadUsers(); return;
  }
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
  const role = $('iRole').value;
  // Die Einladungsfunktion kennt die neue Rolle noch nicht: als Reinigung einladen, dann Rolle setzen.
  const { data, error } = await sb.functions.invoke(INVITE_FUNCTION || 'invite-user', { body: { email, name: $('iName').value.trim(), role: role === 'facility' ? 'reinigung' : role, redirectTo: location.origin + location.pathname } });
  if (error || data?.error) { $('iErr').textContent = 'Einladung fehlgeschlagen: ' + (data?.error || error.message); return; }
  await sb.from('profiles').update(role === 'facility' ? { role, lang: $('iLang').value } : { lang: $('iLang').value }).ilike('email', email);
  $('iOk').textContent = `Einladung an ${email} verschickt.`;
  $('iEmail').value = $('iName').value = '';
  loadUsers();
});

/* ---------- Status / Routing ---------- */
const VIEWS = ['uebersicht', 'kalender', 'buchungen', 'gaeste', 'extras', 'aufgaben', 'einstellungen', 'benutzer'];
let view = 'uebersicht';
function setStatus(kind) {
  const s = $('status');
  if (kind === 'error') s.innerHTML = '<span class="demo">Die Buchungen konnten nicht geladen werden. Bitte Seite neu laden.</span>';
  else if (loaded) { s.innerHTML = `<b>${bookings.filter(active).length}</b> <span>aktive Buchungen${canWrite ? '' : ' · nur Ansicht'}</span>`; const last = icalStatus.map(x => x.last_sync_at).filter(Boolean).sort().pop(); if (last) { const m = Math.max(0, Math.round((Date.now() - new Date(last)) / 60000)); const sp = document.createElement('span'); sp.dataset.notr = ''; sp.textContent = L(` · Booking.com/Airbnb abgeglichen vor ${m} Min.`, ` · Booking.com/Airbnb zsynchronizowano ${m} min temu`) + (icalStatus.some(x => (x.last_status || '').startsWith('Fehler')) ? L(' (mit Fehler, siehe Einstellungen)', ' (z błędem, zob. Ustawienia)') : ''); s.appendChild(sp); } }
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
  if (view === 'extras') renderExtras();
  if (view === 'aufgaben') renderTasks();
  if (view === 'einstellungen' && !document.activeElement?.closest?.('#vset')) renderSettings();
  if (view === 'einstellungen' && !document.activeElement?.closest?.('#rset')) renderResources();
  if (view === 'einstellungen' && !document.activeElement?.closest?.('#icalBox')) renderFeeds();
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
  const t = nowP();
  const d = b || { villa: villas[0]?.id, status: 'bestaetigt', in: fd(t), out: fd(addD(t, 3)), channel: 'direkt', adults: 2, kids: 0, ...preset };
  for (const k in F) $(F[k]).value = d[k] ?? '';
  $('fTitle').textContent = b ? (canWrite ? 'Buchung bearbeiten' : 'Buchung') : 'Neue Buchung';
  $('fDel').hidden = !b; $('fDel').textContent = 'Löschen';
  $('fErr').textContent = '';
  $('form').querySelectorAll('input,select,textarea').forEach(x => x.disabled = !canWrite);
  const ext = $('fExt'); ext.hidden = !(b && b.source === 'ical');
  if (b && b.source === 'ical') { ext.replaceChildren(document.createTextNode(L(`Aus dem Kalender von ${CH[b.channel] || ''} übernommen. Daten ändern sich mit der Plattform. `, `Pobrane z kalendarza ${CH[b.channel] || ''}. Daty zmieniają się wraz z platformą. `))); if (b.extUrl.startsWith('https://')) { const a = document.createElement('a'); a.href = b.extUrl; a.target = '_blank'; a.rel = 'noopener'; a.textContent = L('Reservierung öffnen', 'Otwórz rezerwację'); ext.appendChild(a); }
    const blk = isBlock(b), auto = !b.kind;
    const info = document.createElement('span'); info.className = 'blk';
    info.textContent = blk ? (auto ? L(' Gilt als Sperre, weil sich eine Direktbuchung überschneidet. Zählt nicht als Buchung.', ' Traktowane jako blokada, bo pokrywa się z rezerwacją bezpośrednią. Nie liczy się jako rezerwacja.') : L(' Von Hand als Sperre markiert. Zählt nicht als Buchung.', ' Ręcznie oznaczone jako blokada. Nie liczy się jako rezerwacja.')) : (b.kind === 'buchung' ? L(' Von Hand als echte Buchung markiert.', ' Ręcznie oznaczone jako prawdziwa rezerwacja.') : '');
    ext.appendChild(info);
    if (canWrite) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn sm'; btn.style.marginTop = '8px';
      btn.textContent = blk ? L('Ist eine echte Buchung', 'To prawdziwa rezerwacja') : L('Ist nur eine Sperre', 'To tylko blokada');
      btn.addEventListener('click', async () => {
        const { error } = await sb.from('bookings').update({ ical_kind: blk ? 'buchung' : 'sperre' }).eq('id', b.id);
        if (error) { $('fErr').textContent = error.message; return; }
        closeForm(); toast(blk ? L('Als Buchung markiert.', 'Oznaczono jako rezerwację.') : L('Als Sperre markiert.', 'Oznaczono jako blokadę.')); loadBookings();
      });
      ext.appendChild(document.createElement('br')); ext.appendChild(btn);
    }
  }
  $('dlg').hidden = false; updSum(); showChanged(b);
  setTimeout(() => $(b ? 'fClose' : 'fIn').focus(), 0);
}
function closeForm() { $('dlg').hidden = true; editing = null; }
function showChanged(b) {
  const el = $('fChanged'); el.textContent = '';
  if (!b || !b.updated) return;
  const who = users.find(u => u.id === b.updatedBy) || (b.updatedBy === me ? profile : null);
  el.textContent = L('Zuletzt geändert am ', 'Ostatnia zmiana: ') + new Date(b.updated).toLocaleString(LOC(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Warsaw' }) + (who ? L(' von ', ', ') + (who.name || who.email) : '');
}
function readForm() { const o = {}; for (const k in F) o[k] = $(F[k]).value.trim(); ['adults', 'kids', 'price', 'paid'].forEach(k => o[k] = o[k] === '' ? 0 : +o[k]); return o; }
function check(o) {
  if (!o.in || !o.out) return 'Bitte An- und Abreise angeben.';
  if (o.out <= o.in) return 'Die Abreise muss nach der Anreise liegen.';
  if (!o.name) return 'Bitte den Namen des Gastes eintragen.';
  const v = vById(o.villa);
  if (o.adults + o.kids > +v.cap) return L(`${v.name} ist für höchstens ${v.cap} Personen ausgelegt.`, `${v.name} jest przeznaczona maksymalnie dla ${v.cap} osób.`);
  if (o.status !== 'storniert') {
    const g = gapOf(o.villa), c = bookings.find(b => b.id !== editing && active(b) && b.villa === o.villa && dn(b.in) < dn(o.out) + g && dn(b.out) + g > dn(o.in));
    if (c) { const hard = c.in < o.out && c.out > o.in; return hard ? L(`Überschneidung mit ${c.name} (${dShort(c.in)} bis ${dShort(c.out)}) in ${v.name}.`, `Kolizja z: ${c.name} (${dShort(c.in)} – ${dShort(c.out)}) w ${v.name}.`) : L(`${v.name} braucht ${g === 1 ? 'einen freien Tag' : g + ' freie Tage'} zwischen zwei Buchungen. Konflikt mit ${c.name} (${dShort(c.in)} bis ${dShort(c.out)}).`, `${v.name} wymaga ${g === 1 ? 'jednego wolnego dnia' : g + ' wolnych dni'} między rezerwacjami. Konflikt z: ${c.name} (${dShort(c.in)} – ${dShort(c.out)}).`); }
  }
  return '';
}
function updSum() {
  const o = readForm();
  if (o.in && o.out && o.out > o.in) { const n = nights(o); $('fSum').textContent = L(`${n} ${n === 1 ? 'Nacht' : 'Nächte'}${o.price ? `, ${money(o.price / n)} pro Nacht, offen ${money(Math.max(0, o.price - o.paid))}` : ''}. Check-in ${dShort(o.in)} ab 15:00, Check-out ${dShort(o.out)} bis 11:00.`, `${n} ${plNoc(n)}${o.price ? `, ${money(o.price / n)} za noc, do zapłaty ${money(Math.max(0, o.price - o.paid))}` : ''}. Zameldowanie ${dShort(o.in)} od 15:00, wymeldowanie ${dShort(o.out)} do 11:00.`); }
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
  toast(L(`Buchung von ${b.name} gelöscht.`, `Rezerwacja ${b.name} usunięta.`), true); loadBookings();
});
$('undo').addEventListener('click', async () => {
  if (!undoRow) return; const r = undoRow; undoRow = null; $('toast').hidden = true;
  const { error } = await sb.from('bookings').insert(r);
  if (error) toast('Wiederherstellen fehlgeschlagen: ' + error.message); else loadBookings();
});
$('prevM').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); render(); });
$('nextM').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); render(); });
$('thisM').addEventListener('click', () => { month = new Date(nowP().getFullYear(), nowP().getMonth(), 1); render(); });
['q', 'fStatus', 'fPast', 'fVilla'].forEach(id => $(id).addEventListener('input', renderBookings));
$('gq').addEventListener('input', renderGuests);

/* ---------- Extras ---------- */
const XST = { angefragt: 'Angefragt', bestaetigt: 'Bestätigt', storniert: 'Storniert' };
const XPILL = { angefragt: 'anfrage', bestaetigt: 'bestaetigt', storniert: 'storniert' };
function resOptions(sel, all) {
  const el = $(sel), keep = el.value;
  el.innerHTML = (all ? '<option value="">Alle Ressourcen</option>' : '') + resources.filter(r => all || r.active).map(r => `<option value="${esc(r.id)}">${esc(rName(r))}</option>`).join('');
  el.value = keep; if (!all && !el.value && resources[0]) el.value = resources[0].id;
}
function renderExtras() {
  resOptions('xFilter', true);
  const rf = $('xFilter').value, past = $('xPast').checked, td = today();
  const rows = extras.filter(x => (past || x.day >= td) && (!rf || x.resource === rf)).sort((a, b) => (a.day + a.start < b.day + b.start ? -1 : 1));
  $('xBody').innerHTML = rows.map(x => {
    const tk = tasks.filter(k => k.extra === x.id), dn_ = tk.filter(k => k.done).length;
    return `<tr data-extra="${esc(x.id)}" class="${x.status === 'storniert' ? 'cx' : ''}"><td>${dShort(x.day)}</td><td>${esc(x.start)} – ${esc(x.end)}</td><td>${esc(rName(rById(x.resource)))}</td><td>${esc(x.guest || '–')}<br><span class="mute">${x.persons} Pers.</span></td><td><span class="pill ${XPILL[x.status] || ''}">${XST[x.status] || ''}</span></td><td>${tk.length ? `${dn_} von ${tk.length} erledigt` : '<span class="mute">keine</span>'}</td><td class="num">${money(x.price)}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="mute">Keine Extras für diese Auswahl.</td></tr>';
}
const XF = { resource: 'xRes', status: 'xSt', day: 'xDay', persons: 'xPers', start: 'xFrom', end: 'xTo', booking: 'xBook', guest: 'xGuest', price: 'xPrice', note: 'xNote' };
function bookOptions(day, keep) {
  const list = bookings.filter(b => active(b) && b.in <= day && b.out >= day);
  $('xBook').innerHTML = '<option value="">Keine (externer Gast)</option>' + list.map(b => `<option value="${esc(b.id)}">${esc(b.name)} · ${esc(vById(b.villa).name)} (${dShort(b.in)} – ${dShort(b.out)})</option>`).join('');
  $('xBook').value = list.some(b => b.id === keep) ? keep : '';
}
function openExtra(x, preset) {
  xEditing = x ? x.id : null; xDelArmed = false;
  resOptions('xRes', false);
  const d = x || { status: 'bestaetigt', day: today(), start: '18:00', end: '21:00', persons: 2, price: 0, ...preset };
  for (const k in XF) if (k !== 'booking') $(XF[k]).value = d[k] ?? '';
  if (d.resource) $('xRes').value = d.resource;
  bookOptions(d.day, d.booking);
  $('xTitle').textContent = x ? 'Extra bearbeiten' : 'Extra buchen';
  $('xDel').hidden = !x; $('xDel').textContent = 'Löschen';
  $('xErr').textContent = '';
  $('xform').querySelectorAll('input,select,textarea').forEach(el => el.disabled = !canExtras);
  $('xform').querySelector('[type=submit]').hidden = !canExtras; $('xDel').hidden = !x || !canExtras;
  $('xdlg').hidden = false; xInfo();
  setTimeout(() => $('xClose').focus(), 0);
}
function closeExtra() { $('xdlg').hidden = true; xEditing = null; }
function readExtra() { const o = {}; for (const k in XF) o[k] = $(XF[k]).value.trim(); o.persons = +o.persons || 0; o.price = +o.price || 0; return o; }
function addMin(day, time, min) { const [h, m] = time.split(':').map(Number); const d = pd(day); d.setHours(h, m + min); return d; }
function xInfo() {
  const o = readExtra(), r = rById(o.resource);
  const tl = templates.filter(t => t.resource === o.resource);
  $('xTasks').textContent = o.day && o.start && o.end && tl.length ? L('Aufgaben: ', 'Zadania: ') + tl.map(t => { const d = addMin(o.day, t.anchor === 'start' ? o.start : o.end, t.offset_minutes); return `${tTitle(t)} (${d.toLocaleDateString(LOC(), { weekday: 'short' })} ${pad(d.getHours())}:${pad(d.getMinutes())})`; }).join(', ') : '';
  let w = '';
  if (r.villa && o.day && o.status !== 'storniert') {
    const occ = bookings.some(b => active(b) && b.villa === r.villa && b.in <= o.day && b.out > o.day);
    if (!occ) w = L(`Hinweis: ${vById(r.villa).name} ist an diesem Abend nicht belegt.`, `Uwaga: ${vById(r.villa).name} nie jest zajęta tego wieczoru.`);
  }
  $('xWarn').textContent = w;
}
function checkExtra(o) {
  if (!o.resource) return 'Bitte eine Ressource wählen.';
  if (!o.day || !o.start || !o.end) return 'Bitte Datum, Beginn und Ende angeben.';
  if (o.end <= o.start) return 'Das Ende muss nach dem Beginn liegen.';
  if (o.status !== 'storniert') {
    const c = extras.find(x => x.id !== xEditing && x.status !== 'storniert' && x.resource === o.resource && x.day === o.day && x.start < o.end && x.end > o.start);
    if (c) return L(`${rName(rById(o.resource))} ist von ${c.start} bis ${c.end} schon gebucht${c.guest ? ' (' + c.guest + ')' : ''}.`, `${rName(rById(o.resource))} jest już zarezerwowana od ${c.start} do ${c.end}${c.guest ? ' (' + c.guest + ')' : ''}.`);
  }
  return '';
}
$('xNew').addEventListener('click', () => openExtra(null, { resource: $('xFilter').value || undefined }));
$('xClose').addEventListener('click', closeExtra); $('xCancel').addEventListener('click', closeExtra);
$('xdlg').addEventListener('click', e => { if (e.target === $('xdlg')) closeExtra(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('xdlg').hidden) closeExtra(); });
$('xform').addEventListener('input', () => { xInfo(); $('xErr').textContent = ''; });
$('xDay').addEventListener('change', () => bookOptions($('xDay').value, $('xBook').value));
$('xBook').addEventListener('change', () => { const b = bookings.find(x => x.id === $('xBook').value); if (b && !$('xGuest').value.trim()) $('xGuest').value = b.name; });
$('xform').addEventListener('submit', async e => {
  e.preventDefault(); if (!canExtras) return;
  const o = readExtra(), err = checkExtra(o);
  if (err) { $('xErr').textContent = err; return; }
  const q = xEditing ? sb.from('extras').update(extraToRow(o)).eq('id', xEditing) : sb.from('extras').insert(extraToRow(o));
  const { error } = await q;
  if (error) { $('xErr').textContent = error.message || 'Speichern fehlgeschlagen.'; return; }
  closeExtra(); loadExtras();
});
$('xDel').addEventListener('click', async () => {
  if (!xDelArmed) { xDelArmed = true; $('xDel').textContent = 'Wirklich löschen?'; return; }
  const id = xEditing; closeExtra();
  const { error } = await sb.from('extras').delete().eq('id', id);
  toast(error ? 'Löschen fehlgeschlagen.' : 'Extra gelöscht.'); loadExtras();
});
$('xBody').addEventListener('click', e => { const tr = e.target.closest('[data-extra]'); if (tr) { const x = extras.find(y => y.id === tr.dataset.extra); if (x) openExtra(x); } });
['xFilter', 'xPast'].forEach(id => $(id).addEventListener('input', renderExtras));

/* ---------- Aufgaben ---------- */
function renderTasks() {
  resOptions('tFilter', true);
  const rf = $('tFilter').value, showDone = $('tDone').checked;
  const now = nowP(), nowS = fdt(now), td = fd(now), tm = fd(addD(now, 1)), wk = fd(addD(now, 8));
  const list = tasks.filter(k => (!rf || k.resource === rf) && (showDone || !k.done)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : a.sort - b.sort);
  const groups = [
    ['Überfällig', 'late', k => !k.done && k.due < nowS && k.due.slice(0, 10) < td],
    ['Heute', '', k => k.due.slice(0, 10) === td],
    ['Morgen', '', k => k.due.slice(0, 10) === tm],
    ['Nächste Tage', '', k => k.due.slice(0, 10) > tm && k.due.slice(0, 10) < wk]
  ];
  if (showDone) groups.unshift(['Erledigt, vergangen', '', k => k.done && k.due.slice(0, 10) < td]);
  const html = groups.map(([title, cls, f]) => {
    const items = list.filter(f); if (!items.length && title !== 'Heute') return '';
    return `<div class="tgrp ${cls}"><h3>${title} <small>${items.filter(k => !k.done).length} offen</small></h3>${items.map(taskRow).join('') || '<p class="empty">Heute steht nichts an.</p>'}</div>`;
  }).join('');
  $('tGroups').innerHTML = html;
}
function taskRow(k) {
  const x = extras.find(y => y.id === k.extra), late = !k.done && k.due < fdt(nowP());
  const who = k.done ? (users.find(u => u.id === k.doneBy) || (k.doneBy === me ? profile : null)) : null;
  const d = pd(k.due.slice(0, 10));
  return `<label class="task${k.done ? ' done' : ''}${late ? ' late' : ''}"><input type="checkbox" data-task="${esc(k.id)}" ${k.done ? 'checked' : ''}><span class="tm">${esc(k.due.slice(11, 16))}</span><span class="tt" data-notr>${esc(tTitle(k))}<small>${esc(rName(rById(k.resource)))}${x ? ' · ' + esc(x.guest || L('ohne Name', 'bez nazwiska')) + ', ' + esc(x.start) + '–' + esc(x.end) : ''} · ${d.toLocaleDateString(LOC(), { weekday: 'short', day: '2-digit', month: '2-digit' })}${k.done ? L(' · erledigt', ' · wykonane') + (who ? L(' von ', ': ') + esc(who.name || who.email) : '') : ''}</small></span></label>`;
}
$('tGroups').addEventListener('change', async e => {
  const id = e.target.dataset.task; if (!id) return;
  const done = e.target.checked;
  const { error } = await sb.from('tasks').update({ done, done_at: done ? new Date().toISOString() : null, done_by: done ? me : null }).eq('id', id);
  if (error) { e.target.checked = !done; toast('Konnte nicht gespeichert werden.'); return; }
  const k = tasks.find(t => t.id === id); if (k) { k.done = done; k.doneBy = done ? me : null; }
  renderTasks();
});
['tFilter', 'tDone'].forEach(id => $(id).addEventListener('input', renderTasks));

/* ---------- Ressourcen-Einstellungen ---------- */
function tplRow(t) {
  const h = Math.abs(+t.offset_minutes || 0) / 60;
  return `<div class="trow"><input value="${esc(t.title)}" aria-label="Aufgabe (Deutsch)" placeholder="Aufgabe (Deutsch)" data-f="title"><input value="${esc(t.title_pl || '')}" aria-label="Aufgabe (Polnisch)" placeholder="Aufgabe (Polnisch)" data-f="title_pl"><input type="number" min="0" max="72" step="0.5" value="${h}" aria-label="Stunden" title="Stunden" data-f="h"><select aria-label="Bezug" data-f="anchor"><option value="start" ${t.anchor === 'start' ? 'selected' : ''}>Std. vor Beginn</option><option value="end" ${t.anchor === 'end' ? 'selected' : ''}>Std. nach Ende</option></select><button type="button" data-rm aria-label="Aufgabe entfernen">✕</button></div>`;
}
function renderResources() {
  $('rset').innerHTML = resources.map(r => `<div class="card rs" data-res="${esc(r.id)}">
    <h3>${esc(rName(r))}</h3><p class="mute" style="font-size:14px;margin:0 0 10px">${r.villa ? esc(vById(r.villa).name) : 'Gehört zu keiner Villa'}${r.active ? '' : ' · ' + L('deaktiviert', 'wyłączony')}</p>
    <div data-tpls>${templates.filter(t => t.resource === r.id).map(tplRow).join('')}</div>
    ${canAdmin ? `<div class="filters"><button type="button" class="btn sm" data-add>+ Aufgabe</button><button type="button" class="btn sm pri" data-save>Speichern</button><span class="mute" data-msg></span></div>` : ''}
  </div>`).join('');
  if (!canAdmin) $('rset').querySelectorAll('input,select,button').forEach(el => el.disabled = true);
}
$('rset').addEventListener('click', async e => {
  const card = e.target.closest('[data-res]'); if (!card || !canAdmin) return;
  if (e.target.closest('[data-rm]')) { e.target.closest('.trow').remove(); return; }
  if (e.target.closest('[data-add]')) { card.querySelector('[data-tpls]').insertAdjacentHTML('beforeend', tplRow({ title: '', anchor: 'start', offset_minutes: 60 })); card.querySelector('.trow:last-child input').focus(); return; }
  if (e.target.closest('[data-save]')) {
    const id = card.dataset.res, msg = card.querySelector('[data-msg]');
    const rows = [...card.querySelectorAll('.trow')].map((row, i) => {
      const f = n => row.querySelector(`[data-f="${n}"]`).value;
      const mins = Math.round((+f('h') || 0) * 60);
      return { resource: id, title: f('title').trim(), title_pl: f('title_pl').trim() || null, anchor: f('anchor'), offset_minutes: f('anchor') === 'start' ? -mins : mins, sort: i + 1 };
    }).filter(t => t.title);
    const del = await sb.from('task_templates').delete().eq('resource', id);
    const ins = rows.length ? await sb.from('task_templates').insert(rows) : { error: null };
    msg.textContent = del.error || ins.error ? 'Speichern fehlgeschlagen.' : 'Gespeichert.';
    setTimeout(() => msg.textContent = '', 3000);
    loadExtras();
  }
});

/* ---------- Booking.com und Airbnb (iCal) ---------- */
async function loadFeeds() {
  const st = await sb.from('ical_status').select('*');
  if (!st.error) icalStatus = st.data;
  if (canAdmin) { const f = await sb.from('ical_feeds').select('*'); if (!f.error) feeds = f.data; const x = await sb.from('ical_export').select('*'); exportsErr = !!x.error; if (!x.error) exportTokens = x.data; }
  render();
}
async function syncIcal(force) {
  if (syncing || !icalStatus.length && !force) return;
  syncing = true; $('icalMsg') && ($('icalMsg').textContent = force ? L('Abgleich läuft …', 'Synchronizacja trwa …') : '');
  const { data, error } = await sb.functions.invoke(ICAL_FUNCTION, { body: { force } });
  syncing = false;
  let why = data?.error || '';
  if (error && !why) {
    const res = error.context;
    if (res && typeof res.status === 'number') {
      let body = ''; try { body = await res.text(); } catch {}
      try { const j = JSON.parse(body); body = j.error || j.message || j.msg || body; } catch {}
      why = res.status === 404 ? L(`Funktion „${ICAL_FUNCTION}“ nicht gefunden (404). Ist sie unter genau diesem Namen angelegt?`, `Nie znaleziono funkcji „${ICAL_FUNCTION}“ (404).`)
        : `HTTP ${res.status}${body ? ': ' + String(body).slice(0, 200) : ''}`;
    } else why = error.message;
  }
  if (why) console.warn('iCal-Abgleich:', why);
  if (force && $('icalMsg')) $('icalMsg').textContent = why ? L('Abgleich fehlgeschlagen: ', 'Synchronizacja nie powiodła się: ') + why : L('Abgleich abgeschlossen.', 'Synchronizacja zakończona.');
  await loadFeeds(); loadBookings();
}
let exportTokens = [], exportsErr = false;
const exportUrl = (villa, ch) => { const t = exportTokens.find(x => x.villa === villa); return t ? `${SUPABASE_URL}/functions/v1/${EXPORT_FUNCTION}?t=${t.token}&fuer=${ch}` : ''; };
function renderExports() {
  const box = $('expRows'); if (!box) return;
  if (exportsErr || !exportTokens.length) { box.innerHTML = `<p class="mute">${L('Noch nicht eingerichtet: bitte zuerst das SQL-Skript 007_export.sql ausführen.', 'Jeszcze nie skonfigurowano (skrypt 007_export.sql).')}</p>`; return; }
  const row = (v, ch) => `<label class="ical"><span>${L('Link für', 'Link dla')} ${CH[ch]}</span><span class="exp"><input type="text" readonly value="${esc(exportUrl(v.id, ch))}" data-notr><button class="btn sm" type="button" data-copy="${esc(v.id)}|${ch}">${L('Kopieren', 'Kopiuj')}</button></span></label>`;
  box.innerHTML = villas.map(v => `<div class="card"><h3>${esc(v.name)}</h3>${row(v, 'booking')}${row(v, 'airbnb')}<button class="btn sm" type="button" data-renew="${esc(v.id)}">${L('Neue Links erzeugen', 'Wygeneruj nowe linki')}</button></div>`).join('');
}
$('expRows')?.addEventListener('click', async e => {
  const c = e.target.closest('[data-copy]'), r = e.target.closest('[data-renew]');
  if (c) {
    const [v, ch] = c.dataset.copy.split('|'), url = exportUrl(v, ch);
    try { await navigator.clipboard.writeText(url); } catch { c.previousElementSibling.select(); document.execCommand('copy'); }
    toast(L('Link kopiert. Jetzt bei ', 'Link skopiowany. Wklej go teraz w ') + CH[ch] + L(' unter „Kalender importieren“ einfügen.', ' („Importuj kalendarz“).'));
  }
  if (r) {
    if (r.dataset.armed !== '1') { r.dataset.armed = '1'; r.textContent = L('Sicher? Alte Links funktionieren dann nicht mehr', 'Na pewno? Stare linki przestaną działać'); return; }
    const { error } = await sb.from('ical_export').update({ token: crypto.randomUUID() }).eq('villa', r.dataset.renew);
    if (error) { toast(error.message); return; }
    toast(L('Neue Links erzeugt. Bitte in Booking.com und Airbnb ersetzen.', 'Nowe linki gotowe. Zamień je w Booking.com i Airbnb.')); loadFeeds();
  }
});
function renderFeeds() {
  const box = $('icalBox'); if (!box) return;
  box.hidden = !canAdmin; if (!canAdmin) return;
  const row = (v, ch) => {
    const f = feeds.find(x => x.villa === v.id && x.channel === ch) || {};
    const st = f.last_sync_at ? `${new Date(f.last_sync_at).toLocaleString(LOC(), { dateStyle: 'short', timeStyle: 'short' })} · ${f.last_status === 'ok' ? L(`${f.event_count} Einträge`, `${f.event_count} wpisów`) : f.last_status}` : L('noch nie abgeglichen', 'jeszcze nie synchronizowano');
    return `<label class="ical"><span>${CH[ch]}</span><input type="url" data-feed="${esc(v.id)}|${ch}" value="${esc(f.url || '')}" placeholder="https://…" autocomplete="off"><small class="mute" data-notr>${esc(f.url ? st : '')}</small></label>`;
  };
  $('icalRows').innerHTML = villas.map(v => `<div class="card"><h3>${esc(v.name)}</h3>${row(v, 'booking')}${row(v, 'airbnb')}</div>`).join('');
  renderExports();
}
$('icalSave').addEventListener('click', async () => {
  let err = false;
  for (const el of document.querySelectorAll('[data-feed]')) {
    const [villa, channel] = el.dataset.feed.split('|'), url = el.value.trim();
    const f = feeds.find(x => x.villa === villa && x.channel === channel);
    if (url && !/^https:\/\//.test(url)) { err = true; continue; }
    if (!url && f) await sb.from('ical_feeds').delete().eq('id', f.id);
    else if (url && (!f || f.url !== url)) { const { error } = await sb.from('ical_feeds').upsert({ villa, channel, url, last_sync_at: null }, { onConflict: 'villa,channel' }); if (error) err = true; }
  }
  $('icalMsg').textContent = err ? L('Nicht alles gespeichert. Links müssen mit https:// beginnen.', 'Nie wszystko zapisano. Linki muszą zaczynać się od https://.') : L('Gespeichert.', 'Zapisano.');
  await loadFeeds(); if (!err) syncIcal(true);
});
$('icalSync').addEventListener('click', () => syncIcal(true));

/* ---------- Installierte App ---------- */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
// Eine installierte App bleibt oft tagelang im Hintergrund offen. Beim Zurückkehren holt sie
// die aktuellen Daten und lädt sich neu, falls inzwischen eine neue Version online ist.
const APP_FILES = ['index.html', 'app.js', 'config.js', 'i18n.js', 'stack.js', 'styles.css'];
const appVersion = async () => {
  try {
    const rs = await Promise.all(APP_FILES.map(f => fetch(f, { method: 'HEAD', cache: 'no-store' })));
    return rs.every(r => r.ok && r.headers.get('etag')) ? rs.map(r => r.headers.get('etag')).join() : null;
  } catch (x) { return null; }
};
// Nichts verwerfen, was gerade eingegeben wird oder sich noch rückgängig machen lässt.
const isBusy = () => !$('dlg').hidden || !$('xdlg').hidden || !$('toast').hidden || view === 'einstellungen'
  || (!$('authBox').hidden && !$('pwForm').hidden)
  || [...document.querySelectorAll('#authBox input,#invForm input')].some(i => i.value);
let runningVersion = appVersion(), hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (Date.now() - hiddenAt < 30000 || isBusy()) return;
  if (started) { loadBookings(); loadExtras(); }
  const known = await runningVersion, latest = await appVersion();
  if (!known) { runningVersion = latest; return; }
  if (latest && latest !== known && !isBusy()) location.reload();
});
