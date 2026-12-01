const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
  StringSelectMenuBuilder,
  AttachmentBuilder,
  Events,
} = require('discord.js');
const { messageTitles, messageText, enabled: componentsV2Enabled } = require('./componentsV2');
const { buildTicketWelcomeComponents, buildTicketArchiveComponents } = require('./ticketPresentation');

// =====================================================
// KIND SMP SUPPORT BOT
// =====================================================

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;

// =====================================================
// SERVER SETTINGS
// =====================================================

const GUILD_ID = process.env.GUILD_ID || '1555704317552361563';

const SUPPORT_PANEL_CHANNEL_ID = process.env.TICKET_PANEL_CHANNEL_ID || '1555835101408010281';

const TICKET_CATEGORY_ID = process.env.TICKET_CATEGORY_ID || '1555723349630652457';

const CLOSED_TICKET_LOG_CHANNEL_ID = process.env.TICKET_LOG_CHANNEL_ID || '1555840357592203274';

// =====================================================
// STAFF ROLES
// =====================================================

const GENERAL_STAFF_ROLE_ID = process.env.GENERAL_STAFF_ROLE_ID || '1555840026607362099';

// The live KIND SMP server's General Staff (Staff) role. Keep this explicit so
// an outdated Railway env var cannot silently omit staff from ticket access.
const KIND_SMP_GENERAL_STAFF_ROLE_ID = '1555726622982668408';

const SENIOR_STAFF_ROLE_ID = process.env.SENIOR_STAFF_ROLE_ID || '1555839917815238736';

const OWNER_ROLE_ID = process.env.OWNER_ROLE_ID || '1555827222688829441';

const CO_OWNER_ROLE_ID = process.env.CO_OWNER_ROLE_ID || OWNER_ROLE_ID;

const STAFF_ROLE_IDS = [
  GENERAL_STAFF_ROLE_ID,
  KIND_SMP_GENERAL_STAFF_ROLE_ID,
  SENIOR_STAFF_ROLE_ID,
  OWNER_ROLE_ID,
  CO_OWNER_ROLE_ID,
];

// =====================================================
// CLIENT
// =====================================================

const client = global.__KIND_BOSS_CLIENT;
// Set up after the helpers below exist (function declarations are hoisted).
const supportForms = require('./supportForms')({
  client,
  GUILD_ID,
  OWNER_ROLE_ID,
  CO_OWNER_ROLE_ID,
  STAFF_ROLE_IDS,
  CLOSED_TICKET_LOG_CHANNEL_ID,
  createTicket: (...args) => createTicket(...args),
  isStaff: (...args) => isStaff(...args),
  refreshStaffCache: (...args) => refreshStaffCache(...args),
  getStaffRoleName: (...args) => getStaffRoleName(...args),
});

// =====================================================
// TICKET CREATION LOCKS
// =====================================================

const ticketCreationLocks = new Set();

const ticketClosingLocks = new Set();

// =====================================================
// STAFF CACHE
// =====================================================

let staffCache = [];

let staffCacheTime = 0;

const STAFF_CACHE_LIFETIME =
  60 * 1000;

// =====================================================
// HELPERS
// =====================================================

function isStaff(member) {
  if (!member) return false;

  return STAFF_ROLE_IDS.some(
    (roleId) =>
      member.roles.cache.has(roleId)
  );
}

function cleanChannelName(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .substring(0, 40);
}

function getTicketOwner(channel) {
  if (!channel?.topic) {
    return null;
  }

  const match =
    channel.topic.match(
      /owner=(\d+)/
    );

  return match
    ? match[1]
    : null;
}

function getTicketType(channel) {
  if (!channel?.topic) {
    return 'unknown';
  }

  const match =
    channel.topic.match(
      /type=([^|]+)/
    );

  return match
    ? match[1]
    : 'unknown';
}

function ticketPermissions() {
  return [
    PermissionsBitField.Flags
      .ViewChannel,

    PermissionsBitField.Flags
      .SendMessages,

    PermissionsBitField.Flags
      .ReadMessageHistory,

    PermissionsBitField.Flags
      .AttachFiles,

    PermissionsBitField.Flags
      .EmbedLinks,
  ];
}

