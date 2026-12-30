'use client';

import {
  createActivity,
  createActivitySchema,
  createEmployeeRole,
  createEmployeeRoleSchema,
  createHoursCategory,
  createHoursCategorySchema,
  deleteActivity,
  deleteEmployeeRole,
  deleteHoursCategory,
  listActivities,
  listEmployeeRoles,
  listHoursCategories,
  reorderHoursCategories,
  updateActivity,
  updateActivitySchema,
  updateEmployeeRole,
  updateEmployeeRoleSchema,
  updateHoursCategory,
  updateHoursCategorySchema,
  WORK_PLACES,
  WORK_PLACE_LABELS,
  isActivityShownAt,
  type ActivityDto,
  type WorkPlace,
  type CreateActivityInput,
  type CreateEmployeeRoleInput,
  type CreateHoursCategoryInput,
  type EmployeeRoleDto,
  type HoursCategoryDto,
  type UpdateActivityInput,
  type UpdateEmployeeRoleInput,
  type UpdateHoursCategoryInput,
} from '@fabxpert/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ADMIN_TAB_GROUPS, DEFAULT_ADMIN_TAB, parseAdminTab, type AdminTab } from './adminTabs';
import { CommunicationTab } from './CommunicationTab';
import { McpTab } from './McpTab';
import { UsersTab } from './UsersTab';
import { AssemblyIcon } from '@/components/AssemblyIcon';
import { LookupManager } from '@/components/LookupManager';
import { getRolePaletteColor } from '@/components/roleColors';

const ROLE_COPY = {
  addLabel: 'Adaugă rol',
  namePlaceholder: 'Nume rol',
  activeLabel: 'Activ',
  saveLabel: 'Salvează',
  cancelLabel: 'Anulează',
  formatDeleteConfirm: (name: string) => `Ștergi rolul „${name}"?`,
  deleteYes: 'Da',
  deleteNo: 'Nu',
  createdToast: 'Rol adăugat',
  updatedToast: 'Rol actualizat',
  deletedToast: 'Rol șters',
  duplicateNameError: 'Există deja un rol cu acest nume.',
  nameRequiredError: 'Numele este obligatoriu.',
} as const;

const ACTIVITY_COPY = {
  addLabel: 'Adaugă activitate',
  namePlaceholder: 'Nume activitate',
  activeLabel: 'Activ',
  saveLabel: 'Salvează',
  cancelLabel: 'Anulează',
  formatDeleteConfirm: (name: string) => `Ștergi activitatea „${name}"?`,
  deleteYes: 'Da',
  deleteNo: 'Nu',
  createdToast: 'Activitate adăugată',
  updatedToast: 'Activitate actualizată',
  deletedToast: 'Activitate ștearsă',
  duplicateNameError: 'Există deja o activitate cu acest nume.',
  nameRequiredError: 'Numele este obligatoriu.',
} as const;

const ACTIVITY_ASSEMBLY_FLAG = {
  label: 'Ansamble',
  hint: 'La pontajul pe această activitate se poate alege ce ansamble s-au făcut.',
  badgeLabel: 'Ansamble',
  badgeIcon: <AssemblyIcon className="text-[12px]" />,
  read: (item: ActivityDto) => item.tracksAssemblies,
} as const;

const ACTIVITY_PLACE_SHORT_LABELS: Record<WorkPlace, string> = {
  workshop: 'hală',
  site: 'șantier',
  noProject: 'fără proiect',
};

