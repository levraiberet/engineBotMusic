import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  getVoiceConnection,
  entersState,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  NoSubscriberBehavior,
  StreamType,
} from "@discordjs/voice";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";

import { getQueue, peekQueue, Loop } from "./queue.js";
import { streamUrl, warmStream, forgetStream } from "./resolve.js";
import { ffmpegPath, hasFfmpeg } from "./ffmpeg.js";

// The voice side: one connection and one audio player per server.
//
// Audio goes out end-to-end encrypted through DAVE, Discord's voice E2EE. @discordjs/voice
// turns it on by itself once @snazzah/davey is installed, so `daveEncryption: true` below
// is really just making the choice visible - and letting the connect log say whether the
// session actually negotiated it.

// guild id -> { connection, player, onIdle }
const rigs = new Map();

// Called after every track change so the panel can repaint. Set once, at startup.
let onChange = () => {};

export function onPlayerChange(handler) {
  onChange = handler;
}

// ------------------------------------ CONNECT ------------------------------------

// Join a voice channel and hand back its rig, reusing the one already there.
export async function connect(voiceChannel) {
  const guildId = voiceChannel.guild.id;
  const existing = rigs.get(guildId);

  // Already in the right channel: nothing to do.
  if (existing && getVoiceConnection(guildId)?.joinConfig.channelId === voiceChannel.id) {
    return existing;
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: true,
    // End-to-end encryption. Needs @snazzah/davey, which ships as a dependency here.
    daveEncryption: true,
  });

  const player =
    existing?.player ||
    createAudioPlayer({
      // Keep streaming to an empty channel rather than pausing: the panel's clock and the
      // audio would drift apart otherwise, and someone walking back in expects it live.
      behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });

  const rig = { connection, player };
  rigs.set(guildId, rig);

  connection.subscribe(player);
  if (!existing) bindPlayer(guildId, player);
  bindConnection(guildId, connection);

  // 20s: Discord occasionally takes its time, and failing early would drop the queue.
  await entersState(connection, VoiceConnectionStatus.Ready, 20_000);

  const queue = getQueue(guildId);
  queue.voiceChannelId = voiceChannel.id;

  console.log(
    `Voice ready in ${voiceChannel.guild.name} - DAVE ${connection.daveSession ? "on" : "off"}.`
  );
  return rig;
}

// ------------------------------------ EVENTS ------------------------------------

function bindPlayer(guildId, player) {
  // Idle means the track ran out on its own, so move the queue along. skip() and stop()
  // both set a guard first, because they idle the player deliberately.
  player.on(AudioPlayerStatus.Idle, () => {
    const rig = rigs.get(guildId);
    if (rig?.skipping) {
      rig.skipping = false;
      return;
    }
    advance(guildId).catch((error) => console.error("Advancing the queue failed:", error));
  });

  player.on("error", (error) => {
    console.error(`Audio error in ${guildId}:`, error.message);
    advance(guildId).catch(() => {});
  });
}

function bindConnection(guildId, connection) {
  // A disconnect is either a move to another channel (recoverable) or a real drop.
  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
      // It reconnected on its own.
    } catch {
      leave(guildId);
    }
  });

  connection.on("error", (error) => console.error(`Voice error in ${guildId}:`, error.message));
}

// ------------------------------------ PLAY ------------------------------------

// Start the track the queue currently points at. `from` seconds in starts mid-track, which
// is how seeking works: there is no way to move inside a stream already playing, so it is
// re-opened at the offset.
export async function play(guildId, { from = 0 } = {}) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || !queue.current) return;

  // Whatever was playing is about to be replaced; if it had an ffmpeg behind it, it has
  // no reader left and would sit there downloading for nothing.
  killFfmpeg(rig);

  const track = queue.current;
  const resource = await openStream(track, from);
  resource.volume?.setVolume(queue.volume / 100);

  rig.player.play(resource);

  queue.paused = false;
  // Backdate the clock by the offset, so elapsed() reports the position in the track
  // rather than the time spent streaming it.
  queue.startedAt = Date.now() - from * 1000;
  queue.pausedAt = 0;

  onChange(guildId);

  // Resolve what comes next while this one plays, so the skip button doesn't have to wait
  // on yt-dlp. Fire and forget: it only ever fills a cache.
  warmStream(queue.tracks[0]);
}

// Open the audio for a track, retrying once on a fresh URL. A cached link that has expired
// server-side fails the moment it's opened, and a silent retry is better than a dead track.
async function openStream(track, from) {
  try {
    const url = await streamUrl(track);
    return from > 0 ? await seekedResource(url, from) : await directResource(url);
  } catch {
    forgetStream(track);

    const url = await streamUrl(track);
    return from > 0 ? await seekedResource(url, from) : await directResource(url);
  }
}

// The straight path: fetch + Readable.fromWeb keeps the download inside Node instead of
// spawning ffmpeg for it; the audio is already Opus in a WebM container, which discord.js
// demuxes itself.
async function directResource(url) {
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`The stream refused to open (${response.status}).`);
  }

  return createAudioResource(Readable.fromWeb(response.body), {
    inputType: StreamType.WebmOpus,
    inlineVolume: true,
  });
}

