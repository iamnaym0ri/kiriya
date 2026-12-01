// One live connection for play together (Ably, channel "kiriya-josh-duo"), shared by whatever is
// open (the section's list, a game). The server says "something changed" there after every move;
// phones can also pass quick, unsaved signals to each other (a finger hovering, a stroke being drawn).
// Without Ably (local dev, or a dropped connection) callers fall back to polling.
import { api } from "../../../lib/api.js";

const CHANNEL = "kiriya-josh-duo";
const listeners = new Set();
const statusListeners = new Set();
let client = null;
let channel = null;
let users = 0;
let connected = false;
let closeTimer = 0;

function setConnected(value) {
  if (connected === value) return;
  connected = value;
  statusListeners.forEach((listener) => listener(value));
}

function open() {
  clearTimeout(closeTimer);
  if (client) return;
  client = "opening";
  import("@ably/pubsub-device")
    .then(({ createClient }) => {
      if (users === 0) {
        client = null;
        return;
      }
      client = createClient({
        authCallback: (_params, done) => api("/me/chat/realtime").then((token) => done(null, token), (error) => done(error?.message ?? "auth", null)),
        echoMessages: false,
      });
      channel = client.channels.get(CHANNEL);
      channel.subscribe((message) => listeners.forEach((listener) => listener(message.name, message.data, message.clientId))).catch(() => {});
      client.connection.on("connected", () => setConnected(true));
      client.connection.on(["disconnected", "suspended", "failed", "closed"], () => setConnected(false));
    })
    .catch(() => {
      client = null;
    });
}

function closeSoon() {
  clearTimeout(closeTimer);
  // A game opening from the list a moment later keeps the same connection.
  closeTimer = setTimeout(() => {
    if (users > 0 || !client || client === "opening") return;
    client.close();
    client = null;
    channel = null;
    setConnected(false);
  }, 4000);
}

/** Listens on the live channel until the returned function is called. `onStatus(connected)` follows the connection. */
export function joinDuoLive({ onEvent, onStatus }) {
  users += 1;
  listeners.add(onEvent);
  if (onStatus) {
    statusListeners.add(onStatus);
    onStatus(connected);
  }
  open();
  return () => {
    users -= 1;
    listeners.delete(onEvent);
    if (onStatus) statusListeners.delete(onStatus);
    if (users <= 0) {
      users = 0;
      closeSoon();
    }
  };
}

/** A quick signal to the other phone (not saved; dropped quietly without a live connection). */
export function sendDuoLive(name, data) {
  if (!connected || !channel) return false;
  channel.publish(name, data).catch(() => {});
  return true;
}
