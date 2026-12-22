/* Un solo allenamento alla volta, senza giorni fissi.
   Dati
   ex:    [{ id, name, group, sets, goal, note }]     tutti gli esercizi usati (goal = ripetizioni obiettivo)
   today: { t, last, ids: [id, …] }                   allenamento in corso: inizio (null = non avviato), ultima spunta, esercizi
   log:   [{ id, ex, t, sets: [{kg, reps, done}] }]   una voce per esercizio e allenamento
   times: [{ t, end }]                                inizio e fine di ogni allenamento
   Le serie si salvano a ogni spunta: "Fine allenamento" svuota solo la schermata. */
const KEY = 'carichi';
const OPEN_KEY = KEY + '-aperto'; // esercizio aperto: se iOS chiude l'app tra due serie, si riparte da lì
const KG_STEP = 2.5, KG_STEP_DUMBBELL = 2; // il secondo vale se il nome contiene "manubri" o "manubrio"
const FIRST_REPS = 8;
const HOUR = 3600e3, MONTH = 30 * 864e5, WEEK = 7 * 864e5;
const SAME_SESSION = 6 * 3600e3; // un allenamento a cavallo della mezzanotte resta uno solo

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const page = $('#page');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = n => n == null ? '' : n.toLocaleString('it-IT', { maximumFractionDigits: 2, useGrouping: false });
const blank = () => ({ v: 3, ex: [], today: { t: null, last: null, ids: [] }, log: [], times: [], backup: null });
const GROUPS = ['Petto', 'Schiena', 'Spalle', 'Tricipiti', 'Bicipiti', 'Gambe'];
// Esercizi già pronti: si aggiungono una volta sola, poi si possono rinominare o eliminare come gli altri.
const PRESETS = {
  Schiena: ['Lat machine prona', 'Lat machine supina', 'Lat machine neutra', 'Rematore alla macchina'],
  Spalle: ['Lento avanti macchina', 'Lento avanti manubri', 'Lento avanti bilanciere'],
  Tricipiti: ['Pushdown al cavo', 'Close grip bench press', 'Overhead extension'],
  Bicipiti: ['Curl manubri', 'Curl bilanciere', 'Curl cavo basso'],
};

const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const MINUS = icon('M5 12h14'), PLUS = icon('M5 12h14M12 5v14'), CHECK = icon('M5 12.5l4.5 4.5L19 7.5');

let lost = null;     // dati salvati che non si leggevano del tutto, messi da parte
let db = load();
let open = null;     // esercizio aperto nella lista
let openPast = null; // voce aperta nello storico
let before = null;   // valore del campo prima che l'utente scriva
let resumeTo = null; // dati com'erano prima di "Fine allenamento"
let pastSnap = null; // dati com'erano quando si è aperta una voce dello storico
let back = null;     // pagina a cui torna "Indietro"
let redraw = null;   // ridisegna la pagina aperta dopo un Annulla

