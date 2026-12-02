const STORAGE_KEY = 'color-scheme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set();

function readMetaContent() {
  return document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') || 'light dark';
}

function writeMetaContent(value) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.setAttribute('content', value);
}

function systemScheme() {
  return darkQuery.matches ? 'dark' : 'light';
}

export function getRenderedScheme() {
  const content = readMetaContent();
  if (content === 'light' || content === 'dark') return content;
  return systemScheme();
}

function notify() {
  const rendered = getRenderedScheme();
  for (const fn of listeners) fn(rendered);
}

export function onSchemeChange(fn) {
  listeners.add(fn);
  fn(getRenderedScheme());
  return () => listeners.delete(fn);
}

export function initTheme() {
  const button = document.getElementById('theme-toggle');
  if (!button) return;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      writeMetaContent(saved);
    }
  } catch {
    /* ignore blocked storage */
  }

  button.addEventListener('click', () => {
    const current = getRenderedScheme();
    const next = current === 'dark' ? 'light' : 'dark';
    const sys = systemScheme();

    try {
      if (next === sys) {
        localStorage.removeItem(STORAGE_KEY);
        writeMetaContent('light dark');
      } else {
        localStorage.setItem(STORAGE_KEY, next);
        writeMetaContent(next);
      }
    } catch {
      writeMetaContent(next === sys ? 'light dark' : next);
    }

    notify();
  });

  // Never erase an explicit stored value on OS scheme change; only notify subscribers
  darkQuery.addEventListener('change', notify);

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    writeMetaContent(event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'light dark');
    notify();
  });

  notify();
}
