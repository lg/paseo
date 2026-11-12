/**
 * Marks a test that needs the development build: it reads the render-profiling hooks, or asks
 * Metro to compile a fixture. A run against an exported production build (`E2E_STATIC_DIR`)
 * leaves these out, and `--grep @dev-build` runs only them.
 */
export const DEV_BUILD = { tag: "@dev-build" } as const;
