import { ui, payload } from "../core/ui.js";
import { ackUpdate, answer } from "../core/utils/respond.js";
import { withLock } from "../core/utils/flow.js";
import { getQueue } from "../music/queue.js";
import { recall, forget } from "../music/searches.js";
import { escape } from "../music/panel.js";
import { emoji } from "../music/emojis.js";
import { watch, repaint, sendPanel } from "../music/repaint.js";
import { connect, play, isConnected } from "../music/player.js";

// The picker under /search. Ids look like "sr:pick:<ticket>".
//
// Queueing may join a channel and open a stream, both slower than the 3s reply window, so
// the click is acknowledged before any of that starts.

export default {
  id: "sr",

  async run(interaction, { parts }) {
    if (parts[1] !== "pick") return ackUpdate(interaction);

    if (!(await ackUpdate(interaction))) return;

    return withLock(`music:${interaction.guild.id}`, () => onPick(interaction, parts[2]));
  },
};

async function onPick(interaction, ticket) {
  const guildId = interaction.guild.id;

  const found = recall(ticket, guildId, interaction.user.id);
  if (!found) {
    return answer(
      interaction,
      payload(ui.notice("That search has expired, or it isn't yours. Run `/search` again."), {
        ephemeral: true,
      })
    );
  }

  // Picked in the order they were ticked.
  const chosen = (interaction.values || [])
    .map((value) => found[parseInt(value, 10)])
    .filter(Boolean);

  if (!chosen.length) return;

  const voiceChannel = interaction.member?.voice?.channel;
  if (!voiceChannel) {
    return answer(
      interaction,
      payload(ui.notice("Join a voice channel first, then pick."), { ephemeral: true })
    );
  }

  const queue = getQueue(guildId);
  const wasIdle = !queue.current;

  queue.add(chosen);
  queue.channelId ??= interaction.channelId;

  try {
    if (!isConnected(guildId)) await connect(voiceChannel);
    if (wasIdle) {
      queue.next();
      await play(guildId);
    }
  } catch (error) {
    console.error("Starting the picked track failed:", error.message);
    return answer(
      interaction,
      payload(ui.notice("I couldn't start that one. Try another result."), { ephemeral: true })
    );
  }

  // The picker has done its job; the results can go.
  forget(ticket);

  // Replace the result list with what was queued, so the message stops being clickable.
  const first = chosen[0];
  await answer(
    interaction,
    payload(
      ui.notice(
        chosen.length === 1
          ? `${emoji("queue")} Queued **${escape(first.title)}** - *${escape(first.artist)}*`
          : `${emoji("queue")} Queued **${chosen.length} tracks**`,
        `-# ${queue.tracks.length} waiting.`
      )
    )
  );

  // No panel yet: post one, and let the repaint loop follow it from here.
  if (wasIdle && !queue.messageId) {
    const channel = await interaction.client.channels
      .fetch(queue.channelId)
      .catch(() => null);

    const message = channel
      ? await sendPanel(queue, (view) => channel.send(view)).catch(() => null)
      : null;

    if (message) {
      queue.messageId = message.id;
      queue.channelId = message.channelId;
      watch(guildId);
    }
    return;
  }

  repaint(guildId);
}
