// The progress bar used to be its own image. It now lives inside the "now playing" card,
// drawn by card.js along with the cover art and the state strip.
//
// This file stays as the import everything already points at, so the time helpers keep
// their old home.

export { formatTime, formatLong } from "./card.js";