/** Where the mobile app offers an activity, as the three answers to "Unde lucrezi?". */
const ACTIVITY_PLACES = {
  label: 'Unde apare',
  hint: 'Pe telefon, activitatea apare doar la locurile bifate. În web apare peste tot.',
  options: WORK_PLACES.map((place) => ({ id: place, label: WORK_PLACE_LABELS[place] })),
  defaults: ['workshop'],
  read: (item: ActivityDto) => WORK_PLACES.filter((place) => isActivityShownAt(item, place)),
  // The usual case, workshop only, says nothing: the list stays quiet.
  summary: (item: ActivityDto) => {
    const places = WORK_PLACES.filter((place) => isActivityShownAt(item, place));
    if (places.length === 0) {
      return 'ascunsă pe telefon';
    }
    if (places.length === 1 && places[0] === 'workshop') {
      return null;
    }
    return places.map((place) => ACTIVITY_PLACE_SHORT_LABELS[place]).join(', ');
  },
} as const;

const HOURS_CATEGORY_COPY = {
  addLabel: 'Adaugă categorie',
  namePlaceholder: 'Nume categorie',
  activeLabel: 'Activă',
  saveLabel: 'Salvează',
  cancelLabel: 'Anulează',
  formatDeleteConfirm: (name: string) => `Ștergi categoria „${name}"?`,
  deleteYes: 'Da',
  deleteNo: 'Nu',
  createdToast: 'Categorie adăugată',
  updatedToast: 'Categorie actualizată',
  deletedToast: 'Categorie ștearsă',
  duplicateNameError: 'Există deja o categorie cu acest nume.',
  nameRequiredError: 'Numele este obligatoriu.',
} as const;

const HOURS_CATEGORY_INTRO = {
  label: 'Categorii de ore',
  text: 'Orele de pe o categorie se numără separat de lucrul obișnuit și nu devin ore suplimentare. Categoriile care completează norma o umplu în ordinea de aici.',
} as const;

const HOURS_CATEGORY_FILLS_NORM_FLAG = {
  label: 'Completează norma zilei',
  hint: 'Orele ei umplu ce lipsește până la norma zilei. Ce trece de normă nu devine ore suplimentare: se numără separat, pe categorie.',
  badgeLabel: 'completează norma',
  badgeIcon: <i className="ti ti-clock-check text-[12px]" aria-hidden="true" />,
  read: (item: HoursCategoryDto) => item.fillsDailyNorm,
} as const;

const HOURS_CATEGORY_ORDER = {
  read: (item: HoursCategoryDto) => item.sortOrder,
  save: reorderHoursCategories,
  moveUpLabel: 'Mută mai sus',
  moveDownLabel: 'Mută mai jos',
} as const;

/** The picker's first option: ordinary work, which belongs to no category. */
const NO_HOURS_CATEGORY = { id: '', label: 'Normală' } as const;

const ACTIVITY_ADD_LABELS: Record<WorkPlace, string> = {
  workshop: 'Adaugă activitate în hală',
  site: 'Adaugă activitate pe șantier',
  noProject: 'Adaugă activitate fără proiect',
};

/** One view per answer to "Unde lucrezi?", listing what the phone offers there. */
const ACTIVITY_VIEWS = {
  ariaLabel: 'Locul unde apare activitatea',
  emptyText: 'Nicio activitate la acest loc.',
  options: [
    {
      id: 'all',
      label: 'Toate',
      hint: 'Toate activitățile, oriunde apar.',
      matches: () => true,
    },
    ...WORK_PLACES.map((place) => ({
      id: place,
      label: WORK_PLACE_LABELS[place],
      hint: `Ce vede omul pe telefon când alege „${WORK_PLACE_LABELS[place]}”.`,
      addLabel: ACTIVITY_ADD_LABELS[place],
      matches: (item: ActivityDto) => isActivityShownAt(item, place),
      createChoices: [place],
      // The view already says this place, so the row names only the others.
      summary: (item: ActivityDto) => {
        const others = WORK_PLACES.filter(
          (other) => other !== place && isActivityShownAt(item, other),
        );
        return others.length > 0
          ? `și la ${others.map((other) => ACTIVITY_PLACE_SHORT_LABELS[other]).join(', ')}`
          : null;
      },
    })),
  ],
  section: (item: ActivityDto) => (item.hoursCategoryId ? 'Ore numărate separat' : null),
};

