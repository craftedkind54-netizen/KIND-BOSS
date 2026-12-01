'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const v2 = require('../src/componentsV2');
const { buildManagementComponents, buildActiveStrikeComponents } = require('../src/strikePresentation');

const textOf = p => v2.messageText({ components: p.components });
const find = (p, id) => { let hit; JSON.stringify(p.components, (k, v) => { if (v && v.custom_id === id) hit = v; return v; }); return hit; };
const fits = p => v2.textLength(p.components) <= v2.TEXT_LIMIT && v2.countComponents(p.components) <= v2.COMPONENT_LIMIT;

test('management panel keeps all three strike buttons and is found again on restart', () => {
  const panel = buildManagementComponents();
  for (const id of ['strike:add', 'strike:remove', 'strike:view']) assert.ok(find(panel, id), id);
  assert.ok(v2.hasCustomId({ components: panel.components }, 'strike:add'));
  assert.match(textOf(panel), /Owner approves/);
  assert.ok(fits(panel));
});

const latest = { action: 'add', applied_amount: 2, staff_identity: 'alex (1)', source: 'discord', reason: 'Griefing at spawn', created_at: '2026-11-30T10:00:00Z' };
const player = { uuid: 'abc-123', username: 'Steve', total: 2 };

test('active strike card shows the player, total, latest change and an appeal button', () => {
  const card = buildActiveStrikeComponents({ player, latest, discordUserId: '123456789012345678', appealAvailable: true });
  const text = textOf(card);
  for (const part of [/## ⚠️ Steve/, /\*\*2\*\*/, /<@123456789012345678>/, /\+2 · by alex \(1\) · via discord/, /Griefing at spawn/, /<t:1796032800:R>/]) assert.match(text, part);
  const appeal = find(card, 'strike:appeal:abc-123');
  assert.equal(appeal.label, 'Appeal This Strike');
  assert.equal(appeal.disabled, false);
  assert.deepEqual(card.allowedMentions, { parse: [] });
  assert.equal(card.components[0].accent_color, 0xf97316);
  assert.ok(fits(card));
});

test('appeal button is disabled while an appeal is pending or when nothing can be appealed', () => {
  assert.equal(find(buildActiveStrikeComponents({ player, latest, appealPending: true, appealAvailable: true }), 'strike:appeal:abc-123').label, 'Appeal Pending');
  const none = find(buildActiveStrikeComponents({ player: { ...player, total: 4 }, latest: null }), 'strike:appeal:abc-123');
  assert.equal(none.label, 'No Strike to Appeal');
  assert.equal(none.disabled, true);
  assert.match(textOf(buildActiveStrikeComponents({ player, latest })), /No approved application link found/);
});
