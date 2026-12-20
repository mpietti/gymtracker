/* Dati
   ex:   [{ id, name, group, sets, goal, note }]    tutti gli esercizi usati (goal = ripetizioni obiettivo)
   days: [[id, …], [id, …], [id, …]]                quali esercizi ci sono in ogni giorno
   log:  [{ id, ex, day, t, sets: [{kg, reps, done}] }] una voce per esercizio e allenamento
   Lo storico segue l'esercizio: toglierlo o cambiarlo in un giorno non tocca i carichi. */
const KEY = 'carichi';
const KG_STEP = 2.5, KG_STEP_DUMBBELL = 2; // il secondo vale se il nome contiene "manubri" o "manubrio"
const FIRST_REPS = 8;
const MONTH = 30 * 864e5, WEEK = 7 * 864e5;
const SAME_SESSION = 6 * 3600e3; // un allenamento a cavallo della mezzanotte resta uno solo

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const page = $('#page');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = n => n == null ? '' : n.toLocaleString('it-IT', { maximumFractionDigits: 2, useGrouping: false });
const blank = () => ({ v: 2, ex: [], days: [[], [], []], log: [], backup: null });
const GROUPS = ['Petto', 'Schiena', 'Spalle', 'Tricipiti', 'Bicipiti', 'Gambe'];

const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const MINUS = icon('M5 12h14'), PLUS = icon('M5 12h14M12 5v14'), CHECK = icon('M5 12.5l4.5 4.5L19 7.5');

let db = load();
let day = 0;
let open = null;     // esercizio aperto nella lista
let openPast = null; // voce aperta nello storico
let before = null;   // valore del campo prima che l'utente scriva
let pastSnap = null; // dati com'erano quando si è aperta una voce dello storico

/* Archivio */
// Controlla e ricostruisce i dati, tenendo solo i campi conosciuti. Restituisce null se non sono utilizzabili.
function clean(d) {
  const num = (x, min, max) => typeof x === 'number' && x >= min && x <= max;
  const id = x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
  const when = x => num(x, 1, 8e15) ? x : null;
  if (!d || d.v !== 2 || !Array.isArray(d.ex) || !Array.isArray(d.days) || d.days.length !== 3 || !Array.isArray(d.log)) return null;
  if (!d.ex.every(e => e && id(e.id) && typeof e.name === 'string' && e.name.trim() && Number.isInteger(e.sets) && num(e.sets, 1, 10))) return null;
  if (!d.log.every(l => l && id(l.id) && id(l.ex) && when(l.t) && Array.isArray(l.sets) && l.sets.length && l.sets.length <= 20
    && l.sets.every(x => x && (x.kg === null || num(x.kg, 0, 999)) && (x.reps === null || num(x.reps, 0, 999))))) return null;
  if (!d.days.every(x => Array.isArray(x) && x.every(id))) return null;
  const ids = new Set(d.ex.map(e => e.id));
  if (ids.size !== d.ex.length || new Set(d.log.map(l => l.id)).size !== d.log.length) return null;
  const days = d.days.map(x => [...new Set(x)].filter(i => ids.has(i)));
  return {
    v: 2,
    ex: d.ex.map(e => ({
      id: e.id, name: e.name.trim().slice(0, 60), group: GROUPS.includes(e.group) ? e.group : null, sets: e.sets,
      goal: Number.isInteger(e.goal) && num(e.goal, 1, 99) ? e.goal : null, note: typeof e.note === 'string' ? e.note.slice(0, 120) : '',
    })),
    days,
    log: d.log.filter(l => ids.has(l.ex)).map(l => ({
      id: l.id, ex: l.ex, t: l.t, day: [0, 1, 2].includes(l.day) ? l.day : Math.max(0, days.findIndex(x => x.includes(l.ex))),
      sets: l.sets.map(x => ({ kg: x.kg, reps: x.reps, done: x.done === true && x.reps >= 1 })),
    })),
    backup: when(d.backup), snooze: when(d.snooze),
  };
}
function read(raw) {
  try { const d = JSON.parse(raw); return clean(d && d.v === 1 ? upgrade(d) : d); } catch { return null; }
}
// Prima versione: esercizi separati per giorno. Quelli con lo stesso nome diventano uno solo, con un unico storico.
function upgrade(d) {
  const out = { ...blank(), backup: d.backup || null }, to = {};
  d.days.forEach((x, i) => x.ex.forEach(e => {
    const name = e.name.trim();
    let same = out.ex.find(o => o.name.toLowerCase() === name.toLowerCase());
    if (!same) out.ex.push(same = { ...e, name, group: /^panca/i.test(name) ? 'Petto' : null });
    to[e.id] = { ex: same.id, day: i };
    if (!out.days[i].includes(same.id)) out.days[i].push(same.id);
  }));
  out.log = d.log.filter(l => to[l.ex]).map(l => ({ ...l, ...to[l.ex] }));
  return out;
}
function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return blank();
  const d = read(raw);
  if (d) {
    if (raw.startsWith('{"v":1,')) localStorage.setItem(KEY + '-v1', raw);
    return d;
  }
  localStorage.setItem(KEY + '-illeggibile', raw);
  return blank();
}
function save() {
  if (undoTo) hideToast(); // dopo un'altra modifica, annullare cancellerebbe anche quella
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch { alert('Dati non salvati: lo spazio sul telefono è pieno. Libera spazio e riprova.'); }
}