// Seeking needs ffmpeg: `-ss` before `-i` makes it skip by keyframe without decoding what
// came before, which is why a seek lands fast even far into a long track.
async function seekedResource(url, seconds) {
  const ffmpeg = spawn(
    ffmpegPath(),
    [
      "-ss", String(seconds),
      "-i", url,
      "-analyzeduration", "0",
      "-loglevel", "0",
      // Opus in Ogg, which discord.js demuxes the same way as the WebM path above.
      "-acodec", "libopus",
      "-f", "opus",
      "-ar", "48000",
      "-ac", "2",
      "pipe:1",
    ],
    { stdio: ["ignore", "pipe", "ignore"] }
  );

  ffmpeg.on("error", (error) => console.error("ffmpeg failed while seeking:", error.message));

  const resource = createAudioResource(ffmpeg.stdout, {
    inputType: StreamType.OggOpus,
    inlineVolume: true,
  });

  // Hung on to so the next play() can kill it. ffmpeg keeps running as long as something
  // reads its pipe, and a seek that replaces a seek would otherwise leave it orphaned,
  // still downloading, until the process exits.
  resource.ffmpeg = ffmpeg;
  return resource;
}

// Kill the ffmpeg behind whatever is playing, if there is one.
function killFfmpeg(rig) {
  const running = rig?.player?.state?.resource?.ffmpeg;
  if (running && !running.killed) running.kill("SIGKILL");
}

// Move to the next track and play it, or stand down when the queue runs dry.
async function advance(guildId) {
  const queue = getQueue(guildId);

  // Track repeat keeps the same track; anything else pulls the next one.
  const track = queue.next();
  if (!track) {
    queue.current = null;
    queue.startedAt = 0;
    onChange(guildId);
    return;
  }

  await play(guildId);
}

// ------------------------------------ CONTROLS ------------------------------------

// Each control returns true when it changed something, so callers know to repaint.

export function pause(guildId) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || !queue.current || queue.paused) return false;

  rig.player.pause();
  queue.paused = true;
  queue.pausedAt = Date.now();
  return true;
}

export function resume(guildId) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || !queue.current || !queue.paused) return false;

  rig.player.unpause();
  // Push the start point forward by the paused stretch, so elapsed() stays truthful.
  queue.startedAt += Date.now() - queue.pausedAt;
  queue.pausedAt = 0;
  queue.paused = false;
  return true;
}

export async function skip(guildId) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || !queue.current) return false;

  // Track repeat would replay the same song forever, so a manual skip ignores it.
  const wasLooping = queue.loop === Loop.Track;
  if (wasLooping) queue.loop = Loop.Off;

  rig.skipping = true; // the idle this causes is ours, not the end of a track
  rig.player.stop(true);

  await advance(guildId);
  if (wasLooping) queue.loop = Loop.Track;
  return true;
}

export async function previous(guildId) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig) return false;

  // Past the first few seconds, "previous" restarts the track, like every music player.
  if (queue.elapsed() > 5 || !queue.history.length) {
    if (!queue.current) return false;
    rig.skipping = true;
    rig.player.stop(true);
    await play(guildId);
    return true;
  }

  queue.previous();
  rig.skipping = true;
  rig.player.stop(true);
  await play(guildId);
  return true;
}

// Jump straight to a waiting track, dropping everything before it. The skipped tracks go
// to history, so the previous button can still walk back over them.
export async function jump(guildId, index) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || index < 0 || index >= queue.tracks.length) return false;

  // Everything before the target is treated as played.
  const skipped = queue.tracks.splice(0, index);
  if (queue.current) skipped.unshift(queue.current);
  queue.history.unshift(...skipped.reverse());
  queue.history = queue.history.slice(0, 25);

  queue.current = queue.tracks.shift() || null;

  rig.skipping = true;
  rig.player.stop(true);
  await play(guildId);
  return true;
}

// Move the playhead. Needs ffmpeg; returns false when it isn't available so the command
// can explain rather than fail silently.
export async function seek(guildId, seconds) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);
  if (!rig || !queue.current || queue.current.isLive) return false;
  if (!hasFfmpeg()) return false;

  const target = Math.max(0, Math.min(seconds, queue.current.duration || 0));

  rig.skipping = true; // the idle from stopping is ours, not the end of the track
  rig.player.stop(true);
  await play(guildId, { from: target });
  return true;
}

export function canSeek() {
  return hasFfmpeg();
}

export function setVolume(guildId, volume) {
  const rig = rigs.get(guildId);
  const queue = getQueue(guildId);

  queue.volume = Math.max(0, Math.min(200, volume));
  rig?.player.state.resource?.volume?.setVolume(queue.volume / 100);
  return true;
}

// Stop everything and leave the channel, keeping the panel so it can show as idle.
export function stop(guildId) {
  const rig = rigs.get(guildId);
  if (rig) {
    rig.skipping = true;
    killFfmpeg(rig); // nothing follows this one, so it has to be killed here
    rig.player.stop(true);
  }
  peekQueue(guildId)?.reset();
  leave(guildId);
  return true;
}

export function leave(guildId) {
  // /leave calls this without going through stop(), so the kill has to happen here too.
  const rig = rigs.get(guildId);
  if (rig) {
    rig.skipping = true;
    killFfmpeg(rig);
    rig.player.stop(true);
  }

  const connection = getVoiceConnection(guildId);
  if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
    connection.destroy();
  }
  rigs.delete(guildId);
}

// ------------------------------------ READ ------------------------------------

export function isConnected(guildId) {
  return rigs.has(guildId);
}
