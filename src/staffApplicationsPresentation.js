'use strict';
// Components V2 layouts for the staff application panels. staffApplications.js
// uses these when V2 is on and its classic embeds when KIND_BOSS_COMPONENTS_V2=off.

const V2_FLAG = 1 << 15; // MessageFlags.IsComponentsV2
const CONTROL_TITLE = '🛡️ KIND SMP Staff Applications';
const PUBLIC_TITLE = '🛡️ Staff Applications Are Open';
const S = { Primary: 1, Secondary: 2, Success: 3, Danger: 4 };
const td = content => ({ type: 10, content });
const divider = (spacing = 1) => ({ type: 14, divider: true, spacing });
const btn = (custom_id, label, style, { emoji, disabled = false } = {}) => ({ type: 2, custom_id, label, style, disabled, ...(emoji ? { emoji: { name: emoji } } : {}) });
const row = (...components) => ({ type: 1, components });
const section = (content, accessory) => ({ type: 9, components: [td(content)], accessory });

/**
 * Staff-only control panel. Buttons are grouped under the job they do, and the
 * open/close button that would do nothing right now is greyed out.
 */
function buildControlPanelComponents({ open }) {
  return {
    components: [{
      type: 17,
      accent_color: open ? 0x22c55e : 0x6b7280,
      components: [
        td(`## ${CONTROL_TITLE}\n-# Staff controls for applications, interviews and interviewer availability.`),
        divider(1),
        td(`### 📬 Public applications · ${open ? '🟢 Open' : '🔴 Closed'}\nSMP Members can apply for General Staff, and staff can apply for a higher rank, while applications are open.`),
        row(
          btn('sa:open', 'Open Applications', S.Success, { emoji: '🟢', disabled: open }),
          btn('sa:close', 'Close Applications', S.Danger, { emoji: '🔴', disabled: !open }),
        ),
        divider(1),
        td('### 🎤 Interviews\n**Direct Interview** starts an interview for a member leadership picked.\n**Practice Interview** runs a full fake promotion board (brief, categories, call-screen timer) with no application, roles or announcements.'),
        row(
          btn('sa:direct', 'Direct Interview', S.Primary, { emoji: '🎯' }),
          btn('sa:practice', 'Practice Interview', S.Secondary, { emoji: '🧪' }),
        ),
        divider(1),
        td('### 🗓️ Interviewer availability\nSenior Staff+ should set when they are free so KIND BOSS can offer interview times automatically.'),
        row(
          btn('sa:availability', 'Set Availability', S.Secondary, { emoji: '🗓️' }),
          btn('sa:myAvailability', 'My Availability', S.Secondary, { emoji: '📅' }),
          btn('sa:availabilityClear', 'Clear', S.Danger, { emoji: '🧹' }),
          btn('sa:availabilityHelp', 'Help', S.Secondary, { emoji: '❓' }),
        ),
        divider(1),
        section('### 📝 Interview questions\nEdit the question bank each rank is asked.', btn('sa:qEditor', 'Edit Questions', S.Primary, { emoji: '📝' })),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

/** Public panel in #staff-applications while applications are open. */
function buildPublicApplyComponents() {
  return {
    components: [{
      type: 17,
      accent_color: 0x22c55e,
      components: [
        td(`## ${PUBLIC_TITLE}\nWant to help keep KIND SMP kind? Applications are open right now.`),
        divider(1),
        section(
          '### 👋 SMP Members\nApply for **General Staff**.\n### ⬆️ Current staff\nApply for an eligible higher rank. A higher rank means more responsibility and trust.',
          btn('sa:apply', 'Apply', S.Success, { emoji: '📝' }),
        ),
        divider(1),
        td('-# After you apply, you will get a private channel to pick an interview time.'),
      ],
    }],
    flags: V2_FLAG,
    allowedMentions: { parse: [] },
  };
}

module.exports = { CONTROL_TITLE, PUBLIC_TITLE, buildControlPanelComponents, buildPublicApplyComponents };
