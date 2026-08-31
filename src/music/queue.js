// One queue per server: what's playing, what's waiting, and what was played before.
//
// This is plain state with no Discord in it. The voice side lives in player.js and reads
// from here; the UI reads from here too. Keeping it separate is what lets the panel
// repaint from any trigger without asking the voice connection anything.

// Repeat modes, in the order the loop button cycles through them.
export const Loop = {
  Off: "off",
  Track: "track",
  Queue: "queue",
};

const LOOP_ORDER = [Loop.Off, Loop.Track, Loop.Queue];

export class Queue {
  constructor(guildId) {
    this.guildId = guildId;

    this.current = null; // the track on air
    this.tracks = []; // waiting, next one first
    this.history = []; // played, most recent first, for the previous button

    this.loop = Loop.Off;
    this.volume = 100;
    this.paused = false;

    // Where the panel lives, so any change can repaint the same message.
    this.channelId = null;
    this.messageId = null;

    // Voice channel currently joined, and the playback clock (see player.js).
    this.voiceChannelId = null;
    this.startedAt = 0; // ms timestamp when the current track started
    this.pausedAt = 0; // ms timestamp of the pause, 0 while playing
  }

  // ------------------------------------ QUEUE ------------------------------------

  add(tracks) {
    this.tracks.push(...tracks);
  }

  // Put a track next instead of last.
  addNext(track) {
    this.tracks.unshift(track);
  }

  // Move to the next track and return it, honouring the loop mode.
  next() {
    if (this.current) {
      // Track repeat replays the same object; the queue never advances.
      if (this.loop === Loop.Track) return this.current;

      this.history.unshift(this.current);
      this.history = this.history.slice(0, 25); // the previous button never goes deeper

      // Queue repeat sends the finished track to the back, so the list cycles forever.
      if (this.loop === Loop.Queue) this.tracks.push(this.current);
    }

    this.current = this.tracks.shift() || null;
    return this.current;
  }

  // Step back to the last played track, pushing the current one back on top of the queue.
  previous() {
    const earlier = this.history.shift();
    if (!earlier) return null;

    if (this.current) this.tracks.unshift(this.current);
    this.current = earlier;
    return this.current;
  }

  // Drop a waiting track by its position (0-based). Returns the one removed.
  remove(index) {
    if (index < 0 || index >= this.tracks.length) return null;
    return this.tracks.splice(index, 1)[0];
  }

  // Move a waiting track to another position (both 0-based). Returns the track moved.
  move(from, to) {
    if (from < 0 || from >= this.tracks.length) return null;

    const target = Math.max(0, Math.min(to, this.tracks.length - 1));
    const [track] = this.tracks.splice(from, 1);
    this.tracks.splice(target, 0, track);
    return track;
  }

  // Fisher-Yates over the waiting list; the track on air keeps playing.
  shuffle() {
    for (let i = this.tracks.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.tracks[i], this.tracks[j]] = [this.tracks[j], this.tracks[i]];
    }
  }

  clear() {
    this.tracks = [];
  }

  // Back to an empty queue, keeping the panel location so it can be repainted as idle.
  reset() {
    this.current = null;
    this.tracks = [];
    this.history = [];
    this.paused = false;
    this.startedAt = 0;
    this.pausedAt = 0;
    this.voiceChannelId = null;
  }

  // ------------------------------------ LOOP ------------------------------------

  // Advance off -> track -> queue -> off, which is what the loop button does per click.
  cycleLoop() {
    const at = LOOP_ORDER.indexOf(this.loop);
    this.loop = LOOP_ORDER[(at + 1) % LOOP_ORDER.length];
    return this.loop;
  }

  // ------------------------------------ CLOCK ------------------------------------

  // Seconds into the current track. Pausing freezes it, resuming shifts the start point
  // forward by the time spent paused, so the number never jumps.
  elapsed() {
    if (!this.startedAt) return 0;
    const at = this.pausedAt || Date.now();
    return Math.max(0, Math.floor((at - this.startedAt) / 1000));
  }

  // Total waiting time, in seconds, including what's left of the current track.
  totalRemaining() {
    const rest = this.tracks.reduce((sum, track) => sum + (track.duration || 0), 0);
    const now = this.current ? Math.max(0, (this.current.duration || 0) - this.elapsed()) : 0;
    return rest + now;
  }
}

// ------------------------------------ REGISTRY ------------------------------------

// guild id -> Queue. One per server, made on first use.
const queues = new Map();

export function getQueue(guildId) {
  let queue = queues.get(guildId);
  if (!queue) {
    queue = new Queue(guildId);
    queues.set(guildId, queue);
  }
  return queue;
}

// Read without creating, for code paths that only care about live queues.
export function peekQueue(guildId) {
  return queues.get(guildId) || null;
}

export function dropQueue(guildId) {
  queues.delete(guildId);
}
