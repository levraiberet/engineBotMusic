import { ui, payload } from "../core/ui.js";
import { withLock } from "../core/utils/flow.js";
import { ackUpdate, ackReply, answer } from "../core/utils/respond.js";
import { getQueue } from "../music/queue.js";
import { renderPanel, panelWith, drawCard, volumeModal, addModal, escape } from "../music/panel.js";
import { renderQueuePage } from "../music/queueView.js";
import { repaint, unwatch, watch, sendPanel } from "../music/repaint.js";
import { resolveQuery } from "../music/resolve.js";
import { emoji } from "../music/emojis.js";
import { formatLong } from "../music/card.js";
import * as player from "../music/player.js";

// Every button on the player panel. Ids live under "mp:".
//
// Two rules hold this together:
//
// 1. Acknowledge before working. skip and previous resolve a fresh stream URL through
//    yt-dlp, which routinely takes longer than the 3s Discord gives us to answer a click.
//    Replying after that work is what produced "Unknown interaction" (10062), so the ack
//    goes out first and the panel arrives as an edit.
//
// 2. Serialise per server with withLock(): two people hitting skip at the same moment
//    would otherwise both advance the queue and eat a track. The ack happens *outside*
//    the lock, so a click queued behind a slow one is still acknowledged in time.

export default {
  id: "mp",

  async run(interaction, { parts }) {
    const action = parts[1];

    // These answer on their own terms: a private view, a modal, a modal submission.
    // A modal in particular must never be preceded by a defer - showModal() *is* the reply.
    if (action === "queue") return onQueueView(interaction);
    if (action === "volume") return openModal(interaction, volumeModal(getQueue(interaction.guild.id).volume));
    if (action === "add") return openModal(interaction, addModal());
    if (action === "m") return onModal(interaction, parts[2]);

    // Everything else is a transport control: ack now, work after.
    if (!(await ackUpdate(interaction))) return;

    // pause, resume, shuffle and loop are pure state changes - no yt-dlp, no voice work.
    // Running them outside the lock keeps them instant even while a skip is still resolving
    // a stream behind them, which is what made every button feel as slow as the slowest one.
    if (INSTANT.has(action)) return handle(interaction, action);

    return withLock(`music:${interaction.guild.id}`, () => handle(interaction, action));
  },
};

// Controls that never touch the network, so they never need to wait their turn.
const INSTANT = new Set(["pause", "shuffle", "loop"]);

// ------------------------------------ CONTROLS ------------------------------------

async function handle(interaction, action) {
  const guildId = interaction.guild.id;
  const queue = getQueue(guildId);

  // Changing playback means being in the voice channel it's playing in.
  const listening = interaction.member?.voice?.channelId;
  if (queue.voiceChannelId && listening !== queue.voiceChannelId) {
    return answer(
      interaction,
      payload(ui.notice(`Join <#${queue.voiceChannelId}> to use the controls.`), {
        ephemeral: true,
      })
    );
  }

  // Audio work is started but not awaited here. Moving the queue along is instant - it's
  // opening the stream that takes seconds - and the panel only ever draws from the queue.
  // So the queue is advanced, the panel is drawn from the new state, and the stream catches
  // up on its own. Waiting for it first is what made a skip take five seconds to show.
  let audio = null;

  switch (action) {
    case "pause":
      player.pause(guildId);
      break;

    case "resume":
      // Resuming with nothing on the deck means starting the queue from the top.
      if (!queue.current && queue.tracks.length) {
        queue.next();
        audio = player.play(guildId);
      } else {
        player.resume(guildId);
      }
      break;

    case "skip":
      audio = player.skip(guildId);
      break;

    case "previous":
      audio = player.previous(guildId);
      break;

    case "shuffle":
      queue.shuffle();
      break;

    case "loop":
      queue.cycleLoop();
      break;

    case "stop":
      player.stop(guildId);
      unwatch(guildId);
      break;

    default:
      return; // already acknowledged, nothing to change
  }

  // A failure here has already changed the queue, so the panel above is still right about
  // what's on the deck; the error goes to the log and the next tick repaints either way.
  if (audio) {
    audio
      .then(() => repaint(guildId))
      .catch((error) => console.error(`"${action}" failed:`, error.message));
  }

  // The click came from the panel message itself, so editing the reply repaints it. The
  // text and the buttons go first - they're built in well under a millisecond - and the
  // card follows as a second edit, so the press registers without waiting on the image.
  await answer(interaction, { ...panelWith(queue, null), attachments: [] });

  if (!queue.current) return;

  // Off the critical path: canvas work is synchronous, so awaiting it here would hold the
  // handler open for the whole render even though the panel is already on screen.
  setImmediate(() => {
    drawCard(queue)
      .then((card) => answer(interaction, { ...panelWith(queue, card), attachments: [] }))
      .catch((error) => console.error("Attaching the card failed:", error.message));
  });
}