function activityPlacesInput(choices: string[]) {
  return {
    showInWorkshop: choices.includes('workshop'),
    showOnSite: choices.includes('site'),
    showWithoutProject: choices.includes('noProject'),
  };
}

export default function AdminPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activeTab = parseAdminTab(searchParams.get('tab'));
  const [activatedTabs, setActivatedTabs] = useState<Set<AdminTab>>(() => new Set([activeTab]));

  useEffect(() => {
    setActivatedTabs((current) => {
      if (current.has(activeTab)) {
        return current;
      }
      const next = new Set(current);
      next.add(activeTab);
      return next;
    });
  }, [activeTab]);

  const [hoursCategories, setHoursCategories] = useState<HoursCategoryDto[]>([]);

  // The activity form picks from this list and the rows name their category,
  // so it is read again whenever either tab is opened or the list changes.
  const loadHoursCategories = useCallback(async () => {
    try {
      setHoursCategories(await listHoursCategories(true));
    } catch {
      // The activities still list without it; the picker then offers only "Normală".
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'activities' || activeTab === 'hoursCategories') {
      void loadHoursCategories();
    }
  }, [activeTab, loadHoursCategories]);

  const activityHoursCategory = useMemo(() => {
    const nameById = new Map(hoursCategories.map((category) => [category.id, category.name]));
    return {
      label: 'Categorie de ore',
      hint: 'Orele de pe o categorie se numără separat de cele normale.',
      options: [
        NO_HOURS_CATEGORY,
        ...hoursCategories.map((category) => ({
          id: category.id,
          label: category.isActive ? category.name : `${category.name} (inactivă)`,
        })),
      ],
      defaultId: NO_HOURS_CATEGORY.id,
      read: (item: ActivityDto) => item.hoursCategoryId ?? NO_HOURS_CATEGORY.id,
      // Ordinary work is the usual case and says nothing.
      badge: (item: ActivityDto) =>
        item.hoursCategoryId ? (nameById.get(item.hoursCategoryId) ?? null) : null,
    };
  }, [hoursCategories]);

  const setActiveTab = useCallback(
    (tab: AdminTab) => {
      const params = new URLSearchParams(searchParams.toString());
      if (tab === DEFAULT_ADMIN_TAB) {
        params.delete('tab');
      } else {
        params.set('tab', tab);
      }
      const query = params.toString();
      router.replace(query ? `/admin?${query}` : '/admin');
    },
    [router, searchParams],
  );

  return (
    <div className="flex h-full flex-col">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-text-muted">
          FABXPERT · ADMIN
        </p>
        <h1 className="mt-1 hidden text-[22px] font-medium text-text-primary sm:block">
          Administrare
        </h1>
      </div>

      <div
        role="tablist"
        aria-label="Secțiuni administrare"
        className="mt-6 flex flex-wrap gap-1 border-b border-border-subtle pb-px sm:gap-x-4 sm:gap-y-3"
      >
        {ADMIN_TAB_GROUPS.map((group, groupIndex) => (
          <div
            key={group.label}
            role="presentation"
            // On a phone the groups dissolve and the tabs wrap as one row.
            className={`contents sm:block${
              groupIndex === 0 ? '' : ' sm:border-l sm:border-border-subtle sm:pl-4'
            }`}
          >
            {/* The name reaches screen readers through each tab's own label. */}
            <p
              aria-hidden="true"
              className="mb-1 hidden px-3 text-[10px] font-semibold uppercase tracking-[0.09em] text-text-disabled sm:block"
            >
              {group.label}
            </p>
            <div role="presentation" className="contents sm:flex sm:gap-1">
              {group.tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`${group.label}: ${tab.label}`}
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-2 rounded-t-md px-3 py-2 text-sm transition-colors ${
                      isActive
                        ? 'bg-accent/10 text-accent'
                        : 'text-text-muted hover:bg-surface-raised hover:text-text-secondary'
                    }`}
                  >
                    <i className={`ti ${tab.icon} text-base`} aria-hidden="true" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 min-h-0 flex-1">
        {activatedTabs.has('communication') && (
          <div hidden={activeTab !== 'communication'}>
            <CommunicationTab active={activeTab === 'communication'} />
          </div>
        )}

        {activatedTabs.has('users') && (
          <div hidden={activeTab !== 'users'}>
            <UsersTab active={activeTab === 'users'} />
          </div>
        )}

        {activatedTabs.has('roles') && (
          <div hidden={activeTab !== 'roles'}>
            <LookupManager<EmployeeRoleDto, CreateEmployeeRoleInput, UpdateEmployeeRoleInput>
              active={activeTab === 'roles'}
              hasColor={false}
              listItems={listEmployeeRoles}
              createItem={createEmployeeRole}
              updateItem={updateEmployeeRole}
              deleteItem={deleteEmployeeRole}
              createSchema={createEmployeeRoleSchema}
              updateSchema={updateEmployeeRoleSchema}
              buildCreateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
              })}
              buildUpdateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
              })}
              copy={ROLE_COPY}
              getDotColor={(_item, stableIndex) => getRolePaletteColor(stableIndex)}
            />
          </div>
        )}

        {activatedTabs.has('activities') && (
          <div hidden={activeTab !== 'activities'}>
            <LookupManager<ActivityDto, CreateActivityInput, UpdateActivityInput>
              active={activeTab === 'activities'}
              hasColor
              listItems={listActivities}
              createItem={createActivity}
              updateItem={updateActivity}
              deleteItem={deleteActivity}
              createSchema={createActivitySchema}
              updateSchema={updateActivitySchema}
              buildCreateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
                tracksAssemblies: values.flag,
                hoursCategoryId: values.kind || null,
                ...activityPlacesInput(values.choices),
                ...(values.color ? { color: values.color } : {}),
              })}
              buildUpdateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
                tracksAssemblies: values.flag,
                hoursCategoryId: values.kind || null,
                ...activityPlacesInput(values.choices),
                // "Fără culoare" on edit removes it, so it goes out as null.
                color: values.color || null,
              })}
              copy={ACTIVITY_COPY}
              getDotColor={(item) => item.color ?? 'var(--color-border-subtle)'}
              flag={ACTIVITY_ASSEMBLY_FLAG}
              choiceGroup={ACTIVITY_PLACES}
              kind={activityHoursCategory}
              views={ACTIVITY_VIEWS}
            />
          </div>
        )}

        {activatedTabs.has('hoursCategories') && (
          <div hidden={activeTab !== 'hoursCategories'}>
            <LookupManager<HoursCategoryDto, CreateHoursCategoryInput, UpdateHoursCategoryInput>
              active={activeTab === 'hoursCategories'}
              hasColor={false}
              listItems={listHoursCategories}
              createItem={createHoursCategory}
              updateItem={updateHoursCategory}
              deleteItem={deleteHoursCategory}
              createSchema={createHoursCategorySchema}
              updateSchema={updateHoursCategorySchema}
              buildCreateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
                fillsDailyNorm: values.flag,
              })}
              buildUpdateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
                fillsDailyNorm: values.flag,
              })}
              copy={HOURS_CATEGORY_COPY}
              flag={HOURS_CATEGORY_FILLS_NORM_FLAG}
              order={HOURS_CATEGORY_ORDER}
              intro={HOURS_CATEGORY_INTRO}
              onChanged={() => void loadHoursCategories()}
            />
          </div>
        )}

        {activatedTabs.has('claude') && (
          <div hidden={activeTab !== 'claude'}>
            <McpTab active={activeTab === 'claude'} />
          </div>
        )}
      </div>
    </div>
  );
}
