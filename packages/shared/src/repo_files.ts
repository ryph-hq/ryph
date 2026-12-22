// The rule for naming a file inside a repository, pure. One copy for every boundary such a path
// crosses: the workspace settings a person types it into, the forge that looks it up, and the
// builder that hands it to docker.

/** The Dockerfile a repo's environment is built from when nothing names another. */
export const DEFAULT_DOCKERFILE = ".ryph/Dockerfile";

const SEGMENT = /^[A-Za-z0-9._@+][A-Za-z0-9._@+-]*$/;

/**
 * Whether `path` names a file in a repository, relative to its root: plain segments joined by
 * single slashes, none of them `.`, `..` or `.git`, so it can neither leave the checkout nor be
 * read as a flag, by a shell or as a git pathspec.
 */
export function isRepoFilePath(path: string): boolean {
  return path.length <= 255 &&
    path.split("/").every((segment) =>
      SEGMENT.test(segment) && segment !== "." && segment !== ".." &&
      segment.toLowerCase() !== ".git"
    );
}
