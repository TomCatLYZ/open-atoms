"use client";

import { useState } from "react";
import type { CreateProjectResponse, Project } from "@/modules/projects/types";

type UseCreateProjectResult = {
  createProject: (name: string) => Promise<Project | undefined>;
  isCreating: boolean;
  error: string | undefined;
};

export function useCreateProject(): UseCreateProjectResult {
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  async function createProject(name: string): Promise<Project | undefined> {
    setIsCreating(true);
    setError(undefined);

    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data: CreateProjectResponse = await response.json();

      if (data.success !== true) {
        setError(data.error);
        return undefined;
      }
      return data.project;
    } catch {
      setError("Network error, please try again");
      return undefined;
    } finally {
      setIsCreating(false);
    }
  }

  return { createProject, isCreating, error };
}
