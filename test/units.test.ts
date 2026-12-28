import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { clean } from "../src/actions.ts";
import { findFiles } from "../src/files.ts";
import {
  comment,
  defaultVersion,
  findOrigin,
  GitHub,
  marker,
} from "../src/github.ts";
import { code, link } from "../src/report.ts";
import { explain, Freshboot } from "../src/server.ts";
import { readSettings } from "../src/settings.ts";
import { closed, folder, Reply, serve } from "./mock.ts";

const inputs = (given: Record<string, string> = {}) => ({
  GITHUB_REPOSITORY: "someone/notes",
  INPUT_URL: "https://freshboot.example.com/",
  INPUT_TOKEN: "fbk_x",
  INPUT_FILES: "dist/*.exe, dist/*.deb\nout/app.apk",
  INPUT_SYSTEMS: "windows-11, debian-13 debian-13",
  ...given,
});

describe("inputs", () => {
  it("has defaults", () => {
    const read = readSettings(inputs());
    assert.equal(read.url, "https://freshboot.example.com");
    assert.deepEqual(read.files, ["dist/*.exe", "dist/*.deb", "out/app.apk"]);
    assert.deepEqual(read.systems, ["windows-11", "debian-13"]);
    assert.deepEqual(
      [read.mode, read.app, read.network, read.keep, read.comment, read.anyone],
      ["link", "notes", "internet", 60, true, false],
    );
  });

  it("closes the machines of a test unless told to keep them", () => {
    assert.equal(readSettings(inputs({ INPUT_MODE: "test" })).keep, 0);
    const kept = inputs({ INPUT_MODE: "test", INPUT_KEEP: "30" });
    assert.equal(readSettings(kept).keep, 30);
    assert.equal(readSettings(inputs({ INPUT_COMMENT: "off" })).comment, false);
  });

  it("says what is wrong", () => {
    const wrong: [Record<string, string>, RegExp][] = [
      [{ INPUT_URL: "freshboot.example.com" }, /url is not an address/],
      [{ INPUT_URL: "ftp://x" }, /https/],
      [{ INPUT_URL: "https://a:b@x" }, /only the address/],
      [{ INPUT_TOKEN: "" }, /forks get no secrets/],
      [{ INPUT_FILES: " " }, /files is empty/],
      [{ INPUT_SYSTEMS: "Windows 11" }, /not the id of a system/],
      [{ INPUT_MODE: "both" }, /link or test/],
      [{ INPUT_KEEP: "0" }, /keep is a number from 1/],
      [{ INPUT_TIMEOUT: "soon" }, /timeout is a number/],
      [{ INPUT_ANYONE: "maybe" }, /on or off/],
    ];
    for (const [given, message] of wrong) {
      assert.throws(() => readSettings(inputs(given)), message);
    }
  });
});

describe("files", () => {
  const workspace = folder();
  const outside = folder();
  after(() => {
    fs.rmSync(workspace, { recursive: true });
    fs.rmSync(outside, { recursive: true });
  });
  fs.mkdirSync(path.join(workspace, "dist"));
  fs.writeFileSync(path.join(workspace, "dist/app.deb"), "deb");
  fs.writeFileSync(path.join(workspace, "dist/app.exe"), "exe!");
  fs.writeFileSync(path.join(workspace, "dist/empty.rpm"), "");
  fs.writeFileSync(path.join(outside, "secret.deb"), "secret");

  it("finds each file once", () => {
    const found = findFiles(["dist/*.deb", "dist/app.*"], workspace, undefined);
    assert.deepEqual(
      found.map(({ name, size }) => [name, size]),
      [
        ["app.deb", 3],
        ["app.exe", 4],
      ],
    );
  });

  it(
    "takes backslashes on Windows",
    { skip: process.platform !== "win32" },
    () => {
      assert.equal(findFiles(["dist\\*.deb"], workspace, undefined).length, 1);
    },
  );

  it("fails without a match and for an empty file", () => {
    assert.throws(
      () => findFiles(["dist/*.apk"], workspace, undefined),
      /No file matches dist\/\*\.apk/,
    );
    assert.throws(
      () => findFiles(["dist/empty.rpm"], workspace, undefined),
      /is empty/,
    );
  });

  it("reads nothing outside the workspace", () => {
    const secret = path.join(outside, "secret.deb");
    assert.throws(
      () => findFiles([secret], workspace, undefined),
      /outside the workspace/,
    );
    // The folder for temporary files of the runner is fine.
    assert.equal(findFiles([secret], workspace, outside).length, 1);
  });

  it("follows no link out", { skip: process.platform === "win32" }, () => {
    fs.symlinkSync(
      path.join(outside, "secret.deb"),
      path.join(workspace, "linked.deb"),
    );
    fs.symlinkSync(outside, path.join(workspace, "away"));
    assert.throws(
      () => findFiles(["linked.deb"], workspace, undefined),
      /No file matches/,
    );
    assert.throws(
      () => findFiles(["away/secret.deb"], workspace, undefined),
      /outside the workspace/,
    );
  });
});

const pull = {
  number: 7,
  html_url: "https://github.com/someone/notes/pull/7",
  head: {
    ref: "fix‮evil",
    sha: "abcdef0123456789abcdef0123456789abcdef01",
    repo: { full_name: "stranger/notes" },
  },
  user: { login: "stranger" },
};

function eventEnv(event: object, more: Record<string, string> = {}) {
  const file = path.join(folder(), "event.json");
  fs.writeFileSync(file, JSON.stringify(event));
  return {
    GITHUB_REPOSITORY: "someone/notes",
    GITHUB_EVENT_PATH: file,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "42",
    ...more,
  };
}

