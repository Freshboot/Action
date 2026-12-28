// What the run says about itself, in the job summary and on the pull request.
import { clean } from "./actions.ts";
import { marker, type Origin } from "./github.ts";
import type { Settings } from "./settings.ts";

export interface Result {
  system: string;
  name: string;
  /** Null when nothing opened it. */
  outcome: string | null;
  message: string | null;
  screenshots: string[];
}

export interface Report {
  settings: Settings;
  origin: Origin;
  version: string;
  results: Result[];
  shareUrl: string | null;
  testUrl: string | null;
  linkDays: number;
}

const WORDS: Record<string, string> = {
  opened: "App opened",
  ready: "Ready",
  working: "Still working",
  closed: "Closed before it finished",
  timed_out: "Took too long",
  problem: "Something went wrong",
  not_opened: "App did not open",
  install_failed: "Install failed",
  crashed: "App crashed",
};

export const words = (outcome: string) => WORDS[outcome] ?? "Unknown";

export const opened = (outcome: string | null) =>
  outcome === "opened" || outcome === "ready";

/**
 * Text that somebody else chose. As code it makes no link, mentions nobody and
 * stays in its cell.
 */
export function code(text: string, most = 100): string {
  const short = clean(text).replaceAll("`", "'").trim().slice(0, most);
  return `\`${short.replaceAll("|", "\\|") || " "}\``;
}

export function link(text: string, url: string): string {
  const safe = new URL(url).href.replace(
    /[()<>|]/g,
    (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `[${text}](${safe})`;
}

const plain = (text: string) => clean(text).replace(/[\\`*_[\]<>|@#]/g, "");

function table(results: Result[]): string[] {
  return [
    "| System | Result | Screenshots |",
    "| --- | --- | --- |",
    ...results.map((one) => {
      const why =
        one.message && !opened(one.outcome) ? ` ${code(one.message, 200)}` : "";
      const shots = one.screenshots
        .map((url, at) => link(String(at + 1), url))
        .join(" ");
      return `| ${plain(one.name)} | ${words(one.outcome ?? "")}${why} | ${shots} |`;
    }),
  ];
}

export function markdown(report: Report): string {
  const { settings, origin, results, shareUrl, testUrl } = report;
  const lines = [`### Freshboot: ${code(settings.app)}`, ""];
  if (shareUrl) {
    lines.push(link("Open on clean machines", shareUrl), "");
  }
  if (results.some(({ outcome }) => outcome !== null)) {
    lines.push(...table(results), "");
  } else {
    lines.push(
      `Systems: ${results.map(({ name }) => plain(name)).join(", ")}`,
      "",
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
      settings.anyone
        ? `Anyone with the link can use it for ${days}.`
        : `The link works for ${days} and asks you to sign in to the server.`,
    );
  }
  return lines.join("\n");
}

export const commentBody = (report: Report) =>
  `${marker(report.settings.app)}\n${markdown(report)}`;
