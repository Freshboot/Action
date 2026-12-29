// A web server that answers as a test says, for Freshboot and for GitHub.
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";

export interface Asked {
  method: string;
  path: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

type Answer = (asked: Asked) => unknown;

/** An answer that is not just 200 and a body. */
export class Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Record<string, string>;
  constructor(status: number, body: unknown = {}, headers = {}) {
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

/** Routes are like "POST /api/v1/builds". */
export async function serve(routes: Record<string, Answer>) {
  const asked: Asked[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const one = {
      method: req.method!,
      path: req.url!,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    };
    asked.push(one);
    const route = `${one.method} ${one.path.split("?")[0]}`;
    const answer = routes[route]
      ? routes[route](one)
      : new Reply(404, { error: { message: `There is no ${route}` } });
    const { status, body, headers } =
      answer instanceof Reply ? answer : new Reply(200, answer);
    res.writeHead(status, { "Content-Type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    asked,
    count: (route: string) =>
      asked.filter((one) => `${one.method} ${one.path.split("?")[0]}` === route)
        .length,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** An address where nothing answers. */
export async function closed() {
  const server = await serve({});
  server.close();
  return server.url;
}

const folders: string[] = [];
after(() => {
  for (const one of folders) fs.rmSync(one, { recursive: true, force: true });
});

/** An empty folder that is gone after the tests. */
export function folder() {
  const made = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "freshboot-action-")),
  );
  folders.push(made);
  return made;
}