describe("where a run comes from", () => {
  const nowhere = new GitHub({ GITHUB_API_URL: "http://127.0.0.1:1" }, "");

  it("takes the commit of a pull request, not the merge of it", async () => {
    const env = eventEnv(
      { pull_request: pull },
      { GITHUB_SHA: "f".repeat(40) },
    );
    const origin = await findOrigin(env, nowhere);
    assert.ok(typeof origin !== "string");
    assert.equal(origin.branch, "fixevil");
    assert.equal(origin.url, pull.html_url);
    assert.equal(defaultVersion(origin), "pr7-abcdef0");
  });

  it("knows tags and branches", async () => {
    const push = { GITHUB_SHA: "a".repeat(40), GITHUB_ACTOR: "someone" };
    const tag = await findOrigin(
      eventEnv({}, { ...push, GITHUB_REF_TYPE: "tag", GITHUB_REF_NAME: "v2" }),
      nowhere,
    );
    assert.ok(typeof tag !== "string");
    assert.equal(tag.pullRequest, null);
    assert.equal(defaultVersion(tag), "v2");
    const branch = await findOrigin(
      eventEnv(
        {},
        {
          ...push,
          GITHUB_REF_TYPE: "branch",
          GITHUB_REF_NAME: "x".repeat(200),
        },
      ),
      nowhere,
    );
    assert.ok(typeof branch !== "string");
    assert.equal(defaultVersion(branch), `${"x".repeat(56)}-aaaaaaa`);
    assert.equal(
      branch.url,
      "https://github.com/someone/notes/actions/runs/42",
    );
  });

  it("finds the pull request of a fork's run", async () => {
    let open = [pull];
    const api = await serve({ "GET /repos/someone/notes/pulls": () => open });
    after(() => api.close());
    const github = new GitHub({ GITHUB_API_URL: api.url }, "t");
    const env = eventEnv({
      workflow_run: {
        event: "pull_request",
        head_branch: "fix",
        head_sha: pull.head.sha,
        head_repository: {
          full_name: "stranger/notes",
          owner: { login: "stranger" },
        },
      },
    });
    const origin = await findOrigin(env, github);
    assert.ok(typeof origin !== "string");
    assert.equal(origin.pullRequest, 7);
    assert.match(api.asked[0]!.path, /head=stranger%3Afix&state=open/);

    open = [{ ...pull, head: { ...pull.head, sha: "b".repeat(40) } }];
    assert.match(String(await findOrigin(env, github)), /newer commit/);
    open = [{ ...pull, head: { ...pull.head, repo: { full_name: "a/b" } } }];
    assert.match(String(await findOrigin(env, github)), /no open pull request/);
  });
});

describe("the comment", () => {
  const body = `${marker("notes")}\nhello`;
  const list = "GET /repos/someone/notes/issues/7/comments";

  it("is added once and then changed", async () => {
    const comments: object[] = [
      // Somebody else wrote the marker to take the place.
      {
        id: 1,
        body: `${marker("notes")}\nmine`,
        user: { type: "User" },
        author_association: "NONE",
      },
    ];
    const api = await serve({
      [list]: () => comments,
      "POST /repos/someone/notes/issues/7/comments": () => new Reply(201),
      "PATCH /repos/someone/notes/issues/comments/2": () => ({}),
    });
    after(() => api.close());
    const github = new GitHub({ GITHUB_API_URL: api.url }, "t");
    assert.equal(await comment(github, "someone/notes", 7, body), "added");
    comments.push({
      id: 2,
      body,
      user: { type: "Bot" },
      author_association: "NONE",
    });
    assert.equal(await comment(github, "someone/notes", 7, body), "updated");
    assert.notEqual(marker("notes"), marker("other"));
  });
});

describe("text from elsewhere", () => {
  it("stays in its place", () => {
    assert.equal(code("a`b|c\n@all"), "`a'b\\|c @all`");
    assert.equal(clean("one\r\n::stop ##[group]x"), "one ::stop ## [group]x");
    assert.equal(
      link("x", "https://a.example/(1)"),
      "[x](https://a.example/%281%29)",
    );
    assert.throws(() => link("x", "not an address"));
  });
});

describe("a server that can't be reached", () => {
  it("says why and what to do", async () => {
    const url = await closed();
    await assert.rejects(
      () => new Freshboot(url, "fbk_x").check(2, 1),
      (error: Error) => {
        const { host } = new URL(url);
        assert.ok(
          error.message.startsWith(
            `Can't reach the Freshboot server at ${url}: nothing answers at ${host}.`,
          ),
          error.message,
        );
        assert.match(error.message, /public address.*Tailscale/);
        return true;
      },
    );
    const failed = (code: string) =>
      explain(
        "https://fresh.internal",
        Object.assign(new Error("fetch failed"), { cause: { code } }),
      );
    assert.match(failed("ENOTFOUND"), /name fresh\.internal is not known/);
    assert.match(failed("UND_ERR_CONNECT_TIMEOUT"), /did not answer in time/);
    assert.match(failed("SELF_SIGNED_CERT_IN_CHAIN"), /NODE_EXTRA_CA_CERTS/);
  });

  it("tells another web server from Freshboot", async () => {
    const other = await serve({ "GET /api/v1/health": () => new Reply(404) });
    const moved = await serve({
      "GET /api/v1/health": () =>
        new Reply(301, {}, { Location: "https://elsewhere.example/" }),
    });
    after(() => {
      other.close();
      moved.close();
    });
    await assert.rejects(
      () => new Freshboot(other.url, "x").check(),
      /no Freshboot server/,
    );
    await assert.rejects(
      () => new Freshboot(moved.url, "x").check(),
      /redirects to https:\/\/elsewhere\.example/,
    );
  });
});
