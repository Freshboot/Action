// dist/ is what GitHub runs, so it must be what src/ builds.
import { execSync } from "node:child_process";
import fs from "node:fs";
import process from "node:process";

const built = "dist/index.js";
const before = fs.readFileSync(built, "utf8");
execSync("npm run build", { stdio: "inherit" });
if (fs.readFileSync(built, "utf8") !== before) {
  console.error("dist/ is not up to date. Run npm run build and commit it.");
  process.exit(1);
}
