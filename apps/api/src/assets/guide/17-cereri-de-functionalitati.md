# Cum ceri o funcționalitate nouă

## Cum cer o funcționalitate cu ajutorul lui Claude?
Copiezi în Claude promptul de mai jos și completezi ultima linie, cu vorbele tale:

```text
Vreau să cer ceva nou în FabXpert. Citește din ghid capitolele „cereri-de-functionalitati” și „arhitectura”, plus capitolul despre subiectul meu. Verifică întâi dacă se poate deja. Dacă nu, pune-mi întrebările care lipsesc, apoi scrie cererea pentru dezvoltator.

Ce am nevoie: ...
```

Primești un text gata de trimis dezvoltatorului. Spune problema, nu soluția: „nu știu cine a lucrat sâmbătă” ajută mai mult decât „vreau un buton”.

## Cum trebuie să lucreze Claude la o cerere?
1. **Verifică dacă există deja.** Caută în ghid. Dacă se poate, arată pașii și oprește-te; nu mai e nevoie de cerere.
2. **Află nevoia.** Cine are problema, cât de des, ce face azi în loc și ce decizie sau document depinde de ea.
3. **Pune doar întrebările fără de care cererea e neclară**, cel mult cinci, câte una sau două o dată, fără termeni tehnici.
4. **Caută un exemplu real** cu celelalte tool-uri: un proiect, o lună, câte cazuri sunt. Spune ce ai verificat și ce doar presupui.
5. **Compară cu regulile de bază** din capitolul „arhitectura”. Dacă cererea contrazice una, spune-i omului și notează în cerere.
6. **Scrie cererea** în formatul de mai jos. O cerere = o singură nevoie. Dacă sunt mai multe, scrie-le separat, în ordinea importanței.

Nu promite că se face, nu da termene sau costuri și nu inventa ecrane, câmpuri sau reguli. Soluția o alege dezvoltatorul; o idee a omului se trece la „Idee, opțional”. Nu pune în cerere parole, telefoane, e-mailuri, date medicale sau sume de plată.

## Ce format are cererea pentru dezvoltator?
Textul e și un prompt: dezvoltatorul îl poate da direct asistentului lui de programare. Claude îl scrie completat, într-un singur bloc de copiat, și lasă „nu știu” unde lipsește răspunsul.

```text
CERERE FABXPERT: [titlu scurt]
Tip: [funcționalitate nouă / schimbare de regulă / document / problemă]
Importanță: [blochează munca / ajută mult / ar fi util] · Termen, dacă există: [data și motivul]

NEVOIA
[Cine] trebuie să [ce], ca să [de ce]. Se întâmplă [cât de des].

CUM E AZI
Unde: [aplicația → pagina → fila]
Ce se întâmplă acum: [...]
Ce face omul în loc: [...]

CE AR TREBUI SĂ FIE POSIBIL
- [rezultatul, nu ecranul]

EXEMPLU CONCRET
[date reale sau un calcul complet: ce intră și ce trebuie să iasă]

CAZURI SPECIALE
- Date vechi și luni aprobate: [rămân / se schimbă / nu știu]
- [colaboratori externi, proiecte interne, proiecte fără ansamble, dacă e cazul]

REGULI ATINSE
[regula din ghid pe care o schimbă sau „niciuna găsită”]

CUM VERIFICĂM CĂ E GATA
- [un caz pe care îl poate încerca oricine]

IDEE, OPȚIONAL
[soluția la care s-a gândit omul]

VERIFICAT ÎN FABXPERT / PRESUPUS
[ce a confirmat Claude din date sau din ghid] / [ce e doar presupunere]

PENTRU ASISTENTUL DE PROGRAMARE
Textul descrie o nevoie, nu o specificație. Înainte de cod: verifică în proiect ce există deja și dacă presupunerile sunt corecte, spune ce nu e în regulă și propune varianta cea mai simplă. Așteaptă decizia dezvoltatorului înainte să implementezi.
```

