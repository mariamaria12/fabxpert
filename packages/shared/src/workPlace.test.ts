import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availableWorkPlaces, isActivityShownAt, isProjectOfferedAt } from './workPlace';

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

test('a project is listed at the places it is marked for, and can be in both', () => {
  const inWorkshop = { isInternal: false, readyForExecution: true, isOnSite: false };
  const beingMounted = { isInternal: false, readyForExecution: false, isOnSite: true };
  const both = { isInternal: false, readyForExecution: true, isOnSite: true };

  assert.equal(isProjectOfferedAt(inWorkshop, 'workshop'), true);
  assert.equal(isProjectOfferedAt(inWorkshop, 'site'), false);
  assert.equal(isProjectOfferedAt(beingMounted, 'workshop'), false);
  assert.equal(isProjectOfferedAt(beingMounted, 'site'), true);
  assert.equal(isProjectOfferedAt(both, 'workshop'), true);
  assert.equal(isProjectOfferedAt(both, 'site'), true);
});

test('an internal project is in no list, and "Fără proiect" has none', () => {
  const internal = { isInternal: true, readyForExecution: true, isOnSite: true };
  const job = { isInternal: false, readyForExecution: true, isOnSite: true };

  assert.equal(isProjectOfferedAt(internal, 'workshop'), false);
  assert.equal(isProjectOfferedAt(internal, 'site'), false);
  assert.equal(isProjectOfferedAt(job, 'noProject'), false);
});

test('a project list cached before the site tick existed reads as workshop projects', () => {
  const cached = { isInternal: false };

  assert.equal(isProjectOfferedAt(cached, 'workshop'), true);
  assert.equal(isProjectOfferedAt(cached, 'site'), false);
});
