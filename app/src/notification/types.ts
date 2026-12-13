export type NotificationSource = 'news' | 'schedule';
export type DeliverabilityState = 'ok' | 'blocked';
export type EventState = 'baselined' | 'pending' | 'done' | 'expired';
export type DeliveryStatus = 'sending' | 'sent' | 'retry' | 'failed' | 'gave_up';

export interface Subscriber {
  readonly userId: string;
  readonly email: string;
  readonly enabled: boolean;
  readonly enabledSince: string;
  readonly deliverability: DeliverabilityState;
  readonly updatedAt: string;
}

export interface NotificationEvent {
  readonly eventId: string;
  readonly url: string;
  readonly title: string;
  readonly date: string;
  readonly category: string;
  readonly source: NotificationSource;
  readonly firstSeenAt: string;
  readonly detectedAt: string;
  readonly state: EventState;
}

export interface Delivery {
  readonly eventId: string;
  readonly userId: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly nextAttemptAt: string | undefined;
  readonly leaseUntil: string | undefined;
}
