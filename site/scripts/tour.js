import { onSchemeChange } from './theme.js';

export function attachScrollFadeFallback(tablist) {
  if (CSS.supports('animation-timeline', 'scroll()')) return;
  const first = tablist.firstElementChild;
  const last = tablist.lastElementChild;
  if (!first || !last) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, intersectionRatio } of entries) {
        tablist.classList.toggle(target === first ? 'more-start' : 'more-end', intersectionRatio < 1);
      }
    },
    { root: tablist, threshold: 1, rootMargin: '1px' },
  );
  observer.observe(first);
  observer.observe(last);
}

export function bindTablist({ tablist, onBeforeMatch }) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  if (!tabs.length) return null;
  const panels = tabs.map((tab) => {
    const id = tab.getAttribute('aria-labelledby') ? null : `panel-${tab.dataset.view}`;
    return document.querySelector(`[role="tabpanel"][aria-labelledby="${tab.id}"]`) || (id ? document.getElementById(id) : null);
  });

  attachScrollFadeFallback(tablist);

  const select = (tab, { scrollIntoView = true } = {}) => {
    const idx = tabs.indexOf(tab);
    if (idx < 0) return;
    tabs.forEach((item, i) => {
      const selected = i === idx;
      item.setAttribute('aria-selected', String(selected));
      item.tabIndex = selected ? 0 : -1;
      const panel = panels[i];
      if (!panel) return;
      if (selected) {
        panel.removeAttribute('hidden');
        panel.tabIndex = 0;
      } else {
        panel.setAttribute('hidden', 'until-found');
        panel.removeAttribute('tabindex');
      }
    });
    if (scrollIntoView) {
      tab.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
    }
    if (onBeforeMatch) onBeforeMatch(tab);
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    });
  });

  panels.forEach((panel, idx) => {
    if (!panel) return;
    panel.addEventListener('beforematch', () => select(tabs[idx]));
  });

  return { select, tabs, panels };
}

export function initTour() {
  const tablist = document.querySelector('.tour-tabs[role="tablist"]');
  const expand = document.querySelector('.expand-shot');
  const lightbox = document.getElementById('screenshot-dialog');
  const previewButtons = [...document.querySelectorAll('[data-preview-scheme]')];
  if (!tablist) return;

  let activeView = 'workspace';
  let previewPinned = false;
  let currentPreviewScheme = 'dark';

  const applyScreenshotScheme = (scheme) => {
    currentPreviewScheme = scheme;
    document.querySelectorAll('.tour-panel-inner img[data-dark-src]').forEach((img) => {
      const nextSrc = scheme === 'light' ? img.dataset.lightSrc : img.dataset.darkSrc;
      const nextAlt = scheme === 'light' && img.dataset.lightAlt ? img.dataset.lightAlt : img.dataset.darkAlt;
      if (nextSrc && img.getAttribute('src') !== nextSrc) img.setAttribute('src', nextSrc);
      if (nextAlt) img.setAttribute('alt', nextAlt);
    });
    previewButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.previewScheme === scheme));
    });
  };

  previewButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      previewPinned = true;
      applyScreenshotScheme(btn.dataset.previewScheme);
    });
  });

  onSchemeChange((pageScheme) => {
    if (!previewPinned) applyScreenshotScheme(pageScheme);
  });

  const breadcrumb = document.getElementById('stage-active-view');
  bindTablist({
    tablist,
    onBeforeMatch: (tab) => {
      activeView = tab.dataset.view;
      if (expand) expand.setAttribute('aria-label', `Expand ${activeView} screenshot`);
      if (breadcrumb) breadcrumb.textContent = ` / ${activeView}`;
    },
  });

  if (lightbox && typeof lightbox.showModal === 'function' && expand) {
    expand.hidden = false;
    expand.addEventListener('click', () => {
      const source = document.querySelector(`#panel-${activeView} img`);
      if (!source) return;
      const image = lightbox.querySelector('img');
      const fullLink = lightbox.querySelector('.original-shot');
      const title = document.getElementById('lightbox-title');
      image.src = source.src;
      image.alt = source.alt;
      if (fullLink) fullLink.href = source.getAttribute('src');
      if (title) title.textContent = `Agent HQ / ${activeView} (${currentPreviewScheme})`;
      lightbox.showModal();
    });

    const closeBtn = lightbox.querySelector('button');
    if (closeBtn) closeBtn.addEventListener('click', () => lightbox.close());

    // Fallback for browsers without <dialog closedby="any">
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      lightbox.addEventListener('click', (event) => {
        if (event.target !== lightbox) return;
        const rect = lightbox.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) lightbox.close();
      });
    }
  }
}
