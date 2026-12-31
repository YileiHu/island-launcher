// Run in the Island repo so Vite, PostCSS and Tailwind resolve the project's config.
import path from "node:path";
import { pathToFileURL } from "node:url";

process.on("disconnect", () => process.exit());
try {
  const { createServer } = await import(pathToFileURL(path.resolve("node_modules/vite/dist/node/index.js")));
  const vite = await createServer({
    mode: "showcase",
    cacheDir: "node_modules/.vite-showcase",
    server: { host: "127.0.0.1", port: 5174, strictPort: false, open: false },
    optimizeDeps: { entries: ["showcase.html"] },
  });
  await vite.listen();
  process.send({ port: vite.httpServer.address().port });
  // Leave time for cold imports and reloads. A connected HMR client keeps the preview alive.
  let lastSeen = Date.now();
  setInterval(() => {
    if (vite.ws.clients.size) lastSeen = Date.now();
    else if (Date.now() - lastSeen > 60_000) process.exit();
  }, 10_000);
} catch (error) {
  process.send({ error: error.message }, () => process.exit(1));
}
