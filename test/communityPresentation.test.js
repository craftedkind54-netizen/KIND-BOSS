'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const v2 = require('../src/componentsV2');
const c = require('../src/communityPresentation');

const textOf = p => v2.messageText({ components: p.components });
const fits = p => v2.textLength(p.components) <= v2.TEXT_LIMIT && v2.countComponents(p.components) <= v2.COMPONENT_LIMIT;
const links = p => (JSON.stringify(p.components).match(/"url":"https?:[^"]+"/g) || []);

test('intro panel keeps the Create / Edit button and is found again on restart', () => {
  const panel = c.buildIntroPanelComponents();
  assert.ok(v2.hasCustomId({ components: panel.components }, 'intro:edit'));
  assert.match(textOf(panel), /Minecraft username is required/);
  assert.ok(fits(panel));
});

const intro = { minecraft_username: 'Steve_Builds', preferred_name: 'Steve', youtube: 'https://youtube.com/@steve', content: 'Redstone and big builds', about: 'I like cats. Fun fact: I have 3.', updated_at: 1796032800000 };

test('intro post shows the Minecraft face, what they wrote and link buttons', () => {
  const post = c.buildIntroPostComponents({ discordUsername: 'steve', intro });
  const text = textOf(post);
  for (const part of [/Meet Steve!/, /Steve_Builds/, /Redstone and big builds/, /Fun fact/, /@steve/, /<t:1796032800:R>/]) assert.match(text, part);
  assert.match(JSON.stringify(post.components), /mc-heads\.net\/avatar\/Steve_Builds\/128/);
  assert.equal(links(post).length, 3); // face + NameMC + YouTube
  assert.deepEqual(post.allowedMentions, { parse: [] });
  assert.ok(fits(post));
});

test('a YouTube entry that is not a link is shown as text instead of a broken button', () => {
  const post = c.buildIntroPostComponents({ discordUsername: 'steve', intro: { ...intro, youtube: 'Steve Plays' } });
  assert.match(textOf(post), /Creator \/ YouTube:\*\* Steve Plays/);
  assert.equal(links(post).length, 2);
  // Longest possible intro still fits.
  assert.ok(fits(c.buildIntroPostComponents({ discordUsername: 'x', intro: { ...intro, content: 'a'.repeat(500), about: 'b'.repeat(900), preferred_name: 'n'.repeat(80) } })));
});

test('vent panel keeps its button and the rules; vent posts never ping', () => {
  const panel = c.buildVentPanelComponents('555', 'kindboss_vent_create');
  assert.ok(v2.hasCustomId({ components: panel.components }, 'kindboss_vent_create'));
  assert.match(textOf(panel), /<#555>/);
  assert.match(textOf(panel), /No names, usernames, @mentions/);
  const post = c.buildVentPostComponents('@everyone '.repeat(3) + 'x'.repeat(1500), 1796032800);
  assert.deepEqual(post.allowedMentions, { parse: [] });
  assert.match(textOf(post), /The sender is anonymous/);
  assert.ok(fits(post));
});
