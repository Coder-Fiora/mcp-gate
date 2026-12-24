export type GatewayEventType =
  | 'approval.created'
  | 'approval.decided'
  | 'audit.appended'
  | 'upstream.status'
  | 'policy.updated';

export interface GatewayEvent {
  type: GatewayEventType;
  ts: string;
  payload: unknown;
}

type Listener = (event: GatewayEvent) => void;

export class EventBus {
  private readonly listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(type: GatewayEventType, payload: unknown): void {
    const evt: GatewayEvent = {
      type,
      ts: new Date().toISOString(),
      payload,
    };
    for (const listener of this.listeners) {
      try {
        listener(evt);
      } catch {
        // Ignore subscriber errors so one broken SSE client never disrupts others
      }
    }
  }
}
