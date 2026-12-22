ALTER TABLE "workspaces" ADD COLUMN "environment_dockerfile" text;--> statement-breakpoint
-- A repo outside the workspace now means "take its Dockerfile". Until here a repo that had left was
-- as good as none, so the ones that did are forgotten rather than built from again.
UPDATE "workspaces" SET "environment_repo_id" = NULL
WHERE "environment_repo_id" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "workspace_repos"
  WHERE "workspace_repos"."workspace_id" = "workspaces"."id"
    AND "workspace_repos"."connected_repo_id" = "workspaces"."environment_repo_id"
);