function getStaffRoleName(member) {
  if (
    member.roles.cache.has(
      OWNER_ROLE_ID
    )
  ) {
    return 'Owner';
  }

  if (
    member.roles.cache.has(
      CO_OWNER_ROLE_ID
    )
  ) {
    return 'Co-Owner';
  }

  if (
    member.roles.cache.has(
      SENIOR_STAFF_ROLE_ID
    )
  ) {
    return 'Senior Staff';
  }

  if (
    member.roles.cache.has(GENERAL_STAFF_ROLE_ID) ||
    member.roles.cache.has(KIND_SMP_GENERAL_STAFF_ROLE_ID)
  ) {
    return 'General Staff';
  }

  return 'Staff';
}

// =====================================================
// STAFF CACHE
// =====================================================

async function refreshStaffCache(
  guild
) {
  const now =
    Date.now();

  if (
    staffCache.length > 0 &&
    now - staffCacheTime <
      STAFF_CACHE_LIFETIME
  ) {
    return staffCache;
  }

  staffCache =
    guild.members.cache
      .filter(
        (member) =>
          !member.user.bot &&
          isStaff(member)
      )
      .map(
        (member) => member
      );

  staffCacheTime =
    now;

  return staffCache;
}

// =====================================================
// FIND EXISTING TICKET
// =====================================================

function findExistingTicket(
  guild,
  userId
) {
  return guild.channels.cache.find(
    (channel) =>
      channel.type ===
        ChannelType.GuildText &&
      channel.parentId ===
        TICKET_CATEGORY_ID &&
      getTicketOwner(channel) ===
        userId
  );
}

// =====================================================
// SUPPORT PANEL
// =====================================================

async function createSupportPanel(
  guild
) {
  const channel =
    await guild.channels.fetch(
      SUPPORT_PANEL_CHANNEL_ID
    );

  if (!channel) {
    throw new Error(
      'Support panel channel not found.'
    );
  }

  const messages =
    await channel.messages.fetch({
      limit: 50,
    });

  const oldPanels =
    messages.filter(
      (message) =>
        message.author.id ===
          client.user.id &&
        ['🎫 Crafted SMP Support', '🎫 Kind SMP Support'].includes(messageTitles(message)[0])
    );

  for (
    const oldPanel
    of oldPanels.values()
  ) {
    try {
      await oldPanel.delete();
    } catch (error) {
      console.error(
        'Old panel delete error:',
        error
      );
    }
  }

  const embed =
    new EmbedBuilder()
      .setTitle(
        '🎫 Kind SMP Support'
      )
      .setDescription(
        [
          'Need support?',
          '',
          'Choose who you want to handle your ticket.',
          '',
          '👤 **Specific Staff**',
          'Choose one or multiple staff members.',
          '',
          '🛡️ **All Staff**',
          'Allow the entire staff team to see the ticket.',
          '',
          'All tickets are private.',
        ].join('\n')
      )
      .setColor(
        0x3498db
      )
      .setFooter({
        text:
          'Kind SMP Support System',
      });

  const buttons =
    new ActionRowBuilder()
      .addComponents(

        new ButtonBuilder()
          .setCustomId(
            'ticket_specific_staff'
          )
          .setLabel(
            'Specific Staff'
          )
          .setEmoji('👤')
          .setStyle(
            ButtonStyle.Primary
          ),

        new ButtonBuilder()
          .setCustomId(
            'ticket_all_staff'
          )
          .setLabel(
            'All Staff'
          )
          .setEmoji('🛡️')
          .setStyle(
            ButtonStyle.Success
          )
      );

  // The four-option support forms panel replaces the old Specific/All Staff buttons
  // (those handlers stay so buttons on any old panel message keep working).
  void embed; void buttons;
  await channel.send(
    componentsV2Enabled()
      ? supportForms.panelComponents()
      : { embeds: [supportForms.panelEmbed()], components: supportForms.panelRows() }
  );

  console.log(
    '✅ Support panel created.'
  );
}

