// The few things of GitHub's runner the action needs: inputs, outputs, the log
// and the job summary.
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

export type Env = Record<string, string | undefined>;

export function input(env: Env, name: string): string {
  return (env[`INPUT_${name.toUpperCase()}`] ?? "").trim();
}

/** One line without anything that could steer a terminal or the runner. */
export function clean(text: string): string {
  return text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, " ").replaceAll("##[", "## [");
}

const escape = (text: string) =>
  text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

// Much of what is printed comes from elsewhere, and a line that starts with
// two colons is a command to the runner.
export function log(text: string): void {
  const line = clean(text);
  console.log(line.trimStart().startsWith("::") ? `. ${line}` : line);
}

export function warn(message: string): void {
  console.log(`::warning::${escape(clean(message))}`);
}

export function fail(message: string): void {
  console.log(`::error::${escape(clean(message))}`);
  process.exitCode = 1;
}

/** Hides a secret in the log. */
export function mask(secret: string): void {
  console.log(`::add-mask::${escape(secret)}`);
}

export function output(env: Env, name: string, value: string): void {
  if (!env.GITHUB_OUTPUT) return;
  const end = `end_${randomUUID()}`;
  appendFileSync(env.GITHUB_OUTPUT, `${name}<<${end}\n${value}\n${end}\n`);
}

export function summary(env: Env, markdown: string): void {
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}
