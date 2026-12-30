'use client';

import {
  ApiError,
  createCompany,
  createCompanySchema,
  DELETED_PROJECT_CODE_MESSAGE,
  createProject,
  createProjectSchema,
  deleteProject,
  getProject,
  importProjectAssemblies,
  isProjectAutoReadyForExecution,
  listActivities,
  listProjectAssemblies,
  listProjects,
  PROJECT_STATUS_META,
  PROJECT_STATUS_VALUES,
  pickRandomProjectColor,
  updateProject,
  updateProjectSchema,
  type ActivityDto,
  type AssemblyImportRowDto,
  type AssemblyPartsDto,
  type CompanyDto,
  type EmployeeRoleDto,
  type ProjectDto,
  type ProjectStatus,
  workDateToDayKey,
  assemblyListWeight,
} from '@fabxpert/shared';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import { AssemblyImportScreen } from './AssemblyImportScreen';
import { AssemblyListScreen } from './AssemblyListScreen';
import { excelPasteWarningsFor, parseExcelProjectPaste } from './parseExcelProjectPaste';
import { TrackedActivitiesField } from './TrackedActivitiesField';
import { AssemblyIcon } from '@/components/AssemblyIcon';
import { ColorField } from '@/components/ColorField';
import { DateField } from '@/components/DateField';
import { useBusinessAutofillProps } from '@/components/inputAutofill';
import { useIsMobile } from '@/hooks/useIsMobile';
import { SearchableMultiSelect } from '@/components/SearchableMultiSelect';
import { SearchableSelect, type SearchableSelectOption } from '@/components/SearchableSelect';
import { SelectField } from '@/components/SelectField';
import { FinisajField } from '@/components/FinisajField';
import { RalNotesField } from '@/components/RalNotesField';
import { InfoNote } from '@/components/InfoNote';
import { TextField } from '@/components/TextField';
import { SlideOverPanel } from '@/components/SlideOverPanel';
import { useToast } from '@/context/ToastContext';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { equalsSearchText } from '@/utils/searchText';
import { parseEstimatedHoursInput } from '@/utils/projectEstimatedHours';
import { parseWeightInput, weightKgToInput } from '@/utils/projectWeight';
import { parseDecimalInput } from '@/utils/decimalInput';
import { formatComplexityScale, formatWorkbookParts } from '@/utils/projectComplexity';
import { ProjectComplexityBadge } from '@/components/ProjectComplexityBadge';
import {
  getProjectFormCompanies,
  getProjectFormEmployeeRoles,
  withProjectCompanyOption,
} from '@/utils/projectFormLookups';
import { buildStableIndexMap, getRolePaletteColor } from '@/components/roleColors';
import { FORM_LABEL_CLASS } from '@/components/formFieldStyles';

interface ProjectFormValues {
  name: string;
  denumireLucrare: string;
  finisaj: string;
  /** Kept as raw input text; parsed to a number on submit. */
  weight: string;
  /** Kept as raw input text; parsed to a number on submit. */
  estimatedHours: string;
  /** Kept as raw input text; parsed to a number on submit. */
  piecesPerTon: string;
  /** Kept as raw input text; parsed to a number on submit. */
  weldLengthMeters: string;
  notes: string;
  code: string;
  companyId: string;
  status: ProjectStatus;
  startDate: string;
  dueDate: string;
  color: string | null;
  readyForExecution: boolean;
  isOnSite: boolean;
  isInternal: boolean;
  visibleForRoleIds: string[];
  untrackedActivityIds: string[];
}

const EMPTY_FORM: ProjectFormValues = {
  name: '',
  denumireLucrare: '',
  finisaj: '',
  weight: '',
  estimatedHours: '',
  piecesPerTon: '',
  weldLengthMeters: '',
  notes: '',
  code: '',
  companyId: '',
  status: 'IN_PREGATIRE',
  startDate: '',
  dueDate: '',
  color: null,
  readyForExecution: false,
  isOnSite: false,
  isInternal: false,
  visibleForRoleIds: [],
  untrackedActivityIds: [],
};

function projectToFormValues(project: ProjectDto): ProjectFormValues {
  return {
    name: project.name,
    denumireLucrare: project.denumireLucrare ?? '',
    finisaj: project.finisaj ?? '',
    weight: weightKgToInput(project.weight),
    estimatedHours: project.estimatedHours === null ? '' : String(project.estimatedHours),
    piecesPerTon: project.piecesPerTon === null ? '' : String(project.piecesPerTon),
    weldLengthMeters: project.weldLengthMeters === null ? '' : String(project.weldLengthMeters),
    notes: project.notes ?? '',
    code: project.code,
    companyId: project.companyId,
    status: project.status,
    startDate: project.startDate ? workDateToDayKey(project.startDate) : '',
    dueDate: project.dueDate ? workDateToDayKey(project.dueDate) : '',
    color: project.color,
    readyForExecution: project.readyForExecution,
    isOnSite: project.isOnSite ?? false,
    isInternal: project.isInternal ?? false,
    visibleForRoleIds: (project.visibleForRoles ?? []).map((role) => role.id),
    untrackedActivityIds: project.untrackedActivityIds ?? [],
  };
}

const WEIGHT_ERROR_MESSAGE = 'Greutatea trebuie să fie un număr pozitiv.';
const ESTIMATED_HOURS_ERROR_MESSAGE = 'Orele estimate trebuie să fie un număr pozitiv.';
const PIECES_PER_TON_ERROR_MESSAGE = 'Piesele pe tonă trebuie să fie un număr pozitiv.';
const WELD_LENGTH_ERROR_MESSAGE = 'Metrii de sudură trebuie să fie un număr pozitiv.';
const COMPLEXITY_SCALE_TEXT = formatComplexityScale();

