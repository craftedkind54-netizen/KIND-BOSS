'use strict';
// Components V2 layouts for the strike system's standing panels. strikes.js
// uses these when V2 is on and its classic embeds when KIND_BOSS_COMPONENTS_V2=off.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const S = { Primary: 1, Secondary: 2, Success: 3, Danger: 4 };
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const section = (content, accessory) => ({ type: 9, components: [td(content)], accessory });
const button = (custom_id, label, style, { emoji, disabled = false } = {}) => ({ type: 2, custom_id, label, style, disabled, ...(emoji ? { emoji: { name: emoji } } : {}) });
const unix = value => { const ms = value instanceof Date ? value.getTime() : Date.parse(value); return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000); };

/** Staff panel: each action has its button beside a line saying what it does. */
function buildManagementComponents() {
  return {
    components: [{
      type: 17,
      accent_color: 0xef4444,
      components: [
        td('## ⚖️ KIND SMP Strike Management\n-# General Staff and Senior Staff can propose changes. Nothing changes until the Owner approves it.'),
        divider(1),
        section('### ➕ Add strikes\nPropose strikes for a player who broke the rules.', button('strike:add', 'Add Strikes', S.Danger, { emoji: '➕' })),
        section('### ➖ Remove strikes\nPropose taking strikes off a player.', button('strike:remove', 'Remove Strikes', S.Success, { emoji: '➖' })),
        section('### 📋 Active strikes\nSee every player who has strikes right now.', button('strike:view', 'View Active Strikes', S.Secondary, { emoji: '📋' })),
        divider(1),
        td('-# Minecraft and Discord share the same strike records.'),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

// Side colour gets hotter as strikes add up.
function strikeColor(total) {
  if (total >= 3) return 0xef4444;
  if (total === 2) return 0xf97316;
  return 0xf2c14e;
}

/**
 * One card per player with active strikes, with the appeal button beside the
 * last-updated line. Mentions are shown but never ping.
 * @param {{player:{uuid:string,username:string,total:number}, latest?:object|null, discordUserId?:string|null, appealPending?:boolean, appealAvailable?:boolean}} data
 */
function buildActiveStrikeComponents({ player, latest = null, discordUserId = null, appealPending = false, appealAvailable = false }) {
  const children = [
    td([
      `## ⚠️ ${player.username}`,
      `**Strikes:** ${'🟥'.repeat(Math.min(player.total, 10))} **${player.total}**`,
      `**Discord:** ${discordUserId ? `<@${discordUserId}>` : 'No approved application link found'}`,
    ].join('\n')),
  ];
  if (latest) {
    children.push(divider(1), td([
      `**Most recent change** · ${latest.action === 'add' ? '+' : '-'}${latest.applied_amount} · by ${String(latest.staff_identity || 'Unknown').slice(0, 200)} · via ${latest.source}`,
      `**Reason** · ${String(latest.reason || '').slice(0, 1024)}`,
    ].join('\n')));
  }
  const label = appealPending ? 'Appeal Pending' : appealAvailable ? 'Appeal This Strike' : 'No Strike to Appeal';
  children.push(section(
    `-# Updated <t:${unix(latest ? latest.created_at : new Date())}:R>`,
    button(`strike:appeal:${player.uuid}`, label, S.Primary, { emoji: '📨', disabled: appealPending || !appealAvailable }),
  ));
  return {
    components: [{ type: 17, accent_color: strikeColor(player.total), components: children }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

module.exports = { buildManagementComponents, buildActiveStrikeComponents };
