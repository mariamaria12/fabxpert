export const ADMIN_TABS = [
  'communication',
  'users',
  'roles',
  'activities',
  'hoursCategories',
  'claude',
] as const;

export type AdminTab = (typeof ADMIN_TABS)[number];

export const DEFAULT_ADMIN_TAB: AdminTab = 'users';

export function parseAdminTab(value: string | null | undefined): AdminTab {
  if (
    value === 'communication' ||
    value === 'roles' ||
    value === 'activities' ||
    value === 'hoursCategories' ||
    value === 'claude'
  ) {
    return value;
  }
  // Legacy Romanian tab slugs
  if (value === 'roluri') {
    return 'roles';
  }
  if (value === 'activitati') {
    return 'activities';
  }
  if (value === 'utilizatori') {
    return 'users';
  }
  return DEFAULT_ADMIN_TAB;
}

interface AdminTabItem {
  id: AdminTab;
  label: string;
  icon: string;
}

/** The sections by what they set up, so a new one has a place to go. */
export const ADMIN_TAB_GROUPS: { label: string; tabs: AdminTabItem[] }[] = [
  {
    label: 'Oameni',
    tabs: [
      { id: 'users', label: 'Utilizatori', icon: 'ti-user-shield' },
      { id: 'roles', label: 'Roluri', icon: 'ti-briefcase' },
    ],
  },
  {
    label: 'Pontaj',
    tabs: [
      { id: 'activities', label: 'Activități', icon: 'ti-tools' },
      { id: 'hoursCategories', label: 'Categorii de ore', icon: 'ti-tag' },
    ],
  },
  {
    label: 'Comunicare',
    tabs: [{ id: 'communication', label: 'Sondaje', icon: 'ti-message' }],
  },
  {
    label: 'Integrări',
    tabs: [{ id: 'claude', label: 'Claude', icon: 'ti-plug-connected' }],
  },
];
