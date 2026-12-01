import test from 'node:test';
import assert from 'node:assert/strict';
import v2 from '../../../src/componentsV2.js';
import { buildApplicationPanelComponents, buildWhitelistCheckComponents } from '../src/panelPresentation.js';

const textOf = p => v2.messageText({ components: p.components });
const fits = p => v2.textLength(p.components) <= v2.TEXT_LIMIT && v2.countComponents(p.components) <= v2.COMPONENT_LIMIT;

test('join panel keeps all three buttons, the rules link and both server addresses', () => {
  const panel = buildApplicationPanelComponents({ rules: '999', java: 'play.kind.gg', bedrock: 'bedrock.kind.gg', bedrockPort: '19132' });
  for (const id of ['edition:java', 'edition:bedrock', 'status']) assert.ok(v2.hasCustomId({ components: panel.components }, id), id);
  const text = textOf(panel);
  for (const part of [/13 or older/, /<#999>/, /`play\.kind\.gg`/, /`bedrock\.kind\.gg` · Port `19132`/, /\/apply/, /KindCrafted/]) assert.match(text, part);
  assert.deepEqual(panel.allowedMentions, { parse: [] });
  assert.ok(fits(panel));
});

test('join panel falls back to the default addresses and hides the port when none is set', () => {
  const text = textOf(buildApplicationPanelComponents({ rules: '1' }));
  assert.match(text, /yourkindsmp\.minekeep\.gg/);
  assert.doesNotMatch(text, /Port/);
});

test('whitelist check panel keeps its button', () => {
  const panel = buildWhitelistCheckComponents();
  assert.ok(v2.hasCustomId({ components: panel.components }, 'wlcheck'));
  assert.match(textOf(panel), /Discord user ID/);
});