function mapApiFormError(message: string): string {
  if (message === 'A project with this code already exists') {
    return 'Există deja un proiect cu acest cod.';
  }
  if (message.startsWith(DELETED_PROJECT_CODE_MESSAGE)) {
    const name = message.slice(DELETED_PROJECT_CODE_MESSAGE.length);
    return `Codul aparține proiectului șters „${name}”. Folosește alt cod sau cere restaurarea lui.`;
  }
  if (message === 'companyId does not reference an existing company') {
    return 'Clientul selectat nu există.';
  }
  if (message === 'One or more visibleForRoleIds do not reference existing employee roles') {
    return 'Una sau mai multe funcții selectate nu există.';
  }
  if (message === 'untrackedActivityIds must reference activities that track assemblies') {
    return 'O activitate debifată nu mai urmărește ansamble. Redeschide formularul.';
  }
  return message;
}

function mapZodFieldErrors(error: {
  flatten: () => { fieldErrors: Record<string, string[] | undefined> };
}) {
  const flat = error.flatten().fieldErrors;
  const mapped: Partial<Record<keyof ProjectFormValues | 'color', string>> = {};

  if (flat.name?.[0]) {
    mapped.name = 'Numele este obligatoriu.';
  }
  if (flat.code?.[0]) {
    mapped.code = 'Codul este obligatoriu.';
  }
  if (flat.companyId?.[0]) {
    mapped.companyId = 'Clientul este obligatoriu.';
  }
  if (flat.color?.[0]) {
    mapped.color = 'Culoarea trebuie să fie un hex valid (#RRGGBB).';
  }
  if (flat.weight?.[0]) {
    mapped.weight = WEIGHT_ERROR_MESSAGE;
  }
  if (flat.estimatedHours?.[0]) {
    mapped.estimatedHours = ESTIMATED_HOURS_ERROR_MESSAGE;
  }
  if (flat.piecesPerTon?.[0]) {
    mapped.piecesPerTon = PIECES_PER_TON_ERROR_MESSAGE;
  }
  if (flat.weldLengthMeters?.[0]) {
    mapped.weldLengthMeters = WELD_LENGTH_ERROR_MESSAGE;
  }

  return mapped;
}

function mapApiValidationErrors(
  errors: { path: string; message: string }[],
): Partial<Record<keyof ProjectFormValues | 'color', string>> {
  const mapped: Partial<Record<keyof ProjectFormValues | 'color', string>> = {};

  for (const error of errors) {
    if (error.path === 'name' && !mapped.name) {
      mapped.name = 'Numele este obligatoriu.';
    }
    if (error.path === 'code' && !mapped.code) {
      mapped.code = 'Codul este obligatoriu.';
    }
    if (error.path === 'companyId' && !mapped.companyId) {
      mapped.companyId = 'Clientul este obligatoriu.';
    }
    if (error.path === 'color' && !mapped.color) {
      mapped.color = 'Culoarea trebuie să fie un hex valid (#RRGGBB).';
    }
    if (error.path === 'weight' && !mapped.weight) {
      mapped.weight = WEIGHT_ERROR_MESSAGE;
    }
    if (error.path === 'estimatedHours' && !mapped.estimatedHours) {
      mapped.estimatedHours = ESTIMATED_HOURS_ERROR_MESSAGE;
    }
    if (error.path === 'piecesPerTon' && !mapped.piecesPerTon) {
      mapped.piecesPerTon = PIECES_PER_TON_ERROR_MESSAGE;
    }
    if (error.path === 'weldLengthMeters' && !mapped.weldLengthMeters) {
      mapped.weldLengthMeters = WELD_LENGTH_ERROR_MESSAGE;
    }
  }

  return mapped;
}

/** The number fields, already parsed from what was typed. */
type ProjectFormNumbers = {
  weight: number | null;
  estimatedHours: number | null;
  piecesPerTon: number | null;
  weldLengthMeters: number | null;
};

function buildCreatePayload(values: ProjectFormValues, numbers: ProjectFormNumbers) {
  return {
    name: values.name,
    denumireLucrare: values.denumireLucrare.trim() || null,
    finisaj: values.finisaj.trim() || null,
    weight: numbers.weight,
    estimatedHours: numbers.estimatedHours,
    piecesPerTon: numbers.piecesPerTon,
    weldLengthMeters: numbers.weldLengthMeters,
    notes: values.notes.trim() || null,
    code: values.code,
    companyId: values.companyId,
    status: values.status,
    readyForExecution: values.readyForExecution,
    isOnSite: values.isOnSite,
    isInternal: values.isInternal,
    visibleForRoleIds: values.visibleForRoleIds,
    ...(values.startDate ? { startDate: values.startDate } : {}),
    ...(values.dueDate ? { dueDate: values.dueDate } : {}),
    ...(values.color ? { color: values.color } : {}),
  };
}

function buildUpdatePayload(
  values: ProjectFormValues,
  numbers: ProjectFormNumbers,
  readyForExecutionTouched: boolean,
  untrackedActivitiesTouched: boolean,
  isInternalTouched: boolean,
  isOnSiteTouched: boolean,
) {
  return {
    name: values.name,
    denumireLucrare: values.denumireLucrare.trim() || null,
    finisaj: values.finisaj.trim() || null,
    weight: numbers.weight,
    estimatedHours: numbers.estimatedHours,
    piecesPerTon: numbers.piecesPerTon,
    weldLengthMeters: numbers.weldLengthMeters,
    notes: values.notes.trim() || null,
    code: values.code,
    companyId: values.companyId,
    status: values.status,
    // Left out unless ticked by hand, so a status change lets the server set it.
    ...(readyForExecutionTouched ? { readyForExecution: values.readyForExecution } : {}),
    // Left out unless ticked by hand, so a form opened from a stub cannot clear it.
    ...(isInternalTouched ? { isInternal: values.isInternal } : {}),
    ...(isOnSiteTouched ? { isOnSite: values.isOnSite } : {}),
    visibleForRoleIds: values.visibleForRoleIds,
    // Left out unless changed here, so a form opened from a stub cannot clear the set.
    ...(untrackedActivitiesTouched ? { untrackedActivityIds: values.untrackedActivityIds } : {}),
    // Sent as null when cleared, or a removed date would quietly stay.
    startDate: values.startDate || null,
    dueDate: values.dueDate || null,
    color: values.color,
  };
}

