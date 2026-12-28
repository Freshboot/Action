// src/actions.ts
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
function input(env, name2) {
  return (env[`INPUT_${name2.toUpperCase()}`] ?? "").trim();
}
function clean(text) {
  return text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replaceAll("##[", "## [");
}
var escape = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
function log(text) {
  const line = clean(text);
  console.log(line.trimStart().startsWith("::") ? `. ${line}` : line);
}
function warn(message) {
  console.log(`::warning::${escape(clean(message))}`);
}
function fail(message) {
  console.log(`::error::${escape(clean(message))}`);
  process.exitCode = 1;
}
function mask(secret) {
  console.log(`::add-mask::${escape(secret)}`);
}
function output(env, name2, value) {
  if (!env.GITHUB_OUTPUT) return;
  const end = `end_${randomUUID()}`;
  appendFileSync(env.GITHUB_OUTPUT, `${name2}<<${end}
${value}
${end}
`);
}
function summary(env, markdown2) {
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown2}
`);
  }
}

// src/run.ts
import { randomUUID as randomUUID2 } from "node:crypto";
import { setTimeout as sleep2 } from "node:timers/promises";

// src/files.ts
import { globSync, lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
var MOST = 50;
function findFiles(patterns, workspace, temp) {
  const roots = [workspace, temp].filter((root) => root !== void 0).map((root) => realpathSync(root));
  const inside = (file) => roots.some((root) => file.startsWith(root + path.sep));
  const found = /* @__PURE__ */ new Map();
  for (const pattern of patterns) {
    const matches = globSync(
      process.platform === "win32" ? pattern.replaceAll("\\", "/") : pattern,
      { cwd: workspace }
    );
    let files = 0;
    for (const match of matches.sort()) {
      const file = path.resolve(workspace, match);
      if (lstatSync(file).isSymbolicLink()) continue;
      if (!statSync(file).isFile()) continue;
      const real = realpathSync(file);
      if (!inside(real)) {
        throw new Error(`${match} is outside the workspace`);
      }
      const { size } = statSync(real);
      if (size === 0) throw new Error(`${match} is empty`);
      found.set(real, { path: real, name: path.basename(real), size });
      files++;
    }
    if (files === 0) throw new Error(`No file matches ${pattern}`);
  }
  if (found.size > MOST) {
    throw new Error(`files matches ${found.size} files, the most is ${MOST}`);
  }
  return [...found.values()];
}

// src/github.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
var GitHub = class {
  #api;
  #token;
  constructor(env, token) {
    this.#api = env.GITHUB_API_URL || "https://api.github.com";
    this.#token = token;
  }
  async call(method, path2, body) {
    const response = await fetch(`${this.#api}${path2}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "freshboot-action",
        "X-GitHub-Api-Version": "2022-11-28",
        ...this.#token && { Authorization: `Bearer ${this.#token}` },
        ...body && { "Content-Type": "application/json" }
      },
      ...body && { body: JSON.stringify(body) },
      signal: AbortSignal.timeout(3e4)
    });
    if (!response.ok) {
      const said = await response.json().catch(() => ({}));
      throw new Error(
        `GitHub answered ${response.status}: ${clean(said.message ?? "")}`
      );
    }
    return await response.json();
  }
};
function name(value, most) {
  const read = (value ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "");
  return read.slice(0, most) || null;
}
var hex = (value) => value && /^[0-9a-f]{7,64}$/.test(value) ? value : null;
var fromPull = (pull, repo, runUrl) => ({
  repo,
  pullRequest: pull.number,
  branch: name(pull.head.ref, 255),
  commit: hex(pull.head.sha),
  author: name(pull.user?.login, 100),
  tag: null,
  url: pull.html_url,
  runUrl
});
async function findOrigin(env, github) {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("This only runs in GitHub Actions");
  const runUrl = `${env.GITHUB_SERVER_URL}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) : {};
  if (event.pull_request) return fromPull(event.pull_request, repo, runUrl);
  const run2 = event.workflow_run;
  if (run2?.event.startsWith("pull_request")) {
    const head = run2.head_repository;
    if (!head || !run2.head_branch) {
      return "The repository of the pull request is gone";
    }
    const query = new URLSearchParams({
      head: `${head.owner.login}:${run2.head_branch}`,
      state: "open"
    });
    const open2 = await github.call(
      "GET",
      `/repos/${repo}/pulls?${query}`
    );
    const pulls = open2.filter(
      (pull2) => pull2.head.repo?.full_name === head.full_name
    );
    const pull = pulls.find((one) => one.head.sha === run2.head_sha);
    if (pull) return fromPull(pull, repo, runUrl);
    return pulls.length > 0 ? "A newer commit is on the pull request, its own run opens it" : "There is no open pull request for this run";
  }
  if (run2) {
    return {
      repo,
      pullRequest: null,
      branch: name(run2.head_branch, 255),
      commit: hex(run2.head_sha),
      author: name(run2.actor?.login, 100),
      tag: null,
      url: run2.html_url,
      runUrl
    };
  }
  const isTag = env.GITHUB_REF_TYPE === "tag";
  return {
    repo,
    pullRequest: null,
    branch: isTag ? null : name(env.GITHUB_REF_NAME, 255),
    commit: hex(env.GITHUB_SHA),
    author: name(env.GITHUB_ACTOR, 100),
    tag: isTag ? name(env.GITHUB_REF_NAME, 64) : null,
    url: runUrl,
    runUrl
  };
}
function defaultVersion(origin) {
  const short = origin.commit?.slice(0, 7);
  if (origin.pullRequest !== null) {
    return `pr${origin.pullRequest}${short ? `-${short}` : ""}`;
  }
  if (origin.tag) return origin.tag;
  const branch = origin.branch?.slice(0, 56) ?? "build";
  return short ? `${branch}-${short}` : branch;
}
var marker = (app) => `<!-- freshboot:${createHash("sha256").update(app).digest("hex").slice(0, 16)} -->`;
var TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];
async function comment(github, repo, pullRequest, body) {
  const start = body.slice(0, body.indexOf("\n"));
  const comments = `/repos/${repo}/issues/${pullRequest}/comments`;
  for (let page = 1; page <= 10; page++) {
    const some = await github.call(
      "GET",
      `${comments}?per_page=100&page=${page}`
    );
    const own = some.find(
      (one) => one.body?.startsWith(start) && (one.user?.type === "Bot" || TRUSTED.includes(one.author_association))
    );
    if (own) {
      await github.call("PATCH", `/repos/${repo}/issues/comments/${own.id}`, {
        body
      });
      return "updated";
    }
    if (some.length < 100) break;
  }
  await github.call("POST", comments, { body });
  return "added";
}

// src/report.ts
var WORDS = {
  opened: "App opened",
  ready: "Ready",
  working: "Still working",
  closed: "Closed before it finished",
  timed_out: "Took too long",
  problem: "Something went wrong",
  not_opened: "App did not open",
  install_failed: "Install failed",
  crashed: "App crashed"
};
var words = (outcome) => WORDS[outcome] ?? "Unknown";
var opened = (outcome) => outcome === "opened" || outcome === "ready";
function code(text, most = 100) {
  const short = clean(text).replaceAll("`", "'").trim().slice(0, most);
  return `\`${short.replaceAll("|", "\\|") || " "}\``;
}
function link(text, url) {
  const safe = new URL(url).href.replace(
    /[()<>|]/g,
    (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `[${text}](${safe})`;
}
var plain = (text) => clean(text).replace(/[\\`*_[\]<>|@#]/g, "");
function table(results) {
  return [
    "| System | Result | Screenshots |",
    "| --- | --- | --- |",
    ...results.map((one) => {
      const why = one.message && !opened(one.outcome) ? ` ${code(one.message, 200)}` : "";
      const shots = one.screenshots.map((url, at) => link(String(at + 1), url)).join(" ");
      return `| ${plain(one.name)} | ${words(one.outcome ?? "")}${why} | ${shots} |`;
    })
  ];
}
function markdown(report) {
  const { settings, origin, results, shareUrl, testUrl } = report;
  const lines = [`### Freshboot: ${code(settings.app)}`, ""];
  if (shareUrl) {
    lines.push(link("Open on clean machines", shareUrl), "");
  }
  if (results.some(({ outcome }) => outcome !== null)) {
    lines.push(...table(results), "");
  } else {
    lines.push(
      `Systems: ${results.map(({ name: name2 }) => plain(name2)).join(", ")}`,
      ""
    );
  }
  const facts = [`Version ${code(report.version, 64)}`];
  if (origin.commit) facts.push(`commit ${code(origin.commit.slice(0, 7))}`);
  if (testUrl) facts.push(link("test", testUrl));
  facts.push(link("run", origin.runUrl));
  lines.push(facts.join(" | "));
  if (shareUrl) {
    const days = report.linkDays === 1 ? "1 day" : `${report.linkDays} days`;
    lines.push(
      "",
      settings.anyone ? `Anyone with the link can use it for ${days}.` : `The link works for ${days} and asks you to sign in to the server.`
    );
  }
  return lines.join("\n");
}
var commentBody = (report) => `${marker(report.settings.app)}
${markdown(report)}`;

// src/server.ts
import { open } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
var HELP = "https://github.com/Freshboot/Action#reaching-your-server";
var Refused = class extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
};
var Unreachable = class extends Error {
};
var CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/;
function explain(url, error) {
  const { host } = new URL(url);
  const { name: name2, message, cause } = error;
  const code2 = cause?.code ?? "";
  if (CERTIFICATE.test(code2)) {
    return `The certificate of ${url} is not trusted here (${code2}). Set NODE_EXTRA_CA_CERTS to the certificate of your server, see ${HELP}`;
  }
  const why = code2 === "ENOTFOUND" || code2 === "EAI_AGAIN" ? `the name ${host} is not known here` : code2 === "ECONNREFUSED" ? `nothing answers at ${host}` : name2 === "TimeoutError" || code2.includes("TIMEOUT") ? `${host} did not answer in time` : clean(cause?.message || code2 || message);
  return `Can't reach the Freshboot server at ${url}: ${why}. This runner must be able to reach it: use a public address, a runner in your network or Tailscale, see ${HELP}`;
}
var Freshboot = class {
  url;
  #token;
  constructor(url, token) {
    this.url = url;
    this.#token = token;
  }
  async #send(path2, method, sent, withToken) {
    const headers = { ...sent.headers };
    if (withToken) headers.Authorization = `Bearer ${this.#token}`;
    if (sent.bytes) headers["Content-Type"] = "application/octet-stream";
    else if (sent.body !== void 0) {
      headers["Content-Type"] = "application/json";
    }
    const body = sent.bytes ?? (sent.body === void 0 ? void 0 : JSON.stringify(sent.body));
    let response;
    let text;
    try {
      response = await fetch(`${this.url}${path2}`, {
        method,
        headers,
        ...body !== void 0 && { body },
        // The token never goes to another address.
        redirect: "manual",
        signal: AbortSignal.timeout(sent.timeoutMs ?? 6e4)
      });
      text = await response.text();
    } catch (error) {
      throw new Unreachable(explain(this.url, error));
    }
    if (response.status >= 300 && response.status < 400) {
      const to = response.headers.get("location") ?? "somewhere else";
      throw new Refused(
        response.status,
        `${this.url} redirects to ${clean(to)}. Set url to the address your server is at`
      );
    }
    let answer;
    try {
      answer = text ? JSON.parse(text) : void 0;
    } catch {
      answer = void 0;
    }
    return { response, answer };
  }
  /** Says if there is a Freshboot server at the address, without the token. */
  async check(tries = 3, waitMs = 5e3) {
    for (let tried = 1; ; tried++) {
      try {
        const { response, answer } = await this.#send(
          "/api/v1/health",
          "GET",
          { timeoutMs: 15e3 },
          false
        );
        const health = answer;
        if (!response.ok || health?.status !== "ok") {
          throw new Refused(
            response.status,
            `There is no Freshboot server at ${this.url}, it answered ${response.status}`
          );
        }
        return clean(String(health.version));
      } catch (error) {
        if (!(error instanceof Unreachable) || tried >= tries) throw error;
        await sleep(waitMs);
      }
    }
  }
  async call(method, path2, sent = {}) {
    const { response, answer } = await this.#send(
      `/api/v1${path2}`,
      method,
      sent,
      true
    );
    if (response.ok) return answer;
    if (response.status === 401) {
      throw new Refused(
        401,
        "The server refused the API key. Make one under Settings, API keys, and save it as the secret you pass as token"
      );
    }
    const said = answer?.error?.message;
    throw new Refused(
      response.status,
      clean(
        typeof said === "string" ? said : `The server answered ${response.status}`
      )
    );
  }
  /** Sends a file in pieces and goes on where a cut one stopped. */
  async upload(path2, name2, size, waitMs = 3e3) {
    let upload = await this.call("POST", "/app-uploads", {
      body: { name: name2, size }
    });
    const file = await open(path2, "r");
    try {
      let failures = 0;
      while (upload.offset < size) {
        const piece = new Uint8Array(
          Math.min(upload.chunkSize, size - upload.offset)
        );
        for (let read = 0; read < piece.length; ) {
          const { bytesRead } = await file.read(
            piece,
            read,
            piece.length - read,
            upload.offset + read
          );
          if (bytesRead === 0) {
            throw new Error(`${name2} got smaller while it was sent`);
          }
          read += bytesRead;
        }
        try {
          upload = await this.call(
            "PUT",
            `/app-uploads/${upload.id}?offset=${upload.offset}`,
            { bytes: piece, timeoutMs: 10 * 6e4 }
          );
          failures = 0;
        } catch (error) {
          const lasting = error instanceof Refused && error.status !== 409 && error.status < 500;
          if (lasting || ++failures > 5) throw error;
          await sleep(waitMs);
          upload = await this.call("GET", `/app-uploads/${upload.id}`);
        }
      }
    } finally {
      await file.close();
    }
    return upload.id;
  }
};

