// Whole runs of the action against a pretend server and a pretend GitHub.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, describe, it, mock } from "node:test";
import { run } from "../src/run.ts";
import { folder, Reply, serve } from "./mock.ts";

const printed: string[] = [];
mock.method(console, "log", (line: string) => void printed.push(line));
afterEach(() => {
  printed.length = 0;
  process.exitCode = 0;
});

async function world(
  machine: { outcome: string; message: string | null },
  inputs: Record<string, string> = {},
) {
  const workspace = folder();
  fs.writeFileSync(path.join(workspace, "app.deb"), "x".repeat(10));
  let offset = 0;
  const system = { id: "debian-13", name: "Debian 13" };
  const made = {
    id: "t_1",
    state: "finished",
    machines: [{ id: "m_1", system }],
  };
  const server = await serve({
    "GET /api/v1/health": () => ({ status: "ok", version: "0.1.0" }),
    "GET /api/v1/systems": () => ({ items: [system], next: null }),
    "GET /api/v1/share-rules": () => ({
      guests: true,
      freshForAnyone: false,
      maxDays: 7,
    }),
    "POST /api/v1/app-uploads": () => ({
      id: "u_1",
      offset: 0,
      chunkSize: 4,
    }),
    "PUT /api/v1/app-uploads/u_1": (asked) => {
      // The second piece is lost once, so the upload has to ask where it is.
      if (offset === 4 && !asked.path.includes("again")) {
        offset = 8;
        return new Reply(500, { error: { message: "The disk hiccuped" } });
      }
      offset += asked.body.length;
      return { id: "u_1", offset, chunkSize: 4 };
    },
    "GET /api/v1/app-uploads/u_1": () => ({ id: "u_1", offset, chunkSize: 4 }),
    "POST /api/v1/builds": () => ({
      id: "b_1",
      state: "ready",
      url: null,
      picks: [{ system: "debian-13", file: "f_1", why: "" }],
    }),
    "POST /api/v1/shares": () => ({ share: {}, link: "/s#secret" }),
    "POST /api/v1/tests": () => made,
    "GET /api/v1/tests/t_1/wait": () => ({
      done: true,
      outcome: machine.outcome,
      machines: [{ id: "m_1", ...machine }],
      test: made,
    }),
    "POST /api/v1/tests/t_1/close": () => made,
    "GET /api/v1/tests/t_1/artifacts": () => ({
      items: [
        {
          id: "f_shot",
          machine: "m_1",
          kind: "screenshot",
          state: "complete",
          copyOf: null,
        },
      ],
      next: null,
    }),
  });
  const comments: string[] = [];
  const github = await serve({
    "GET /repos/someone/notes/issues/7/comments": () => [],
    "POST /repos/someone/notes/issues/7/comments": (asked) => {
      comments.push((JSON.parse(asked.body) as { body: string }).body);
      return new Reply(201);
    },
  });
  const file = (name: string) => path.join(workspace, name);
  fs.writeFileSync(
    file("event.json"),
    JSON.stringify({
      pull_request: {
        number: 7,
        html_url: "https://github.com/someone/notes/pull/7",
        head: { ref: "fix", sha: "a".repeat(40), repo: null },
        user: { login: "someone" },
      },
    }),
  );
  after(() => {
    server.close();
    github.close();
    fs.rmSync(workspace, { recursive: true });
  });
  const env = {
    GITHUB_REPOSITORY: "someone/notes",
    GITHUB_EVENT_PATH: file("event.json"),
    GITHUB_WORKSPACE: workspace,
    GITHUB_API_URL: github.url,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "42",
    GITHUB_OUTPUT: file("output"),
    GITHUB_STEP_SUMMARY: file("summary"),
    INPUT_URL: server.url,
    INPUT_TOKEN: "fbk_secret",
    INPUT_FILES: "*.deb",
    INPUT_SYSTEMS: "debian-13",
    "INPUT_GITHUB-TOKEN": "t",
    ...inputs,
  };
  const read = (name: string) => fs.readFileSync(file(name), "utf8");
  const output = (name: string) =>
    new RegExp(`^${name}<<(\\S+)\\n(.*?)\\n\\1$`, "ms").exec(
      read("output"),
    )?.[2];
  const sent = (route: string) =>
    server.asked
      .filter((one) => `${one.method} ${one.path.split("?")[0]}` === route)
      .map((one) => (one.body ? JSON.parse(one.body) : null) as never);
  return { env, server, comments, output, read, sent };
}