const inputClassName =
  'w-full rounded-md border border-border bg-surface-raised px-3 py-[10px] text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent';

export interface ProjectFormPanelProps {
  open: boolean;
  mode: 'create' | 'edit';
  project: ProjectDto | null;
  onClose: () => void;
  onSaved: (updated?: ProjectDto) => void;
}

function findCompanyByName(companies: CompanyDto[], name: string): CompanyDto | undefined {
  return companies.find((company) => equalsSearchText(company.name, name));
}

/** What the internal tick does on the phone, given the other internal projects not on site. */
function describeInternalProjects(isOnSite: boolean, others: ProjectDto[]): string | null {
  if (isOnSite) {
    return others.length === 0
      ? '„Fără proiect” și „Alt șantier” au nevoie de un proiect intern fără bifa „Pe șantier”. Acum nu există altul, deci nu vor apărea pe telefon.'
      : null;
  }
  if (others.length === 0) {
    return null;
  }
  const names = others.map((other) => other.name).join(', ');
  return others.length === 1
    ? `Mai există un proiect intern: ${names}. La „Fără proiect” și „Alt șantier”, angajații vor alege între ele.`
    : `Mai există proiecte interne: ${names}. La „Fără proiect” și „Alt șantier”, angajații vor alege între ele.`;
}

