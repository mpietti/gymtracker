// Opzioni del telefono, separate dagli allenamenti. Va caricato prima dello stile per non far lampeggiare il tema.
const PREFS_KEY = 'gymtracker-prova-opzioni';
const prefs = { theme: 'light', timer: true };
try {
  const p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  if (['light', 'dark', 'auto'].includes(p.theme)) prefs.theme = p.theme;
  if (typeof p.timer === 'boolean') prefs.timer = p.timer;
} catch {}
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#090b09' : '#f6f3e8';
}
function setPref(key, value) {
  prefs[key] = value;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {}
  applyTheme();
}
systemDark.addEventListener('change', applyTheme);
applyTheme();
