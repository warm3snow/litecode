import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AssistantService } from './assistant';
import { EventBus } from './bus';
import { dataDir, dbFile, workspaceRoot } from './paths';
import { applyLatestVersionsToDetectionCache, detectAllProvidersAsync, prefetchLatestVersions } from './providers';
import { Runner, type RunnerEvent } from './runner';
import { Scheduler } from './scheduler';
import { startServer, type ServerHandle } from './server';
import { Store } from './store';
import { VERSION } from './version';

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function log(message: string): void {
  process.stderr.write(`[litecode-daemon] ${message}\n`);
}

/** Warm provider status in the background after the HTTP server is already accepting requests. */
function warmProviders(server: ServerHandle, store: Store): void {
  void (async () => {
    try {
      await detectAllProvidersAsync(store.listCustomRuntimes(), true);
      server.broadcast({ type: 'providers.updated' });
    } catch (err) {
      log(`provider detection failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      await prefetchLatestVersions();
      if (applyLatestVersionsToDetectionCache()) {
        server.broadcast({ type: 'providers.updated' });
      }
    } catch (err) {
      log(`provider version check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  })();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--version') || args.includes('-v')) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      [
        'litecode-daemon — local daemon for Litecode',
        '',
        'Environment:',
        '  LITECODE_HOME             data directory (default: ~/.litecode)',
        '  LITECODE_TOKEN            auth token (generated when omitted)',
        '  LITECODE_PORT             listen port (default: 0 = random)',
        '  LITECODE_RUN_TIMEOUT_MS   agent run timeout (default: 1800000)',
        '',
      ].join('\n'),
    );
    return;
  }

  const token = process.env.LITECODE_TOKEN?.trim() || randomBytes(24).toString('base64url');
  const port = parsePositiveInt(process.env.LITECODE_PORT, 0);
  const timeoutMs = parsePositiveInt(process.env.LITECODE_RUN_TIMEOUT_MS, 30 * 60 * 1000);

  mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  const store = new Store(dbFile());
  store.ensureInboxProject();

  const recovered = store.recoverStaleRuns();
  if (recovered.length) log(`recovered ${recovered.length} interrupted run(s)`);
  const recoveredAssistant = store.recoverInterruptedAssistantMessages();
  if (recoveredAssistant) {
    log(`recovered ${recoveredAssistant} interrupted assistant repl${recoveredAssistant === 1 ? 'y' : 'ies'}`);
  }

  const bus = new EventBus<RunnerEvent>();
  const runner = new Runner({
    store,
    workspaceRoot: workspaceRoot(),
    timeoutMs,
    onEvent: (event) => bus.emit(event),
  });
  const assistant = new AssistantService({
    store,
    workspaceRoot: join(dataDir(), 'assistant'),
    timeoutMs,
    onEvent: (event) => bus.emit(event),
  });
  const scheduler = new Scheduler({
    store,
    runner,
    onEvent: (event) => bus.emit(event),
  });
  const server = startServer({ store, runner, bus, token, port, version: VERSION, assistant, scheduler });

  const ready = {
    type: 'ready',
    version: VERSION,
    url: server.url,
    wsUrl: server.wsUrl,
    port: server.port,
    token,
    dataDir: dataDir(),
  };
  process.stdout.write(`LITECODE_READY=${JSON.stringify(ready)}\n`);
  log(`listening on ${server.url} (data: ${dataDir()})`);
  scheduler.start();
  warmProviders(server, store);

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(`received ${signal}, shutting down`);
    scheduler.stop();
    runner.cancelAll();
    assistant.cancelAll();
    await Promise.race([
      Promise.all([runner.waitForIdle(), assistant.waitForIdle()]),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    server.stop();
    try {
      store.close();
    } catch {
      /* already closed */
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  const parentPid = Number(process.env.LITECODE_PARENT_PID ?? '');
  if (Number.isFinite(parentPid) && parentPid > 0) {
    const parentWatch = setInterval(() => {
      try {
        process.kill(parentPid, 0);
      } catch {
        clearInterval(parentWatch);
        void shutdown('parent-exit');
      }
    }, 5000);
    (parentWatch as unknown as { unref?: () => void }).unref?.();
  }
  process.on('uncaughtException', (err) => {
    log(`uncaught exception: ${err.stack || err.message}`);
  });
  process.on('unhandledRejection', (err) => {
    log(`unhandled rejection: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  });
}

main().catch((err) => {
  log(`fatal: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
