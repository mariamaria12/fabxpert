import {
  LeaveStatus,
  LeaveType,
  NotificationKind,
  NotificationSource,
  PollKind,
  PollStatus,
  ProjectStatus,
  Role,
  TaskEventType,
  TaskPriority,
  TaskStatus,
} from '@prisma/client';
import { notDeleted, visibleTimesheetWhere } from '../common/prisma/soft-delete.util';

/**
 * Everything the generic MCP tools (`structura_date`, `interogare`, `agregare`)
 * may read. A column reaches Claude only if it is named here; there is no other
 * way in. Entity names, field names and descriptions are the Romanian wire
 * contract (see feature-docs/mcp-server.md, 2.4); the Prisma names stay English.
 *
 * Deliberately absent, never to be added without a new decision from Maria:
 * - credentials and security data: `User.passwordHash`, `User.sessionsValidFrom`,
 *   `PushSubscription`, every `Oauth*` model, `McpCallLog`;
 * - contact details: `Person.phone`, `Person.email`, `User.email`,
 *   `Company.contactPerson`, `Company.contactPersonPhone`;
 * - medical leave: `LeaveRequest` rows of type MEDICAL are filtered out in the
 *   entity's base filter, and MEDICAL is not one of the values `tip` accepts;
 * - soft-deleted rows and `deletedAt` itself.
 */

/**
 * How a value is stored and shown:
 * - `day`: a calendar day stored at server-local midnight (work dates, leave days);
 * - `utcDay`: a calendar day stored at UTC midnight (project start and due dates);
 * - `timestamp`: a moment, shown as ISO-8601 UTC.
 */
export type ScalarKind =
  'string' | 'int' | 'float' | 'boolean' | 'enum' | 'day' | 'utcDay' | 'timestamp' | 'json';

export type ScalarField = {
  kind: ScalarKind;
  column: string;
  description: string;
  values?: readonly string[];
};

/** A to-one relation; its fields are reached as `relation.field`. */
export type RelationField = {
  kind: 'relation';
  relation: string;
  entity: EntityName;
  description: string;
};

/** A to-many relation shown as the list of one field of the related rows. */
export type ListField = {
  kind: 'list';
  relation: string;
  column: string;
  where?: Record<string, unknown>;
  description: string;
};

export type CatalogField = ScalarField | RelationField | ListField;

export type ReadableModel =
  | 'project'
  | 'company'
  | 'projectAssembly'
  | 'steelProfile'
  | 'activity'
  | 'hoursCategory'
  | 'employeeRole'
  | 'person'
  | 'user'
  | 'timesheet'
  | 'timesheetAssembly'
  | 'assemblyManualProgress'
  | 'projectUntrackedActivity'
  | 'leaveRequest'
  | 'overtimeSettlement'
  | 'overtimeCorrection'
  | 'overtimeWeekendCorrection'
  | 'progressCalibration'
  | 'accountingExport'
  | 'accountingPresence'
  | 'notification'
  | 'poll'
  | 'pollOption'
  | 'pollVote'
  | 'task'
  | 'taskChecklistItem'
  | 'taskComment'
  | 'taskEvent';

export type CatalogEntity = {
  model: ReadableModel;
  description: string;
  /** Applied to every query on the entity, before the caller's filters. */
  baseWhere: Record<string, unknown>;
  /** Columns that make the order total, so pages never skip or repeat a row. */
  uniqueOrder: string[];
  fields: Record<string, CatalogField>;
};

const text = (column: string, description: string): ScalarField => ({
  kind: 'string',
  column,
  description,
});
const int = (column: string, description: string): ScalarField => ({
  kind: 'int',
  column,
  description,
});
const float = (column: string, description: string): ScalarField => ({
  kind: 'float',
  column,
  description,
});
const flag = (column: string, description: string): ScalarField => ({
  kind: 'boolean',
  column,
  description,
});
const day = (column: string, description: string): ScalarField => ({
  kind: 'day',
  column,
  description,
});
const moment = (column: string, description: string): ScalarField => ({
  kind: 'timestamp',
  column,
  description,
});
const choice = (column: string, values: readonly string[], description: string): ScalarField => ({
  kind: 'enum',
  column,
  values,
  description,
});
const link = (relation: string, entity: EntityName, description: string): RelationField => ({
  kind: 'relation',
  relation,
  entity,
  description,
});

