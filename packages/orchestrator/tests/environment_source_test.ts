// Where a workspace's Dockerfile comes from: any path in a member, or in a connected repo that is
// no member at all. What it builds, what a run sees of it, when it builds again, and who may pick.

import { test } from "bun:test";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { onBranchUpdated } from "../src/core/branch_updated.ts";
import { definitionKey } from "../src/core/environments.ts";
import type { ConnectedRepo } from "../src/core/types.ts";
import { settleAsync } from "./environment_doubles.ts";
import { sha, T0, tree, world, type WorldOptions } from "./environment_world.ts";

const PATH = "envs/shop/Dockerfile";

/** The workspace of api and web, with its machine picked from `source`'s PATH. */
async function pickedWorld(source: "definitions" | "api", opts: WorldOptions = {}) {
  const w = await world(opts);
  const definitions: ConnectedRepo = {
    ...w.api,
    id: "cr-defs",
    repoRef: "acme/ryph-definitions",
    url: "https://github.com/acme/ryph-definitions.git",
  };
  await w.store.createConnectedRepo(definitions);
  w.setHead("acme/api", "main", { commit: sha("a"), tree: tree("a"), dockerfile: true });
  w.setHead("acme/web", "main", { commit: sha("c"), tree: null });
  w.setHead("acme/ryph-definitions", "main", { commit: sha("d"), tree: null });
  w.dockerfiles.set(`${sha("a")}:${PATH}`, tree("1"));
  w.dockerfiles.set(`${sha("d")}:${PATH}`, tree("1"));
  await w.store.updateWorkspace("ws-1", {
    name: "Shop",
    description: null,
    sizeClass: null,
    environmentRepoId: source === "api" ? "cr-api" : definitions.id,
    environmentDockerfile: PATH,
    updatedAt: T0,
  });
  const runOf = async (started: unknown) =>
    (await w.store.getRun((started as { runId: string }).runId))!;
  const refresh = async () => {
    await w.service!.refreshSubject((await w.service!.loadSubject("workspace", "ws-1"))!, "push");
    await settleAsync();
  };
  return { ...w, definitions, runOf, refresh };
}

test("a repo outside the workspace gives it a machine and nothing else", async () => {
  const w = await pickedWorld("definitions");
  const started = await w.startWorkspace();
  const [build] = await w.builder.parked(1);
  assertEquals(build.spec.dockerfileFrom, "_ryph-definitions");
  assertEquals(build.spec.dockerfile, PATH);
  assertEquals(build.spec.machineCheckout, {
    path: "_ryph-definitions",
    connectedRepoId: "cr-defs",
    ref: "main",
    commit: sha("d"),
  });
  assertEquals(build.spec.checkouts.map((c) => c.path), ["api", "web"]);
  assertEquals(Object.keys(build.spec.clone.urls).sort(), ["_ryph-definitions", "api", "web"]);
  build.succeed();
  await w.service!.idle();
  assertEquals((await w.runOf(started)).environment?.commits, { api: sha("a"), web: sha("c") });
});

test("a run on a member's branch still takes the outside machine", async () => {
  const w = await pickedWorld("definitions");
  await w.refresh();
  (await w.builder.parked(1))[0].succeed();
  await w.service!.idle();
  w.setHead("acme/api", "feat", { commit: sha("f"), tree: tree("f"), dockerfile: true });
  const run = await w.runOf(await w.startWorkspace({ "cr-api": "feat" }));
  assertEquals(run.environmentWait, null);
  assertEquals(run.environment?.baked, true);
  assertEquals(w.builder.specs.length, 1);
});

test("a push to the outside repo builds now when its Dockerfile changed, and only then", async () => {
  const w = await pickedWorld("definitions");
  await w.refresh();
  (await w.builder.parked(1))[0].succeed();
  await w.service!.idle();
  const push = async (commit: string, blob: string) => {
    w.setHead("acme/ryph-definitions", "main", { commit, tree: null });
    w.dockerfiles.set(`${commit}:${PATH}`, blob);
    await onBranchUpdated({ diag: w.diag, store: w.store, environments: w.service }, {
      deliveryId: `push-${commit}`,
      kind: "branch.updated",
      repo: { provider: "github", repoRef: w.definitions.repoRef, url: w.definitions.url },
      actorLogin: "octo",
      thread: null,
      body: null,
      sourceCommentId: null,
      branch: { ref: "main", commit },
      receivedAt: T0,
    }, w.definitions);
    await settleAsync();
  };
  await push(sha("e"), tree("1"));
  assertEquals(w.builder.specs.length, 1, "another workspace's file moved");
  await push(sha("f"), tree("2"));
  const [build] = await w.builder.parked(1);
  assertEquals(build.spec.machineCheckout?.commit, sha("f"));
  assertEquals(build.spec.warmFrom, null, "a new machine is built cold");
});

