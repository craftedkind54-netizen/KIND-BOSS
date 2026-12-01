'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildActiveGoalPanel } = require('../src/activeGoalPresentation');

const goal = {
  targetPlayers: 10,
  requiredSeconds: 7200,
  secondsToday: 1800,
  streak: 3,
  sampleFresh: true,
  onlinePlayers: 5,
  averageOnlinePlayers: 4.5,
  averageCoverageSeconds: 48 * 60 * 60,
  prize: 'Lava casting rule will be removed',
  timezone: 'Pacific/Honolulu'
};

test('renders the clean text-only live goal panel without an image', () => {
  const panel = buildActiveGoalPanel(goal);
  const content = `${panel.title}\n${panel.description}\n${panel.fields.map(field => `${field.name}\n${field.value}`).join('\n')}\n${panel.footer}`;
  assert.match(content, /10 players/);
  assert.match(content, /5 \/ 10 players/);
  assert.match(content, /30m \/ 2h/);
  assert.match(content, /Need 5 more players/);
  assert.match(content, /timer pauses \(it does not reset\)/);
  assert.match(content, /3 \/ 7 days/);
  assert.match(content, /Lava casting rule will be removed/);
  assert.match(content, /ACTIVE PLAYER GOAL/);
  assert.match(content, /STREAK/);
  assert.doesNotMatch(content, /attachment:|\.png|Border expands by 5k|Past 7-day average/);
});

test('a changed target and prize appear in the next text panel', () => {
  const panel = buildActiveGoalPanel({ ...goal, targetPlayers: 15, prize: 'Custom event prize' });
  const content = JSON.stringify(panel);
  assert.match(content, /15 players/);
  assert.match(content, /Custom event prize/);
  assert.doesNotMatch(content, /Lava casting rule will be removed/);
});

test('shows waiting state when the Minecraft tab-list sample is stale', () => {
  const panel = buildActiveGoalPanel({ ...goal, sampleFresh: false });
  assert.match(panel.fields.find(field => field.name === '👥 ONLINE NOW').value, /Waiting for live tab-list count/);
});

test('clearly shows when the player target is met and today is complete', () => {
  const panel = buildActiveGoalPanel({ ...goal, onlinePlayers: 10, dayQualified: true });
  assert.match(panel.fields.find(field => field.name === '👥 ONLINE NOW').value, /Player target reached/);
  assert.match(panel.fields.find(field => field.name === '⏱ TODAY').value, /Today complete/);
});

test('draws an hourly heatmap as % of goal with viewer-local timestamps', () => {
  const cells = Array.from({ length: 7 }, () => new Array(12).fill(2));
  cells[5][9] = 9;
  const panel = buildActiveGoalPanel({ ...goal, heatmap: { bucketHours: 2, cells }, weekHistory: [true, true, false, true, true, true, null], resetAt: 1800000000 });
  const heatFields = panel.fields.filter(field => /<t:\d+:t>/.test(field.value));
  assert.ok(heatFields.length >= 1);
  for (const field of panel.fields) assert.ok(field.value.length <= 1024, field.name);
  const all = JSON.stringify(panel);
  assert.match(all, new RegExp(`<t:${1800000000 - 86400 + 18 * 3600}:t>`));
  assert.match(all, /⭐/);
  assert.match(all, /30% of the goal/);
  assert.match(all, /🟡/);
  assert.match(all, /🇸 🇲 🇹 🇼 🇹 🇫 🇸/);
  assert.match(all, /🔵/);
  assert.match(all, /✅✅▫️✅✅✅⏳/);
  assert.ok(JSON.stringify(panel).length < 6000);
});
// --- Components V2 layouts ---
const { buildActiveGoalComponents, buildGoalControlsComponents, buildGoalCompletedComponents } = require('../src/activeGoalPresentation');
const v2 = require('../src/componentsV2');
const V2_FLAG = 1 << 15;
const textOf = payload => v2.messageText({ components: payload.components });

test('V2 goal panel is one container with the prize, all three stats, the grid and the rules', () => {
  const cells = Array.from({ length: 7 }, () => new Array(12).fill(3));
  const payload = buildActiveGoalComponents({ ...goal, heatmap: { bucketHours: 2, cells }, weekHistory: [true, true, false, true, true, true, null], resetAt: 1800000000, localHour: 16, localWeekday: 1, today: { average: 4.4, peak: 7 } });
  assert.equal(payload.flags & V2_FLAG, V2_FLAG);
  assert.equal(payload.components.length, 1);
  assert.equal(payload.components[0].type, 17);
  const text = textOf(payload);
  for (const part of [/🎁 Lava casting rule will be removed/, /Online now · 5 \/ 10/, /Need \*\*5 more players\*\*/, /Today · 30m \/ 2h/, /Streak · 3 \/ 7 days/, /When players are online this week/, /<t:\d+:t>/, /does not reset/, /Pacific\/Honolulu/, /Day resets <t:1800000000:R>/]) assert.match(text, part);
  assert.ok(v2.textLength(payload.components) <= v2.TEXT_LIMIT);
  assert.ok(v2.countComponents(payload.components) <= v2.COMPONENT_LIMIT);
});

test('V2 goal panel shows waiting, counting and complete states', () => {
  assert.match(textOf(buildActiveGoalComponents({ ...goal, sampleFresh: false })), /Waiting for the live tab-list count/);
  const done = buildActiveGoalComponents({ ...goal, onlinePlayers: 10, dayQualified: true });
  assert.match(textOf(done), /Player target reached/);
  assert.match(textOf(done), /Today is complete/);
  assert.equal(done.components[0].accent_color, 0x22c55e);
  assert.match(textOf(buildActiveGoalComponents({ ...goal, streak: 7 })), /Weekly goal complete/);
});

test('V2 owner controls keep the Set Active Goal button and the old title so the panel is found again', () => {
  const payload = buildGoalControlsComponents({ ...goal, requiredSeconds: 7200 });
  const section = payload.components[0].components[0];
  assert.equal(section.type, 9);
  assert.equal(section.accessory.custom_id, 'activegoal:set');
  assert.ok(v2.messageTitles({ components: payload.components }).some(t => t.includes('Active Player Goal — Owner Controls')));
  assert.match(textOf(payload), /10 players for 120 minutes a day/);
});

test('V2 completion announcement names the prize and the streak', () => {
  const text = textOf(buildGoalCompletedComponents({ targetPlayers: 8, streak: 14, prize: '/shop will be added', day: '2026-12-07', timezone: 'Pacific/Honolulu' }, '2h'));
  assert.match(text, /Weekly Player Goal Completed/);
  assert.match(text, /14 days in a row/);
  assert.match(text, /2 weekly streaks/);
  assert.match(text, /\/shop will be added/);
});
