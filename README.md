# Poftă

Comparator de prețuri din meniurile publice Wolt, Glovo și Iași Delivery pentru Iași. Interfața folosește Next.js și shadcn/ui. Crawlee extrage meniurile din paginile publice, prin Cheerio pentru Wolt și Glovo și prin Playwright pentru Iași Delivery.

## Pornire locală

```bash
npm ci
npx playwright install chromium
npm run dev
```

Deschide [localhost:3000](http://localhost:3000), alege un bundle și scrie ce vrei să cauți. Bundle-urile publice de cumpărături, anunțuri și livrare caută mai întâi în catalog. Butonul „Verifică live” pornește verificarea la surse și afișează rezultatele pe măsură ce apar. Configurația bundle-urilor este în `lib/catalog-types.ts`.

Wolt folosește căutarea publică de produse. Glovo caută în magazine și restaurante descoperite în directoarele publice. Iași Delivery verifică pagini de restaurante și Click Market. Cu un buget de pagini pe sursă, rezultatele pot fi parțiale. Prețurile sunt cele afișate public, fără taxe de livrare și fără verificare pentru o adresă.

Pachetul Haine conține Zara, Bershka, H&M și Massimo Dutti. La verificarea live, aplicația trimite termenul introdus către căutarea publică a fiecărui magazin, prin Crawlee și Playwright. Produsele, prețurile, linkurile și imaginile provin din pagina încărcată atunci. Rezultatele se afișează pe măsură ce răspunde fiecare magazin.

Colectoarele folosesc momentan piața România și prețuri în RON. La H&M se afișează prețul public, inclusiv atunci când pagina prezintă separat o ofertă pentru membri. La Bershka, seturile care afișează un interval de prețuri pentru piese separate sunt omise. Massimo Dutti este căutat prin formular, cu verificarea răspunsului pentru termenul trimis. Colectarea continuă prin derulare și pagina următoare. Massimo Dutti verifică femei și bărbați și păstrează variantele `pelement` pe care magazinul le numără separat. Zara parcurge secțiunile disponibile. Magazinele pot returna și produse recomandate sau potriviri aproximative.

Căutarea hainelor pornește implicit browsere cu interfață, fără cont. `ZARA_HEADLESS=1` și `CLOTHING_HEADLESS=1` selectează rularea fără interfață pentru Zara, respectiv celelalte trei magazine. Zara a returnat HTTP 403 în modul fără interfață la testele locale. Pentru un server fără ecran, browserele cu interfață necesită un display virtual și validare în acel mediu. Un răspuns de autentificare, verificare sau blocare apare ca stare de acces limitat în aplicație.

Scripturile vechi de import din `scripts/refresh-clothing.mjs` rămân disponibile separat. Temu și SHEIN nu mai sunt în pachetul activ de haine.

## Căutare în anunțuri

Pachetul Anunțuri caută live pe OLX, Autovit, LaJumate și Facebook Marketplace. Fiecare sursă primește termenul introdus. OLX și LaJumate caută în România, Autovit în autoturisme, iar Facebook în zona București și raza furnizată de pagina sa publică. Autovit poate întoarce zero rezultate pentru produse precum PlayStation 5. Pachetul afișează localitatea fiecărui anunț când sursa o furnizează.

Colectorul parcurge paginile și încărcarea prin derulare, prin Crawlee și Playwright, fără cont sau catalog importat. Verifică titlurile pentru termenii căutați și recunoaște aliasuri precum PS5 și PlayStation 5. Ofertele fără preț numeric, precum schimburile, sunt omise. Prețurile în EUR și RON sunt păstrate și sortate în grupuri separate, fără conversie valutară. La Autovit se citește prețul brut al vehiculului, separat de prețul net și ratele de finanțare. LaJumate afișează uneori imagini generice în locul fotografiei, care sunt omise.

Browserul standard pornește cu interfață, iar `MARKETPLACE_HEADLESS=1` selectează rularea fără interfață. Facebook poate cere cookie-uri, autentificare sau verificare în alte sesiuni; interfața afișează starea de acces și linkul căutării directe. Nu sunt rezolvate automat CAPTCHA-uri și nu se păstrează o sesiune de cont. Rularea în producție necesită validare în mediul de găzduire.

Testele extractorului se rulează cu `node --test scripts/marketplace-parsers.test.mjs`.

## Progres și acoperirea căutării

Interfața folosește `/api/live-search?stream=1`, care transmite evenimente NDJSON `progress`, `result` și `error`. Ofertele apar înainte să se termine colectarea, iar numărătoarea crește pe măsură ce sunt citite paginile. Dacă sursa raportează un total, interfața afișează și acest total. Butonul „Arată mai multe” afișează ofertele deja primite; colectarea următoarelor pagini rulează separat în fundal. „Oprește colectarea” păstrează rezultatele primite și le marchează parțiale. O căutare nouă anulează colectarea anterioară.

Rezultatele includ `coverage` (`collecting`, `complete`, `partial`) și opțional `totalAvailable`. Nu există o limită fixă de o pagină sau de 36/40 de produse. Colectarea se oprește la epuizarea listei publice, anulare, lipsa progresului, blocarea sursei ori limita de 15 minute a operațiunii. O întrerupere păstrează produsele deja citite. Facebook este marcat parțial deoarece fluxul public nu garantează accesul la întregul inventar. Listele se pot modifica în timpul colectării, iar magazinele pot include variante distincte, produse fără preț sau recomandări.

Testele de paginare și păstrare a variantelor se rulează cu `node --test scripts/search-pagination.test.mjs`.

## Electronice și electrocasnice

Pachetul „Electronice & Electrocasnice” caută pe eMAG, Altex, Flanco, evoMAG și PC Garage, cu rezultate progresive și paginare. Prețurile sunt integrale, în RON, fără transport și reduceri condiționate; extractorul evită ratele, prețurile vechi și prețurile de listă. Produsele pot include accesorii și oferte fără stoc, conform căutării magazinului. Disponibilitatea este afișată când există.

Stările nou, resigilat, recondiționat și utilizat se păstrează separat. Când listarea și detaliile nu precizează starea sau vânzătorul, interfața arată informația ca nespecificată. Detaliile publice sunt verificate cu maximum două cereri simultane pe sursă, pentru a completa EAN, codul producătorului, marca, starea și vânzătorul. `ELECTRONICS_DETAILS=0` dezactivează verificarea detaliilor. Identificatorii interni ai magazinului nu sunt folosiți ca EAN sau coduri de producător.

Gruparea cere EAN valid ori marcă plus cod de producător și aceeași stare cunoscută. Configurațiile cu capacități, culori sau ediții explicit diferite rămân separate. Titlurile asemănătoare nu sunt suficiente. În lipsa identificatorilor, ofertele rămân individuale. Gruparea și filtrul de stare sunt disponibile în interfață.

Flanco poate redirecționa „PlayStation 5” către o pagină promoțională. În acest caz se verifică categoria de console legată de acea pagină și rezultatul se marchează parțial; o verificare sau blocare a categoriei apare explicit. eMAG poate opri paginarea fără rezultate noi, caz în care colectarea se marchează parțial. Accesul efectiv se poate schimba între căutări.

Browserul pornește cu interfață, fără cont. `ELECTRONICS_HEADLESS=1` selectează rularea fără interfață. Testele sunt în `scripts/electronics-search.test.mjs` și se rulează cu `node --test scripts/electronics-search.test.mjs`.

## Conturi cu email și parolă

Butonul „Conectează-te” din antet duce la `/conectare`. Conturile noi se creează din `/inregistrare`, cu nume opțional și parolă de minimum 12 caractere. După conectare, `/cont` afișează numele și emailul utilizatorului. Căutarea rămâne publică. Pagina de cont validează sesiunea pe server, iar deconectarea invalidează sesiunea în baza de date.

Autentificarea folosește Better Auth și MongoDB, cu colecții separate `authUsers`, `authAccounts`, `authSessions`, `authVerifications` și `authRateLimits`. Parolele sunt hash-uite de bibliotecă. Sesiunile folosesc cookie-uri HttpOnly și SameSite; pe HTTPS sunt securizate. Sesiunea persistentă durează cel mult șapte zile, cu actualizare la utilizare. Debifarea „Rămâi conectat” solicită un cookie de sesiune.

Configurația locală este în `.env.local`, ignorat de Git. Variabile necesare:

- `MONGODB_URI`, opțional `MONGODB_DB` (implicit `pofta`).
- `BETTER_AUTH_SECRET`, secret aleator de minimum 32 de caractere, stabil între reporniri.
- `BETTER_AUTH_URL`, adresa aplicației, local `http://localhost:3000`; în producție se configurează domeniul HTTPS real.

Rate limiting-ul este activ inclusiv local și este păstrat în MongoDB. Implicit nu se acordă încredere headerelor IP furnizate de client, iar cererile fără IP valid împart contorul. În producție, `AUTH_TRUSTED_IP_HEADER` se configurează numai cu headerul înlocuit de proxy-ul de încredere, cu acces direct la server blocat. Nu se activează furnizori externi de conectare, verificarea adresei email sau trimiterea de emailuri pentru resetarea parolei. Aceste fluxuri necesită configurarea separată a unui serviciu de email.

Cu serverul local pornit, `node scripts/auth-smoke.mjs` verifică înregistrarea, respingerea parolelor scurte și greșite, protecția paginii de cont, originea cererilor, cookie-urile, persistența și revocarea sesiunii și limitarea încercărilor. Scriptul creează un cont temporar `example.invalid` și elimină datele acestuia la final. Proba de rate limiting poate bloca local conectările timp de maximum un minut.

## Actualizarea meniurilor

```bash
npx playwright install chromium
npm run scrape
```

Poți actualiza o singură platformă cu `npm run scrape -- wolt`, `npm run scrape -- glovo` sau `npm run scrape -- iasi`. Dacă o pagină eșuează, importul păstrează datele anterioare ale meniului și semnalează actualizarea incompletă prin codul de ieșire. Importul descoperă restaurante în directoarele publice din `scripts/menu-directories.mjs`. Implicit încearcă până la 32 de meniuri per platformă la fiecare rulare. Poți configura limita cu `SCRAPE_MAX_MENUS` (între 4 și 100).

Pentru MongoDB, setează `MONGODB_URI` și opțional `MONGODB_DB` în `.env.local`, apoi rulează importul și repornește aplicația. Fără o conexiune configurată, importul scrie catalogul local în `.catalog/iasi.json`.

Interfața citește snapshot-urile importate în MongoDB sau din directorul local al catalogului.

## Verificări

```bash
npm run lint
npm run build
```

## Căutare în catalog

`/api/catalog-search` caută în indexul local al instanței, pe pagini de 12 oferte. Încarcă datele incluse în proiect, importurile existente pentru Livrare și Haine și fișierele pregătite pentru celelalte surse publice. Instanța verifică actualizările în fundal. Prima pagină folosește un singur request HTTP, iar cererile de căutare în catalog nu pornesc colectori.

Pentru a publica un feed deja normalizat, rulează `node scripts/import-search-catalog.mjs feed.json`. Fișierul conține `source`, `updatedAt` și `offers`. Fiecare ofertă are un `id` unic în feed, `name`, `priceBani` și `url` HTTPS. Poți include `currency`, `image`, `category`, `brand`, `ean` și `mpn`. Scriptul publică atomic un snapshot complet pentru sursa respectivă, în `.catalog` sau în directorul `CATALOG_SEARCH_DIR`. Într-o instalare cu mai multe instanțe, fiecare trebuie să primească aceleași snapshot-uri.

Testele indexului se rulează cu `node --test scripts/catalog-index.test.mjs`.

## Capacitatea verificărilor live

Căutările live și cele de călătorie folosesc aceeași coadă în procesul Next.js. Interfața afișează sursele care așteaptă și pornește automat colectarea când se eliberează un loc. Termenul-limită al colectorului începe la pornire. Oprirea căutării eliberează locul cererii și anulează lucrările pe care nu le mai așteaptă niciun utilizator.

| Variabilă | Implicit | Limită per instanță |
| --- | ---: | --- |
| `SEARCH_MAX_REQUESTS` | 500 | Cereri pe surse acceptate, inclusiv cele în coadă |
| `SEARCH_MAX_ACTIVE` | 12 | Colectări active în total |
| `SEARCH_MAX_PER_SOURCE` | 2 | Colectări active pentru același site |
| `SEARCH_MAX_CUSTOM` | 2 | Colectări generice active pentru site-uri adăugate în bundle-uri |
| `SEARCH_MAX_TRAVEL` | 4 | Colectări active pentru cazări și zboruri |

Un bundle are cel mult cinci surse, deci 500 de locuri acoperă un val de 100 de căutări complete când instanța pornește fără alte cereri. Peste limită, API-ul răspunde cu HTTP 503 și `Retry-After`. Limitele se citesc la pornirea instanței. Coada este în memorie, iar clienții primesc actualizări prin conexiunea HTTP deschisă. Proxy-ul și găzduirea trebuie să permită durata de așteptare și de colectare.

Regresii pentru admitere, ordine și anulare: `node --test scripts/search-queue.test.mjs`.

### Bundleuri personale cu URL-uri

Utilizatorii autentificați pot folosi „Creează bundle” din „Contul meu”: nume, 1–5 URL-uri HTTPS, apoi salvare. Bundleurile sunt private, persistă în MongoDB (`userBundles`) și pot combina magazine din pachete diferite. Sunt permise maximum 20 de bundleuri per cont.

La prima căutare, domeniile deja integrate folosesc colectoarele dedicate. Pentru alte domenii, sistemul identifică formularul GET sau metadatele SearchAction și încearcă automat HTML prin HTTPS și randare Playwright; există și încercarea formularului din browser. Extrage produse din JSON-LD, microdate și carduri uzuale de magazin. Metoda și adresa căutării care întorc produse se salvează în configurația privată a magazinului. Următoarele căutări încearcă metoda salvată înaintea alternativei.

Colectorul generic verifică robots.txt, urmează linkurile `rel=next` până la 10 pagini și raportează acoperire parțială. Nu garantează compatibilitatea cu orice magazin sau preluarea tuturor rezultatelor: autentificarea, verificările de acces, formularele POST, căutările prin API-uri specifice și structurile HTML neidentificate pot necesita un colector dedicat. Prețurile în monede diferite se sortează separat. Nu se inventează produse când extragerea eșuează.

URL-urile noi sunt validate, adresele interne/IP-urile sunt respinse, iar DNS-ul este verificat și fixat la conexiune, inclusiv pentru redirecționări și resursele browserului. Browserul generic nu folosește sesiuni de utilizator și nu transmite cookie-uri sau credențiale către magazin. Verificarea automată se execută în contextul unei căutări, nu la simpla salvare a URL-ului. Maximum două colectări generice rulează simultan într-un proces; termenul maxim este de două minute per sursă.

Verificări: `node --test scripts/custom-store.test.mjs` și, cu serverul local pornit, `node scripts/bundles-smoke.mjs`. Testul de integrare creează două conturi temporare și verifică salvarea, recitirea, izolarea între conturi, originea cererilor și ștergerea bundleurilor, apoi elimină datele de test.

Zara respinge dialogul de cookie-uri înainte de navigarea între secțiuni și publică produsele deja citite înaintea schimbării secțiunii. Extracția și derularea folosesc lista activă de rezultate; previzualizările celorlalte secțiuni nu se numără încă o dată. Totalurile anunțate de site sunt raportate pe secțiuni. Facebook distinge o cerere vizibilă de autentificare și anunțurile ale căror date nu au putut fi citite de o căutare fără rezultate.

### Interfața CHECKEVERYTHING

Zona principală folosește componentele originale [Fluid Glass](https://reactbits.dev/components/fluid-glass) (`shape="lens"`) și [Option Wheel](https://reactbits.dev/components/option-wheel) din React Bits, adaptate pentru selecția bundleurilor, accesibilitate și React 19. Sursele și licența sunt păstrate în `components/react-bits/`. Lentila folosește WebGL2, se încarcă pe client și are titlu HTML de rezervă; nu necesită biblioteci grafice suplimentare. Rotița acceptă scroll, drag, click și tastele săgeată/Home/End. Bundleurile salvate ale contului apar în aceeași rotiță.

Logo-urile celor 16 surse din bundleuri sunt servite local din `public/store-logos/`. Proveniența fiecărui fișier este în `public/store-logos/sources.json`: pictogramele publicate de magazine și pictogramele lor de brand indexate public; Flanco și PC Garage folosesc logo-urile vectoriale din site-urile oficiale. Selectorul afișează sursele după numele bundleului, cu numele magazinului în textul alternativ și tooltip. Nu face cereri către servicii externe de logo-uri în browserul utilizatorului.
