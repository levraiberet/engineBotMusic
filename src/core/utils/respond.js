import { MessageFlags } from "discord.js";

// Answering an interaction without ever hitting "Unknown interaction" (10062).
//
// Discord gives 3 seconds to acknowledge a click, and closes the door for good after that.
// Anything that resolves a stream, calls yt-dlp or waits on the voice gateway is slower
// than that on a bad day, so the acknowledgement has to leave *first* and the real answer
// follow as an edit.
//
// ack() sends that first acknowledgement. answer() sends the payload afterwards, picking
// reply / editReply / followUp based on what the interaction has already had.

// ------------------------------------ ACK ------------------------------------

// Acknowledge a component click straight away, keeping the message as it is.
//
// Returns true when the interaction is still usable. A false means the 3s window closed
// before we got there and nothing more can be sent - callers should just stop.
export async function ackUpdate(interaction) {
  if (interaction.deferred || interaction.replied) return true;

  try {
    await interaction.deferUpdate();
    return true;
  } catch (error) {
    if (isDead(error)) return false;
    throw error;
  }
}

// Acknowledge with a "thinking" state, for handlers that will post their own reply.
export async function ackReply(interaction, { ephemeral = false } = {}) {
  if (interaction.deferred || interaction.replied) return true;

  try {
    await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : {});
    return true;
  } catch (error) {
    if (isDead(error)) return false;
    throw error;
  }
}

// ------------------------------------ ANSWER ------------------------------------

// Send a payload whatever state the interaction is in. Never throws on a dead interaction:
// by the time we get here the work is already done, and a lost reply is not worth a crash.
export async function answer(interaction, body) {
  try {
    if (interaction.deferred) return await interaction.editReply(body);
    if (interaction.replied) return await interaction.followUp(body);
    return await interaction.reply(body);
  } catch (error) {
    if (isDead(error)) return null;
    console.error("Answering the interaction failed:", error.message);
    return null;
  }
}

// ------------------------------------ SHARED ------------------------------------

// 10062 unknown interaction, 40060 already acknowledged, 10008 the message is gone.
const DEAD = new Set([10062, 40060, 10008]);

export function isDead(error) {
  return DEAD.has(error?.code);
}
