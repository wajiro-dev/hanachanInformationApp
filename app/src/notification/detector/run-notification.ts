import type { Logger } from 'pino';
import { todayJst, type FeedReader } from '../../feed/index.js';
import { MAX_SENDS_PER_RUN, STALE_AFTER_MS } from '../policy.js';
import type { NotificationStore } from '../store.js';
import type { Delivery, NotificationEvent } from '../types.js';
import type { UnsubscribeTokens } from '../unsubscribe-token.js';
import { detectFromReader } from './detect.js';
import { deliverToUser } from './deliver.js';
import { selectRecipients } from './eligibility.js';
import { isSendable, type FlagReaders } from './flags.js';
import { composeMail } from './mail.js';
import type { Mailer } from './mailer.js';

const TIME_RESERVE_MS = 30_000;
const TERMINAL: ReadonlySet<Delivery['status']> = new Set(['sent', 'failed', 'gave_up']);

export interface RunDeps {
  readonly flags: Pick<FlagReaders, 'readSettings'>;
  readonly reader: FeedReader;
  readonly store: NotificationStore;
  readonly mailer: Mailer;
  readonly createTokens: (secret: string) => UnsubscribeTokens;
  readonly siteBaseUrl: string;
  readonly sendIntervalMs: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => Date;
  readonly logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  /** Lambda の残り時間(ミリ秒)。 */
  readonly remainingMs?: () => number;
}

export interface RunSummary {
  readonly status: 'disabled' | 'completed' | 'stopped';
  readonly stopReason?: 'send_limit' | 'time' | 'throttled';
  readonly baselined: number;
  readonly detected: number;
  readonly expired: number;
  readonly sent: number;
  readonly retry: number;
  readonly failed: number;
  readonly gaveUp: number;
  readonly done: number;
}

const emptySummary: RunSummary = {
  status: 'completed',
  baselined: 0,
  detected: 0,
  expired: 0,
  sent: 0,
  retry: 0,
  failed: 0,
  gaveUp: 0,
  done: 0,
};

function isExpired(event: NotificationEvent, now: Date): boolean {
  return event.source === 'news'
    ? now.getTime() - new Date(event.firstSeenAt).getTime() > STALE_AFTER_MS
    : event.date < todayJst(now);
}

export async function runNotification(deps: RunDeps): Promise<RunSummary> {
  const { store, logger } = deps;
  const settings = await deps.flags.readSettings();
  if (!isSendable(settings)) {
    logger.info(
      { event: 'notification.run', status: 'disabled', enabled: settings.enabled },
      'notification disabled or not configured',
    );
    return { ...emptySummary, status: 'disabled' };
  }

  const now = deps.now();
  const summary = { ...emptySummary } as { -readonly [K in keyof RunSummary]: RunSummary[K] };
  const detection = await detectFromReader(deps.reader, store, now);
  summary.baselined = detection.baselined.length;
  summary.detected = detection.newEvents.length;
  for (const event of detection.newEvents)
    logger.info(
      { event: 'notification.event.detected', eventId: event.eventId, source: event.source },
      'new event detected',
    );

  const pending: NotificationEvent[] = [];
  for (const event of await store.listPending()) {
    if (isExpired(event, now)) {
      await store.setEventState(event.eventId, 'expired', now);
      summary.expired += 1;
      logger.info(
        { event: 'notification.event.expired', eventId: event.eventId, source: event.source },
        'event expired without sending',
      );
    } else pending.push(event);
  }

  const subscribers = await store.list();
  const tokens = deps.createTokens(settings.unsubscribeSecret);
  const remaining = deps.remainingMs ?? (() => Number.POSITIVE_INFINITY);
  let sends = 0;
  let stopReason: RunSummary['stopReason'];

  outer: for (const event of pending) {
    const recipients = selectRecipients(event, subscribers);
    const known = new Map<string, Delivery>(
      (await store.listDeliveries(event.eventId)).map((d) => [d.userId, d]),
    );
    for (const subscriber of recipients) {
      if (sends >= MAX_SENDS_PER_RUN) stopReason = 'send_limit';
      else if (remaining() < TIME_RESERVE_MS) stopReason = 'time';
      if (stopReason !== undefined) break outer;
      try {
        const result = await deliverToUser(
          {
            store,
            mailer: deps.mailer,
            sleep: deps.sleep,
            now: deps.now,
            logger,
            compose: async (target, user) =>
              composeMail({
                event: target,
                siteBaseUrl: deps.siteBaseUrl,
                unsubscribeToken: await tokens.sign(user.userId),
                operatorContact: settings.contact,
              }),
          },
          event,
          subscriber,
          known.get(subscriber.userId),
        );
        sends += result.sends;
        if (result.outcome === 'sent') summary.sent += 1;
        else if (result.outcome === 'retry') summary.retry += 1;
        else if (result.outcome === 'failed') summary.failed += 1;
        else if (result.outcome === 'gave_up') summary.gaveUp += 1;
        else if (result.outcome === 'abort') {
          stopReason = 'throttled';
          break outer;
        }
        if (result.sends > 0 && deps.sendIntervalMs > 0) await deps.sleep(deps.sendIntervalMs);
      } catch (error) {
        logger.error(
          {
            event: 'notification.delivery.error',
            eventId: event.eventId,
            userId: subscriber.userId,
            err: error,
          },
          'delivery failed unexpectedly',
        );
      }
    }
    const finished = (await store.listDeliveries(event.eventId)).filter((d) =>
      TERMINAL.has(d.status),
    );
    const doneUsers = new Set(finished.map((d) => d.userId));
    if (recipients.every((r) => doneUsers.has(r.userId))) {
      await store.setEventState(event.eventId, 'done', deps.now());
      summary.done += 1;
    }
  }

  const result: RunSummary = {
    ...summary,
    status: stopReason === undefined ? 'completed' : 'stopped',
    ...(stopReason === undefined ? {} : { stopReason }),
  };
  logger.info({ event: 'notification.run', ...result }, 'notification run finished');
  return result;
}
