'use strict';
// Components V2 layouts for the community panels: player intros and anonymous
// venting. intros.js / venting.js use these when V2 is on and their classic
// embeds when KIND_BOSS_COMPONENTS_V2=off. Everything players type is shown
// with mentions switched off, so nobody can ping @everyone through an intro or vent.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const section = (content, accessory) => ({ type: 9, components: [td(content)], accessory });
const button = (custom_id, label, emoji, style = 1) => ({ type: 2, custom_id, label, emoji: { name: emoji }, style });
const linkButton = (url, label, emoji) => ({ type: 2, style: 5, url, label, emoji: { name: emoji } });
const quiet = components => ({ components, flags: V2_FLAG, allowedMentions: { parse: [] } });
const isHttpUrl = value => { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } };

// ---- Intros ----

function buildIntroPanelComponents() {
  return quiet([{
    type: 17,
    accent_color: 0x57f287,
    components: [
      td('## 👋 KIND SMP Player Intros\nIntroduce yourself to the SMP! You can come back anytime and edit your intro.'),
      divider(1),
      section(
        '### 📝 Your intro\nFill out a short form. Your **Minecraft username is required** so KIND BOSS can show your Minecraft face and link your NameMC profile.',
        button('intro:edit', 'Create / Edit My Intro', '👤'),
      ),
    ],
  }]);
}

/** One player's intro card: Minecraft face beside their name, then what they wrote, then quick links. */
function buildIntroPostComponents({ discordUsername, intro }) {
  const mc = intro.minecraft_username;
  const namemc = `https://namemc.com/profile/${encodeURIComponent(mc)}`;
  const head = `https://mc-heads.net/avatar/${encodeURIComponent(mc)}/128`;
  const youtube = intro.youtube ? String(intro.youtube).trim() : '';
  const header = [
    `## 👋 Meet ${intro.preferred_name || discordUsername}!`,
    `🎮 **Minecraft:** ${mc}`,
    youtube && !isHttpUrl(youtube) ? `📺 **Creator / YouTube:** ${youtube}` : null,
  ].filter(Boolean).join('\n');

  const links = [linkButton(namemc, 'NameMC Profile', '🎮')];
  if (youtube && isHttpUrl(youtube)) links.push(linkButton(youtube, 'Creator / YouTube', '📺'));

  return quiet([{
    type: 17,
    accent_color: 0x57f287,
    components: [
      { type: 9, components: [td(header)], accessory: { type: 11, media: { url: head }, description: `${mc}'s Minecraft face` } },
      divider(1),
      td(`### 🎥 Content & Minecraft interests\n${intro.content}\n### 💬 About me\n${intro.about}`),
      { type: 1, components: links },
      td(`-# Discord: @${discordUsername} · Updated <t:${Math.floor(Number(intro.updated_at) / 1000)}:R>`),
    ],
  }]);
}

// ---- Venting ----

function buildVentPanelComponents(supportChannelId, buttonId) {
  return quiet([{
    type: 17,
    accent_color: 0x9b8cff,
    components: [
      td('## 💭 Anonymous Venting\nNeed to let something out? You can post a vent anonymously.\n**Keep the focus on how you feel, not who you are upset with.**'),
      divider(1),
      td([
        '✅ Vent about your feelings or a situation.',
        '❌ No names, usernames, @mentions, Discord IDs or identifying hints.',
        '❌ Do not attack, accuse, threaten or target another member.',
      ].join('\n')),
      divider(1),
      section(
        `If you need to name someone because it is serious, talk to staff privately in <#${supportChannelId}>.`,
        button(buttonId, 'Vent Anonymously', '💭'),
      ),
      td('-# Vent about the situation, not the person.'),
    ],
  }]);
}

function buildVentPostComponents(text, postedAt = Math.floor(Date.now() / 1000)) {
  return quiet([{
    type: 17,
    accent_color: 0x9b8cff,
    components: [
      td(`### 💭 Anonymous Vent\n${text}`),
      divider(1),
      td(`-# Please respond with kindness. The sender is anonymous. · <t:${postedAt}:f>`),
    ],
  }]);
}

module.exports = { buildIntroPanelComponents, buildIntroPostComponents, buildVentPanelComponents, buildVentPostComponents };
