"use client";

import { useState } from "react";
import type { DeleteProjectResponse } from "@/modules/projects/types";

type UseDeleteProjectResult = {
  deleteProject: (slug: string) => Promise<boolean>;
  isDeleting: boolean;
  error: string | undefined;
};

export function useDeleteProject(): UseDeleteProjectResult {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function deleteProject(slug: string): Promise<boolean> {
    setIsDeleting(true);
    setError(undefined);

    try {
      const response = await fetch(`/api/projects/${slug}`, {
        method: "DELETE",
      });
      const data: DeleteProjectResponse = await response.json();

      if (data.success !== true) {
        setError(data.error);
        return false;
      }
      return true;
    } catch {
      setError("Network error, please try again");
      return false;
    } finally {
      setIsDeleting(false);
    }
  }

  return { deleteProject, isDeleting, error };
}
