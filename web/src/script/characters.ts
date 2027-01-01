/**
 * What Montserrat-Bold.otf can show, made with tests/reference/characters.py. A canvas would
 * quietly use another font for the rest, but the command line refuses it.
 */
const SHOWN =
  '20-7e 85 a0-183 186-18c 18e-194 196-1a1 1a4-1a6 1a9 1ac-1b9 1c0-1f5 1f8-220 222-223 226-233 237 ' +
  '23a-23e 241-251 253-254 256-259 25b-25c 25f-260 263-266 268-26c 26f 271-272 274-275 27d-27e 280 ' +
  '283 287-28c 28e 292 294-295 298 29d 2b0 2b7-2c1 2c6-2cc 2d7-2dd 2ec 2ee 2fb-2fc 300-36f 374 37e ' +
  '384-38a 38c 38e-3a1 3a3-3ce 400-45f 462-463 46a-46b 472-477 483-4ff 510-513 51a-51d 524-529 ' +
  '52e-52f 591-5bd 5bf 5c1-5c2 5c4-5c5 5c7 610-61a 61c 64b-65f 670 6d6-6dc 6df-6e4 6e7-6e8 6ea-6ed ' +
  '711 730-74a 7a6-7b0 7eb-7f3 7fd 816-819 81b-823 825-827 829-82d 859-85b 897-89f 8ca-8e1 8e3-903 ' +
  '93a-93c 93e-94f 951-957 962-963 981-983 9bc 9be-9c4 9c7-9c8 9cb-9cd 9d7 9e2-9e3 9fe a01-a03 a3c ' +
  'a3e-a42 a47-a48 a4b-a4d a51 a70-a71 a75 a81-a83 abc abe-ac5 ac7-ac9 acb-acd ae2-ae3 afa-aff ' +
  'b01-b03 b3c b3e-b44 b47-b48 b4b-b4d b55-b57 b62-b63 b82 bbe-bc2 bc6-bc8 bca-bcd bd7 c00-c04 c3c ' +
  'c3e-c44 c46-c48 c4a-c4d c55-c56 c62-c63 c81-c83 cbc cbe-cc4 cc6-cc8 cca-ccd cd5-cd6 ce2-ce3 cf3 ' +
  'd00-d03 d3b-d3c d3e-d44 d46-d48 d4a-d4d d57 d62-d63 d81-d83 dca dcf-dd4 dd6 dd8-ddf df2-df3 e31 ' +
  'e33-e3a e47-e4e eb1 eb3-ebc ec8-ece f18-f19 f35 f37 f39 f3e-f3f f71-f84 f86-f87 f8d-f97 f99-fbc ' +
  'fc6 102b-103e 1056-1059 105e-1060 1062-1064 1067-106d 1071-1074 1082-108d 108f 109a-109d ' +
  '135d-135f 1680 1712-1715 1732-1734 1752-1753 1772-1773 17b4-17d3 17dd 180b-180f 1885-1886 18a9 ' +
  '1920-192b 1930-193b 1a17-1a1b 1a55-1a5e 1a60-1a7c 1a7f 1ab0-1add 1ae0-1aeb 1b00-1b04 1b34-1b44 ' +
  '1b6b-1b73 1b80-1b82 1ba1-1bad 1be6-1bf3 1c24-1c37 1cd0-1cd2 1cd4-1ce8 1ced 1cf4 1cf7-1cf9 1d3a ' +
  '1d43 1d49 1d4b 1d52-1d53 1d58 1d5b 1d7b 1d7d-1d7e 1d91 1da4 1db6 1dbb 1dbf-1e9b 1e9e 1ea0-1ef9 ' +
  '1f71 1f73 1f75 1f77 1f79 1f7b 1f7d 1fbb 1fbe 1fc9 1fcb 1fd3 1fdb 1fe3 1feb 1fee-1fef 1ff9 1ffb ' +
  '1ffd 2000-2015 2018-201a 201c-201e 2020-2022 2026 2028-2030 2032-2033 2039-203a 2044 2052 ' +
  '205f-2071 2074-2079 207f-2089 20a1 20a3-20a4 20a6-20a7 20a9 20ab-20ae 20b1-20b2 20b4-20b5 ' +
  '20b8-20ba 20bc-20bd 20bf 20d0-20f0 2113 2116 2122 2126 212a-212b 212e 2144 2153-2154 215b-215e ' +
  '2183-2184 2190-219b 21ae 2202 2205-2206 220f 2211-2212 2215 2219-221a 221e 222b 2248-2249 2260 ' +
  '2264-2265 226e-2271 24b6 24d0 25a0-25a1 25b2-25b3 25b6-25b7 25bc-25bd 25c0-25c1 25c6-25c7 25ca ' +
  '25cc 27e8-27e9 2c60-2c66 2c6d-2c6f 2c72-2c73 2cef-2cf1 2d7f 2de0-2dff 3000 302a-302f 3099-309a ' +
  'a66f-a672 a674-a67d a69e-a69f a6f0-a6f1 a717-a71a a726-a727 a740-a741 a789-a78d a792-a793 ' +
  'a7a8-a7ab a7ad-a7ae a7b1-a7b9 a7c7-a7c8 a7cb-a7cd a7da-a7dc a802 a806 a80b a823-a827 a82c ' +
  'a880-a881 a8b4-a8c5 a8e0-a8f1 a8ff a926-a92d a947-a953 a980-a983 a9b3-a9c0 a9e5 aa29-aa36 aa43 ' +
  'aa4c-aa4d aa7b-aa7d aab0 aab2-aab4 aab7-aab8 aabe-aabf aac1 aaeb-aaef aaf5-aaf6 ab53 abe3-abea ' +
  'abec-abed fb01-fb02 fb1e fe00-fe0f fe20-fe2f feff fff0-fff8 101fd 102e0 10376-1037a 10a01-10a03 ' +
  '10a05-10a06 10a0c-10a0f 10a38-10a3a 10a3f 10ae5-10ae6 10d24-10d27 10d69-10d6d 10eab-10eac ' +
  '10efa-10eff 10f46-10f50 10f82-10f85 11000-11002 11038-11046 11070 11073-11074 1107f-11082 ' +
  '110b0-110ba 110c2 11100-11102 11127-11134 11145-11146 11173 11180-11182 111b3-111c0 111c9-111cc ' +
  '111ce-111cf 1122c-11237 1123e 11241 112df-112ea 11300-11303 1133b-1133c 1133e-11344 11347-11348 ' +
  '1134b-1134d 11357 11362-11363 11366-1136c 11370-11374 113b8-113c0 113c2 113c5 113c7-113ca ' +
  '113cc-113d0 113d2 113e1-113e2 11435-11446 1145e 114b0-114c3 115af-115b5 115b8-115c0 115dc-115dd ' +
  '11630-11640 116ab-116b7 1171d-1172b 1182c-1183a 11930-11935 11937-11938 1193b-1193e 11940 ' +
  '11942-11943 119d1-119d7 119da-119e0 119e4 11a01-11a0a 11a33-11a39 11a3b-11a3e 11a47 11a51-11a5b ' +
  '11a8a-11a99 11b60-11b67 11c2f-11c36 11c38-11c3f 11c92-11ca7 11ca9-11cb6 11d31-11d36 11d3a ' +
  '11d3c-11d3d 11d3f-11d45 11d47 11d8a-11d8e 11d90-11d91 11d93-11d97 11ef3-11ef6 11f00-11f01 11f03 ' +
  '11f34-11f3a 11f3e-11f42 11f5a 13440 13447-13455 1611e-1612f 16af0-16af4 16b30-16b36 16f4f ' +
  '16f51-16f87 16f8f-16f92 16fe4 16ff0-16ff1 1bc9d-1bc9e 1cf00-1cf2d 1cf30-1cf46 1d165-1d169 ' +
  '1d16d-1d182 1d185-1d18b 1d1aa-1d1ad 1d242-1d244 1da00-1da36 1da3b-1da6c 1da75 1da84 1da9b-1da9f ' +
  '1daa1-1daaf 1e000-1e006 1e008-1e018 1e01b-1e021 1e023-1e024 1e026-1e02a 1e08f 1e130-1e136 1e2ae ' +
  '1e2ec-1e2ef 1e4ec-1e4ef 1e5ee-1e5ef 1e6e3 1e6e6 1e6ee-1e6ef 1e6f5 1e8d0-1e8d6 1e944-1e94a'

const ranges = SHOWN.split(' ').map((range) => {
  const [first, last] = range.split('-').map((code) => Number.parseInt(code, 16))
  return [first!, last ?? first!] as const
})

/** Greek with ancient accents, which may be written apart: see ANCIENT_GREEK in pipeline/render.py. */
const ANCIENT_GREEK = /[\u1f00-\u1fff]/

/** The first character the caption font doesn't have, or undefined if it has them all. */
export function missingCharacter(words: string): string | undefined {
  return Array.from(words).find((character) => {
    const code = character.codePointAt(0)!
    return !/\s/.test(character) && !ranges.some(([first, last]) => code >= first && code <= last)
  }) ?? ANCIENT_GREEK.exec(words.normalize('NFC'))?.[0]
}