// =====================================================
// SPECIFIC STAFF MENU
// =====================================================

async function showSpecificStaffMenu(
  interaction
) {
  // Respond immediately.

  await interaction.deferReply({
    ephemeral: true,
  });

  const staffMembers =
    await refreshStaffCache(
      interaction.guild
    );

  if (
    staffMembers.length === 0
  ) {
    return interaction.editReply({
      content:
        '❌ No staff members could be found.',
    });
  }

  const visibleStaff =
    staffMembers.slice(
      0,
      25
    );

  const options =
    visibleStaff.map(
      (member) => ({
        label:
          member.displayName.substring(
            0,
            100
          ),

        description:
          getStaffRoleName(
            member
          ),

        value:
          member.id,
      })
    );

  const menu =
    new StringSelectMenuBuilder()
      .setCustomId(
        'ticket_specific_staff_select'
      )
      .setPlaceholder(
        'Choose one or multiple staff members'
      )
      .setMinValues(1)
      .setMaxValues(
        Math.min(
          10,
          visibleStaff.length
        )
      )
      .addOptions(
        options
      );

  return interaction.editReply({
    content:
      '👤 **Choose one or multiple staff members:**',

    components: [
      new ActionRowBuilder()
        .addComponents(
          menu
        ),
    ],
  });
}

// =====================================================
// CREATE TICKET
// =====================================================

function ticketCreationErrorMessage(error) {
  if ([50001, 50013].includes(Number(error.code))) {
    return '❌ KIND BOSS cannot create a private ticket with its current permissions. Ask an owner to check Manage Channels and access to the ticket category.';
  }
  if (Number(error.code) === 10003) {
    return '❌ The support ticket category no longer exists. Ask an owner to update the ticket category setting.';
  }
  if ([30013, 30061].includes(Number(error.code))) {
    return '❌ The ticket category or server has reached its channel limit. Please ask staff to close resolved tickets.';
  }
  if (Number(error.code) === 50035) {
    return '❌ Discord rejected the ticket settings. Ask an owner to check the ticket category and staff roles; the bot log contains the details.';
  }
  return '❌ The ticket could not be created. Please contact staff and ask them to check the KIND BOSS ticket creation log.';
}

