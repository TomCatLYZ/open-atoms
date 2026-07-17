import Link from "next/link";
import { CompassIcon, FolderKanbanIcon, LogInIcon, PanelLeftIcon, SparklesIcon, UserPlusIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { SignOutButton } from "@/components/layout/sign-out-button";

export async function SiteHeader() {
  const supabase = await createClient();
  let user = null;
  try {
    const {
      data: { user: fetchedUser },
    } = await supabase.auth.getUser();
    user = fetchedUser;
  } catch {
    // Stale/invalid refresh token cookie -- treat as signed out rather than
    // crashing the whole layout. Middleware clears the bad cookie.
    user = null;
  }

  const navigation = (
    <nav className="flex gap-1 md:flex-col" aria-label="Primary navigation">
      <Link
        href="/explore"
        title="Explore"
        className="sidebar-nav-link inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <CompassIcon className="size-4 shrink-0" />
        <span className="sidebar-label">Explore</span>
      </Link>
      {user ? (
        <Link
          href="/projects"
          title="My projects"
          className="sidebar-nav-link inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <FolderKanbanIcon className="size-4 shrink-0" />
          <span className="sidebar-label">My projects</span>
        </Link>
      ) : null}
    </nav>
  );

  const desktopAccountActions = user ? (
    <>
      <div className="sidebar-expanded-account mt-auto border-t px-1 pt-4" role="group" aria-label="Account actions">
        <p className="mb-2 truncate px-2 text-xs text-muted-foreground" title={user.email ?? undefined}>
          {user.email}
        </p>
        <SignOutButton />
      </div>
      <div className="sidebar-collapsed-account mt-auto hidden border-t pt-4" role="group" aria-label="Collapsed account actions">
        <SignOutButton iconOnly />
      </div>
    </>
  ) : (
    <>
      <div className="sidebar-expanded-account mt-auto flex flex-col gap-1 border-t px-1 pt-4" role="group" aria-label="Account actions">
        <Link
          href="/login"
          title="Sign in"
          className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <LogInIcon className="size-4 shrink-0" />
          <span className="sidebar-label">Sign in</span>
        </Link>
        <Link
          href="/register"
          title="Create account"
          className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <UserPlusIcon className="size-4 shrink-0" />
          <span className="sidebar-label">Create account</span>
        </Link>
      </div>
      <div className="sidebar-collapsed-account mt-auto hidden flex-col gap-1 border-t pt-4" role="group" aria-label="Collapsed account actions">
        <Link
          href="/login"
          title="Sign in"
          aria-label="Sign in"
          className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <LogInIcon className="size-4" />
        </Link>
        <Link
          href="/register"
          title="Create account"
          aria-label="Create account"
          className="inline-flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <UserPlusIcon className="size-4" />
        </Link>
      </div>
    </>
  );

  const mobileAccountActions = user ? (
    <SignOutButton iconOnly />
  ) : (
    <>
      <Link
        href="/login"
        title="Sign in"
        aria-label="Sign in"
        className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <LogInIcon className="size-4" />
      </Link>
      <Link
        href="/register"
        title="Create account"
        aria-label="Create account"
        className="inline-flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
      >
        <UserPlusIcon className="size-4" />
      </Link>
    </>
  );

  return (
    <>
      <input id="sidebar-collapse" type="checkbox" className="peer sr-only" aria-label="Toggle sidebar" />
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col overflow-hidden border-r bg-background px-3 py-4 transition-[width] duration-200 peer-checked:w-16 peer-checked:[&_.sidebar-brand]:justify-center peer-checked:[&_.sidebar-collapsed-account]:flex peer-checked:[&_.sidebar-collapsed-account]:items-center peer-checked:[&_.sidebar-expanded-account]:hidden peer-checked:[&_.sidebar-label]:hidden peer-checked:[&_.sidebar-nav-link]:justify-center peer-checked:[&_.sidebar-nav-link]:px-0 peer-checked:[&_.sidebar-toggle]:justify-center peer-checked:[&_.sidebar-toggle]:px-0 md:flex">
        <Link href="/explore" title="Atoms" className="sidebar-brand mb-8 flex items-center gap-2 px-3 text-base font-semibold text-foreground">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <SparklesIcon className="size-4" />
          </span>
          <span className="sidebar-label">Atoms</span>
        </Link>
        {navigation}
        {desktopAccountActions}
        <label
          htmlFor="sidebar-collapse"
          title="Toggle sidebar"
          className="sidebar-toggle mt-4 flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <PanelLeftIcon className="size-4 shrink-0" />
          <span className="sidebar-label">Collapse sidebar</span>
        </label>
      </aside>
      <header className="flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur md:hidden">
        <Link href="/explore" className="flex items-center gap-2 text-base font-semibold">
          <SparklesIcon className="size-4 text-primary" />
          Atoms
        </Link>
        <div className="flex items-center gap-2">
          {navigation}
          {mobileAccountActions}
        </div>
      </header>
    </>
  );
}
