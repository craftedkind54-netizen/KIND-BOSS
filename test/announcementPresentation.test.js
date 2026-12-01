'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const v2 = require('../src/componentsV2');
const { DASHBOARD_TITLE, buildDashboardComponents } = require('../src/announcementPresentation');

test('dashboard keeps both buttons and the title the bot finds it by', () => {
  const panel = buildDashboardComponents();
  assert.equal(panel.flags & (1 << 15), 1 << 15);
  assert.ok(v2.hasCustomId({ components: panel.components }, 'create_content'));
  assert.ok(v2.hasCustomId({ components: panel.components }, 'manage_scheduled'));
  assert.deepEqual(v2.messageTitles({ components: panel.components }), [DASHBOARD_TITLE]);
  const text = v2.messageText({ components: panel.components });
  for (const part of [/Announcement/, /Flash/, /Event/, /Poll/, /Combined/, /@Events/, /@Polls/]) assert.match(text, part);
  // "@Events" is plain text and must never ping anyone.
  assert.deepEqual(panel.allowedMentions, { parse: [] });
  assert.ok(v2.textLength(panel.components) <= v2.TEXT_LIMIT && v2.countComponents(panel.components) <= v2.COMPONENT_LIMIT);
});