async function createTicket({
  guild,
  member,
  type,
  allowedUsers = [],
  allowedRoles = [],
}) {
  const userId =
    member.id;

  // ===================================================
  // PREVENT DOUBLE CREATION
  // ===================================================

  if (
    ticketCreationLocks.has(
      userId
    )
  ) {
    return {
      success:
        false,

      message:
        '⏳ Your ticket is already being created. Please wait.',
    };
  }

  ticketCreationLocks.add(
    userId
  );

  try {

    // =================================================
    // ONE TICKET PER PLAYER
    // =================================================

    const existingTicket =
      findExistingTicket(
        guild,
        userId
      );

    if (existingTicket) {
      return {
        success:
          false,

        message:
          `❌ You already have an open ticket: ${existingTicket}`,
      };
    }

    // Resolve configuration before creating a private channel. Explicit types
    // avoid discord.js guessing roles/users from an incomplete member cache.
    const category = await guild.channels.fetch(TICKET_CATEGORY_ID);
    if (!category || category.type !== ChannelType.GuildCategory) {
      return { success: false, message: '❌ Support tickets are not configured correctly. Ask an owner to check the ticket category.' };
    }
    const roles = await guild.roles.fetch();
    const staffRoles = [...new Set(STAFF_ROLE_IDS.map(id => id.trim()))]
      .filter(id => id !== guild.id && roles.has(id));
    // General Staff can view and reply in support tickets, except tickets
    // routed to specific staff members: those stay private to the player and
    // the staff they selected. Other staff roles remain governed by the
    // ticket type and selected-role settings.
    const permittedRoles = new Set([
      ...allowedRoles.map(id => id.trim()),
      // Only "All Staff" tickets open to General Staff; specific-staff and
      // support-form tickets stay private to the staff who were chosen/added.
      ...(type === 'all_staff' ? [KIND_SMP_GENERAL_STAFF_ROLE_ID] : []),
    ]);
    if (type === 'all_staff' && !staffRoles.some(id => permittedRoles.has(id))) {
      return { success: false, message: '❌ No valid support staff roles are configured. Please contact an owner.' };
    }
    const overwritesById = new Map();
    const addOverwrite = overwrite => overwritesById.set(overwrite.id, overwrite);
    addOverwrite({ id: guild.roles.everyone.id, type: 0, deny: [PermissionsBitField.Flags.ViewChannel] });
    for (const roleId of staffRoles) {
      addOverwrite({ id: roleId, type: 0,
        ...(permittedRoles.has(roleId)
          ? { allow: ticketPermissions() }
          : { deny: [PermissionsBitField.Flags.ViewChannel] }) });
    }
    for (const selectedUserId of new Set(allowedUsers)) {
      const selected = await guild.members.fetch(selectedUserId);
      if (!selected || selected.user.bot || !isStaff(selected)) {
        return { success: false, message: '❌ A selected staff member is no longer available. Please choose staff again.' };
      }
      addOverwrite({ id: selected.id, type: 1, allow: ticketPermissions() });
    }
    addOverwrite({ id: member.id, type: 1, allow: ticketPermissions() });
    addOverwrite({ id: client.user.id, type: 1, allow: [
      ...ticketPermissions(), PermissionsBitField.Flags.ManageChannels,
      PermissionsBitField.Flags.ManageMessages,
    ] });
    const overwrites = [...overwritesById.values()];

    // =================================================
    // CREATE CHANNEL
    // =================================================

    const username =
      cleanChannelName(
        member.user.username
      ) || 'player';

    const ticketChannel =
      await guild.channels.create({
        name:
          `ticket-${username}-${member.id.slice(-4)}`,

        type:
          ChannelType.GuildText,

        parent:
          TICKET_CATEGORY_ID,

        topic:
          `KIND_SUPPORT|owner=${member.id}|type=${type}`,

        permissionOverwrites:
          overwrites,

        reason:
          `Support ticket opened by ${member.user.tag}`,
      });

    // =================================================
    // PRIVACY TEXT
    // =================================================

    let privacyText =
      'This is a private support ticket.';
    if (String(type).startsWith('form_')) {
      privacyText =
        'Only you and the staff member handling your request can see this ticket. They can add more staff if needed. Server administrators can also access it.';
    }

    if (
      type ===
      'specific_staff'
    ) {
      if (
        allowedUsers.length === 1
      ) {
        privacyText =
          'You and the selected staff member can access this ticket. Server administrators can also access it.';
      } else {
        privacyText =
          'You and the selected staff members can access this ticket. Server administrators can also access it.';
      }
    }

    if (
      type ===
      'all_staff'
    ) {
      privacyText =
        'You and all Kind SMP staff can access this ticket.';
    }

    // =================================================
    // TICKET EMBED
    // =================================================

    const embed =
      new EmbedBuilder()
        .setTitle(
          '🎫 Support Ticket'
        )
        .setDescription(
          [
            `Welcome ${member}!`,
            '',
            privacyText,
            '',
            'Explain what you need help with below.',
            '',
            'A staff member can close this ticket when it is resolved.',
          ].join('\n')
        )
        .setColor(
          0x2ecc71
        )
        .setFooter({
          text:
            `Ticket opened by ${member.user.username}`,
        });

    const closeButton =
      new ActionRowBuilder()
        .addComponents(

          new ButtonBuilder()
            .setCustomId(
              'ticket_close'
            )
            .setLabel(
              'Close Ticket'
            )
            .setEmoji('🔒')
            .setStyle(
              ButtonStyle.Danger
            )
        );

    try {
    await ticketChannel.send(
      componentsV2Enabled()
        ? buildTicketWelcomeComponents({ memberId: member.id, username: member.user.username, privacyText })
        : {
          content: `${member}`,
          embeds: [embed],
          components: [closeButton],
          allowedMentions: { users: [member.id] },
        }
    );

    } catch (error) {
      // The private channel already exists: do not report creation failure or
      // create another channel on a retry just because the welcome post failed.
      console.error('Ticket welcome message error:', error);
      return { success: true, channel: ticketChannel,
        message: 'Your private ticket was created, but its welcome message could not be sent. Please contact staff in the ticket.' };
    }

    return {
      success:
        true,

      channel:
        ticketChannel,
    };

  } catch (error) {

    console.error(
      'Ticket creation error:',
      error
    );

    return {
      success:
        false,

      message:
        ticketCreationErrorMessage(error),
    };

  } finally {

    ticketCreationLocks.delete(
      userId
    );
  }
}

