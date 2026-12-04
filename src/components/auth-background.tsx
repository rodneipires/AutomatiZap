import type { ReactNode } from "react";

/**
 * Shared page shell for the auth screens (login, signup,
 * forgot-password): centers the card over a quiet ambient wash of
 * the current accent color. Uses --primary-soft / --primary-soft-2
 * (globals.css) rather than a hand-picked color, so it already
 * follows whichever accent theme and light/dark mode the visitor's
 * browser has saved — no separate light/dark handling needed here.
 */
export function AuthBackground({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-background px-4">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 -left-40 h-[520px] w-[520px] rounded-full bg-primary-soft blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-32 -bottom-48 h-[560px] w-[560px] rounded-full bg-primary-soft-2 blur-3xl"
      />
      <div className="relative w-full max-w-md">{children}</div>
    </div>
  );
}