// src/settings.ts
var SYSTEM = /^[a-z0-9][a-z0-9.-]{0,63}$/;
function readSettings(env) {
  const oneOf = (name2, ...allowed) => {
    const value = input(env, name2) || allowed[0];
    if (!allowed.includes(value)) {
      throw new Error(`${name2} is ${allowed.join(" or ")}, not ${value}`);
    }
    return value;
  };
  const flag = (name2, unset) => {
    const value = input(env, name2).toLowerCase();
    if (value === "") return unset;
    if (["true", "on", "yes"].includes(value)) return true;
    if (["false", "off", "no"].includes(value)) return false;
    throw new Error(`${name2} is on or off, not ${value}`);
  };
  const number = (name2, unset, least, most) => {
    const value = input(env, name2);
    if (value === "") return unset;
    const read = Number(value);
    if (!/^\d+$/.test(value) || read < least || read > most) {
      throw new Error(`${name2} is a number from ${least} to ${most}`);
    }
    return read;
  };
  const list = (name2, between) => [
    ...new Set(
      input(env, name2).split(between).map((one) => one.trim()).filter(Boolean)
    )
  ];
  const url = address(input(env, "url"));
  const token = input(env, "token");
  if (!token) {
    throw new Error(
      "token is empty. Pull requests from forks get no secrets, see https://github.com/Freshboot/Action#pull-requests-from-forks"
    );
  }
  const files = list("files", /[,\n]/);
  if (files.length === 0) throw new Error("files is empty");
  const systems = list("systems", /[,\s]+/);
  if (systems.length === 0 || systems.length > 10) {
    throw new Error(
      "systems takes 1 to 10 systems, like windows-11, debian-13"
    );
  }
  const unclear = systems.find((id) => !SYSTEM.test(id));
  if (unclear !== void 0) {
    throw new Error(
      `${unclear} is not the id of a system, like windows-11 or debian-13`
    );
  }
  const mode = oneOf("mode", "link", "test");
  const app = input(env, "app") || (env.GITHUB_REPOSITORY?.split("/")[1] ?? "");
  if (!app || app.length > 100) {
    throw new Error("app is a name of at most 100 characters");
  }
  const version = input(env, "version");
  if (version.length > 64) {
    throw new Error("version is at most 64 characters");
  }
  return {
    url,
    token,
    files,
    systems,
    mode,
    app,
    version,
    network: oneOf("network", "internet", "off"),
    record: flag("record", false),
    keep: mode === "link" ? number("keep", 60, 1, 43200) : number("keep", 0, 0, 43200),
    timeoutMinutes: number("timeout", 20, 1, 360),
    comment: flag("comment", true),
    anyone: flag("anyone", false),
    linkDays: number("link-days", 14, 1, 3650),
    githubToken: input(env, "github-token")
  };
}
function address(value) {
  if (!value) throw new Error("url is empty, it is the address of your server");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      "url is not an address, like https://freshboot.example.com"
    );
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("url starts with https:// or http://");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("url is only the address of the server, like https://host");
  }
  return url.href.replace(/\/+$/, "");
}