// =====================================================
// TRANSCRIPT
// =====================================================

async function createTranscript(
  channel
) {
  const allMessages = [];

  let before;

  while (true) {
    const options = {
      limit:
        100,
    };

    if (before) {
      options.before =
        before;
    }

    const messages =
      await channel.messages.fetch(
        options
      );

    if (
      messages.size === 0
    ) {
      break;
    }

    allMessages.push(
      ...messages.values()
    );

    before =
      messages.last().id;

    if (
      messages.size < 100
    ) {
      break;
    }
  }

  allMessages.sort(
    (a, b) =>
      a.createdTimestamp -
      b.createdTimestamp
  );

  const lines = [];

  const evidence = [];

  lines.push(
    '=================================================='
  );

  lines.push(
    'KIND SMP SUPPORT TICKET'
  );

  lines.push(
    'FULL CONVERSATION HISTORY'
  );

  lines.push(
    '=================================================='
  );

  lines.push('');

  lines.push(
    `Ticket: #${channel.name}`
  );

  lines.push(
    `Channel ID: ${channel.id}`
  );

  lines.push(
    `Created: ${new Date(
      channel.createdTimestamp
    ).toLocaleString()}`
  );

  lines.push('');

  lines.push(
    '=================================================='
  );

  lines.push('');

  for (
    const message
    of allMessages
  ) {
    const date =
      new Date(
        message.createdTimestamp
      ).toLocaleString();

    lines.push(
      `[${date}]`
    );

    lines.push(
      `${message.author.tag} (${message.author.id})`
    );

    lines.push('');

    lines.push(
      message.content ||
        '[No text content]'
    );

    // =================================================
    // ATTACHMENTS
    // =================================================

    if (
      message.attachments.size >
      0
    ) {
      lines.push('');

      lines.push(
        'ATTACHMENTS:'
      );

      for (
        const attachment
        of message.attachments.values()
      ) {
        const evidenceNumber =
          evidence.length + 1;

        const safeName =
          `${String(evidenceNumber).padStart(3, '0')}-${(attachment.name || 'attachment').replace(/[^\w.\-]/g, '_')}`;

        evidence.push({
          name:
            safeName,
          url:
            attachment.url,
          size:
            attachment.size || 0,
          author:
            message.author.tag,
        });

        lines.push(
          `Evidence #${evidenceNumber}: ${attachment.name || 'Attachment'} (saved as ${safeName})`
        );
      }
    }

    // =================================================
    // EMBEDS
    // =================================================

    if (
      message.embeds.length >
      0
    ) {
      lines.push('');

      lines.push(
        `Discord embeds: ${message.embeds.length}`
      );
    }

    // Bot messages posted as Components V2 keep their text in components.
    const componentText =
      messageText(message);

    if (componentText) {
      lines.push(componentText);
    }

    lines.push('');

    lines.push(
      '--------------------------------------------------'
    );

    lines.push('');
  }

  const buffer =
    Buffer.from(
      lines.join('\n'),
      'utf8'
    );

  return {
    file:
      new AttachmentBuilder(
        buffer,
        {
          name:
            `${channel.name}-conversation-history.txt`,
        }
      ),
    evidence,
  };
}

// =====================================================
// EVIDENCE ARCHIVE
// Discord deletes attachments with the ticket channel,
// so download every file and re-upload it to the archive.
// =====================================================

function getUploadLimit(
  guild
) {
  const tier =
    guild?.premiumTier || 0;

  if (tier >= 3) return 100 * 1024 * 1024;
  if (tier >= 2) return 50 * 1024 * 1024;
  return 10 * 1024 * 1024;
}

