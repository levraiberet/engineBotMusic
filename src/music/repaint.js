import { coalesce } from "../core/utils/flow.js";
import { peekQueue } from "./queue.js";
import { renderPanel, panelWith, drawCard } from "./panel.js";

// Keeps the panel in step with the music.
//
// The progress bar is a picture, so it only moves when the message is edited. A ticker
// repaints on a slow beat while something is playing, and every button press repaints at
// once. Both go through coalesce(), which is what keeps a burst of clicks from turning
// into a burst of edits Discord would rate-limit.

// How often the card advances on its own. Discord allows more, but a bar that steps every
// few seconds reads as smooth and leaves the edit budget free for actual clicks. Redrawing
// the card costs more than the old bare bar did, hence the slightly longer beat.
const TICK = 10_000;

// The shortest gap between two edits of the same panel, clicks included.
const WINDOW = 2_500;

let client = null;
let ticker = null;

export function startRepaint(discordClient) {
  client = discordClient;

  // One timer for every server: the tick walks the live queues rather than each queue
  // holding a timer of its own.
  ticker ??= setInterval(tick, TICK);
}

export function stopRepaint() {
  clearInterval(ticker);
  ticker = null;
}

// ------------------------------------ TICK ------------------------------------

const live = new Set(); // guild ids with a panel worth repainting

export function watch(guildId) {
  live.add(guildId);
}

export function unwatch(guildId) {
  live.delete(guildId);
}

function tick() {
  for (const guildId of live) {
    const queue = peekQueue(guildId);

    // Nothing playing, or paused: the bar isn't moving, so there's nothing to redraw.
    if (!queue?.current || queue.paused || !queue.messageId) continue;

    repaint(guildId);
  }
}

// ------------------------------------ TWO-STAGE SEND ------------------------------------

// Send the panel in two passes: the text and the controls go out at once, and the card
// follows as an edit when it's drawn.
//
// The card costs ~20ms of canvas plus a 21 KB upload; the rest of the panel costs well
// under a millisecond and no upload at all. Waiting for the image before showing anything
// meant the buttons - the part people actually came for - arrived last. Now they land
// first and the picture fills in behind them.
//
// `send` is whatever puts a payload on screen and hands back the message.
//
// Not every send path hands back something editable: an un-deferred interaction reply
// resolves to a callback response rather than a Message. When that happens the card is
// drawn and sent as one payload instead, which is the old behaviour and still correct -
// just without the head start.
export async function sendPanel(queue, send, { busy = false } = {}) {
  if (!queue.current) return send(panelWith(queue, null, { busy }));

  const message = await send(panelWith(queue, null, { busy }));

  if (typeof message?.edit !== "function") {
    // No handle on the message, so the card can't be attached later. Draw it now and
    // send it as a second message-shaped update through the same path.
    const card = await drawCard(queue).catch(() => null);
    if (card) await send({ ...panelWith(queue, card, { busy }), attachments: [] });
    return message;
  }

  // The card is drawn after the message is up, so nothing waits on it.
  //
  // setImmediate, not a bare call: canvas work is synchronous once it starts, so calling
  // drawCard() here would block this function for its whole ~20ms before returning. Handing
  // it to the next tick lets the caller carry on immediately.
  setImmediate(() => {
    drawCard(queue)
      .then((card) => message.edit({ ...panelWith(queue, card, { busy }), attachments: [] }))
      .catch((error) => console.error("Attaching the card failed:", error.message));
  });

  return message;
}

// ------------------------------------ REPAINT ------------------------------------

// Redraw a server's panel. Safe to call as often as you like: coalesce() thins it out.
export function repaint(guildId) {
  coalesce(`panel:${guildId}`, WINDOW, () => paint(guildId));
}

async function paint(guildId) {
  const queue = peekQueue(guildId);
  if (!client || !queue?.messageId || !queue.channelId) return;

  const channel = await client.channels.fetch(queue.channelId).catch(() => null);
  const message = await channel?.messages.fetch(queue.messageId).catch(() => null);

  if (!message) {
    // The panel was deleted; stop trying to edit a message that isn't there.
    queue.messageId = null;
    unwatch(guildId);
    return;
  }

  // One edit, card included - deliberately not the two-stage send used for a fresh panel.
  // A panel already on screen has its card up; blanking it to fill it back in a moment
  // later would make the image flicker on every tick, which is worse than the ~20ms saved.
  const view = await renderPanel(queue);

  // A repaint replaces the card image, so the old attachment has to go with it.
  await message.edit({ ...view, attachments: [] }).catch((error) => {
    console.error(`Repainting the panel for ${guildId} failed:`, error.message);
  });
}
