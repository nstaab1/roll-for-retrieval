// What the compare and search views share: the port they serve on, the page
// built from a template and its data, and the server.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

// The port both views serve on, so only one runs at a time. devcontainer.json
// opens a browser when either does.
export const viewPort = 4173;

// The page: `template` with `data` in place of its DATA comment. `<` is
// escaped so no transcript or chunk can close the data's script tag.
export function viewPage(template: string, data: unknown): string {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return readFileSync(template, "utf8").replace("/*DATA*/", () => json);
}

// Serves the page at `port` until Ctrl+C. It listens on every address, so the
// codespace's port forwarding finds it whether localhost means IPv4 or IPv6.
// Resolves with the port, which is the OS's pick when `port` is 0.
export function serveView(page: string, port: number): Promise<number> {
  const server = createServer((request, response) => {
    if (request.url !== "/") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(page);
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "EADDRINUSE"
          ? new Error(
              `Port ${port} is busy, most likely with another compare or search view. Press Ctrl+C in the terminal that runs it, then run this again.`,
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