async function archiveEvidence(
  archiveChannel,
  ticketName,
  evidence
) {
  if (evidence.length === 0) {
    return { saved: 0, failed: [] };
  }

  const limit =
    getUploadLimit(
      archiveChannel.guild
    );

  const failed = [];
  let saved = 0;
  let batch = [];
  let batchBytes = 0;

  const flush = async () => {
    if (batch.length === 0) return;

    await archiveChannel.send({
      content:
        `📎 Evidence from **#${ticketName}**`,
      files:
        batch,
    });

    saved += batch.length;
    batch = [];
    batchBytes = 0;
  };

  for (const item of evidence) {
    if (item.size > limit) {
      failed.push(`${item.name} (too large to re-upload)`);
      continue;
    }

    let data;

    try {
      const response =
        await fetch(item.url);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      data =
        Buffer.from(
          await response.arrayBuffer()
        );
    } catch (error) {
      console.error(
        `Evidence download failed (${item.name}):`,
        error
      );
      failed.push(`${item.name} (download failed)`);
      continue;
    }

    if (
      batch.length >= 10 ||
      batchBytes + data.length > limit
    ) {
      await flush();
    }

    batch.push(
      new AttachmentBuilder(
        data,
        { name: item.name }
      )
    );
    batchBytes += data.length;
  }

  await flush();

  if (failed.length > 0) {
    await archiveChannel.send({
      content:
        [
          `⚠️ Some evidence from **#${ticketName}** could not be saved:`,
          ...failed.map((f) => `• ${f}`),
        ].join('\n').slice(0, 1900),
    });
  }

  return { saved, failed };
}

// =====================================================
// CLOSE TICKET
// =====================================================

