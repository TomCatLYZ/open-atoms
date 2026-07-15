"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CreateDeploymentResponse,
  Deployment,
  GetDeploymentResponse,
  Project,
} from "@/modules/workbench/types";

const POLL_INTERVAL_MS = 2000;
const ACTIVE_STATUSES = new Set(["pending", "deploying"]);

export type UseDeploymentResult = {
  deployment: Deployment | undefined;
  isPublishing: boolean;
  publishError: string | undefined;
  publish: () => Promise<void>;
};

/**
 * Owns the workbench's publish status (implement.md M5): fetches the
 * project's latest deployment on mount, polls while one is in progress
 * (pending/deploying), and triggers new publishes. Deliberately polling
 * rather than SSE, per implement.md M5's instruction -- a publish is a
 * short, bounded build, not an open-ended agent run, so the extra complexity
 * of a live event stream (design.md D1) isn't worth it here.
 */
export function useDeployment(project: Project): UseDeploymentResult {
  const [deployment, setDeployment] = useState<Deployment | undefined>(undefined);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | undefined>(undefined);
  const pollRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = undefined;
    }
  }, []);

  const fetchLatest = useCallback(async (): Promise<Deployment | undefined> => {
    try {
      const response = await fetch(`/api/projects/${project.slug}/deployments`);
      const data: GetDeploymentResponse = await response.json();
      if (data.success) {
        setDeployment(data.deployment);
        return data.deployment;
      }
    } catch {
      // Best-effort poll; keep showing the last known status.
    }
    return undefined;
  }, [project.slug]);

  const startPolling = useCallback(() => {
    stopPolling();
    pollRef.current = setInterval(() => {
      void fetchLatest().then((latest) => {
        if (latest && !ACTIVE_STATUSES.has(latest.status)) {
          stopPolling();
        }
      });
    }, POLL_INTERVAL_MS);
  }, [fetchLatest, stopPolling]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch triggered by mount/`project.slug` changing, not a render-time side effect; `fetchLatest`'s state updates happen after its own `await`, same pattern as `workbench-view.tsx`'s file-tree fetch effect.
    void fetchLatest().then((latest) => {
      if (latest && ACTIVE_STATUSES.has(latest.status)) {
        startPolling();
      }
    });
    return stopPolling;
    // Only re-run when the project itself changes -- `fetchLatest`/
    // `startPolling` are stable across renders for a given `project.slug`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.slug]);

  const publish = useCallback(async () => {
    setIsPublishing(true);
    setPublishError(undefined);
    try {
      const response = await fetch(`/api/projects/${project.slug}/deployments`, { method: "POST" });
      const data: CreateDeploymentResponse = await response.json();
      if (!data.success) {
        setPublishError(data.error);
        return;
      }
      setDeployment(data.deployment);
      startPolling();
    } catch {
      setPublishError("Network error, please try again");
    } finally {
      setIsPublishing(false);
    }
  }, [project.slug, startPolling]);

  return { deployment, isPublishing, publishError, publish };
}
