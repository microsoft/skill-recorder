import assert from "node:assert/strict";
import { test } from "node:test";

import { createUpdateCheck, getReleaseUpdate, isNewerVersion } from "./update-check";

const release = { tag_name: "v0.10.0", draft: false, prerelease: false, html_url: "https://example.com" };

test("stable versions use numeric precedence and skip drafts and prereleases", () => {
  assert.equal(isNewerVersion("0.10.0", "0.9.4"), true);
  assert.equal(isNewerVersion("1.0.0", "0.99.99"), true);
  assert.equal(isNewerVersion("0.9.5", "0.9.4"), true);
  assert.equal(isNewerVersion("0.9.4", "0.9.4"), false);
  assert.equal(isNewerVersion("0.9.3", "0.9.4"), false);
  assert.equal(getReleaseUpdate({ ...release, prerelease: true, tag_name: "v1.0.0-rc.1" }, "0.9.4"), undefined);
  assert.equal(getReleaseUpdate({ ...release, draft: true }, "0.9.4"), undefined);
  for (const tag of ["v0.010.0", "v0.10.0\n", "v0.10", "v0.10.0/other", "0.10.0", null]) {
    assert.throws(() => getReleaseUpdate({ ...release, tag_name: tag }, "0.9.4"));
  }
  assert.deepEqual(getReleaseUpdate(release, "0.9.4"), {
    version: "0.10.0", url: "https://github.com/microsoft/skill-recorder/releases/tag/v0.10.0",
  });
});

test("automatic notifications are deduplicated across restarts; manual checks still report the update", async () => {
  let stored: string | undefined;
  const shown: boolean[] = [];
  const options: Parameters<typeof createUpdateCheck>[0] = {
    disabled: false,
    version: "0.9.4",
    fetchRelease: async (input, init) => {
      assert.equal(input, "https://api.github.com/repos/microsoft/skill-recorder/releases/latest");
      assert.equal(init?.redirect, "error");
      assert.equal(init?.credentials, "omit");
      return Response.json(release);
    },
    readNotifiedVersion: async () => stored,
    writeNotifiedVersion: async (version) => { stored = version; },
    notify: (_, manual) => { shown.push(manual); },
    upToDate: () => assert.fail("unexpected up-to-date notice"),
    warn: (error) => { throw error; },
  };
  await createUpdateCheck(options)();
  await createUpdateCheck(options)();
  await createUpdateCheck(options)(true);
  assert.equal(stored, "0.10.0");
  assert.deepEqual(shown, [false, true]);
});

test("opt-out and offline failures are silent; a manual equal-version check reports up to date", async () => {
  let requests = 0;
  let warnings = 0;
  let upToDate = 0;
  const options: Parameters<typeof createUpdateCheck>[0] = {
    disabled: false,
    version: "0.10.0",
    fetchRelease: async () => { requests++; return Response.json(release); },
    readNotifiedVersion: async () => undefined,
    writeNotifiedVersion: async () => assert.fail("unexpected write"),
    notify: () => assert.fail("unexpected notification"),
    upToDate: () => { upToDate++; },
    warn: () => { warnings++; },
  };
  await createUpdateCheck({ ...options, disabled: true })(true);
  assert.equal(requests, 0);
  await createUpdateCheck(options)();
  assert.equal(upToDate, 0);
  const check = createUpdateCheck(options);
  await Promise.all([check(), check(true)]);
  assert.equal(upToDate, 1);
  assert.equal(requests, 2);
  await createUpdateCheck({ ...options, fetchRelease: async () => { throw new Error("offline"); } })(true);
  await createUpdateCheck({ ...options, fetchRelease: async () => new Response(null, { status: 429 }) })(true);
  assert.equal(upToDate, 1);
  assert.equal(warnings, 2);
});
