// shared/appBundleSignature.js for src/lib/appUpdates.js under test: the real code, trusting the
// test's own key (globalThis.__appUpdates.keys) instead of the one in the app.
import * as real from "../../shared/appBundleSignature.js";

export * from "../../shared/appBundleSignature.js";
export const verifyBundle = (latest, record, options = {}) => real.verifyBundle(latest, record, { ...options, keys: globalThis.__appUpdates?.keys ?? [] });
