import type { ActivityDto } from './dto/activity.dto';
import type { AssemblyProgressDto, ProjectAssemblyDto } from './dto/assembly.dto';

/**
 * Whether logging this activity on the project asks for assemblies. The
 * activity's flag is the default; a project can switch it off for itself.
 */
export function activityTracksAssembliesOnProject(
  activity: Pick<ActivityDto, 'id' | 'tracksAssemblies'>,
  untrackedActivityIds: readonly string[],
): boolean {
  return activity.tracksAssemblies && !untrackedActivityIds.includes(activity.id);
}

/** Pieces of this assembly already done for one activity. */
export function assemblyDoneForActivity(
  assembly: Pick<ProjectAssemblyDto, 'progress'>,
  activityId: string,
): number {
  return (
    assembly.progress.find((row: AssemblyProgressDto) => row.activityId === activityId)
      ?.quantityDone ?? 0
  );
}

/**
 * How many pieces are still open for one activity. Never negative — an
 * over-reported assembly reads as "nothing left", and the excess surfaces
 * through isAssemblyOverDone instead.
 */
export function assemblyRemainingForActivity(
  assembly: Pick<ProjectAssemblyDto, 'quantity' | 'progress'>,
  activityId: string,
): number {
  return Math.max(0, assembly.quantity - assemblyDoneForActivity(assembly, activityId));
}

/**
 * More pieces reported than the list says exist. The shop floor is usually
 * right and the list is stale, so this is a flag for the admin, never a block.
 */
export function isAssemblyOverDone(
  assembly: Pick<ProjectAssemblyDto, 'quantity' | 'progress'>,
  activityId: string,
): boolean {
  return assemblyDoneForActivity(assembly, activityId) > assembly.quantity;
}

/** Every activity that has work logged against this assembly is over quantity. */
export function assemblyHasOverDoneActivity(
  assembly: Pick<ProjectAssemblyDto, 'quantity' | 'progress'>,
): boolean {
  return assembly.progress.some((row) => row.quantityDone > assembly.quantity);
}

export type AssemblyListWeight = {
  /** Kilograms for the whole list — pieces times weight per piece. Null when no line has a weight. */
  weightKg: number | null;
  /** Lines with no weight per piece; the total above leaves them out. */
  withoutWeight: number;
};

/**
 * What the list weighs, from what the drawing list filled in. A missing weight
 * per piece is left out and counted, never guessed — the total is flagged as
 * partial rather than withheld.
 */
export function assemblyListWeight(
  assemblies: Pick<ProjectAssemblyDto, 'quantity' | 'weightPerPiece'>[],
): AssemblyListWeight {
  let weightKg = 0;
  let weighed = 0;
  let withoutWeight = 0;

  for (const assembly of assemblies) {
    if (assembly.weightPerPiece === null) {
      withoutWeight += 1;
      continue;
    }
    weighed += 1;
    weightKg += assembly.quantity * assembly.weightPerPiece;
  }

  return { weightKg: weighed > 0 ? weightKg : null, withoutWeight };
}

/** Kilograms one piece counts for in the progress base. A missing weight counts only the fixed part. */
export function assemblyEquivalentWeight(weightPerPiece: number | null, fixedWeightKg: number): number {
  return (weightPerPiece ?? 0) + fixedWeightKg;
}

export type ProjectProgressInput = {
  /** Equivalent kilograms closed per tracked activity id. */
  doneEquivalentKgByActivity: Record<string, number>;
  /** Equivalent kilograms the list holds — what each activity has to close. */
  totalEquivalentKg: number;
  /** Share per tracked activity id, summing to 1 (see sharesForActivities). */
  activityShares: Record<string, number>;
};

/**
 * How far the project is, 0–100: each tracked activity closes the whole list,
 * weighted by its share. Null when there is no list or nothing is tracked.
 */
export function projectProgressPercent({
  doneEquivalentKgByActivity,
  totalEquivalentKg,
  activityShares,
}: ProjectProgressInput): number | null {
  const activityIds = Object.keys(activityShares);
  if (totalEquivalentKg <= 0 || activityIds.length === 0) {
    return null;
  }
  const done = activityIds.reduce(
    (total, id) =>
      total + activityShares[id] * Math.min(1, (doneEquivalentKgByActivity[id] ?? 0) / totalEquivalentKg),
    0,
  );
  // Sums of float kilograms and shares land a hair off: a finished list comes
  // out at 99.9999…, which the rounded-down display shows as 99%. Trim the noise.
  const percent = Math.round(done * 100 * PERCENT_PRECISION) / PERCENT_PRECISION;
  return Math.min(100, Math.max(0, percent));
}

const PERCENT_PRECISION = 1e6;

/** Rounded down, so a project is never shown as done before it is. */
export function formatProjectProgress(percent: number): string {
  return `${Math.floor(percent)}%`;
}

export type AssemblyTrackedActivity = { id: string; name: string; color: string | null };

/**
 * The activities that have reported pieces on this list, one column each.
 * There is no per-project list of steps, so the steps are whatever the shop
 * has logged so far — a project that only started cutting shows one column.
 * `excludedActivityIds` drops the ones that no longer track assemblies here:
 * their logged pieces stay on record but no longer decide what is finished.
 */
export function assemblyTrackedActivities(
  assemblies: Pick<ProjectAssemblyDto, 'progress'>[],
  excludedActivityIds: ReadonlySet<string> = new Set(),
): AssemblyTrackedActivity[] {
  const byId = new Map<string, AssemblyTrackedActivity>();
  for (const assembly of assemblies) {
    for (const entry of assembly.progress) {
      if (!byId.has(entry.activityId) && !excludedActivityIds.has(entry.activityId)) {
        byId.set(entry.activityId, {
          id: entry.activityId,
          name: entry.activityName,
          color: entry.activityColor,
        });
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'ro-RO'));
}

/**
 * The activities whose pieces do not count on this project: switched off for
 * assemblies everywhere, or unticked on the project itself.
 */
export function assemblyExcludedActivityIds(
  activities: Pick<ActivityDto, 'id' | 'tracksAssemblies'>[],
  untrackedActivityIds: readonly string[],
): Set<string> {
  return new Set([
    ...untrackedActivityIds,
    ...activities.filter((activity) => !activity.tracksAssemblies).map((activity) => activity.id),
  ]);
}

/** Done for every tracked step. With nothing logged yet, nothing counts as done. */
export function isAssemblyComplete(
  assembly: Pick<ProjectAssemblyDto, 'progress' | 'quantity'>,
  activities: Pick<AssemblyTrackedActivity, 'id'>[],
): boolean {
  return (
    activities.length > 0 &&
    activities.every(
      (activity) => assemblyDoneForActivity(assembly, activity.id) >= assembly.quantity,
    )
  );
}
