// From the files of a run to clean machines that have them.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { fail, log, mask, output, summary, warn, type Env } from "./actions.ts";
import { findFiles } from "./files.ts";
import {
  comment,
  defaultVersion,
  findOrigin,
  GitHub,
  type Origin,
} from "./github.ts";
import {
  commentBody,
  markdown,
  opened,
  words,
  type Report,
  type Result,
} from "./report.ts";
import { Freshboot, Refused, Unreachable } from "./server.ts";
import { readSettings, type Settings } from "./settings.ts";

interface System {
  id: string;
  name: string;
}

interface Build {
  id: string;
  state: string;
  error: { message: string } | null;
  url: string | null;
  picks: { system: string; file: string | null; why: string }[];
}

interface Test {
  id: string;
  state: string;
  machines: { id: string; system: { id: string } }[];
}

interface Wait {
  done: boolean;
  outcome: string;
  machines: { id: string; outcome: string; message: string | null }[];
  test: Test;
}

interface KeptFile {
  id: string;
  machine: string;
  kind: string;
  state: string;
  copyOf: string | null;
}

/** How long to wait between tries, short in tests. */
export interface Pace {
  retryMs: number;
}

export async function run(env: Env, pace: Pace = { retryMs: 3000 }) {
  const settings = readSettings(env);
  mask(settings.token);
  const github = new GitHub(env, settings.githubToken);
  const origin = await findOrigin(env, github);
  if (typeof origin === "string") {
    log(`Nothing to do. ${origin}.`);
    return;
  }
  const workspace = env.GITHUB_WORKSPACE || process.cwd();
  const files = findFiles(settings.files, workspace, env.RUNNER_TEMP);

  const server = new Freshboot(settings.url, settings.token);
  const version = await server.check(3, pace.retryMs);
  log(`Freshboot ${version} at ${settings.url}`);
  const systems = await findSystems(server, settings.systems);
  const linkDays = await allowedDays(server, settings);

  const uploads: string[] = [];
  for (const file of files) {
    log(`Sending ${file.name}, ${(file.size / 1e6).toFixed(1)} MB`);
    uploads.push(
      await server.upload(file.path, file.name, file.size, pace.retryMs),
    );
  }
  const build = await addBuild(server, settings, origin, uploads, pace);
  output(env, "build-id", build.id);
  requireFiles(build, systems);

  const report: Report = {
    settings,
    origin,
    version: settings.version || defaultVersion(origin),
    results: systems.map(({ id, name }) => ({
      system: id,
      name,
      outcome: null,
      message: null,
      screenshots: [],
    })),
    shareUrl: null,
    testUrl: null,
    linkDays,
  };
  report.shareUrl = await share(server, settings, build.id, linkDays);
  output(env, "share-url", report.shareUrl);
  log(`Link to clean machines: ${report.shareUrl}`);

  let problem: string | null = null;
  try {
    if (settings.mode === "test") {
      problem = await test(env, server, report, build.id, pace);
    }
  } catch (error) {
    problem = (error as Error).message;
  }
  summary(env, markdown(report));
  await say(github, report);
  if (problem !== null) fail(problem);
}

async function findSystems(
  server: Freshboot,
  wanted: string[],
): Promise<System[]> {
  const { items } = await server.call<{ items: System[] }>(
    "GET",
    "/systems?limit=200",
  );
  return wanted.map((id) => {
    const found = items.find((system) => system.id === id);
    if (!found) {
      throw new Error(
        `The server has no system ${id}. It has ${items.map((one) => one.id).join(", ") || "none"}`,
      );
    }
    return found;
  });
}

/** How long the link can last, and if it may be for anyone at all. */
async function allowedDays(
  server: Freshboot,
  settings: Settings,
): Promise<number> {
  const rules = await server.call<{
    guests: boolean;
    freshForAnyone: boolean;
    maxDays: number;
  }>("GET", "/share-rules");
  if (settings.anyone && !(rules.guests && rules.freshForAnyone)) {
    throw new Error(
      "anyone is on, but the server does not allow it. An admin turns on People without an account and New machines for anyone under Settings, Server",
    );
  }
  return Math.min(settings.linkDays, rules.maxDays);
}