export function ProjectFormPanel({ open, mode, project, onClose, onSaved }: ProjectFormPanelProps) {
  const { showToast } = useToast();
  const businessAutofill = useBusinessAutofillProps();
  const [values, setValues] = useState<ProjectFormValues>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<keyof ProjectFormValues | 'color', string>>
  >({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [assemblyRows, setAssemblyRows] = useState<AssemblyImportRowDto[]>([]);
  const [assemblyScreenOpen, setAssemblyScreenOpen] = useState(false);
  const [assemblyListOpen, setAssemblyListOpen] = useState(false);
  const [assemblyEditOpen, setAssemblyEditOpen] = useState(false);
  /** The workbook the complexity was just filled in from; cleared once it is typed over. */
  const [workbookParts, setWorkbookParts] = useState<AssemblyPartsDto | null>(null);
  const [colorDraftInvalid, setColorDraftInvalid] = useState(false);
  const [companies, setCompanies] = useState<CompanyDto[]>([]);
  const [companiesLoading, setCompaniesLoading] = useState(false);
  const [employeeRoles, setEmployeeRoles] = useState<EmployeeRoleDto[]>([]);
  const [employeeRolesLoading, setEmployeeRolesLoading] = useState(false);
  /** The internal projects there are; null until loaded, or when that failed. */
  const [internalProjects, setInternalProjects] = useState<ProjectDto[] | null>(null);
  const [editProject, setEditProject] = useState<ProjectDto | null>(null);
  const [editProjectLoading, setEditProjectLoading] = useState(false);
  /** The full project never arrived: the form holds a stub, and saving it would clear what the stub lacks. */
  const [editProjectLoadFailed, setEditProjectLoadFailed] = useState(false);
  const [readyForExecutionTouched, setReadyForExecutionTouched] = useState(false);
  const [isInternalTouched, setIsInternalTouched] = useState(false);
  const [isOnSiteTouched, setIsOnSiteTouched] = useState(false);
  const [untrackedActivitiesTouched, setUntrackedActivitiesTouched] = useState(false);
  const [trackingActivities, setTrackingActivities] = useState<ActivityDto[]>([]);
  const [trackingActivitiesLoading, setTrackingActivitiesLoading] = useState(false);
  const [piecesByActivity, setPiecesByActivity] = useState<Map<string, number> | null>(null);
  const nameFieldRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const [excelPasteText, setExcelPasteText] = useState('');
  const [excelPasteError, setExcelPasteError] = useState<string | null>(null);
  const [excelPasteSuccess, setExcelPasteSuccess] = useState<string | null>(null);
  const [excelUsedFirstRowOnly, setExcelUsedFirstRowOnly] = useState(false);
  const [excelPasteWarnings, setExcelPasteWarnings] = useState<string[]>([]);
  const [unmatchedClientName, setUnmatchedClientName] = useState<string | null>(null);
  const [creatingClient, setCreatingClient] = useState(false);

  const isBusy = isSubmitting || isDeleting;
  // Until the full project is in, the form may hold a stub from a pinned card,
  // with no notes among other things; saving it would erase them.
  const editSaveBlocked = mode === 'edit' && (editProjectLoading || editProjectLoadFailed);
  const title = mode === 'create' ? 'Proiect nou' : 'Editează proiectul';
  // The panel refetches the project when it opens, so that count wins over the
  // row that opened it — a pinned card hands over a stub with none.
  const savedAssemblyCount = editProject?.assemblyCount ?? project?.assemblyCount ?? 0;
  const savedWithoutWeight =
    editProject?.assembliesWithoutWeight ?? project?.assembliesWithoutWeight ?? 0;
  // A list decides the weight: the saved one on an existing project, or the
  // one waiting in the form on a new project. The field only takes typing
  // while there is no list at all.
  const pendingListWeight = assemblyRows.length > 0 ? assemblyListWeight(assemblyRows) : null;
  const weightFromList = pendingListWeight !== null || savedAssemblyCount > 0;
  const weightWithoutCount = pendingListWeight?.withoutWeight ?? savedWithoutWeight;
  const weightFieldValue = pendingListWeight
    ? weightKgToInput(pendingListWeight.weightKg)
    : values.weight;
  const internalProjectNotice =
    values.isInternal && internalProjects
      ? describeInternalProjects(
          values.isOnSite,
          internalProjects.filter((other) => other.id !== project?.id && !other.isOnSite),
        )
      : null;
  const typedPiecesPerTon = parseDecimalInput(values.piecesPerTon);

  useEffect(() => {
    if (!open) {
      return;
    }

    const controller = new AbortController();
    setCompaniesLoading(true);
    setEmployeeRolesLoading(true);

    Promise.all([getProjectFormCompanies(), getProjectFormEmployeeRoles()])
      .then(([companyRows, roleRows]) => {
        if (controller.signal.aborted) {
          return;
        }
        setCompanies(withProjectCompanyOption(companyRows, project?.company));
        setEmployeeRoles(roleRows);
      })
      .catch(() => {
        if (controller.signal.aborted) {
          return;
        }
        setCompanies([]);
        setEmployeeRoles([]);
      })
      .finally(() => {
        if (controller.signal.aborted) {
          return;
        }
        setCompaniesLoading(false);
        setEmployeeRolesLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [open, project?.company]);

  useEffect(() => {
    if (!open || !values.isInternal) {
      return;
    }

    let cancelled = false;
    // Only feeds a notice, so a failed load just leaves the notice out.
    listProjects({ internal: 'only', pageSize: 100 })
      .then((response) => {
        if (!cancelled) {
          setInternalProjects(response.data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInternalProjects(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, values.isInternal]);

  useEffect(() => {
    if (!open) {
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setConfirmDelete(false);
    setIsSubmitting(false);
    setAssemblyRows([]);
    setWorkbookParts(null);
    setAssemblyScreenOpen(false);
    setAssemblyListOpen(false);
    setAssemblyEditOpen(false);
    setIsDeleting(false);
    setEditProject(null);
    setEditProjectLoadFailed(false);
    setReadyForExecutionTouched(false);
    setIsInternalTouched(false);
    setIsOnSiteTouched(false);
    setUntrackedActivitiesTouched(false);
    setPiecesByActivity(null);

    if (mode === 'create') {
      setValues({ ...EMPTY_FORM, color: pickRandomProjectColor() });
      setEditProjectLoading(false);
      setExcelPasteText('');
      setExcelPasteError(null);
      setExcelPasteSuccess(null);
      setExcelUsedFirstRowOnly(false);
      setExcelPasteWarnings([]);
      setUnmatchedClientName(null);
      setCreatingClient(false);
      return;
    }

    if (!project) {
      return;
    }

    setValues(projectToFormValues(project));
    setEditProjectLoading(true);

    let cancelled = false;
    getProject(project.id)
      .then((fullProject) => {
        if (!cancelled) {
          setEditProject(fullProject);
          setValues(projectToFormValues(fullProject));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEditProject(project);
          setEditProjectLoadFailed(true);
          setFormError('Proiectul nu s-a putut încărca. Închide panoul și deschide-l din nou.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setEditProjectLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, mode, project]);

  // The activities that track assemblies, and what was already logged on each,
  // so unticking one can say how many pieces leave the progress.
  useEffect(() => {
    if (!open || mode !== 'edit' || !project) {
      return;
    }

    let cancelled = false;
    setTrackingActivitiesLoading(true);
    listActivities()
      .then((rows) => {
        if (!cancelled) {
          setTrackingActivities(rows.filter((activity) => activity.tracksAssemblies));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTrackingActivities([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTrackingActivitiesLoading(false);
        }
      });

    listProjectAssemblies(project.id)
      .then((assemblies) => {
        if (cancelled) {
          return;
        }
        const pieces = new Map<string, number>();
        for (const assembly of assemblies) {
          for (const row of assembly.progress) {
            pieces.set(row.activityId, (pieces.get(row.activityId) ?? 0) + row.quantityDone);
          }
        }
        setPiecesByActivity(pieces);
      })
      .catch(() => {
        // Only the warning needs it; the field works without.
      });

    return () => {
      cancelled = true;
    };
  }, [open, mode, project]);

  const companyOptions = useMemo((): SearchableSelectOption[] => {
    return companies.map((company) => ({
      id: company.id,
      label: company.name,
    }));
  }, [companies]);

  const statusOptions = useMemo((): SearchableSelectOption[] => {
    return PROJECT_STATUS_VALUES.map((status) => ({
      id: status,
      label: PROJECT_STATUS_META[status].label,
    }));
  }, []);

  const employeeRoleOptions = useMemo((): SearchableSelectOption[] => {
    const seen = new Set<string>();
    const options: SearchableSelectOption[] = [];
    const rolesForColorIndex: EmployeeRoleDto[] = [...employeeRoles];

    const assignedRoles = editProject?.visibleForRoles ?? project?.visibleForRoles ?? [];
    for (const role of assignedRoles) {
      if (!rolesForColorIndex.some((entry) => entry.id === role.id)) {
        rolesForColorIndex.push({
          id: role.id,
          name: role.name,
          isActive: false,
          createdAt: role.id,
          updatedAt: role.id,
        });
      }
    }

    const roleColorById = buildStableIndexMap(rolesForColorIndex);

    for (const role of employeeRoles) {
      seen.add(role.id);
      options.push({
        id: role.id,
        label: role.name,
        color: getRolePaletteColor(roleColorById.get(role.id) ?? 0),
      });
    }

    for (const role of assignedRoles) {
      if (seen.has(role.id)) {
        continue;
      }
      seen.add(role.id);
      options.push({
        id: role.id,
        label: `${role.name} (inactivă)`,
        color: getRolePaletteColor(roleColorById.get(role.id) ?? 0),
      });
    }

    return options.sort((left, right) => left.label.localeCompare(right.label, 'ro'));
  }, [employeeRoles, editProject, project]);

  const selectedCompanyLabel = useMemo(() => {
    if (!values.companyId) {
      return undefined;
    }

    if (mode === 'edit' && project?.companyId === values.companyId) {
      return project.company.name;
    }

    return companyOptions.find((option) => option.id === values.companyId)?.label;
  }, [values.companyId, mode, project, companyOptions]);

  // Phones open the edit panel scrolled to the name — the fields above it
  // (culoare, vizibilitate, gata de execuție) are rarely what you came for.
  useEffect(() => {
    if (!open || mode !== 'edit' || !isMobile) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      nameFieldRef.current?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, mode, isMobile, editProject]);

  /** A workbook with a parts breakdown fills the complexity in; typing over it still wins. */
  function applyWorkbookParts(parts: AssemblyPartsDto) {
    setWorkbookParts(parts);
    updateField('piecesPerTon', String(parts.piecesPerTon));
  }

  function updateField<K extends keyof ProjectFormValues>(field: K, value: ProjectFormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    if (field === 'companyId') {
      setUnmatchedClientName(null);
    }
    setFieldErrors((current) => {
      if (!current[field as keyof ProjectFormValues]) {
        return current;
      }
      const next = { ...current };
      delete next[field as keyof ProjectFormValues];
      return next;
    });
    setFormError(null);
  }

  /**
   * Until the checkbox is ticked by hand, it shows what the server will set:
   * the automatic value for a new status, the saved one when it is set back.
   */
  function handleStatusChange(status: ProjectStatus) {
    updateField('status', status);

    const saved = editProject ?? project;
    if (mode !== 'edit' || !saved || readyForExecutionTouched) {
      return;
    }

    updateField(
      'readyForExecution',
      status === saved.status
        ? saved.readyForExecution
        : isProjectAutoReadyForExecution(saved.isPinned, status),
    );
  }

  function applyExcelProjectPaste(text: string) {
    const result = parseExcelProjectPaste(text);

    if (!result.ok) {
      setExcelPasteError(result.error);
      setExcelPasteSuccess(null);
      setExcelUsedFirstRowOnly(false);
      setExcelPasteWarnings([]);
      return;
    }

    const matchedCompany = result.values.clientName
      ? findCompanyByName(companies, result.values.clientName)
      : undefined;

    setValues((current) => ({
      ...current,
      name: result.values.name,
      denumireLucrare: result.values.denumireLucrare,
      code: result.values.code,
      status: result.values.status,
      startDate: result.values.startDate,
      dueDate: result.values.dueDate,
      finisaj: result.values.finisaj,
      companyId: matchedCompany?.id ?? '',
    }));
    setFieldErrors({});
    setFormError(null);
    setExcelPasteText('');
    setExcelPasteError(null);
    setExcelPasteSuccess('Câmpurile au fost precompletate din Excel.');
    setExcelUsedFirstRowOnly(result.usedFirstRowOnly);
    setExcelPasteWarnings(excelPasteWarningsFor(result));
    setUnmatchedClientName(
      result.values.clientName && !matchedCompany ? result.values.clientName : null,
    );
  }

  function handleExcelPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isBusy) {
      return;
    }

    event.preventDefault();
    applyExcelProjectPaste(event.clipboardData.getData('text/plain'));
  }

  async function handleCreateClient(name: string) {
    const trimmedName = name.trim();
    if (!trimmedName || creatingClient || isBusy) {
      return;
    }

    const existing = findCompanyByName(companies, trimmedName);
    if (existing) {
      updateField('companyId', existing.id);
      setUnmatchedClientName(null);
      return;
    }

    setCreatingClient(true);
    try {
      const parsed = createCompanySchema.safeParse({ name: trimmedName });
      if (!parsed.success) {
        showToast('Numele clientului nu este valid.', 'error');
        return;
      }

      const created = await createCompany(parsed.data);
      setCompanies((current) =>
        [...current, created].sort((left, right) => left.name.localeCompare(right.name, 'ro')),
      );
      updateField('companyId', created.id);
      setUnmatchedClientName(null);
      showToast('Client adăugat', 'success');
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setFieldErrors((current) => ({
          ...current,
          companyId: 'Există deja o companie cu această denumire.',
        }));
      } else {
        showToast(apiErrorToastMessage(caught), 'error');
      }
    } finally {
      setCreatingClient(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy || editSaveBlocked) {
      return;
    }

    setFormError(null);
    setFieldErrors({});

    if (colorDraftInvalid) {
      setFieldErrors({ color: 'Culoarea trebuie să fie un hex valid (#RRGGBB).' });
      return;
    }

    const weight = parseWeightInput(values.weight);
    if (!weight.ok) {
      setFieldErrors({ weight: WEIGHT_ERROR_MESSAGE });
      return;
    }

    const estimatedHours = parseEstimatedHoursInput(values.estimatedHours);
    if (!estimatedHours.ok) {
      setFieldErrors({ estimatedHours: ESTIMATED_HOURS_ERROR_MESSAGE });
      return;
    }

    const piecesPerTon = parseDecimalInput(values.piecesPerTon);
    if (!piecesPerTon.ok) {
      setFieldErrors({ piecesPerTon: PIECES_PER_TON_ERROR_MESSAGE });
      return;
    }

    const weldLengthMeters = parseDecimalInput(values.weldLengthMeters);
    if (!weldLengthMeters.ok) {
      setFieldErrors({ weldLengthMeters: WELD_LENGTH_ERROR_MESSAGE });
      return;
    }

    const numbers: ProjectFormNumbers = {
      weight: weight.value,
      estimatedHours: estimatedHours.value,
      piecesPerTon: piecesPerTon.value,
      weldLengthMeters: weldLengthMeters.value,
    };

    if (mode === 'create') {
      const parsed = createProjectSchema.safeParse(
        buildCreatePayload(values, numbers),
      );
      if (!parsed.success) {
        setFieldErrors(mapZodFieldErrors(parsed.error));
        return;
      }

      setIsSubmitting(true);
      try {
        const created = await createProject(parsed.data);
        showToast('Proiect adăugat', 'success');
        await saveAssemblies(created.id);
        onSaved();
        onClose();
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 409) {
          setFieldErrors({ code: mapApiFormError(caught.message) });
        } else if (caught instanceof ApiError && caught.status === 400) {
          if (caught.validationErrors?.length) {
            setFieldErrors(mapApiValidationErrors(caught.validationErrors));
          } else {
            setFormError(mapApiFormError(caught.message));
          }
        } else {
          showToast(apiErrorToastMessage(caught), 'error');
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (!project) {
      return;
    }

    const parsed = updateProjectSchema.safeParse(
      buildUpdatePayload(
        values,
        numbers,
        readyForExecutionTouched,
        untrackedActivitiesTouched,
        isInternalTouched,
        isOnSiteTouched,
      ),
    );
    if (!parsed.success) {
      setFieldErrors(mapZodFieldErrors(parsed.error));
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await updateProject(project.id, parsed.data);
      showToast('Proiect actualizat', 'success');
      const imported = await saveAssemblies(saved.id);
      // The import moved the assembly count past what the update returned, and
      // the row upstream is replaced with whatever is handed back here.
      onSaved(imported ? await getProject(saved.id).catch(() => saved) : saved);
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setFieldErrors({ code: mapApiFormError(caught.message) });
      } else if (caught instanceof ApiError && caught.status === 400) {
        if (caught.validationErrors?.length) {
          setFieldErrors(mapApiValidationErrors(caught.validationErrors));
        } else {
          setFormError(mapApiFormError(caught.message));
        }
      } else {
        showToast(apiErrorToastMessage(caught), 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete() {
    if (!project || isBusy) {
      return;
    }

    setIsDeleting(true);
    try {
      await deleteProject(project.id);
      showToast('Proiect șters', 'success');
      onSaved();
      onClose();
    } catch (caught) {
      showToast(apiErrorToastMessage(caught), 'error');
    } finally {
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  }

  /**
   * Held in the form until the project is saved: a project being created has no
   * id to hang assemblies off yet, so the list waits here and is written once
   * the project exists. Returns whether the list actually made it in.
   */
  async function saveAssemblies(projectId: string): Promise<boolean> {
    if (assemblyRows.length === 0) {
      return false;
    }

    try {
      const result = await importProjectAssemblies(projectId, { rows: assemblyRows });
      const saved = result.created + result.updated;
      showToast(`${saved} ${saved === 1 ? 'ansamblu adăugat' : 'ansamble adăugate'}`, 'success');
      return true;
    } catch (caught) {
      // The project itself is already saved — say what failed, don't lose it.
      showToast(`Proiectul s-a salvat, dar ansamblele nu: ${apiErrorToastMessage(caught)}`, 'error');
      return false;
    }
  }

  /** The assembly screen writes straight to the server; re-read what it left. */
  async function refreshEditProject() {
    if (!project) {
      return;
    }

    try {
      const fresh = await getProject(project.id);
      setEditProject(fresh);
      // The list just changed, so the weight it computes has too.
      setValues((current) => ({ ...current, weight: weightKgToInput(fresh.weight) }));
    } catch {
      // Only the count on screen goes stale — not worth interrupting the edit.
    }
  }

  const footer = confirmDelete ? (
    <div role="alertdialog" aria-labelledby="project-delete-title">
      <p id="project-delete-title" className="text-sm text-text-secondary">
        Ștergi proiectul „{project?.name}”?
      </p>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={isDeleting}
          onClick={() => void handleDelete()}
          className="flex-1 rounded-md bg-[var(--color-timer-stop)] px-4 py-2.5 text-sm font-medium text-[var(--color-timer-stop-text)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isDeleting ? 'Se șterge…' : 'Șterge'}
        </button>
        <button
          type="button"
          disabled={isDeleting}
          onClick={() => setConfirmDelete(false)}
          className="flex-1 rounded-md border border-border px-4 py-2.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          Anulează
        </button>
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={isBusy}
        onClick={() =>
          savedAssemblyCount > 0 ? setAssemblyEditOpen(true) : setAssemblyScreenOpen(true)
        }
        className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-border px-4 py-2.5 text-sm text-text-secondary transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <AssemblyIcon className="text-base" />
        {assemblyRows.length > 0
          ? `${assemblyRows.length} ${assemblyRows.length === 1 ? 'ansamblu pregătit' : 'ansamble pregătite'}`
          : savedAssemblyCount > 0
            ? 'Editare ansamble'
            : 'Adaugă ansamble'}
      </button>

      <div className="flex gap-2">
      <button
        type="submit"
        form="project-form"
        disabled={isBusy || editSaveBlocked}
        className="flex-1 rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-accent-contrast disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? 'Se salvează…' : mode === 'create' ? 'Adaugă' : 'Salvează'}
      </button>
      <button
        type="button"
        disabled={isBusy}
        onClick={onClose}
        className="rounded-md border border-border px-4 py-2.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
      >
        Anulează
      </button>
      </div>
    </div>
  );

  return (
    <>
    <SlideOverPanel
      open={open}
      title={title}
      onClose={onClose}
      disableClose={isBusy}
      footer={footer}
    >
      <form id="project-form" onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4">
        <ColorField
          id="color"
          label="Culoare"
          value={values.color}
          error={fieldErrors.color}
          disabled={isBusy}
          onChange={(color) => {
            setValues((current) => ({ ...current, color }));
            setFieldErrors((current) => {
              if (!current.color) {
                return current;
              }
              const next = { ...current };
              delete next.color;
              return next;
            });
            setFormError(null);
          }}
          onDraftInvalidChange={setColorDraftInvalid}
        />

        {mode === 'create' && (
          <div>
            <label htmlFor="project-excel-paste" className="mb-1.5 block text-xs text-text-secondary">
              Prepopulează din Excel
            </label>
            <textarea
              id="project-excel-paste"
              rows={2}
              value={excelPasteText}
              disabled={isBusy}
              placeholder="Lipește aici un rând copiat din Excel"
              onChange={(event) => setExcelPasteText(event.target.value)}
              onPaste={handleExcelPaste}
              className={`${inputClassName} resize-none`}
              {...businessAutofill}
            />
            {excelPasteError && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {excelPasteError}
              </p>
            )}
            {excelPasteSuccess && (
              <p className="mt-1 text-xs text-text-muted">{excelPasteSuccess}</p>
            )}
            {excelUsedFirstRowOnly && (
              <p className="mt-1 text-xs text-text-muted">Am folosit doar primul rând.</p>
            )}
            {excelPasteWarnings.map((warning) => (
              <p key={warning} className="mt-1 text-xs text-warning-text">
                {warning}
              </p>
            ))}
          </div>
        )}

        <SearchableMultiSelect
          id="visibleForRoleIds"
          label="Vizibil pentru"
          values={values.visibleForRoleIds}
          options={employeeRoleOptions}
          disabled={isBusy || employeeRolesLoading || editProjectLoading}
          placeholder="Caută funcție…"
          emptyMessage="Nicio funcție găsită."
          selectAllLabel="Adaugă-i pe toți"
          info="Lasă gol pentru a fi vizibil tuturor angajaților interni."
          onChange={(visibleForRoleIds) => updateField('visibleForRoleIds', visibleForRoleIds)}
        />

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.readyForExecution}
              disabled={isBusy}
              onChange={(event) => {
                updateField('readyForExecution', event.target.checked);
                setReadyForExecutionTouched(true);
              }}
              className="size-4 rounded border-border accent-accent"
            />
            Gata de execuție
          </label>
          <InfoNote label="Gata de execuție">
            Proiectele gata de execuție apar angajaților în aplicația mobilă. La fixarea pe
            panou, la anularea fixării și la schimbarea statusului se setează automat: bifat
            dacă proiectul e fixat și în producție, altfel debifat. Poți schimba oricând manual.
          </InfoNote>
        </div>

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.isOnSite}
              disabled={isBusy}
              onChange={(event) => {
                updateField('isOnSite', event.target.checked);
                setIsOnSiteTouched(true);
              }}
              className="size-4 rounded border-border accent-accent"
            />
            Pe șantier
          </label>
          <InfoNote label="Pe șantier">
            Proiectul apare angajaților pe telefon la „Pe șantier”, pentru montaj și drum.
            Nu depinde de status, de fixare sau de bifa de mai sus: un proiect poate fi în
            hală și pe șantier în același timp. Se bifează și se debifează doar de mână. Un
            proiect intern bifat apare cu numele lui doar aici, nu și la „Fără proiect”.
          </InfoNote>
        </div>

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.isInternal}
              disabled={isBusy}
              onChange={(event) => {
                updateField('isInternal', event.target.checked);
                setIsInternalTouched(true);
              }}
              className="size-4 rounded border-border accent-accent"
            />
            Proiect intern
          </label>
          <InfoNote label="Proiect intern">
            Pentru orele care nu țin de nicio lucrare. Pe telefon e deschis tuturor angajaților la
            „Fără proiect” și „Alt șantier”, indiferent de „Gata de execuție” și de funcții. Dacă
            sunt mai multe, angajatul alege pe care trec orele. Nu apare în lista de
            proiecte, pe panou sau în rapoartele pe proiect; orele se numără normal la pontaj.
          </InfoNote>
        </div>
        {internalProjectNotice && (
          <p className="text-xs text-warning-text" role="status">
            {internalProjectNotice}
          </p>
        )}

        <div ref={nameFieldRef}>
          <TextField
            id="name"
            label="Nume"
            required
            value={values.name}
            error={fieldErrors.name}
            disabled={isBusy}
            onChange={(value) => updateField('name', value)}
          />
        </div>

        <TextField
          id="denumireLucrare"
          label="Denumire lucrare"
          value={values.denumireLucrare}
          disabled={isBusy}
          onChange={(value) => updateField('denumireLucrare', value)}
        />

        <FinisajField
          id="finisaj"
          label="Finisaj"
          placeholder="ZINCARE sau RAL 7016"
          maxLength={100}
          value={values.finisaj}
          disabled={isBusy}
          onChange={(value) => updateField('finisaj', value)}
        />

        <div>
          <TextField
            id="weight"
            label="Greutate (t)"
            placeholder="12,5"
            inputMode="decimal"
            value={weightFieldValue}
            error={fieldErrors.weight}
            disabled={isBusy || weightFromList}
            readOnly={weightFromList}
            onChange={(value) => updateField('weight', value)}
          />
          {weightFromList && (
            <p className="mt-1 text-xs text-text-muted">
              Calculată din lista de ansamble.
              {weightWithoutCount > 0 && (
                <span className="text-warning-text">
                  {' '}
                  {weightWithoutCount === 1
                    ? 'Un ansamblu nu are greutate pe bucată'
                    : `${weightWithoutCount} ansamble nu au greutate pe bucată`}{' '}
                  — totalul e parțial.
                </span>
              )}
            </p>
          )}
        </div>

        <div>
          <TextField
            id="piecesPerTon"
            label="Complexitate (piese/t)"
            placeholder="120"
            inputMode="decimal"
            value={values.piecesPerTon}
            error={fieldErrors.piecesPerTon}
            disabled={isBusy}
            onChange={(value) => {
              setWorkbookParts(null);
              updateField('piecesPerTon', value);
            }}
          />
          {!fieldErrors.piecesPerTon && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
              {typedPiecesPerTon.ok && (
                <ProjectComplexityBadge piecesPerTon={typedPiecesPerTon.value} />
              )}
              <span>
                {workbookParts ? formatWorkbookParts(workbookParts) : COMPLEXITY_SCALE_TEXT}
              </span>
            </p>
          )}
        </div>

        <TextField
          id="weldLengthMeters"
          label="Sudură (m liniari)"
          placeholder="850"
          inputMode="decimal"
          value={values.weldLengthMeters}
          error={fieldErrors.weldLengthMeters}
          disabled={isBusy}
          onChange={(value) => updateField('weldLengthMeters', value)}
        />

        <TextField
          id="estimatedHours"
          label="Ore estimate"
          placeholder="120,5"
          inputMode="decimal"
          value={values.estimatedHours}
          error={fieldErrors.estimatedHours}
          disabled={isBusy}
          onChange={(value) => updateField('estimatedHours', value)}
        />

        <div>
          <label htmlFor="notes" className="mb-1.5 block text-xs font-medium text-text-secondary">
            Notițe
          </label>
          <RalNotesField
            id="notes"
            value={values.notes}
            disabled={isBusy}
            placeholder="Detalii despre proiect"
            onChange={(value) => updateField('notes', value)}
            {...businessAutofill}
          />
        </div>

        <TextField
          id="code"
          label="Cod"
          required
          value={values.code}
          error={fieldErrors.code}
          disabled={isBusy}
          className={`${inputClassName} font-mono`}
          onChange={(value) => updateField('code', value)}
        />

        <SearchableSelect
          id="companyId"
          label="Client"
          required
          clearable={false}
          placeholder="Caută client…"
          emptyMessage="Niciun client găsit."
          value={values.companyId || null}
          selectedLabel={selectedCompanyLabel}
          options={companyOptions}
          disabled={isBusy || companiesLoading}
          error={fieldErrors.companyId}
          onChange={(companyId) => {
            if (companyId) {
              updateField('companyId', companyId);
            }
          }}
          onCreateFromQuery={
            mode === 'create' ? (query) => void handleCreateClient(query) : undefined
          }
          createFromQueryLabel={(query) => `+ Adaugă client „${query}"`}
          creatingFromQuery={creatingClient}
        />
        {unmatchedClientName && (
          <div className="-mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
            <span>{`Client „${unmatchedClientName}" nu a fost găsit.`}</span>
            <button
              type="button"
              disabled={isBusy || creatingClient}
              onClick={() => void handleCreateClient(unmatchedClientName)}
              className="inline-flex items-center rounded-md border border-border-subtle px-2 py-1 text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creatingClient
                ? 'Se adaugă…'
                : `+ Adaugă client „${unmatchedClientName}"`}
            </button>
          </div>
        )}

        <SelectField
          id="status"
          label="Status"
          value={values.status}
          options={statusOptions}
          disabled={isBusy}
          onChange={(status) => handleStatusChange(status as ProjectStatus)}
        />

        <DateField
          id="startDate"
          label="Dată începere"
          value={values.startDate}
          disabled={isBusy}
          onChange={(value) => updateField('startDate', value)}
        />

        <DateField
          id="dueDate"
          label="Termen"
          value={values.dueDate}
          disabled={isBusy}
          onChange={(value) => updateField('dueDate', value)}
        />

        {mode === 'edit' && (
          <div>
            <span className={FORM_LABEL_CLASS}>Ansamble</span>
            <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface-raised px-3 py-2">
              <span className="text-sm text-text-primary">
                {editProjectLoading
                  ? '…'
                  : savedAssemblyCount === 0
                    ? 'Niciun ansamblu'
                    : `${savedAssemblyCount} ${savedAssemblyCount === 1 ? 'ansamblu' : 'ansamble'}`}
              </span>
              <button
                type="button"
                disabled={savedAssemblyCount === 0 || editProjectLoading}
                onClick={() => setAssemblyListOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs text-text-secondary transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <i className="ti ti-eye text-sm" aria-hidden="true" />
                Vizualizează
              </button>
            </div>
          </div>
        )}

        {mode === 'edit' && (
          <TrackedActivitiesField
            activities={trackingActivities}
            untrackedActivityIds={values.untrackedActivityIds}
            piecesByActivity={piecesByActivity}
            loading={trackingActivitiesLoading || editProjectLoading}
            disabled={isBusy}
            onChange={(untrackedActivityIds) => {
              updateField('untrackedActivityIds', untrackedActivityIds);
              setUntrackedActivitiesTouched(true);
            }}
          />
        )}

        {formError && (
          <p role="alert" className="text-sm text-danger">
            {formError}
          </p>
        )}

        {mode === 'edit' && !confirmDelete && (
          <div className="mt-2 border-t border-border-subtle pt-4">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-2 text-sm text-danger transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <i className="ti ti-trash text-base" aria-hidden="true" />
              <span>Șterge proiectul</span>
            </button>
          </div>
        )}
      </form>
    </SlideOverPanel>

    {project && (assemblyListOpen || assemblyEditOpen) && (
      <AssemblyListScreen
        open
        projectId={project.id}
        projectName={values.name}
        startInEdit={assemblyEditOpen}
        allowOverwrite={assemblyEditOpen}
        onChanged={(parts) => {
          void refreshEditProject();
          if (parts) {
            applyWorkbookParts(parts);
          }
        }}
        onClose={() => {
          setAssemblyListOpen(false);
          setAssemblyEditOpen(false);
        }}
      />
    )}

    <AssemblyImportScreen
      open={assemblyScreenOpen}
      projectName={values.name}
      onClose={() => setAssemblyScreenOpen(false)}
      onConfirm={(rows, parts) => {
        setAssemblyRows(rows);
        if (parts) {
          applyWorkbookParts(parts);
        }
        setAssemblyScreenOpen(false);
      }}
    />
    </>
  );
}
