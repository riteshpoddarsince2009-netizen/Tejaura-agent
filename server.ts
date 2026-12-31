import http from 'node:http';
import path from 'node:path';

import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';

import { ContextConsolidationScheduler } from './control-plane/context/index.ts';
import { createControlPlaneApp } from './control-plane/server/index.ts';
import { isShutdownCleanupConfirmed } from './control-plane/server/shutdown-policy.ts';
import { registerStudioRoutes } from './control-plane/studio/studio-routes.ts';

dotenv.config();

const PORT = Number(process.env.PORT ?? 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const TRIGGER_TICK_MS = Math.max(
  15_000,
  Number(process.env.TEJAURA_TRIGGER_TICK_MS ?? 60_000) || 60_000,
);
const CONTEXT_CONSOLIDATION_INTERVAL_MS = Math.max(
  60_000,
  Number(process.env.TEJAURA_CONTEXT_CONSOLIDATION_INTERVAL_MS ?? 86_400_000) ||
    86_400_000,
);

async function startServer(): Promise<void> {
  const stateDir = process.env.TEJAURA_STATE_DIR || '.tejaura-state';
  const bundle = createControlPlaneApp({
    stateDir,
    environment: IS_PRODUCTION ? 'production' : 'development',
  });

  // Mount direct Gemini Chat Studio routes ahead of control-plane auth handlers.
  const rootApp = express();
  const studioStore = registerStudioRoutes(rootApp, stateDir);
  rootApp.use(bundle.app);

  // Recover abandoned worker leases from prior crash/restart and start worker loop.
  bundle.orchestrator.startWorkerLoop(1500);
  bundle.missionRuntime.start();
  const contextConsolidation = new ContextConsolidationScheduler({
    contextService: bundle.contextService,
    ownerIds: () => bundle.missionStore.listContextOwnerIds(),
    intervalMs: CONTEXT_CONSOLIDATION_INTERVAL_MS,
    onError: (error) =>
      console.error('[TEJAURA Control Plane] Context consolidation failed:', error),
  });
  contextConsolidation.start({
    run_immediately: process.env.TEJAURA_CONTEXT_CONSOLIDATION_RUN_ON_START === '1',
  });

  let triggerTickInFlight = false;
  const runTriggerTick = async (): Promise<void> => {
    if (triggerTickInFlight) return;
    triggerTickInFlight = true;
    try {
      await bundle.triggers.tick();
    } catch (err) {
      console.error('[TEJAURA Control Plane] Trigger tick failed:', err);
    } finally {
      triggerTickInFlight = false;
    }
  };
  const triggerTimer = setInterval(() => void runTriggerTick(), TRIGGER_TICK_MS);
  triggerTimer.unref();
  void runTriggerTick();

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'custom',
    });
    bundle.app.use(vite.middlewares);

    bundle.app.use(async (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      try {
        const fs = await import('node:fs');
        const indexHtml = fs.readFileSync(
          path.resolve(process.cwd(), 'index.html'),
          'utf8',
        );
        const transformed = await vite.transformIndexHtml(
          req.originalUrl,
          indexHtml,
        );
        res.status(200).setHeader('Content-Type', 'text/html').end(transformed);
      } catch (err) {
        vite.ssrFixStacktrace(err as Error);
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    bundle.app.use(express.static(distDir));
    bundle.app.get('*splat', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(rootApp);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[TEJAURA Control Plane] Listening on http://0.0.0.0:${PORT} (mode=${IS_PRODUCTION ? 'production' : 'development'})`,
    );
  });

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExit = setTimeout(() => process.exit(1), 20_000);
    forceExit.unref();
    clearInterval(triggerTimer);
    contextConsolidation.stop();
    try {
      const report = await bundle.shutdown({
        drainTimeoutMs: 5_000,
        abortAfterMs: 5_000,
      });
      studioStore.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      clearTimeout(forceExit);
      const cleanupConfirmed = isShutdownCleanupConfirmed(report);
      if (!cleanupConfirmed) {
        console.error(
          '[TEJAURA Control Plane] Shutdown completed with unconfirmed cleanup:',
          JSON.stringify(report),
        );
      }
      process.exit(cleanupConfirmed ? 0 : 1);
    } catch (err) {
      console.error('[TEJAURA Control Plane] Shutdown failed:', err);
      clearTimeout(forceExit);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

startServer().catch((err) => {
  console.error('[TEJAURA Control Plane] Startup failed:', err);
  process.exit(1);
});
