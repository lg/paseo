// CLI tests reach real provider CLIs and other outside services only when a run opts in with
// PASEO_TEST_EXTERNAL_SERVICES=1. run-all.ts passes the variable through to each test.
export const externalServicesEnabled = process.env.PASEO_TEST_EXTERNAL_SERVICES === "1";
