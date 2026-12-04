import { BotMessageSquare } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The AutomatiZap brand mark — a BotMessageSquare glyph (chat bubble
 * + bot face) in a rounded square. Single source so the sidebar logo
 * and the auth screens (login, signup, forgot-password) never drift
 * out of sync again. The favicon (src/app/icon.tsx) renders via
 * next/og at the edge and can't import client components, so its SVG
 * is kept in sync by hand — update both when changing the mark.
 */
export function BrandIcon({
  size = "md",
  className,
}: {
  /** "sm" matches the sidebar logo; "md" matches the auth-screen header icon. */
  size?: "sm" | "md";
  className?: string;
}) {
  const box = size === "sm" ? "h-8 w-8 rounded-lg" : "h-12 w-12 rounded-xl";
  const icon = size === "sm" ? "h-4 w-4" : "h-6 w-6";
  const tone =
    size === "sm"
      ? "bg-primary text-primary-foreground"
      : "bg-primary/10 text-primary";

  return (
    <div className={cn("flex items-center justify-center", box, tone, className)}>
      <BotMessageSquare className={icon} />
    </div>
  );
}
