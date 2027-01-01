import { DurableObject } from "cloudflare:workers";

interface Env {
  ARK_CONTAINER: DurableObjectNamespace<CompoundingArkContainer>;
}

const PORT = 8501;
const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;

export class CompoundingArkContainer extends DurableObject<Env> {
  private starting: Promise<void> | undefined;
  private monitoring: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) {
      void ctx.blockConcurrencyWhile(() =>
        container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS),
      );
      this.observeExit();
    }
  }

  async fetch(request: Request): Promise<Response> {
    this.starting ??= this.startAndWaitForPort().finally(() => {
      this.starting = undefined;
    });
    await this.starting;

    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    return this.ctx.container!.getTcpPort(PORT).fetch(forwarded);
  }

  private async startAndWaitForPort(): Promise<void> {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "basic",
        enableInternet: true,
        env: {
          PORT: String(PORT),
          WM_HOST: "0.0.0.0",
        },
      });
    }
    this.observeExit();
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);

    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 150; attempt++) {
      try {
        const response = await port.fetch("http://container/api/health", {
          signal: AbortSignal.timeout(1500),
        });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // Container HTTP server is still booting; retry readiness probe.
      }
      await scheduler.wait(250);
    }
    throw new Error("Compounding Ark container did not become ready on port 8501");
  }

  private observeExit(): void {
    if (this.monitoring) return;
    this.monitoring = this.ctx
      .container!.monitor()
      .then(() => console.log("Compounding Ark container exited cleanly"))
      .catch((error: unknown) => console.error("Compounding Ark container error:", error))
      .finally(() => {
        this.monitoring = undefined;
      });
    this.ctx.waitUntil(this.monitoring);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const isCacheableAsset =
      request.method === "GET" &&
      (url.pathname.startsWith("/mobile/scenes/") ||
        url.pathname.startsWith("/mobile/assets/") ||
        url.pathname.startsWith("/assets/") ||
        url.pathname.startsWith("/retirement/assets/"));

    if (isCacheableAsset) {
      const cache = caches.default;
      const hit = await cache.match(request);
      if (hit) return hit;

      const stub = env.ARK_CONTAINER.get(env.ARK_CONTAINER.idFromName("singleton"));
      const resp = await stub.fetch(request);
      if (resp.ok) {
        const cacheable = new Response(resp.body, resp);
        cacheable.headers.set("Cache-Control", "public, max-age=86400");
        ctx.waitUntil(cache.put(request, cacheable.clone()));
        return cacheable;
      }
      return resp;
    }

    const stub = env.ARK_CONTAINER.get(env.ARK_CONTAINER.idFromName("singleton"));
    return stub.fetch(request);
  },
};
