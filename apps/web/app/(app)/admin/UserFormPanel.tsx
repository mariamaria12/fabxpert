'use client';

import {
  ApiError,
  DAILY_WORK_MINUTES,
  MAX_DAILY_WORK_MINUTES,
  createUser,
  createUserSchema,
  deleteUser,
  listPersons,
  listUsers,
  updatePerson,
  updateUser,
  updateUserSchema,
  type PersonDto,
  type UpdateUserInput,
  type UserDto,
  type UserRole,
  formatPersonName,
} from '@fabxpert/shared';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { SearchableSelect, type SearchableSelectOption } from '@/components/SearchableSelect';
import { InfoNote } from '@/components/InfoNote';
import { PasswordField } from '@/components/PasswordField';
import { SelectField } from '@/components/SelectField';
import { SlideOverPanel } from '@/components/SlideOverPanel';
import { TextField } from '@/components/TextField';
import { useToast } from '@/context/ToastContext';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { loadAllPages } from '@/utils/loadAllPages';

interface UserFormValues {
  email: string;
  password: string;
  role: UserRole;
  personId: string;
  isActive: boolean;
  restrictedProjects: boolean;
  isOfficeUser: boolean;
  angajatExtern: boolean;
  /**
   * Admin accounts only. Lives on the person, not the account — saved with a
   * separate call.
   */
  autoPresence: boolean;
  /**
   * Contractual working day in hours, as typed. Empty keeps the default 9h.
   * Lives on the person, like autoPresence.
   */
  dailyWorkHours: string;
}

const DAILY_WORK_HOURS_ERROR = `Norma trebuie să fie între 1 și ${MAX_DAILY_WORK_MINUTES / 60} ore.`;

const EMPTY_FORM: UserFormValues = {
  email: '',
  password: '',
  role: 'EMPLOYEE',
  personId: '',
  isActive: true,
  restrictedProjects: false,
  isOfficeUser: false,
  angajatExtern: false,
  autoPresence: false,
  dailyWorkHours: '',
};

/** Minutes as the hours the admin types: 540 → "9", 450 → "7,5". Null stays empty. */
function formatDailyWorkHours(minutes: number | null): string {
  return minutes === null ? '' : String(minutes / 60).replace('.', ',');
}

/**
 * The typed norm in minutes: null when left empty (the default day), undefined
 * when it is not a number of hours a contract can set.
 */
function parseDailyWorkHours(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const hours = Number(trimmed.replace(',', '.'));
  if (!Number.isFinite(hours)) {
    return undefined;
  }

  const minutes = Math.round(hours * 60);
  return minutes >= 60 && minutes <= MAX_DAILY_WORK_MINUTES ? minutes : undefined;
}

function userToFormValues(user: UserDto): UserFormValues {
  return {
    email: user.email,
    password: '',
    role: user.role,
    personId: user.personId,
    isActive: user.isActive,
    restrictedProjects: user.restrictedProjects,
    isOfficeUser: user.isOfficeUser,
    angajatExtern: user.angajatExtern,
    autoPresence: user.person.autoPresence,
    dailyWorkHours: formatDailyWorkHours(user.person.dailyWorkMinutes),
  };
}

function buildUpdatePayload(user: UserDto, values: UserFormValues): UpdateUserInput {
  const payload: UpdateUserInput = {};

  if (values.email !== user.email) {
    payload.email = values.email;
  }
  if (values.role !== user.role) {
    payload.role = values.role;
  }
  if (values.personId !== user.personId) {
    payload.personId = values.personId;
  }
  if (values.isActive !== user.isActive) {
    payload.isActive = values.isActive;
  }
  if (values.restrictedProjects !== user.restrictedProjects) {
    payload.restrictedProjects = values.restrictedProjects;
  }
  if (values.isOfficeUser !== user.isOfficeUser) {
    payload.isOfficeUser = values.isOfficeUser;
  }
  if (values.angajatExtern !== user.angajatExtern) {
    payload.angajatExtern = values.angajatExtern;
  }

  const trimmedPassword = values.password.trim();
  if (trimmedPassword) {
    payload.password = trimmedPassword;
  }

  return payload;
}

function mapApiValidationErrors(
  errors: { path: string; message: string }[],
): Partial<Record<keyof UserFormValues, string>> {
  const mapped: Partial<Record<keyof UserFormValues, string>> = {};

  for (const error of errors) {
    if (error.path === 'email' && !mapped.email) {
      mapped.email = 'Adresa de e-mail nu este validă.';
    }
    if (error.path === 'password' && !mapped.password) {
      mapped.password = 'Parola trebuie să aibă cel puțin 8 caractere.';
    }
    if (error.path === 'personId' && !mapped.personId) {
      mapped.personId = 'Persoana este obligatorie.';
    }
  }

  return mapped;
}

