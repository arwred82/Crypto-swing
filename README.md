# Crypto swing

Kripto (BTC, ETH, SOL) technikai elemző, Netlify-on futó függvényekkel.

## Állapot

- 1. szakasz (OKX adatkapcsolat): kész, `/api/okx-test`
- 3. szakasz (elemzőmotor): kész, `/api/analyze`
- Még nincs: adatbázis és időzítés, részvényadatok, push értesítés, teljes PWA

## Felépítés

- `src/lib/indicators.mjs` EMA, RSI, MACD, ATR, ADX/DI, Bollinger, OBV, relatív volumen, pivot, HH/HL
- `src/lib/data.mjs` lezárt gyertyák, hiányzó, hibás és elavult adat ellenőrzése
- `src/lib/engine.mjs` napi és 4H trend, 1H belépés, stop, TP, jelzésminőség
- `src/lib/risk.mjs` pozícióméretezés és kockázati keret
- `src/lib/pipeline.mjs` egy eszköz teljes feldolgozása
- `src/lib/config.mjs` tőke, kockázat és eszközönkénti profilok
- `netlify/functions/analyze.mjs` az API
- `test/` egységtesztek (`node --test test/*.test.mjs`)

## Szabályok

- Csak lezárt gyertyából lesz jelzés.
- Hiányos, hibás vagy elavult adatnál, illetve hiányzó USD/HUF árfolyamnál nincs belépési jelzés.
- Kockázat pozíciónként 1% (10 000 Ft), összes nyitott kockázat 3% (30 000 Ft), korrelált (kripto) csoportból legfeljebb 2 pozíció.
- Tőkeáttétel nincs: a pozíció értéke nem haladhatja meg a szabad tőkét. Short belépés nincs, csökkenő trendnél csak kilépési figyelmeztetés van.

## Fontos

A küszöbértékek (`src/lib/config.mjs`) kezdő értékek, visszatesztelés nélkül. Éles pénzzel való használat előtt valós adaton tesztelni és hangolni kell őket. A jelzés döntéstámogatás, nem pénzügyi tanács.
