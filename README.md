# Maťo — webulátor

Webový emulátor slovenského osmibitového počítače **Maťo** (Štátny majetok Závadka, 1989) s procesorem
Intel 8080. Ke spuštění stačí moderní prohlížeč; aplikace nemá serverovou část ani externí závislosti.

## Spuštění

ROM se načítají ze složky `roms/`, a to prohlížeče přes `file://` obvykle nepovolí. Webulátor proto
spusťte přes jednoduchý lokální HTTP server:

```sh
python3 -m http.server 8000
```

Potom otevřete `http://localhost:8000`.

## Co emulátor umí

- procesor 8080 na 2,048 MHz, 50 snímků za sekundu;
- paměť jako originál:
  - `0000–7FFF` RAM 32 kB;
  - `8000–BFFF` ROM 16 kB (monitor `8000–8FFF`);
  - `C000–FFFF` RAM 16 kB jako videopaměť (288 × 256 bodů).
  
  Po RESETu je ROM zrcadlená od `0000h`, dokud CPU nesáhne nad `8000h`;
- dvě sady ROM: **Monitor + BASIC-G V2.1 + DEMO** a **Monitor + hry (SOLID SOFTWARE)**, případně vlastní
  ROM 16 kB;
- ROM modul PMD 85 na druhém 8255 (porty `F8–FB`), spouští se příkazem `JOB`;
- klávesnici Maťa (matice 8255 na portech `F4–F7`, SHIFT, CNT, STOP a EOL) z klávesnice PC;
  na mobilu a tabletu na výšku i dotykovou klávesnici podle originálu;
- magnetofon s kazetou jako zvukovým souborem: WAV, případně jiný formát, který umí přehrát prohlížeč (MP3, OGG…);
  čtení (`MGLD`) i nahrávání (`MGSV`, `SAVE`) s uložením do WAV;
- bzučák;
- vepsání textu nebo listingu do Maťa po znacích;
- přetažení souboru myší na obrazovku: `.wav` je kazeta, cokoli jiného ROM.

## Ovládání

**Pod obrazovkou** je lišta obrazu: barva stínítka (Bílá / Zelená / Jantar), scanlines a celá obrazovka
(nebo dvojklik na obraz). Volby se pamatují. Krátké hlášky (kazeta, ROM, modul, chyby) se ukážou nahoře
přes obraz a po chvíli zmizí; kliknutím je zavřete hned.

**Ovládací sloupec vpravo:**

| Prvek | Co dělá |
|---|---|
| **ROM** | výběr sady ROM nebo vlastní ROM; výměna je studený start. **STOP** spustí počítač s drženou klávesou STOP, takže ROM s hrami skončí v monitoru místo v DEMU. |
| **MODUL** | vložení a vyjmutí ROM modulu; spustíte ho příkazem `JOB`. |
| **KAZETA** | vložení kazety (WAV nebo jiný zvukový soubor), uložení nahrávky jako WAV, vysunutí. |
| ⏮ ▶ ● ■ | převinout, přehrávat, nahrávat, zastavit. |
| **AUTO** | automatický magnetofon: čtení z pásky (`MGLD`) kazetu pustí a po skončení zastaví, `MGSV` spustí nahrávání a po tichu ho ukončí. |
| **⇅ INV** | obrácení polarity signálu z kazety, když se nahrávka čte jako nesmysl. |
| **⏩ TURBO** | když se páska točí, emulace běží tak rychle, jak to počítač zvládne. |
| **⟲ RESET** | studený start, paměť se smaže. |
| **⏸ PAUZA** | pozastavení; tlačítko pak ukazuje ▶ BĚH. |
| **🔊 ZVUK** | zapnutí a vypnutí zvuku. Prohlížeč pustí zvuk až po prvním kliknutí nebo klávese. |
| **⌨ VEPSAT TEXT…** | vepíše text nebo listing do Maťa po znacích, volitelně převedený na velká písmena. |

### Klávesy PC

| PC | Maťo |
|---|---|
| písmena | podle polohy jako na Maťovi (QWERTZ); velká, se Shiftem malá |
| Enter | EOL |
| Ctrl | CNT (Ctrl+písmeno = CNT+písmeno) |
| číselná řada | číslice; se Shiftem znaky Maťa (`! " #` …) |
| šipky | ← → ↑ ↓ jako na Maťovi |
| Backspace | vlevo a smazat znak |
| Delete / Insert | DELT (CNT+N) / INST (CNT+M) |
| Home / End | BGNL (CNT+↑) / ENDL (CNT+→) |
| F1–F10 | CNT+1 … CNT+0 |
| Esc | STOP (přeruší čtení z pásky) |
| F11 | RESET, studený start (paměť se smaže) |
| Ctrl+F11 | CNT+RST, teplý reset (paměť zůstane) |
| F12 | turbo |

Na Macu může F11 zabírat systém (Zobrazit plochu); pak stiskněte navíc Fn.

## Co zatím neumí

- přepínání polarity magnetofonu přes PC3 (monitor ho nevyužívá);
- kazety ve formátech CSW nebo TAP (jen zvukové soubory);
- spouštění s parametry v URL (jako `?BIN=` u IQ 151 a Ondry).

Maťo zobrazuje jen bity 0–5 bajtu videopaměti. Bity 6–7, které PMD 85 používá pro poloviční jas a blikání,
hardware Maťa ignoruje, a proto je emulátor také nezobrazuje.

## Testy

```sh
node test/boot.mjs
```

Test ověří, že:
- obě sady ROM naběhnou;
- monitor přijme klávesu EOL;
- DEMO na ROM s hrami animuje, ale se STOP drženou při startu skončí v monitoru;
- teplý reset paměť zachová a studený ji smaže.

## Soubory

| Soubor | Obsah |
|---|---|
| `index.html` | stránka, vzhled a ovládací prvky |
| `web.js` | uživatelské rozhraní: obraz, zvuk, klávesnice, magnetofon, vepsání textu |
| `src/mato.js` | model stroje: paměť, 8255, klávesnice, magnetofon, bzučák |
| `src/intel8080.js` | procesor 8080 |
| `roms/` | ROM 16 kB (BASIC-G, hry) |
| `test/` | testy pro Node.js |

Při změně JS zvyšte `?v=` u změněného souboru v `index.html` (import map), jinak prohlížeče
použijí starou verzi z mezipaměti.

Vzhled je sjednocený s ostatními webulátory rodiny P3T3.org - IQ 151, Ondra SPO 186 a PMD 85.

## Licence

Kód emulátoru je pod licencí MIT, viz `LICENSE`. Obrazy ROM jsou materiál třetích stran a licence MIT
se na ně nevztahuje, viz `THIRD_PARTY.md`.
