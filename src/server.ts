// The parts of the Freshboot API the action uses, see /api/v1/openapi.json on
// your server.
import { open } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { clean } from "./actions.ts";

export const HELP = "https://github.com/Freshboot/Action#reaching-your-server";

/** The server answered and said no. */
export class Refused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Nothing came back. */
export class Unreachable extends Error {}

interface Sent {
  body?: unknown;
  bytes?: Uint8Array<ArrayBuffer>;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/;

/** Why a request got no answer, in words. */
export function explain(url: string, error: unknown): string {
  const { host } = new URL(url);
  const { name, message, cause } = error as Error & {
    cause?: { code?: string; message?: string };
  };
  const code = cause?.code ?? "";
  if (CERTIFICATE.test(code)) {
    return `The certificate of ${url} is not trusted here (${code}). Set NODE_EXTRA_CA_CERTS to the certificate of your server, see ${HELP}`;
  }
  const why =
    code === "ENOTFOUND" || code === "EAI_AGAIN"
      ? `the name ${host} is not known here`
      : code === "ECONNREFUSED"
        ? `nothing answers at ${host}`
        : name === "TimeoutError" || code.includes("TIMEOUT")
          ? `${host} did not answer in time`
          : clean(cause?.message || code || message);
  return `Can't reach the Freshboot server at ${url}: ${why}. This runner must be able to reach it: use a public address, a runner in your network or Tailscale, see ${HELP}`;
}

export class Freshboot {
  readonly url: string;
  readonly #token: string;

  constructor(url: string, token: string) {
    this.url = url;
    this.#token = token;
  }

  async #send(path: string, method: string, sent: Sent, withToken: boolean) {
    const headers: Record<string, string> = { ...sent.headers };
    if (withToken) headers.Authorization = `Bearer ${this.#token}`;
    if (sent.bytes) headers["Content-Type"] = "application/octet-stream";
    else if (sent.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    const body =
      sent.bytes ??
      (sent.body === undefined ? undefined : JSON.stringify(sent.body));
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${this.url}${path}`, {
        method,
        headers,
        ...(body !== undefined && { body }),
        // The token never goes to another address.
        redirect: "manual",
        signal: AbortSignal.timeout(sent.timeoutMs ?? 60_000),
      });
      text = await response.text();
    } catch (error) {
      throw new Unreachable(explain(this.url, error));
    }
    if (response.status >= 300 && response.status < 400) {
      const to = response.headers.get("location") ?? "somewhere else";
      throw new Refused(
        response.status,
        `${this.url} redirects to ${clean(to)}. Set url to the address your server is at`,
      );
    }
    let answer: unknown;
    try {
      answer = text ? JSON.parse(text) : undefined;
    } catch {
      answer = undefined;
    }
    return { response, answer };
  }

  /** Says if there is a Freshboot server at the address, without the token. */
  async check(tries = 3, waitMs = 5000): Promise<string> {
    for (let tried = 1; ; tried++) {
      try {
        const { response, answer } = await this.#send(
          "/api/v1/health",
          "GET",
          { timeoutMs: 15_000 },
          false,
        );
        const health = answer as { status?: unknown; version?: unknown };
        if (!response.ok || health?.status !== "ok") {
          throw new Refused(
            response.status,
            `There is no Freshboot server at ${this.url}, it answered ${response.status}`,
          );
        }
        return clean(String(health.version));
      } catch (error) {
        if (!(error instanceof Unreachable) || tried >= tries) throw error;
        await sleep(waitMs);
      }
    }
  }

  async call<T>(method: string, path: string, sent: Sent = {}): Promise<T> {
    const { response, answer } = await this.#send(
      `/api/v1${path}`,
      method,
      sent,
      true,
    );
    if (response.ok) return answer as T;
    if (response.status === 401) {
      throw new Refused(
        401,
        "The server refused the API key. Make one under Settings, API keys, and save it as the secret you pass as token",
      );
    }
    const said = (answer as { error?: { message?: unknown } })?.error?.message;
    throw new Refused(
      response.status,
      clean(
        typeof said === "string"
          ? said
          : `The server answered ${response.status}`,
      ),
    );
  }

  /** Sends a file in pieces and goes on where a cut one stopped. */
  async upload(
    path: string,
    name: string,
    size: number,
    waitMs = 3000,
  ): Promise<string> {
    interface Upload {
      id: string;
      offset: number;
      chunkSize: number;
    }
    let upload = await this.call<Upload>("POST", "/app-uploads", {
      body: { name, size },
    });
    const file = await open(path, "r");
    try {
      let failures = 0;
      while (upload.offset < size) {
        const piece = new Uint8Array(
          Math.min(upload.chunkSize, size - upload.offset),
        );
        for (let read = 0; read < piece.length;) {
          const { bytesRead } = await file.read(
            piece,
            read,
            piece.length - read,
            upload.offset + read,
          );
          if (bytesRead === 0) {
            throw new Error(`${name} got smaller while it was sent`);
          }
          read += bytesRead;
        }
        try {
          upload = await this.call<Upload>(
            "PUT",
            `/app-uploads/${upload.id}?offset=${upload.offset}`,
            { bytes: piece, timeoutMs: 10 * 60_000 },
          );
          failures = 0;
        } catch (error) {
          // A conflict or an error of the server may pass, the rest won't.
          const lasting =
            error instanceof Refused &&
            error.status !== 409 &&
            error.status < 500;
          if (lasting || ++failures > 5) throw error;
          await sleep(waitMs);
          upload = await this.call<Upload>("GET", `/app-uploads/${upload.id}`);
        }
      }
    } finally {
      await file.close();
    }
    return upload.id;
  }
}
