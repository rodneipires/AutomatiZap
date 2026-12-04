import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Dummy secrets — encryption.ts / webhook-signature.ts / generate.ts /
    // knowledge.ts read these at module load. Tests never hit a real
    // Meta/Supabase/Gemini service, so any 32-byte hex / non-empty string
    // will do; keep them lexically identical to the CI build env so
    // behaviour matches.
    env: {
      ENCRYPTION_KEY:
        "0000000000000000000000000000000000000000000000000000000000000000",
      META_APP_SECRET: "test-meta-app-secret",
      META_WEBHOOK_VERIFY_TOKEN: "test-bootstrap-verify-token",
      GEMINI_API_KEY: "test-gemini-api-key",
    },
    clearMocks: true,
  },
});
