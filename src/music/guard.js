import { ui } from "../core/ui.js";
import { peekQueue } from "./queue.js";
import { isConnected } from "./player.js";

// The checks the remaining music commands repeat: is something playing, and is the caller
// in the voice channel it's playing in.
//
// Each one returns null when the command may go ahead, or a string to show the caller.
// guarded() below runs them in order and replies with the first objection, so a command
// reads as its intent rather than as a stack of early returns.

// ------------------------------------ CHECKS ------------------------------------

// Something has to be on the deck.
export function requirePlaying(ctx) {
  const queue = peekQueue(ctx.guild.id);
  if (!queue?.current) return "Nothing is playing right now. Start something with `/play`.";
  return null;
}

// The caller has to be in the voice channel the music is in. Nobody in a channel yet means
// anyone may act: this is the /play case, before the bot has joined.
export function requireSameChannel(ctx) {
  const queue = peekQueue(ctx.guild.id);
  const listening = ctx.member?.voice?.channelId;

  if (!listening) return "Join a voice channel first, then ask again.";

  if (isConnected(ctx.guild.id) && queue?.voiceChannelId && listening !== queue.voiceChannelId) {
    return `I'm playing in <#${queue.voiceChannelId}> - join that one to use the controls.`;
  }
  return null;
}

// ------------------------------------ RUN ------------------------------------

// Run a music command behind its guards. `checks` are the functions above; the first one
// that objects sends its message privately and the body never runs.
//
// The body gets the live queue, so a command reads as one line of intent.
export function guarded(checks, body) {
  return async (ctx) => {
    for (const check of checks) {
      const problem = check(ctx);
      if (problem) return ctx.reply(ui.notice(problem), { ephemeral: true });
    }
    return body(ctx, peekQueue(ctx.guild.id));
  };
}
