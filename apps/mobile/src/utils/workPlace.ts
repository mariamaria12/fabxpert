import { WORK_PLACES, type WorkPlace } from '@fabxpert/shared';

const WORK_PLACE_STORAGE_KEY = 'fabxpert.workPlace';

/** The place last chosen on this phone; the workshop until one is. */
export function readStoredWorkPlace(): WorkPlace {
  try {
    const stored = window.localStorage.getItem(WORK_PLACE_STORAGE_KEY);
    return WORK_PLACES.find((place) => place === stored) ?? 'workshop';
  } catch {
    // Private mode can throw on localStorage; the workshop is the safe start.
    return 'workshop';
  }
}

export function storeWorkPlace(place: WorkPlace): void {
  try {
    window.localStorage.setItem(WORK_PLACE_STORAGE_KEY, place);
  } catch {
    // Not remembered, which only costs one tap next time.
  }
}
