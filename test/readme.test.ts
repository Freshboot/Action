import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { it } from "node:test";

const root = path.join(import.meta.dirname, "..");
const read = (file: string) =>
  fs.readFileSync(path.join(root, file), "utf8").replaceAll("\r\n", "\n");

// The examples are linted as files, the README has to show the same.
it("shows the examples as they are", () => {
  for (const file of [
    "examples/fork-build.yml",
    "examples/fork-freshboot.yml",
  ]) {
    assert.ok(
      read("README.md").includes(`\`\`\`yaml\n${read(file)}\`\`\``),
      file,
    );
  }
});

it("lists every input and output of action.yml", () => {
  const readme = read("README.md");
  const names = [...read("action.yml").matchAll(/^  ([a-z][a-z-]*):$/gm)];
  assert.ok(names.length > 10);
  for (const [, name] of names) {
    assert.ok(readme.includes(`| \`${name}\``), name);
  }
});
