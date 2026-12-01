'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const v2 = require('../src/componentsV2');
const t = require('../src/ticketPresentation');

const textOf = payload => v2.messageText({ components: payload.components });
const buttons = payload => JSON.stringify(payload.components).match(/"custom_id":"[^"]+"/g) || [];
const fits = payload => v2.textLength(payload.components) <= v2.TEXT_LIMIT && v2.countComponents(payload.components) <= v2.COMPONENT_LIMIT;

test('support panel keeps both ticket buttons and the title old panels are cleaned up by', () => {
  const panel = t.buildSupportPanelComponents();
  assert.equal(panel.flags & (1 << 15), 1 << 15);
  assert.deepEqual(buttons(panel), ['"custom_id":"ticket_specific_staff"', '"custom_id":"ticket_all_staff"']);
  assert.deepEqual(v2.messageTitles({ components: panel.components }), [t.PANEL_TITLE]);
  assert.match(textOf(panel), /private/);
  assert.ok(fits(panel));
});

test('welcome message pings only the ticket owner and has the close button', () => {
  const msg = t.buildTicketWelcomeComponents({ memberId: '123456789012345678', username: 'steve', privacyText: 'You and all Kind SMP staff can access this ticket.' });
  assert.match(textOf(msg), /Welcome <@123456789012345678>! You and all Kind SMP staff/);
  assert.deepEqual(msg.allowedMentions, { users: ['123456789012345678'] });
  assert.deepEqual(buttons(msg), ['"custom_id":"ticket_close"']);
  assert.ok(fits(msg));
});

test('archive record lists the ticket details and shows the transcript file inside the card', () => {
  const msg = t.buildTicketArchiveComponents({ channelName: 'ticket-steve', channelId: '1', ownerLine: 'steve (<@2>)', closedByLine: 'alex (<@3>)', ticketType: 'All Staff', transcriptName: 'ticket-steve-conversation-history.txt', closedAt: 1800000000 });
  const text = textOf(msg);
  for (const part of [/#ticket-steve/, /All Staff/, /steve \(<@2>\)/, /alex \(<@3>\)/, /<t:1800000000:f>/]) assert.match(text, part);
  assert.match(JSON.stringify(msg.components), /attachment:\/\/ticket-steve-conversation-history\.txt/);
  assert.deepEqual(msg.allowedMentions, { parse: [] });
  // The converter must not add a second copy of the transcript.
  const sent = v2.convertOptions({ ...msg, files: [{ name: 'ticket-steve-conversation-history.txt', attachment: Buffer.from('x') }] });
  assert.equal(JSON.stringify(sent.components).match(/conversation-history/g).length, 1);
});