/* Avvisi e Annulla */
let undoTo = null, toastTimer;
const snap = () => ({ data: JSON.stringify(db), day, open });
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

/* Timer di recupero: conta da quando spunti una serie, dentro il pulsante del giorno attivo */
let restFrom = 0, restTick;
function showRest() {
  const s = Math.floor((Date.now() - restFrom) / 1000);
  if (restFrom && s >= 600) return rest(0);
  const text = restFrom ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
  $$('#days button').forEach((b, i) => { $('small', b).textContent = i === day ? text : ''; });
}
function rest(from) {
  restFrom = from;
  clearInterval(restTick);
  if (from) restTick = setInterval(showRest, 500);
  showRest();
}

/* Logica */
const entry = id => db.log.find(l => l.id === id);
const exercise = id => db.ex.find(e => e.id === id);
const kgStep = id => /manubri/i.test((exercise(id) || {}).name) ? KG_STEP_DUMBBELL : KG_STEP;
const today = () => db.days[day].map(exercise);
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
  const l = { id: uid(), ex: ex.id, day, t, sets };
  db.log.push(l);
  return l;
}
function prune() { db.log = db.log.filter(l => done(l).length || isNow(l)); }

function pickDay() {
  const last = db.log.filter(l => done(l).length).sort((a, b) => b.t - a.t)[0];
  return !last ? 0 : isNow(last) ? last.day : (last.day + 1) % 3;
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
function editor(l, actions, intro = '') {
  return `<div class="fold"><div class="editor" data-entry="${l.id}">${intro}
    <div class="set cols" aria-hidden="true"><span></span><span>kg</span><span>rip.</span><span></span></div>
    ${l.sets.map((_, i) => `<div class="set" data-i="${i}"><span class="n">${i + 1}</span>${stepper(i, 'kg', 'Chili')}${stepper(i, 'reps', 'Ripetizioni')}
      <button class="check" data-a="check" data-i="${i}" aria-label="Serie ${i + 1} fatta">${CHECK}</button></div>`).join('')}
    <div class="actions">${actions}</div></div></div>`;
}
// Aggiorna i valori senza ricreare i campi, così tastiera e tocchi non si interrompono.
function sync(skip) {
  $$('.editor').forEach(el => {
    const l = entry(el.dataset.entry);
    if (!l) return;
    // Nella lista le serie fatte sono bloccate: per correggerle si toglie la spunta.
    const lock = !!el.closest('#list');
    $$('.set[data-i]', el).forEach(x => x.classList.toggle('locked', lock && l.sets[x.dataset.i].done));
    $$('input', el).forEach(x => {
      if (x !== skip) x.value = num(l.sets[x.dataset.i][x.dataset.f]);
      x.readOnly = lock && l.sets[x.dataset.i].done;
    });
    const tip = $('.try', el), kg = tip && suggestion(l);
    if (tip) {
      tip.hidden = !kg;
      if (kg) tip.textContent = `Prova ${kg.every(k => k === kg[0]) ? num(kg[0]) : '+' + num(kgStep(l.ex))} kg`;
    }
    $$('.check', el).forEach(x => x.setAttribute('aria-pressed', !!l.sets[x.dataset.i].done));
  });
  $$('#list .ex').forEach(el => {
    const ex = exercise(el.dataset.ex);
    el.classList.toggle('started', started(ex));
    $('.ex-head', el).innerHTML = head(ex);
  });
  $$('[data-a="past"]').forEach(el => { const l = entry(el.dataset.id); if (l) el.innerHTML = pastHead(l); });
}
function render() {
  $('#title').innerHTML = `<span>Giorno ${day + 1}</span>`;
  if (!$('#days div')) $('#days').innerHTML = '<div>' + db.days.map((_, i) => `<button data-a="day" data-i="${i}">Giorno ${i + 1}<small aria-hidden="true"></small></button>`).join('') + '</div>';
  $('#days div').style.setProperty('--day', day);
  $$('#days button').forEach((b, i) => b.setAttribute('aria-current', i === day));
  showRest();
  const list = today();
  const card = ex => `<section class="ex" data-ex="${ex.id}">
      <button class="ex-head" data-a="toggle" aria-expanded="${open === ex.id}"></button>
      ${open === ex.id ? editor(start(ex), `<button class="link" data-a="history">Storico</button><button class="link" data-a="swap">Cambia</button><button class="link" data-a="edit">Modifica</button>`,
        `${ex.note ? `<p class="memo">${esc(ex.note)}</p>` : ''}<button class="link try" data-a="try" hidden></button>`) : ''}
    </section>`;
  const block = g => {
    const here = list.filter(ex => ex.group === g);
    if (!g && !here.length) return '';
    return `<section class="group" aria-label="${g || 'Altro'}"><div class="group-head"><h2>${g || 'Altro'}</h2>${g ? `<button class="link plus" data-a="add" data-g="${g}" aria-label="Aggiungi esercizio: ${g}">${PLUS}</button>` : ''}</div>${here.map(card).join('')}</section>`;
  };
  const copy = db.days.map((d, i) => i !== day && d.length
    ? `<button class="link" data-a="copy" data-i="${i}">Copia da Giorno ${i + 1}</button>` : '').join('');
  const remind = backupDue() ? `<section class="remind" aria-label="Promemoria"><p>${db.backup ? `L’ultima copia dei dati è del ${date(db.backup)}.` : 'Non hai ancora salvato una copia dei dati.'}</p>
    <button class="link" data-a="export">Salva una copia</button><button class="link" data-a="later">Più tardi</button></section>` : '';
  $('#list').innerHTML = remind + (list.length ? '' : `<p class="empty">Tocca + per aggiungere un esercizio.</p>${copy ? `<div class="copy">${copy}</div>` : ''}`)
    + [...GROUPS, null].map(block).join('');
  sync();
}

/* Pagine */
function show(title, html, cls = '') {
  hideToast();
  page.className = cls;
  delete page.dataset.hist;
  page.innerHTML = `<div class="top"><h2 id="page-title">${esc(title)}</h2><button class="link" data-a="close">Chiudi</button></div>${html}`;
  if (!page.open) page.showModal();
  page.scrollTop = 0;
}
function leave() {
  if (page.open) page.close();
  else if (!page.innerHTML) return;
  page.innerHTML = '';
  openPast = null;
  prune(); save(); render();
}
const counter = (name, label, value, one) => `<div class="field"><span>${label}</span><div class="step">
    <button type="button" data-a="count" data-d="-1" aria-label="Una ${one} in meno">${MINUS}</button>
    <output name="${name}">${value}</output>
    <button type="button" data-a="count" data-d="1" aria-label="Una ${one} in più">${PLUS}</button></div></div>`;
const nameField = value => `<label class="field"><span>Nome</span><input name="name" maxlength="60" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" value="${esc(value)}"></label>`;

// Aggiunge un esercizio al gruppo oppure, con old, ne prende il posto.
function pick(group, old) {
  const used = ex => (past(ex.id)[0] || { t: 0 }).t;
  const list = db.ex.filter(ex => ex.group === group && !db.days[day].includes(ex.id)).sort((a, b) => used(b) - used(a));
  show(old ? 'Cambia esercizio' : group, `${old ? `<p class="lead">Al posto di ${esc(old.name)}. I suoi carichi restano salvati.</p>` : ''}
    ${list.length ? `<div class="rows">${list.map(ex => {
      const l = past(ex.id)[0], kg = l ? top(done(l)) : 0;
      return `<section class="ex started"><button class="ex-head" data-a="use" data-ex="${ex.id}" data-old="${old ? old.id : ''}">
        <span class="name">${esc(ex.name)}</span><span class="load">${kg ? num(kg) + ' kg' : ''}</span><span class="sub">${l ? lastTime(l) : 'Mai fatto'}</span></button></section>`;
    }).join('')}</div>` : ''}
    <form class="body" data-new="${group || ''}" data-old="${old ? old.id : ''}">
      ${list.length ? '<h3>Nuovo esercizio</h3>' : ''}${nameField('')}${counter('sets', 'Serie', old ? old.sets : 3, 'serie')}
      <button class="primary">${old ? 'Cambia' : 'Aggiungi'}</button><p class="note" role="status"></p></form>`, 'hist');
  if (!list.length) $('input', page).focus();
}
function place(ex, oldId, was = snap()) {
  const ids = db.days[day], i = ids.indexOf(oldId);
  if (i < 0) ids.push(ex.id); else ids[i] = ex.id;
  open = ex.id;
  leave();
  unfold($(`#list [data-ex="${ex.id}"] .fold`));
  if (i >= 0) toast(`${exercise(oldId).name} sostituito`, was);
}
function form(ex) {
  const list = today().filter(e => e.group === ex.group), i = list.indexOf(ex);
  show('Modifica esercizio', `<form class="body" data-ex="${ex.id}">
    ${nameField(ex.name)}
    <label class="field"><span>Gruppo</span><select name="group">${ex.group ? '' : '<option value="">Scegli</option>'}${GROUPS.map(g => `<option ${g === ex.group ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <div class="pair">${counter('sets', 'Serie', ex.sets, 'serie')}${counter('goal', 'Obiettivo rip.', ex.goal || '–', 'ripetizione')}</div>
    <p class="help">Se raggiungi l’obiettivo in tutte le serie, la volta dopo l’app ti propone ${num(KG_STEP)} kg in più, o ${num(KG_STEP_DUMBBELL)} kg con i manubri.</p>
    <label class="field"><span>Nota</span><input name="note" maxlength="120" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="Es. panca al 3° foro" value="${esc(ex.note || '')}"></label>
    <button class="primary">Salva</button>
    ${list.length > 1 ? `<div class="pair"><button type="button" class="secondary" data-a="move" data-d="-1" ${i === 0 ? 'disabled' : ''}>Sposta su</button>
      <button type="button" class="secondary" data-a="move" data-d="1" ${i === list.length - 1 ? 'disabled' : ''}>Sposta giù</button></div>` : ''}
    <button type="button" class="secondary" data-a="takeoff">Togli da Giorno ${day + 1}</button>
    <button type="button" class="link danger" data-a="remove">Elimina esercizio e storico</button>
    <p class="note" role="status"></p></form>`);
}
function pastHead(l) {
  const d = done(l);
  return `<span class="name">${date(l.t, { weekday: 'short', day: 'numeric', month: 'short' })}</span><span class="state">${d.length ? change(l) : ''}</span>
    <span class="sub">${d.length ? describe(d) : 'Nessuna serie'}</span>`;
}
// Andamento del peso massimo. L'elenco sotto riporta gli stessi dati in forma di testo.
function chart(ex) {
  const pts = past(ex.id).map(l => ({ t: l.t, kg: top(done(l)) })).reverse();
  if (pts.length < 3 || !pts.some(p => p.kg)) return { html: '', wire() {} };
  const W = 340, H = 130, L = 8, R = 46, T = 14, B = 12;
  const lo = Math.min(...pts.map(p => p.kg)), hi = Math.max(...pts.map(p => p.kg)), t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = p => L + (p.t - t0) / (t1 - t0) * (W - L - R), y = kg => hi === lo ? H / 2 : T + (hi - kg) / (hi - lo) * (H - T - B);
  const grid = [...new Set([hi, lo])].map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${W - R + 10}" y="${y(v) + 4}">${num(v)}</text>`).join('');
  const html = `<figure class="chart"><figcaption><b></b> <span></span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="Peso massimo: da ${num(pts[0].kg)} kg il ${date(t0)} a ${num(pts[pts.length - 1].kg)} kg il ${date(t1)}">
    ${grid}<polyline points="${pts.map(p => `${x(p).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ')}"/><line class="cursor" y1="${T - 8}" y2="${H - 4}"/><circle r="5.5"/></svg>
    <div class="ends" aria-hidden="true"><span>${date(t0)}</span><span>${date(t1)}</span></div></figure>`;
  function wire() {
    const svg = $('.chart svg', page), line = $('.cursor', svg), dot = $('circle', svg);
    let at;
    const go = i => {
      at = Math.max(0, Math.min(pts.length - 1, i));
      const p = pts[at];
      line.setAttribute('x1', x(p)); line.setAttribute('x2', x(p));
      line.style.opacity = at === pts.length - 1 ? 0 : 1;
      dot.setAttribute('cx', x(p)); dot.setAttribute('cy', y(p.kg));
      $('.chart b', page).textContent = `${num(p.kg)} kg`;
      $('.chart figcaption span', page).textContent = date(p.t);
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
const isoDay = t => new Date(t).toLocaleDateString('sv-SE');
function history(ex) {
  const rows = past(ex.id), extra = openPast && !rows.some(l => l.id === openPast) && entry(openPast);
  if (extra) rows.push(extra);
  rows.sort((a, b) => b.t - a.t);
  const plot = chart(ex);
  show(ex.name, `${plot.html}<div class="rows">${rows.length ? rows.map(l => `<section class="ex started"><button class="ex-head" data-a="past" data-id="${l.id}" data-ex="${ex.id}" aria-expanded="${openPast === l.id}"></button>
      ${openPast === l.id ? editor(l, `<button class="link danger" data-a="drop" data-id="${l.id}" data-ex="${ex.id}">Elimina voce</button>`) : ''}</section>`).join('') : `<p class="empty">Qui trovi i carichi dopo la prima serie segnata.</p>`}</div>
    <form class="body late" data-past="${ex.id}"><label class="field"><span>Hai dimenticato di segnare un allenamento?</span>
      <input type="date" name="date" max="${isoDay(Date.now() - 864e5)}" aria-label="Data dell’allenamento"></label>
      <button class="secondary">Aggiungi allenamento</button><p class="note" role="status"></p></form>`, 'hist');
  page.dataset.hist = ex.id;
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
  `<button data-a="pref" data-key="${key}" data-value="${value}" aria-pressed="${String(prefs[key]) === value}">${text}</button>`).join('')}</div>`;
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
    ${choice('timer', 'Timer di recupero', [['true', 'Attivo'], ['false', 'Spento']])}</div>`);
}
const note = t => { const n = $('.note', page); if (n) n.textContent = t; };

const report = t => page.open ? note(t) : toast(t);
async function exportData() {
  const name = `gymtracker-${new Date().toLocaleDateString('sv-SE')}.json`;
  const file = new File([JSON.stringify(db)], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ files: [file] });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    db.backup = Date.now();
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
  if (!confirm(`Sostituire i dati attuali? La copia contiene ${d.ex.length} esercizi e ${n} voci di storico.`)) return;
  replaceAll(d, 'Copia ripristinata');
}
// I dati sostituiti restano da parte, così si può tornare indietro anche dopo.
function replaceAll(d, text) {
  const was = snap();
  try { localStorage.setItem(KEY + '-prima', was.data); }
  catch { return note('Spazio insufficiente per conservare i dati attuali. Ripristino annullato.'); }
  db = d; open = openPast = null;
  day = pickDay();
  leave();
  toast(text, was);
}

/* Azioni */
const actions = {
  day(b) {
    const from = day;
    day = +b.dataset.i; open = null; render(); scrollTo(0, 0);
    if (day === from) return;
    move($('#list'), [{ opacity: 0, translate: `${day > from ? 20 : -20}px 0` }, { opacity: 1, translate: '0 0' }], 260);
    $('#title span').classList.add('draw');
  },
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
    before = l.sets[i][f];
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
    if (s.done && el.closest('#list')) l.day = day;
    save(); sync();
    changedPast(b);
    if (!s.done) return;
    celebrate(b, l);
    if (prefs.timer && el.closest('#list')) rest(Date.now());
  },
  add(b) { pick(b.dataset.g); },
  swap(b) { const ex = exercise(b.closest('.ex').dataset.ex); pick(ex.group, ex); },
  use(b) { place(exercise(b.dataset.ex), b.dataset.old); },
  edit(b) { form(exercise(b.closest('.ex').dataset.ex)); },
  history(b) { openPast = null; history(exercise(b.closest('.ex').dataset.ex)); },
  past(b) { openPast = openPast === b.dataset.id ? null : b.dataset.id; pastSnap = snap(); const y = page.scrollTop; history(exercise(b.dataset.ex)); page.scrollTop = y; unfold($('.fold', page)); },
  drop(b) {
    const was = snap();
    db.log = db.log.filter(l => l.id !== b.dataset.id);
    openPast = null; save(); history(exercise(b.dataset.ex));
    toast('Voce eliminata', was);
  },
  copy(b) {
    const was = snap();
    db.days[day] = [...db.days[b.dataset.i]];
    save(); render();
    toast(`Esercizi copiati da Giorno ${+b.dataset.i + 1}`, was);
  },
  count(b) {
    const o = $('output', b.closest('.step')), n = parseInt(o.value, 10), d = +b.dataset.d;
    if (o.name === 'sets') o.value = Math.min(10, Math.max(1, n + d));
    else o.value = isNaN(n) ? (d > 0 ? FIRST_REPS : '–') : n + d < 1 ? '–' : Math.min(99, n + d);
  },
  try(b) {
    const l = entry(b.closest('.editor').dataset.entry), kg = suggestion(l);
    if (kg) l.sets.forEach((s, i) => { s.kg = kg[i]; });
    save(); sync();
    $$('input[data-f="kg"]', b.closest('.editor')).forEach((x, i) => move(x, [{ opacity: 0, translate: '0 10px' }, { opacity: 1, translate: '0 0' }], 280, OUT, i * 50));
  },
  move(b) {
    const ids = db.days[day], ex = exercise(b.closest('form').dataset.ex);
    const list = today().filter(e => e.group === ex.group), j = list.indexOf(ex) + +b.dataset.d;
    const from = ids.indexOf(ex.id), to = ids.indexOf(list[j].id);
    [ids[from], ids[to]] = [ids[to], ids[from]];
    save();
    $$('[data-a="move"]', page).forEach(x => { const k = j + +x.dataset.d; x.disabled = k < 0 || k >= list.length; });
    note(`Posizione ${j + 1} di ${list.length}`);
  },
  takeoff(b) {
    const { ex } = b.closest('form').dataset, was = snap();
    db.days[day] = db.days[day].filter(id => id !== ex);
    open = null; leave();
    toast(`${exercise(ex).name} tolto da Giorno ${day + 1}`, was);
  },
  remove(b) {
    const ex = exercise(b.closest('form').dataset.ex);
    if (!confirm(`Eliminare ${ex.name} da tutti i giorni, con tutto il suo storico?`)) return;
    const was = snap();
    db.days = db.days.map(d => d.filter(id => id !== ex.id));
    db.ex = db.ex.filter(e => e !== ex);
    db.log = db.log.filter(l => l.ex !== ex.id);
    open = null; leave();
    toast(`${ex.name} eliminato`, was);
  },
  undo() {
    const u = undoTo, hist = page.dataset.hist;
    if (!u) return;
    db = JSON.parse(u.data); day = u.day; open = u.open;
    undoTo = null;
    save(); render();
    if (page.open && hist) history(exercise(hist));
    toast('Annullato');
  },
  later() { db.snooze = Date.now() + WEEK; save(); render(); },
  rollback() {
    const d = read(localStorage.getItem(KEY + '-prima'));
    if (d && confirm('Tornare ai dati che avevi prima dell’ultimo ripristino?')) replaceAll(d, 'Dati precedenti ripristinati');
  },
  pref(b) {
    const { key, value } = b.dataset;
    setPref(key, key === 'timer' ? value === 'true' : value);
    $$(`[data-key="${key}"]`, page).forEach(x => x.setAttribute('aria-pressed', x === b));
    if (!prefs.timer) rest(0);
  },
  options, close() { leave(); }, export: exportData, import() { $('#file').click(); },
};

// Se l'app è rimasta aperta da un allenamento passato, riparte da oggi invece di modificare quello vecchio.
function refresh() { prune(); save(); open = null; day = pickDay(); render(); }
function expired(el) {
  const box = el.closest('#list .editor');
  if (!box || isNow(entry(box.dataset.entry))) return false;
  refresh();
  return true;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (e.target.closest('.locked .step')) return toast('Togli la spunta per correggere la serie.');
  if (b && !expired(b)) actions[b.dataset.a](b);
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
  if (f === 'reps' && !l.sets[i].reps) l.sets[i].done = false;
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
  const f = e.target.elements, name = f.name.value.trim(), sets = +f.sets.value, { old, ex: id } = e.target.dataset;
  if (!name) { note('Scrivi il nome dell’esercizio.'); return f.name.focus(); }
  if (!id) {
    // Stesso nome nello stesso gruppo: riprende l'esercizio che c'è già, con i suoi carichi.
    const group = e.target.dataset.new || null;
    let ex = db.ex.find(x => x.group === group && x.name.toLowerCase() === name.toLowerCase());
    if (ex && db.days[day].includes(ex.id)) return note(`${ex.name} è già in Giorno ${day + 1}.`);
    if (!ex) db.ex.push(ex = { id: uid(), name, group, sets, goal: null, note: '' });
    return place(ex, old, was);
  }
  const ex = exercise(id);
  Object.assign(ex, { name, sets, group: f.group.value || null, goal: parseInt(f.goal.value, 10) || null, note: f.note.value.trim() });
  const l = current(ex.id);
  if (l) {
    while (l.sets.length < sets) l.sets.push({ ...l.sets[l.sets.length - 1], done: false });
    while (l.sets.length > sets && !l.sets[l.sets.length - 1].done) l.sets.pop();
  }
  save(); leave();
  toast('Modifiche salvate', was);
});
// Chiusura con Esc. L'evento arriva in ritardo: se intanto è aperta un'altra pagina, va ignorato.
page.addEventListener('close', () => { if (!page.open) leave(); });

// Riaperta in un altro giorno: riparte dall'allenamento giusto.
let seen = new Date().toDateString();
document.addEventListener('visibilitychange', () => {
  const now = new Date().toDateString();
  if (document.hidden || now === seen) return;
  seen = now;
  if (page.open) return;
  refresh();
});

prune();
day = pickDay();
render();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

// Un'altra scheda ha salvato: qui si ricaricano i dati, così nessuna delle due sovrascrive l'altra.
addEventListener('storage', e => {
  const d = e.key === KEY && e.newValue ? read(e.newValue) : null;
  if (!d) return;
  db = d;
  hideToast();
  if (page.open) page.close();
  page.innerHTML = ''; openPast = null;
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