const id = text('id', 'Identificatorul rândului.');

/** Rows the app still shows: not deleted, and not under a deleted project. */
const liveAssembly = { ...notDeleted(), project: notDeleted() };
const liveTask = { ...notDeleted(), project: notDeleted() };
const createdAt = moment('createdAt', 'Momentul creării.');
const updatedAt = moment('updatedAt', 'Momentul ultimei modificări.');

/** Leave types Claude may see; MEDICAL is health data and stays out. */
export const VISIBLE_LEAVE_TYPES = Object.values(LeaveType).filter((type) => type !== 'MEDICAL');

export const ENTITY_NAMES = [
  'proiecte',
  'clienti',
  'ansamble',
  'profile_otel',
  'activitati',
  'categorii_ore',
  'functii',
  'persoane',
  'utilizatori',
  'pontaje',
  'bifari_pontaj',
  'bifari_manuale',
  'activitati_neurmarite',
  'concedii',
  'decontari_ore_suplimentare',
  'corectii_sold_ore',
  'corectii_ore_weekend',
  'calibrari_progres',
  'exporturi_contabilitate',
  'prezente_contabilitate',
  'notificari',
  'sondaje',
  'optiuni_sondaj',
  'voturi_sondaj',
  'taskuri',
  'pasi_task',
  'comentarii_task',
  'istoric_task',
] as const;

export type EntityName = (typeof ENTITY_NAMES)[number];

