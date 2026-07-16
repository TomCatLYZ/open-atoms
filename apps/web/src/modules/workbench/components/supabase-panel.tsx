"use client";

import { useCallback, useState, type FormEvent } from "react";
import { DatabaseIcon, PlugZapIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  ApplyProjectSupabaseMigrationResponse,
  DeleteProjectSupabaseConnectionResponse,
  GetProjectSupabaseConnectionResponse,
  ListProjectSupabaseMigrationsResponse,
  Project,
  ProjectSupabaseMigration,
  PublicProjectSupabaseConnection,
  SaveProjectSupabaseConnectionResponse,
} from "@/modules/workbench/types";

type SupabasePanelProps = {
  project: Project;
};

type FormState = {
  supabaseUrl: string;
  anonKey: string;
  migrationDatabaseUrl: string;
};

const EMPTY_FORM: FormState = {
  supabaseUrl: "",
  anonKey: "",
  migrationDatabaseUrl: "",
};

function migrationStatusLabel(status: ProjectSupabaseMigration["status"]): string {
  switch (status) {
    case "applying":
      return "Applying";
    case "applied":
      return "Applied";
    case "failed":
      return "Failed";
    default:
      return "Pending";
  }
}

function summarizeSql(sql: string): string {
  const firstMeaningfulLine = sql
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("--"));
  return firstMeaningfulLine ?? "SQL migration";
}

function migrationIsBusy(migration: ProjectSupabaseMigration): boolean {
  return migration.status === "applying";
}

