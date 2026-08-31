import { createEmojiModule } from "@beret.27/discord-app-emojis";

// The button emojis, resolved once at boot from the bot's application emojis.
//
// getemoji(name) returns the "<:name:id>" mention for an emoji uploaded to the app. If the
// name isn't there, the module hands back the `default` instead, so every entry below
// carries a Unicode twin: drop matching images in ./emojis and the buttons upgrade
// themselves, ship nothing and they still render.

// name on the application  ->  the Unicode to fall back on
const WANTED = {
  play: "▶️",
  pause: "⏸️",
  skip: "⏭️",
  previous: "⏮️",
  stop: "⏹️",
  shuffle: "🔀",
  loop: "🔁",
  queue: "📜",
  volume: "🔊",
  mute: "🔇",
  music: "🎵",
  artist: "🎤",
  disc: "💿",
  live: "🔴",
};

// Filled by load(); until then every lookup answers with the Unicode fallback.
let resolved = { ...WANTED };

// ------------------------------------ LOAD ------------------------------------

// Called once from the ready event, with the logged-in client.
export async function loadEmojis(client) {
  try {
    const emojis = await createEmojiModule({ client, emojiDir: "./emojis" }).init();

    // One lookup per button. `update: true` uploads ./emojis/<name>.png when it exists,
    // which is what makes a fresh bot self-install its own emoji set on first boot.
    const found = await Promise.all(
      Object.entries(WANTED).map(async ([name, fallback]) => [
        name,
        await emojis.getemoji(name, { update: true, default: fallback }),
      ])
    );

    resolved = Object.fromEntries(found);

    const custom = found.filter(([name, value]) => value !== WANTED[name]).length;
    console.log(`Emojis ready: ${custom}/${found.length} from the application, the rest Unicode.`);
  } catch (error) {
    // A bad token scope or a network hiccup shouldn't stop the bot: the Unicode set works.
    console.warn("Application emojis unavailable, using the Unicode set:", error.message);
  }
}

// ------------------------------------ READ ------------------------------------

// The emoji for a button, always a string discord.js can accept.
export function emoji(name) {
  return resolved[name] || WANTED[name] || "▫️";
}
