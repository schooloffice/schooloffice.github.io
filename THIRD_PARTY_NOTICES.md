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
| Lucide | `lucide-static` | `vendor/lucide/icons.css` | 1.96.0 | ISC; Feather icons: MIT | `73EC59BB67250CEA4839D82443319B4FB91ACE12CFDA5F8A85C214F3650B8ABE` |
| PptxGenJS | `pptxgenjs` | `vendor/pptxgenjs/pptxgen.bundle.js` | 4.0.1 | MIT | `4FB9EAC5CFEFB213E2D8743C2B7151025F31BFB3F834C73C12062916DAA0F3F8` |
| JSZip, bundled by PptxGenJS | `jszip` | `vendor/pptxgenjs/pptxgen.bundle.js` | 3.10.1 | MIT OR GPL-3.0-or-later (used under MIT) | included in PptxGenJS bundle above |
| PptxGenJS license text | `pptxgenjs` | `vendor/pptxgenjs/LICENSE` | 4.0.1 | MIT | `7A2BFE96150786ED1908B8E63F98EBAB88875C1E79E28FAFF6649E0F11F77E52` |

Hashes are of the files published on npm (LF line endings). The static audit compares them with `vendor/`.
Versions are checked against [OSV](https://osv.dev) by `tests/check-vendor-advisories.ps1`: on every change of `vendor/` and weekly in CI.

## Images

`previews/itnauka-*.webp` is a rendering of the itnauka.org logo. It contains the "laptop-code" icon from [Font Awesome Free](https://fontawesome.com/license/free) 6.4.0 (CC BY 4.0) and text set in Nunito (SIL OFL 1.1). No font files are included.

## Accepted Advisories

None. To accept one, add a line `- ` + the advisory id in backticks + ` — ` + the reason.

## Maintenance Rules

- Do not replace a vendored bundle without updating this inventory and the hash.
- Preserve upstream copyright/license headers.
- If a minified bundle points to a generated `.LICENSE.txt` file, keep that file next to the bundle.
- Before adding GPL, AGPL, SSPL, commercial, cloud-backed, or Pro-gated dependencies, make a separate product/legal decision.
