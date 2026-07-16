"use client";

import { useRouter } from "next/navigation";
import { LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

type SignOutButtonProps = {
  iconOnly?: boolean;
};

export function SignOutButton({ iconOnly = false }: SignOutButtonProps) {
  const router = useRouter();

  async function handleSignOut(): Promise<void> {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <Button
      variant="ghost"
      size={iconOnly ? "icon-sm" : "sm"}
      title={iconOnly ? "Sign out" : undefined}
      aria-label={iconOnly ? "Sign out" : undefined}
      onClick={handleSignOut}
    >
      {iconOnly ? <LogOutIcon className="size-4" /> : "Sign out"}
    </Button>
  );
}
