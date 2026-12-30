/**
 * How an activity's hours are counted for a person's day: as work, or as the
 * road to and from a site. The kind is set on the activity, so the rows can be
 * renamed and more than one activity can share a kind.
 */
export const ACTIVITY_HOURS_KINDS = ['WORK', 'TRANSIT_PASSENGER', 'TRANSIT_DRIVER'] as const;

export type ActivityHoursKind = (typeof ACTIVITY_HOURS_KINDS)[number];

export const ACTIVITY_HOURS_KIND_LABELS: Record<ActivityHoursKind, string> = {
  WORK: 'Lucru',
  TRANSIT_PASSENGER: 'Tranzit pasager',
  TRANSIT_DRIVER: 'Tranzit șofer',
};

/**
 * The road as a passenger or as the driver. A list cached before the setting
 * existed carries no kind and reads as work.
 */
export function isTransitHoursKind(kind: ActivityHoursKind | null | undefined): boolean {
  return kind === 'TRANSIT_PASSENGER' || kind === 'TRANSIT_DRIVER';
}
