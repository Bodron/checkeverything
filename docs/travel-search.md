# Căutări de călătorii

Formularul trimite câte o cerere independentă la `/api/travel-search` pentru fiecare sursă din categorie. Rezultatele sosesc separat, sunt filtrabile după site, iar erorile unei surse nu elimină ofertele celorlalte. Oprirea anulează cererile restante și păstrează ofertele deja primite. Modificarea criteriilor anulează și elimină rezultatele vechi.

## Adaptoare

- Travelminit: HTML, cu verificarea nopților și adulților din fiecare tarif.
- Airbnb: rezultate randate, cu verificarea datelor și adulților din linkul fiecărei cazări; citește totalul accesibil după reduceri, nu plata inițială sau tariful pe noapte.
- Booking: Demand API oficial v3.3, cu rezolvarea orașului, căutare după perioadă/adulți și corelarea numelor/fotografiilor după ID; configurare în `.env.travel.example`. Necesită acces partener aprobat. Fără credențiale nu se lansează browser și nu se pretinde că există tarife live.
- Vola: deschide căutarea cu rută, date și pasageri, apoi colectează răspunsurile publice ale paginii la `gateway/discover` și cererile de polling asociate aceleiași căutări. Confirmă criteriile din cererea inițială și ruta/datele fiecărui itinerar. Cumulează loturile după itinerar; prețul fiecărui bilet este deja pentru întregul grup, iar taxa de serviciu se adaugă o singură dată. Cardurile demonstrative din timpul încărcării nu sunt folosite.
- Google Flights: adaptorul existent, cu validarea rutei, datelor și pasagerilor.
- Kiwi: conectorul MCP oficial public, cu schema `search-flight` descoperită și verificată la fiecare sesiune, argumente exacte și rezultate structurate. Nu folosește Chromium.
- Skyscanner: căutări cu date și adulți în URL și parsarea cardurilor de itinerar, cu normalizarea tarifelor explicit marcate pe persoană la întregul grup. Un tarif cu bază de calcul neclară este respins.

Moneda originală este păstrată. Sortarea se face în aceeași monedă, cu grupare după monedă; nu se compară numeric EUR cu RON. Prețurile sunt oferte de căutare, nu rezervări. Rezultatele sunt marcate ca acoperire parțială.

## Verificare live și limite observate

În verificarea locală din 13 decembrie 2026, Travelminit și Airbnb au returnat tarife pentru Brașov, iar Vola a returnat sute de itinerare pentru IAS–Roma, 20–22 februarie 2027, doi adulți.

Kiwi a returnat ulterior 15 oferte prin conectorul oficial MCP, inclusiv un itinerar IAS–București dus-întors la 999 RON total pentru doi adulți. Interfața a fost verificată cu aceste rezultate live.

Booking a redirecționat formularul public spre pagina orașului fără tarife. Calea curentă este Demand API v3.3, pregătită și testată cu răspunsuri simulate; accesul live necesită credențialele unui partener aprobat, încă neconfigurate. Skyscanner a cerut verificare în browser, iar Google poate cere, de asemenea, verificare. Aceste stări rămân distincte de o căutare validă fără rezultate. Vezi rapoartele `booking-diagnostics.md` și `kiwi-diagnostics.md`.

Serverul are nevoie de Playwright și Chromium (`npx playwright install chromium`), acces la internet și resurse pentru browsere. Adaptoarele noi folosesc cel mult două browsere simultan, cu coadă și anulare. Fiecare sursă are termen limită; nu este necesar ca toate să răspundă pentru afișarea ofertelor. Nu se rezolvă automat CAPTCHA-uri.

## Teste

```sh
node --test scripts/travel-search.test.mjs scripts/travel-providers.test.mjs scripts/kiwi-mcp-search.test.mjs scripts/booking-demand-search.test.mjs scripts/travel-urls.test.mjs scripts/booking-response.test.mjs
npx tsc --noEmit
npx eslint components/travel-results.tsx lib/travel-search.ts app/api/travel-search/route.ts scripts/live-travel-providers.mjs scripts/travel-providers.test.mjs scripts/travel-results-smoke.mjs
```

Cu serverul local pornit, testul de browser folosește răspunsuri simulate și verifică agregarea, progresul independent, filtrarea, izolarea erorilor, monedele, anularea și dimensiunea mobilă:

```sh
node scripts/travel-results-smoke.mjs
```