// ------------------------------------ QUEUE VIEW ------------------------------------

async function onQueueView(interaction) {
  const queue = getQueue(interaction.guild.id);
  return answer(interaction, payload(renderQueuePage(queue, 0), { ephemeral: true }));
}

// ------------------------------------ MODALS ------------------------------------

// showModal() is itself the acknowledgement, so it has to be the first thing sent. It also
// has the same 3s budget, which is why nothing slow may run before it.
async function openModal(interaction, modal) {
  try {
    await interaction.showModal(modal);
  } catch (error) {
    console.error("Opening a panel modal failed:", error.message);
  }
}

function onModal(interaction, which) {
  if (which === "volume") return onVolumeSubmit(interaction);
  if (which === "add") return onAddSubmit(interaction);
  return ackUpdate(interaction);
}

async function onVolumeSubmit(interaction) {
  const typed = interaction.fields.getTextInputValue("volume").trim();
  const value = parseInt(typed, 10);

  if (Number.isNaN(value)) {
    return answer(
      interaction,
      payload(ui.notice(`**${typed}** isn't a number. Try something between 0 and 200.`), {
        ephemeral: true,
      })
    );
  }

  // The modal was opened from the panel, so acknowledging it repaints that same message.
  if (!(await ackUpdate(interaction))) return;

  player.setVolume(interaction.guild.id, value);
  repaint(interaction.guild.id);
}

// ------------------------------------ ADD ------------------------------------

// The Add button's modal, submitted. This is the panel's version of /play: it resolves the
// query, queues it, starts playback if nothing was on the deck, and announces what landed
// in the channel so the room sees every addition go by - the panel itself only ever shows
// the first few waiting tracks.
//
// The announcement is a normal channel message rather than a reply, so it survives the
// panel being repainted and reads as a running log of what people added.
async function onAddSubmit(interaction) {
  const query = interaction.fields.getTextInputValue("query").trim();

  // Resolving runs yt-dlp, far past the 3s window, so the thinking state goes out first.
  // Ephemeral: the public word about it is the channel announcement below.
  if (!(await ackReply(interaction, { ephemeral: true }))) return;

  const voiceChannel = interaction.member?.voice?.channel;
  if (!voiceChannel) {
    return answer(interaction, payload(ui.notice("Join a voice channel first, then add something.")));
  }

  const guildId = interaction.guild.id;
  const queue = getQueue(guildId);

  // Someone in another channel adding to a running queue would be queueing into a room
  // they can't hear. Checked before the button is greyed out, so a refusal leaves the panel
  // exactly as it was.
  if (queue.voiceChannelId && voiceChannel.id !== queue.voiceChannelId) {
    return answer(
      interaction,
      payload(ui.notice(`I'm playing in <#${queue.voiceChannelId}> - join that one to add tracks.`))
    );
  }

  // Grey the button out for the length of the lookup, and put it back whatever happens -
  // an early return on a failed search would otherwise leave a dead button on the panel.
  await setBusy(interaction.client, queue, true);
  try {
    await addTracks(interaction, { query, guildId, queue, voiceChannel });
  } finally {
    await setBusy(interaction.client, queue, false);
  }
}

