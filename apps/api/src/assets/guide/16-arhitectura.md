# Arhitectura aplicației și ce se poate cere

## Din ce părți e făcut FabXpert?
- **FabXpert Admin** (web): aplicația administratorilor, în browser, pe calculator și pe telefon. Făcută cu Next.js și React.
- **FabXpert Time** (telefon): aplicația angajaților, o aplicație web instalabilă (PWA), făcută cu React. Nu e în magazinele de aplicații și are nevoie de internet.
- **Serverul (API)**: aici stau toate regulile și calculele. Făcut cu NestJS. Cele două aplicații doar afișează și trimit date.
- **Baza de date**: PostgreSQL, una singură pentru toată firma.
- **Conectorul Claude (MCP)**: citește datele prin server; nu poate modifica nimic.

Aplicația e făcută pentru o singură firmă. „Companie” înseamnă mereu un client al firmei.

## Unde se face o schimbare?
- **O regulă sau un calcul** (sold, normă, progres): pe server, o singură dată. Se vede apoi peste tot.
- **Un ecran din Admin**: în aplicația web.
- **Un ecran de pe telefon**: în aplicația de telefon și în copia ei din Admin, impersonarea. Se livrează împreună.
- **O informație nouă care trebuie ținută minte**: în baza de date, apoi pe server și pe ecran.
- **Un câmp pe care să îl vadă Claude**: se adaugă separat în lista conectorului. Nu apare automat.

## Ce informații ține aplicația și cum se leagă?
- **Persoană**: omul, cu funcție, normă zilnică și zile de concediu. Poate avea un **cont** (utilizator).
- **Companie** → **Proiect** → **Ansamblu**: clientul, lucrarea și piesele ei, cu bucăți și greutate.
- **Pontaj**: o persoană, un proiect, o activitate, o zi și o durată. Poate avea ansamble cu bucățile făcute. Are mereu un proiect; orele fără lucrare stau pe un proiect intern.
- **Activitate**: ce se lucrează, unde apare pe telefon, dacă urmărește ansamble și din ce **categorie de ore** face parte.
- **Concediu**: cererea unei persoane, cu tip, perioadă și status.
- **Decontare lunară**: orele suplimentare aprobate, pe persoană și lună. **Corecție de sold**: o valoare pusă manual.
- **Export contabil**: luna trimisă la contabilitate.
- **Task**, **Sondaj**, **Notificare**.

Câmpurile exacte pe care le poate citi Claude sunt în tool-ul structura_date.

## Ce reguli de bază respectă aplicația?
O cerere care contrazice una dintre ele trebuie să spună asta clar:
- **Semnalează, nu blochează.** Munca pontată de un angajat nu se refuză și nu se pierde; ce pare greșit e marcat pentru administrator.
- **Fără sume, tarife sau procente de plată.** Aplicația numără ore pe categorii; banii se calculează în afara ei. Pe telefon nu apare nimic despre plată.
- **Lunile aprobate rămân cum au fost aprobate.** O regulă nouă se aplică de la o lună care nu a început.
- **Documentul contabil copiază registrul contabilității**, cu tot cu particularitățile lui.
- **Ce se poate calcula nu se introduce de mână**: soldul de concediu, progresul, greutatea din lista de ansamble.
- **Proiectele, pontajele, persoanele și concediile șterse rămân în bază**, ascunse. Corecțiile de sold și pașii din task-uri se șterg definitiv.
- **Ziua și ora sunt cele ale României.** Numele se scriu „Nume Prenume”.
- **Datele sensibile nu ajung la Claude**: parole, telefoanele și e-mailurile angajaților, contactele clienților, concediile medicale.

## Ce nu face aplicația acum?
- Module care nu există: ofertare, aprovizionare, stocuri, desene și fișiere CNC, livrări, facturare, salarizare.
- Nu trimite e-mailuri și nu are acțiuni la oră fixă; notificarea „Nu uita de pontaj” o trimite un administrator.
- Nu anunță angajatul când i se aprobă sau respinge concediul.
- Telefonul nu merge fără internet, iar angajatul nu își poate modifica pontajele din alte zile.
- Are doar două roluri de cont: administrator și angajat. Nu există permisiuni pe pagini.
- Nu e legată de alte programe, în afară de Claude.
- Rapoartele se văd doar pe ecran, fără export.

## Ce fișiere citește și produce aplicația?
- **Citește**: lista de ansamble din Excel (Tekla sau șablon), un rând copiat din registrul de proiecte, lista de companii lipită din Excel.
- **Produce în Excel**: pontajele pe o perioadă, documentul lunar pentru contabilitate, lista de ansamble cu stadiul ei.
- **Produce în Word**: cererea de concediu de odihnă.

## Ce e de obicei simplu și ce e amplu?
**De obicei simplu:** o coloană, un filtru, o etichetă, un câmp nou într-un formular, un export asemănător cu unul existent, o altă vedere peste date care există deja.

**De obicei amplu:** un modul nou, permisiuni diferite între administratori, lucrul fără internet, acțiuni la oră fixă sau e-mailuri, legătura cu alt program, schimbarea unei reguli pentru luni deja aprobate, posibilitatea ca Claude să modifice date.

E doar orientativ. Efortul și termenul le spune dezvoltatorul.
