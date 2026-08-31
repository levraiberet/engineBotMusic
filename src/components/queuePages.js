import { ui, payload } from "../core/ui.js";
import { ackUpdate, answer } from "../core/utils/respond.js";
import { withLock } from "../core/utils/flow.js";
import { peekQueue } from "../music/queue.js";
import { renderQueuePage } from "../music/queueView.js";
import { escape } from "../music/panel.js";
import { emoji } from "../music/emojis.js";
import { repaint } from "../music/repaint.js";
import * as player from "../music/player.js";

// The paged queue view's buttons and jump menu. Ids live under "q:".
//
// Paging only redraws a message, so it acknowledges by updating in place. Jumping starts
// audio, which is slow, so it acks first and answers after - same rule as the panel.

export default {
  id: "q",

  async run(interaction, { parts }) {
    const action = parts[1];
    const page = parseInt(parts[2], 10) || 0;

    if (action === "page") return onPage(interaction, page);
    if (action === "jump") return onJump(interaction, page);

    return ackUpdate(interaction);
  },
};

// ------------------------------------ PAGING ------------------------------------

async function onPage(interaction, page) {
  const queue = peekQueue(interaction.guild.id);

  // Redrawing is fast enough to answer with update() directly.
  try {
    await interaction.update(payload(renderQueuePage(queue, page)));
  } catch (error) {
    console.error("Paging the queue failed:", error.message);
  }
}

// ------------------------------------ JUMP ------------------------------------

async function onJump(interaction, page) {
  if (!(await ackUpdate(interaction))) return;

  const guildId = interaction.guild.id;
  const index = parseInt(interaction.values?.[0], 10);

  await withLock(`music:${guildId}`, async () => {
    const queue = peekQueue(guildId);
    if (!queue || Number.isNaN(index)) return;

    // Jumping is a playback change, so the same voice-channel rule as the panel applies.
    const listening = interaction.member?.voice?.channelId;
    if (queue.voiceChannelId && listening !== queue.voiceChannelId) {
      return answer(
        interaction,
        payload(ui.notice(`Join <#${queue.voiceChannelId}> to use the controls.`), {
          ephemeral: true,
        })
      );
    }

    const target = queue.tracks[index];
    if (!target) {
      // The queue moved under the click; just show where it is now.
      return answer(interaction, payload(renderQueuePage(queue, page)));
    }

    await player.jump(guildId, index);
    repaint(guildId);

    // One answer only: after a deferUpdate, editReply replaces the message, so a second
    // call here would overwrite the first rather than add to it.
    await answer(
      interaction,
      payload([
        renderQueuePage(peekQueue(guildId), 0),
        ui.text(
          `-# ${emoji("play")} Jumped to **${escape(target.title)}** - *${escape(target.artist)}*`
        ),
      ])
    );
  });
}
