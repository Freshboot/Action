// The inputs of action.yml, checked before anything is sent.
import { input, type Env } from "./actions.ts";

export interface Settings {
  url: string;
  token: string;
  files: string[];
  systems: string[];
  mode: "link" | "test";
  app: string;
  /** Empty takes one from the pull request, the tag or the branch. */
  version: string;
  network: "internet" | "off";
  record: boolean;
  /** Minutes. In link mode how long a machine lives, in test mode how long they stay open after the result. */
  keep: number;
  timeoutMinutes: number;
  comment: boolean;
  anyone: boolean;
  linkDays: number;
  githubToken: string;
}

const SYSTEM = /^[a-z0-9][a-z0-9.-]{0,63}$/;

export function readSettings(env: Env): Settings {
  const oneOf = <T extends string>(name: string, ...allowed: [T, ...T[]]) => {
    const value = input(env, name) || allowed[0];
    if (!allowed.includes(value as T)) {
      throw new Error(`${name} is ${allowed.join(" or ")}, not ${value}`);
    }
    return value as T;
  };
  const flag = (name: string, unset: boolean) => {
    const value = input(env, name).toLowerCase();
    if (value === "") return unset;
    if (["true", "on", "yes"].includes(value)) return true;
    if (["false", "off", "no"].includes(value)) return false;
    throw new Error(`${name} is on or off, not ${value}`);
  };
  const number = (name: string, unset: number, least: number, most: number) => {
    const value = input(env, name);
    if (value === "") return unset;
    const read = Number(value);
    if (!/^\d+$/.test(value) || read < least || read > most) {
      throw new Error(`${name} is a number from ${least} to ${most}`);
    }
    return read;
  };
  const list = (name: string, between: RegExp) => [
    ...new Set(
      input(env, name)
        .split(between)
        .map((one) => one.trim())
        .filter(Boolean),
    ),
  ];

  const url = address(input(env, "url"));
  const token = input(env, "token");
  if (!token) {
    throw new Error(
      "token is empty. Pull requests from forks get no secrets, see https://github.com/Freshboot/Action#pull-requests-from-forks",
    );
  }
  const files = list("files", /[,\n]/);
  if (files.length === 0) throw new Error("files is empty");
  const systems = list("systems", /[,\s]+/);
  // A link opens at most 10.
  if (systems.length === 0 || systems.length > 10) {
    throw new Error(
      "systems takes 1 to 10 systems, like windows-11, debian-13",
    );
  }
  const unclear = systems.find((id) => !SYSTEM.test(id));
  if (unclear !== undefined) {
    throw new Error(
      `${unclear} is not the id of a system, like windows-11 or debian-13`,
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
    keep:
      mode === "link"
        ? number("keep", 60, 1, 43_200)
        : number("keep", 0, 0, 43_200),
    timeoutMinutes: number("timeout", 20, 1, 360),
    comment: flag("comment", true),
    anyone: flag("anyone", false),
    linkDays: number("link-days", 14, 1, 3650),
    githubToken: input(env, "github-token"),
  };
}

function address(value: string): string {
  if (!value) throw new Error("url is empty, it is the address of your server");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      "url is not an address, like https://freshboot.example.com",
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