function mapApiFormError(message: string): string {
  switch (message) {
    case 'A user with this email already exists':
      return 'Există deja un utilizator cu acest e-mail.';
    case 'This person already has a user account':
      return 'Această persoană are deja un cont de utilizator.';
    case 'You cannot deactivate your own account':
      return 'Nu poți dezactiva propriul cont.';
    case 'You cannot demote your own account':
      return 'Nu poți retrograda propriul cont.';
    case 'You cannot delete your own account':
      return 'Nu poți șterge propriul cont.';
    default:
      return message;
  }
}

function mapZodFieldErrors(error: {
  flatten: () => { fieldErrors: Record<string, string[] | undefined> };
}) {
  const flat = error.flatten().fieldErrors;
  const mapped: Partial<Record<keyof UserFormValues, string>> = {};

  if (flat.email?.[0]) {
    mapped.email = 'Adresa de e-mail nu este validă.';
  }
  if (flat.password?.[0]) {
    mapped.password = 'Parola trebuie să aibă cel puțin 8 caractere.';
  }
  if (flat.personId?.[0]) {
    mapped.personId = 'Persoana este obligatorie.';
  }

  return mapped;
}

export interface UserFormPanelProps {
  open: boolean;
  mode: 'create' | 'edit';
  user: UserDto | null;
  onClose: () => void;
  onSaved: (updated?: UserDto) => void;
}

const LOOKUP_PAGE_SIZE = 200;

/** TODO: move to server-side person search when the list grows into the thousands. */
async function loadAllPersons(): Promise<PersonDto[]> {
  return loadAllPages((page, pageSize) => listPersons({ page, pageSize }), LOOKUP_PAGE_SIZE);
}

async function loadAllAssignedPersonIds(): Promise<Set<string>> {
  const users = await loadAllPages(
    (page, pageSize) => listUsers({ page, pageSize }),
    LOOKUP_PAGE_SIZE,
  );
  return new Set(users.map((entry) => entry.personId));
}