async function addTracks(interaction, { query, guildId, queue, voiceChannel }) {
  let tracks;
  try {
    tracks = await resolveQuery(query, interaction.user.id);
  } catch (error) {
    console.error("Resolving from the panel failed:", error.message);
    return answer(interaction, payload(ui.notice(`I couldn't find anything for **${escape(query)}**.`)));
  }

  if (!tracks.length) {
    return answer(interaction, payload(ui.notice(`Nothing came back for **${escape(query)}**.`)));
  }

  // Queueing and starting are serialised with every other playback change, so two people
  // adding at the same moment can't both decide the queue was idle.
  await withLock(`music:${guildId}`, async () => {
    const wasIdle = !queue.current;
    queue.add(tracks);

    try {
      if (!player.isConnected(guildId)) await player.connect(voiceChannel);
      if (wasIdle) {
        queue.next();
        await player.play(guildId);
      }
    } catch (error) {
      console.error("Starting a panel-added track failed:", error.message);

      // Nothing started, so the tracks that were just added would sit in the queue as
      // silence nobody asked for. Take them back out and leave the queue as we found it.
      for (const track of tracks) {
        const at = queue.tracks.indexOf(track);
        if (at !== -1) queue.tracks.splice(at, 1);
      }
      if (wasIdle && tracks.includes(queue.current)) queue.current = null;

      return answer(interaction, payload(ui.notice("I couldn't start that one. Try another link.")));
    }

    // announce() reposts the panel, which is a full render already - so no repaint() here.
    await announce(interaction, queue, tracks);
    await answer(interaction, payload(ui.notice(`${emoji("queue")} Added to the queue.`)));
  });
}

// ------------------------------------ BUSY STATE ------------------------------------

// Grey the Add button out, or put it back. Only the components are edited: the card is left
// alone, so this costs one small API call rather than a re-render and a re-upload of the
// image. That matters because it runs twice around every add.
//
// It is deliberately quiet about failures - it's feedback on a button, and the panel gets
// redrawn properly at the end of the add either way.
async function setBusy(client, queue, busy) {
  if (!queue.messageId || !queue.channelId) return;

  const view = await renderPanel(queue, { busy });

  const channel = await client.channels.fetch(queue.channelId).catch(() => null);
  const message = await channel?.messages.fetch(queue.messageId).catch(() => null);

  await message?.edit({ components: view.components }).catch(() => {});
}

// Post what was just added into the channel the panel lives in, then make sure the panel is
// still the last thing in it: a panel buried above the announcements is a panel nobody can
// press, so it gets reposted below.
async function announce(interaction, queue, added) {
  const channelId = queue.channelId ?? interaction.channelId;
  const channel = await interaction.client.channels.fetch(channelId).catch(() => null);
  if (!channel) return;

  const first = added[0];
  const waiting = queue.tracks.length;

  const notice =
    added.length === 1
      ? ui.notice(
          `${emoji("queue")} <@${interaction.user.id}> added **${escape(first.title)}** - *${escape(first.artist)}*`,
          waiting
            ? `-# Position ${waiting} - starts in about ${formatLong(queue.totalRemaining() - (first.duration || 0))}`
            : `-# Playing now.`
        )
      : ui.notice(
          `${emoji("queue")} <@${interaction.user.id}> added **${added.length} tracks**`,
          `-# ${waiting} waiting - ${formatLong(queue.totalRemaining())} of music`
        );

  await channel.send(payload(notice)).catch(() => {});

  await movePanel(channel, queue, interaction.guild.id);
}

// Repost the panel at the bottom of the channel and retire the old one. Only the newest
// panel is watched, so the repaint ticker follows the message people can actually see.
async function movePanel(channel, queue, guildId) {
  const previousId = queue.messageId;

  const message = await sendPanel(queue, (view) => channel.send(view)).catch(() => null);
  if (!message) return;

  queue.messageId = message.id;
  queue.channelId = message.channelId;
  watch(guildId);

  if (previousId && previousId !== message.id) {
    await channel.messages.delete(previousId).catch(() => {});
  }
}