// src/run.ts
async function run(env, pace = { retryMs: 3e3 }) {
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
  const uploads = [];
  for (const file of files) {
    log(`Sending ${file.name}, ${(file.size / 1e6).toFixed(1)} MB`);
    uploads.push(
      await server.upload(file.path, file.name, file.size, pace.retryMs)
    );
  }
  const build = await addBuild(server, settings, origin, uploads, pace);
  output(env, "build-id", build.id);
  requireFiles(build, systems);
  const report = {
    settings,
    origin,
    version: settings.version || defaultVersion(origin),
    results: systems.map(({ id, name: name2 }) => ({
      system: id,
      name: name2,
      outcome: null,
      message: null,
      screenshots: []
    })),
    shareUrl: null,
    testUrl: null,
    linkDays
  };
  report.shareUrl = await share(server, settings, build.id, linkDays);
  output(env, "share-url", report.shareUrl);
  log(`Link to clean machines: ${report.shareUrl}`);
  let problem = null;
  try {
    if (settings.mode === "test") {
      problem = await test(env, server, report, build.id, pace);
    }
  } catch (error) {
    problem = error.message;
  }
  summary(env, markdown(report));
  await say(github, report);
  if (problem !== null) fail(problem);
}
async function findSystems(server, wanted) {
  const { items } = await server.call(
    "GET",
    "/systems?limit=200"
  );
  return wanted.map((id) => {
    const found = items.find((system) => system.id === id);
    if (!found) {
      throw new Error(
        `The server has no system ${id}. It has ${items.map((one) => one.id).join(", ") || "none"}`
      );
    }
    return found;
  });
}
async function allowedDays(server, settings) {
  const rules = await server.call("GET", "/share-rules");
  if (settings.anyone && !(rules.guests && rules.freshForAnyone)) {
    throw new Error(
      "anyone is on, but the server does not allow it. An admin turns on People without an account and New machines for anyone under Settings, Server"
    );
  }
  return Math.min(settings.linkDays, rules.maxDays);
}
async function addBuild(server, settings, origin, uploads, pace) {
  const ci = {
    repo: origin.repo,
    pullRequest: origin.pullRequest,
    branch: origin.branch,
    commit: origin.commit,
    author: origin.author,
    url: origin.url
  };
  let build = await server.call("POST", "/builds", {
    body: {
      uploads,
      name: settings.app,
      version: settings.version || defaultVersion(origin),
      ci
    },
    timeoutMs: 5 * 6e4
  });
  for (let waited = 0; build.state === "fetching" && waited < 200; waited++) {
    await sleep2(pace.retryMs);
    build = await server.call("GET", `/builds/${build.id}`);
  }
  if (build.state !== "ready") {
    throw new Error(
      `The server could not take the build: ${build.error?.message ?? build.state}`
    );
  }
  log(`Added the build ${build.id}`);
  return build;
}
function requireFiles(build, systems) {
  if (build.url !== null) return;
  const without = systems.flatMap(({ id, name: name2 }) => {
    const pick = build.picks.find((one) => one.system === id);
    return pick && pick.file === null ? [`${name2} (${pick.why})`] : [];
  });
  if (without.length > 0) {
    throw new Error(`No file of the build fits ${without.join(", ")}`);
  }
}
async function share(server, settings, build, days) {
  const { link: link2 } = await server.call("POST", "/shares", {
    body: {
      kind: "fresh",
      build,
      systems: settings.systems,
      // What machines live for in test mode is about the test, not the link.
      minutes: settings.mode === "link" ? settings.keep : 60,
      atOnce: Math.max(5, settings.systems.length),
      network: settings.network,
      anyone: settings.anyone,
      hours: days * 24
    }
  });
  return new URL(link2.startsWith("/") ? `${server.url}${link2}` : link2).href;
}
async function test(env, server, report, build, pace) {
  const { settings, results } = report;
  const made = await openTest(server, report, build, pace);
  const base = report.shareUrl.split("/s#")[0];
  report.testUrl = `${base}/tests/${made.id}`;
  output(env, "test-url", report.testUrl);
  log(`Opened ${report.testUrl}`);
  const stop = () => {
    void server.call("POST", `/tests/${made.id}/close`).catch(() => {
    }).finally(() => process.exit(1));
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
      const system = waited.test.machines.find((one) => one.id === machine.id)?.system.id;
      const result = results.find((one) => one.system === system);
      if (!result) continue;
      result.outcome = machine.outcome === "working" ? "timed_out" : machine.outcome;
      result.message = machine.message;
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (settings.keep === 0) {
      await server.call("POST", `/tests/${made.id}/close`).catch((error) => warn(`Not closed: ${error.message}`));
    }
  }
  await screenshots(server, made, results, base, pace);
  output(env, "outcome", outcome);
  output(env, "results", outcomes(results));
  for (const one of results) {
    log(`${one.name}: ${words(one.outcome ?? "")}. ${one.message ?? ""}`);
  }
  const bad = results.filter((one) => !opened(one.outcome));
  return bad.length === 0 ? null : `The app did not open on ${bad.map((one) => `${one.name} (${words(one.outcome ?? "")})`).join(", ")}`;
}
var outcomes = (results) => JSON.stringify(
  Object.fromEntries(
    results.map(({ system, outcome, message, screenshots: screenshots2 }) => [
      system,
      { outcome, message, screenshots: screenshots2 }
    ])
  )
);
async function openTest(server, { settings, version }, build, pace) {
  const body = {
    name: `${settings.app} ${version}`.slice(0, 100),
    build,
    systems: settings.systems.map((system) => ({ system })),
    network: { mode: settings.network },
    record: settings.record
  };
  if (settings.keep > 0) {
    body.lifetimeSeconds = (settings.timeoutMinutes + settings.keep) * 60;
  }
  const headers = { "Idempotency-Key": randomUUID2() };
  for (let tried = 1; ; tried++) {
    try {
      return await server.call("POST", "/tests", { body, headers });
    } catch (error) {
      if (error instanceof Refused && error.status === 400 && body.lifetimeSeconds !== void 0) {
        warn(`${error.message}, so the machines stay as long as it allows`);
        delete body.lifetimeSeconds;
        continue;
      }
      if (!(error instanceof Unreachable) || tried >= 3) throw error;
      await sleep2(pace.retryMs);
    }
  }
}
async function wait(server, id, minutes, pace) {
  const until = Date.now() + minutes * 6e4;
  let failures = 0;
  for (; ; ) {
    const left = Math.ceil((until - Date.now()) / 1e3);
    const timeout = Math.max(0, Math.min(60, left));
    try {
      const waited = await server.call(
        "GET",
        `/tests/${id}/wait?until=settled&timeout=${timeout}`,
        { timeoutMs: (timeout + 30) * 1e3 }
      );
      failures = 0;
      if (waited.done || left <= 0) return waited;
    } catch (error) {
      const passing = error instanceof Unreachable || error instanceof Refused && error.status >= 500;
      if (!passing || ++failures > 10) throw error;
      await sleep2(pace.retryMs);
    }
  }
}
async function screenshots(server, test2, results, base, pace) {
  try {
    let files = [];
    for (let tried = 0; tried < 15; tried++) {
      const { items } = await server.call(
        "GET",
        `/tests/${test2.id}/artifacts?limit=200`
      );
      files = items.filter(
        (file) => file.kind === "screenshot" && file.copyOf === null
      );
      const there = test2.machines.every(
        ({ id }) => files.some((file) => file.machine === id)
      );
      if (there && !files.some((file) => file.state === "arriving")) break;
      await sleep2(pace.retryMs / 3);
    }
    for (const machine of test2.machines) {
      const result = results.find((one) => one.system === machine.system.id);
      if (!result) continue;
      result.screenshots = files.filter((file) => file.machine === machine.id).filter((file) => file.state === "complete").slice(0, 5).map((file) => `${base}/api/v1/artifacts/${file.id}`);
    }
  } catch (error) {
    warn(`No screenshots: ${error.message}`);
  }
}
async function say(github, report) {
  const { settings, origin } = report;
  if (!settings.comment || origin.pullRequest === null) return;
  try {
    const done = await comment(
      github,
      origin.repo,
      origin.pullRequest,
      commentBody(report)
    );
    log(`Comment ${done} on pull request ${origin.pullRequest}`);
  } catch (error) {
    warn(
      `No comment on the pull request: ${error.message}. The job needs the permission pull-requests: write`
    );
  }
}

// src/index.ts
try {
  await run(process.env);
} catch (error) {
  fail(error.message);
}