export function SupabasePanel({ project }: SupabasePanelProps) {
  const [open, setOpen] = useState(false);
  const [connection, setConnection] = useState<PublicProjectSupabaseConnection | null>(null);
  const [migrations, setMigrations] = useState<ProjectSupabaseMigration[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [applyingId, setApplyingId] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(undefined);
    try {
      const [connectionResponse, migrationsResponse] = await Promise.all([
        fetch(`/api/projects/${project.slug}/supabase`),
        fetch(`/api/projects/${project.slug}/supabase/migrations`),
      ]);
      const connectionData = (await connectionResponse.json()) as GetProjectSupabaseConnectionResponse;
      const migrationsData = (await migrationsResponse.json()) as ListProjectSupabaseMigrationsResponse;

      if (connectionData.success === false) {
        setError(connectionData.error);
        return;
      }
      if (migrationsData.success === false) {
        setError(migrationsData.error);
        return;
      }

      setConnection(connectionData.connection);
      setMigrations(migrationsData.migrations);
      if (connectionData.connection) {
        setForm({
          supabaseUrl: connectionData.connection.supabaseUrl,
          anonKey: "",
          migrationDatabaseUrl: "",
        });
      } else {
        setForm(EMPTY_FORM);
      }
    } catch {
      setError("Could not load Supabase connection");
    } finally {
      setIsLoading(false);
    }
  }, [project.slug]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (nextOpen) {
        void load();
      }
    },
    [load],
  );

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setIsSaving(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/projects/${project.slug}/supabase`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json()) as SaveProjectSupabaseConnectionResponse;
      if (data.success === false) {
        setError(data.error);
        return;
      }
      setConnection(data.connection);
      setForm({
        supabaseUrl: data.connection.supabaseUrl,
        anonKey: "",
        migrationDatabaseUrl: "",
      });
      await load();
    } catch {
      setError("Could not save Supabase connection");
    } finally {
      setIsSaving(false);
    }
  }

  async function removeConnection(): Promise<void> {
    setIsDeleting(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/projects/${project.slug}/supabase`, { method: "DELETE" });
      const data = (await response.json()) as DeleteProjectSupabaseConnectionResponse;
      if (data.success === false) {
        setError(data.error);
        return;
      }
      setConnection(null);
      setMigrations([]);
      setForm(EMPTY_FORM);
    } catch {
      setError("Could not remove Supabase connection");
    } finally {
      setIsDeleting(false);
    }
  }

  async function applyMigration(migrationId: string): Promise<void> {
    setApplyingId(migrationId);
    setError(undefined);
    try {
      const response = await fetch(`/api/projects/${project.slug}/supabase/migrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ migrationId }),
      });
      const data = (await response.json()) as ApplyProjectSupabaseMigrationResponse;
      if (data.success === false) {
        setError(data.error);
      }
      await load();
    } catch {
      setError("Could not apply migration");
    } finally {
      setApplyingId(undefined);
    }
  }

  const pendingMigrations = migrations.filter((migration) => migration.status === "pending");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger
        render={
          <Button variant={connection ? "secondary" : "outline"} size="sm">
            <DatabaseIcon className="size-3.5" />
            {connection ? "Supabase connected" : "Connect Supabase"}
          </Button>
        }
      />
      <DialogContent className="max-h-[min(720px,calc(100vh-2rem))] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Supabase</DialogTitle>
          <DialogDescription>
            Connect the generated app to your own Supabase project for production data.
          </DialogDescription>
        </DialogHeader>

        {error ? <p className="rounded-md bg-destructive/10 p-2 text-xs text-destructive">{error}</p> : null}

        <form onSubmit={(event) => void save(event)} className="space-y-3">
          <div className="grid gap-1.5">
            <Label htmlFor="supabase-url">Project URL</Label>
            <Input
              id="supabase-url"
              placeholder="https://your-project.supabase.co"
              value={form.supabaseUrl}
              onChange={(event) => setForm((current) => ({ ...current, supabaseUrl: event.target.value }))}
              disabled={isSaving || isLoading}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="supabase-anon-key">Anon key</Label>
            <Input
              id="supabase-anon-key"
              placeholder={connection ? `Saved (${connection.anonKeyPreview})` : "Supabase anon key"}
              value={form.anonKey}
              onChange={(event) => setForm((current) => ({ ...current, anonKey: event.target.value }))}
              disabled={isSaving || isLoading}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="supabase-db-url">Postgres connection string</Label>
            <Input
              id="supabase-db-url"
              type="password"
              placeholder={connection ? "Paste again to rotate the stored migration credential" : "postgresql://..."}
              value={form.migrationDatabaseUrl}
              onChange={(event) => setForm((current) => ({ ...current, migrationDatabaseUrl: event.target.value }))}
              disabled={isSaving || isLoading}
            />
            <p className="text-xs text-muted-foreground">
              Used only by Atoms servers to apply migrations after you confirm. It is encrypted and never sent to the generated app.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {connection ? "Connected. The database string is hidden after saving." : "Not connected."}
            </p>
            <div className="flex gap-2">
              {connection ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void removeConnection()}
                  disabled={isDeleting || isSaving}
                >
                  <Trash2Icon className="size-3.5" />
                  Remove
                </Button>
              ) : null}
              <Button type="submit" size="sm" disabled={isSaving || isLoading}>
                <PlugZapIcon className="size-3.5" />
                {isSaving ? "Verifying..." : connection ? "Update" : "Connect"}
              </Button>
            </div>
          </div>
        </form>

        <div className="space-y-2 border-t pt-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium">Migrations</h3>
            <span className="text-xs text-muted-foreground">
              {pendingMigrations.length} pending
            </span>
          </div>
          {migrations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Supabase migrations have been generated yet.
            </p>
          ) : (
            <div className="space-y-2">
              {migrations.map((migration) => (
                <div key={migration.id} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-medium" title={migration.migrationName}>
                        {migration.migrationName}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{summarizeSql(migration.sql)}</p>
                    </div>
                    <span className="text-xs text-muted-foreground">{migrationStatusLabel(migration.status)}</span>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-primary">Review SQL</summary>
                    <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">
                      <code>{migration.sql}</code>
                    </pre>
                  </details>
                  {migration.error ? (
                    <p className="mt-2 text-xs text-destructive">{migration.error}</p>
                  ) : null}
                  {migration.status === "pending" || migration.status === "failed" ? (
                    <Button
                      type="button"
                      size="sm"
                      className="mt-3"
                      onClick={() => void applyMigration(migration.id)}
                      disabled={!connection || applyingId === migration.id || migrationIsBusy(migration)}
                    >
                      {applyingId === migration.id ? "Applying..." : "Apply migration"}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
