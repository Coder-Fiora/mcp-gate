import { useEffect, useState } from 'react';

export function useSSE(token: string, onEvent: (eventType: string, data: unknown) => void) {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!token) {
      setConnected(false);
      return;
    }

    const url = `/api/events?token=${encodeURIComponent(token)}`;
    const es = new EventSource(url);

    const handle = (type: string) => (ev: MessageEvent) => {
      try {
        onEvent(type, JSON.parse(ev.data));
      } catch {
        onEvent(type, ev.data);
      }
    };

    es.addEventListener('connected', () => setConnected(true));
    es.addEventListener('approval.created', handle('approval.created'));
    es.addEventListener('approval.decided', handle('approval.decided'));
    es.addEventListener('audit.appended', handle('audit.appended'));
    es.addEventListener('upstream.status', handle('upstream.status'));
    es.addEventListener('policy.updated', handle('policy.updated'));
    es.onerror = () => setConnected(false);

    return () => {
      es.close();
      setConnected(false);
    };
  }, [token, onEvent]);

  return connected;
}
