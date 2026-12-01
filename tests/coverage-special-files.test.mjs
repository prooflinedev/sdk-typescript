import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readCoverageFiles } from "../dist/coverage.js";

const tested_sha = "a".repeat(40);

test("coverage reports must be regular files, not directories", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "proofline-regular-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "report-dir"));
  await assert.rejects(
    readCoverageFiles({ tested_sha, root, files: ["report-dir"] }),
    { name: "TypeError", message: /report-dir must be a regular file/ },
  );
});

test("coverage reports cannot be character devices", async (t) => {
  if (process.platform === "win32") return t.skip("POSIX character device");
  const root = await mkdtemp(join(tmpdir(), "proofline-regular-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  // stat(/dev/null).size is 0; the old implementation read and uploaded it.
  await assert.rejects(
    readCoverageFiles({
      tested_sha,
      root,
      files: [{ path: "/dev/null", name: "unexpected/lcov.info" }],
    }),
    { name: "TypeError", message: /unexpected\/lcov.info must be a regular file/ },
  );
});

test("coverage reports reject symlinks to non-regular paths", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "proofline-regular-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "report-dir"));
  try {
    await symlink("report-dir", join(root, "report-link"), "dir");
  } catch (error) {
    if (error.code === "EPERM" || error.code === "EACCES")
      return t.skip("symlinks unavailable");
    throw error;
  }
  await assert.rejects(
    readCoverageFiles({ tested_sha, root, files: ["report-link"] }),
    { name: "TypeError", message: /report-link must be a regular file/ },
  );
});

test("regular coverage files remain lossless", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "proofline-regular-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = "\ufeffSF:src/main.ts\r\nDA:1,1\r\nend_of_record\r\n";
  await writeFile(join(root, "lcov.info"), content);
  assert.deepEqual(
    await readCoverageFiles({ tested_sha, root, files: ["lcov.info"] }),
    { tested_sha, reports: [{ name: "lcov.info", content }] },
  );
});