## Cum arată o cerere bună?
```text
CERERE FABXPERT: Normativele în Excel
Tip: funcționalitate nouă
Importanță: ajută mult · Termen, dacă există: nu

NEVOIA
Biroul trebuie să folosească orele pe tonă în calculul ofertelor, ca să nu le mai copieze de mână. Se întâmplă la fiecare ofertă, cam de două ori pe săptămână.

CUM E AZI
Unde: Admin → Rapoarte → Normative
Ce se întâmplă acum: cifrele se văd doar pe ecran.
Ce face omul în loc: le copiază într-un Excel.

CE AR TREBUI SĂ FIE POSIBIL
- Cifrele afișate să ajungă într-un fișier Excel, pentru perioada aleasă.

EXEMPLU CONCRET
Pentru ultimele 12 luni: un rând pe activitate, cu aceleași cifre ca pe ecran.

CAZURI SPECIALE
- Date vechi și luni aprobate: nu se schimbă nimic.

REGULI ATINSE
Niciuna găsită.

CUM VERIFICĂM CĂ E GATA
- Descarc fișierul și cifrele sunt identice cu cele de pe ecran.

IDEE, OPȚIONAL
Un buton „Export Excel”, ca la Pontaj.

VERIFICAT ÎN FABXPERT / PRESUPUS
Rapoartele nu au export (din ghid) / frecvența e spusă de birou.
```

La final se adaugă și paragraful „PENTRU ASISTENTUL DE PROGRAMARE” din format.

## Cum raportez o problemă?
```text
Ceva nu merge în FabXpert. Citește din ghid „cereri-de-functionalitati” și capitolul potrivit. Verifică întâi dacă așa trebuie să funcționeze sau dacă lipsește o setare. Dacă pare o problemă, scrie raportul pentru dezvoltator: unde, cine, data și ora, pașii, ce a apărut, ce mă așteptam să apară, dacă se repetă.

Ce s-a întâmplat: ...
```
Adaugă o captură de ecran la mesajul către dezvoltator.

## Cum cer schimbarea unei reguli?
```text
Vreau să schimb o regulă din FabXpert. Citește din ghid „cereri-de-functionalitati”, „arhitectura” și capitolul despre regulă. Spune-mi cum e regula azi, arată-mi pe un exemplu cu cifre ce s-ar schimba și pe cine afectează, apoi scrie cererea. Întreabă-mă de la ce lună se aplică.

Regula pe care o vreau: ...
```
Se aplică de obicei de la o lună care nu a început, ca lunile aprobate să nu se schimbe.

## Cum cer un document sau un export?
```text
Am nevoie de un document din FabXpert. Citește din ghid „cereri-de-functionalitati” și „arhitectura”. Verifică dacă există deja unul asemănător. Întreabă-mă cine îl folosește, ce coloane are și pentru ce perioadă, apoi scrie cererea.

Documentul: ...
```
Atașează un model completat, exact cum trebuie să arate. E cel mai util lucru pe care îl poți trimite.

## Cum verific dacă o idee merită cerută?
```text
Am o idee pentru FabXpert, dar nu știu dacă merită. Citește din ghid „arhitectura” și capitolul potrivit. Spune-mi dacă se poate rezolva cu ce există, cât de des apare situația în datele noastre și care e varianta cea mai simplă. Nu scrie încă o cerere.

Ideea: ...
```

## Cum aleg ce cer întâi?
```text
Am mai multe cereri pentru FabXpert. Citește din ghid „cereri-de-functionalitati” și „arhitectura”. Scoate ce există deja, unește ce se repetă și pune restul în ordine, după cât de des apare problema și ce se întâmplă dacă nu o rezolvăm. Apoi scrie câte o cerere separată pentru primele trei.

Lista: ...
```

## Ce se întâmplă după ce trimit cererea?
Dezvoltatorul verifică ce presupune, poate propune o variantă mai simplă și decide ce se implementează. Funcționalitățile noi apar apoi și în acest ghid.
