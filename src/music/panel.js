import { MessageFlags } from "discord.js";

import { ui, Accent } from "../core/ui.js";
import { emoji } from "./emojis.js";
import { cardAttachment, cardAlt, formatTime, formatLong } from "./card.js";
import { Loop } from "./queue.js";

// The player panel: the generated "now playing" card, the waiting list, and the controls.
//
// The card carries the visual weight - cover art, title, artist, progress, volume, repeat
// mode, position - so the text around it only has to cover what an image can't: the
// clickable list of what comes next.
//
// Everything routes under "mp:" and is handled by components/musicPanel.js.

// How many waiting tracks to list before collapsing the rest into a counter.
const SHOWN = 5;

// ------------------------------------ PANEL ------------------------------------

// Build the whole panel: draws the card, then wraps it in the container.
//
// `busy` greys the Add button out and renames it while a query is being resolved: yt-dlp
// takes seconds, and a button that looks idle the whole time invites a second click.
export async function renderPanel(queue, { busy = false } = {}) {
  if (!queue.current) return renderIdle(queue, { busy });
  return panelWith(queue, await drawCard(queue), { busy });
}

// The card on its own, so a caller can send the panel first and attach the image after.
export function drawCard(queue) {
  return cardAttachment(queue.current, {
    elapsed: queue.elapsed(),
    paused: queue.paused,
    volume: queue.volume,
    loop: queue.loop,
    position: queue.history.length + 1,
    total: queue.history.length + 1 + queue.tracks.length,
    remaining: queue.totalRemaining(),
  });
}

// The panel around a card. `card` may be null, which drops the image and leaves the text
// and the controls - that's the version sent first, before the picture is ready.
//
// Everything below the image is cheap to build; it's the 21 KB PNG that costs, both to
// render and to upload. Splitting them is what lets the buttons arrive without it.
export function panelWith(queue, card, { busy = false } = {}) {
  if (!queue.current) return renderIdle(queue, { busy });

  const track = queue.current;
  const elapsed = queue.elapsed();

  const container = ui.container(
    queue.paused ? Accent.muted : Accent.primary,

    // The card says who's playing, so the text above it only names the requester.
    card && ui.gallery({ url: card.url, alt: cardAlt(track, { elapsed, paused: queue.paused }) }),

    // Without the card, the text has to say what the picture would have.
    !card &&
      ui.text(
        `### ${emoji(queue.paused ? "pause" : "play")} ${escape(track.title)}`,
        `-# ${escape(track.artist)} - ${formatTime(elapsed)} / ${track.isLive ? "live" : formatTime(track.duration)}`
      ),

    ui.text(`-# ${emoji("artist")} Asked for by <@${track.requestedBy}> - [source](${track.url})`),

    ui.divider(),

    // The waiting list.
    ...renderQueue(queue),

    ui.divider(),

    // Transport, icon only: five buttons is a full row, and labels would crowd it.
    ui.row(
      ui.button("mp:previous", "", "secondary", emoji("previous")),
      queue.paused
        ? ui.button("mp:resume", "", "success", emoji("play"))
        : ui.button("mp:pause", "", "primary", emoji("pause")),
      ui.button("mp:skip", "", "secondary", emoji("skip")),
      ui.button("mp:stop", "", "danger", emoji("stop")),
      ui.button("mp:loop", "", loopStyle(queue.loop), emoji("loop"))
    ),

    ui.row(
      // Adding without leaving the panel. Labelled, because it's the one button here that
      // does something a person has to be told about.
      addButton(busy),
      ui.button("mp:shuffle", "Shuffle", "secondary", emoji("shuffle")).setDisabled(
        queue.tracks.length < 2
      ),
      ui.button("mp:queue", "Queue", "secondary", emoji("queue")),
      ui.button(
        "mp:volume",
        `${queue.volume}%`,
        "secondary",
        emoji(queue.volume === 0 ? "mute" : "volume")
      )
    )
  );

  return {
    components: [container],
    files: card ? [card.file] : [],
    flags: MessageFlags.IsComponentsV2,
  };
}

// ------------------------------------ QUEUE LIST ------------------------------------

// The waiting list, as container parts. Empty queue gets one quiet line instead.
function renderQueue(queue) {
  if (!queue.tracks.length) {
    return [ui.text(`-# ${emoji("queue")} Nothing else waiting - hit **Add** to queue something.`)];
  }

  const shown = queue.tracks.slice(0, SHOWN).map((track, index) => {
    const length = track.isLive ? "live" : formatTime(track.duration);
    return `\`${index + 1}.\` ${escape(track.title)} - *${escape(track.artist)}* \`${length}\``;
  });

  const hidden = queue.tracks.length - shown.length;

  return [
    ui.text(
      `${emoji("queue")} **Up next** - ${queue.tracks.length} track${queue.tracks.length > 1 ? "s" : ""}, ${formatLong(queue.totalRemaining())} left`
    ),
    ui.text(...shown),
    hidden > 0 && ui.text(`-# and ${hidden} more`),
  ].filter(Boolean);
}

