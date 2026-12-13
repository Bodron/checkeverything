# Booking: integrarea oficială și diagnosticul browserului

## Calea curentă: Demand API v3.3

Aplicația folosește acum adaptorul `scripts/booking-demand-search.mjs`, care comunică numai cu endpointurile oficiale Demand API: `/common/autocomplete`, `/accommodations/search`, `/accommodations/details`. În absența credențialelor, returnează imediat indisponibilitatea integrării, fără să lanseze un browser.

Sunt necesare un cont Managed Affiliate Partner aprobat, tokenul Demand API și Affiliate ID. Pașii oficiali: https://developers.booking.com/demand/docs/getting-started/prerequisites. Accesul MCP Booking necesită aceleași credențiale; nu este o variantă anonimă precum conectorul Kiwi testat.

Configurația serverului este documentată în `.env.travel.example`: `BOOKING_DEMAND_API_KEY`, `BOOKING_AFFILIATE_ID`, `BOOKING_DEMAND_ENVIRONMENT` și `BOOKING_BOOKER_COUNTRY`. Datele de test și ofertele din sandbox nu sunt prezentate ca tarife live. Cheile rămân pe server și nu sunt incluse în răspunsuri, erori sau URL-uri.

Adaptorul rezolvă identificatorul orașului din autocomplete, cere exact perioada și numărul de adulți selectate, caută o cameră fără copii și folosește `price.total.booker_currency`, cu moneda declarată de API. Numele și fotografiile sunt corelate după identificatorul proprietății. Destinațiile ambigue sunt respinse și pot fi clarificate cu țara după virgulă. Nu se persistă și nu se cache-uiesc tarifele API.

Integrarea este testată cu răspunsuri simulate conform documentației v3.3, inclusiv autorizare, limite de trafic, rezultate goale și sandbox. Nu există credențiale Booking în proiect; testarea live a Demand API și activarea producției rămân blocate de accesul de partener.

## Istoricul verificării formularului public

Verificare locală din 13 decembrie 2026, folosind numai navigarea publică și formularul Booking, fără autentificare sau API partener.

## Criterii trimise

| Parametru | Valoare verificată |
| --- | --- |
| Destinație | Brașov, România |
| `dest_id` | `-1153613` |
| `dest_type` | `city` |
| `checkin` | `2027-02-20` |
| `checkout` | `2027-02-22` |
| `group_adults` | `2` |
| `no_rooms` | `1` |
| `group_children` | `0` |
| `selected_currency` | `RON` |

URL-ul inițial al aplicației conține `ss` (textul destinației), datele, adulții, camerele, copiii și moneda. Nu conține încă identificatorul destinației. Adaptorul selectează destinația din autocomplete, iar formularul Booking adaugă perechea `dest_id`/`dest_type`. Aceeași pereche apare în metadatele publice ale paginii de oraș Booking.

Au fost verificate ambele variante: navigarea directă cu identificatorul corect și completarea formularului propriu Booking, inclusiv calendarul. Formularul a generat cererea cu destinația și datele corecte, dar răspunsul a redirecționat tot către pagina orașului.

Autocomplete afișează inițial destinații populare. Adaptorul a fost corectat să aștepte o sugestie care corespunde textului introdus înainte să selecteze sau să declare destinația nerezolvată.

## Răspuns observat

1. `GET /searchresults.en-gb.html` cu criteriile de mai sus: HTTP `202` de la CloudFront, interstițialul JavaScript al site-ului.
2. După procesarea normală în browser, aceeași căutare: HTTP `301`, cu `Location: /city/ro/brasov.en-gb.html`.
3. Pagina orașului: HTTP `200`, fără date de sejur în URL, fără carduri `property-card` și fără tarife pentru perioada selectată.

Metadatele `booking-verification` din răspuns clasifică traficul cu `ut: "bot"`. În pagina de căutare fără destinație rezolvată, starea SSR conține datele cerute, `nbAdults: 2`, `nbRooms: 1`, rezultatul `Redirect` și `destId: 0`. Pentru navigarea cu identificatorul corect, serverul returnează direct redirecționarea HTTP spre oraș.

A fost observat și `doAvailabilityCheck: false`. Acest flag, luat separat, nu demonstrează o restricție și nu este folosit pentru clasificarea erorii. Diagnosticul folosește împreună verdictul explicit `bot`, redirecționarea și lipsa cardurilor.

Prin urmare, în cazul verificat nu lipsesc datele sau identificatorul din cererea finală. Nici parserul de preț nu are rezultate pe care să le citească: primește pagina de oraș în locul paginii cu ofertele sejurului. Nu s-a confirmat existența unor tarife Booking accesibile acestei sesiuni automate.

## Schimbări în aplicație

`scripts/booking-response.mjs` citește verdictul și starea căutării, cu protecție pentru date absente sau JSON invalid. Nu returnează obiectul brut de verificare: acesta poate conține IP și date de sesiune.

Adaptorul raportează acum `access: "blocked"` când răspunsul confirmă trafic `bot`, redirecționare și lipsa ofertelor. O căutare validă fără rezultate rămâne distinctă de această situație. Mesajul afișat explică faptul că Booking a identificat accesul automat și a returnat o pagină fără tarife.

Verificarea prin apel direct al endpointului intern GraphQL a fost respinsă de aprobarea automată ca posibilă ocolire a redirecționării impuse traficului automat; nu a fost executată și nu este folosită de adaptor.

## Verificări

```sh
node --test scripts/booking-response.test.mjs scripts/travel-providers.test.mjs scripts/travel-search.test.mjs
npx tsc --noEmit
npx eslint scripts/booking-response.mjs scripts/booking-response.test.mjs scripts/live-travel-providers.mjs
```
