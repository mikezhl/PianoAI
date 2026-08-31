import type { AppMode } from "../analysis/types";

export const MAX_CACHED_WORKSPACES = 2;

export function touchCachedWorkspace(
  cachedModes: AppMode[],
  nextMode: AppMode,
  limit = MAX_CACHED_WORKSPACES,
): AppMode[] {
  const nextModes = [...cachedModes.filter((mode) => mode !== nextMode), nextMode];
  return nextModes.slice(-Math.max(1, limit));
}
