// Where /search parks its results between the search and the pick.
//
// A custom id is capped at 100 characters, which is nowhere near enough for ten tracks, so
// the id carries a short ticket and the results wait here. Tickets expire: a picker left
// open for an hour would otherwise pin its results in memory forever.

const TTL = 10 * 60 * 1000; // 10 minutes, well past how long anyone stares at a list

const results = new Map(); // ticket -> { guildId, userId, tracks, at }

let counter = 0;

// ------------------------------------ WRITE ------------------------------------

// Park a result set and hand back the ticket to put in the custom id.
export function remember(guildId, userId, tracks) {
  sweep();

  const ticket = `${Date.now().toString(36)}${(counter++).toString(36)}`;
  results.set(ticket, { guildId, userId, tracks, at: Date.now() });
  return ticket;
}

// ------------------------------------ READ ------------------------------------

// The tracks behind a ticket, or null when it expired or belongs to someone else.
//
// The user check is what stops a passer-by from driving someone else's picker: the message
// is public, so the id alone is not proof of who opened it.
export function recall(ticket, guildId, userId) {
  const entry = results.get(ticket);
  if (!entry) return null;

  if (Date.now() - entry.at > TTL) {
    results.delete(ticket);
    return null;
  }

  if (entry.guildId !== guildId || entry.userId !== userId) return null;
  return entry.tracks;
}

export function forget(ticket) {
  results.delete(ticket);
}

// ------------------------------------ SWEEP ------------------------------------

// Drop what has expired. Called on write rather than on a timer: no traffic, no work.
function sweep() {
  const cutoff = Date.now() - TTL;
  for (const [ticket, entry] of results) {
    if (entry.at < cutoff) results.delete(ticket);
  }
}