const pace = { retryMs: 1 };

describe("a run", () => {
  it("makes a link and comments on the pull request", async () => {
    const at = await world({ outcome: "opened", message: null });
    await run(at.env, pace);
    assert.equal(process.exitCode ?? 0, 0);
    assert.equal(at.server.count("POST /api/v1/tests"), 0);
    assert.equal(at.server.count("PUT /api/v1/app-uploads/u_1"), 3);
    assert.deepEqual(at.sent("POST /api/v1/builds")[0], {
      uploads: ["u_1"],
      name: "notes",
      version: "pr7-aaaaaaa",
      ci: {
        repo: "someone/notes",
        pullRequest: 7,
        branch: "fix",
        commit: "a".repeat(40),
        author: "someone",
        url: "https://github.com/someone/notes/pull/7",
      },
    });
    assert.deepEqual(at.sent("POST /api/v1/shares")[0], {
      kind: "fresh",
      build: "b_1",
      systems: ["debian-13"],
      minutes: 60,
      atOnce: 5,
      network: "internet",
      anyone: false,
      hours: 168,
    });
    assert.equal(at.output("share-url"), `${at.server.url}/s#secret`);
    assert.equal(at.output("build-id"), "b_1");
    assert.match(at.comments[0]!, /\[Open on clean machines\]\(.*\/s#secret\)/);
    assert.match(at.comments[0]!, /works for 7 days and asks you to sign in/);
    assert.match(at.read("summary"), /Systems: Debian 13/);
    // The token is hidden before anything else, and never printed again.
    assert.equal(printed[0], "::add-mask::fbk_secret");
    assert.ok(!printed.slice(1).join("").includes("fbk_secret"));
  });

  it("passes when the app opens", async () => {
    const at = await world(
      { outcome: "opened", message: null },
      { INPUT_MODE: "test" },
    );
    await run(at.env, pace);
    assert.equal(process.exitCode ?? 0, 0);
    assert.equal(at.output("outcome"), "opened");
    assert.equal(at.output("test-url"), `${at.server.url}/tests/t_1`);
    assert.equal(at.server.count("POST /api/v1/tests/t_1/close"), 1);
    assert.ok(!("lifetimeSeconds" in at.sent("POST /api/v1/tests")[0]!));
    assert.deepEqual(JSON.parse(at.output("results")!), {
      "debian-13": {
        outcome: "opened",
        message: null,
        screenshots: [`${at.server.url}/api/v1/artifacts/f_shot`],
      },
    });
    assert.match(at.comments[0]!, /\| Debian 13 \| App opened \| \[1\]/);
  });

  it("fails when the app does not open, and says why", async () => {
    const at = await world(
      { outcome: "not_opened", message: "No window\n::warning::x | @all" },
      { INPUT_MODE: "test", INPUT_COMMENT: "off" },
    );
    await run(at.env, pace);
    assert.equal(process.exitCode, 1);
    assert.equal(at.output("outcome"), "not_opened");
    assert.equal(at.comments.length, 0);
    assert.match(
      at.read("summary"),
      /App did not open `No window ::warning::x \\\| @all`/,
    );
    assert.ok(
      printed.includes(
        "::error::The app did not open on Debian 13 (App did not open)",
      ),
    );
    assert.ok(printed.every((line) => !line.startsWith("::warning::x")));
  });

  it("refuses a link for anyone the server does not allow", async () => {
    const at = await world(
      { outcome: "opened", message: null },
      { INPUT_ANYONE: "true" },
    );
    await assert.rejects(() => run(at.env, pace), /does not allow it/);
    assert.equal(at.server.count("POST /api/v1/app-uploads"), 0);
  });

  it("names the systems a server has when one is unknown", async () => {
    const at = await world(
      { outcome: "opened", message: null },
      { INPUT_SYSTEMS: "windows-11" },
    );
    await assert.rejects(
      () => run(at.env, pace),
      /no system windows-11. It has debian-13/,
    );
  });
});
