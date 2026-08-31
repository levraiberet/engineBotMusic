import { ApplicationCommandOptionType, MessageFlags } from "discord.js";

import { CommandType, Permission } from "../../core/command.js";
import { ui, Accent } from "../../core/ui.js";
import { peekQueue } from "../../music/queue.js";
import { emoji } from "../../music/emojis.js";
import { escape } from "../../music/panel.js";

// /lyrics [query] - words for the current track, or for whatever is asked for.
//
// Backed by lyrics.ovh, which needs no key. It only knows artist + title, so a YouTube
// title full of "(Official Video)" has to be cleaned up before it will match anything.

const ENDPOINT = "https://api.lyrics.ovh/v1";

export default {
  type: CommandType.Both,
  name: "lyrics",
  aliases: ["ly", "words"],
  description: "Show the lyrics for a track.",
  permission: Permission.Everyone,

  options: [
    {
      name: "query",
      description: "Artist and title. Leave empty for what's playing.",
      type: ApplicationCommandOptionType.String,
      required: false,
    },
  ],

  async run(ctx) {
    const asked = ctx.options?.getString("query") ?? ctx.args?.join(" ");
    const queue = peekQueue(ctx.guild.id);

    // No query: take the track on air.
    const target = asked
      ? split(asked)
      : queue?.current
        ? { artist: clean(queue.current.artist), title: clean(queue.current.title) }
        : null;

    if (!target) {
      return ctx.reply(
        ui.notice("Nothing is playing - give me an artist and title, like `/lyrics daft punk one more time`."),
        { ephemeral: true }
      );
    }

    // A lyrics lookup is a network round trip, past the reply window on a slow day.
    await ctx.defer();

    const words = await fetchLyrics(target.artist, target.title);

    if (!words) {
      return ctx.reply(
        ui.notice(
          `No lyrics found for **${escape(target.title)}**${target.artist ? ` by *${escape(target.artist)}*` : ""}.`,
          "-# Try `/lyrics artist - title`; instrumentals and live sets usually aren't in there."
        )
      );
    }

    return ctx.reply({
      components: [
        ui.container(
          Accent.primary,
          ui.text(`### ${emoji("music")} ${escape(target.title)}`),
          target.artist && ui.text(`-# ${emoji("artist")} ${escape(target.artist)}`),
          ui.divider(),
          ...pages(words).map((page) => ui.text(page)),
          ui.divider(),
          ui.text("-# Lyrics from lyrics.ovh")
        ),
      ],
      flags: MessageFlags.IsComponentsV2,
    });
  },
};

// ------------------------------------ FETCH ------------------------------------

async function fetchLyrics(artist, title) {
  // Try artist + title, then the title alone: a YouTube uploader often isn't the artist.
  const attempts = artist ? [[artist, title], ["", title]] : [["", title]];

  for (const [who, what] of attempts) {
    try {
      const url = `${ENDPOINT}/${encodeURIComponent(who || what)}/${encodeURIComponent(what)}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);

      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);

      if (!response.ok) continue;

      const body = await response.json();
      const words = (body?.lyrics || "").trim();
      if (words) return words;
    } catch {
      // Timed out or the service is down; fall through to the next attempt.
    }
  }
  return null;
}

// ------------------------------------ TEXT ------------------------------------

// "artist - title" splits on the dash; anything else is treated as a title on its own.
function split(query) {
  const dash = query.split(/\s+-\s+/);
  if (dash.length >= 2) {
    return { artist: dash[0].trim(), title: dash.slice(1).join(" - ").trim() };
  }
  return { artist: "", title: query.trim() };
}

// Strip what video titles carry and lyrics databases don't know about.
function clean(text) {
  return String(text ?? "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "") // (Official Video), [HD]
    .replace(/\b(official|lyrics?|audio|video|hd|4k|mv|m\/v|full|album|version|remaster(ed)?)\b/gi, "")
    .replace(/\bfeat\.?\b.*$/i, "") // feat. someone
    .replace(/[|·]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Text components cap at 4000 characters; long lyrics are split across several.
function pages(words) {
  const capped = words.slice(0, 11_000); // three components is enough for any song
  const out = [];

  for (const paragraph of capped.split(/\n{2,}/)) {
    const block = paragraph.trim();
    if (!block) continue;

    // Start a new component when this paragraph would overflow the current one.
    if (!out.length || out[out.length - 1].length + block.length + 2 > 3800) {
      out.push(block);
    } else {
      out[out.length - 1] += `\n\n${block}`;
    }
  }

  if (words.length > 11_000) out.push("-# ...cut short, the rest is too long to post.");
  return out.length ? out : [words.slice(0, 3800)];
}
