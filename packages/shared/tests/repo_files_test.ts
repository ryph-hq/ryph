// Which paths name a file inside a repository (src/repo_files.ts).

import { test } from "bun:test";
import { assertEquals } from "@std/assert";
import { DEFAULT_DOCKERFILE, isRepoFilePath } from "../src/repo_files.ts";

test("a repo file path is plain segments from the root, and nothing that leaves it", () => {
  for (const ok of [DEFAULT_DOCKERFILE, "Dockerfile", "envs/web-app/Dockerfile", "a/b.c/D"]) {
    assertEquals(isRepoFilePath(ok), true, ok);
  }
  const refused = [
    "",
    "/a",
    "a/",
    "a//b",
    ".",
    "a/../b",
    "./a",
    ".git/config",
    "a/.GIT/b",
    "-f",
    ":(top)a",
    "a b",
    "a\nb",
    "$(x)",
    "a".repeat(256),
  ];
  for (const bad of refused) assertEquals(isRepoFilePath(bad), false, bad);
});
