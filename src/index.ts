import { fail } from "./actions.ts";
import { run } from "./run.ts";

try {
  await run(process.env);
} catch (error) {
  fail((error as Error).message);
}
