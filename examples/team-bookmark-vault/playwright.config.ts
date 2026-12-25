// Reference Adapter: Playwright Deployed Staging E2E Configuration (template only)
export default {
  testDir: "./tests/e2e",
  retries: 0,
  use: {
    baseURL: process.env.STAGING_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure"
  }
};
