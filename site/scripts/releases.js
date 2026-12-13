const PATTERNS = {
  deb: /-linux-amd64\.deb$/i,
  'deb-arm64': /-linux-arm64\.deb$/i,
  rpm: /-linux-x86_64\.rpm$/i,
  'rpm-arm64': /-linux-aarch64\.rpm$/i,
  appimage: /-linux-x86_64\.AppImage$/i,
  'appimage-arm64': /-linux-arm64\.AppImage$/i,
  'mac-arm': /-mac-arm64\.dmg$/i,
  'mac-intel': /-mac-x64\.dmg$/i,
  windows: /-win-x64\.exe$/i,
  'windows-arm64': /-win-arm64\.exe$/i,
};

function safeAssetUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.pathname.startsWith('/orcalinux/agent-hq/releases/download/')
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function initReleases() {
  const userAgent = navigator.userAgent;
  const platform = /Windows/i.test(userAgent)
    ? 'windows'
    : /Macintosh|Mac OS X/i.test(userAgent) && !/iPhone|iPad/i.test(userAgent)
      ? 'mac'
      : /Linux/i.test(userAgent) && !/Android/i.test(userAgent)
        ? 'linux'
        : null;

  if (platform) {
    const option = document.querySelector(`[data-platform="${platform}"]`);
    if (option) {
      option.classList.add('recommended');
      const badge = option.querySelector('.platform-recommendation');
      if (badge) badge.hidden = false;
    }
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  const note = document.getElementById('download-note');

  fetch('https://api.github.com/repos/orcalinux/agent-hq/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
    signal: controller.signal,
  })
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((release) => {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      let resolved = 0;

      document.querySelectorAll('[data-asset]').forEach((link) => {
        const pattern = PATTERNS[link.dataset.asset];
        const asset = pattern && assets.find((item) => typeof item.name === 'string' && pattern.test(item.name));
        const url = asset && safeAssetUrl(asset.browser_download_url);
        if (!url) return;
        link.href = url;
        link.setAttribute('aria-label', `Download ${asset.name}`);
        resolved += 1;
      });

      if (/^v?\d+\.\d+\.\d+$/.test(release.tag_name)) {
        const version = release.tag_name.replace(/^v/, '');
        document.querySelectorAll('[data-version]').forEach((element) => {
          element.textContent = version;
        });
        const label = document.querySelector('[data-release-label]');
        if (label) label.textContent = `Latest release / v${version}`;
      }

      const checksums = assets.find((asset) => asset.name === 'SHA256SUMS.txt');
      const checksumUrl = checksums && safeAssetUrl(checksums.browser_download_url);
      const checksumLink = document.querySelector('[data-checksums]');
      if (checksumUrl && checksumLink) checksumLink.href = checksumUrl;

      if (note) {
        note.textContent = resolved
          ? 'Available builds download from GitHub; other links open Releases. Installers are not code-signed, so your OS may show a warning.'
          : 'Installers are not code-signed. Browse GitHub Releases for available builds.';
      }
    })
    .catch(() => {
      if (note) {
        note.textContent =
          'Could not load the latest builds. Download links still open GitHub Releases. Installers are not code-signed.';
      }
    })
    .finally(() => window.clearTimeout(timeout));
}