/* Archivio */
// Controlla e ricostruisce i dati, tenendo solo i campi conosciuti. Restituisce null se non sono utilizzabili.
// Con "loose" scarta solo le parti danneggiate e tiene il resto.
function clean(d, loose) {
  const num = (x, min, max) => typeof x === 'number' && x >= min && x <= max;
  const id = x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  const when = x => num(x, 1, 8e15) ? x : null;
  if (!d || d.v !== 3 || !Array.isArray(d.ex) || !Array.isArray(d.log)) return null;
  const okEx = e => e && id(e.id) && typeof e.name === 'string' && e.name.trim() && Number.isInteger(e.sets) && num(e.sets, 1, 10);
  const okLog = l => l && id(l.id) && id(l.ex) && when(l.t) && Array.isArray(l.sets) && l.sets.length && l.sets.length <= 20
    && l.sets.every(x => x && (x.kg === null || num(x.kg, 0, 999)) && (x.reps === null || num(x.reps, 0, 999)));
  const good = (list, ok) => { const ids = new Set(); return list.filter(x => ok(x) && !ids.has(x.id) && ids.add(x.id)); };
  const ex = good(d.ex, okEx), log = good(d.log, okLog), ids = new Set(ex.map(e => e.id));
  if (!loose && (ex.length !== d.ex.length || log.length !== d.log.length)) return null;
  const t = d.today && when(d.today.t), chosen = t && Array.isArray(d.today.ids) ? [...new Set(d.today.ids)].filter(i => ids.has(i)) : [];
  return withPresets({
    v: 3, presets: d.presets === true,
    ex: ex.map(e => ({
      id: e.id, name: e.name.trim().slice(0, 60), group: GROUPS.includes(e.group) ? e.group : null, sets: e.sets,
      goal: Number.isInteger(e.goal) && num(e.goal, 1, 99) ? e.goal : null, note: typeof e.note === 'string' ? e.note.slice(0, 120) : '',
    })),
    today: { t: t || null, last: t ? when(d.today.last) : null, ids: chosen },
    log: log.filter(l => ids.has(l.ex)).map(l => ({
      id: l.id, ex: l.ex, t: l.t,
      sets: l.sets.map(x => ({ kg: x.kg, reps: x.reps, done: x.done === true && x.reps >= 1 })),
    })),
    times: (Array.isArray(d.times) ? d.times : []).filter(x => x && when(x.t) && num(x.end, x.t + 1, x.t + 864e5)).map(x => ({ t: x.t, end: x.end })),
    backup: when(d.backup), snooze: when(d.snooze),
  });
}
function withPresets(d) {
  if (d.presets) return d;
  const names = new Set(d.ex.map(e => e.name.toLowerCase()));
  for (const group in PRESETS) for (const name of PRESETS[group]) {
    if (!names.has(name.toLowerCase())) d.ex.push({ id: uid(), name, group, sets: 3, goal: null, note: '' });
  }
  d.presets = true;
  return d;
}
function read(raw, loose) {
  try { const d = JSON.parse(raw); return clean(d && d.v < 3 ? upgrade(d) : d, loose); } catch { return null; }
}
// Copie della versione a tre giorni: si tengono esercizi e storico, i giorni non servono più.
function upgrade(d) {
  if (d.v === 2) return { ...d, v: 3, today: null };
  const out = { ...blank(), backup: d.backup || null }, to = {};
  d.days.forEach(x => x.ex.forEach(e => {
    const name = e.name.trim();
    let same = out.ex.find(o => o.name.toLowerCase() === name.toLowerCase());
    if (!same) out.ex.push(same = { ...e, name, group: /^panca/i.test(name) ? 'Petto' : null });
    to[e.id] = same.id;
  }));
  out.log = d.log.filter(l => to[l.ex]).map(l => ({ ...l, ex: to[l.ex] }));
  return out;
}
function load() {
  const raw = localStorage.getItem(KEY), d = raw ? read(raw) : clean(blank());
  lost = localStorage.getItem(KEY + '-illeggibile');
  if (d) {
    // Versioni precedenti: l'originale resta da parte, perché dopo la conversione non si torna indietro.
    const old = /^{"v":([12]),/.exec(raw);
    if (old) try { localStorage.setItem(`${KEY}-v${old[1]}`, raw); } catch {}
    return d;
  }
  lost = raw;
  try { localStorage.setItem(KEY + '-illeggibile', raw); } catch {}
  return read(raw, true) || clean(blank());
}
function save() {
  if (undoTo) hideToast(); // dopo un'altra modifica, annullare cancellerebbe anche quella
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch { alert('Dati non salvati: lo spazio sul telefono è pieno. Libera spazio e riprova.'); }
}

/* Avvisi e Annulla */
let undoTo = null, toastTimer;
const snap = () => ({ data: JSON.stringify(db), open });
function hideToast() { clearTimeout(toastTimer); undoTo = null; $$('.toast').forEach(t => t.remove()); }
function toast(text, undo = null) {
  hideToast();
  undoTo = undo;
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span role="status">${esc(text)}</span>${undo ? '<button data-a="undo">Annulla</button>' : ''}`;
  (page.open ? page : $('#float')).append(el);
  move(el, [{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], 240);
  toastTimer = setTimeout(hideToast, undo ? 8000 : 4500);
}
const changedPast = el => { if (el.closest('#page')) toast('Voce modificata', pastSnap); };

/* Logica */
const entry = id => db.log.find(l => l.id === id);
const exercise = id => db.ex.find(e => e.id === id);
const kgStep = id => /manubri/i.test((exercise(id) || {}).name) ? KG_STEP_DUMBBELL : KG_STEP;
const today = () => db.today.ids.map(exercise);
const done = l => l.sets.filter(s => s.done);
const top = sets => Math.max(...sets.map(s => s.kg || 0));
const isNow = l => new Date(l.t).toDateString() === new Date().toDateString() || Date.now() - l.t < SAME_SESSION;
const past = id => db.log.filter(l => l.ex === id && done(l).length).sort((a, b) => b.t - a.t);
const current = id => db.log.find(l => l.ex === id && isNow(l));
const previous = l => past(l.ex).find(p => p.t < l.t);

function start(ex) {
  return current(ex.id) || create(ex, Date.now(), past(ex.id)[0]);
}
function create(ex, t, last) {
  const ref = last ? done(last) : [];
  const sets = Array.from({ length: ex.sets }, (_, i) => {
    const r = ref[i] || ref[ref.length - 1];
    return { kg: r ? r.kg : null, reps: r ? r.reps : null, done: false };
  });
  const l = { id: uid(), ex: ex.id, t, sets };
  db.log.push(l);
  return l;
}
// Restano le voci con serie fatte e quelle aperte nell'allenamento in corso.
function prune() { db.log = db.log.filter(l => done(l).length || (isNow(l) && db.today.ids.includes(l.ex))); }
// Come prune, ma avvisa se la voce che si stava correggendo sparisce perché non ha più serie spuntate.
function tidy() {
  const id = openPast, was = pastSnap;
  const had = id && was && JSON.parse(was.data).log.some(l => l.id === id && done(l).length);
  prune();
  return () => { if (had && !entry(id)) toast('Voce tolta: nessuna serie spuntata.', was); };
}
const active = () => !!db.today.t;
const dayOver = () => active() && !isNow(db.today);
// Ora dell'ultima serie spuntata in questo allenamento, o null.
const lastSet = () => db.today.last || Math.max(0, ...db.log.filter(l => l.t >= db.today.t && done(l).length).map(l => l.t)) || null;
// Se "Fine allenamento" è stato dimenticato, la durata arriva all'ultima serie spuntata.
function clearDay(end = lastSet()) {
  if (active() && end > db.today.t) db.times.push({ t: db.today.t, end });
  db.today = { t: null, last: null, ids: [] };
  open = null;
  prune();
}

// Ultimi allenamenti con esercizi diversi tra loro, dal più recente. Vuoto se oggi ti sei già allenato.
function recent(max = 3) {
  const all = [];
  for (const l of db.log.filter(l => done(l).length).sort((a, b) => a.t - b.t)) {
    const s = all[all.length - 1];
    if (s && (new Date(s.t).toDateString() === new Date(l.t).toDateString() || l.t - s.t < SAME_SESSION)) { s.t = l.t; s.ids.add(l.ex); }
    else all.push({ t: l.t, ids: new Set([l.ex]) });
  }
  if (all.length && isNow(all[all.length - 1])) return [];
  const seen = new Set();
  return all.reverse().map(s => ({ t: s.t, ids: [...s.ids] })).filter(s => {
    const key = [...s.ids].sort().join();
    return !seen.has(key) && seen.add(key);
  }).slice(0, max);
}

// Promemoria: allenamenti non ancora copiati e ultima copia (o primo allenamento) più vecchia di 30 giorni.
function backupDue() {
  const times = db.log.filter(l => done(l).length && l.t > (db.backup || 0)).map(l => l.t);
  return times.length > 0 && Date.now() - (db.backup || Math.min(...times)) > MONTH && Date.now() > (db.snooze || 0);
}

// Il nuovo valore passa alle serie successive non ancora fatte che avevano lo stesso valore.
function setValue(l, i, f, value, old) {
  l.sets[i][f] = value;
  if (l.sets[i].done || (f === 'reps' && previous(l))) return;
  l.sets.slice(i + 1).forEach(s => { if (!s.done && s[f] === old) s[f] = value; });
}
// Se l'ultima volta tutte le serie hanno raggiunto l'obiettivo, propone i nuovi carichi.
function suggestion(l) {
  const { goal } = exercise(l.ex) || {}, p = previous(l);
  if (!goal || !p || done(l).length) return null;
  const d = done(p);
  if (d.length < p.sets.length || !top(d) || d.some(s => s.reps < goal)) return null;
  const kg = l.sets.map((_, i) => Math.min(999, ((d[i] || d[d.length - 1]).kg || 0) + kgStep(l.ex)));
  return top(l.sets) >= Math.max(...kg) ? null : kg;
}
function parse(text, f) {
  const n = parseFloat(text.replace(',', '.'));
  if (!isFinite(n) || n < 0) return null;
  return f === 'kg' ? Math.min(999, Math.round(n * 100) / 100) : Math.min(999, Math.round(n));
}

/* Testi */
const date = (t, o = { day: 'numeric', month: 'short' }) => {
  const d = new Date(t);
  return d.toLocaleDateString('it-IT', d.getFullYear() === new Date().getFullYear() ? o : { ...o, year: 'numeric' });
};
function lasting(ms) {
  const m = Math.max(1, Math.round(ms / 6e4));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}
function describe(sets) {
  const same = sets.every(s => s.kg === sets[0].kg);
  if (same) return (sets[0].kg ? `${num(sets[0].kg)} kg × ` : '') + sets.map(s => s.reps).join(', ') + (sets[0].kg ? '' : ' rip.');
  return sets.map(s => `${num(s.kg || 0)} × ${s.reps}`).join(', ');
}
function change(l) {
  const p = previous(l);
  if (!p) return '';
  const a = done(l), b = done(p), kg = top(a) - top(b);
  const reps = a.reduce((n, s) => n + s.reps, 0) - b.reduce((n, s) => n + s.reps, 0);
  if (!kg && !reps) return '<span class="chip">Uguale</span>';
  const part = (n, unit) => n ? `${n > 0 ? '+' : '−'}${num(Math.abs(n))} ${unit}` : '';
  return `<span class="chip ${kg >= 0 && reps >= 0 ? 'up' : ''}">${[part(kg, 'kg'), part(reps, 'rip.')].filter(Boolean).join(', ')}</span>`;
}

/* Animazioni: brevi, solo in risposta a un tocco, spente con "Riduci movimento". */
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const OUT = 'cubic-bezier(.2, .8, .2, 1)', SPRING = 'cubic-bezier(.3, 1.7, .5, 1)';
function move(el, frames, duration, easing = OUT, delay = 0) {
  return el && !calm.matches ? el.animate(frames, { duration, easing, delay, fill: 'backwards' }) : null;
}
const pop = (el, delay = 0) => move(el, [{ scale: .75 }, { scale: 1 }], 170, SPRING, delay);
function unfold(el) {
  if (!el) return;
  el.style.overflow = 'hidden';
  const a = move(el, [{ height: 0, opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], 260);
  if (a) a.onfinish = () => { el.style.overflow = ''; }; else el.style.overflow = '';
}
// Richiude il vecchio riquadro dopo che la lista è già stata aggiornata.
function fold(el, height, card) {
  if (!el || !card || calm.matches) return;
  el.inert = true;
  el.style.overflow = 'hidden';
  card.append(el);
  move(el, [{ height: `${height}px`, opacity: 1 }, { height: 0, opacity: 0 }], 200).onfinish = () => el.remove();
}
function celebrate(b, l) {
  pop(b);
  move($('path', b), [{ strokeDasharray: 24, strokeDashoffset: 24 }, { strokeDasharray: 24, strokeDashoffset: 0 }], 140);
  const state = $('.ex-head .state', b.closest('.ex')), chip = $('.chip', state), marks = $$('.blocks i', state);
  if (done(l).length < l.sets.length) pop(marks[done(l).length - 1]);
  else if (chip) pop(chip);
  else marks.forEach((m, k) => pop(m, k * 35));
}

/* Lista */
const blocks = (n, total) => `<span class="blocks" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span><span class="sr">${n} di ${total} serie</span>`;
const lastTime = l => l ? `${date(l.t)}: ${describe(done(l))}` : 'Prima volta';
function head(ex) {
  const l = current(ex.id), d = l ? done(l) : [];
  const last = l ? previous(l) : past(ex.id)[0];
  const shown = d.length ? d : last ? done(last) : [];
  const kg = shown.length ? top(shown) : 0;
  return `<span class="name">${esc(ex.name)}</span>
    <span class="load">${kg ? num(kg) + ' kg' : ''}</span>
    <span class="sub">${lastTime(last)}</span>
    <span class="state">${(l && d.length === l.sets.length && change(l)) || blocks(d.length, l ? l.sets.length : ex.sets)}</span>`;
}
const started = ex => { const l = current(ex.id); return !!l && done(l).length > 0; };

function stepper(i, f, label) {
  return `<div class="step">
    <button data-a="step" data-f="${f}" data-i="${i}" data-d="-1" aria-label="Meno ${label}, serie ${i + 1}">${MINUS}</button>
    <input data-f="${f}" data-i="${i}" inputmode="${f === 'kg' ? 'decimal' : 'numeric'}" autocomplete="off" maxlength="6" placeholder="–" aria-label="${label}, serie ${i + 1}">
    <button data-a="step" data-f="${f}" data-i="${i}" data-d="1" aria-label="Più ${label}, serie ${i + 1}">${PLUS}</button>
  </div>`;
}
function editor(l, actions, intro = '', size = '') {
  return `<div class="fold"><div class="editor" data-entry="${l.id}">${intro}
    <div class="set cols" aria-hidden="true"><span></span><span>kg</span><span>rip.</span><span></span></div>
    ${l.sets.map((_, i) => `<div class="set" data-i="${i}"><span class="n">${i + 1}</span>${stepper(i, 'kg', 'Chili')}${stepper(i, 'reps', 'Ripetizioni')}
      <button class="check" data-a="check" data-i="${i}" aria-label="Serie ${i + 1} fatta">${CHECK}</button></div>`).join('')}${size}
    <div class="actions">${actions}</div></div></div>`;
}
// Aggiorna i valori senza ricreare i campi, così tastiera e tocchi non si interrompono.
function sync(skip) {
  $$('.editor').forEach(el => {
    const l = entry(el.dataset.entry);
    // Numero di serie cambiato altrove: questo riquadro sta per essere ricreato.
    if (!l || $$('.set[data-i]', el).length !== l.sets.length) return;
    // Le serie fatte sono bloccate, anche nello storico: per correggerle si toglie la spunta.
    $$('.set[data-i]', el).forEach(x => x.classList.toggle('locked', l.sets[x.dataset.i].done));
    $$('input', el).forEach(x => {
      if (x !== skip) x.value = num(l.sets[x.dataset.i][x.dataset.f]);
      x.readOnly = l.sets[x.dataset.i].done;
    });
    const tip = $('.try', el), kg = tip && suggestion(l);
    if (tip) {
      tip.hidden = !kg;
      if (kg) tip.textContent = `Prova ${kg.every(k => k === kg[0]) ? num(kg[0]) : '+' + num(kgStep(l.ex))} kg`;
    }
    $$('.check', el).forEach(x => x.setAttribute('aria-pressed', !!l.sets[x.dataset.i].done));
  });
  $$('#list .ex[data-ex]').forEach(el => {
    const ex = exercise(el.dataset.ex);
    el.classList.toggle('started', started(ex));
    $('.ex-head', el).innerHTML = head(ex);
  });
  const bar = $('#bar'), busy = active();
  if (bar.hidden === busy) {
    bar.hidden = !busy;
    if (busy) move($('div', bar), [{ opacity: 0, translate: '0 40px' }, { opacity: 1, translate: '0 0' }], 260);
  }
  $$('[data-a="past"]').forEach(el => { const l = entry(el.dataset.id); if (l) el.innerHTML = pastHead(l); });
  tick();
}
// Durata dell'allenamento: si calcola dall'ora di avvio, quindi resta giusta anche ad app chiusa o a timer nascosto.
let ticking;
function tick() {
  clearTimeout(ticking);
  const el = $('#clock'), ms = Math.max(0, Date.now() - db.today.t);
  el.hidden = !active() || prefs.clock === 'hide';
  if (el.hidden || document.hidden) return;
  const s = Math.floor(ms / 1000), two = n => String(n).padStart(2, '0'), h = Math.floor(s / 3600);
  el.textContent = `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`;
  ticking = setTimeout(tick, 1000 - ms % 1000);
}
const sizer = l => `<div class="size"><div class="step">
    <button data-a="size" data-d="-1" aria-label="Togli l’ultima serie" ${l.sets.length === 1 ? 'disabled' : ''}>${MINUS}</button>
    <output>${l.sets.length} serie</output>
    <button data-a="size" data-d="1" aria-label="Aggiungi una serie" ${l.sets.length >= 10 ? 'disabled' : ''}>${PLUS}</button></div></div>`;
function render() {
  try { localStorage.setItem(OPEN_KEY, open || ''); } catch {}
  $('h1 span').textContent = active() ? 'Oggi' : 'Tracker';
  $('#date').textContent = new Date().toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
  const list = today();
  const body = ex => {
    const l = start(ex);
    return editor(l, `<button class="link" data-a="history">Storico</button><button class="link" data-a="edit">Modifica</button><button class="link" data-a="off">Togli</button>`,
      `${ex.note ? `<p class="memo">${esc(ex.note)}</p>` : ''}<button class="link try" data-a="try" hidden></button>`, sizer(l));
  };
  const card = ex => `<section class="ex" data-ex="${ex.id}">
      <button class="ex-head" data-a="toggle" aria-expanded="${open === ex.id}"></button>${open === ex.id ? body(ex) : ''}</section>`;
  // Ultima volta in cui ogni gruppo è stato allenato
  const last = {};
  for (const l of db.log) if (done(l).length) { const g = exercise(l.ex).group; if (!last[g] || l.t > last[g].t) last[g] = l; }
  const block = g => {
    const here = list.filter(ex => ex.group === g);
    if (!g && !here.length && !db.ex.some(ex => !ex.group)) return '';
    const when = here.length || !last[g] ? '' : isNow(last[g]) ? 'fatto oggi' : `ultima volta ${date(last[g].t)}`;
    return `<section class="group" aria-label="${g || 'Altro'}"><div class="group-head"><h2>${g || 'Altro'}</h2><span class="when">${when}</span>
      <button class="link plus" data-a="add" data-g="${g || ''}" aria-label="Aggiungi esercizio: ${g || 'Altro'}">${PLUS}</button></div>${here.map(card).join('')}</section>`;
  };
  const remind = !active() && backupDue() ? `<section class="remind" aria-label="Promemoria"><p>${db.backup ? `L’ultima copia dei dati è del ${date(db.backup)}.` : 'Non hai ancora salvato una copia dei dati.'}</p>
    <button class="link" data-a="export">Salva una copia</button><button class="link" data-a="later">Più tardi</button></section>` : '';
  const damaged = lost ? `<section class="remind" aria-label="Dati danneggiati"><p>Alcuni dati salvati erano danneggiati. Qui trovi quelli recuperati, l’originale è da parte. Se manca qualcosa, ripristina una copia da Opzioni.</p>
    <button class="link" data-a="rescue">Salva l’originale</button><button class="link" data-a="dismiss">Ho capito</button></section>` : '';
  if (!active()) {
    $('#list').innerHTML = `${damaged}${remind}<div class="start"><button class="primary" data-a="begin">Avvia allenamento</button><button class="secondary" data-a="progress">Storico</button></div>`;
    return sync();
  }
  const again = list.length ? [] : recent();
  const repeat = again.length ? `<section class="group again" aria-label="Ripeti un allenamento"><div class="group-head"><h2>Ripeti</h2></div>${again.map(s => `<div class="ex started">
    <button class="ex-head" data-a="repeat" data-ids="${s.ids}"><span class="name">${date(s.t, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
    <span class="when">${s.ids.length} ${s.ids.length === 1 ? 'esercizio' : 'esercizi'}</span><span class="sub">${esc(s.ids.map(i => exercise(i).name).join(', '))}</span></button></div>`).join('')}</section>` : '';
  $('#list').innerHTML = damaged + repeat + (repeat || list.length ? '' : '<p class="empty">Tocca + per scegliere gli esercizi di oggi.</p>') + [...GROUPS, null].map(block).join('');
  sync();
}

/* Pagine */
function show(title, html, cls = '') {
  hideToast();
  page.className = cls;
  redraw = null;
  page.innerHTML = `<div class="top"><h2 id="page-title">${esc(title)}</h2><button class="link" data-a="close">${back ? 'Indietro' : 'Chiudi'}</button></div>${html}`;
  if (!page.open) page.showModal();
  page.scrollTop = 0;
}
function leave() {
  if (page.open) page.close();
  else if (!page.innerHTML) return;
  page.innerHTML = '';
  const tell = tidy();
  openPast = resumeTo = back = redraw = null;
  if (dayOver()) clearDay();
  save(); render(); tell();
}
const counter = (name, label, value, one) => `<div class="field"><span>${label}</span><div class="step">
    <button type="button" data-a="count" data-d="-1" aria-label="Una ${one} in meno">${MINUS}</button>
    <output name="${name}">${value}</output>
    <button type="button" data-a="count" data-d="1" aria-label="Una ${one} in più">${PLUS}</button></div></div>`;
const nameField = value => `<label class="field"><span>Nome</span><input name="name" maxlength="60" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" value="${esc(value)}"></label>`;

// Scelta dell'esercizio per un gruppo: quelli già fatti, dal più recente, oppure uno nuovo.
function pick(group) {
  const used = ex => (past(ex.id)[0] || { t: 0 }).t;
  const list = db.ex.filter(ex => ex.group === group && !db.today.ids.includes(ex.id)).sort((a, b) => used(b) - used(a));
  const create = `<form class="body" data-new="${group || ''}" ${list.length ? 'hidden' : ''}>${nameField('')}
      <button class="primary">Aggiungi</button><p class="note" role="status"></p></form>`;
  show(group || 'Altro', list.length ? `<div class="rows"><button class="secondary" data-a="fresh">Nuovo esercizio</button></div>${create}
    <div class="rows">${list.map(ex => {
      const l = past(ex.id)[0];
      return `<section class="ex pick"><button class="ex-head" data-a="use" data-ex="${ex.id}">
        <span class="name">${esc(ex.name)}</span><span class="sub">${l ? lastTime(l) : 'Mai fatto'}</span></button>
        <button class="link" data-a="peek" data-ex="${ex.id}" aria-label="Storico: ${esc(ex.name)}">Storico</button></section>`;
    }).join('')}</div>` : create, 'hist');
  redraw = () => pick(group);
  if (!list.length) $('input', page).focus();
}
function place(ex) {
  if (dayOver()) clearDay();
  if (!active()) db.today.t = Date.now();
  if (!db.today.ids.includes(ex.id)) db.today.ids.push(ex.id);
  open = ex.id;
  leave();
  const card = $(`#list [data-ex="${ex.id}"]`);
  card.scrollIntoView({ block: 'nearest' });
  unfold($('.fold', card));
}
// Riepilogo: i dati sono già salvati, qui si possono solo rileggere o riaprire.
function summary(ids, t) {
  const list = ids.map(entry).filter(l => l && done(l).length);
  if (!list.length) return leave();
  const sets = list.reduce((n, l) => n + done(l).length, 0), time = db.times.find(x => x.t === t);
  show('Allenamento finito', `<p class="lead">${list.length} ${list.length === 1 ? 'esercizio' : 'esercizi'}, ${sets} serie${time ? ` in ${lasting(time.end - time.t)}` : ''}. È tutto salvato nello storico.</p>
    <div class="rows">${list.map(l => `<section class="ex started"><div class="ex-head"><span class="name">${esc(exercise(l.ex).name)}</span>
      <span class="state">${change(l) || '<span class="chip">Prima volta</span>'}</span><span class="sub">${describe(done(l))}</span></div></section>`).join('')}</div>
    <div class="rows after"><button class="secondary" data-a="progress" data-ids="${ids}" data-t="${t}">Storico</button><button class="secondary" data-a="resume">Riprendi allenamento</button></div>`, 'hist');
  $$('.chip', page).forEach((c, i) => pop(c, 120 + i * 35));
}
function form(ex) {
  show('Modifica esercizio', `<form class="body" data-ex="${ex.id}">
    ${nameField(ex.name)}
    <label class="field"><span>Gruppo</span><select name="group">${ex.group ? '' : '<option value="">Scegli</option>'}${GROUPS.map(g => `<option ${g === ex.group ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    ${counter('goal', 'Obiettivo ripetizioni', ex.goal || '–', 'ripetizione')}
    <p class="help">Se raggiungi l’obiettivo in tutte le serie, la volta dopo l’app ti propone ${num(KG_STEP)} kg in più, o ${num(KG_STEP_DUMBBELL)} kg con i manubri.</p>
    <label class="field"><span>Nota</span><input name="note" maxlength="120" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="Es. panca al 3° foro" value="${esc(ex.note || '')}"></label>
    <button class="primary">Salva</button>
    <button type="button" class="link danger" data-a="remove">Elimina esercizio e storico</button>
    <p class="note" role="status"></p></form>`);
}
function pastHead(l) {
  const d = done(l);
  return `<span class="name">${date(l.t, { weekday: 'short', day: 'numeric', month: 'short' })}</span><span class="state">${d.length ? change(l) : ''}</span>
    <span class="sub">${d.length ? describe(d) : 'Nessuna serie'}</span>`;
}
// Andamento del peso massimo, o delle ripetizioni totali se l'esercizio è a corpo libero.
function chart(ex) {
  const all = past(ex.id).reverse(), free = !all.some(l => top(done(l))), unit = free ? 'rip.' : 'kg';
  const pts = all.map(l => ({ t: l.t, kg: free ? done(l).reduce((n, s) => n + s.reps, 0) : top(done(l)) }));
  if (pts.length < 2) return { html: '', wire() {} };
  const W = 340, H = 130, L = 8, R = 46, T = 14, B = 12;
  const lo = Math.min(...pts.map(p => p.kg)), hi = Math.max(...pts.map(p => p.kg)), t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = p => L + (p.t - t0) / (t1 - t0 || 1) * (W - L - R), y = kg => hi === lo ? H / 2 : T + (hi - kg) / (hi - lo) * (H - T - B);
  const grid = [...new Set([hi, lo])].map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${W - R + 10}" y="${y(v) + 4}">${num(v)}</text>`).join('');
  const html = `<figure class="chart"><figcaption><b></b> <span></span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${free ? 'Ripetizioni totali' : 'Peso massimo'}: da ${num(pts[0].kg)} ${unit} il ${date(t0)} a ${num(pts[pts.length - 1].kg)} ${unit} il ${date(t1)}">
    ${grid}<polyline points="${pts.map(p => `${x(p).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ')}"/><line class="cursor" y1="${T - 8}" y2="${H - 4}"/><circle r="5.5"/></svg>
    <div class="ends" aria-hidden="true"><span>${date(t0)}</span><span>${date(t1)}</span></div></figure>`;
  function wire(root = page) {
    const svg = $('.chart svg', root), line = $('.cursor', svg), dot = $('circle', svg);
    let at;
    const go = i => {
      at = Math.max(0, Math.min(pts.length - 1, i));
      const p = pts[at];
      line.setAttribute('x1', x(p)); line.setAttribute('x2', x(p));
      line.style.opacity = at === pts.length - 1 ? 0 : 1;
      dot.setAttribute('cx', x(p)); dot.setAttribute('cy', y(p.kg));
      $('.chart b', root).textContent = `${num(p.kg)} ${unit}`;
      $('.chart figcaption span', root).textContent = date(p.t);
    };
    const near = e => {
      const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * W;
      go(pts.reduce((b, p, i) => Math.abs(x(p) - px) < Math.abs(x(pts[b]) - px) ? i : b, 0));
    };
    svg.addEventListener('pointerdown', near);
    svg.addEventListener('pointermove', near);
    svg.addEventListener('pointerleave', () => go(pts.length - 1));
    svg.addEventListener('keydown', e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); go(at + d); } });
    go(pts.length - 1);
  }
  return { html, wire };
}
// Tutti gli esercizi già fatti, per gruppo: carico attuale e differenza dalla prima volta.
function progress(from = null) {
  const row = ex => {
    const all = past(ex.id), first = all[all.length - 1], kg = top(done(all[0])), gain = kg - top(done(first));
    return `<section class="ex started"><button class="ex-head" data-a="trace" data-ex="${ex.id}" aria-expanded="false"><span class="name">${esc(ex.name)}</span>
      <span class="load">${kg ? num(kg) + ' kg' : ''}</span>
      <span class="sub">${all.length === 1 ? `1 allenamento, ${date(first.t)}` : `${all.length} allenamenti dal ${date(first.t)}`}</span>
      <span class="state">${gain ? `<span class="chip ${gain > 0 ? 'up' : ''}">${gain > 0 ? '+' : '−'}${num(Math.abs(gain))} kg</span>` : ''}</span></button></section>`;
  };
  const html = [...GROUPS, null].map(g => {
    const list = db.ex.filter(ex => ex.group === g && past(ex.id).length);
    return list.length ? `<section class="rows" aria-label="${g || 'Altro'}"><div class="group-head"><h2>${g || 'Altro'}</h2></div>${list.map(row).join('')}</section>` : '';
  }).join('');
  // Tempo in palestra: media e ultima durata
  const all = [...db.times].sort((a, b) => b.t - a.t), long = x => x.end - x.t;
  const time = all.length ? `<section class="rows" aria-label="Tempo in palestra"><div class="ex started"><div class="ex-head"><span class="name">Tempo in palestra</span>
    <span class="load">${lasting(all.reduce((n, x) => n + long(x), 0) / all.length)}</span>
    <span class="sub">${all.length === 1 ? `1 allenamento, ${date(all[0].t)}` : `Media di ${all.length} allenamenti, ultimo ${lasting(long(all[0]))}`}</span></div></div></section>` : '';
  back = from;
  show('Storico', html || time ? `<div class="groups">${time}${html}</div>` : '<p class="lead">Qui trovi i progressi di ogni esercizio dopo la prima serie segnata.</p>');
  redraw = () => progress(from);
}
const isoDay = t => new Date(t).toLocaleDateString('sv-SE');
function history(ex) {
  const rows = past(ex.id), extra = openPast && !rows.some(l => l.id === openPast) && entry(openPast);
  if (extra) rows.push(extra);
  rows.sort((a, b) => b.t - a.t);
  const plot = chart(ex);
  show(ex.name, `${plot.html}<div class="rows"><button class="secondary" data-a="edit" data-ex="${ex.id}">Modifica esercizio</button></div><div class="rows">${rows.length ? rows.map(l => `<section class="ex started"><button class="ex-head" data-a="past" data-id="${l.id}" data-ex="${ex.id}" aria-expanded="${openPast === l.id}"></button>
      ${openPast === l.id ? editor(l, `<button class="link danger" data-a="drop" data-id="${l.id}" data-ex="${ex.id}">Elimina voce</button>`, '', sizer(l)) : ''}</section>`).join('') : `<p class="empty">Qui trovi i carichi dopo la prima serie segnata.</p>`}</div>
    <form class="body late" data-past="${ex.id}"><label class="field"><span>Hai dimenticato di segnare un allenamento?</span>
      <input type="date" name="date" max="${isoDay(Date.now() - 864e5)}" aria-label="Data dell’allenamento"></label>
      <button class="secondary">Aggiungi allenamento</button><p class="note" role="status"></p></form>`, 'hist');
  redraw = () => history(exercise(ex.id));
  plot.wire();
  sync();
}
function addPast(form) {
  const ex = exercise(form.dataset.past), v = form.elements.date.value, t = new Date(`${v}T12:00`).getTime();
  if (!v || isNaN(t) || v >= isoDay(Date.now()) || v < '2000') return note('Scegli un giorno passato.');
  pastSnap = snap();
  const same = past(ex.id).find(l => isoDay(l.t) === v);
  openPast = (same || create(ex, t, past(ex.id).find(l => l.t < t) || past(ex.id)[0])).id;
  save(); history(ex);
  $('.editor', page).closest('.ex').scrollIntoView({ block: 'center' });
  toast(same ? 'Questo giorno è già segnato.' : 'Spunta le serie che hai fatto.');
}
const choice = (key, label, options) => `<h3>${label}</h3><div class="seg" role="group" aria-label="${label}">${options.map(([value, text]) =>
  `<button data-a="pref" data-key="${key}" data-value="${value}" aria-pressed="${prefs[key] === value}">${text}</button>`).join('')}</div>`;
function options() {
  show('Opzioni', `<div class="body">
    <h3>Copia dei dati</h3>
    <p>I dati sono solo su questo telefono. Se rimuovi l’app dalla schermata Home li perdi: salva ogni tanto una copia in File o iCloud Drive.</p>
    <button class="primary" data-a="export">Salva una copia</button>
    <button class="secondary" data-a="import">Ripristina una copia</button>
    ${localStorage.getItem(KEY + '-prima') ? '<button class="secondary" data-a="rollback">Torna a prima del ripristino</button>' : ''}
    <input type="file" id="file" accept=".json,application/json" hidden>
    <p class="note" role="status">${db.backup ? `Ultima copia: ${date(db.backup)}` : 'Nessuna copia salvata'}</p>
    ${choice('theme', 'Tema', [['light', 'Chiaro'], ['dark', 'Scuro'], ['auto', 'Automatico']])}
    ${choice('clock', 'Timer dell’allenamento', [['show', 'Mostra'], ['hide', 'Nascondi']])}
    <p class="note">Anche nascosto, il tempo viene registrato.</p></div>`);
}
const note = t => { const n = $('.note', page); if (n) n.textContent = t; };

const report = t => page.open ? note(t) : toast(t);
async function send(text, label) {
  const name = `${label}-${isoDay(Date.now())}.json`, file = new File([text], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia('(pointer: coarse)').matches) return navigator.share({ files: [file] });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
async function exportData() {
  const now = Date.now();
  try {
    await send(JSON.stringify({ ...db, backup: now }), 'gymtracker'); // la copia porta con sé la propria data
    db.backup = now;
    save();
    report(`Ultima copia: ${date(db.backup)}`);
  } catch (e) {
    report(e.name === 'AbortError' ? 'Copia non salvata' : 'Copia non riuscita. Riprova.');
  }
  if (!page.open) render(); // il promemoria sparisce appena la copia è fatta
}
async function importData(file) {
  const d = file.size < 2e7 ? read(await file.text()) : null;
  if (!d) return note('Questo file non è una copia valida di GYMTRACKER. I tuoi dati non sono cambiati.');
  const n = d.log.filter(l => done(l).length).length;
  if (!confirm(`Sostituire i dati attuali? La copia contiene ${n} voci di storico.`)) return;
  replaceAll(d, 'Copia ripristinata');
}
// I dati sostituiti restano da parte, così si può tornare indietro anche dopo.
function replaceAll(d, text) {
  const was = snap();
  try { localStorage.setItem(KEY + '-prima', was.data); }
  catch { return note('Spazio insufficiente per conservare i dati attuali. Ripristino annullato.'); }
  db = d; open = openPast = null;
  leave();
  toast(text, was);
}

/* Azioni */
const actions = {
  toggle(b) {
    const { ex: id } = b.closest('.ex').dataset, old = open, box = $(`#list [data-ex="${old}"] .fold:not([inert])`), height = box ? box.offsetHeight : 0;
    open = old === id ? null : id;
    render();
    fold(box, height, $(`#list [data-ex="${old}"]`));
    if (open) unfold($(`#list [data-ex="${id}"] .fold`));
    $(`#list [data-ex="${id}"] .ex-head`).focus({ preventScroll: true });
  },
  step(b) {
    const l = entry(b.closest('.editor').dataset.entry), { f, i, d } = b.dataset, old = l.sets[i][f];
    if (b.closest('.locked')) return;
    const value = f === 'reps' ? (old == null ? FIRST_REPS : old + +d) : (old || 0) + d * kgStep(l.ex);
    setValue(l, +i, f, Math.min(999, Math.max(f === 'reps' ? 1 : 0, value)), old);
    if (document.activeElement === $(`input[data-f="${f}"][data-i="${i}"]`, b.closest('.editor'))) before = l.sets[i][f];
    save(); sync(); changedPast(b);
  },
  check(b) {
    const el = b.closest('.editor'), l = entry(el.dataset.entry), i = +b.dataset.i, s = l.sets[i];
    if (document.activeElement.matches('.editor input')) document.activeElement.blur();
    const missing = s.done ? null : s.kg === null ? 'kg' : !s.reps ? 'reps' : null;
    if (missing) {
      $(`input[data-f="${missing}"][data-i="${i}"]`, el).focus();
      return toast(missing === 'kg' ? 'Scrivi il peso, oppure 0 se è a corpo libero.' : 'Scrivi le ripetizioni.');
    }
    s.done = !s.done;
    if (s.done && el.closest('#list')) db.today.last = Date.now();
    save(); sync();
    if (!s.done) { if (el.closest('#page')) toast('Correggi, poi rispunta la serie.', pastSnap); return; }
    changedPast(b);
    celebrate(b, l);
  },
  add(b) { pick(b.dataset.g || null); },
  use(b) { place(exercise(b.dataset.ex)); },
  fresh(b) {
    const f = $('form', page);
    b.parentNode.remove();
    f.hidden = false;
    move(f, [{ opacity: 0, translate: '0 -10px' }, { opacity: 1, translate: '0 0' }], 200);
    $('input', f).focus();
  },
  size(b) {
    const l = entry(b.closest('.editor').dataset.entry), d = +b.dataset.d, last = l.sets[l.sets.length - 1], old = !!b.closest('#page'), y = page.scrollTop;
    if (d < 0 && last.done) return toast('L’ultima serie è già fatta: togli prima la spunta.');
    if (d > 0) l.sets.push({ kg: last.kg, reps: last.reps, done: false }); else l.sets.pop();
    if (!old) exercise(l.ex).sets = l.sets.length; // correggere il passato non cambia le serie delle prossime volte
    save();
    if (old) { history(exercise(l.ex)); page.scrollTop = y; toast('Voce modificata', pastSnap); } else render();
    const root = old ? page : $('#list');
    if (d > 0) move($$('.set[data-i]', root).pop(), [{ opacity: 0, translate: '0 -10px' }, { opacity: 1, translate: '0 0' }], 180);
    const same = $(`[data-a="size"][data-d="${d}"]`, root);
    if (!same.disabled) same.focus({ preventScroll: true });
  },
  off(b) {
    const ex = exercise(b.closest('.ex').dataset.ex), was = snap(), kept = started(ex);
    db.today.ids = db.today.ids.filter(id => id !== ex.id);
    open = null;
    prune(); save(); render();
    toast(kept ? `${ex.name} tolto. Le serie fatte restano nello storico.` : `${ex.name} tolto`, was);
  },
  begin() {
    db.today = { t: Date.now(), last: null, ids: [] };
    open = null;
    save(); render();
    scrollTo(0, 0);
    move($('#list'), [{ opacity: 0, translate: '0 16px' }, { opacity: 1, translate: '0 0' }], 240);
  },
  finish() {
    const list = db.log.filter(l => isNow(l) && done(l).length), was = snap(); // anche gli esercizi tolti dopo averli fatti
    const { t } = db.today, last = lastSet(), now = Date.now(), worked = last && list.length;
    // Oltre un'ora dall'ultima serie vuol dire "Fine" premuto in ritardo: il tempo si ferma a quella serie.
    clearDay(!worked ? null : now - last > HOUR ? last : now); save(); render();
    scrollTo(0, 0);
    if (!worked) return toast('Allenamento chiuso senza serie.', was);
    summary(list.map(l => l.id), t);
    resumeTo = was;
  },
  resume() {
    const u = resumeTo;
    if (!u) return;
    // Si riprendono solo gli esercizi scelti: le correzioni fatte intanto nello storico restano.
    const was = JSON.parse(u.data);
    db.today = { ...was.today, ids: was.today.ids.filter(exercise) };
    db.times = db.times.filter(x => x.t !== was.today.t);
    db.log.push(...was.log.filter(l => !done(l).length && !entry(l.id) && exercise(l.ex)));
    leave();
    open = exercise(u.open) ? u.open : null;
    render();
  },
  edit(b) { form(exercise(b.closest('[data-ex]').dataset.ex)); },
  history(b) { openPast = null; history(exercise(b.closest('.ex').dataset.ex)); },
  past(b) {
    const y = page.scrollTop, tell = tidy();
    openPast = openPast === b.dataset.id ? null : b.dataset.id;
    pastSnap = snap();
    save(); history(exercise(b.dataset.ex));
    page.scrollTop = y;
    unfold($('.fold', page));
    tell();
  },
  drop(b) {
    const was = snap();
    db.log = db.log.filter(l => l.id !== b.dataset.id);
    openPast = null; save(); history(exercise(b.dataset.ex));
    toast('Voce eliminata', was);
  },
  count(b) {
    const o = $('output', b.closest('.step')), n = parseInt(o.value, 10), d = +b.dataset.d;
    o.value = isNaN(n) ? (d > 0 ? FIRST_REPS : '–') : n + d < 1 ? '–' : Math.min(99, n + d);
  },
  try(b) {
    const l = entry(b.closest('.editor').dataset.entry), kg = suggestion(l);
    if (kg) l.sets.forEach((s, i) => { s.kg = kg[i]; });
    save(); sync();
    $$('input[data-f="kg"]', b.closest('.editor')).forEach((x, i) => move(x, [{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], 280, OUT, i * 50));
  },
  remove(b) {
    const ex = exercise(b.closest('form').dataset.ex);
    if (!confirm(`Eliminare ${ex.name} con tutto il suo storico?`)) return;
    const was = snap();
    db.today.ids = db.today.ids.filter(id => id !== ex.id);
    db.ex = db.ex.filter(e => e !== ex);
    db.log = db.log.filter(l => l.ex !== ex.id);
    open = null; leave();
    toast(`${ex.name} eliminato`, was);
  },
  undo() {
    const u = undoTo;
    if (!u) return;
    db = JSON.parse(u.data); open = u.open;
    undoTo = null;
    save(); render();
    if (page.open && redraw) redraw();
    toast('Annullato');
  },
  repeat(b) {
    const was = snap(), ids = b.dataset.ids.split(',').filter(exercise);
    if (!active()) db.today.t = Date.now();
    db.today.ids = ids;
    open = null;
    save(); render();
    scrollTo(0, 0);
    toast(ids.length === 1 ? '1 esercizio aggiunto' : `${ids.length} esercizi aggiunti`, was);
  },
  peek(b) {
    const ex = exercise(b.dataset.ex);
    back = () => pick(ex.group);
    openPast = null;
    history(ex);
  },
  progress(b) { const { ids, t } = b.dataset; progress(ids ? () => summary(ids.split(','), +t) : null); },
  // Nello Storico ogni esercizio si apre sul posto con il suo grafico, uno alla volta.
  trace(b) {
    const card = b.closest('.ex'), old = $('.fold:not([inert])', page), same = card.contains(old);
    if (old) {
      const was = old.closest('.ex'), height = old.offsetHeight;
      $('.ex-head', was).setAttribute('aria-expanded', false);
      old.remove();
      fold(old, height, was);
    }
    if (same) return;
    const plot = chart(exercise(b.dataset.ex));
    card.insertAdjacentHTML('beforeend', `<div class="fold"><div class="trace">${plot.html || '<p>Il grafico compare dal secondo allenamento.</p>'}
      <button class="link" data-a="entries" data-ex="${b.dataset.ex}">Tutti gli allenamenti</button></div></div>`);
    b.setAttribute('aria-expanded', true);
    plot.wire(card.lastElementChild);
    unfold(card.lastElementChild);
  },
  entries(b) {
    const y = page.scrollTop, from = back, { ex: id } = b.dataset;
    back = () => {
      progress(from);
      const head = $(`[data-a="trace"][data-ex="${id}"]`, page);
      if (head) actions.trace(head);
      page.scrollTop = y;
    };
    openPast = null;
    history(exercise(id));
  },
  async rescue() {
    try { await send(lost, 'gymtracker-originale'); } catch (e) { if (e.name !== 'AbortError') toast('File non salvato. Riprova.'); }
  },
  // L'originale resta comunque sul telefono, sotto un altro nome.
  dismiss() {
    localStorage.removeItem(KEY + '-illeggibile');
    try { localStorage.setItem(KEY + '-scartati', lost); } catch {}
    lost = null;
    save(); render();
  },
  later() { db.snooze = Date.now() + WEEK; save(); render(); },
  rollback() {
    const d = read(localStorage.getItem(KEY + '-prima'));
    if (d && confirm('Tornare ai dati che avevi prima dell’ultimo ripristino?')) replaceAll(d, 'Dati precedenti ripristinati');
  },
  pref(b) {
    const { key, value } = b.dataset;
    setPref(key, value);
    $$(`[data-key="${key}"]`, page).forEach(x => x.setAttribute('aria-pressed', x === b));
    tick();
  },
  options,
  close() {
    const go = back;
    if (!go) return leave();
    const tell = tidy();
    back = openPast = null;
    save(); go(); tell();
  },
  export: exportData, import() { $('#file').click(); },
};

// Se l'app è rimasta aperta da un allenamento passato, riparte da oggi invece di modificare quello vecchio.
function refresh() { if (dayOver()) clearDay(); prune(); save(); render(); }
function expired(el) {
  if (!el.closest('#list, #bar') || !dayOver()) return false;
  refresh();
  return true;
}
// Con la tastiera ancora aperta "change" non è partito: il valore scritto va passato alle altre serie prima dell'azione.
function commit() {
  const x = document.activeElement;
  if (!x || !x.matches('.editor input') || x.readOnly) return;
  const l = entry(x.closest('.editor').dataset.entry);
  if (l && l.sets[x.dataset.i][x.dataset.f] !== before) x.dispatchEvent(new Event('change', { bubbles: true }));
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (e.target.closest('.locked .step')) return toast('Togli la spunta per correggere la serie.');
  if (b && !expired(b)) { commit(); actions[b.dataset.a](b); }
});
document.addEventListener('focusin', e => {
  if (!e.target.matches('.editor input') || expired(e.target) || e.target.readOnly) return;
  const { i, f } = e.target.dataset;
  before = entry(e.target.closest('.editor').dataset.entry).sets[i][f];
  e.target.select();
});
document.addEventListener('input', e => {
  if (!e.target.matches('.editor input')) return;
  const { i, f } = e.target.dataset, l = entry(e.target.closest('.editor').dataset.entry);
  l.sets[i][f] = parse(e.target.value, f);
  save(); sync(e.target); changedPast(e.target);
});
document.addEventListener('change', e => {
  if (e.target.id === 'file') { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; return; }
  if (!e.target.matches('.editor input')) return;
  const { i, f } = e.target.dataset, l = entry(e.target.closest('.editor').dataset.entry);
  setValue(l, +i, f, parse(e.target.value, f), before);
  before = l.sets[i][f];
  save(); sync(); changedPast(e.target);
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.editor input')) e.target.blur(); });
document.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.dataset.past) return addPast(e.target);
  const was = snap();
  const f = e.target.elements, name = f.name.value.trim().replace(/\s+/g, ' '), { ex: id } = e.target.dataset;
  const twin = db.ex.find(x => x.id !== id && x.name.toLowerCase() === name.toLowerCase());
  if (!name) { note('Scrivi il nome dell’esercizio.'); return f.name.focus(); }
  if (!id) {
    // Stesso nome nello stesso gruppo: riprende l'esercizio che c'è già, con i suoi carichi.
    const group = e.target.dataset.new || null;
    let ex = db.ex.find(x => x.group === group && x.name.toLowerCase() === name.toLowerCase());
    if (!ex && twin) return note(`${twin.name} c’è già in ${twin.group || 'Altro'}: aggiungilo da lì o scegli un altro nome.`);
    if (ex && db.today.ids.includes(ex.id)) return note(`${ex.name} è già nell’allenamento di oggi.`);
    if (!ex) db.ex.push(ex = { id: uid(), name, group, sets: 3, goal: null, note: '' });
    return place(ex);
  }
  const ex = exercise(id);
  if (twin && name.toLowerCase() !== ex.name.toLowerCase()) return note(`${twin.name} c’è già in ${twin.group || 'Altro'}. Scegli un altro nome.`);
  Object.assign(ex, { name, group: f.group.value || null, goal: parseInt(f.goal.value, 10) || null, note: f.note.value.trim() });
  save(); leave();
  toast('Modifiche salvate', was);
});
// Chiusura con Esc. L'evento arriva in ritardo: se intanto è aperta un'altra pagina, va ignorato.
page.addEventListener('close', () => { if (!page.open) leave(); });

// Riaperta in un altro giorno: riparte dall'allenamento giusto.
let seen = new Date().toDateString();
document.addEventListener('visibilitychange', () => {
  const now = new Date().toDateString();
  tick();
  if (document.hidden || (now === seen && !dayOver())) return;
  seen = now;
  if (page.open) return;
  refresh();
});

open = db.today.ids.find(id => id === localStorage.getItem(OPEN_KEY)) || null;
if (dayOver()) clearDay();
prune();
render();
if (open) $(`#list [data-ex="${open}"]`).scrollIntoView({ block: 'nearest' });
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

// Un'altra scheda ha salvato: qui si ricaricano i dati, così nessuna delle due sovrascrive l'altra.
addEventListener('storage', e => {
  const d = e.key === KEY && e.newValue ? read(e.newValue) : null;
  if (!d) return;
  db = d;
  hideToast();
  if (page.open) page.close();
  page.innerHTML = ''; openPast = resumeTo = back = redraw = null;
  if (!exercise(open)) open = null;
  render();
});

// Versione nuova scaricata: si ricarica da sola, ma solo se non stai già usando l'app.
if ('serviceWorker' in navigator) {
  let used = false;
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { used = true; }, { once: true });
  const updating = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating && !used) location.reload(); });
  navigator.serviceWorker.register('sw.js').then(reg =>
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }));
}
