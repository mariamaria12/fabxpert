# Proiecte

## Cum adaug un proiect?
📍 Proiecte → „Proiect nou”
Obligatorii sunt Nume, Cod și Client. Restul se pot completa mai târziu. Dacă clientul nu există, îl adaugi direct din câmpul Client.

## Cum completez un proiect dintr-un rând de Excel?
📍 Proiecte → „Proiect nou” → „Prepopulează din Excel”
Lipești rândul copiat din registrul de comenzi. Verifică apoi câmpurile: ce nu s-a putut citi rămâne gol și e semnalat.

## Cum modific sau șterg un proiect?
Apeși creionul de pe rândul sau cardul lui. „Șterge proiectul” e în josul formularului. Codul unui proiect șters nu se poate refolosi.

## Ce înseamnă statusurile proiectului?
- **În pregătire**: încă nu se lucrează.
- **În producție**: se lucrează.
- **Suspendat**: oprit temporar.
- **Finalizat**: încheiat. Se memorează data, proiectul iese de pe Panou și intră în rapoarte.

## Cum fac un proiect vizibil pe telefon la „În hală”?
Bifezi **„Gata de execuție”** pe proiect.
📍 Proiecte → editezi proiectul
Bifa se schimbă și automat: la fixare, la anularea fixării și la schimbarea statusului devine bifată doar dacă proiectul e fixat și „În producție”. După o astfel de schimbare, verifică bifa.

## Cum fac un proiect vizibil la „Pe șantier”?
Bifezi **„Pe șantier”** pe proiect. Când se termină montajul, scoți bifa.
📍 Proiecte → editezi proiectul
Nu depinde de status, de fixare sau de „Gata de execuție”. Un proiect poate fi în hală și pe șantier în același timp.

## Cum aleg cine vede un proiect?
La **„Vizibil pentru”** alegi funcțiile. Gol înseamnă toți angajații interni.
📍 Proiecte → editezi proiectul
Colaboratorii externi și conturile cu „Vede doar proiecte alocate specific” văd proiectul doar dacă funcția lor e aleasă aici.

## De ce nu vede un angajat un proiect pe telefon?
Verifică pe rând:
1. „Gata de execuție” e bifat (pentru „În hală”) sau „Pe șantier” (pentru „Pe șantier”). „Gata de execuție” se poate debifa singur când anulezi fixarea sau schimbi statusul.
2. „Vizibil pentru” e gol sau include funcția lui.
3. Dacă e extern sau are „Vede doar proiecte alocate specific”, funcția lui trebuie aleasă explicit.
4. Omul a ales locul potrivit la „Unde lucrezi?”.
5. A reîmprospătat lista cu butonul de lângă „Alege proiectul”.

## Ce este proiectul intern și cum îl creez?
Ține orele care nu aparțin unei lucrări: curățenie, administrativ, drumuri.
📍 Proiecte → „Proiect nou” → bifezi **„Proiect intern”**
De obicei ajunge unul singur, de exemplu cu numele „Fără proiect” și codul INTERN. Statusul nu contează. Îl văd toți angajații, inclusiv colaboratorii externi, dar nu apare în lista obișnuită de proiecte, pe cardurile din Panou sau în rapoartele pe proiect.

## Pot avea mai multe proiecte interne?
Da, dar fă-o doar dacă ai nevoie de ore ținute separat pe proiect. La „Fără proiect” și „Alt șantier”, angajatul alege întâi pe care proiect intern trec orele, apoi activitatea. Cu unul singur, pasul acesta lipsește. Dacă vrei doar să deosebești felul muncii (curățenie, administrativ), adaugă activități, nu proiecte.

## Pot pune un proiect intern pe șantier?
Da. Bifezi și **„Pe șantier”** pe el, iar angajații îl văd cu numele lui în lista „Pe șantier”. Atunci nu mai apare la „Fără proiect”. Ca „Fără proiect” și „Alt șantier” să rămână pe telefon, ai nevoie de încă un proiect intern, fără bifa „Pe șantier”.

## Unde găsesc proiectul intern după ce l-am creat?
📍 Proiecte → filtrul **„Interne”**

## Cum caut și filtrez proiectele?
📍 Proiecte
Cauți după denumire, cod sau client, cu sau fără diacritice. Poți filtra după status, vizibilitate, „Gata de execuție”, „Pe șantier” și „Interne”. Butoanele Tabel / Detaliat schimbă afișarea.

## Cum se calculează progresul unui proiect?
Din lista de ansamble: bucățile făcute în pontaje, plus cele marcate manual, cântărite după greutate și activitate. Nu e media procentelor pe activități. Fără listă de ansamble, vezi doar orele logate.

## Cum scot o activitate din progresul unui proiect?
De exemplu vopsirea, la un proiect zincat: o debifezi la **„Activități cu ansamble”**.
📍 Proiecte → editezi proiectul
Pe ea se pontează apoi doar ore. Bucățile deja logate se păstrează și revin dacă o bifezi din nou.

## De ce nu pot modifica greutatea proiectului?
Pentru că se calculează din lista de ansamble: bucăți × greutate pe bucată. Corectezi greutățile în listă.

## Ce înseamnă complexitatea C1–C4?
Câte piese are o tonă: C1 până la 50, C2 până la 150, C3 până la 300, C4 peste 300. Se completează la importul listei, dacă fișierul are foaia „Detaliere ansamble”, sau manual. Nu influențează progresul.

## Cum văd fișa unui proiect?
Apeși „Deschide fișa proiectului” pe rând. Arată orele pe activitate și pe om, greutatea, consumul și progresul pe ansamble. Eficiența apare doar după finalizare.
