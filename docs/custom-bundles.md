# Căutarea în bundle-uri personalizate

Bundle-urile rămân private și sunt încărcate prin `/api/bundles` pentru sesiunea autentificată. Nu este necesară recrearea unui bundle pentru actualizarea colectorului sau a siglei unui magazin.

## Creare, editare și iconițe

În „Contul meu → Bundleurile mele”, fiecare bundle are butoane „Editează” și „Șterge”. Editorul permite redenumirea și modificarea listei de 1–5 URL-uri. `PATCH /api/bundles` verifică originea și proprietarul, actualizând același document, fără duplicare. Magazinele nemodificate își păstrează metoda de colectare și șablonul deja descoperite; schimbarea URL-ului resetează această configurație.

La creare și editare, magazinele noi fără colector predefinit sunt verificate prin `scripts/store-logo.mjs`. Se citesc iconițele declarate în HTML (`apple-touch-icon`, `icon`), inclusiv cele găzduite pe CDN. URL-ul imaginii este salvat în `logoUrl` numai după validarea HTTPS, DNS public, redirecturilor, tipului și dimensiunii răspunsului. Verificarea durează maximum 6 secunde pe site și rulează în paralel între magazine. Eșecurile nu blochează salvarea.

`SourceLogo` preferă siglele locale existente, apoi iconița detectată, favicon-ul de la rădăcina site-ului și serviciul Google. Bundle-urile vechi își pot completa iconițele lipsă prin „Editează → Salvează modificările”. Această detectare privește iconița site-ului; nu garantează existența unei sigle de brand la rezoluție mare sau integrarea căutării produselor pentru orice magazin.

## ASOS și END

`scripts/custom-store.mjs` verifică robots.txt și selectează colectorul dedicat din `custom-fashion-search.mjs` pentru domeniile exacte `asos.com` și `endclothing.com`, inclusiv variantele `www`. Șabloanele generice salvate anterior sunt ignorate pentru aceste magazine.

- ASOS: formularul public trimite `q` la `/search/`. Colectorul citește cardurile `li[id^="product-"]`, numele produsului, prețul curent din eticheta accesibilă, moneda și fotografia. Cardurile lazy nu conțin `img`: fotografia lor este recuperată după ID din JSON-ul public `window.asos.plp._data`, fără executarea scripturilor. Urmărește linkul „Load more” numai pe aceeași origine, cale și căutare. Prețul anterior reducerii nu înlocuiește prețul curent.
- END: pagina publică `/search?q=...` încarcă produsele prin Algolia. Configurația JSON publicată în HTML furnizează aplicația, cheia publică de căutare, prefixul indexului și moneda de bază. Nu se execută JavaScript pentru extragerea configurației și nu sunt necesare chei private. Se apelează numai operația publică de căutare `/1/indexes/*/queries`, cu `distinct=true`, `inventory_available:true`, pagină și query. Prețul provine din `market_pricing_<moneda>.price`; câmpul de bază `price` poate fi zero.

Citirea folosește validarea HTTPS, verificarea DNS pentru adrese publice, conexiunea fixată la IP-ul verificat, limita de 4 MB și semnalul de anulare din colectorul existent. Cererile POST sunt construite exclusiv de adaptorul END pentru operația Algolia de căutare; browserul generic continuă să blocheze POST. Redirecturile cererilor POST nu sunt urmate. Nu sunt apelate operații de coș, cont sau checkout.

Se colectează maximum 10 pagini de produse pe magazin în limita celor 120 de secunde ale căutării personalizate. Ofertele apar progresiv; atingerea limitei produce `coverage: partial`. Erorile ulterioare păstrează ofertele deja citite. Prețurile păstrează moneda primită, fără conversie sau livrare; configurarea curentă implicită este GBP.

Siglele oficiale sunt salvate în `public/store-logos/asos.png` și `end.png`. Manifestul le asociază ID-urilor stabile calculate din domeniu. Celelalte magazine personalizate încearcă favicon-ul propriu și apoi serviciul Google de favicon-uri.

Fotografiile ASOS sunt afișate prin `next/image`, cu dimensiuni responsive și cache, deoarece încărcarea directă din browser poate eșua cu `ERR_BLOCKED_BY_ORB`. Este permis exclusiv CDN-ul HTTPS `images.asos-media.com/products/**`, cu redirecturi dezactivate. Celelalte fotografii păstrează încărcarea directă existentă.

## Verificare

`node --test scripts/custom-store.test.mjs scripts/custom-fashion-search.test.mjs`

Fixture-urile ASOS/END sunt fragmente ale răspunsurilor publice observate pentru „hoodie”, fără configurație de sesiune sau chei. Testele acoperă prețuri reduse, monede, prețul END pe piață, deduplicare, paginare, reutilizarea bundle-urilor existente, păstrarea rezultatelor după erori și continuarea căutării după un șablon generic fără rezultate.
