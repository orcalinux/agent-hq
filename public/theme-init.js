try {
  var saved = JSON.parse(localStorage.getItem('agent-hq.state') || '{}');
  var st = saved.state || {};
  var pref = st.themePreference || 'system';
  var mode = pref === 'system' ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : pref;
  var root = document.documentElement;
  root.setAttribute('data-theme', mode);

  var typo = st.typography;
  if (typo && typeof typo === 'object') {
    var clean = function (v) { return typeof v === 'string' ? v.replace(/[;{}\r\n"'\0\\]/g, '').trim().slice(0, 80) : ''; };
    var uiDefault = '"IBM Plex Sans Arabic", "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
    var monoDefault = '"JetBrains Mono", "IBM Plex Sans Arabic", ui-monospace, "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace';
    var uiSize = typeof typo.uiFontSize === 'number' && typo.uiFontSize >= 11 && typo.uiFontSize <= 18 ? typo.uiFontSize : 13;
    var monoSize = typeof typo.monoFontSize === 'number' && typo.monoFontSize >= 10 && typo.monoFontSize <= 22 ? typo.monoFontSize : 12.5;
    root.style.setProperty('--ahq-ui-scale', String(Number((uiSize / 13).toFixed(4))));
    if (Math.abs(uiSize - 13) > 0.01) root.setAttribute('data-ui-scaled', 'true');
    root.style.setProperty('--ahq-mono-font-size', monoSize + 'px');
    var ui = clean(typo.uiFont);
    if (ui === 'system') root.style.setProperty('--ahq-font-sans', 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "IBM Plex Sans Arabic", Arial, sans-serif');
    else if (ui && ui !== 'default') root.style.setProperty('--ahq-font-sans', '"' + ui + '", ' + uiDefault);
    var mono = clean(typo.monoFont);
    if (mono === 'system') root.style.setProperty('--ahq-font-mono', 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "IBM Plex Sans Arabic", monospace');
    else if (mono && mono !== 'default') root.style.setProperty('--ahq-font-mono', '"' + mono + '", ' + monoDefault);
  }
} catch (e) {}
