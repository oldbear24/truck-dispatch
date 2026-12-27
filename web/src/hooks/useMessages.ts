import { useCallback, useRef, useState } from 'react';
import type { Message } from '../Messages';

/** The latest message about each truck, two at most. */
export function useMessages() {
  const [messages, setMessages] = useState<Message[]>([]);
  const last = useRef(0);
  const say = useCallback((m: Omit<Message, 'id'>) => {
    const id = ++last.current;
    setMessages((old) => [{ ...m, id }, ...old.filter((k) => k.truck !== m.truck)].slice(0, 2));
  }, []);
  const drop = useCallback((id: number) => setMessages((old) => old.filter((m) => m.id !== id)), []);
  return { messages, say, drop };
}
