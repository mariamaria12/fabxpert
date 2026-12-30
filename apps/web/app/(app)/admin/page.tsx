'use client';

import {
  createActivity,
  createActivitySchema,
  createEmployeeRole,
  createEmployeeRoleSchema,
  deleteActivity,
  deleteEmployeeRole,
  listActivities,
  listEmployeeRoles,
  updateActivity,
  updateActivitySchema,
  updateEmployeeRole,
  updateEmployeeRoleSchema,
  ACTIVITY_HOURS_KINDS,
  ACTIVITY_HOURS_KIND_LABELS,
  WORK_PLACES,
  WORK_PLACE_LABELS,
  isActivityShownAt,
  isTransitHoursKind,
  type ActivityDto,
  type ActivityHoursKind,
  type WorkPlace,
  type CreateActivityInput,
  type CreateEmployeeRoleInput,
  type EmployeeRoleDto,
  type UpdateActivityInput,
  type UpdateEmployeeRoleInput,
} from '@fabxpert/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  ADMIN_TAB_ITEMS,
  DEFAULT_ADMIN_TAB,
  parseAdminTab,
  type AdminTab,
} from './adminTabs';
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

/** Work, or the road to a site as a passenger or as the driver. */
const ACTIVITY_HOURS_KIND = {
  label: 'Felul orelor',
  hint: 'Tranzitul e drumul spre și de la șantier. Orele de pasager și cele de șofer se țin separat.',
  options: ACTIVITY_HOURS_KINDS.map((kind) => ({
    id: kind,
    label: ACTIVITY_HOURS_KIND_LABELS[kind],
  })),
  defaultId: 'WORK',
  read: (item: ActivityDto) => item.hoursKind,
  // Work is the usual case and says nothing. The row is narrow, so the badge
  // keeps the one word that tells the two kinds of transit apart.
  badge: (item: ActivityDto) =>
    isTransitHoursKind(item.hoursKind)
      ? {
          label: item.hoursKind === 'TRANSIT_DRIVER' ? 'Șofer' : 'Pasager',
          title: ACTIVITY_HOURS_KIND_LABELS[item.hoursKind],
        }
      : null,
  // The road is logged on site and has no assemblies; the admin can still change both.
  suggestOnPick: (id: string) =>
    isTransitHoursKind(toActivityHoursKind(id)) ? { flag: false, choices: ['site'] } : null,
} as const;

function toActivityHoursKind(id: string): ActivityHoursKind {
  return ACTIVITY_HOURS_KINDS.find((kind) => kind === id) ?? 'WORK';
}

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
  const [activatedTabs, setActivatedTabs] = useState<Set<AdminTab>>(
    () => new Set([activeTab]),
  );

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
        <h1 className="mt-1 hidden text-[22px] font-medium text-text-primary sm:block">Administrare</h1>
      </div>

      <div
        role="tablist"
        aria-label="Secțiuni administrare"
        className="mt-6 flex flex-wrap gap-1 border-b border-border-subtle pb-px"
      >
        {ADMIN_TAB_ITEMS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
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
                hoursKind: toActivityHoursKind(values.kind),
                ...activityPlacesInput(values.choices),
                ...(values.color ? { color: values.color } : {}),
              })}
              buildUpdateInput={(values) => ({
                name: values.name.trim(),
                isActive: values.isActive,
                tracksAssemblies: values.flag,
                hoursKind: toActivityHoursKind(values.kind),
                ...activityPlacesInput(values.choices),
                // "Fără culoare" on edit removes it, so it goes out as null.
                color: values.color || null,
              })}
              copy={ACTIVITY_COPY}
              getDotColor={(item) => item.color ?? 'var(--color-border-subtle)'}
              flag={ACTIVITY_ASSEMBLY_FLAG}
              choiceGroup={ACTIVITY_PLACES}
              kind={ACTIVITY_HOURS_KIND}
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
