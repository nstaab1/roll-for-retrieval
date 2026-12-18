// What the compare, search, cleaning and ask views share: the ports they serve
// on, the page built from a template and its data, and the server.
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";

// The port the compare, search and cleaning views share, so only one of them
// runs at a time. devcontainer.json opens a browser when any of them does.
export const viewPort = 4173;

// The ask view's own port, so it can stay open beside a compare, search or
// cleaning view. devcontainer.json opens a browser on it too.
export const askViewPort = 4174;

// The page: `template` with `data` in place of its DATA comment. `<` is
// escaped so no transcript, chunk or question can close the data's script tag.
export function viewPage(template: string, data: unknown): string {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return readFileSync(template, "utf8").replace("/*DATA*/", () => json);
}

// What one view's server needs beyond its page.
export interface ViewServer {
  // Which view most likely holds the port when it's busy, such as "ask view".
  views: string;
  // What a POST to /ask answers, given the JSON the page sent. Only the ask
  // view takes one.
  ask?: (body: unknown) => Promise<unknown>;
}

const sharedPortServer: ViewServer = {
  views: "compare, search or cleaning view",
};

// Serves the page at `port` until Ctrl+C. A page given as a function is built
// again on every load, so a browser refresh shows what changed since. It
// listens on every address, so the codespace's port forwarding finds it
// whether localhost means IPv4 or IPv6. Resolves with the port, which is the
// OS's pick when `port` is 0.
export function serveView(
  page: string | (() => Promise<string>),
  port: number,
  { views, ask }: ViewServer = sharedPortServer,
): Promise<number> {
  const server = createServer(async (request, response) => {
    // A link can carry a query, such as the ask view's ?q=, so match the path.
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    if (request.method === "GET" && pathname === "/") {
      const html = typeof page === "string" ? page : await page();
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(html);
      return;
    }
    if (ask && request.method === "POST" && pathname === "/ask") {
      let body: unknown;
      try {
        body = JSON.parse(await readBody(request));
      } catch {
        response.writeHead(400).end();
        return;
      }
      const answer = JSON.stringify(await ask(body));
      response.writeHead(200, { "content-type": "application/json" });
      response.end(answer);
      return;
    }
    response.writeHead(404).end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "EADDRINUSE"
          ? new Error(
              `Port ${port} is busy, most likely with another ${views}. Press Ctrl+C in the terminal that runs it, then run this again.`,
            )
          : error,
      );
    });
    server.listen(port, () => {
      const address = server.address();
      resolve(typeof address === "object" && address ? address.port : port);
    });
  });
}

// A request's whole body as text.
async function readBody(request: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
}
