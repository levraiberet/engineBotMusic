import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

// Where ffmpeg is, if it is anywhere.
//
// Only seeking needs it: normal playback streams Opus straight through and never decodes.
// So rather than making it a hard dependency, it's looked up once and the one command that
// needs it says so plainly when it isn't there.
//
// Install it either way and seeking lights up on the next boot:
//   npm install ffmpeg-static      (a bundled binary, nothing else to do)
//   winget install Gyan.FFmpeg     (system-wide, needs to land on PATH)

const require = createRequire(import.meta.url);

// ------------------------------------ LOOKUP ------------------------------------

function locate() {
  // A bundled binary wins: it's pinned to the project and always the right build.
  for (const pkg of ["ffmpeg-static", "@ffmpeg-installer/ffmpeg"]) {
    try {
      const found = require(pkg);
      const path = typeof found === "string" ? found : found?.path;
      if (path && works(path)) return path;
    } catch {
      // not installed, try the next one
    }
  }

  // Otherwise whatever is on PATH.
  return works("ffmpeg") ? "ffmpeg" : null;
}

// Actually run it: a path that exists but won't execute is worse than no path at all,
// because the failure would only surface as a silent stream of nothing.
function works(path) {
  try {
    return spawnSync(path, ["-version"], { stdio: "ignore", timeout: 5_000 }).status === 0;
  } catch {
    return false;
  }
}

// Resolved once at first use, then remembered.
let cached;

export function ffmpegPath() {
  if (cached === undefined) cached = locate();
  return cached;
}

export function hasFfmpeg() {
  return ffmpegPath() !== null;
}
