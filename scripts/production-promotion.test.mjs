import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const revision = "a".repeat(40);
const pushCommand = "push origin " + revision + ":refs/heads/production";

function promote(t, failure, sha = revision) {
  const directory = mkdtempSync(join(tmpdir(), "bulkbets-promotion-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = join(directory, "commands");
  writeFileSync(join(directory, "git"), [
    "#!/bin/sh",
    "printf '%s\\n' \"$*\" >> \"$COMMAND_LOG\"",
    "count=$(grep -c '^push ' \"$COMMAND_LOG\")",
    'case "$FAILURE" in',
    '  transient) [ "$count" -eq 1 ] || exit 0 ;;',
    '  permanent) printf "%s\\n" "remote: error: GH006: Protected branch update failed for refs/heads/production." "remote: - Changes must be made through a pull request." >&2; exit 1 ;;',
    '  missing) printf "%s\\n" "remote: error: GH006: Protected branch update failed for refs/heads/production." "remote: - 4 of 4 required status checks are expected." >&2; exit 1 ;;',
    "esac",
    "printf '%s\\n' 'remote: error: GH006: Protected branch update failed for refs/heads/production.' 'remote: - Required status check \"deploy\" is in progress.' >&2",
    "exit 1",
  ].join("\n") + "\n", { mode: 0o700 });
  writeFileSync(join(directory, "sleep"), "#!/bin/sh\nprintf 'sleep %s\\n' \"$*\" >> \"$COMMAND_LOG\"\n", { mode: 0o700 });
  const result = spawnSync("sh", ["deploy/promote-web.sh", sha], {
    encoding: "utf8",
    env: { ...process.env, PATH: directory + ":" + process.env.PATH, COMMAND_LOG: log, FAILURE: failure },
  });
  return { ...result, commands: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
}

test("promotion retries the exact protected fast-forward after a check is still settling", (t) => {
  const result = promote(t, "transient");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.commands, [pushCommand, "sleep 5", pushCommand]);
});

test("promotion leaves unrelated branch protection failures in place", (t) => {
  const result = promote(t, "permanent");
  assert.equal(result.status, 1);
  assert.deepEqual(result.commands, [pushCommand]);
});

test("promotion fails after the bounded wait for missing required checks", (t) => {
  const result = promote(t, "missing");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /required checks did not settle/);
  assert.equal(result.commands.filter((command) => command === pushCommand).length, 6);
  assert.deepEqual(result.commands.filter((command) => command.startsWith("sleep")), ["sleep 5", "sleep 10", "sleep 20", "sleep 30", "sleep 30"]);
});

test("promotion rejects a short or malformed revision before contacting Git", (t) => {
  for (const revisionInput of ["invalid", revision + "\nextra"]) {
    const result = promote(t, "transient", revisionInput);
    assert.equal(result.status, 1);
    assert.deepEqual(result.commands, []);
  }
});