async function closeTicket(
  interaction
) {
  // ===================================================
  // ACKNOWLEDGE BUTTON IMMEDIATELY
  // ===================================================

  try {
    await interaction.deferReply({
      ephemeral:
        true,
    });

  } catch (error) {

    console.error(
      'Could not acknowledge Close Ticket:',
      error
    );

    return;
  }

  const channel =
    interaction.channel;

  // ===================================================
  // STOP DOUBLE CLOSE
  // ===================================================

  if (
    ticketClosingLocks.has(
      channel.id
    )
  ) {
    return interaction.editReply({
      content:
        '⏳ This ticket is already being closed.',
    });
  }

  ticketClosingLocks.add(
    channel.id
  );

  try {

    // =================================================
    // VERIFY TICKET
    // =================================================

    const ticketOwnerId =
      getTicketOwner(
        channel
      );

    if (!ticketOwnerId) {
      return interaction.editReply({
        content:
          '❌ This is not a support ticket.',
      });
    }

    // =================================================
    // STAFF ONLY
    // =================================================

    if (
      !isStaff(
        interaction.member
      )
    ) {
      return interaction.editReply({
        content:
          '❌ Only staff members can close tickets.',
      });
    }

    // =================================================
    // SHOW PROGRESS
    // =================================================

    await interaction.editReply({
      content:
        '🔒 Closing ticket and saving conversation...',
    });

    // =================================================
    // CREATE TRANSCRIPT
    // =================================================

    const transcript =
      await createTranscript(
        channel
      );

    // =================================================
    // GET ARCHIVE CHANNEL
    // =================================================

    const archiveChannel =
      await interaction.guild.channels.fetch(
        CLOSED_TICKET_LOG_CHANNEL_ID
      );

    if (!archiveChannel) {
      throw new Error(
        'Closed ticket archive channel not found.'
      );
    }

    // =================================================
    // GET TICKET OWNER
    // =================================================

    const ticketOwner =
      await interaction.guild.members
        .fetch(
          ticketOwnerId
        )
        .catch(
          () => null
        );

    const ticketType =
      getTicketType(
        channel
      );

    // =================================================
    // ARCHIVE EMBED
    // =================================================

    const archiveEmbed =
      new EmbedBuilder()
        .setTitle(
          '🔒 Closed Support Ticket'
        )
        .setDescription(
          [
            'This ticket has been closed.',
            '',
            '📎 The full conversation history is attached.',
          ].join('\n')
        )
        .addFields(

          {
            name:
              '🎫 Ticket',

            value:
              `#${channel.name}`,

            inline:
              true,
          },

          {
            name:
              '👤 Created By',

            value:
              ticketOwner
                ? `${ticketOwner.user.tag}\n<@${ticketOwner.id}>`
                : `<@${ticketOwnerId}>`,

            inline:
              true,
          },

          {
            name:
              '🔒 Closed By',

            value:
              `${interaction.user.tag}\n<@${interaction.user.id}>`,

            inline:
              true,
          },

          {
            name:
              '📂 Ticket Type',

            value:
              ticketType,

            inline:
              true,
          },

          {
            name:
              '🆔 Channel ID',

            value:
              channel.id,

            inline:
              true,
          }
        )
        .setColor(
          0xe74c3c
        )
        .setTimestamp();

    // =================================================
    // SAVE CLOSED TICKET
    // =================================================

    await archiveChannel.send(
      componentsV2Enabled()
        ? {
          ...buildTicketArchiveComponents({
            channelName: channel.name,
            channelId: channel.id,
            ownerLine: ticketOwner ? `${ticketOwner.user.tag} (<@${ticketOwner.id}>)` : `<@${ticketOwnerId}>`,
            closedByLine: `${interaction.user.tag} (<@${interaction.user.id}>)`,
            ticketType,
            transcriptName: transcript.file?.name,
          }),
          files: [transcript.file],
        }
        : { embeds: [archiveEmbed], files: [transcript.file] }
    );

    // =================================================
    // SAVE IMAGES / EVIDENCE (before channel delete)
    // =================================================

    await archiveEvidence(
      archiveChannel,
      channel.name,
      transcript.evidence
    );

    // =================================================
    // SUCCESS
    // =================================================

    await interaction.editReply({
      content:
        '✅ Ticket saved. Closing in 5 seconds...',
    });

    await channel.send({
      content:
        [
          '✅ **Ticket saved successfully.**',
          '',
          'The full conversation has been archived.',
          '',
          '🔒 This ticket will be deleted in 5 seconds.',
        ].join('\n'),
    });

    // =================================================
    // DELETE TICKET
    // =================================================

    setTimeout(
      async () => {
        try {

          await channel.delete(
            `Closed by ${interaction.user.tag}`
          );

        } catch (error) {

          console.error(
            'Ticket delete error:',
            error
          );

        } finally {

          ticketClosingLocks.delete(
            channel.id
          );
        }
      },

      5000
    );

  } catch (error) {

    ticketClosingLocks.delete(
      channel.id
    );

    console.error(
      'Close ticket error:',
      error
    );

    try {

      await interaction.editReply({
        content:
          '❌ The ticket could not be archived. It will NOT be deleted.',
      });

    } catch (replyError) {

      console.error(
        'Close ticket reply error:',
        replyError
      );
    }
  }
}

// =====================================================
// INTERACTIONS
// =====================================================

