import { createHttpClient } from "@ably/pubsub-server";

// Live delivery for the chat through Ably (free tier). Only ids and tiny events pass through
// Ably; message text stays in our database. Without ABLY_API_KEY the chat falls back to polling.
// Ably's own packages since 2026-11 (its MAU pricing refuses the old `ably` one with error 40168,
// which left the chat silent until reopened): @ably/pubsub-server here, signing with the API key,
// and @ably/pubsub-device on the phones (src/lib/chat.js). The phones' tokens carry no server claim.
export const CHAT_CHANNEL = "kiriya-josh";
// Play together (docs/refactor/TOGETHER.md): its own channel, so a game's presence never reads as
// "online" in the chat. Moves are saved through the API; this only says "something changed".
export const DUO_CHANNEL = "kiriya-josh-duo";

export const ablyConfigured = () => Boolean(process.env.ABLY_API_KEY);
let rest = null;
const client = () => (rest ??= createHttpClient({ key: process.env.ABLY_API_KEY }));

/** A short-lived token for one person's phone: listen, publish typing, and show "online now". */
export function realtimeToken(role) {
  return client().auth.createTokenRequest({
    clientId: role,
    capability: { [CHAT_CHANNEL]: ["subscribe", "publish", "presence"], [DUO_CHANNEL]: ["subscribe", "publish", "presence"] },
    ttl: 60 * 60 * 1000,
  });
}

/** Never throws: a missed live event is caught up by the next fetch. */
export async function publish(name, data, channel = CHAT_CHANNEL) {
  if (!ablyConfigured()) return false;
  try {
    await client().channels.get(channel).publish(name, data);
    return true;
  } catch {
    return false;
  }
}
