import { defineConfig } from "cf/config";

export default defineConfig({
  accountId: "6ffba772f20e1857f9dda7a055044bb7",
  worker: {
    name: "retirement-passport",
    compatibilityDate: "2026-12-31",
    assets: {
      notFoundHandling: "single-page-application",
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
  },
});