client.on(
  Events.InteractionCreate,

  async (interaction) => {
    try {

      // =================================================
      // BUTTONS
      // =================================================

      if (
        interaction.isButton()
      ) {

        // =================================================
        // SPECIFIC STAFF
        // =================================================

        if (
          interaction.customId ===
          'ticket_specific_staff'
        ) {
          return await showSpecificStaffMenu(
            interaction
          );
        }

        // =================================================
        // ALL STAFF
        // =================================================

        if (
          interaction.customId ===
          'ticket_all_staff'
        ) {
          // ACKNOWLEDGE IMMEDIATELY

          await interaction.deferReply({
            ephemeral:
              true,
          });

          const result =
            await createTicket({
              guild:
                interaction.guild,

              member:
                interaction.member,

              type:
                'all_staff',

              allowedRoles:
                STAFF_ROLE_IDS,
            });

          return interaction.editReply({
            content:
              result.success
                ? `✅ Ticket created: ${result.channel}${result.message ? `\n${result.message}` : ''}`
                : result.message,
          });
        }

        // =================================================
        // CLOSE TICKET
        // =================================================

        if (
          interaction.customId ===
          'ticket_close'
        ) {
          return await closeTicket(
            interaction
          );
        }
      }

      // =================================================
      // SPECIFIC STAFF SELECT
      // =================================================

      if (
        interaction.isStringSelectMenu() &&
        interaction.customId ===
          'ticket_specific_staff_select'
      ) {
        // ACKNOWLEDGE IMMEDIATELY

        await interaction.deferUpdate();

        const selectedStaffIds =
          interaction.values;

        const validStaffIds =
          selectedStaffIds.filter(
            (staffId) => {

              const staffMember =
                interaction.guild.members.cache.get(
                  staffId
                );

              return (
                staffMember &&
                !staffMember.user.bot &&
                isStaff(
                  staffMember
                )
              );
            }
          );

        if (
          validStaffIds.length === 0
        ) {
          return interaction.editReply({
            content:
              '❌ No valid staff members were selected.',

            components:
              [],
          });
        }

        const result =
          await createTicket({
            guild:
              interaction.guild,

            member:
              interaction.member,

            type:
              'specific_staff',

            allowedUsers:
              validStaffIds,
          });

        return interaction.editReply({
          content:
            result.success
              ? `✅ Private ticket created with ${validStaffIds.length} selected staff member(s): ${result.channel}${result.message ? `\n${result.message}` : ''}`
              : result.message,

          components:
            [],
        });
      }

    } catch (error) {

      console.error(
        'Interaction error:',
        error
      );

      const errorMessage =
        '❌ Something went wrong. Please try again.';

      try {

        if (
          interaction.deferred ||
          interaction.replied
        ) {

          await interaction.editReply({
            content:
              errorMessage,
          });

        } else {

          await interaction.reply({
            content:
              errorMessage,

            ephemeral:
              true,
          });
        }

      } catch (replyError) {

        console.error(
          'Interaction reply error:',
          replyError
        );
      }
    }
  }
);

// =====================================================
// KEEP STAFF CACHE UPDATED
// =====================================================

client.on(
  Events.GuildMemberUpdate,

  () => {
    staffCacheTime =
      0;
  }
);

client.on(
  Events.GuildMemberAdd,

  () => {
    staffCacheTime =
      0;
  }
);

client.on(
  Events.GuildMemberRemove,

  () => {
    staffCacheTime =
      0;
  }
);

// =====================================================
// READY
// =====================================================

client.once(
  Events.ClientReady,

  async (readyClient) => {

    console.log(
      `✅ Logged in as ${readyClient.user.tag}`
    );

    try {

      const guild =
        await client.guilds.fetch(
          GUILD_ID
        );

      // Fetch members ONCE at startup.

      await guild.members.fetch();

      console.log(
        `✅ Connected to ${guild.name}`
      );

      await refreshStaffCache(
        guild
      );

      console.log(
        `✅ Found ${staffCache.length} staff members`
      );

      await createSupportPanel(
        guild
      );

      const archiveChannel =
        await guild.channels.fetch(
          CLOSED_TICKET_LOG_CHANNEL_ID
        );

      if (!archiveChannel) {
        throw new Error(
          'Closed ticket archive channel not found.'
        );
      }

      console.log(
        `✅ Closed ticket archive: #${archiveChannel.name}`
      );

      console.log(
        '✅ Kind SMP Support system ready.'
      );

    } catch (error) {

      console.error(
        '❌ Startup error:',
        error
      );
    }
  }
);

// =====================================================
// ERRORS
// =====================================================

process.on(
  'unhandledRejection',

  (error) => {
    console.error(
      'Unhandled rejection:',
      error
    );
  }
);

process.on(
  'uncaughtException',

  (error) => {
    console.error(
      'Uncaught exception:',
      error
    );
  }
);

// =====================================================
// LOGIN
// =====================================================

if (!DISCORD_TOKEN) {

  console.error(
    '❌ DISCORD_TOKEN is missing.'
  );

  process.exit(1);
}
