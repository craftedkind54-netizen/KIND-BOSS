'use strict';
// Components V2 layer for every message KIND BOSS sends.
//
// The rest of the bot still builds classic EmbedBuilder payloads. install()
// hooks discord.js' MessagePayload so that, right before a message is sent or
// edited, those embeds are rebuilt as a V2 layout: one Container per embed
// (accent colour, heading, text, fields, images, footer), with the payload's
// existing button/select rows kept as top-level rows underneath so every
// `m.components.some(row => row.components.some(c => c.customId === ...))`
// lookup in the bot keeps working.
//
// Discord rules this follows:
// - A V2 message has no `content` or `embeds`; text lives in Text Displays.
// - The V2 flag can be added to an existing message by an edit but never
//   removed, so old embed panels convert in place the next time they update.
// - All Text Displays together may hold 4000 characters and a message may
//   hold 40 components. A new message that would go over is sent the classic
//   way instead; a message that is already V2 is trimmed to fit.

const { MessagePayload, MessageFlags, MessageFlagsBitField, EmbedBuilder } = require('discord.js');

const V2 = MessageFlags.IsComponentsV2;
const TEXT_LIMIT = 4000;
const COMPONENT_LIMIT = 40;
const T = { ActionRow: 1, Section: 9, TextDisplay: 10, Thumbnail: 11, MediaGallery: 12, File: 13, Separator: 14, Container: 17 };

const toJSON = value => (value && typeof value.toJSON === 'function' ? value.toJSON() : value);
const hasV2 = flags => {
  if (flags == null) return false;
  try { return new MessageFlagsBitField(flags).has(V2); } catch { return false; }
};
const text = content => ({ type: T.TextDisplay, content });
const separator = (divider = true, spacing = 1) => ({ type: T.Separator, divider, spacing });
const clean = value => (typeof value === 'string' ? value.trim() : '');
const blankName = name => !name || /^[\s​⠀]*$/.test(name);

