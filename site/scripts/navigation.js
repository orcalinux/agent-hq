export function initNavigation() {
  const navigation = document.getElementById('navigation');
  const menuToggle = document.querySelector('.mobile-toggle');
  if (!navigation || !menuToggle) return;

  const mobile = window.matchMedia('(max-width: 860px)');
  let menuOpen = false;

  const syncMenu = () => {
    menuToggle.hidden = !mobile.matches;
    navigation.hidden = mobile.matches && !menuOpen;
    menuToggle.setAttribute('aria-expanded', String(menuOpen));
    menuToggle.setAttribute('aria-label', menuOpen ? 'Close navigation' : 'Open navigation');
  };

  menuToggle.addEventListener('click', () => {
    menuOpen = !menuOpen;
    syncMenu();
  });

  navigation.addEventListener('click', (event) => {
    if (!event.target.closest('a') || !mobile.matches) return;
    menuOpen = false;
    syncMenu();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menuOpen) return;
    menuOpen = false;
    syncMenu();
    menuToggle.focus();
  });

  document.addEventListener('click', (event) => {
    if (!menuOpen || event.target.closest('.top')) return;
    menuOpen = false;
    syncMenu();
  });

  mobile.addEventListener('change', () => {
    menuOpen = false;
    syncMenu();
  });

  syncMenu();
}