async function addBuild(
  server: Freshboot,
  settings: Settings,
  origin: Origin,
  uploads: string[],
  pace: Pace,
): Promise<Build> {
  const ci = {
    repo: origin.repo,
    pullRequest: origin.pullRequest,
    branch: origin.branch,
    commit: origin.commit,
    author: origin.author,
    url: origin.url,
  };
  let build = await server.call<Build>("POST", "/builds", {
    body: {
      uploads,
      name: settings.app,
      version: settings.version || defaultVersion(origin),
      ci,
    },
    timeoutMs: 5 * 60_000,
  });
  for (let waited = 0; build.state === "fetching" && waited < 200; waited++) {
    await sleep(pace.retryMs);
    build = await server.call<Build>("GET", `/builds/${build.id}`);
  }
  if (build.state !== "ready") {
    throw new Error(
      `The server could not take the build: ${build.error?.message ?? build.state}`,
    );
  }
  log(`Added the build ${build.id}`);
  return build;
}

function requireFiles(build: Build, systems: System[]) {
  if (build.url !== null) return;
  const without = systems.flatMap(({ id, name }) => {
    const pick = build.picks.find((one) => one.system === id);
    return pick && pick.file === null ? [`${name} (${pick.why})`] : [];
  });
  if (without.length > 0) {
    throw new Error(`No file of the build fits ${without.join(", ")}`);
  }
}

async function share(
  server: Freshboot,
  settings: Settings,
  build: string,
  days: number,
): Promise<string> {
  const { link } = await server.call<{ link: string }>("POST", "/shares", {
    body: {
      kind: "fresh",
      build,
      systems: settings.systems,
      // What machines live for in test mode is about the test, not the link.
      minutes: settings.mode === "link" ? settings.keep : 60,
      atOnce: Math.max(5, settings.systems.length),
      network: settings.network,
      anyone: settings.anyone,
      hours: days * 24,
    },
  });
  // Without a public address set, the server only knows the path.
  return new URL(link.startsWith("/") ? `${server.url}${link}` : link).href;
}

