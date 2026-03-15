import http from "node:http";
import fs from "node:fs";
import path from "node:path";

import { getDatabase } from "../db/client.js";
import { ScoutRepository } from "../db/repositories/scout-repository.js";
import { getUiDirectory } from "../core/config/paths.js";

function sendJson(response: http.ServerResponse, payload: unknown, statusCode = 200): void {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload, null, 2));
}

export async function startServer(dbPath: string | null, requestedPort?: number | null): Promise<{ server: http.Server; port: number }> {
  const db = getDatabase(dbPath);
  const repository = new ScoutRepository(db);
  const uiPath = path.join(getUiDirectory(), "index.html");

  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    if (url.pathname === "/api/summary") {
      sendJson(response, repository.getSummary());
      return;
    }
    if (url.pathname === "/api/overview") {
      sendJson(response, repository.getOverview());
      return;
    }
    if (url.pathname === "/api/accounts") {
      sendJson(response, repository.listAccounts());
      return;
    }
    if (url.pathname === "/api/feed") {
      sendJson(response, repository.listPosts());
      return;
    }
    if (url.pathname === "/api/patterns") {
      sendJson(response, repository.getPatternExplorer());
      return;
    }
    if (url.pathname === "/api/outliers") {
      sendJson(response, repository.getOutlierExplorer());
      return;
    }
    if (url.pathname === "/api/posts") {
      sendJson(response, repository.listPosts());
      return;
    }
    if (url.pathname.startsWith("/api/posts/")) {
      const shortcode = decodeURIComponent(url.pathname.replace("/api/posts/", ""));
      const detail = repository.getPostDetail(shortcode);
      if (!detail) {
        sendJson(response, { error: "Not found" }, 404);
        return;
      }
      sendJson(response, detail);
      return;
    }

    if (!fs.existsSync(uiPath)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("UI not built yet.");
      return;
    }

    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(fs.readFileSync(uiPath, "utf8"));
  });

  const port = await new Promise<number>((resolve, reject) => {
    const candidate = requestedPort ?? 0;
    server.once("error", reject);
    server.listen(candidate, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Unable to determine server port"));
        return;
      }
      resolve(address.port);
    });
  });

  return { server, port };
}
