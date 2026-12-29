import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableWorkPlaces, isActivityShownAt } from './workPlace';

const welding = { showInWorkshop: true, showOnSite: false, showWithoutProject: true };
const transit = { showInWorkshop: false, showOnSite: true, showWithoutProject: false };

test('an activity is offered only at the places it is set up for', () => {
  assert.equal(isActivityShownAt(welding, 'workshop'), true);
  assert.equal(isActivityShownAt(welding, 'site'), false);
  assert.equal(isActivityShownAt(welding, 'noProject'), true);
  assert.equal(isActivityShownAt(transit, 'site'), true);
});

test('only the workshop is offered until activities are set up elsewhere', () => {
  const workshopOnly = { showInWorkshop: true, showOnSite: false, showWithoutProject: false };
  assert.deepEqual(availableWorkPlaces([workshopOnly], true), ['workshop']);
});

test('"Fără proiect" needs an internal project to log on', () => {
  assert.deepEqual(availableWorkPlaces([welding, transit], false), ['workshop', 'site']);
  assert.deepEqual(availableWorkPlaces([welding, transit], true), [
    'workshop',
    'site',
    'noProject',
  ]);
});
