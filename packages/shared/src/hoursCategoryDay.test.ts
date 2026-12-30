import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overtimeBalanceMinutes, weekendMinutes } from './overtime';
import { splitDayByHoursCategory } from './hoursCategoryDay';

const HOUR = 60;

// The two categories every installation starts with: both fill the norm, the
// driver first.
const DRIVER = { categoryId: 'driver', fillsDailyNorm: true, sortOrder: 1 };
const PASSENGER = { categoryId: 'passenger', fillsDailyNorm: true, sortOrder: 2 };

type TransitDay = {
  workMinutes: number;
  passengerMinutes: number;
  driverMinutes: number;
  leaveMinutes?: number;
  isWorkingDay?: boolean;
};

/** A day with the two transit categories, split and read back by name. */
function splitTransitDay(day: TransitDay, dailyWorkMinutes?: number) {
  const split = splitDayByHoursCategory(
    {
      workMinutes: day.workMinutes,
      leaveMinutes: day.leaveMinutes,
      isWorkingDay: day.isWorkingDay,
      // Given passenger first, so the order has to come from `sortOrder`.
      categories: [
        { ...PASSENGER, minutes: day.passengerMinutes },
        { ...DRIVER, minutes: day.driverMinutes },
      ],
    },
    dailyWorkMinutes,
  );
  const read = (categoryId: string) => {
    const category = split.categories.find((entry) => entry.categoryId === categoryId);
    assert.ok(category);
    return category;
  };

  return {
    countedMinutes: split.countedMinutes,
    passengerInNormMinutes: read('passenger').inNormMinutes,
    passengerOverNormMinutes: read('passenger').outsideNormMinutes,
    driverInNormMinutes: read('driver').inNormMinutes,
    driverOverNormMinutes: read('driver').outsideNormMinutes,
  };
}

/**
 * A day read the way the beneficiary's table reads it: what filled the norm,
 * the overtime, the weekend hours, the transit counted apart and the balance.
 * Their examples are all on the default 9h norm.
 */
function readDay(day: TransitDay) {
  const split = splitTransitDay(day);
  const overtimeDay = { loggedMinutes: split.countedMinutes, isWorkingDay: day.isWorkingDay };
  const balanceMinutes = overtimeBalanceMinutes([overtimeDay]);
  const weekend = weekendMinutes([overtimeDay]);

  return {
    normFilledHours:
      day.isWorkingDay === false ? null : Math.min(split.countedMinutes, 9 * HOUR) / HOUR,
    overtimeHours: Math.max(0, balanceMinutes) / HOUR,
    saturdayHours: weekend.saturdayMinutes / HOUR,
    passengerOverNormHours: split.passengerOverNormMinutes / HOUR,
    driverInNormHours: split.driverInNormMinutes / HOUR,
    driverOverNormHours: split.driverOverNormMinutes / HOUR,
    balanceHours: balanceMinutes / HOUR,
  };
}

// The eight rows of "Exemple, normă 9 h" in the beneficiary's answer of
// 29 Dec 2026 to the "Lucru fără proiect" proposal, in the order they are given.

test('Luni: 7 h montaj + 2 h tranzit pasager — the road fills the norm, nothing apart', () => {
  assert.deepEqual(
    readDay({ workMinutes: 7 * HOUR, passengerMinutes: 2 * HOUR, driverMinutes: 0 }),
    {
      normFilledHours: 9,
      overtimeHours: 0,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 0,
      driverOverNormHours: 0,
      balanceHours: 0,
    },
  );
});

test('Luni: 7 h montaj + 2 h tranzit șofer — fills the norm, 2 h driver inside it', () => {
  assert.deepEqual(
    readDay({ workMinutes: 7 * HOUR, passengerMinutes: 0, driverMinutes: 2 * HOUR }),
    {
      normFilledHours: 9,
      overtimeHours: 0,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 2,
      driverOverNormHours: 0,
      balanceHours: 0,
    },
  );
});

test('Marți: 9 h montaj + 2 h tranzit șofer — 2 h driver past the norm, no overtime', () => {
  assert.deepEqual(
    readDay({ workMinutes: 9 * HOUR, passengerMinutes: 0, driverMinutes: 2 * HOUR }),
    {
      normFilledHours: 9,
      overtimeHours: 0,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 0,
      driverOverNormHours: 2,
      balanceHours: 0,
    },
  );
});

test('Miercuri: 10 h montaj + 2 h tranzit pasager — 1 h overtime from the work alone', () => {
  assert.deepEqual(
    readDay({ workMinutes: 10 * HOUR, passengerMinutes: 2 * HOUR, driverMinutes: 0 }),
    {
      normFilledHours: 9,
      overtimeHours: 1,
      saturdayHours: 0,
      passengerOverNormHours: 2,
      driverInNormHours: 0,
      driverOverNormHours: 0,
      balanceHours: 1,
    },
  );
});

test('Joi: 2 h șofer + 7 h montaj + 2 h șofer — 2 h driver inside the norm, 2 h past it', () => {
  // Two pontaje of the road, there and back: the day adds them up first.
  assert.deepEqual(
    readDay({ workMinutes: 7 * HOUR, passengerMinutes: 0, driverMinutes: 2 * HOUR + 2 * HOUR }),
    {
      normFilledHours: 9,
      overtimeHours: 0,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 2,
      driverOverNormHours: 2,
      balanceHours: 0,
    },
  );
});

