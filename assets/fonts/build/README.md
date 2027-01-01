# How the caption fonts are made

## Montserrat

`Montserrat-Bold.otf` is Montserrat Bold 9.000 with Greek letters from Open Sans Bold. Montserrat
has none of its own. Everything it does have stays exactly as it was, apart from the
capital Χ: its own is a curly mathematical sign, so Greek gets the shape of X. `add_greek.py` makes it from:

| | From | SHA-256 |
|---|---|---|
| Montserrat | `git show eaf8e55:assets/fonts/Montserrat-Bold.otf`, in this repository | `7869c1657888d7d9ba60fa243a37ffbc6b0eb316b1a93044bb1e07ba6ec169a8` |
| Open Sans | [`ofl/opensans/OpenSans[wdth,wght].ttf`](https://github.com/google/fonts/tree/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl/opensans), at commit `8b0a1d0` of google/fonts | `36643644f318a812aab2d2ed3bb98f8cf0872527f835fe9398d95fe6b9adb878` |

You only need this to change the font. In a Python environment of its own:

```bash
pip install fonttools==4.69.1 pillow
python add_greek.py Montserrat-original.otf OpenSans.ttf ../Montserrat-Bold.otf
```

Then make Studio's two lists again with `web/tests/reference/characters.py`: `SHOWN` in
`web/src/script/characters.ts`, and, with `--widths`, `WIDTHS` in `web/src/render/widths.ts`.

## The others

They come from [google/fonts](https://github.com/google/fonts/tree/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl)
at the same commit. Three are unmodified, and Press Start 2P has to stay so, as its name is reserved.

| | SHA-256 of the original |
|---|---|
| `firasansextracondensed/FiraSansExtraCondensed-Bold.ttf` | `3e385cfbd93c8a924ac4b33b0f33a39dd49c3919dffa2f661091a3f21cc4150e` |
| `comicrelief/ComicRelief-Bold.ttf` | `33aee007212b696afd57d50c901135cd723cd188f7ad98f3a1c572ea64e8f0d5` |
| `pressstart2p/PressStart2P-Regular.ttf` | `034c77f1f05ec89421e4a63f0e3a4ca1ecf852cc6d2bf611f126f275728e017d` |
| `literata/Literata[opsz,wght].ttf` | `b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440` |

Literata is a font with many weights in one, which Python and browsers don't draw alike. So it is fixed
at Bold: `python fix_literata.py Literata.ttf ../Literata-Bold.ttf`.
