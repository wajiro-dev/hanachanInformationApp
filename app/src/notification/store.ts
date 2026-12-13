import type { ServiceDefinition } from '../services/registry.js';
import { createDynamoDocumentClient, createDynamoNotificationStore } from './dynamo-store.js';
import { createMemoryNotificationStore } from './memory-store.js';
import type {
  DeliverabilityState,
  Delivery,
  DeliveryStatus,
  NotificationEvent,
  NotificationSource,
  Subscriber,
} from './types.js';

/** Web が使う範囲。購読者の一覧は含めない。 */
export interface SubscriberStore {
  get(userId: string): Promise<Subscriber | undefined>;
  /** 存在しないときだけ作る。作ったら true、既にあれば false。 */
  createIfAbsent(subscriber: Subscriber): Promise<boolean>;
  /** ON/OFF を更新する。OFF から ON への切り替えでだけ enabledSince を now にする。存在しなければ undefined。 */
  setEnabled(userId: string, enabled: boolean, now: Date): Promise<Subscriber | undefined>;
  /** メールアドレスが変わったときだけ更新し、deliverability を ok に戻す。 */
  syncEmail(userId: string, email: string, now: Date): Promise<void>;
  setDeliverability(userId: string, state: DeliverabilityState, now: Date): Promise<void>;
}

export interface DeliveryResult {
  readonly status: Exclude<DeliveryStatus, 'sending'>;
  readonly attempts: number;
  readonly nextAttemptAt?: Date;
}

/** 定期ジョブが使う範囲。 */
export interface NotificationStore extends SubscriberStore {
  /** 定期ジョブ専用。 */
  list(): Promise<readonly Subscriber[]>;
  /** 未記録のときだけ作る。作ったら true。 */
  putEventIfAbsent(event: NotificationEvent): Promise<boolean>;
  isBaselined(source: NotificationSource): Promise<boolean>;
  putBaseline(source: NotificationSource, at: Date): Promise<void>;
  listPending(): Promise<readonly NotificationEvent[]>;
  /** pending のイベントだけを done / expired にする。 */
  setEventState(eventId: string, state: 'done' | 'expired', now: Date): Promise<void>;
  listDeliveries(eventId: string): Promise<readonly Delivery[]>;
  /** 確保できたら true。存在しない、リース切れの sending、retry のときだけ確保できる。 */
  claimDelivery(eventId: string, userId: string, now: Date, lease: Date): Promise<boolean>;
  /** sending の配信記録だけを結果で更新する。 */
  finishDelivery(eventId: string, userId: string, result: DeliveryResult): Promise<void>;
}

export const notificationStoreDefinition: ServiceDefinition<NotificationStore> = {
  name: 'notification-store',
  createLocal: () => createMemoryNotificationStore(),
  createAws: (_context, aws) =>
    createDynamoNotificationStore(
      createDynamoDocumentClient(aws.region),
      aws.notificationTableName,
    ),
};
