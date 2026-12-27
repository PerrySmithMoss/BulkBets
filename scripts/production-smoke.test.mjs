import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { profile, verifyDeployment } from "./production-smoke.mjs";

const revision = "a".repeat(40);
const deployment = "https://bulkbets-fixture-perrysmithmoss-projects.vercel.app";
const hostname = new URL(deployment).hostname;
const healthBody = "A-OK!";

test("the release image waits for the fixture check on the candidate revision", () => {
  const pipeline = readFileSync(new URL("../.github/workflows/pipeline.yaml", import.meta.url), "utf8");
  const fixture = pipeline.match(/^  maintenance-fixture:\n([\s\S]*?)(?=^  \S)/m)?.[1];
  const publish = pipeline.match(/^  build-and-push-image:\n([\s\S]*?)(?=^  \S)/m)?.[1];
  assert.ok(fixture);
  assert.ok(publish);
  assert.doesNotMatch(fixture, /^    if:/m);
  assert.ok(fixture.includes("ref: ${{ github.event.pull_request.head.sha || github.sha }}"));
  assert.match(fixture, /git archive HEAD \| docker run/);
  assert.match(publish, /^    needs: \[e2e, maintenance-fixture\]$/m);
  const condition = publish.match(/^    if:([^\n]*\n(?:^      .+\n)*)/m)?.[1];
  assert.ok(condition);
  assert.doesNotMatch(condition, /always\(|failure\(|cancelled\(/);
});

test("the VPS deployment and smoke use a distinct environment from Vercel", () => {
  const pipeline = readFileSync(new URL("../.github/workflows/pipeline.yaml", import.meta.url), "utf8");
  const smoke = readFileSync(new URL("../.github/workflows/production-smoke.yml", import.meta.url), "utf8");
  const apiEnvironment = pipeline.match(/^    environment: (.+)$/m)?.[1];
  assert.equal(apiEnvironment, "VPS Production");
  assert.ok(smoke.includes(`API_ENVIRONMENT: ${apiEnvironment}`));
  assert.ok(smoke.includes('github.event.deployment.environment == \'Production\''));
  assert.ok(smoke.includes('workflows: [BulkBets Pipeline]'));
  assert.ok(smoke.includes('"$api_run" != "$EVENT_RUN"'));
});

test("the hosted reporter describes the state it publishes for each job and probe outcome", () => {
  const workflow = readFileSync(new URL("../.github/workflows/production-smoke.yml", import.meta.url), "utf8");
  const script = workflow.split("      - name: Record the result for this deployment\n")[1].split("        run: |\n")[1];
  assert.ok(script);
  const ghFixture = 'gh() { for arg in "$@"; do case "$arg" in state=*|description=*) printf "%s\\n" "$arg" >&2;; esac; done; }\n';
  for (const [JOB, PROBE, state] of [
    ["success", "success", "success"],
    ["failure", "failure", "failure"],
    ["failure", "skipped", "pending"],
    ["cancelled", "failure", "pending"],
    ["failure", "", "pending"],
  ]) {
    const result = spawnSync("bash", ["-c", ghFixture + script], {
      env: { ...process.env, JOB, PROBE },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stderr.trimEnd().split("\n").sort(), [
      "description=Public release smoke: " + state,
      "state=" + state,
    ]);
  }
});

function responses(overrides = {}) {
  return async (url, options) => {
    assert.equal(options.redirect, "manual");
    assert.equal(options.cache, "no-store");
    if (profile.health.some(([origin, path]) => url.origin === origin && url.pathname === path)) {
      return new Response(healthBody, {
        status: overrides.apiStatus ?? 200,
        headers: { "x-app-revision": overrides.apiRevision ?? revision },
      });
    }
    const marker = profile.pages.find(([path]) => path === url.pathname)?.[1];
    assert.ok(marker);
    if (profile.protectedDeployment) assert.equal(url.origin, profile.publicOrigin);
    else assert.ok([profile.publicOrigin, deployment].includes(url.origin));
    return new Response(overrides.body ?? marker, {
      headers: {
        "x-app-revision": overrides.webRevision ?? revision,
        "x-app-deployment": overrides.webDeployment ?? hostname,
      },
    });
  };
}

test("verified public web journey and API health identify the selected deployment", async () => {
  assert.deepEqual(await verifyDeployment(profile, deployment, revision, responses()), {
    result: "passed", revision, deploymentUrl: deployment, origin: profile.publicOrigin,
  });
});

test("the public alias cannot pass on a stale web SHA or another deployment at the same SHA", async () => {
  await assert.rejects(verifyDeployment(profile, deployment, revision, responses({ webRevision: "b".repeat(40) })),
    /Web serves a different revision/);
  await assert.rejects(verifyDeployment(profile, deployment, revision, responses({ webDeployment: "stale.vercel.app" })),
    /Web serves a different deployment/);
});

test("stale API, unavailable API and off-journey web output fail", async () => {
  await assert.rejects(verifyDeployment(profile, deployment, revision, responses({ apiRevision: "b".repeat(40) })),
    /API serves a different revision/);
  await assert.rejects(verifyDeployment(profile, deployment, revision, responses({ apiStatus: 503 })), /HTTP 200/);
  await assert.rejects(verifyDeployment(profile, deployment, revision, responses({ body: "Unavailable" })),
    /expected app content/);
  await assert.rejects(verifyDeployment(profile, "https://example.org", revision, responses()), /Unexpected deployment URL/);
});

test("ignores markers inside comments and does not join markup across comments", async () => {
  const marker = profile.pages[0][1];
  const firstPage = { ...profile, pages: [profile.pages[0]] };
  const splitAt = Math.floor(marker.length / 2);
  for (const body of [
    `<!-- ${marker} -->`,
    `<!-- ${marker}`,
    `${marker.slice(0, splitAt)}<!-- omitted -->${marker.slice(splitAt)}`,
  ]) {
    await assert.rejects(
      verifyDeployment(firstPage, deployment, revision, responses({ body })),
      /expected app content/,
    );
  }
  const before = "<!-- a comment -->";
  await verifyDeployment(firstPage, deployment, revision, responses({ body: before + marker }));
});