function unixFrom(timestamp) {
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function fieldsText(fields) {
  return fields
    .map(f => {
      const name = clean(f.name), value = clean(f.value);
      if (blankName(name)) return value;
      return value && !/^[\s​⠀]*$/.test(value) ? `**${name}**\n${value}` : `**${name}**`;
    })
    .filter(Boolean)
    .join('\n\n');
}

// One classic embed (builder, discord.js Embed or plain API object) -> one Container.
function embedToContainer(embedLike) {
  const e = toJSON(embedLike) || {};
  const children = [];
  const head = [];
  if (e.author?.name) head.push(`-# ${e.author.url ? `[${e.author.name}](${e.author.url})` : e.author.name}`);
  if (clean(e.title)) head.push(`## ${e.url ? `[${clean(e.title)}](${e.url})` : clean(e.title)}`);
  if (clean(e.description)) head.push(clean(e.description));
  const headText = head.join('\n');
  const thumb = e.thumbnail?.url;

  if (headText && thumb) {
    children.push({ type: T.Section, components: [text(headText)], accessory: { type: T.Thumbnail, media: { url: thumb } } });
  } else if (headText) {
    children.push(text(headText));
  }

  const body = fieldsText(e.fields || []);
  if (body) {
    if (children.length) children.push(separator(true, 1));
    children.push(text(body));
  }

  const gallery = [];
  if (thumb && !headText) gallery.push({ media: { url: thumb } });
  if (e.image?.url) gallery.push({ media: { url: e.image.url } });
  if (gallery.length) children.push({ type: T.MediaGallery, items: gallery });

  const ts = e.timestamp ? unixFrom(e.timestamp) : null;
  const foot = [clean(e.footer?.text), ts ? `<t:${ts}:f>` : ''].filter(Boolean).join(' · ');
  if (foot) {
    if (children.length) children.push(separator(false, 1));
    children.push(text(`-# ${foot.replace(/\n+/g, ' ')}`));
  }

  if (!children.length) return null;
  const container = { type: T.Container, components: children };
  if (Number.isInteger(e.color)) container.accent_color = e.color;
  return container;
}

function walk(components, visit) {
  for (const c of components || []) {
    visit(c);
    if (Array.isArray(c.components)) walk(c.components, visit);
    if (c.accessory) visit(c.accessory);
  }
}

function countComponents(components) {
  let n = 0;
  walk(components, () => { n += 1; });
  return n;
}

function textDisplays(components) {
  const out = [];
  walk(components, c => { if (c.type === T.TextDisplay) out.push(c); });
  return out;
}

const textLength = components => textDisplays(components).reduce((sum, c) => sum + c.content.length, 0);

// Trim the longest Text Displays until the whole message fits Discord's limit.
function fitText(components, limit = TEXT_LIMIT) {
  const displays = textDisplays(components);
  let over = displays.reduce((s, c) => s + c.content.length, 0) - limit;
  while (over > 0 && displays.length) {
    const longest = displays.reduce((a, b) => (b.content.length > a.content.length ? b : a));
    const keep = Math.max(1, longest.content.length - over - 1);
    if (keep >= longest.content.length) break;
    over -= longest.content.length - keep - 1;
    longest.content = `${longest.content.slice(0, keep)}…`;
  }
  return components;
}

function fileName(file) {
  if (!file) return null;
  if (typeof file === 'string') return file.split(/[\\/]/).pop();
  return file.name || (typeof file.attachment === 'string' ? file.attachment.split(/[\\/]/).pop() : null);
}

// Files a classic message showed as attachments must be placed explicitly in V2.
function unreferencedFiles(components, files) {
  const used = JSON.stringify(components);
  return (files || [])
    .map(fileName)
    .filter(name => name && !used.includes(`attachment://${name}`))
    .map(name => ({ type: T.File, file: { url: `attachment://${name}` } }));
}

// Mentions inside embeds never pinged, but mentions in V2 Text Displays do.
// Only let the original `content` ping, and only as much as the caller allowed.
function contentOnlyMentions(content, allowed) {
  const s = typeof content === 'string' ? content : '';
  const ids = re => [...new Set([...s.matchAll(re)].map(m => m[1]))];
  const permits = (kind, id) => {
    if (allowed === undefined || allowed === null) return true;
    return (allowed.parse || []).includes(kind) || (allowed[kind] || []).includes(id);
  };
  const out = {
    parse: /@(everyone|here)/.test(s) && permits('everyone') ? ['everyone'] : [],
    users: ids(/<@!?(\d{15,25})>/g).filter(id => permits('users', id)).slice(0, 100),
    roles: ids(/<@&(\d{15,25})>/g).filter(id => permits('roles', id)).slice(0, 100),
  };
  if (allowed?.repliedUser !== undefined) out.repliedUser = allowed.repliedUser;
  return out;
}

function mergeFlags(flags) {
  return new MessageFlagsBitField(flags ?? 0).add(V2).bitfield;
}

/**
 * Turn a classic payload into a Components V2 payload.
 * Returns the options unchanged when there is nothing to convert, or when a new
 * (not yet V2) message would not fit V2's limits and is better left classic.
 */
function convertOptions(options, { targetIsV2 = false, defaultMentions } = {}) {
  if (!options || typeof options !== 'object') return options;
  // `componentsV2: false` keeps a message classic, e.g. when the bot later reads
  // data back out of its embed (support form queue posts).
  if (options.componentsV2 === false) {
    const { componentsV2, ...classic } = options;
    return classic;
  }
  const alreadyV2 = hasV2(options.flags);
  const hasEmbedsKey = Array.isArray(options.embeds);
  const hasContent = typeof options.content === 'string' && options.content.length > 0;

  if (!alreadyV2 && !hasEmbedsKey && !(targetIsV2 && hasContent)) return options;

  const rest = (options.components || []).map(toJSON);
  const components = [];
  if (hasContent) components.push(text(options.content));
  if (alreadyV2) {
    components.push(...rest);
  } else {
    for (const embed of options.embeds || []) {
      const container = embedToContainer(embed);
      if (container) components.push(container);
    }
    components.push(...rest);
  }
  components.push(...unreferencedFiles(components, options.files));

  if (!textDisplays(components).length && !components.some(c => c.type === T.Container || c.type === T.MediaGallery || c.type === T.File)) {
    // Nothing visible to show. A classic target can keep the classic payload;
    // a V2 target needs at least one Text Display.
    if (!targetIsV2 && !alreadyV2) return options;
    components.unshift(text('-# ​'));
  }

  const fits = textLength(components) <= TEXT_LIMIT && countComponents(components) <= COMPONENT_LIMIT;
  if (!fits && !targetIsV2 && !alreadyV2) return options;
  if (!fits) fitText(components);

  const allowedMentions = contentOnlyMentions(hasContent ? options.content : '', options.allowedMentions === undefined ? defaultMentions : options.allowedMentions);
  return { ...options, components, allowedMentions, flags: mergeFlags(options.flags), content: '', embeds: [] };
}

// --- reading messages the bot already posted (classic or V2) ---

function headingOf(content) {
  const line = String(content || '').split('\n').find(l => l.startsWith('## '));
  if (!line) return null;
  const title = line.slice(3).trim();
  const link = title.match(/^\[(.*)\]\(.*\)$/);
  return link ? link[1] : title;
}

/** Titles of every embed or V2 container on a message, so panels can be found either way. */
function messageTitles(message) {
  const titles = (message?.embeds || []).map(e => e.title).filter(Boolean);
  for (const c of (message?.components || []).map(toJSON)) {
    if (c?.type !== T.Container) continue;
    const first = textDisplays([c])[0];
    const title = first && headingOf(first.content);
    if (title) titles.push(title);
  }
  return titles;
}

/** True when any button/select on the message (top-level or inside a V2 container/section) has this custom id. */
function hasCustomId(message, customId) {
  let found = false;
  walk((message?.components || []).map(toJSON), c => { if (c.custom_id === customId) found = true; });
  return found;
}

/** Plain text of a message's V2 Text Displays (for transcripts and logs). */
function messageText(message) {
  return textDisplays((message?.components || []).map(toJSON)).map(c => c.content).join('\n');
}

/**
 * Re-send a message's existing body (embeds or V2 containers) with new
 * content/buttons, e.g. stamping "Approved by ..." on a review card.
 * opts.color recolours it; opts.mapEmbed / opts.mapText adjust the body.
 */
function reuseBody(message, payload = {}, opts = {}) {
  if (!hasV2(message?.flags)) {
    const embeds = (message?.embeds || []).map(e => {
      let builder = EmbedBuilder.from(e);
      if (opts.color != null) builder.setColor(opts.color);
      if (opts.mapEmbed) builder = opts.mapEmbed(builder, e) || builder;
      return builder;
    });
    return { ...payload, embeds };
  }
  const body = (message.components || [])
    .map(c => structuredClone(toJSON(c)))
    .filter(c => c.type !== T.ActionRow);
  // A top-level Text Display before the cards is the old message content
  // (e.g. a previous "Approved by ..." line); replace it when new content is given.
  if (payload.content && body[0]?.type === T.TextDisplay) body.shift();
  walk(body, c => {
    if (c.type === T.Container) {
      c.components = c.components.filter(child => child.type !== T.ActionRow);
      if (opts.color != null) c.accent_color = opts.color;
    }
    if (c.type === T.TextDisplay && opts.mapText) c.content = opts.mapText(c.content);
  });
  const { embeds, ...rest } = payload;
  return { ...rest, components: [...body, ...(payload.components || [])], flags: mergeFlags(payload.flags) };
}

// --- hook into discord.js ---

function targetIsV2(payload) {
  const target = payload.target;
  if (payload.isMessage && !payload.options?.reply) return hasV2(target.flags);
  if (payload.isInteraction) return hasV2(target.message?.flags);
  return false;
}

/** False when KIND_BOSS_COMPONENTS_V2=off: hand-built panels then fall back to their embed versions. */
const enabled = () => process.env.KIND_BOSS_COMPONENTS_V2 !== 'off';

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  const original = MessagePayload.prototype.resolveBody;
  MessagePayload.prototype.resolveBody = function resolveBodyV2() {
    if (!this.body && this.options && enabled()) {
      try {
        this.options = convertOptions(this.options, { targetIsV2: targetIsV2(this), defaultMentions: this.target?.client?.options?.allowedMentions });
      } catch (error) {
        console.error('[ComponentsV2] Could not convert message; sending it unchanged:', error.message);
      }
    }
    return original.call(this);
  };
}

module.exports = {
  V2, TEXT_LIMIT, COMPONENT_LIMIT,
  install, enabled, convertOptions, embedToContainer, messageTitles, messageText, hasCustomId, reuseBody, hasV2, countComponents, textLength,
};
