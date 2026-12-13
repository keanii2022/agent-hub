import { writeCurrentNote } from "./hall";
import { carryingChatLauncher } from "./talk-to-house";

// Run by the carrier when a hall reply ends (hall.ts), so hall/current.md
// holds the reply even when no phone is looking. Arguments: the hub's chats
// folder, Claude Code's folder, and the hub's folder.

const [chatsFolder, claudeHome, hubFolder] = process.argv.slice(2);
if (chatsFolder && claudeHome && hubFolder) {
  writeCurrentNote({ street: [], houses: [], chatsFolder, claudeHome, environment: {}, launch: carryingChatLauncher, now: new Date(), notifier: null }, { hubFolder });
}
