// Where the run comes from, and the one comment on its pull request.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { clean, type Env } from "./actions.ts";

export interface Origin {
  repo: string;
  pullRequest: number | null;
  branch: string | null;
  commit: string | null;
  author: string | null;
  tag: string | null;
  /** The pull request, or else the run. */
  url: string;
  runUrl: string;
}

export class GitHub {
  readonly #api: string;
  readonly #token: string;

  constructor(env: Env, token: string) {
    this.#api = env.GITHUB_API_URL || "https://api.github.com";
    this.#token = token;
  }

  async call<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(`${this.#api}${path}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "freshboot-action",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(this.#token && { Authorization: `Bearer ${this.#token}` }),
        ...(body && { "Content-Type": "application/json" }),
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const said = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new Error(
        `GitHub answered ${response.status}: ${clean(said.message ?? "")}`,
      );
    }
    return (await response.json()) as T;
  }
}

interface PullRequest {
  number: number;
  html_url: string;
  head: {
    ref: string;
    sha: string;
    repo: { full_name: string } | null;
  };
  user: { login: string } | null;
}

interface WorkflowRun {
  event: string;
  head_branch: string | null;
  head_sha: string;
  head_repository: { full_name: string; owner: { login: string } } | null;
  html_url: string;
  actor: { login: string } | null;
}

/** Names come from whoever opened the pull request. */
function name(value: string | null | undefined, most: number): string | null {
  const read = (value ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "");
  return read.slice(0, most) || null;
}

const hex = (value: string | undefined) =>
  value && /^[0-9a-f]{7,64}$/.test(value) ? value : null;

const fromPull = (pull: PullRequest, repo: string, runUrl: string): Origin => ({
  repo,
  pullRequest: pull.number,
  branch: name(pull.head.ref, 255),
  commit: hex(pull.head.sha),
  author: name(pull.user?.login, 100),
  tag: null,
  url: pull.html_url,
  runUrl,
});

/** Reads the event. A string says why there is nothing to do. */
export async function findOrigin(
  env: Env,
  github: GitHub,
): Promise<Origin | string> {
  const repo = env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("This only runs in GitHub Actions");
  const runUrl = `${env.GITHUB_SERVER_URL}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const event = env.GITHUB_EVENT_PATH
    ? (JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as {
        pull_request?: PullRequest;
        workflow_run?: WorkflowRun;
      })
    : {};
  if (event.pull_request) return fromPull(event.pull_request, repo, runUrl);

  const run = event.workflow_run;
  if (run?.event.startsWith("pull_request")) {
    // The event names no pull request when it comes from a fork.
    const head = run.head_repository;
    if (!head || !run.head_branch) {
      return "The repository of the pull request is gone";
    }
    const query = new URLSearchParams({
      head: `${head.owner.login}:${run.head_branch}`,
      state: "open",
    });
    const open = await github.call<PullRequest[]>(
      "GET",
      `/repos/${repo}/pulls?${query}`,
    );
    const pulls = open.filter(
      (pull) => pull.head.repo?.full_name === head.full_name,
    );
    const pull = pulls.find((one) => one.head.sha === run.head_sha);
    if (pull) return fromPull(pull, repo, runUrl);
    return pulls.length > 0
      ? "A newer commit is on the pull request, its own run opens it"
      : "There is no open pull request for this run";
  }
  if (run) {
    return {
      repo,
      pullRequest: null,
      branch: name(run.head_branch, 255),
      commit: hex(run.head_sha),
      author: name(run.actor?.login, 100),
      tag: null,
      url: run.html_url,
      runUrl,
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
    runUrl,
  };
}

/** The version of a build nobody gave one. */
export function defaultVersion(origin: Origin): string {
  const short = origin.commit?.slice(0, 7);
  if (origin.pullRequest !== null) {
    return `pr${origin.pullRequest}${short ? `-${short}` : ""}`;
  }
  if (origin.tag) return origin.tag;
  const branch = origin.branch?.slice(0, 56) ?? "build";
  return short ? `${branch}-${short}` : branch;
}

/** Each app has its own comment, so two apps of one repo don't fight. */
export const marker = (app: string) =>
  `<!-- freshboot:${createHash("sha256").update(app).digest("hex").slice(0, 16)} -->`;

interface Comment {
  id: number;
  body?: string;
  user: { type: string } | null;
  author_association: string;
}

const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"];

/** Writes the comment, or changes the one an earlier run wrote. */
export async function comment(
  github: GitHub,
  repo: string,
  pullRequest: number,
  body: string,
): Promise<"added" | "updated"> {
  const start = body.slice(0, body.indexOf("\n"));
  const comments = `/repos/${repo}/issues/${pullRequest}/comments`;
  for (let page = 1; page <= 10; page++) {
    const some = await github.call<Comment[]>(
      "GET",
      `${comments}?per_page=100&page=${page}`,
    );
    // Anyone may write the marker, so only a bot's or a maintainer's counts.
    const own = some.find(
      (one) =>
        one.body?.startsWith(start) &&
        (one.user?.type === "Bot" || TRUSTED.includes(one.author_association)),
    );
    if (own) {
      await github.call("PATCH", `/repos/${repo}/issues/comments/${own.id}`, {
        body,
      });
      return "updated";
    }
    if (some.length < 100) break;
  }
  await github.call("POST", comments, { body });
  return "added";
}
