export type SystemStatus = "healthy" | "degraded" | "overloaded";
export type RetryPolicy = "none" | "naive" | "backoffJitter";

export type SimConfig = {
  // Traffic
  rps: number;          // requests per second total
  readRatio: number;    // 0..1
  payloadKB: number;    // average payload
  hotKeySkew: number;   // 0..1 (0 = uniform keys, 1 = extreme hot key)
  retryPolicy: RetryPolicy;
  rateLimitEnabled: boolean; // edge token-bucket / load shedding (HTTP 429)
  rateLimitRps: number;      // max accepted RPS forwarded downstream

  // App tier
  appInstances: number;
  appRpsPerInstance: number; // capacity
  autoscale: boolean;

  // CDN / Edge cache (offloads read traffic before origin)
  cdnEnabled: boolean;
  cdnHitRate: number;        // 0..0.9 fraction of read traffic served at edge

  // Cache
  cacheEnabled: boolean;
  baseCacheHitRate: number; // 0..1
  cacheRpsCapacity: number;

  // DB
  dbEnabled: boolean;
  dbQpsCapacity: number; // reads+writes
  dbWritePenalty: number; // >1 increases latency for writes
  replicationEnabled: boolean; // improves read capacity
  partitioningEnabled: boolean; // improves write capacity
  dbPoolerEnabled: boolean; // PgBouncer / proxy multiplexes app->DB connections

  // Async queue / worker tier (decouples writes)
  asyncQueueEnabled: boolean;
  queueWorkerQps: number;    // max background drain rate to DB

  // Chaos / failure injection (game day)
  chaosCacheColdStart: boolean; // hit rate drops to 0% (Redis flush / crash)
  chaosAzOutage: boolean;       // lose 1/3 capacity across App, Cache, Queue (or total if 1 app inst)
  chaosDbFailover: boolean;     // replicated: 55% DB cap; unreplicated: full DB outage

  // Network / base
  baseLatencyMs: number;
};

export type SimResult = {
  status: SystemStatus;

  // Derived throughputs
  traffic: {
    rps: number;
    reads: number;
    writes: number;
  };

  // Retry amplification (feedback loop during overload)
  retries: {
    policy: RetryPolicy;
    multiplier: number;
    extraRps: number;
    effectiveRps: number;
    storm: boolean;
  };

  // Edge rate limiting / load shedding
  rateLimit: {
    enabled: boolean;
    limitRps: number;
    acceptedRps: number;
    shedRps: number;
    shedRate: number;           // 0..1 fraction of client RPS shed as 429
    downstreamErrorRate: number; // 0..1 backend 5xx rate on accepted requests
  };

  // Saturation [0..>1]
  saturation: {
    app: number;
    cache: number;
    db: number;
    queue: number;
    worst: number;
    bottleneck: "app" | "cache" | "db" | "queue";
  };

  // Async queue breakdown
  queue: {
    enabled: boolean;
    incomingRps: number;
    drainCapQps: number;
    drainedQps: number;
    backlogPerSec: number;
    sat: number;
  };

  // Active chaos / game-day faults
  chaos: {
    activeFaults: string[];
    dbOutage: boolean;
    singleAppOutage: boolean;
  };

  // Skew breakdown (hot-shard peak vs average)
  skew: {
    active: boolean;
    cacheFactor: number;
    dbFactor: number;
    cacheAvg: number;
    dbAvg: number;
  };

  // CDN / Edge cache breakdown
  cdn: {
    enabled: boolean;
    hitRate: number;
    edgeHitsRps: number;
    originRps: number;
    monthlyCdn: number;
  };

  // Cache breakdown
  cache: {
    hitRate: number; // 0..1 effective hit rate
    hits: number;    // rps served by cache
    misses: number;  // rps forwarded to DB (0 when cache disabled)
  };

  // DB breakdown
  db: {
    readLoad: number;
    writeLoad: number;
    effReadCap: number;
    effWriteCap: number;
    satRead: number;
    satWrite: number;
    connsUsed: number;
    connsMax: number;
    connSat: number;
  };

  // Latency (ms)
  latency: {
    p50: number;
    p95: number;
    p99: number;
    paths: {
      hitMs: number;
      missMs: number;
      writeMs: number;
    };
    notes: string[];
  };

  // Errors
  errors: {
    rate: number; // 0..1
    reason: string;
  };

  // Costs
  cost: {
    monthlyCompute: number;
    monthlyCdn: number;
    monthlyCache: number;
    monthlyDb: number;
    monthlyQueue: number;
    monthlyLb: number;
    monthlyEgress: number;
    monthlyEgressGB: number;
    monthlyTotal: number;
    costPerMillionReq: number;
    breakdown: Array<{ label: string; value: number }>;
  };

  // Diagram data
  diagram: {
    nodes: Array<{
      id: string;
      title: string;
      subtitle: string;
      status: SystemStatus;
      metrics: Array<{ k: string; v: string }>;
    }>;
    edges: Array<{ from: string; to: string; label: string }>;
    hotspots: Array<{ label: string; severity: "low" | "med" | "high" }>;
    spofs: Array<{ id: string; label: string; detail: string; severity: "med" | "high" }>;
  };
};
