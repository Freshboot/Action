// Finds the files of the build. They may come from a fork, so nothing outside
// the workspace is ever read.
import { globSync, lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export interface Found {
  path: string;
  name: string;
  size: number;
}

/** The most files one build takes. */
const MOST = 50;

export function findFiles(
  patterns: string[],
  workspace: string,
  temp: string | undefined,
): Found[] {
  const roots = [workspace, temp]
    .filter((root) => root !== undefined)
    .map((root) => realpathSync(root));
  const inside = (file: string) =>
    roots.some((root) => file.startsWith(root + path.sep));
  const found = new Map<string, Found>();
  for (const pattern of patterns) {
    const matches = globSync(
      process.platform === "win32" ? pattern.replaceAll("\\", "/") : pattern,
      { cwd: workspace },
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
