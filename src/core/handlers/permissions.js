import { PermissionFlagsBits } from "discord.js";
import { Permission } from "../command.js";

// Can this member run the command? Everyone passes; DMs refuse anything stricter.
export function isAllowed(command, member) {
  const needed = command.permission || Permission.Everyone;

  if (needed === Permission.Everyone) return true;
  if (!member) return false;

  return member.permissions.has(PermissionFlagsBits[needed]);
}