// ------------------------------------ IDLE ------------------------------------

// What the panel shows with nothing playing.
export function renderIdle(queue, { busy = false } = {}) {
  const container = ui.container(
    Accent.muted,
    ui.text(`### ${emoji("disc")} Nothing playing`),
    ui.text(`-# Hit **Add** with a link or a few words and it starts here.`),
    ui.divider(),
    ui.row(
      ui.button("mp:previous", "", "secondary", emoji("previous")).setDisabled(
        !queue?.history.length
      ),
      ui.button("mp:resume", "", "success", emoji("play")).setDisabled(!queue?.tracks.length),
      ui.button("mp:skip", "", "secondary", emoji("skip")).setDisabled(true),
      ui.button("mp:stop", "", "danger", emoji("stop")).setDisabled(true),
      ui.button("mp:loop", "", loopStyle(queue?.loop), emoji("loop"))
    ),
    // Adding is the only useful thing to do from an idle panel, so it gets its own row here
    // rather than being crowded in beside four disabled transport buttons.
    ui.row(addButton(busy, "Add a track"))
  );

  return { components: [container], files: [], flags: MessageFlags.IsComponentsV2 };
}

// ------------------------------------ QUEUE VIEW ------------------------------------

// The full list behind the Queue button, sent privately so a long queue doesn't flood
// the channel.
export function renderQueueList(queue) {
  if (!queue.current && !queue.tracks.length) {
    return ui.container(ui.text(`### ${emoji("queue")} The queue is empty`));
  }

  const lines = queue.tracks.map((track, index) => {
    const length = track.isLive ? "live" : formatTime(track.duration);
    return `\`${String(index + 1).padStart(2, " ")}.\` ${escape(track.title)} \`${length}\` -# <@${track.requestedBy}>`;
  });

  return ui.container(
    Accent.primary,
    ui.text(`### ${emoji("queue")} Queue`),
    queue.current &&
      ui.text(
        `${emoji("play")} **Now** ${escape(queue.current.title)}`,
        `-# ${escape(queue.current.artist)} - ${formatTime(queue.elapsed())} / ${queue.current.isLive ? "live" : formatTime(queue.current.duration)}`
      ),
    lines.length && ui.divider(),
    // 4000 characters is the text component's ceiling; cut before Discord does.
    lines.length && ui.text(...capped(lines)),
    ui.divider(),
    ui.text(
      `-# ${queue.tracks.length} waiting - ${formatLong(queue.totalRemaining())} left - volume ${queue.volume}%`
    )
  );
}

// Take lines until they'd overflow one text component.
function capped(lines) {
  const kept = [];
  let size = 0;

  for (const line of lines) {
    if (size + line.length > 3800) {
      kept.push(`-# and ${lines.length - kept.length} more`);
      break;
    }
    kept.push(line);
    size += line.length + 1;
  }
  return kept;
}

// ------------------------------------ MODALS ------------------------------------

export function volumeModal(current) {
  return ui.modal(
    "mp:m:volume",
    "Volume",
    ui.input("volume", "Volume, 0 to 200", { value: String(current), max: 3 })
  );
}

// What the Add button opens. A modal rather than a select menu because a link is something
// you paste, and the search results wouldn't fit in a customId anyway.
export function addModal() {
  return ui.modal(
    "mp:m:add",
    "Add to the queue",
    ui.input("query", "A link, or what to search for", {
      placeholder: "daft punk - one more time",
      max: 300,
    })
  );
}

// ------------------------------------ SHARED ------------------------------------

// Loop off is a plain button; either repeat mode lights it up.
function loopStyle(loop) {
  return !loop || loop === Loop.Off ? "secondary" : "success";
}

// The Add button, greyed out while a query is being resolved. Discord has no spinner, so a
// disabled button with a changed label is the whole of the feedback available here - and
// without it, a lookup that takes five seconds looks like a button that did nothing.
function addButton(busy, label = "Add") {
  return busy
    ? ui.button("mp:add", "Adding...", "secondary", emoji("queue")).setDisabled(true)
    : ui.button("mp:add", label, "success", emoji("music"));
}

// Track titles are user content: neutralise the markdown so a title can't restyle the panel.
export function escape(text) {
  return String(text ?? "")
    .replace(/([*_`~|\\<>@#:])/g, "\\$1")
    .slice(0, 150);
}
