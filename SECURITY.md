# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.3.x | Yes |
| < 0.3 | No |

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Use GitHub's
private reporting:

1. Go to the repository's **Security** tab → **Report a vulnerability**
   (or open <https://github.com/Sushant-Ux-Git/photo-editor/security/advisories/new>).
2. Describe the issue, the affected file or URL, and the steps to reproduce it.
3. If you can, include a proof of concept that does not contain real personal
   photos or other sensitive data.

You can expect an acknowledgement within a few days. Fixes are released as a new
tag and listed in [CHANGELOG.md](CHANGELOG.md).

## Design guarantees

The app is a static client with no backend, accounts, cookies, analytics or
third-party origins. The following properties are part of the threat model and
are checked before release:

- No secrets are shipped to the browser. There is no API key to leak; anything
  in the bundle or DevTools is public by definition.
- No source maps are published.
- Imported project files, EXIF fields, filenames and LUT titles are rendered
  with `textContent`/`value`, never as HTML. `innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, `eval` and `new Function` are absent
  from `src/` and `dist/`.
- Layer sources in imported `.photo.json` files must be `data:image/` URLs.
- Responses send a strict Content-Security-Policy (`default-src 'self'`,
  hashed inline theme scripts, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'`), HSTS, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy: same-origin` and a camera-only
  `Permissions-Policy`.
- Photos, edits and exports stay in canvas, IndexedDB and blob URLs.

## Out of scope

- Vulnerabilities in the hosting provider (Cloudflare Pages) or the user's
  browser.
- Missing features or UI bugs — please use the issue tracker for those.
- Anything that requires a compromised device, browser extension or developer
  tools on the user's own machine.
