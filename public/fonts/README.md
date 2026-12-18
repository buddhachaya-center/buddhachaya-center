# Web fonts

Self-hosted so that the Vercel build does not depend on Google Fonts (a Google
Fonts answer without a file extension broke the production build on 2026-12-18).

The files were delivered by Google Fonts as WOFF2, split by character range.
They are used in `app/fonts.css`.

| Files | Font | Source |
|---|---|---|
| `inter-*` | Inter | https://github.com/rsms/inter |
| `playfair-display-*` | Playfair Display | https://github.com/clauseggers/Playfair |
| `jetbrains-mono-*` | JetBrains Mono | https://github.com/JetBrains/JetBrainsMono |
| `noto-sans-myanmar-*`, `noto-serif-myanmar-*` | Noto Myanmar | https://github.com/notofonts/myanmar |

All are licensed under the SIL Open Font License 1.1: https://openfontlicense.org

When a file is replaced, give it a new name: browsers keep the old one for a year.