test('Vineri: 4 h hală + 2 h tranzit pasager — a short day stays short by 3 h', () => {
  assert.deepEqual(
    readDay({ workMinutes: 4 * HOUR, passengerMinutes: 2 * HOUR, driverMinutes: 0 }),
    {
      normFilledHours: 6,
      overtimeHours: 0,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 0,
      driverOverNormHours: 0,
      balanceHours: -3,
    },
  );
});

test('Sâmbătă: 6 h montaj + 2 h tranzit șofer — no norm, 6 h Saturday and 2 h driver apart', () => {
  assert.deepEqual(
    readDay({
      workMinutes: 6 * HOUR,
      passengerMinutes: 0,
      driverMinutes: 2 * HOUR,
      isWorkingDay: false,
    }),
    {
      normFilledHours: null,
      overtimeHours: 0,
      saturdayHours: 6,
      passengerOverNormHours: 0,
      driverInNormHours: 0,
      driverOverNormHours: 2,
      balanceHours: 0,
    },
  );
});

test('Luni: 11 h transport materiale — an ordinary activity, 2 h overtime', () => {
  // "Transport/Livrare" is work, not transit: hauling goods is the job itself.
  assert.deepEqual(
    readDay({ workMinutes: 11 * HOUR, passengerMinutes: 0, driverMinutes: 0 }),
    {
      normFilledHours: 9,
      overtimeHours: 2,
      saturdayHours: 0,
      passengerOverNormHours: 0,
      driverInNormHours: 0,
      driverOverNormHours: 0,
      balanceHours: 2,
    },
  );
});

// The rules stated around the table.

test('the driver fills the norm before the passenger when both are in one day', () => {
  const split = splitTransitDay({
    workMinutes: 6 * HOUR,
    passengerMinutes: 2 * HOUR,
    driverMinutes: 2 * HOUR,
  });

  assert.equal(split.driverInNormMinutes, 2 * HOUR);
  assert.equal(split.passengerInNormMinutes, 1 * HOUR);
  assert.equal(split.passengerOverNormMinutes, 1 * HOUR);
  assert.equal(split.driverOverNormMinutes, 0);
  assert.equal(split.countedMinutes, 9 * HOUR);
});

test('transit never produces overtime, however long the road', () => {
  const split = splitTransitDay({ workMinutes: 0, passengerMinutes: 0, driverMinutes: 14 * HOUR });

  assert.equal(split.countedMinutes, 9 * HOUR);
  assert.equal(overtimeBalanceMinutes([{ loggedMinutes: split.countedMinutes }]), 0);
  assert.equal(split.driverOverNormMinutes, 5 * HOUR);
});

test('the norm is the person’s own, not always 9 h', () => {
  const split = splitTransitDay(
    { workMinutes: 5 * HOUR, passengerMinutes: 0, driverMinutes: 2 * HOUR },
    6 * HOUR,
  );

  assert.equal(split.driverInNormMinutes, 1 * HOUR);
  assert.equal(split.driverOverNormMinutes, 1 * HOUR);
  assert.equal(overtimeBalanceMinutes([{ loggedMinutes: split.countedMinutes }], 6 * HOUR), 0);
});

test('approved leave takes its share of the norm before transit does', () => {
  const split = splitTransitDay({
    workMinutes: 4 * HOUR,
    passengerMinutes: 0,
    driverMinutes: 3 * HOUR,
    leaveMinutes: 4 * HOUR,
  });

  assert.equal(split.driverInNormMinutes, 1 * HOUR);
  assert.equal(split.driverOverNormMinutes, 2 * HOUR);
});

// What the list of categories adds to the beneficiary's rules.

test('the order of the list decides who fills the norm first', () => {
  const split = splitDayByHoursCategory({
    workMinutes: 6 * HOUR,
    categories: [
      { categoryId: 'first', fillsDailyNorm: true, sortOrder: 1, minutes: 2 * HOUR },
      { categoryId: 'second', fillsDailyNorm: true, sortOrder: 2, minutes: 2 * HOUR },
    ],
  });

  assert.deepEqual(split.categories, [
    { categoryId: 'first', inNormMinutes: 2 * HOUR, outsideNormMinutes: 0 },
    { categoryId: 'second', inNormMinutes: 1 * HOUR, outsideNormMinutes: 1 * HOUR },
  ]);
});

test('a category that does not fill the norm stays outside it whole', () => {
  const split = splitDayByHoursCategory({
    workMinutes: 6 * HOUR,
    categories: [{ categoryId: 'apart', fillsDailyNorm: false, sortOrder: 1, minutes: 2 * HOUR }],
  });

  assert.deepEqual(split.categories, [
    { categoryId: 'apart', inNormMinutes: 0, outsideNormMinutes: 2 * HOUR },
  ]);
  // The day is still 3 h short: those hours did not fill it.
  assert.equal(split.countedMinutes, 6 * HOUR);
  assert.equal(overtimeBalanceMinutes([{ loggedMinutes: split.countedMinutes }]), -3 * HOUR);
});

test('a day with no category hours counts its work as it is', () => {
  const split = splitDayByHoursCategory({ workMinutes: 11 * HOUR, categories: [] });

  assert.equal(split.countedMinutes, 11 * HOUR);
  assert.deepEqual(split.categories, []);
});
