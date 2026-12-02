import { fileURLToPath } from "node:url";
import { createServer } from "vite";

export async function loadWebModules(...urls) {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { middlewareMode: true, ws: false, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    return await Promise.all(urls.map((url) => server.ssrLoadModule(fileURLToPath(url))));
  } finally {
    await server.close();
  }
}
