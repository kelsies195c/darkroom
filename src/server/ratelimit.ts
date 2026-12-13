// Per-IP and global sliding-window limits for the model route.
// ponytail: in-memory per server instance; a shared store (DynamoDB/Redis) if the demo gets real traffic.

export type Limiter = { check(ip: string, now?: number): string | null };

export function createLimiter(perIp: number, global: number, windowMs = 3_600_000): Limiter {
  const seen = new Map<string, number[]>();
  let all: number[] = [];
  return {
    check(ip, now = Date.now()) {
      const mine = (seen.get(ip) ?? []).filter((t) => now - t < windowMs);
      all = all.filter((t) => now - t < windowMs);
      if (mine.length >= perIp) {
        seen.set(ip, mine);
        return "You've asked for a lot of looks this hour. Saved looks and replays still work without the model.";
      }
      if (all.length >= global) return "The demo is busy right now. Try again in a few minutes; saved looks and replays still work.";
      mine.push(now);
      all.push(now);
      seen.set(ip, mine);
      if (seen.size > 5000) seen.clear();
      return null;
    },
  };
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
