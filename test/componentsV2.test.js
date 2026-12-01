'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, MessagePayload } = require('discord.js');
const v2 = require('../src/componentsV2');
const { buildActiveGoalPanel } = require('../src/activeGoalPresentation');

const T = { ActionRow: 1, Section: 9, TextDisplay: 10, MediaGallery: 12, File: 13, Separator: 14, Container: 17 };
const isV2 = flags => (Number(flags) & MessageFlags.IsComponentsV2) !== 0;
const row = id => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(id).setLabel('Go').setStyle(ButtonStyle.Primary));
const allText = components => JSON.stringify(components);

test('turns an embed with buttons into a container plus top-level button row', () => {
  const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('🎫 Kind SMP Support').setDescription('Open a ticket below.')
    .addFields({ name: 'Hours', value: 'Any time', inline: true }, { name: '​', value: 'Be kind.' })
    .setFooter({ text: 'Kind SMP' }).setTimestamp(1800000000000);
  const out = v2.convertOptions({ embeds: [embed], components: [row('ticket:open')] });

  assert.ok(isV2(out.flags));
  assert.equal(out.content, '');
  assert.deepEqual(out.embeds, []);
  const [container, buttons] = out.components;
  assert.equal(container.type, T.Container);
  assert.equal(container.accent_color, 0x22c55e);
  assert.equal(container.components[0].content, '## 🎫 Kind SMP Support\nOpen a ticket below.');
  assert.match(allText(container), /\*\*Hours\*\*\\nAny time\\n\\nBe kind\./);
  assert.match(allText(container), /-# Kind SMP · <t:1800000000:f>/);
  // Buttons stay top-level so existing customId lookups still find the panel.
  assert.equal(buttons.type, T.ActionRow);
  assert.equal(buttons.components[0].custom_id, 'ticket:open');
});

test('content becomes a text display above the cards and thumbnails become a section', () => {
  const embed = new EmbedBuilder().setTitle('⚠️ Steve').setDescription('3 strikes').setThumbnail('https://example.com/head.png').setImage('https://example.com/map.png');
  const out = v2.convertOptions({ content: 'Approved by <@1>', embeds: [embed] });
  assert.equal(out.components[0].type, T.TextDisplay);
  assert.equal(out.components[0].content, 'Approved by <@1>');
  const section = out.components[1].components[0];
  assert.equal(section.type, T.Section);
  assert.equal(section.accessory.media.url, 'https://example.com/head.png');
  assert.equal(out.components[1].components.at(-1).type, T.MediaGallery);
});

test('attachment images stay in place and plain files are shown with a File component', () => {
  const embed = new EmbedBuilder().setTitle('Kills').setImage('attachment://kills.png');
  const out = v2.convertOptions({ embeds: [embed], files: [{ attachment: Buffer.from('x'), name: 'kills.png' }, { attachment: Buffer.from('y'), name: 'log.txt' }] });
  assert.match(allText(out.components), /attachment:\/\/kills\.png/);
  const files = out.components.filter(c => c.type === T.File);
  assert.deepEqual(files.map(f => f.file.url), ['attachment://log.txt']);
});

test('payloads without embeds are left alone unless the target message is already V2', () => {
  const plain = { content: 'hi', flags: MessageFlags.Ephemeral };
  assert.equal(v2.convertOptions(plain), plain);
  const onV2 = v2.convertOptions({ content: '✅ Done', components: [] }, { targetIsV2: true });
  assert.ok(isV2(onV2.flags));
  assert.equal(onV2.components[0].content, '✅ Done');
});

test('mentions that were inside an embed do not start pinging people', () => {
  const embed = new EmbedBuilder().setTitle('Strike').setDescription('**Discord account:** <@111111111111111111> <@&222222222222222222>');
  const quiet = v2.convertOptions({ embeds: [embed] });
  assert.deepEqual(quiet.allowedMentions, { parse: [], users: [], roles: [] });
  const ping = v2.convertOptions({ content: '<@333333333333333333> @everyone', embeds: [embed] });
  assert.deepEqual(ping.allowedMentions, { parse: ['everyone'], users: ['333333333333333333'], roles: [] });
  const restricted = v2.convertOptions({ content: '<@333333333333333333>', embeds: [embed], allowedMentions: { parse: [] } });
  assert.deepEqual(restricted.allowedMentions.users, []);
  const clientDefault = v2.convertOptions({ content: '<@333333333333333333>', embeds: [embed] }, { defaultMentions: { parse: [] } });
  assert.deepEqual(clientDefault.allowedMentions.users, [], 'client-wide parse: [] still applies');
});

test('componentsV2: false keeps a message as a classic embed (support form queue posts)', () => {
  const embed = new EmbedBuilder().setTitle('📝 Complaint').setFooter({ text: 'sf|type=complaint|user=1|target=any' });
  const out = v2.convertOptions({ embeds: [embed], components: [row('sf:open')], componentsV2: false });
  assert.equal(out.embeds[0], embed);
  assert.ok(!('componentsV2' in out));
  assert.ok(!isV2(out.flags));
});

test('ephemeral flag is kept alongside the V2 flag', () => {
  const out = v2.convertOptions({ embeds: [new EmbedBuilder().setTitle('Help')], flags: MessageFlags.Ephemeral });
  assert.ok(isV2(out.flags));
  assert.ok(Number(out.flags) & MessageFlags.Ephemeral);
});

test('too much text for V2 stays classic on new messages but is trimmed on V2 messages', () => {
  const big = () => ({ embeds: [new EmbedBuilder().setTitle('Results').setDescription('x'.repeat(3900)), new EmbedBuilder().setDescription('y'.repeat(900))] });
  const classic = big();
  assert.equal(v2.convertOptions(classic), classic);
  const trimmed = v2.convertOptions(big(), { targetIsV2: true });
  assert.ok(isV2(trimmed.flags));
  assert.ok(v2.textLength(trimmed.components) <= v2.TEXT_LIMIT);
});

test('the live active player goal panel fits in one V2 message', () => {
  const cells = Array.from({ length: 7 }, () => new Array(12).fill(3));
  const panel = buildActiveGoalPanel({
    targetPlayers: 8, requiredSeconds: 7200, secondsToday: 0, streak: 0, sampleFresh: false, onlinePlayers: 0,
    prize: '/shop will be added', timezone: 'Pacific/Honolulu', heatmap: { bucketHours: 2, cells },
    weekHistory: [false, false, false, false, false, false, null], resetAt: 1800000000, localHour: 16, localWeekday: 1,
  });
  const embed = new EmbedBuilder().setColor(panel.color).setTitle(panel.title).setDescription(panel.description).addFields(panel.fields).setFooter({ text: panel.footer });
  const out = v2.convertOptions({ embeds: [embed], components: [] });
  assert.ok(isV2(out.flags), 'goal panel should convert, not fall back to a classic embed');
  assert.ok(v2.countComponents(out.components) <= v2.COMPONENT_LIMIT);
  assert.deepEqual(v2.messageTitles({ embeds: [], components: out.components }), ['🏆 ACTIVE PLAYER GOAL']);
});

test('messageTitles finds panels whether they are classic embeds or V2 containers', () => {
  assert.deepEqual(v2.messageTitles({ embeds: [{ title: 'Old' }], components: [] }), ['Old']);
  const converted = v2.convertOptions({ embeds: [new EmbedBuilder().setTitle('🛠️ KIND SMP Announcement Dashboard').setURL('https://example.com')] });
  assert.deepEqual(v2.messageTitles({ embeds: [], components: converted.components }), ['🛠️ KIND SMP Announcement Dashboard']);
});

test('reuseBody stamps a decision on a V2 card, recolours it and drops its buttons', () => {
  const sent = v2.convertOptions({ content: 'Old status', embeds: [new EmbedBuilder().setColor(0x8b5cf6).setTitle('Strike request').addFields({ name: 'YouTube', value: 'none' })], components: [row('strike:approve')] });
  const message = { flags: sent.flags, embeds: [], components: sent.components };
  const payload = v2.reuseBody(message, { content: 'Approved by <@1>', components: [] }, { color: 0x22c55e, mapText: t => t.replace('**YouTube**', '**YouTube channel (optional)**') });
  const out = v2.convertOptions(payload, { targetIsV2: true });
  assert.equal(out.components[0].content, 'Approved by <@1>');
  assert.equal(out.components.filter(c => c.type === T.TextDisplay).length, 1, 'old status line replaced');
  assert.equal(out.components[1].accent_color, 0x22c55e);
  assert.ok(!out.components.some(c => c.type === T.ActionRow));
  assert.match(allText(out.components), /YouTube channel \(optional\)/);
});

test('reuseBody on a classic embed message keeps embeds so the converter can upgrade them', () => {
  const message = { flags: 0, embeds: [new EmbedBuilder().setTitle('Old card').setColor(0x8b5cf6).toJSON()], components: [] };
  const payload = v2.reuseBody(message, { content: 'Denied', components: [] }, { color: 0xef4444 });
  assert.equal(payload.embeds[0].data.color, 0xef4444);
  const out = v2.convertOptions(payload);
  assert.ok(isV2(out.flags));
  assert.equal(out.components[1].accent_color, 0xef4444);
});

test('install() converts embeds inside discord.js before the request body is built', () => {
  v2.install();
  const target = { client: { options: { jsonTransformer: x => x, allowedMentions: undefined, enforceNonce: false } } };
  const payload = new MessagePayload(target, { embeds: [new EmbedBuilder().setTitle('Panel')], components: [row('x')] }).resolveBody();
  assert.ok(isV2(payload.body.flags));
  assert.deepEqual(payload.body.embeds, []);
  assert.equal(payload.body.components[0].type, T.Container);
  assert.equal(payload.body.components[1].type, T.ActionRow);
});
