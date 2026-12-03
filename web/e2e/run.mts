import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const composeArgs = [
  "compose",
  "-p",
  "bulkbets-e2e",
  "-f",
  "docker-compose.e2e.yaml",
];
function compose(args: readonly string[]): void {
  const result = spawnSync("docker", [...composeArgs, ...args], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error || result.status !== 0)
    throw result.error ?? new Error(`docker compose ${args.join(" ")} failed`);
}

let status = 1;
try {
  compose(["down", "--volumes", "--remove-orphans"]);
  compose(["up", "--build", "--wait", "--wait-timeout", "180"]);
  compose(["logs", "--no-color", "provision-tests", "provision", "store-tests"]);
  compose([
    "exec",
    "-T",
    "db",
    "psql",
    "-U",
    "admin",
    "-d",
    "bulk_bets",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    readFileSync(new URL("../../scripts/fixture-markets.sql", import.meta.url), "utf8"),
  ]);
  const test = spawnSync(
    "npx",
    ["playwright", "test", ...process.argv.slice(2)],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      stdio: "inherit",
    },
  );
  status = test.status ?? 1;
} catch (error) {
  console.error(error);
} finally {
  try {
    if (status !== 0) compose(["logs", "--tail", "100"]);
    compose(["down", "--volumes", "--remove-orphans"]);
  } catch (error) {
    console.error(error);
    status = 1;
  }
}
process.exitCode = status;
