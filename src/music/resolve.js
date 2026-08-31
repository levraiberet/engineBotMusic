import ytdl from "youtube-dl-exec";

// Turns whatever someone typed into playable tracks.
//
// A query is either a link or words to search for. Either way yt-dlp does the lookup and
// hands back the metadata plus a direct audio URL, which is what the player streams.

// ------------------------------------ SHAPE ------------------------------------

// One entry from yt-dlp, trimmed down to what the UI and the player actually read.
function toTrack(info, requestedBy) {
  return {
    title: info.title || "Unknown title",
    // uploader is the channel; artist is set when the source knows the real one (music tracks).
    artist: info.artist || info.creator || info.uploader || "Unknown artist",
    // Seconds. Live streams report nothing, and the UI keys off duration === 0 for those.
    duration: Math.round(info.duration || 0),
    url: pageUrl(info),
    thumbnail: pickThumbnail(info),
    isLive: Boolean(info.is_live),
    requestedBy,
  };
}

// The page to link to, and what streamUrl() re-resolves from later.
//
// A flat search listing has no webpage_url and puts the bare video id in `url`, so that
// case is rebuilt into a real link; anything already absolute passes straight through.
function pageUrl(info) {
  const direct = info.webpage_url || info.original_url;
  if (direct) return direct;

  const value = info.url || info.id || "";
  if (/^https?:\/\//i.test(value)) return value;
  return value ? `https://www.youtube.com/watch?v=${value}` : null;
}

// Prefer the biggest still image; the list is ordered small to large by yt-dlp.
function pickThumbnail(info) {
  if (info.thumbnail) return info.thumbnail;

  const list = info.thumbnails || [];
  if (list.length) return list[list.length - 1].url;

  // Flat listings carry no thumbnails, but YouTube's art is at a predictable URL.
  return info.id ? `https://i.ytimg.com/vi/${info.id}/hqdefault.jpg` : null;
}

// ------------------------------------ SEARCH ------------------------------------

const IS_URL = /^https?:\/\//i;

// Resolve a query into tracks. A playlist link gives many, everything else gives one.
export async function resolveQuery(query, requestedBy) {
  const target = IS_URL.test(query) ? query : `ytsearch1:${query}`;

  const info = await ytdl(target, {
    dumpSingleJson: true,
    noWarnings: true,
    noPlaylist: !IS_URL.test(query),
    // Flat playlists come back without per-entry metadata, so ask for the full thing.
    playlistEnd: 50,
    // Some pages gate on a client; the android one answers without cookies.
    extractorArgs: "youtube:player_client=android,web",
  });

  // A search or a playlist arrives wrapped in `entries`; a single video does not.
  const entries = info.entries ? info.entries.filter(Boolean) : [info];
  return entries.map((entry) => toTrack(entry, requestedBy));
}

// Search and hand back several candidates for someone to pick from, rather than taking the
// first hit the way resolveQuery() does.
export async function searchQuery(query, requestedBy, limit = 10) {
  // A link isn't a search: resolve it and let the caller show the one result.
  if (IS_URL.test(query)) return resolveQuery(query, requestedBy);

  const info = await ytdl(`ytsearch${limit}:${query}`, {
    dumpSingleJson: true,
    noWarnings: true,
    // Flat listing: no per-entry page fetch, so ten results come back in about the time
    // one full lookup would take. The stream URL is resolved later at play time anyway.
    flatPlaylist: true,
    extractorArgs: "youtube:player_client=android,web",
  });

  const entries = (info.entries || []).filter(Boolean);
  return entries.map((entry) => toTrack(entry, requestedBy));
}

// ------------------------------------ STREAM ------------------------------------

// A yt-dlp lookup costs two to five seconds, and it used to run on every play() - so a
// skip, a previous, a seek and a replay of the same track each paid it again. That wait is
// what made the panel feel slow: the button had already been acknowledged, but the panel
// only repainted once yt-dlp came back.
//
// Resolved URLs are cached per track page, and expire before Discord's own do. Seeking or
// restarting a track now reuses the URL it already has, which is instant.
const streams = new Map(); // page url -> { url, at }
const STREAM_TTL = 60 * 60 * 1000; // an hour; YouTube's own links last several
const STREAM_CACHE_MAX = 80;

// The direct audio URL for a track. Resolved at play time rather than at queue time,
// because these URLs expire and a long queue would outlive them.
export async function streamUrl(track) {
  const cached = streams.get(track.url);
  if (cached && Date.now() - cached.at < STREAM_TTL) return cached.url;

  const url = await lookupStream(track);

  // Plain FIFO eviction, same as the cover cache.
  if (streams.size >= STREAM_CACHE_MAX) streams.delete(streams.keys().next().value);
  streams.set(track.url, { url, at: Date.now() });

  return url;
}

// Resolve the next track's URL while the current one is still playing, so pressing skip
// lands on a URL that is already in hand. Failures are ignored: the real play() will hit
// the same error and report it properly.
export function warmStream(track) {
  if (!track?.url) return;
  const cached = streams.get(track.url);
  if (cached && Date.now() - cached.at < STREAM_TTL) return;

  streamUrl(track).catch(() => {});
}

// Drop a track's cached URL, for when a stream turns out to be dead on arrival.
export function forgetStream(track) {
  if (track?.url) streams.delete(track.url);
}

async function lookupStream(track) {
  const info = await ytdl(track.url, {
    dumpSingleJson: true,
    noWarnings: true,
    noPlaylist: true,
    format: "bestaudio[acodec=opus]/bestaudio/best",
    extractorArgs: "youtube:player_client=android,web",
  });

  if (info.url) return info.url;

  // Without a top-level url, yt-dlp listed formats instead: take the best audio-only one.
  const audio = (info.formats || [])
    .filter((format) => format.acodec && format.acodec !== "none" && format.vcodec === "none")
    .sort((a, b) => (b.abr || 0) - (a.abr || 0))[0];

  if (!audio) throw new Error(`No audio stream found for "${track.title}".`);
  return audio.url;
}
