// Tests reach live outside services (GitHub, model APIs, hosted relays) only when a run opts in
// with PASEO_TEST_EXTERNAL_SERVICES=1. Everything else runs against local fakes or skips.
export function externalServicesEnabled(): boolean {
  return process.env.PASEO_TEST_EXTERNAL_SERVICES === "1";
}
