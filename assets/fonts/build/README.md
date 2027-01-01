# How the caption font is made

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
