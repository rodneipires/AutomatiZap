import { ImageResponse } from "next/og";

// Replaces the default Next.js favicon with the brand mark — violet
// rounded square + white BotMessageSquare glyph — matching the
// BrandIcon component (src/components/brand-icon.tsx) used in the
// sidebar logo and auth screens. Next.js renders this at build time
// and auto-injects <link rel="icon"> into <head>.
//
// Can't import BrandIcon here: this route renders via next/og at the
// edge, which doesn't support arbitrary client components — the SVG
// below is the lucide BotMessageSquare icon's path data copied by
// hand. Keep both in sync if the brand mark changes again.
//
// This route takes precedence over src/app/favicon.ico, which is the
// Next.js default and can stay on disk harmlessly (or be removed).

export const runtime = "edge";
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#7c3aed", // primary (Hostinger-aligned purple)
          borderRadius: 6,
        }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 6V2H8" />
          <path d="M15 11v2" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="M20 16a2 2 0 0 1-2 2H8.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 4 20.286V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z" />
          <path d="M9 11v2" />
        </svg>
      </div>
    ),
    { ...size },
  );
}
