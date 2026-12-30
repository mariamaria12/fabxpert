/**
 * The worker's answer to "Unde lucrezi?" in the mobile app. It decides which
 * activities are offered and whether a project is picked at all.
 */
export const WORK_PLACES = ['workshop', 'site', 'noProject'] as const;

export type WorkPlace = (typeof WORK_PLACES)[number];

export const WORK_PLACE_LABELS: Record<WorkPlace, string> = {
  workshop: 'În hală',
  site: 'Pe șantier',
  noProject: 'Fără proiect',
};

/**
 * The entry under "Pe șantier" for a site that is no project in the list — not
 * added yet, closed long ago, or never going to be one. Its hours go on the
 * internal project.
 */
export const OTHER_SITE_LABEL = 'Alt șantier';

type ActivityPlaces = {
  showInWorkshop: boolean;
  showOnSite: boolean;
  showWithoutProject: boolean;
};

export function isActivityShownAt(activity: ActivityPlaces, place: WorkPlace): boolean {
  if (place === 'workshop') {
    // A list cached before the setting existed carries no flags: it reads as
    // the workshop-only default every activity started with.
    return activity.showInWorkshop !== false;
  }
  return (place === 'site' ? activity.showOnSite : activity.showWithoutProject) === true;
}

type ProjectPlaces = {
  isInternal: boolean;
  readyForExecution?: boolean;
  isOnSite?: boolean;
};

/**
 * Whether a project is in the list the worker picks from at a place. Internal
 * projects are in none: they are reached through "Fără proiect" and through
 * "Alt șantier".
 */
export function isProjectOfferedAt(project: ProjectPlaces, place: WorkPlace): boolean {
  if (project.isInternal || place === 'noProject') {
    return false;
  }
  if (place === 'site') {
    return project.isOnSite === true;
  }
  // A list cached before the site flag existed held workshop projects only.
  return project.readyForExecution !== false;
}

/**
 * The places a worker can choose from. The workshop is always there; the other
 * two appear once an activity is set up for them, and "Fără proiect" also needs
 * an internal project to log on.
 */
export function availableWorkPlaces(
  activities: ActivityPlaces[],
  hasInternalProject: boolean,
): WorkPlace[] {
  return WORK_PLACES.filter((place) => {
    if (place === 'workshop') {
      return true;
    }
    if (place === 'noProject' && !hasInternalProject) {
      return false;
    }
    return activities.some((activity) => isActivityShownAt(activity, place));
  });
}
