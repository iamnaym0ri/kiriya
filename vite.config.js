import { execFileSync } from "node:child_process";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { versionFromTime } from "./shared/appVersion.js";

// In development the same Hono app that runs on Vercel answers /api/* inside the Vite server.
function devApi() {
  return {
    name: "kiriya-dev-api",
    apply: "serve",
    async configureServer(server) {
      const { getRequestListener } = await import("@hono/node-server");
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/") && req.url !== "/api") return next();
        try {
          const { default: app } = await server.ssrLoadModule("/server/app.js");
          await getRequestListener(app.fetch)(req, res);
        } catch (error) {
          server.ssrFixStacktrace(error);
          next(error);
        }
      });
    },
  };
}

// Every build gets a version the iPhone app compares against /app-bundle/latest.json
// (src/lib/appUpdates.js, scripts/build-app-bundle.mjs). Semver-shaped: 1.YYYYMMDD.HHMMSS (UTC) of
// the commit being built (its committer time), so Vercel and the iMac's signer build the same commit
// into the same files (signed updates: scripts/sign-app-bundle.mjs). Vercel builds from a git clone
// and names the commit in VERCEL_GIT_COMMIT_SHA. Without git it falls back to the build time; the
// signer then refuses unless told --trust-live-version, so phones just keep their version.
function commitVersion() {
  try {
    const rev = process.env.VERCEL_GIT_COMMIT_SHA || "HEAD";
    const out = execFileSync("git", ["show", "-s", "--format=%ct", rev], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const seconds = Number(out.trim());
    return Number.isSafeInteger(seconds) && seconds > 0 ? versionFromTime(seconds) : null;
  } catch {
    return null;
  }
}

function appBundleVersion() {
  let version;
  return {
    name: "kiriya-app-bundle-version",
    apply: "build",
    config() {
      version = process.env.KW_BUNDLE_VERSION || commitVersion();
      if (!version) {
        version = versionFromTime(Date.now() / 1000);
        console.warn(`[app-bundle] no git commit to take the version from; using the build time ${version}`);
      }
      return { define: { __APP_BUNDLE_VERSION__: JSON.stringify(version) } };
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "app-version.json", source: JSON.stringify({ version }) });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Server code reads process.env; give it .env / .env.local values in development too.
  Object.assign(process.env, {
    ...loadEnv(mode, process.cwd(), ""),
    ...process.env,
  });

  return {
    plugins: [
      react(),
      devApi(),
      appBundleVersion(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.js",
        registerType: "autoUpdate",
        injectRegister: false,
        manifestFilename: "manifest.webmanifest",
        manifest: {
          id: "/world",
          name: "kiriya ♡",
          short_name: "kiriya",
          description: "A little world made for Kiriya.",
          start_url: "/world",
          scope: "/",
          display: "standalone",
          orientation: "portrait",
          background_color: "#f2ebf7",
          theme_color: "#493653",
          icons: [
            { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
            {
              src: "/icons/maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        injectManifest: {
          globPatterns: ["**/*.{js,css,html,svg,png,webp,woff2,webmanifest}"],
          // The Japanese font slices load on demand; precaching hundreds of them would bloat the install.
          // Letter garden's word list (shared/duo/_words/lexicon.js, ~480 kB) loads only when that game opens.
          globIgnores: ["**/m-plus-rounded-1c-[0-9]*", "**/*.woff", "install/**", "stickers/**", "app-icons/**", "app-version.json", "**/lexicon-*.js"],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        },
        devOptions: { enabled: false },
      }),
    ],
    server: { port: 5173 },
    // Pre-bundle libraries that are only imported lazily, so the dev server doesn't have to
    // re-optimise (and reload) the first time a section opens.
    optimizeDeps: {
      include: [
        "mixbox",
        "perfect-freehand",
        "@vercel/blob/client",
        "react-parallax-tilt",
        "typewriter-effect",
        "canvas-confetti",
        "simple-icons",
      ],
    },
  };
});
