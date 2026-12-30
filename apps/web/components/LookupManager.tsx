'use client';

import { ApiError } from '@fabxpert/shared';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ColorField } from '@/components/ColorField';
import { useBusinessAutofillProps } from '@/components/inputAutofill';
import { compareStableLookupOrder } from '@/components/roleColors';
import { useToast } from '@/context/ToastContext';
import { apiErrorToastMessage } from '@/utils/apiToastMessage';
import { replaceById } from '@/utils/replaceById';

export interface LookupItemBase {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface LookupItemWithColor extends LookupItemBase {
  color: string | null;
}

export type LookupItem = LookupItemBase | LookupItemWithColor;

interface InlineFormValues {
  name: string;
  isActive: boolean;
  color: string | null;
  /** The optional extra flag; false for lookups that do not declare one. */
  flag: boolean;
  /** Ids ticked in the optional choice group; empty for lookups without one. */
  choices: string[];
  /** The option picked in the optional kind; empty for lookups without one. */
  kind: string;
}

const EMPTY_FORM: InlineFormValues = {
  name: '',
  isActive: true,
  color: null,
  flag: false,
  choices: [],
  kind: '',
};

/**
 * One extra yes/no property a lookup can carry beyond name, colour and active
 * — "Ansamble" on activities. Rows that have it on show a badge, so the list
 * answers "which ones is this on for?" without opening anything.
 */
export interface LookupManagerFlag<TItem> {
  /** Checkbox label in the editor. */
  label: string;
  /** One line under the checkbox saying what turning it on does. */
  hint?: string;
  /** Badge text on rows that have it on. */
  badgeLabel: string;
  /** Icon shown in the badge, sized by the caller. */
  badgeIcon: ReactNode;
  read: (item: TItem) => boolean;
}

/**
 * A set of yes/no options edited together — "Unde apare" on activities. Rows
 * show a short summary where the caller returns one.
 */
export interface LookupManagerChoiceGroup<TItem> {
  /** Heading above the checkboxes. */
  label: string;
  /** One line under the heading saying what the options decide. */
  hint?: string;
  options: readonly { id: string; label: string }[];
  /** Ticked on a new item. */
  defaults: readonly string[];
  read: (item: TItem) => string[];
  /** Short text on the row, or null to show nothing. */
  summary?: (item: TItem) => string | null;
}

/**
 * One option out of a few — "Felul orelor" on activities. Rows show a badge
 * where the caller returns one.
 */
export interface LookupManagerKind<TItem> {
  /** Heading above the options. */
  label: string;
  /** One line under the heading saying what the option decides. */
  hint?: string;
  options: readonly { id: string; label: string }[];
  /** Picked on a new item. */
  defaultId: string;
  read: (item: TItem) => string;
  /** Badge on the row: a short label, with the full one as its tooltip. Null shows nothing. */
  badge?: (item: TItem) => { label: string; title: string } | null;
  /**
   * What else the form should be set to when an option is picked — a
   * suggestion the admin can still change before saving.
   */
  suggestOnPick?: (id: string) => { flag?: boolean; choices?: string[] } | null;
}

export interface LookupManagerCopy {
  addLabel: string;
  namePlaceholder: string;
  activeLabel: string;
  saveLabel: string;
  cancelLabel: string;
  formatDeleteConfirm: (name: string) => string;
  deleteYes: string;
  deleteNo: string;
  createdToast: string;
  updatedToast: string;
  deletedToast: string;
  duplicateNameError: string;
  nameRequiredError: string;
}

export interface LookupManagerProps<TItem extends LookupItem, TCreate, TUpdate> {
  hasColor: boolean;
  listItems: (includeInactive: true) => Promise<TItem[]>;
  createItem: (input: TCreate) => Promise<TItem>;
  updateItem: (id: string, input: TUpdate) => Promise<TItem>;
  deleteItem: (id: string) => Promise<void>;
  createSchema: {
    safeParse: (
      input: unknown,
    ) => { success: true; data: TCreate } | { success: false; error: unknown };
  };
  updateSchema: {
    safeParse: (
      input: unknown,
    ) => { success: true; data: TUpdate } | { success: false; error: unknown };
  };
  buildCreateInput: (values: InlineFormValues) => TCreate;
  buildUpdateInput: (values: InlineFormValues) => TUpdate;
  copy: LookupManagerCopy;
  /** When false, data is not fetched (lazy tab activation). */
  active: boolean;
  /** Return a dot color to render, or null to omit the dot. */
  getDotColor?: (item: TItem, stableIndex: number) => string | null;
  /** Omit for lookups with no extra flag — roles have none. */
  flag?: LookupManagerFlag<TItem>;
  /** Omit for lookups with no option group. */
  choiceGroup?: LookupManagerChoiceGroup<TItem>;
  /** Omit for lookups with no kind. */
  kind?: LookupManagerKind<TItem>;
}

const inputClassName =
  'w-full rounded-md border border-border bg-surface-raised px-3 py-[10px] text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent';

type ColumnSide = 'left' | 'right';

function getItemColor(item: LookupItem): string | null {
  return 'color' in item ? item.color : null;
}

function mapDuplicateError(message: string, copy: LookupManagerCopy): string {
  const lower = message.toLowerCase();
  if (lower.includes('already exists')) {
    return copy.duplicateNameError;
  }
  return message;
}

function sortLookupItems<T extends LookupItem>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    if (left.isActive !== right.isActive) {
      return left.isActive ? -1 : 1;
    }
    return left.name.localeCompare(right.name, 'ro');
  });
}

