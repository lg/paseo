import type { StageBuild } from "@getpaseo/protocol/messages";

// What this daemon was built from. The fork's `stage` command rewrites the line below in its build
// clone. Builds it didn't make keep every field null.
export const STAGE_BUILD: StageBuild = { label: null, stagedAt: null, commit: null };
