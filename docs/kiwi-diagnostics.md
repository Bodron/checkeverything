# Kiwi: integrarea oficială și diagnosticul browserului

## Integrare funcțională prin MCP

Pe 13 decembrie 2026 a fost verificat conectorul oficial public `https://mcp.kiwi.com`, documentat de Kiwi la https://www.kiwi.com/stories/kiwi-mcp-connector/.

Aplicația folosește acum acest conector prin `scripts/kiwi-mcp-search.mjs`: inițializare MCP, notificare de inițializare, descoperirea schemei și apelul instrumentului declarat read-only `search-flight`. Nu sunt folosite instrumentele de feedback sau rezervare.

Căutarea IAS–BUH pentru 20–22 februarie 2027, doi adulți, clasa economic, fără flexibilitate, a returnat 15 itinerare. Primul preț a fost 999 RON total pentru doi adulți. Rezultatele au fost verificate și prin `/api/travel-search` și în interfața aplicației. Nu este necesară o cheie Tequila pentru conectorul testat. Acceptarea unor volume comerciale și limitele de trafic ale conectorului trebuie confirmate cu Kiwi înainte de a presupune capacitate nelimitată.

Adaptorul verifică pasagerii, datele, aeroporturile/codurile de oraș, tipul dus/dus-întors, moneda, prețul numeric și domeniul linkului de rezervare. Prețul primit este totalul grupului și nu este multiplicat încă o dată cu numărul de adulți. Protocolul acceptă JSON și SSE fragmentat, anulează fluxul după răspunsul cerut și nu expune identificatori de sesiune.

Nu se mai lansează Chromium pentru Kiwi. Problemele de browser de mai jos rămân istoricul diagnosticului, nu calea de integrare curentă.

## Istoricul verificării paginii publice

Verificare locală din 13 decembrie 2026. Au fost folosite numai pagini publice și redirecționările lor normale, fără apeluri directe la API-uri interne, schimbarea identității browserului sau soluționarea verificărilor.

## Linkul primit și linkul generat

Linkul primit de la utilizator este:

https://www.kiwi.com/en/search/results/iasi-romania/bucharest-romania/

Acesta caută orașele Iași–București, fără date fixate. HTML-ul public afișează implicit un pasager și modul dus-întors. Nu este aceeași căutare cu una pe date exacte și doi adulți.

Pentru criteriile Iași–București, 20–22 februarie 2027, doi adulți, generatorul aplicației trimitea `from=IAS`, `to=OTP`, `departure=2027-02-20`, `return=2027-02-22`, `adults=2`, `currency=RON`, `lang=en` prin `/deep`.

A fost corectată diferența de destinație: când utilizatorul scrie București/Bucharest, Kiwi primește acum codul de oraș `BUH`, care include toate aeroporturile. Dacă utilizatorul scrie explicit `OTP` sau `BBU`, acel aeroport este păstrat.

## Ce confirmă pagina Kiwi

Cererea HTTP normală, fără autentificare și fără antete de impersonare, primește:

- HTTP 302 de la `/deep`, către ruta publică `/en/searchDeep`;
- apoi HTTP 200 la `/en/search/results/iasi-international-iasi-romania/bucharest-romania/2027-02-20/2027-02-22/`;
- `adults=2`, `currency=ron` în URL-ul final;
- `From Iași IAS`, `To Bucharest`, `PassengersField-note-2` în formular;
- câmpurile de dată `Sat 20 Feb` și `Mon 22 Feb`.

Prin urmare, ruta, perioada și numărul de adulți sunt păstrate de Kiwi. Pentru `to=OTP`, site-ul păstrează de asemenea toate criteriile, dar destinația devine strict Henri Coandă.

HTML-ul HTTP 200 conține formularul și lista de rezultate goală, fără carduri de ofertă. Prețurile necesită executarea aplicației JavaScript; pagina primită nu permite confirmarea tarifelor.

## Diferența în browserul automat

În Chromium-ul folosit de adaptor, toate paginile verificate răspund HTTP 403 cu corp gol:

- pagina principală `/ro/`;
- `/deep` cu criteriile aplicației;
- exact linkul utilizatorului, fără date;
- pagina publică de rezultate pe date exacte.

Răspunsul provine de la conexiunea HTTPS Kiwi și nu este un răspuns JSON de validare a criteriilor. Nu există formular sau carduri pe care parserul să le citească în acest browser. Faptul că inclusiv linkul utilizatorului și pagina principală răspund identic exclude parametrii de căutare drept cauză a acestui HTTP 403.

Corectarea `OTP` → `BUH` aliniază căutarea la orașul cerut, dar nu rezolvă refuzul browserului automat. La momentul acestui test de browser, preluarea live a prețurilor Kiwi era neconfirmată; funcționarea site-ului în browserul utilizatorului nu garantează acces din Chromium-ul serverului.

## Teste

```sh
node --test scripts/kiwi-mcp-search.test.mjs scripts/travel-urls.test.mjs scripts/travel-providers.test.mjs scripts/travel-search.test.mjs scripts/booking-response.test.mjs
npx tsc --noEmit
npx eslint lib/travel-search.ts scripts/travel-urls.test.mjs
```
