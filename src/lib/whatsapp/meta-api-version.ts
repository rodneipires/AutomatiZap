/**
 * Meta Graph API version pinned across every call this app makes —
 * server-side REST calls (meta-api.ts, templates/sync route) and the
 * client-side Embedded Signup JS SDK init alike. Kept dependency-free
 * so it's safe to import from client components too. Bump this one
 * constant when Meta deprecates the current version instead of
 * hunting down each hardcoded version string.
 */
export const META_API_VERSION = 'v26.0';
