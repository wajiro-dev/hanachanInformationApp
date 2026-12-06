import type { Logger } from 'pino';
import { MIN_ATTEMPT_GAP_MS } from '../policy.js';
import type { FeedWriter } from '../reader.js';
import type { AutoFetchMode, SourceKind, SourceState } from '../types.js';
import { nextAttemptAt } from './backoff.js';
import type { HttpFetcher } from './http-fetcher.js';
import type { SourceAdapter } from './source-adapter.js';
import { isTargetTitle } from './target-filter.js';

export type CollectionLogger = Pick<Logger, 'info' | 'warn' | 'error'>;

export interface CollectionDeps {
  readonly now: () => Date;
  readonly writer: FeedWriter;
  readonly createFetcher: (contact: string) => HttpFetcher;
  readonly readAutoFetchMode: () => Promise<AutoFetchMode>;
  readonly readContact: () => Promise<string | undefined>;
  readonly adapters: readonly SourceAdapter[];
  readonly logger: CollectionLogger;
}

function neverState(source: SourceKind): SourceState {
  return {
    source,
    status: 'never',
    lastAttemptAt: undefined,
    lastSuccessAt: undefined,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  };
}

function shouldSkip(state: SourceState, now: Date): boolean {
  if (state.nextAttemptAt !== undefined && Date.parse(state.nextAttemptAt) > now.getTime()) {
    return true;
  }
  if (state.lastAttemptAt !== undefined) {
    return now.getTime() - Date.parse(state.lastAttemptAt) < MIN_ATTEMPT_GAP_MS;
  }
  return false;
}

async function readModeSafely(deps: CollectionDeps): Promise<AutoFetchMode> {
  try {
    return await deps.readAutoFetchMode();
  } catch (error) {
    deps.logger.warn({ err: error }, 'feed.flag.read_failed');
    return 'disabled';
  }
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}

async function collectSource(
  deps: CollectionDeps,
  fetcher: HttpFetcher,
  adapter: SourceAdapter,
  previous: SourceState,
  now: Date,
): Promise<void> {
  const { writer, logger } = deps;
  const source = adapter.kind;
  const attemptedAt = now.toISOString();

  const recordFailure = async (status: 'failed' | 'parse_error'): Promise<void> => {
    const failures = previous.consecutiveFailures + 1;
    await writer.putSourceState({
      source,
      status,
      lastAttemptAt: attemptedAt,
      lastSuccessAt: previous.lastSuccessAt,
      consecutiveFailures: failures,
      nextAttemptAt: nextAttemptAt(now, failures, MIN_ATTEMPT_GAP_MS),
    });
  };

  if (!(await fetcher.isAllowed(adapter.url))) {
    await writer.putSourceState({
      source,
      status: 'robots_blocked',
      lastAttemptAt: attemptedAt,
      lastSuccessAt: previous.lastSuccessAt,
      consecutiveFailures: previous.consecutiveFailures,
      nextAttemptAt: undefined,
    });
    logger.warn({ source }, 'feed.robots.blocked');
    return;
  }

  const outcome = await fetcher.fetchPage(adapter.url);
  if (!outcome.ok) {
    await recordFailure('failed');
    logger.warn({ source, reason: outcome.reason, status: outcome.status }, 'feed.fetch.failed');
    return;
  }

  const { items, issues } = adapter.parse(outcome.body);
  for (const issue of issues) {
    logger.info({ source, reason: issue.reason, hint: issue.hint }, 'feed.item.unreadable');
  }
  if (items.length === 0) {
    await recordFailure('parse_error');
    logger.warn({ source, unreadable: issues.length }, 'feed.parse.empty');
    return;
  }

  const targets = items.filter((item) => isTargetTitle(item.title));
  await writer.upsertItems(source, targets, now);
  await writer.putSourceState({
    source,
    status: 'ok',
    lastAttemptAt: attemptedAt,
    lastSuccessAt: attemptedAt,
    consecutiveFailures: 0,
    nextAttemptAt: undefined,
  });
  logger.info(
    {
      source,
      fetched: items.length,
      target: targets.length,
      excluded: items.length - targets.length,
    },
    'feed.fetch.ok',
  );
}

/** 収集1回分。情報源ごとに独立して処理し、一つの失敗が他を止めない。 */
export async function runCollection(deps: CollectionDeps): Promise<void> {
  const { writer, logger } = deps;

  if ((await readModeSafely(deps)) !== 'enabled') {
    await writer.putGate('disabled', deps.now());
    return;
  }
  const contact = (await deps.readContact())?.trim();
  if (contact === undefined || contact === '') {
    await writer.putGate('disabled', deps.now());
    logger.warn({}, 'feed.contact.missing');
    return;
  }

  await writer.putGate('enabled', deps.now());
  const states = await writer.readSources();
  const fetcher = deps.createFetcher(contact);

  for (const adapter of deps.adapters) {
    const now = deps.now();
    const previous = states.find((s) => s.source === adapter.kind) ?? neverState(adapter.kind);
    if (shouldSkip(previous, now)) continue;
    try {
      await collectSource(deps, fetcher, adapter, previous, now);
    } catch (error) {
      logger.error({ source: adapter.kind, error: errorName(error) }, 'feed.fetch.failed');
      const failures = previous.consecutiveFailures + 1;
      try {
        await writer.putSourceState({
          source: adapter.kind,
          status: 'failed',
          lastAttemptAt: now.toISOString(),
          lastSuccessAt: previous.lastSuccessAt,
          consecutiveFailures: failures,
          nextAttemptAt: nextAttemptAt(now, failures, MIN_ATTEMPT_GAP_MS),
        });
      } catch (stateError) {
        logger.error(
          { source: adapter.kind, error: errorName(stateError) },
          'feed.state.write_failed',
        );
      }
    }
  }
}
