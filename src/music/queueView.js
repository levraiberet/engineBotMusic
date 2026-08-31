import { ui, Accent } from "../core/ui.js";
import { emoji } from "./emojis.js";
import { escape } from "./panel.js";
import { formatTime, formatLong } from "./card.js";

// The paged queue view behind /queue and the panel's Queue button.
//
// Ids live under "q:", carrying the page in the id itself ("q:page:2"). That keeps the
// view stateless: no per-user session to expire, and a page button still works after a
// restart because everything it needs is in the click.

export const PER_PAGE = 10;

// ------------------------------------ VIEW ------------------------------------

export function renderQueuePage(queue, page = 0) {
  const tracks = queue?.tracks ?? [];
  const pages = Math.max(1, Math.ceil(tracks.length / PER_PAGE));
  const current = Math.max(0, Math.min(page, pages - 1));

  if (!queue?.current && !tracks.length) {
    return ui.container(
      Accent.muted,
      ui.text(`### ${emoji("queue")} The queue is empty`),
      ui.text("-# Add something with `/play`.")
    );
  }

  const start = current * PER_PAGE;
  const slice = tracks.slice(start, start + PER_PAGE);

  const lines = slice.map((track, index) => {
    const position = String(start + index + 1).padStart(2, " ");
    const length = track.isLive ? "live" : formatTime(track.duration);
    return `\`${position}.\` **${escape(track.title)}**\n-# ${escape(track.artist)} \`${length}\` - <@${track.requestedBy}>`;
  });

  return ui.container(
    Accent.primary,

    ui.text(`### ${emoji("queue")} Queue`),

    // What's on the deck, above the list of what follows it.
    queue.current &&
      ui.text(
        `${emoji(queue.paused ? "pause" : "play")} **${escape(queue.current.title)}**`,
        `-# ${escape(queue.current.artist)} - ${formatTime(queue.elapsed())} / ${queue.current.isLive ? "live" : formatTime(queue.current.duration)}`
      ),

    tracks.length > 0 && ui.divider(),
    tracks.length > 0 ? ui.text(...lines) : ui.text("-# Nothing waiting after this one."),

    ui.divider(),

    ui.text(
      `-# ${tracks.length} waiting - ${formatLong(queue.totalRemaining())} left - volume ${queue.volume}% - page ${current + 1}/${pages}`
    ),

    // Paging, only when there is more than one page to walk. There is no refresh button:
    // every action that changes the queue redraws this view already, so a button whose only
    // job is "draw the same thing again" was one more icon to decode for nothing.
    pages > 1 &&
      ui.row(
        ui.button(`q:page:${current - 1}`, "Previous", "secondary", emoji("previous")).setDisabled(
          current === 0
        ),
        ui.button(`q:page:${current + 1}`, "Next", "secondary", emoji("skip")).setDisabled(
          current >= pages - 1
        )
      ),

    // Jump straight to any track on this page, or drop it.
    slice.length > 0 &&
      ui.row(
        ui.select(
          `q:jump:${current}`,
          "Jump to a track...",
          slice.map((track, index) => ({
            label: plain(track.title, 100),
            value: String(start + index),
            description: plain(`${track.artist} - ${track.isLive ? "live" : formatTime(track.duration)}`, 100),
          }))
        )
      )
  );
}

// Select menu labels are plain text: Discord shows the backslashes from escape(), so the
// markdown characters are stripped instead of neutralised here.
function plain(text, max) {
  const value = String(text ?? "").replace(/[*_`~|\\<>]/g, "");
  return value.length > max ? `${value.slice(0, max - 3)}...` : value || "Unknown";
}