export function UserFormPanel({ open, mode, user, onClose, onSaved }: UserFormPanelProps) {
  const { showToast } = useToast();
  const [values, setValues] = useState<UserFormValues>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof UserFormValues, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [persons, setPersons] = useState<PersonDto[]>([]);
  const [assignedPersonIds, setAssignedPersonIds] = useState<Set<string>>(new Set());
  const [personsLoading, setPersonsLoading] = useState(false);

  const isBusy = isSubmitting || isDeleting;
  const title = mode === 'create' ? 'Utilizator nou' : 'Editează utilizatorul';

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    setPersonsLoading(true);

    Promise.all([loadAllPersons(), loadAllAssignedPersonIds()])
      .then(([allPersons, assignedIds]) => {
        if (!cancelled) {
          setPersons(allPersons);
          setAssignedPersonIds(assignedIds);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPersons([]);
          setAssignedPersonIds(new Set());
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPersonsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setConfirmDelete(false);
    setIsSubmitting(false);
    setIsDeleting(false);
    setValues(mode === 'edit' && user ? userToFormValues(user) : EMPTY_FORM);
  }, [open, mode, user]);

  const personOptions = useMemo((): SearchableSelectOption[] => {
    return persons.map((person) => {
      const hasAccount = assignedPersonIds.has(person.id);
      const isLinkedPerson = mode === 'edit' && user?.personId === person.id;
      const disabled = hasAccount && !isLinkedPerson;

      return {
        id: person.id,
        label: formatPersonName(person),
        description: person.employeeRole?.name,
        disabled,
        disabledSuffix: disabled ? 'are deja cont' : undefined,
      };
    });
  }, [persons, assignedPersonIds, mode, user?.personId]);

  const selectedPersonLabel = useMemo(() => {
    if (!values.personId) {
      return undefined;
    }

    if (mode === 'edit' && user?.personId === values.personId) {
      return formatPersonName(user.person);
    }

    return personOptions.find((option) => option.id === values.personId)?.label;
  }, [values.personId, mode, user, personOptions]);

  function updateField(field: keyof UserFormValues, value: string | boolean) {
    setValues((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (typeof value === 'boolean' || !current[field as keyof UserFormValues]) {
        return current;
      }
      const next = { ...current };
      delete next[field as keyof UserFormValues];
      return next;
    });
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy) {
      return;
    }

    setFormError(null);
    setFieldErrors({});

    // Auto presence is an admin-only setting: anything else saves it off, so
    // demoting an account that had it turns it off with the same save.
    const autoPresence = values.role === 'ADMIN' && values.autoPresence;

    const dailyWorkMinutes = parseDailyWorkHours(values.dailyWorkHours);
    if (dailyWorkMinutes === undefined) {
      setFieldErrors({ dailyWorkHours: DAILY_WORK_HOURS_ERROR });
      return;
    }

    if (mode === 'create') {
      const parsed = createUserSchema.safeParse({
        email: values.email,
        password: values.password,
        role: values.role,
        personId: values.personId,
        isActive: values.isActive,
        restrictedProjects: values.restrictedProjects,
        isOfficeUser: values.isOfficeUser,
        angajatExtern: values.angajatExtern,
      });

      if (!parsed.success) {
        setFieldErrors(mapZodFieldErrors(parsed.error));
        return;
      }

      setIsSubmitting(true);
      try {
        await createUser(parsed.data);
        if (autoPresence || dailyWorkMinutes !== null) {
          try {
            await updatePerson(values.personId, {
              ...(autoPresence ? { autoPresence: true } : {}),
              ...(dailyWorkMinutes !== null ? { dailyWorkMinutes } : {}),
            });
          } catch {
            // The account exists by now: saving again would only answer "e-mail
            // already used". Say what is missing and let the list show the account.
            showToast(
              'Contul a fost creat, dar norma sau prezența automată nu s-au salvat. Deschide contul și salvează din nou.',
              'error',
            );
            onSaved();
            onClose();
            return;
          }
        }
        showToast('Utilizator adăugat', 'success');
        onSaved();
        onClose();
      } catch (caught) {
        if (caught instanceof ApiError && (caught.status === 400 || caught.status === 409)) {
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

    if (!user) {
      return;
    }

    const payload = buildUpdatePayload(user, values);
    const autoPresenceChanged = autoPresence !== user.person.autoPresence;
    const dailyWorkMinutesChanged = dailyWorkMinutes !== user.person.dailyWorkMinutes;
    const hasPersonChanges = autoPresenceChanged || dailyWorkMinutesChanged;

    if (Object.keys(payload).length === 0 && !hasPersonChanges) {
      showToast('Nicio modificare de salvat', 'success');
      onClose();
      return;
    }

    // The account payload is validated only when there is one: the schema
    // refuses an empty object, and a change to auto presence or the norm alone
    // leaves it empty — those go to the person, not the account.
    const hasAccountChanges = Object.keys(payload).length > 0;
    const parsed = hasAccountChanges ? updateUserSchema.safeParse(payload) : null;
    if (parsed && !parsed.success) {
      setFieldErrors(mapZodFieldErrors(parsed.error));
      return;
    }

    setIsSubmitting(true);
    try {
      let saved = parsed?.success ? await updateUser(user.id, parsed.data) : user;
      if (hasPersonChanges) {
        await updatePerson(values.personId, {
          ...(autoPresenceChanged ? { autoPresence } : {}),
          ...(dailyWorkMinutesChanged ? { dailyWorkMinutes } : {}),
        });
        saved = { ...saved, person: { ...saved.person, autoPresence, dailyWorkMinutes } };
      }
      showToast('Utilizator actualizat', 'success');
      onSaved(saved);
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError && (caught.status === 400 || caught.status === 409)) {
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
    if (!user || isBusy) {
      return;
    }

    setIsDeleting(true);
    try {
      await deleteUser(user.id);
      showToast('Utilizator șters', 'success');
      onSaved();
      onClose();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 400) {
        setFormError(mapApiFormError(caught.message));
      } else {
        showToast(apiErrorToastMessage(caught), 'error');
      }
    } finally {
      setIsDeleting(false);
      setConfirmDelete(false);
    }
  }

  const footer = confirmDelete ? (
    <div role="alertdialog" aria-labelledby="user-delete-title">
      <p id="user-delete-title" className="text-sm text-text-secondary">
        Sigur ștergi acest utilizator?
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
    <div className="flex gap-2">
      <button
        type="submit"
        form="user-form"
        disabled={isBusy}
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
  );

  return (
    <SlideOverPanel
      open={open}
      title={title}
      onClose={onClose}
      disableClose={isBusy}
      footer={footer}
    >
      <form
        id="user-form"
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-col gap-4"
      >
        <TextField
          id="email"
          label="E-mail"
          type="email"
          value={values.email}
          error={fieldErrors.email}
          disabled={isBusy}
          required
          onChange={(value) => updateField('email', value)}
        />

        <PasswordField
          id="password"
          label={mode === 'create' ? 'Parolă' : 'Parolă nouă (lasă gol pentru a păstra)'}
          autoComplete="new-password"
          value={values.password}
          error={fieldErrors.password}
          disabled={isBusy}
          required={mode === 'create'}
          onChange={(value) => updateField('password', value)}
        />

        <SelectField
          id="role"
          label="Rol"
          required
          value={values.role}
          disabled={isBusy}
          options={[
            { id: 'ADMIN', label: 'ADMIN' },
            { id: 'EMPLOYEE', label: 'EMPLOYEE' },
          ]}
          onChange={(value) => updateField('role', value as UserRole)}
        />

        <SearchableSelect
          id="personId"
          label="Persoană"
          required
          placeholder="Caută persoana…"
          emptyMessage="Nicio persoană găsită."
          value={values.personId || null}
          selectedLabel={selectedPersonLabel}
          options={personOptions}
          disabled={isBusy || personsLoading}
          error={fieldErrors.personId}
          onChange={(personId) => updateField('personId', personId ?? '')}
        />

        <div>
          <TextField
            id="dailyWorkHours"
            label="Normă zilnică (ore)"
            inputMode="decimal"
            placeholder={String(DAILY_WORK_MINUTES / 60)}
            value={values.dailyWorkHours}
            error={fieldErrors.dailyWorkHours}
            disabled={isBusy || !values.personId}
            info={
              <>
                Orele de pontat pe zi, conform contractului. Ce e peste normă intră la ore
                suplimentare, ce e sub normă se scade. Lasă gol pentru {DAILY_WORK_MINUTES / 60}{' '}
                ore. Se salvează pe persoană, nu pe cont.
              </>
            }
            onChange={(value) => updateField('dailyWorkHours', value)}
          />
        </div>

        <div>
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.isActive}
              disabled={isBusy}
              onChange={(event) => updateField('isActive', event.target.checked)}
              className="size-4 rounded border-border accent-accent"
            />
            Activ
          </label>
          {!values.isActive && (
            <p className="mt-1 text-xs text-text-muted">
              Contul inactiv este deconectat imediat și nu se mai poate conecta. Apare la „Conturi
              inactive”.
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.role === 'ADMIN' || values.isOfficeUser}
              disabled={isBusy || values.role === 'ADMIN'}
              onChange={(event) => updateField('isOfficeUser', event.target.checked)}
              className="size-4 rounded border-border accent-accent"
            />
            Office
          </label>
          <InfoNote label="Office">
            {values.role === 'ADMIN'
              ? 'Conturile de administrator sunt automat office.'
              : 'Apare la „Office” în administrare și nu e numărat la „nu au pontat”.'}
          </InfoNote>
        </div>

        {values.role === 'ADMIN' && (
          <div className="flex items-center gap-1.5">
            <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={values.autoPresence}
                disabled={isBusy || !values.personId}
                onChange={(event) => updateField('autoPresence', event.target.checked)}
                className="size-4 rounded border-border accent-accent"
              />
              Prezență automată
            </label>
            <InfoNote label="Prezență automată">
              Nu pontează în aplicație (conducere, contabilitate). Pe pontajul pentru contabilitate
              apare prezent în fiecare zi lucrătoare fără concediu aprobat; nu are ore suplimentare.
              Se salvează pe persoană, nu pe cont.
            </InfoNote>
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.angajatExtern}
              disabled={isBusy}
              onChange={(event) => updateField('angajatExtern', event.target.checked)}
              className="size-4 rounded border-border accent-accent"
            />
            Angajat extern (colaborator)
          </label>
          <InfoNote label="Angajat extern (colaborator)">
            Nu intră în documentul pentru contabilitate și nu i se cer zile lipsă — nu are un număr
            fix de zile. Nu primește sondaje.
          </InfoNote>
        </div>

        <div className="flex items-center gap-1.5">
          <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={values.angajatExtern || values.restrictedProjects}
              disabled={isBusy || values.angajatExtern}
              onChange={(event) => updateField('restrictedProjects', event.target.checked)}
              className="size-4 rounded border-border accent-accent"
            />
            Vede doar proiecte alocate specific
          </label>
          <InfoNote label="Vede doar proiecte alocate specific">
            {values.angajatExtern
              ? 'Colaboratorii externi văd întotdeauna doar proiectele alocate specific.'
              : 'Ascunde proiectele vizibile pentru „Toți”; rămân doar cele atribuite funcției sale.'}
          </InfoNote>
        </div>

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
              <span>Șterge utilizatorul</span>
            </button>
          </div>
        )}
      </form>
    </SlideOverPanel>
  );
}

function getUserInitials(user: UserDto): string {
  return (user.person.firstName[0] + user.person.lastName[0]).toUpperCase();
}

export { getUserInitials };
