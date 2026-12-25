# Third-Party Notices

This project vendors browser bundles locally so the editors can keep working offline after the first load. Keep this file in sync whenever a file under `vendor/` is added, removed, or replaced.

This file is an engineering inventory, not legal advice. The repository's own code is licensed under the root MIT `LICENSE`.

## Inventory

| Package | npm | Vendored file(s) | Version | License | SHA-256 |
|---|---|---|---:|---|---|
| Chart.js | `chart.js` | `vendor/chartjs/chart.umd.js` | 4.5.1 | MIT | `48444A82D4EDCB5BEC0F1965FAACDDE18D9C17DB3063D042ABADA2F705C9F54A` |
| @kurkle/color, bundled by Chart.js | `@kurkle/color` | `vendor/chartjs/chart.umd.js` | 0.3.2 | MIT | included in Chart.js bundle above |
| docx | `docx` | `vendor/docx/index.umd.js` | 8.5.0 | MIT | `02D568D203C0180AF37609BCF5FF6C0919D220F933A88CA896EBA0556A08FAAD` |
| JSZip, bundled by docx | `jszip` | `vendor/docx/index.umd.js` | 3.10.1 | MIT OR GPL-3.0-or-later (used under MIT) | included in docx bundle above |
| DOMPurify | `dompurify` | `vendor/dompurify/purify.min.js` | 3.5.2 | Apache-2.0 OR MPL-2.0 | `4393B00A2550753CE7EA2B54034F88D9A0759242AF9D28C4315823EE52AAF4F9` |
| Font Awesome Free | `@fortawesome/fontawesome-free` | `vendor/fontawesome/css/all.min.css` | 6.5.1 | Code: MIT; Fonts: SIL OFL 1.1; Icons: CC BY 4.0 | `C22CFB6520A7FDBB738632834019ACF47C78B1279462C0EB4CB83BAE83ECB5A7` |
| Font Awesome Free | `@fortawesome/fontawesome-free` | `vendor/fontawesome/webfonts/fa-regular-400.woff2` | 6.5.1 | SIL OFL 1.1 | `2BCCECF0BC7E96CD5CE4003ABEB3AE9EE4A3D19158C4E6EDFD2DF32D2F0D5721` |
| Font Awesome Free | `@fortawesome/fontawesome-free` | `vendor/fontawesome/webfonts/fa-solid-900.woff2` | 6.5.1 | SIL OFL 1.1 | `9FC85F3A4544AB0D570C7F8F9BBB88DB8D92C359B2707580EA8B07C75673EAE2` |
| PptxGenJS | `pptxgenjs` | `vendor/pptxgenjs/pptxgen.bundle.js` | 4.0.1 | MIT | `4FB9EAC5CFEFB213E2D8743C2B7151025F31BFB3F834C73C12062916DAA0F3F8` |
| JSZip, bundled by PptxGenJS | `jszip` | `vendor/pptxgenjs/pptxgen.bundle.js` | 3.10.1 | MIT OR GPL-3.0-or-later (used under MIT) | included in PptxGenJS bundle above |
| PptxGenJS license text | `pptxgenjs` | `vendor/pptxgenjs/LICENSE` | 4.0.1 | MIT | `7A2BFE96150786ED1908B8E63F98EBAB88875C1E79E28FAFF6649E0F11F77E52` |

Hashes are of the files published on npm (LF line endings). The static audit compares them with `vendor/`.
Versions are checked against [OSV](https://osv.dev) by `tests/check-vendor-advisories.ps1`: on every change of `vendor/` and weekly in CI.

## Accepted Advisories

None. To accept one, add a line `- ` + the advisory id in backticks + ` — ` + the reason.

## Maintenance Rules

- Do not replace a vendored bundle without updating this inventory and the hash.
- Preserve upstream copyright/license headers.
- If a minified bundle points to a generated `.LICENSE.txt` file, keep that file next to the bundle.
- Before adding GPL, AGPL, SSPL, commercial, cloud-backed, or Pro-gated dependencies, make a separate product/legal decision.
