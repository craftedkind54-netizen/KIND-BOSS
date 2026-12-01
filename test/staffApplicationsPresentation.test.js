'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const v2 = require('../src/componentsV2');
const p = require('../src/staffApplicationsPresentation');

const ids = payload => (JSON.stringify(payload.components).match(/"custom_id":"[^"]+"/g) || []).map(x => x.slice(13, -1));
const button = (payload, id) => { let hit; JSON.stringify(payload.components, (k, v) => { if (v && v.custom_id === id) hit = v; return v; }); return hit; };
const fits = payload => v2.textLength(payload.components) <= v2.TEXT_LIMIT && v2.countComponents(payload.components) <= v2.COMPONENT_LIMIT;

test('control panel keeps every staff button the old panel had', () => {
  const panel = p.buildControlPanelComponents({ open: true });
  assert.deepEqual(ids(panel).sort(), ['sa:availability', 'sa:availabilityClear', 'sa:availabilityHelp', 'sa:close', 'sa:direct', 'sa:myAvailability', 'sa:open', 'sa:practice', 'sa:qEditor'].sort());
  assert.ok(fits(panel));
  // Found again on restart even though the buttons now sit inside the container.
  assert.ok(v2.hasCustomId({ components: panel.components }, 'sa:open'));
});

test('control panel greys out the open/close button that would do nothing', () => {
  const open = p.buildControlPanelComponents({ open: true });
  assert.equal(button(open, 'sa:open').disabled, true);
  assert.equal(button(open, 'sa:close').disabled, false);
  assert.match(v2.messageText({ components: open.components }), /🟢 Open/);
  const closed = p.buildControlPanelComponents({ open: false });
  assert.equal(button(closed, 'sa:open').disabled, false);
  assert.equal(button(closed, 'sa:close').disabled, true);
  assert.match(v2.messageText({ components: closed.components }), /🔴 Closed/);
});

test('public panel has the Apply button beside who can apply', () => {
  const panel = p.buildPublicApplyComponents();
  assert.deepEqual(ids(panel), ['sa:apply']);
  assert.deepEqual(v2.messageTitles({ components: panel.components }), [p.PUBLIC_TITLE]);
  assert.match(v2.messageText({ components: panel.components }), /General Staff/);
  assert.ok(fits(panel));
});