export const CATALOG: Record<EntityName, CatalogEntity> = {
  proiecte: {
    model: 'project',
    description: 'Proiectele (lucrările) firmei.',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      cod: text('code', 'Codul proiectului, unic.'),
      nume: text('name', 'Numele proiectului (numele folderului).'),
      denumire_lucrare: text('denumireLucrare', 'Denumirea lucrării.'),
      finisaj: text('finisaj', 'Finisajul (vopsit, zincat etc.).'),
      status: choice('status', Object.values(ProjectStatus), 'Statusul proiectului.'),
      data_start: { kind: 'utcDay', column: 'startDate', description: 'Data de start.' },
      termen: { kind: 'utcDay', column: 'dueDate', description: 'Termenul de predare.' },
      finalizat_la: moment('completedAt', 'Când a trecut în FINALIZAT; null dacă nu e finalizat.'),
      greutate_kg: float('weight', 'Greutatea proiectului, în kg.'),
      ore_estimate: float(
        'estimatedHours',
        'Orele estimate. Nu sunt de încredere: bune doar pentru comparația finală, nu ca bază de calcul.',
      ),
      piese_pe_tona: float('piecesPerTon', 'Piese pe tonă (clasa de complexitate C1–C4).'),
      metri_sudura: float('weldLengthMeters', 'Metri liniari de sudură, când au fost măsurați.'),
      note: text('notes', 'Notele administratorilor despre proiect, text liber.'),
      gata_de_executie: flag('readyForExecution', 'Bifat „gata de execuție”.'),
      intern: flag(
        'isInternal',
        'Proiect intern: ține orele care nu aparțin niciunei lucrări („Fără proiect” pe telefon). Nu e o lucrare, deci se lasă deoparte din analizele pe proiect și pe client.',
      ),
      pe_santier: flag(
        'isOnSite',
        'Bifat „pe șantier”: pe telefon apare în lista de la „Pe șantier”, indiferent de status și de „gata de execuție”.',
      ),
      fixat_in_panou: flag('isPinned', 'Fixat în panou.'),
      coloana_panou: int('panouColumn', 'Coloana din panou.'),
      pozitie_panou: int('indexPanou', 'Poziția în coloana din panou.'),
      culoare: text('color', 'Culoarea de afișare.'),
      client_id: text('companyId', 'Id-ul clientului.'),
      client: link('company', 'clienti', 'Clientul (beneficiarul) proiectului.'),
      functii_vizibile: {
        kind: 'list',
        relation: 'visibleForRoles',
        column: 'name',
        where: notDeleted(),
        description: 'Funcțiile care văd proiectul în aplicație; listă goală = toți.',
      },
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  clienti: {
    model: 'company',
    description:
      'Firmele client (beneficiarii proiectelor). Persoana de contact și telefonul ei nu sunt disponibile.',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      nume: text('name', 'Numele firmei.'),
      cod_fiscal: text('taxCode', 'CUI.'),
      nr_registrul_comertului: text('tradeRegistryNumber', 'Numărul de la Registrul Comerțului.'),
      sediu_social: text('registeredAddress', 'Adresa sediului social.'),
      adresa_livrare: text('deliveryAddress', 'Adresa de livrare.'),
      telefon: text('phone', 'Telefonul firmei.'),
      email: text('email', 'E-mailul firmei.'),
      reprezentant_legal: text('legalRepresentative', 'Reprezentantul legal.'),
      culoare: text('color', 'Culoarea de afișare.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  ansamble: {
    model: 'projectAssembly',
    description: 'Liniile din lista de ansamble a unui proiect, ca pe desen.',
    baseWhere: { ...notDeleted(), project: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      marca: text('name', 'Marca de pe desen, de ex. „GBAL/25”.'),
      cantitate: int('quantity', 'Numărul de bucăți.'),
      profil: text('profile', 'Profilul, exact cum a fost importat.'),
      profil_normalizat: text('profileKey', 'Profilul normalizat, cheia din profile_otel.'),
      lungime_mm: float('length', 'Lungimea unei bucăți, în mm.'),
      greutate_buc_kg: float('weightPerPiece', 'Greutatea unei bucăți, în kg.'),
      pozitie: int('position', 'Ordinea din lista importată.'),
      proiect_id: text('projectId', 'Id-ul proiectului.'),
      proiect: link('project', 'proiecte', 'Proiectul.'),
      profil_otel: link('steelProfile', 'profile_otel', 'Profilul din catalog.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  profile_otel: {
    model: 'steelProfile',
    description: 'Catalogul profilelor întâlnite în listele de ansamble.',
    baseWhere: {},
    uniqueOrder: ['key'],
    fields: {
      cheie: text('key', 'Profilul normalizat, unic.'),
      denumire: text('label', 'Prima scriere întâlnită, pentru afișare.'),
      kg_pe_metru: float('kgPerMeter', 'Masa pe metru, în kg; null dacă nu e completată.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  activitati: {
    model: 'activity',
    description: 'Activitățile pe care se pontează (sudare, vopsire etc.).',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      nume: text('name', 'Numele activității.'),
      culoare: text('color', 'Culoarea de afișare.'),
      activa: flag('isActive', 'Activa.'),
      se_bifeaza_pe_ansamble: flag('tracksAssemblies', 'La pontare se bifează ansamblele lucrate.'),
      apare_in_hala: flag('showInWorkshop', 'Pe telefon apare la „În hală”.'),
      apare_pe_santier: flag('showOnSite', 'Pe telefon apare la „Pe șantier”.'),
      apare_fara_proiect: flag(
        'showWithoutProject',
        'Pe telefon apare la „Fără proiect” (ore pe proiectul intern).',
      ),
      categorie_ore: link(
        'hoursCategory',
        'categorii_ore',
        'Categoria sub care se numără orele ei, separat de lucrul obișnuit. Lipsește la lucrul obișnuit.',
      ),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  categorii_ore: {
    model: 'hoursCategory',
    description:
      'Categoriile de ore numărate separat de lucrul obișnuit (de exemplu tranzit șofer, tranzit pasager). O activitate ține de cel mult una.',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      nume: text('name', 'Numele categoriei.'),
      activa: flag('isActive', 'Activa.'),
      completeaza_norma: flag(
        'fillsDailyNorm',
        'Orele ei umplu ce lipsește până la norma zilei și nu devin ore suplimentare.',
      ),
      ordine: int('sortOrder', 'Locul în listă; cea cu numărul mai mic umple norma prima.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  functii: {
    model: 'employeeRole',
    description: 'Funcțiile angajaților (sudor, vopsitor etc.).',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      nume: text('name', 'Numele funcției.'),
      activa: flag('isActive', 'Activa.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  persoane: {
    model: 'person',
    description:
      'Angajații. Telefonul și e-mailul nu sunt disponibile. Numele complet se scrie „nume prenume”.',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      nume: text('lastName', 'Numele de familie.'),
      prenume: text('firstName', 'Prenumele.'),
      zile_concediu_pe_an: int('annualLeaveDays', 'Zilele de concediu de odihnă pe an.'),
      prezenta_automata: flag(
        'autoPresence',
        'Nu pontează (conducere, contabilitate): apare prezent în fiecare zi lucrătoare fără concediu.',
      ),
      norma_zilnica_minute: int(
        'dailyWorkMinutes',
        'Norma zilnică din contract, în minute; null = norma implicită de 9 ore (540).',
      ),
      functie_id: text('employeeRoleId', 'Id-ul funcției.'),
      functie: link('employeeRole', 'functii', 'Funcția.'),
      utilizator: link('user', 'utilizatori', 'Contul de logare, dacă are.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  utilizatori: {
    model: 'user',
    description:
      'Conturile de logare. Fiecare cont aparține unei persoane. E-mailul nu e disponibil.',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      rol: choice('role', Object.values(Role), 'ADMIN sau EMPLOYEE.'),
      activ: flag('isActive', 'Contul e activ.'),
      acces_restrans_la_proiecte: flag(
        'restrictedProjects',
        'Vede doar proiectele atribuite explicit funcției lui.',
      ),
      birou: flag('isOfficeUser', 'Personal de birou; nu e numărat la „nu a pontat”.'),
      angajat_extern: flag('angajatExtern', 'Colaborator extern.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  pontaje: {
    model: 'timesheet',
    description: 'Orele pontate: cine, în ce zi, pe ce proiect și activitate, câte minute.',
    baseWhere: visibleTimesheetWhere(),
    uniqueOrder: ['id'],
    fields: {
      id,
      data: day('workDate', 'Ziua lucrată.'),
      minute: int('durationMinutes', 'Durata lucrată, în minute.'),
      nota: text('notes', 'Nota scrisă la pontaj, text liber.'),
      persoana_id: text('personId', 'Id-ul persoanei care a lucrat.'),
      persoana: link('person', 'persoane', 'Persoana care a lucrat.'),
      introdus_de_id: text('userId', 'Id-ul contului care a introdus pontajul.'),
      introdus_de: link('user', 'utilizatori', 'Contul care a introdus pontajul.'),
      proiect_id: text('projectId', 'Id-ul proiectului.'),
      proiect: link('project', 'proiecte', 'Proiectul.'),
      activitate_id: text('activityId', 'Id-ul activității; poate fi null.'),
      activitate: link('activity', 'activitati', 'Activitatea.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  bifari_pontaj: {
    model: 'timesheetAssembly',
    description: 'Bucățile dintr-un ansamblu bifate într-un pontaj.',
    baseWhere: { timesheet: notDeleted(), assembly: liveAssembly },
    uniqueOrder: ['id'],
    fields: {
      id,
      cantitate: int('quantityDone', 'Bucăți bifate.'),
      pontaj_id: text('timesheetId', 'Id-ul pontajului.'),
      pontaj: link('timesheet', 'pontaje', 'Pontajul (are ziua lucrată și persoana).'),
      ansamblu_id: text('assemblyId', 'Id-ul ansamblului.'),
      ansamblu: link('assembly', 'ansamble', 'Ansamblul.'),
      activitate_id: text('activityId', 'Id-ul activității.'),
      activitate: link('activity', 'activitati', 'Activitatea.'),
      creat_la: createdAt,
    },
  },
  bifari_manuale: {
    model: 'assemblyManualProgress',
    description:
      'Bucăți închise de mână de un administrator, fără pontaj (subcontractate, făcute înainte de aplicație).',
    baseWhere: { assembly: liveAssembly },
    uniqueOrder: ['id'],
    fields: {
      id,
      cantitate: int('quantityDone', 'Bucăți închise de mână.'),
      nota: text('note', 'De ce au fost bifate de mână, text liber.'),
      ansamblu_id: text('assemblyId', 'Id-ul ansamblului.'),
      ansamblu: link('assembly', 'ansamble', 'Ansamblul.'),
      activitate_id: text('activityId', 'Id-ul activității.'),
      activitate: link('activity', 'activitati', 'Activitatea.'),
      marcat_de_id: text('markedById', 'Id-ul contului care a bifat.'),
      marcat_de: link('markedBy', 'utilizatori', 'Contul care a bifat.'),
      creat_la: createdAt,
      modificat_la: moment('updatedAt', 'Ultima setare; e și data bifării.'),
    },
  },
  activitati_neurmarite: {
    model: 'projectUntrackedActivity',
    description:
      'Activități care în mod normal se bifează pe ansamble, dar nu pe acest proiect (doar ore, ies din progres).',
    baseWhere: { project: notDeleted() },
    uniqueOrder: ['projectId', 'activityId'],
    fields: {
      proiect_id: text('projectId', 'Id-ul proiectului.'),
      proiect: link('project', 'proiecte', 'Proiectul.'),
      activitate_id: text('activityId', 'Id-ul activității.'),
      activitate: link('activity', 'activitati', 'Activitatea.'),
      creat_la: createdAt,
    },
  },
  concedii: {
    model: 'leaveRequest',
    description: 'Cererile de concediu. Concediile medicale nu sunt disponibile și nu apar deloc.',
    baseWhere: { ...notDeleted(), person: notDeleted(), type: { not: 'MEDICAL' } },
    uniqueOrder: ['id'],
    fields: {
      id,
      tip: choice(
        'type',
        VISIBLE_LEAVE_TYPES,
        'ODIHNA, NEPLATIT, RECUPERARE (din orele suplimentare) sau BLOOD_DONATION (donare de sânge).',
      ),
      status: choice('status', Object.values(LeaveStatus), 'IN_ASTEPTARE, APROBAT sau RESPINS.'),
      de_la: day('startDate', 'Prima zi.'),
      pana_la: day('endDate', 'Ultima zi, inclusă.'),
      minute: int(
        'durationMinutes',
        'Doar la RECUPERARE pe ore (o singură zi): minutele libere. Null = zile întregi.',
      ),
      motiv: text('reason', 'Textul scris la cerere.'),
      revizuit_la: moment('reviewedAt', 'Când a fost aprobată sau respinsă.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
      revizuit_de_id: text('reviewedByUserId', 'Id-ul contului care a decis.'),
      revizuit_de: link('reviewedBy', 'utilizatori', 'Contul care a decis.'),
      sondaj_id: text('pollId', 'Sondajul-calendar din care a venit cererea, dacă e cazul.'),
      sondaj: link('poll', 'sondaje', 'Sondajul-calendar.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  decontari_ore_suplimentare: {
    model: 'overtimeSettlement',
    description:
      'Lunile de ore suplimentare aprobate (decontate), pe persoană. Pe fiecare rând: ' +
      'reportat_din_urma + castigate − recuperate = platite + reportat_mai_departe.',
    baseWhere: { person: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      luna: day('month', 'Prima zi a lunii decontate.'),
      minute_reportate_din_urma: int(
        'carriedInMinutes',
        'Soldul adus din luna anterioară: rezervă dacă e pozitiv, datorie dacă e negativ.',
      ),
      minute_castigate: int(
        'earnedMinutes',
        'Orele suplimentare făcute în lună; negativ dacă a lucrat sub normă.',
      ),
      minute_recuperate: int('usedMinutes', 'Recuperarea luată în lună.'),
      minute_platite: int('paidMinutes', 'Plătite la decontare; niciodată negativ.'),
      minute_reportate_mai_departe: int('carriedOutMinutes', 'Ce trece în luna următoare.'),
      weekend_separat: flag(
        'weekendApart',
        'True: orele de weekend s-au numărat separat, nu în sold.',
      ),
      minute_sambata: int('saturdayMinutes', 'Orele de sâmbătă aprobate.'),
      minute_duminica: int('sundayMinutes', 'Orele de duminică aprobate.'),
      aprobat_la: moment('settledAt', 'Când a fost aprobată luna.'),
      aprobat_de_id: text('settledByUserId', 'Id-ul contului care a aprobat.'),
      aprobat_de: link('settledBy', 'utilizatori', 'Contul care a aprobat.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
    },
  },
  corectii_sold_ore: {
    model: 'overtimeCorrection',
    description:
      'Solduri de ore suplimentare fixate de mână. Contează doar ultima pe persoană: înlocuiește tot ' +
      'ce era înainte de de_la_data, iar zilele de atunci încolo se adaugă normal.',
    baseWhere: { person: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      de_la_data: day('effectiveDate', 'Prima zi numărată peste corecție.'),
      sold_minute: int('balanceMinutes', 'Soldul fixat; negativ = datorie.'),
      sold_anterior_minute: int('previousBalanceMinutes', 'Ce arăta soldul înainte de corecție.'),
      nota: text('note', 'Motivul corecției, text liber.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
      creat_de_id: text('createdByUserId', 'Id-ul contului care a corectat.'),
      creat_de: link('createdBy', 'utilizatori', 'Contul care a corectat.'),
      creat_la: createdAt,
    },
  },
  corectii_ore_weekend: {
    model: 'overtimeWeekendCorrection',
    description:
      'Orele de weekend ale unei luni puse de mână pentru o persoană; înlocuiesc totalul lunii din coloanele „Ore sâmbătă” și „Ore duminică”.',
    baseWhere: { person: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      luna: day('month', 'Prima zi a lunii corectate.'),
      minute_sambata: int('saturdayMinutes', 'Totalul de sâmbătă; null = cum s-a pontat.'),
      minute_duminica: int('sundayMinutes', 'Totalul de duminică; null = cum s-a pontat.'),
      nota: text('note', 'Motivul, text liber.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
      modificat_de_id: text('updatedByUserId', 'Id-ul contului care a modificat ultima dată.'),
      modificat_de: link('updatedBy', 'utilizatori', 'Contul care a modificat ultima dată.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  calibrari_progres: {
    model: 'progressCalibration',
    description:
      'Cifrele formulei de progres, calculate din proiectele livrate. Contează ultimul rând; celelalte sunt istoricul.',
    baseWhere: {},
    uniqueOrder: ['id'],
    fields: {
      id,
      kg_fix_pe_bucata: float(
        'fixedWeightKg',
        'Kilogramele adăugate fiecărei bucăți peste greutatea ei.',
      ),
      kg_fix_din_date: flag(
        'fixedWeightFromData',
        'False = prea puține proiecte, s-a folosit valoarea implicită.',
      ),
      ponderi_activitati: {
        kind: 'json',
        column: 'activityWeights',
        description: 'Ponderea fiecărei activități în progres, pe id de activitate; suma e 1.',
      },
      ponderi_din_date: flag(
        'activityWeightsFromData',
        'False = s-au folosit ponderile implicite.',
      ),
      nr_proiecte: int('projectCount', 'Proiectele livrate din care s-au calculat.'),
      nr_proiecte_excluse: int('excludedProjectCount', 'Proiectele lăsate deoparte ca excepții.'),
      creat_la: createdAt,
    },
  },
  exporturi_contabilitate: {
    model: 'accountingExport',
    description: 'Lunile pentru care s-a generat pontajul pentru contabilitate (luna e închisă).',
    baseWhere: {},
    uniqueOrder: ['id'],
    fields: {
      id,
      luna: day('month', 'Prima zi a lunii.'),
      exportat_la: moment('exportedAt', 'Când a fost generat.'),
      exportat_de_id: text('exportedByUserId', 'Id-ul contului care l-a generat.'),
      exportat_de: link('exportedBy', 'utilizatori', 'Contul care l-a generat.'),
    },
  },
  prezente_contabilitate: {
    model: 'accountingPresence',
    description:
      'Zile marcate „prezent” de mână în pontajul pentru contabilitate, fără ore (persoana n-avea nici pontaj, nici concediu).',
    baseWhere: { person: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      data: day('workDate', 'Ziua.'),
      persoana_id: text('personId', 'Id-ul persoanei.'),
      persoana: link('person', 'persoane', 'Persoana.'),
      marcat_de_id: text('markedByUserId', 'Id-ul contului care a marcat.'),
      marcat_de: link('markedBy', 'utilizatori', 'Contul care a marcat.'),
      creat_la: createdAt,
    },
  },
  notificari: {
    model: 'notification',
    description: 'Notificările din aplicație, câte una pe destinatar.',
    baseWhere: {},
    uniqueOrder: ['id'],
    fields: {
      id,
      tip: choice('kind', Object.values(NotificationKind), 'Tipul notificării.'),
      sursa: choice(
        'source',
        Object.values(NotificationSource),
        'SYSTEM (aplicația) sau ADMIN (trimisă de mână).',
      ),
      titlu: text('title', 'Titlul.'),
      text: text('body', 'Textul.'),
      citita_la: moment('readAt', 'Când a văzut-o destinatarul în inbox.'),
      inchisa_la: moment('dismissedAt', 'Când a închis-o destinatarul.'),
      destinatar_id: text('userId', 'Id-ul contului destinatar.'),
      destinatar: link('user', 'utilizatori', 'Destinatarul.'),
      trimisa_de_id: text('createdByUserId', 'Id-ul adminului care a trimis-o; null = aplicația.'),
      trimisa_de: link('createdBy', 'utilizatori', 'Adminul care a trimis-o.'),
      sondaj_id: text('pollId', 'Sondajul, la notificările de sondaj.'),
      sondaj: link('poll', 'sondaje', 'Sondajul.'),
      task_id: text('taskId', 'Task-ul, la notificările de task.'),
      task: link('task', 'taskuri', 'Task-ul.'),
      creat_la: createdAt,
    },
  },
  sondaje: {
    model: 'poll',
    description:
      'Sondajele trimise echipei: cu opțiuni (CHOICE) sau calendar de concediu (LEAVE_CALENDAR).',
    baseWhere: notDeleted(),
    uniqueOrder: ['id'],
    fields: {
      id,
      titlu: text('title', 'Titlul.'),
      descriere: text('description', 'Descrierea.'),
      tip: choice('kind', Object.values(PollKind), 'CHOICE sau LEAVE_CALENDAR.'),
      alegere_multipla: flag('allowMultiple', 'Se pot alege mai multe opțiuni.'),
      calendar_de_la: day('calendarStartsOn', 'LEAVE_CALENDAR: prima zi care se poate alege.'),
      calendar_pana_la: day('calendarEndsOn', 'LEAVE_CALENDAR: ultima zi care se poate alege.'),
      arata_sold_concediu: flag('showLeaveBalance', 'LEAVE_CALENDAR: calendarul arată soldul.'),
      arata_sarbatori: flag('showPublicHolidays', 'LEAVE_CALENDAR: calendarul arată sărbătorile.'),
      status: choice('status', Object.values(PollStatus), 'DRAFT, OPEN sau CLOSED.'),
      se_inchide_la: moment(
        'closesAt',
        'Când nu mai primește răspunsuri; null = până e închis de mână.',
      ),
      publicat_la: moment('publishedAt', 'Când a fost publicat.'),
      creat_de_id: text('createdByUserId', 'Id-ul autorului.'),
      creat_de: link('createdBy', 'utilizatori', 'Autorul.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  optiuni_sondaj: {
    model: 'pollOption',
    description: 'Opțiunile unui sondaj CHOICE.',
    baseWhere: { poll: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      text: text('label', 'Textul opțiunii.'),
      pozitie: int('position', 'Ordinea în sondaj, de la 0.'),
      sondaj_id: text('pollId', 'Id-ul sondajului.'),
      sondaj: link('poll', 'sondaje', 'Sondajul.'),
    },
  },
  voturi_sondaj: {
    model: 'pollVote',
    description: 'Voturile: cine a ales ce opțiune. La alegere multiplă, un rând pe opțiune.',
    baseWhere: { poll: notDeleted() },
    uniqueOrder: ['id'],
    fields: {
      id,
      sondaj_id: text('pollId', 'Id-ul sondajului.'),
      sondaj: link('poll', 'sondaje', 'Sondajul.'),
      optiune_id: text('optionId', 'Id-ul opțiunii.'),
      optiune: link('option', 'optiuni_sondaj', 'Opțiunea.'),
      utilizator_id: text('userId', 'Id-ul contului care a votat.'),
      utilizator: link('user', 'utilizatori', 'Contul care a votat.'),
      creat_la: createdAt,
    },
  },
  taskuri: {
    model: 'task',
    description: 'Task-urile de birou date între admini, mereu pe un proiect.',
    baseWhere: liveTask,
    uniqueOrder: ['id'],
    fields: {
      id,
      titlu: text('title', 'Titlul.'),
      descriere: text('description', 'Descrierea.'),
      status: choice('status', Object.values(TaskStatus), 'TODO, IN_PROGRESS sau DONE.'),
      prioritate: choice('priority', Object.values(TaskPriority), 'NORMAL, HIGH sau URGENT.'),
      termen: day('dueDate', 'Termenul; întârziat = termen trecut și status diferit de DONE.'),
      finalizat_la: moment('completedAt', 'Când a trecut în DONE.'),
      proiect_id: text('projectId', 'Id-ul proiectului.'),
      proiect: link('project', 'proiecte', 'Proiectul.'),
      responsabil_id: text('assigneeUserId', 'Id-ul contului responsabil.'),
      responsabil: link('assignee', 'utilizatori', 'Responsabilul.'),
      creat_de_id: text('createdByUserId', 'Id-ul autorului.'),
      creat_de: link('createdBy', 'utilizatori', 'Autorul.'),
      creat_la: createdAt,
      modificat_la: updatedAt,
    },
  },
  pasi_task: {
    model: 'taskChecklistItem',
    description: 'Pașii (checklist-ul) unui task.',
    baseWhere: { task: liveTask },
    uniqueOrder: ['id'],
    fields: {
      id,
      text: text('text', 'Textul pasului.'),
      bifat: flag('isDone', 'Pas făcut.'),
      pozitie: int('position', 'Ordinea.'),
      task_id: text('taskId', 'Id-ul task-ului.'),
      task: link('task', 'taskuri', 'Task-ul.'),
      creat_la: createdAt,
    },
  },
  comentarii_task: {
    model: 'taskComment',
    description: 'Comentariile scrise pe task-uri.',
    baseWhere: { task: liveTask },
    uniqueOrder: ['id'],
    fields: {
      id,
      text: text('body', 'Comentariul.'),
      task_id: text('taskId', 'Id-ul task-ului.'),
      task: link('task', 'taskuri', 'Task-ul.'),
      autor_id: text('authorUserId', 'Id-ul autorului.'),
      autor: link('author', 'utilizatori', 'Autorul.'),
      creat_la: createdAt,
    },
  },
  istoric_task: {
    model: 'taskEvent',
    description: 'Istoricul schimbărilor unui task, scris de aplicație.',
    baseWhere: { task: liveTask },
    uniqueOrder: ['id'],
    fields: {
      id,
      tip: choice('type', Object.values(TaskEventType), 'Ce s-a schimbat.'),
      valoare_veche: text(
        'fromValue',
        'Valoarea dinainte (status, prioritate, zi AAAA-LL-ZZ sau numele responsabilului).',
      ),
      valoare_noua: text('toValue', 'Valoarea de după.'),
      task_id: text('taskId', 'Id-ul task-ului.'),
      task: link('task', 'taskuri', 'Task-ul.'),
      autor_id: text('actorUserId', 'Id-ul contului care a schimbat; null = aplicația.'),
      autor: link('actor', 'utilizatori', 'Contul care a schimbat.'),
      creat_la: createdAt,
    },
  },
};
