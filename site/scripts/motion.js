export function initMotion() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const preview = document.querySelector('.mission-preview');
  const motionToggle = document.querySelector('.motion-toggle');

  let manuallyPaused = false;
  let previewVisible = true;

  const syncMotion = () => {
    if (!preview || !motionToggle) return;
    motionToggle.hidden = reducedMotion.matches;
    preview.classList.toggle(
      'motion-paused',
      manuallyPaused || !previewVisible || document.hidden || reducedMotion.matches,
    );
    motionToggle.textContent = manuallyPaused ? 'Play animation' : 'Pause animation';
  };

  if (preview && motionToggle) {
    motionToggle.addEventListener('click', () => {
      manuallyPaused = !manuallyPaused;
      syncMotion();
    });
    reducedMotion.addEventListener('change', syncMotion);
    document.addEventListener('visibilitychange', syncMotion);
    syncMotion();
  }

  if ('IntersectionObserver' in window) {
    if (preview) {
      new IntersectionObserver(([entry]) => {
        previewVisible = entry.isIntersecting;
        syncMotion();
      }).observe(preview);
    }

    const reveals = [...document.querySelectorAll('.reveal')];
    const revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.remove('is-waiting');
          revealObserver.unobserve(entry.target);
        });
      },
      { threshold: 0, rootMargin: '80px 0px' },
    );

    reveals.forEach((element) => {
      if (element.getBoundingClientRect().top > window.innerHeight && !reducedMotion.matches) {
        element.classList.add('is-waiting');
      }
      revealObserver.observe(element);
    });

    document.addEventListener('focusin', (event) => {
      const waiting = event.target.closest('.reveal.is-waiting');
      if (waiting) waiting.classList.remove('is-waiting');
    });
  }
}