function assignInitialColumns<T extends LookupItem>(items: T[]): Map<string, ColumnSide> {
  const stable = [...items].sort(compareStableLookupOrder);
  const midpoint = Math.ceil(stable.length / 2);
  const map = new Map<string, ColumnSide>();

  stable.forEach((item, index) => {
    map.set(item.id, index < midpoint ? 'left' : 'right');
  });

  return map;
}

function mergeColumnAssignments<T extends LookupItem>(
  items: T[],
  previous: Map<string, ColumnSide>,
): Map<string, ColumnSide> {
  const next = new Map<string, ColumnSide>();
  const stable = [...items].sort(compareStableLookupOrder);
  const midpoint = Math.ceil(stable.length / 2);

  for (const item of items) {
    const existing = previous.get(item.id);
    if (existing) {
      next.set(item.id, existing);
      continue;
    }

    const stableIndex = stable.findIndex((entry) => entry.id === item.id);
    next.set(item.id, stableIndex < midpoint ? 'left' : 'right');
  }

  return next;
}

export function LookupManager<TItem extends LookupItem, TCreate, TUpdate>({
  hasColor,
  listItems,
  createItem,
  updateItem,
  deleteItem,
  createSchema,
  updateSchema,
  buildCreateInput,
  buildUpdateInput,
  copy,
  active,
  getDotColor,
  flag,
  choiceGroup,
  kind,
}: LookupManagerProps<TItem, TCreate, TUpdate>) {
  const { showToast } = useToast();
  const businessAutofill = useBusinessAutofillProps();
  const [items, setItems] = useState<TItem[]>([]);
  const [columnById, setColumnById] = useState<Map<string, ColumnSide>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<'closed' | 'create' | 'edit'>('closed');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<InlineFormValues>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [colorDraftInvalid, setColorDraftInvalid] = useState(false);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await listItems(true);
      setItems(data);
      setColumnById((previous) => {
        if (previous.size === 0) {
          return assignInitialColumns(data);
        }
        return mergeColumnAssignments(data, previous);
      });
    } catch (caught) {
      setError(apiErrorToastMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [listItems]);

  useEffect(() => {
    if (active) {
      void loadItems();
    }
  }, [active, loadItems]);

  const stableIndexById = useMemo(() => {
    const stable = [...items].sort(compareStableLookupOrder);
    const map = new Map<string, number>();
    stable.forEach((item, index) => {
      map.set(item.id, index);
    });
    return map;
  }, [items]);

  function closeEditor() {
    setEditorMode('closed');
    setEditingId(null);
    setFormValues(EMPTY_FORM);
    setFormError(null);
    setColorDraftInvalid(false);
  }

  function openCreateEditor() {
    setConfirmDeleteId(null);
    setEditorMode('create');
    setEditingId(null);
    setFormValues({
      ...EMPTY_FORM,
      choices: choiceGroup ? [...choiceGroup.defaults] : [],
      kind: kind ? kind.defaultId : '',
    });
    setFormError(null);
    setColorDraftInvalid(false);
  }

  function openEditEditor(item: TItem) {
    setConfirmDeleteId(null);
    setEditorMode('edit');
    setEditingId(item.id);
    setFormValues({
      name: item.name,
      isActive: item.isActive,
      color: getItemColor(item),
      flag: flag ? flag.read(item) : false,
      choices: choiceGroup ? choiceGroup.read(item) : [],
      kind: kind ? kind.read(item) : '',
    });
    setFormError(null);
    setColorDraftInvalid(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting || colorDraftInvalid) {
      return;
    }

    const trimmedName = formValues.name.trim();
    if (!trimmedName) {
      setFormError(copy.nameRequiredError);
      return;
    }

    setFormError(null);
    setIsSubmitting(true);

    try {
      if (editorMode === 'create') {
        const parsed = createSchema.safeParse(buildCreateInput(formValues));
        if (!parsed.success) {
          setFormError(copy.nameRequiredError);
          return;
        }
        await createItem(parsed.data);
        showToast(copy.createdToast, 'success');
        closeEditor();
        await loadItems();
        return;
      }

      if (editorMode === 'edit' && editingId) {
        const parsed = updateSchema.safeParse(buildUpdateInput(formValues));
        if (!parsed.success) {
          setFormError(copy.nameRequiredError);
          return;
        }
        const updated = await updateItem(editingId, parsed.data);
        showToast(copy.updatedToast, 'success');
        closeEditor();
        setItems((current) => replaceById(current, updated));
      }
    } catch (caught) {
      if (caught instanceof ApiError && (caught.status === 409 || caught.status === 400)) {
        setFormError(mapDuplicateError(caught.message, copy));
      } else {
        showToast(apiErrorToastMessage(caught), 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    if (isDeleting) {
      return;
    }

    setIsDeleting(true);
    try {
      await deleteItem(id);
      showToast(copy.deletedToast, 'success');
      setConfirmDeleteId(null);
      if (editingId === id) {
        closeEditor();
      }
      setItems((current) => current.filter((item) => item.id !== id));
      setColumnById((current) => {
        const next = new Map(current);
        next.delete(id);
        return next;
      });
    } catch (caught) {
      showToast(apiErrorToastMessage(caught), 'error');
    } finally {
      setIsDeleting(false);
    }
  }

  function renderInlineForm() {
    return (
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex w-full min-w-[16rem] max-w-xl flex-col gap-3 rounded-lg border border-accent/30 bg-surface-raised p-3"
      >
        <input
          type="text"
          value={formValues.name}
          disabled={isSubmitting}
          placeholder={copy.namePlaceholder}
          onChange={(event) => {
            setFormValues((current) => ({ ...current, name: event.target.value }));
            setFormError(null);
          }}
          className={inputClassName}
          autoFocus
          {...businessAutofill}
        />

        {hasColor && (
          <ColorField
            id={`lookup-color-${editingId ?? 'new'}`}
            value={formValues.color}
            disabled={isSubmitting}
            onChange={(color) => setFormValues((current) => ({ ...current, color }))}
            onDraftInvalidChange={setColorDraftInvalid}
          />
        )}

        <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            checked={formValues.isActive}
            disabled={isSubmitting}
            onChange={(event) =>
              setFormValues((current) => ({ ...current, isActive: event.target.checked }))
            }
            className="size-4 rounded border-border accent-accent"
          />
          {copy.activeLabel}
        </label>

        {kind && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm text-text-secondary">{kind.label}</legend>
            {kind.hint && <p className="text-xs text-text-muted">{kind.hint}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
              {kind.options.map((option) => (
                <label
                  key={option.id}
                  className="inline-flex items-center gap-2 text-sm text-text-secondary"
                >
                  <input
                    type="radio"
                    name={`lookup-kind-${editingId ?? 'new'}`}
                    checked={formValues.kind === option.id}
                    disabled={isSubmitting}
                    onChange={() =>
                      setFormValues((current) => ({
                        ...current,
                        ...(kind.suggestOnPick?.(option.id) ?? {}),
                        kind: option.id,
                      }))
                    }
                    className="size-4 border-border accent-accent"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {flag && (
          <div className="flex flex-col gap-1">
            <label className="inline-flex items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={formValues.flag}
                disabled={isSubmitting}
                onChange={(event) =>
                  setFormValues((current) => ({ ...current, flag: event.target.checked }))
                }
                className="size-4 rounded border-border accent-accent"
              />
              {flag.label}
            </label>
            {flag.hint && <p className="pl-6 text-xs text-text-muted">{flag.hint}</p>}
          </div>
        )}

        {choiceGroup && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm text-text-secondary">{choiceGroup.label}</legend>
            {choiceGroup.hint && <p className="text-xs text-text-muted">{choiceGroup.hint}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">
              {choiceGroup.options.map((option) => (
                <label
                  key={option.id}
                  className="inline-flex items-center gap-2 text-sm text-text-secondary"
                >
                  <input
                    type="checkbox"
                    checked={formValues.choices.includes(option.id)}
                    disabled={isSubmitting}
                    onChange={(event) =>
                      setFormValues((current) => ({
                        ...current,
                        choices: event.target.checked
                          ? [...current.choices, option.id]
                          : current.choices.filter((id) => id !== option.id),
                      }))
                    }
                    className="size-4 rounded border-border accent-accent"
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {formError && (
          <p role="alert" className="text-xs text-danger">
            {formError}
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="submit"
            disabled={isSubmitting || colorDraftInvalid}
            className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-contrast disabled:cursor-not-allowed disabled:opacity-60"
          >
            {copy.saveLabel}
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={closeEditor}
            className="rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            {copy.cancelLabel}
          </button>
        </div>
      </form>
    );
  }

  function renderItemRow(item: TItem) {
    const isEditingThis = editorMode === 'edit' && editingId === item.id;
    const isConfirmingDelete = confirmDeleteId === item.id;
    const stableIndex = stableIndexById.get(item.id) ?? 0;
    const dotColor = getDotColor?.(item, stableIndex) ?? null;
    const choiceSummary = choiceGroup?.summary?.(item) ?? null;
    const kindBadge = kind?.badge?.(item) ?? null;

    if (isEditingThis) {
      return (
        <div key={item.id} className="border-b border-border-subtle py-3">
          {renderInlineForm()}
        </div>
      );
    }

    if (isConfirmingDelete) {
      return (
        <div
          key={item.id}
          className="flex items-center gap-2 border-b border-border-subtle py-2.5 text-sm"
        >
          <span className="min-w-0 flex-1 text-text-secondary">
            {copy.formatDeleteConfirm(item.name)}
          </span>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => void handleDelete(item.id)}
            className="font-medium text-danger hover:opacity-80 disabled:opacity-50"
          >
            {copy.deleteYes}
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => setConfirmDeleteId(null)}
            className="text-text-secondary hover:text-text-primary disabled:opacity-50"
          >
            {copy.deleteNo}
          </button>
        </div>
      );
    }

    return (
      <div
        key={item.id}
        className={`group flex items-center gap-2.5 border-b border-border-subtle py-2.5 transition-opacity${
          item.isActive ? '' : ' opacity-[0.55]'
        }`}
      >
        {dotColor && (
          <span
            className="size-[11px] shrink-0 rounded-full"
            style={{ background: dotColor }}
            aria-hidden="true"
          />
        )}

        <span className="min-w-0 flex-auto truncate text-[13px] text-text-primary">{item.name}</span>

        {choiceSummary && (
          // Gives way before the name does: the name is what the row is for.
          <span className="min-w-0 shrink-[10] truncate text-[11px] text-text-muted">
            {choiceSummary}
          </span>
        )}

        {kindBadge && (
          <span
            title={kindBadge.title}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-border-subtle px-1.5 py-0.5 text-[11px] font-medium text-text-secondary"
          >
            <i className="ti ti-route text-[12px]" aria-hidden="true" />
            {kindBadge.label}
          </span>
        )}

        {flag?.read(item) && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-accent/10 px-1.5 py-0.5 text-[11px] font-medium text-accent">
            {flag.badgeIcon}
            {flag.badgeLabel}
          </span>
        )}

        {!item.isActive && (
          <span className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-text-muted">
            inactiv
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="Editează"
            disabled={editorMode !== 'closed'}
            onClick={() => openEditEditor(item)}
            className="rounded p-1 text-text-muted opacity-70 transition-all hover:bg-surface-raised hover:text-text-primary group-hover:opacity-100 focus:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <i className="ti ti-pencil text-sm" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Șterge"
            disabled={editorMode !== 'closed'}
            onClick={() => setConfirmDeleteId(item.id)}
            className="rounded p-1 text-text-muted opacity-70 transition-all hover:bg-surface-raised hover:text-danger group-hover:opacity-100 focus:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <i className="ti ti-trash text-sm" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  const sortedItems = useMemo(() => sortLookupItems(items), [items]);

  const leftColumnItems = useMemo(
    () => sortedItems.filter((item) => columnById.get(item.id) === 'left'),
    [sortedItems, columnById],
  );

  const rightColumnItems = useMemo(
    () => sortedItems.filter((item) => columnById.get(item.id) === 'right'),
    [sortedItems, columnById],
  );

  if (!active) {
    return null;
  }

  return (
    <div>
      {error && (
        <div className="mb-4 flex items-center justify-between gap-4 rounded-md border border-border-subtle bg-[var(--color-toast-error-bg)] px-4 py-3">
          <p className="text-sm text-danger">{error}</p>
          <button
            type="button"
            onClick={() => void loadItems()}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
          >
            Reîncearcă
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <p className="text-sm text-text-muted">Se încarcă…</p>
      ) : (
        <div className="w-full max-w-[70%]">
          <div className="grid grid-cols-1 gap-x-10 md:grid-cols-2">
            <div>{leftColumnItems.map((item) => renderItemRow(item))}</div>
            <div>{rightColumnItems.map((item) => renderItemRow(item))}</div>
          </div>

          <div className="mt-4">
            {editorMode === 'create' ? (
              <div className="max-w-xl">{renderInlineForm()}</div>
            ) : (
              <button
                type="button"
                disabled={editorMode !== 'closed'}
                onClick={openCreateEditor}
                className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-sm text-text-muted transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <i className="ti ti-plus text-sm" aria-hidden="true" />
                {copy.addLabel}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
