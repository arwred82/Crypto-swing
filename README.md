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

## 4. szakasz: visszateszt

- A felületen a **Visszateszt indítása** gomb elindítja a háttérfüggvényt (`/.netlify/functions/backtest-background`), amely letölti az elmúlt ~2 év 1H gyertyáját az OKX-ről (4H és napi gyertya ebből készül), majd az éles `analyze` motort gyertyáról gyertyára végigjátssza (nincs jövőbe nézés – tesztelve).
- Az eredményt a Netlify Blobs tárolja, az állapotot a `/api/backtest-status` adja.
- Feltevések: belépés a jelzés utáni 1H nyitáson, 0,05% csúszás, 0,1% díj/oldal, TP1-nél fél pozíció zár és a stop break-even-re kerül, stop+cél egy gyertyában = stop, 14 napos időkorlát, 1% kockázat, max. 3% összes, USD/HUF 340.
- Változatok: stop 2,0 (alap), 1,5, 2,5, 3,0 ×ATR, TP 2R/4R, ADX 25. A 3 éves futás alapján az alap stop 2,0×ATR lett.
- Figyelem: kevés ügylet és ~2 év adat mellett a hangolás könnyen túlilleszt. Nem pénzügyi tanács.

## 5. szakasz: papírkereskedés

- `netlify/functions/tick.mjs` óránként (:07) lefut (csak production telepítésen): élő OKX adat -> elemzés -> papír pozíciók frissítése -> mentés Netlify Blobs-ba.
- A jelzésre a következő 1H gyertya nyitásán lépünk be (mint a visszatesztben), 0,05% csúszás, 0,1% díj, TP1-nél fél pozíció, break-even stop, 14 napos időkorlát, 3% összkockázat, kriptóból max. 2.
- `/api/paper` adja az állapotot (POST `?run=1`: azonnali frissítés). A jelzések kulcs szerint nem duplázódnak.
- Pénzt nem mozgat, értesítést még nem küld.
