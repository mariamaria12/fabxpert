import { DAILY_WORK_MINUTES } from './overtime';

/** One person's day, with the minutes logged on each kind of activity. */
export type TransitDay = {
  /** Logged on work activities, in the workshop or on site. */
  workMinutes: number;
  /** Logged on the road as a passenger. */
  passengerMinutes: number;
  /** Logged on the road as the driver. */
  driverMinutes: number;
  /** Approved leave covering the day; it takes its share of the norm before transit does. */
  leaveMinutes?: number;
  /** False on a weekend or a public holiday, which have no norm. Defaults to true. */
  isWorkingDay?: boolean;
};

export type TransitDaySplit = {
  /**
   * What the day counts for against the norm: the work, plus the transit that
   * filled what the work left open. This is the day's `loggedMinutes` for the
   * overtime balance and for the weekend columns.
   */
  countedMinutes: number;
  /** Passenger time inside the norm. Already part of the day; counted nowhere else. */
  passengerInNormMinutes: number;
  /** Passenger time past the norm, counted apart from the balance. */
  passengerOverNormMinutes: number;
  /** Driver time inside the norm: part of the day, and counted once more on its own. */
  driverInNormMinutes: number;
  /** Driver time past the norm, counted apart from the balance. */
  driverOverNormMinutes: number;
};

/**
 * Splits a day's transit into what fills the norm and what goes past it.
 *
 * Work is compared with the norm on its own, so only work earns overtime. When
 * the work (and any leave) falls short, transit fills the gap up to the norm
 * and the day owes nothing; the driver's time fills first, then the
 * passenger's. Whatever transit is left is past the norm: it never becomes
 * overtime and is counted in columns of its own.
 *
 * A Saturday, a Sunday or a public holiday has no norm to fill, so all of its
 * transit is past the norm and only the work is counted as that day's hours.
 *
 * The order the pontaje were logged in does not matter: the day is added up
 * first.
 */
export function splitTransitDay(
  day: TransitDay,
  dailyWorkMinutes = DAILY_WORK_MINUTES,
): TransitDaySplit {
  if (day.isWorkingDay === false) {
    return {
      countedMinutes: day.workMinutes,
      passengerInNormMinutes: 0,
      passengerOverNormMinutes: day.passengerMinutes,
      driverInNormMinutes: 0,
      driverOverNormMinutes: day.driverMinutes,
    };
  }

  const openMinutes = Math.max(0, dailyWorkMinutes - day.workMinutes - (day.leaveMinutes ?? 0));
  const driverInNormMinutes = Math.min(day.driverMinutes, openMinutes);
  const passengerInNormMinutes = Math.min(day.passengerMinutes, openMinutes - driverInNormMinutes);

  return {
    countedMinutes: day.workMinutes + driverInNormMinutes + passengerInNormMinutes,
    passengerInNormMinutes,
    passengerOverNormMinutes: day.passengerMinutes - passengerInNormMinutes,
    driverInNormMinutes,
    driverOverNormMinutes: day.driverMinutes - driverInNormMinutes,
  };
}
