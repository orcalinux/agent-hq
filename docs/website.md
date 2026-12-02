# Product website

The public site is `https://orcalinux.github.io/agent-hq/`. Its source uses plain modular HTML, layered CSS, and vanilla ES modules in `site/`, separate from the desktop React application and built with Node.js built-ins only (`node scripts/build-site.mjs`).

## Architecture

- `site/index.html`: Semantic HTML document with `<meta name="color-scheme" content="light dark">`, tiny inline FOUC-prevention theme script, 7-screen Studio Tour (`Workspace`, `Agents`, `Tasks`, `Office`, `Growth`, `Reports`, `Connections`), v0.26.0 Capability Bento Grid, Execution Loop, 4-tab Developer Workbench (`Headless CLI`, `MCP Server`, `OpenAPI 3.1 / HTTP`, `Unix Man Pages`), Autonomy & Safeguards, FAQ `<details>`, and Downloads.
- `site/styles/`: Cascade-layered stylesheets (`tokens.css`, `base.css`, `components.css`, `sections.css`, `responsive.css`) concatenated into `site-dist/style.css?v=<hash>`.
- `site/scripts/`: Focused ES modules (`theme.js`, `navigation.js`, `tour.js`, `workbench.js`, `motion.js`, `releases.js`, `main.js`) with content-hashed relative imports.

## Build and preview

```bash
npm run preview:site
```

This builds `site-dist/` and starts a local server at `http://127.0.0.1:4180`. Set `SITE_PORT` to use another port. `npm run build:site` builds without a server.

`scripts/build-site.mjs` stamps the version from `package.json` and copies the app icon, social preview, and 9 real application screenshots (`desktop`, `workspace`, `agents`, `tasks`, `office`, `office-day`, `growth`, `reports`, `connections`). Stylesheet and module script URLs include SHA-256 content hashes so visitors receive consistent assets across deployments.

## Design and content

The site uses a Precision Developer Studio aesthetic: follows OS light/dark by default via `color-scheme: light dark` and `light-dark()` tokens (with fallbacks and a manual header toggle), hairline depth borders, container-queried bento cards, and a dark-pinned code workbench. Keep every statement aligned with shipped functionality:

- Cloud providers receive relevant task prompts and code context; local runtime alone does not make cloud inference private.
- Memory adds project lessons to prompts via `/remember` and reflections; it does not fine-tune model weights.
- Agents do not have arbitrary shell access: verification runs allow-listed commands (`shell=false`) inside isolated detached Git worktrees before QA approval.
- One supported connection is enough; provider pricing and quotas still apply.
- Installers include SHA-256 checksums, while code signing for Windows/macOS remains open (`ROADMAP.md`).
- Show real release data only; never invent adoption numbers or unverified comparisons.

## Interactions, motion & fallbacks

- **Theme switching**: Defaults to OS preference (`light dark`); clicking the header toggle pins the opposite scheme or removes the override cleanly when returning to system preference. The Studio Tour also includes `Dark` / `Light` screenshot preview pills that swap real dark and light/day Workspace and Office screenshots.
- **Product Tour & Developer Workbench tabs**: Single-row horizontally scrollable tablists with edge fade masks, arrow/Home/End keyboard navigation, `scrollIntoView({ container: 'nearest' })`, `hidden="until-found"` with `beforematch` reveal, and a native modal `<dialog closedby="any">` screenshot lightbox with backdrop-click fallback.
- **Copy buttons & FAQ**: Developer Workbench code blocks use Invoker Commands (`command="--copy"` + click fallback when `CommandEvent` is absent) with external `role="status"` live announcements; FAQ items use native `<details>` with leading chevron markers and smooth `::details-content` transitions under `prefers-reduced-motion: no-preference`.
- **No-JavaScript fallback**: Navigation, the Hero, default screenshot, `<noscript>` gallery links to all app screens, Bento cards, Developer Workbench first tab, FAQ `<details>`, documentation links, and GitHub Releases links remain available without JavaScript.

## Verification and publishing

```bash
npm run test:site
```

Playwright tests (`tests/site/website.spec.ts`) verify 320, 375, 650, 768, 900, 1024, 1440, and 1920 pixel viewports across all sections, all 7 product tour tabs + Dark/Light preview, Developer Workbench tabs & copy button, header theme toggle, lightbox keyboard/backdrop behavior, mobile navigation, release metadata & security validation, reduced motion, and no-JavaScript fallbacks. Before publishing visual changes, inspect rendered desktop, tablet, and phone screenshots alongside automated checks.

`.github/workflows/pages.yml` builds with `node scripts/build-site.mjs` and deploys `site-dist/` on changes to `site/**`, `scripts/build-site.mjs`, `docs/screenshots/**`, `docs/social-preview.png`, `package.json`, or `pages.yml`.
