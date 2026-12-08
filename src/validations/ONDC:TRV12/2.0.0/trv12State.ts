import { fetchData, saveData } from "../../../utils/redisUtils";

const localFallbackState = new Map<string, any>();

export async function saveTrv12State(
  sessionID: string,
  transactionId: string | undefined,
  key: string,
  value: Record<string, any>
): Promise<void> {
  if (!transactionId) return;
  const memKey = `${sessionID}:${transactionId}:${key}`;
  localFallbackState.set(memKey, value);
  if (localFallbackState.size > 5000) {
    const firstKey = localFallbackState.keys().next().value;
    if (firstKey) localFallbackState.delete(firstKey);
  }
  await saveData(sessionID, transactionId, `trv12_${key}`, value);
}

export async function fetchTrv12State(
  sessionID: string,
  transactionId: string | undefined,
  key: string
): Promise<Record<string, any> | null> {
  if (!transactionId) return null;
  const memKey = `${sessionID}:${transactionId}:${key}`;
  const fromRedis = await fetchData(sessionID, transactionId, `trv12_${key}`);
  if (fromRedis) return fromRedis;
  return localFallbackState.get(memKey) || null;
}

export function clearLocalTrv12StateForTests(): void {
  localFallbackState.clear();
}
