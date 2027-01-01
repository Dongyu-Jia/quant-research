import { bindings, defineConfig, defineContainer, exports } from "cf/config";
import * as entrypoint from "./cloudflare/worker.ts" with { type: "cf-worker" };

const appContainer = defineContainer({
  name: "compounding-ark-app",
  schedulingPolicy: "durable-object",
  images: {
    base: {
      dockerfile: "./Dockerfile",
    },
  },
});

export default defineConfig({
  accountId: "6ffba772f20e1857f9dda7a055044bb7",
  worker: {
    name: "compounding-ark",
    entrypoint,
    compatibilityDate: "2026-12-31",
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    env: {
      ARK_CONTAINER: bindings.durableObject({
        worker: "compounding-ark",
        exportName: "CompoundingArkContainer",
      }),
    },
    exports: {
      CompoundingArkContainer: exports.durableObject({
        storage: "sqlite",
        container: appContainer,
      }),
    },
  },
  containers: [appContainer],
});
