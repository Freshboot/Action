// For the tests in CI: a real Freshboot server with a pretend host, from a
// checkout of Freshboot/Freshboot with its packages installed and the fake host
// built.
//
//   node scripts/test-server.mjs start <checkout>   both keep running after it
//   node scripts/test-server.mjs open <link>        opens machines from a link
//
// start writes url and token to GITHUB_OUTPUT. Never use it for a real server,
// the key is for whoever can read the runner.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 8400;
const url = `http://127.0.0.1:${PORT}`;
const temp = process.env.RUNNER_TEMP ?? os.tmpdir();
const session = path.join(temp, "freshboot-test-session");

async function until(what, check) {
  for (let tried = 0; tried < 120; tried++) {
    const found = await check().catch(() => undefined);
    if (found) return found;
    await sleep(500);
  }
  throw new Error(`Gave up waiting for ${what}`);
}

async function call(method, route, { body, cookie, token } = {}) {
  const response = await fetch(`${url}/api/v1${route}`, {
    method,
    headers: {
      Origin: url,
      ...(body && { "Content-Type": "application/json" }),
      ...(cookie && { Cookie: cookie }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${method} ${route}: ${JSON.stringify(answer)}`);
  }
  const cookies = response.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");
  return { answer, cookies };
}

function background(command, args, cwd, env, log) {
  const file = fs.openSync(path.join(temp, log), "a");
  spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ["ignore", file, file],
    windowsHide: true,
  }).unref();
}

async function start(checkout) {
  const root = path.resolve(checkout);
  const data = fs.mkdtempSync(path.join(temp, "freshboot-data-"));
  background(
    process.execPath,
    ["src/backend/main.ts"],
    root,
    {
      FRESHBOOT_DEV: "0",
      FRESHBOOT_DATA: data,
      FRESHBOOT_BIND: "127.0.0.1",
      FRESHBOOT_PORT: String(PORT),
    },
    "freshboot-server.log",
  );
  await until("the server", () => call("GET", "/health"));
  const key = path.join(data, "keys", "host-token");
  await until("the key of the host", async () => fs.existsSync(key));
  const program = process.platform === "win32" ? ".exe" : "";
  background(
    path.join(root, "go", "bin", `freshboot-host${program}`),
    ["--fake", `--server=${url}`, `--token-file=${key}`],
    root,
    {},
    "freshboot-host.log",
  );

  const password = randomBytes(18).toString("base64url");
  const { cookies } = await call("POST", "/auth/setup", {
    body: { username: "ci", password },
  });
  fs.writeFileSync(session, cookies, { mode: 0o600 });
  const made = await call("POST", "/keys", {
    cookie: cookies,
    body: { name: "ci", role: "member" },
  });
  const token = made.answer.secret;
  if (!token) throw new Error("No API key in the answer");
  await until("the systems of the host", async () => {
    const { answer } = await call("GET", "/systems?limit=200", { token });
    return answer.items.some((one) => one.id === "debian-13" && one.available);
  });
  console.log(`::add-mask::${token}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `url=${url}\ntoken=${token}\n`,
    );
  }
  console.log(`Freshboot is at ${url}, its data in ${data}`);
}

/** What a person does who clicks the link and is signed in. */
async function open(link) {
  const cookie = fs.readFileSync(session, "utf8");
  const token = new URL(link).hash.slice(1);
  const share = await call("POST", "/share-sessions", {
    cookie,
    body: { token },
  });
  const both = `${cookie}; ${share.cookies}`;
  const route = `/shared/${share.answer.id}`;
  await call("POST", `${route}/machines`, { cookie: both, body: {} });
  const machines = await until("the app on the machines", async () => {
    const { answer } = await call("GET", route, { cookie: both });
    const all = answer.test?.machines ?? [];
    return all.length > 0 && all.every((one) => one.state.state === "opened")
      ? all
      : undefined;
  });
  console.log(`The link opened ${machines.length} machines with the app`);
}

const [command, argument] = process.argv.slice(2);
if (command === "start") await start(argument);
else if (command === "open") await open(argument);
else throw new Error("start <checkout> or open <link>");
