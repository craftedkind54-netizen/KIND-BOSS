'use strict';
// Components V2 layouts for the support ticket system. tickets.js uses these
// when V2 is on and falls back to its classic embeds when
// KIND_BOSS_COMPONENTS_V2=off.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const PANEL_TITLE = '🎫 Kind SMP Support';
const BUTTON = { Primary: 1, Secondary: 2, Success: 3, Danger: 4 };
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const button = (custom_id, label, emoji, style) => ({ type: 2, custom_id, label, emoji: { name: emoji }, style });
const section = (content, accessory) => ({ type: 9, components: [td(content)], accessory });

// Same button colours as the classic support forms panel.
const FORM_STYLE = { complaint: BUTTON.Primary, report: BUTTON.Danger, poll: BUTTON.Secondary, question: BUTTON.Success };

/**
 * The public support panel (support forms): each form has its button right
 * beside what it is for. `types` is supportForms' TYPES map
 * ({ key: { label, emoji, blurb } }); buttons keep the `sf:new:<key>` ids.
 */
function buildSupportFormsPanelComponents(types) {
  return {
    components: [{
      type: 17,
      accent_color: 0x3498db,
      components: [
        td(`## ${PANEL_TITLE}\nNeed help? Choose an option below and fill out the short form.`),
        divider(1),
        ...Object.entries(types).map(([key, t]) =>
          section(`### ${t.emoji} ${t.label}\n${t.blurb}`, button(`sf:new:${key}`, t.label, t.emoji, FORM_STYLE[key] ?? BUTTON.Secondary))),
        divider(1),
        td('👤 You can ask for a **specific staff member**. Your private ticket opens when a staff member picks up your request, and only they can see it unless they add more staff.'),
        td('-# 🔒 Every ticket is private · Kind SMP Support System'),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

/** First message in a new ticket channel. Pings only the member who opened it. */
function buildTicketWelcomeComponents({ memberId, username, privacyText }) {
  return {
    components: [{
      type: 17,
      accent_color: 0x2ecc71,
      components: [
        td(`## 🎫 Support Ticket\nWelcome <@${memberId}>! ${privacyText}`),
        td('**Explain what you need help with below.** Screenshots or clips help staff sort it out faster.'),
        divider(1),
        section(`-# Ticket opened by ${username}\n-# A staff member can close this ticket when it is resolved.`, button('ticket_close', 'Close Ticket', '🔒', BUTTON.Danger)),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { users: [memberId] },
  };
}

/** Record posted in the archive channel when a ticket closes, with the transcript file inside the card. */
function buildTicketArchiveComponents({ channelName, channelId, ownerLine, closedByLine, ticketType, transcriptName, closedAt = Math.floor(Date.now() / 1000) }) {
  const children = [
    td(`## 🔒 Closed Support Ticket\nThis ticket has been closed. The full conversation history is attached below.`),
    divider(1),
    td([
      `**🎫 Ticket** · #${channelName}`,
      `**📂 Type** · ${ticketType}`,
      `**👤 Created by** · ${ownerLine}`,
      `**🔒 Closed by** · ${closedByLine}`,
    ].join('\n')),
  ];
  if (transcriptName) children.push({ type: 13, file: { url: `attachment://${transcriptName}` } });
  children.push(td(`-# Channel ID ${channelId} · Closed <t:${closedAt}:f>`));
  return {
    components: [{ type: 17, accent_color: 0xe74c3c, components: children }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

module.exports = { PANEL_TITLE, buildSupportFormsPanelComponents, buildTicketWelcomeComponents, buildTicketArchiveComponents };