/** Opens the machines, waits for them and fills in the report. */
async function test(
  env: Env,
  server: Freshboot,
  report: Report,
  build: string,
  pace: Pace,
): Promise<string | null> {
  const { settings, results } = report;
  const made = await openTest(server, report, build, pace);
  // Where the server says its pages are, the same as the link.
  const base = report.shareUrl!.split("/s#")[0]!;
  report.testUrl = `${base}/tests/${made.id}`;
  output(env, "test-url", report.testUrl);
  log(`Opened ${report.testUrl}`);

  // A cancelled run must not leave machines behind.
  const stop = () => {
    void server
      .call("POST", `/tests/${made.id}/close`)
      .catch(() => {})
      .finally(() => process.exit(1));
  };
  if (settings.keep === 0) {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
  let outcome = "timed_out";
  try {
    const waited = await wait(server, made.id, settings.timeoutMinutes, pace);
    if (waited.done) outcome = waited.outcome;
    for (const machine of waited.machines) {
      const system = waited.test.machines.find((one) => one.id === machine.id)
        ?.system.id;
      const result = results.find((one) => one.system === system);
      if (!result) continue;
      result.outcome =
        machine.outcome === "working" ? "timed_out" : machine.outcome;
      result.message = machine.message;
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (settings.keep === 0) {
      await server
        .call("POST", `/tests/${made.id}/close`)
        .catch((error: Error) => warn(`Not closed: ${error.message}`));
    }
  }
  await screenshots(server, made, results, base, pace);
  output(env, "outcome", outcome);
  output(env, "results", outcomes(results));
  for (const one of results) {
    log(`${one.name}: ${words(one.outcome ?? "")}. ${one.message ?? ""}`);
  }
  const bad = results.filter((one) => !opened(one.outcome));
  return bad.length === 0
    ? null
    : `The app did not open on ${bad.map((one) => `${one.name} (${words(one.outcome ?? "")})`).join(", ")}`;
}

const outcomes = (results: Result[]) =>
  JSON.stringify(
    Object.fromEntries(
      results.map(({ system, outcome, message, screenshots }) => [
        system,
        { outcome, message, screenshots },
      ]),
    ),
  );

async function openTest(
  server: Freshboot,
  { settings, version }: Report,
  build: string,
  pace: Pace,
): Promise<Test> {
  const body: Record<string, unknown> = {
    name: `${settings.app} ${version}`.slice(0, 100),
    build,
    systems: settings.systems.map((system) => ({ system })),
    network: { mode: settings.network },
    record: settings.record,
  };
  if (settings.keep > 0) {
    body.lifetimeSeconds = (settings.timeoutMinutes + settings.keep) * 60;
  }
  // The same key never opens the machines twice.
  const headers = { "Idempotency-Key": randomUUID() };
  for (let tried = 1; ; tried++) {
    try {
      return await server.call<Test>("POST", "/tests", { body, headers });
    } catch (error) {
      if (
        error instanceof Refused &&
        error.status === 400 &&
        body.lifetimeSeconds !== undefined
      ) {
        warn(`${error.message}, so the machines stay as long as it allows`);
        delete body.lifetimeSeconds;
        continue;
      }
      if (!(error instanceof Unreachable) || tried >= 3) throw error;
      await sleep(pace.retryMs);
    }
  }
}

async function wait(
  server: Freshboot,
  id: string,
  minutes: number,
  pace: Pace,
): Promise<Wait> {
  const until = Date.now() + minutes * 60_000;
  let failures = 0;
  for (;;) {
    const left = Math.ceil((until - Date.now()) / 1000);
    const timeout = Math.max(0, Math.min(60, left));
    try {
      const waited = await server.call<Wait>(
        "GET",
        `/tests/${id}/wait?until=settled&timeout=${timeout}`,
        { timeoutMs: (timeout + 30) * 1000 },
      );
      failures = 0;
      if (waited.done || left <= 0) return waited;
    } catch (error) {
      // The server may be updating. Machines go on without it.
      const passing =
        error instanceof Unreachable ||
        (error instanceof Refused && error.status >= 500);
      if (!passing || ++failures > 10) throw error;
      await sleep(pace.retryMs);
    }
  }
}

/**
 * Adds links to the screenshots. The one taken while a machine closes comes a
 * moment after the test is closed, so it is waited for.
 */
async function screenshots(
  server: Freshboot,
  test: Test,
  results: Result[],
  base: string,
  pace: Pace,
) {
  try {
    let files: KeptFile[] = [];
    for (let tried = 0; tried < 15; tried++) {
      const { items } = await server.call<{ items: KeptFile[] }>(
        "GET",
        `/tests/${test.id}/artifacts?limit=200`,
      );
      files = items.filter(
        (file) => file.kind === "screenshot" && file.copyOf === null,
      );
      const there = test.machines.every(({ id }) =>
        files.some((file) => file.machine === id),
      );
      if (there && !files.some((file) => file.state === "arriving")) break;
      await sleep(pace.retryMs / 3);
    }
    for (const machine of test.machines) {
      const result = results.find((one) => one.system === machine.system.id);
      if (!result) continue;
      result.screenshots = files
        .filter((file) => file.machine === machine.id)
        .filter((file) => file.state === "complete")
        .slice(0, 5)
        .map((file) => `${base}/api/v1/artifacts/${file.id}`);
    }
  } catch (error) {
    warn(`No screenshots: ${(error as Error).message}`);
  }
}

async function say(github: GitHub, report: Report) {
  const { settings, origin } = report;
  if (!settings.comment || origin.pullRequest === null) return;
  try {
    const done = await comment(
      github,
      origin.repo,
      origin.pullRequest,
      commentBody(report),
    );
    log(`Comment ${done} on pull request ${origin.pullRequest}`);
  } catch (error) {
    warn(
      `No comment on the pull request: ${(error as Error).message}. The job needs the permission pull-requests: write`,
    );
  }
}