test("a picked Dockerfile that is gone keeps the last machine, and never becomes another", async () => {
  const w = await pickedWorld("definitions");
  w.dockerfiles.clear();
  // Nothing built yet: the default image, saying why.
  const first = await w.runOf(await w.startWorkspace());
  assertEquals(first.environment?.baked, false);
  const events = await w.store.listEvents(first.id);
  const why = events.find((e) => e.kind === "environment.fallback");
  assertStringIncludes(why!.detail!, `acme/ryph-definitions's ${PATH}`);
  assertEquals(w.builder.specs.length, 0);

  w.dockerfiles.set(`${sha("d")}:${PATH}`, tree("1"));
  await w.refresh();
  (await w.builder.parked(1))[0].succeed();
  await w.service!.idle();
  w.dockerfiles.clear();
  assertEquals((await w.runOf(await w.startWorkspace())).environment?.baked, true);

  // A disconnected repo is the same: known by name, and not replaced by the first member's.
  await w.store.saveConnectedRepo({ ...w.definitions, archivedAt: T0 });
  const subject = (await w.service!.loadSubject("workspace", "ws-1"))!;
  assertEquals(subject.environmentRepo.repo.id, "cr-defs");
  const err = await w.service!.planFor(subject, "main").catch((e) => e);
  assertStringIncludes(String(err), "disconnected");
  assertEquals((await w.runOf(await w.startWorkspace())).environment?.baked, true);
});

test("a build that failed at the outside repo's commit refuses the next run, not rebuilds", async () => {
  const w = await pickedWorld("definitions");
  await w.startWorkspace();
  (await w.builder.parked(1))[0].fail("no such package");
  await w.service!.idle();
  const again = await w.startWorkspace();
  assertEquals(again.kind, "refused");
  assertEquals(w.builder.specs.length, 1);
});

test("a member's branch that changed the picked Dockerfile gets its own machine", async () => {
  const w = await pickedWorld("api");
  await w.refresh();
  const [main] = await w.builder.parked(1);
  assertEquals([main.spec.dockerfileFrom, main.spec.dockerfile], ["api", PATH]);
  assertEquals(main.spec.machineCheckout, null);
  main.succeed();
  await w.service!.idle();

  // The same `.ryph/` on both: only the picked file tells them apart.
  const branch = (name: string, commit: string, blob: string) => {
    w.setHead("acme/api", name, { commit, tree: tree("a"), dockerfile: true });
    w.dockerfiles.set(`${commit}:${PATH}`, blob);
  };
  branch("same", sha("b"), tree("1"));
  const same = await w.runOf(await w.startWorkspace({ "cr-api": "same" }));
  assertEquals(same.environmentWait, null);
  branch("changed", sha("e"), tree("2"));
  const changed = await w.runOf(await w.startWorkspace({ "cr-api": "changed" }));
  assert(changed.environmentWait !== null);
  const [own] = await w.builder.parked(1);
  assertEquals(own.spec.checkouts[0].commit, sha("e"));
  assertEquals(own.spec.defaultBranch, false);
});

test("definitionKey: a picked Dockerfile is a definition by itself, by repo, path and blob", async () => {
  const members = [{ path: "api", tree: null }];
  const key = (connectedRepoId = "cr-defs", dockerfile = PATH, blob = tree("1")) =>
    definitionKey("workspace", members, "_defs", { connectedRepoId, dockerfile, blob });
  const keys = [
    await key(),
    await key("cr-other"),
    await key("cr-defs", "Dockerfile"),
    await key("cr-defs", PATH, tree("2")),
  ];
  assert(keys.every((k) => k !== null));
  assertEquals(new Set(keys).size, keys.length);
});

test("going back to an earlier Dockerfile at the same commits runs on it again", async () => {
  const w = await pickedWorld("definitions");
  const pick = async (environmentDockerfile: string) => {
    await w.store.updateWorkspace("ws-1", {
      name: "Shop",
      description: null,
      sizeClass: null,
      environmentRepoId: "cr-defs",
      environmentDockerfile,
      updatedAt: T0,
    });
    w.clock.advance(60_000);
    await w.refresh();
    const [build] = await w.builder.parked(1);
    assertEquals(build.spec.dockerfile, environmentDockerfile);
    w.clock.advance(60_000);
    build.succeed();
    await w.service!.idle();
    return build.spec.environmentId;
  };
  w.dockerfiles.set(`${sha("d")}:envs/other/Dockerfile`, tree("2"));
  await pick(PATH);
  await pick("envs/other/Dockerfile");
  const again = await pick(PATH);
  assertEquals((await w.runOf(await w.startWorkspace())).environmentId, again);
});
