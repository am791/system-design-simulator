import type { SimResult, SimConfig, SystemStatus } from "../types/system";

export type Recommendation = {
  title: string;
  reason: string;
  actions: string[];
  badge: string;
  severity: SystemStatus;
};

export function getRecommendations(sim: SimResult, cfg: SimConfig): Recommendation[] {
  const recs: Recommendation[] = [];
  const { bottleneck, worst } = sim.saturation;
  const satStatus: SystemStatus = worst < 0.75 ? "healthy" : worst < 1.0 ? "degraded" : "overloaded";

  const spofs = sim.diagram.spofs;

  if (worst < 0.75 && spofs.length === 0) {
    recs.push({
      title: "System is healthy",
      reason: "All tiers have sufficient headroom and no single points of failure.",
      actions: ["No immediate scaling required", "Monitor traffic growth"],
      badge: "healthy",
      severity: "healthy",
    });
    return recs;
  }

  if (worst < 0.75 && spofs.length > 0) {
    recs.push({
      title: "Single point of failure detected",
      reason: spofs.map((s) => s.label).join(" · "),
      actions: spofs.map((s) =>
        s.id === "app"
          ? "Increase app instances to at least 2"
          : "Enable replication for DB failover"
      ),
      badge: "spof",
      severity: "degraded",
    });
    return recs;
  }

  if (bottleneck === "app") {
    recs.push({
      title: "App tier is the bottleneck",
      reason: "App saturation is limiting throughput and increasing latency.",
      actions: [
        "Increase app instances",
        "Optimize per-request compute",
        cfg.cacheEnabled ? "Check downstream DB saturation" : "Enable cache for read-heavy traffic",
      ],
      badge: "app",
      severity: satStatus,
    });
  }

  if (bottleneck === "cache") {
    recs.push({
      title: "Cache is saturated",
      reason: "Cache throughput is limiting read scalability.",
      actions: [
        "Increase cache capacity",
        "Improve cache hit rate",
        "Reduce payload size if possible",
      ],
      badge: "cache",
      severity: satStatus,
    });
  }

  if (bottleneck === "queue") {
    recs.push({
      title: "Queue consumer lag is building",
      reason: `Writes (${Math.round(sim.queue.incomingRps)} rps) exceed worker drain capacity (${Math.round(sim.queue.drainCapQps)} qps).`,
      actions: [
        "Increase queue worker drain capacity",
        "Check downstream DB write headroom",
        "Add rate limiting or DLQ backpressure",
      ],
      badge: "queue",
      severity: satStatus,
    });
  }

  if (bottleneck === "db") {
    const readDominated = sim.db.satRead >= sim.db.satWrite;

    recs.push({
      title: "Database is the bottleneck",
      reason: readDominated
        ? cfg.cacheEnabled
          ? "Read pressure (cache misses) is driving DB saturation and tail latency."
          : "Read pressure is driving DB saturation and tail latency."
        : "Write pressure is driving DB saturation and tail latency.",
      actions: readDominated
        ? [
            cfg.cacheEnabled ? "Increase cache hit rate" : "Enable cache for read-heavy traffic",
            cfg.replicationEnabled ? "Increase DB capacity" : "Enable replication for read scalability",
          ]
        : [
            cfg.partitioningEnabled
              ? "Increase DB capacity"
              : "Enable partitioning to improve write throughput",
            "Reduce write amplification",
          ],
      badge: "db",
      severity: satStatus,
    });
  }

  if (cfg.hotKeySkew >= 0.35 && (bottleneck === "db" || bottleneck === "cache")) {
    recs.push({
      title: "Hot-key skew amplifying peak load",
      reason: cfg.partitioningEnabled && bottleneck === "db"
        ? "Traffic concentrates on a single shard; partitioning spreads average load, not a hot key."
        : "Uneven key distribution is saturating a single cache node or DB shard.",
      actions: [
        "Reduce hot-key skew or add key salting",
        "Add local L1 cache / request coalescing (singleflight)",
      ],
      badge: "skew",
      severity: satStatus,
    });
  }

  if (cfg.dbEnabled && sim.db.connSat >= 0.8 && !cfg.dbPoolerEnabled) {
    recs.push({
      title: "DB connection pool pressure",
      reason: `App instances are holding ${sim.db.connsUsed}/${sim.db.connsMax} DB connections (${Math.round(sim.db.connSat * 100)}%).`,
      actions: [
        "Enable connection pooler (PgBouncer)",
        "Reduce DB connection overhead from app tier",
      ],
      badge: "pool",
      severity: sim.db.connSat >= 1 ? "overloaded" : "degraded",
    });
  }

  if (sim.retries.storm) {
    recs.push({
      title: "Retry storm amplifying outage",
      reason: `Naive retries add +${Math.round(sim.retries.extraRps)} rps (${sim.retries.multiplier.toFixed(2)}× load) during overload.`,
      actions: [
        "Switch retry policy to backoff + jitter",
        "Add rate limiting or circuit breaker",
      ],
      badge: "retry",
      severity: "overloaded",
    });
  }

  if (sim.latency.p95 > sim.latency.p50 * 2 && worst < 1.0) {
    recs.push({
      title: "High tail latency detected",
      reason: "p95 is elevated even before full saturation.",
      actions: [
        "Introduce rate limiting or buffering",
        "Reduce request variance",
        "Investigate uneven traffic distribution",
      ],
      badge: "latency",
      severity: "degraded",
    });
  }

  return recs;
}
