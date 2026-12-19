import type { SimConfig, SimResult, SystemStatus } from "../types/system";

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

function statusFromWorstSat(worst: number): SystemStatus {
  if (worst < 0.75) return "healthy";
  if (worst < 1.0) return "degraded";
  return "overloaded";
}

// Simple cost assumptions (tweak later)
const SECONDS_PER_MONTH = 30 * 24 * 3600;
const COST = {
  appInstanceMonthly: 32,     // per instance / month
  lbMonthly: 22,              // managed load balancer base / month
  rateLimitMonthly: 15,       // edge WAF / rate-limit rule overhead
  cdnMonthly: 18,             // managed CDN base / month
  cdnEgressPerGB: 0.03,       // discounted edge delivery $/GB
  cacheMonthly: 55,           // base cache
  cacheScalePerK: 18,         // per 1000 rps capacity
  dbMonthly: 140,             // base db
  dbScalePer100: 35,          // per 100 qps capacity
  dbPoolerMonthly: 25,        // managed PgBouncer / proxy
  queueMonthly: 30,           // managed queue base (SQS / Kafka-lite)
  queueWorkerPer100: 24,      // background worker compute per 100 drain QPS
  egressPerGB: 0.09,          // simplified internet egress $/GB
};
const DB_CONNS_PER_INSTANCE = 20;

export function simulate(cfg: SimConfig): SimResult {
  const clientRps = Math.max(0, cfg.rps);
  const clientReadRatio = clamp(cfg.readRatio, 0, 1);
  const clientReads = clientRps * clientReadRatio;
  const clientWrites = clientRps - clientReads;

  // CDN / Edge cache offloads read traffic before it reaches the origin
  const cdnEnabled = cfg.cdnEnabled;
  const cdnHitRateEff = cdnEnabled ? clamp(cfg.cdnHitRate, 0, 0.9) : 0;
  const cdnHitsRps = cdnEnabled ? clientReads * cdnHitRateEff : 0;
  const originClientRps = Math.max(0, clientRps - cdnHitsRps);
  const originReads = Math.max(0, clientReads - cdnHitsRps);
  const readRatio = originClientRps > 0 ? originReads / originClientRps : 0;

  // Shared constants
  const appInstances = Math.max(1, cfg.appInstances);
  const singleAppOutage = cfg.chaosAzOutage && appInstances === 1;
  const azFactor = cfg.chaosAzOutage ? 2 / 3 : 1.0;
  const effAppInstances = singleAppOutage ? 0 : appInstances * azFactor;
  const appCapacity = singleAppOutage
    ? 0
    : effAppInstances * Math.max(1, cfg.appRpsPerInstance) * (cfg.autoscale ? 1.08 : 1.0);

  const cacheEnabled = cfg.cacheEnabled;
  const cacheColdStart = cacheEnabled && cfg.chaosCacheColdStart;
  const cacheCapacity = Math.max(1, cfg.cacheRpsCapacity * azFactor);
  const hitRateBase = clamp(cfg.baseCacheHitRate, 0, 0.95);
  const skew = clamp(cfg.hotKeySkew, 0, 1);
  const cacheSkewFactor = 1 + skew * 0.9;
  // Partitioning improves average capacity, but a single hot key still hits one shard
  const dbSkewFactor = 1 + skew * (cfg.partitioningEnabled ? 1.3 : 0.85);
  const payloadPenalty = clamp((cfg.payloadKB - 8) / 80, 0, 0.25);

  const dbEnabled = cfg.dbEnabled;
  const dbOutage = dbEnabled && cfg.chaosDbFailover && !cfg.replicationEnabled;
  const dbFailoverDegraded = dbEnabled && cfg.chaosDbFailover && cfg.replicationEnabled;
  const dbFailoverFactor = dbFailoverDegraded ? 0.55 : 1.0;
  const baseDbCap = Math.max(1, cfg.dbQpsCapacity);
  const readBoost = cfg.replicationEnabled ? 1.35 : 1.0;
  const writeBoost = cfg.partitioningEnabled ? 1.25 : 1.0;
  const effReadCap = baseDbCap * readBoost * dbFailoverFactor;
  const effWriteCap = baseDbCap * writeBoost * dbFailoverFactor;

  // DB connection pool exhaustion: each app instance opens DB connections unless multiplexed by a pooler
  const rawDbConns = appInstances * DB_CONNS_PER_INSTANCE;
  const connsMax = Math.round(120 + baseDbCap * 0.2);
  const connsUsed = dbEnabled
    ? cfg.dbPoolerEnabled
      ? Math.max(20, Math.round(rawDbConns * 0.25))
      : rawDbConns
    : 0;
  const connSat = dbEnabled ? connsUsed / connsMax : 0;
  const connOverhead = dbEnabled ? clamp((connSat - 0.75) * 0.5, 0, 0.6) : 0;
  const asyncQueueEnabled = cfg.asyncQueueEnabled;
  const queueCap = Math.max(10, cfg.queueWorkerQps * azFactor);

  function evalLoad(loadRps: number) {
    const loadReads = loadRps * readRatio;
    const loadWrites = loadRps - loadReads;
    const sApp = singleAppOutage ? 9.99 : loadRps / appCapacity;

    const cReads = cacheEnabled ? loadReads : 0;
    const sCacheAvg = cacheEnabled ? cReads / cacheCapacity : 0;
    const sCache = cacheEnabled ? sCacheAvg * cacheSkewFactor : 0;

    const cSatPenalty = clamp((sCache - 0.7) * 0.22, 0, 0.25);
    const hr =
      cacheEnabled && !cacheColdStart
        ? clamp(hitRateBase - payloadPenalty - cSatPenalty, 0, 0.95)
        : 0;
    const cHits = cReads * hr;
    const cMisses = cReads - cHits;

    const qIncoming = asyncQueueEnabled ? loadWrites : 0;
    const qDrained = asyncQueueEnabled ? Math.min(qIncoming, queueCap) : loadWrites;
    const qBacklog = asyncQueueEnabled ? Math.max(0, qIncoming - queueCap) : 0;
    const sQueue = asyncQueueEnabled ? qIncoming / queueCap : 0;

    const dReadLoad = cacheEnabled ? cMisses : loadReads;
    const dWriteLoad = qDrained;
    const sDbReadAvg = dbEnabled ? dReadLoad / effReadCap : 0;
    const sDbWriteAvg = dbEnabled ? dWriteLoad / effWriteCap : 0;
    const sDbAvg = sDbReadAvg + sDbWriteAvg;
    // Queued workers batch/smooth writes, reducing hot-key spike amplification on writes
    const writeSkewFactor = asyncQueueEnabled ? 1 + (dbSkewFactor - 1) * 0.45 : dbSkewFactor;
    const sDbRead = sDbReadAvg * dbSkewFactor;
    const sDbWrite = sDbWriteAvg * writeSkewFactor;
    const sDbQuery = sDbRead + sDbWrite;
    const sDb = dbEnabled ? (dbOutage ? 9.99 : Math.max(sDbQuery * (1 + connOverhead), connSat)) : 0;

    const w = Math.max(sApp, sCache, sDb, sQueue);
    let err = 0;
    if (singleAppOutage || dbOutage) {
      err = 1;
    } else if (w >= 1) {
      err = clamp(0.015 + ((w - 1) / w) * 0.985, 0, 1);
    } else if (w >= 0.85) {
      err = (w - 0.85) * 0.1;
    }

    return {
      reads: loadReads,
      writes: loadWrites,
      satApp: sApp,
      satCacheAvg: sCacheAvg,
      satCache: sCache,
      hitRate: hr,
      cacheHits: cHits,
      cacheMisses: cMisses,
      queueIncoming: qIncoming,
      queueDrained: qDrained,
      queueBacklog: qBacklog,
      satQueue: sQueue,
      dbReadLoad: dReadLoad,
      dbWriteLoad: dWriteLoad,
      satDbAvg: sDbAvg,
      satDbRead: sDbRead,
      satDbWrite: sDbWrite,
      satDbQuery: sDbQuery,
      satDb: sDb,
      worst: w,
      errorRate: err,
    };
  }

  const limitRps = Math.max(10, cfg.rateLimitRps);

  // Fixed-point solver for retry feedback loop (errors -> retries -> higher load -> more errors)
  // Edge rate limiter caps load forwarded downstream, breaking naive retry storms.
  let retryMultiplier = 1;
  if (cfg.retryPolicy !== "none" && originClientRps > 0) {
    for (let i = 0; i < 6; i++) {
      const loadBeforeCap = originClientRps * retryMultiplier;
      const accepted = cfg.rateLimitEnabled ? Math.min(loadBeforeCap, limitRps) : loadBeforeCap;
      const pass = evalLoad(accepted);
      const target =
        cfg.retryPolicy === "naive"
          ? Math.min(2.6, 1 + pass.errorRate * 3.0)
          : Math.min(1.25, 1 + pass.errorRate * 0.45); // retry budget + jitter
      retryMultiplier = retryMultiplier * 0.45 + target * 0.55;
    }
  }

  const rawEffectiveRps = originClientRps * retryMultiplier;
  const rps = cfg.rateLimitEnabled ? Math.min(rawEffectiveRps, limitRps) : rawEffectiveRps;
  const acceptedClientRps = cfg.rateLimitEnabled ? Math.min(originClientRps, limitRps) : originClientRps;
  const shedRps = Math.max(0, originClientRps - acceptedClientRps);
  const shedRate = clientRps > 0 ? shedRps / clientRps : 0;

  const retryExtraRps = Math.max(0, rps - acceptedClientRps);
  const retryStorm = cfg.retryPolicy === "naive" && originClientRps > 0 && retryExtraRps >= originClientRps * 0.15;

  const {
    reads,
    writes,
    satApp,
    satCacheAvg,
    satCache,
    hitRate,
    cacheHits,
    cacheMisses,
    queueIncoming,
    queueDrained,
    queueBacklog,
    satQueue,
    dbReadLoad,
    dbWriteLoad,
    satDbAvg,
    satDbRead,
    satDbWrite,
    satDbQuery,
    satDb,
    worst,
    errorRate: downstreamErrorRate,
  } = evalLoad(rps);

  // Combined client-visible rejection rate (CDN edge hits succeed; origin sees 429 + 5xx)
  const originRejectionRate =
    originClientRps > 0
      ? 1 - (1 - shedRps / originClientRps) * (1 - downstreamErrorRate)
      : 0;
  const errorRate = clientRps > 0 ? (originClientRps / clientRps) * originRejectionRate : 0;

  // Bottleneck
  const bottleneck =
    worst === satDb ? "db" : worst === satQueue ? "queue" : worst === satCache ? "cache" : "app";
  const status = statusFromWorstSat(worst);

  // Latency model: additive path-based latency (cache hit vs miss vs write) + payload overhead
  const satCurve = (s: number) => 1 + Math.pow(clamp(s, 0, 2.5), 2) * 0.7; // grows fast after 1.0
  const base = Math.max(5, cfg.baseLatencyMs);

  const payloadMs = Math.max(0, cfg.payloadKB - 8) * 0.12;
  const appMs = base * 0.55 * satCurve(satApp) + payloadMs;
  const cacheLookupMs = cacheEnabled ? base * 0.12 * satCurve(satCache) : 0;
  const dbReadMs = dbEnabled ? base * 0.45 * satCurve(satDb) : 0;
  const dbWriteMs = dbEnabled ? dbReadMs * Math.max(1, cfg.dbWritePenalty) : 0;

  const hitLatency = appMs + cacheLookupMs;
  const missLatency = appMs + cacheLookupMs + dbReadMs; // cacheLookupMs is 0 when cache disabled
  // With an async queue, clients wait for fast enqueue instead of synchronous DB write latency
  const writeLatency = asyncQueueEnabled
    ? appMs + base * 0.1 * satCurve(Math.min(satQueue, 1.5))
    : appMs + dbWriteMs;

  const totalRps = Math.max(1, rps);
  const wHit = rps > 0 ? cacheHits / totalRps : 0;
  const wMiss = rps > 0 ? (cacheEnabled ? cacheMisses : reads) / totalRps : 0;
  const wWrite = rps > 0 ? writes / totalRps : 0;

  const originP50 =
    rps > 0
      ? wHit * hitLatency + wMiss * missLatency + wWrite * writeLatency
      : appMs;

  // Blend fast CDN edge hits into client-visible p50; origin tail still governs p95/p99
  const edgeHitMs = Math.max(8, base * 0.25 + payloadMs * 0.4);
  const cdnShare = clientRps > 0 ? cdnHitsRps / clientRps : 0;
  const originShare = 1 - cdnShare;
  const p50 = cdnEnabled && clientRps > 0 ? cdnShare * edgeHitMs + originShare * originP50 : originP50;

  // p95 reflects both saturation tail amplification and slowest meaningful path (>= 5% traffic)
  const pathTail = [
    { w: wHit * originShare, ms: hitLatency },
    { w: wMiss * originShare, ms: missLatency },
    { w: wWrite * originShare, ms: writeLatency },
  ].reduce((max, p) => (p.w >= 0.05 ? Math.max(max, p.ms) : max), p50);

  const tailAmp = 1.35 + clamp((worst - 0.7) * 1.25, 0, 1.8);
  const p95 = Math.max(
    (originShare >= 0.05 ? originP50 : p50) * tailAmp,
    pathTail * (1 + clamp((worst - 0.5) * 0.9, 0.15, 1.6))
  );

  // p99 captures rare slow paths (>= 1% traffic) and sharper queueing tails
  const pathTail99 = [
    { w: wHit * originShare, ms: hitLatency },
    { w: wMiss * originShare, ms: missLatency },
    { w: wWrite * originShare, ms: writeLatency },
  ].reduce((max, p) => (p.w >= 0.01 ? Math.max(max, p.ms) : max), p50);

  const tailAmp99 = 1.65 + clamp((worst - 0.65) * 2.1, 0, 3.0);
  const p99 = Math.max(
    p95 * 1.15,
    (originShare >= 0.01 ? originP50 : p50) * tailAmp99,
    pathTail99 * (1 + clamp((worst - 0.4) * 1.35, 0.25, 2.5))
  );

  // Errors model: reason derived from dominant overload or injected fault condition
  let errorReason = "None";
  if (dbOutage) {
    errorReason = "DB outage (no replica for failover)";
  } else if (singleAppOutage) {
    errorReason = "Single app instance lost in AZ outage";
  } else if (worst >= 1) {
    errorReason =
      bottleneck === "db"
        ? connSat >= 1 && connSat >= satDbQuery
          ? "DB connection pool exhausted"
          : "DB saturation (timeouts)"
        : bottleneck === "queue"
          ? "Queue consumer lag (backlog growing)"
          : bottleneck === "app"
            ? "App queue overflow"
            : "Cache saturation";
  } else if (worst >= 0.85) {
    errorReason = "Tail latency spikes";
  } else if (shedRps >= 1) {
    errorReason = "Rate limited (429 load shedding)";
  }

  const notes: string[] = [];
  if (bottleneck === "db" && satDbWrite > satDbRead) notes.push("Write pressure is dominating DB saturation.");
  if (bottleneck === "db" && satDbRead >= satDbWrite) {
    notes.push(
      cacheEnabled
        ? "Read pressure (cache misses) is dominating DB saturation."
        : "Read pressure is dominating DB saturation."
    );
  }
  if (!cacheEnabled) notes.push("Cache disabled; DB reads will increase.");
  if (cacheEnabled && hitRate < 0.55) notes.push("Cache hit rate is low; consider bigger cache or better keys.");
  if (cfg.autoscale && satApp > 0.85) notes.push("Autoscaling helps slightly; add instances for more headroom.");
  if (skew >= 0.35 && ((dbEnabled && satDb >= 0.75) || (cacheEnabled && satCache >= 0.75))) {
    notes.push("Hot-key skew is pushing a single shard/node above average utilization.");
  }
  if (cfg.partitioningEnabled && skew >= 0.4 && dbEnabled && satDb >= 0.75) {
    notes.push("Partitioning won't fix a hot key — use key salting, L1 cache, or batching.");
  }
  if (dbEnabled && connSat >= 0.8 && !cfg.dbPoolerEnabled) {
    notes.push("Too many app-to-DB connections; enable a connection pooler (e.g., PgBouncer).");
  }
  if (retryStorm) {
    notes.push(
      `Retry storm: naive retries amplify load by ${retryMultiplier.toFixed(2)}× (+${Math.round(retryExtraRps)} rps).`
    );
  }
  if (shedRps >= 1) {
    notes.push(
      `Rate limiter is shedding ${Math.round(shedRps)} rps (${(shedRate * 100).toFixed(1)}% HTTP 429) to protect downstream tiers.`
    );
  }
  if (asyncQueueEnabled) {
    notes.push(
      queueBacklog >= 1
        ? `Async queue lag growing (+${Math.round(queueBacklog)} msg/s); scale workers above ${Math.round(queueIncoming)} qps.`
        : "Async queue decouples writes (eventual consistency); clients wait for enqueue only."
    );
  }
  const activeFaults: string[] = [];
  if (cacheColdStart) {
    activeFaults.push("Cache cold start");
    notes.push("Chaos: cache cold start (0% hit rate) — all reads are hitting the DB.");
  }
  if (cfg.chaosAzOutage) {
    activeFaults.push("AZ outage");
    notes.push(
      singleAppOutage
        ? "Chaos: AZ outage took down the only app instance (100% downtime)."
        : "Chaos: AZ outage reduced App, Cache, and Queue capacity by 33%."
    );
  }
  if (dbOutage) {
    activeFaults.push("DB outage");
    notes.push("Chaos: DB primary failed with no replica — complete outage until restored.");
  } else if (dbFailoverDegraded) {
    activeFaults.push("DB failover");
    notes.push("Chaos: DB primary failover in progress — effective DB capacity reduced to 55%.");
  }
  if (cdnEnabled && cdnHitsRps >= 1) {
    notes.push(
      `CDN serves ${Math.round(cdnHitsRps)} rps (${Math.round(cdnShare * 100)}% of total) at the edge, reducing origin load & egress cost.`
    );
  }

  // Cost model (includes LB base + network egress driven by rps * payloadKB)
  const monthlyCompute = appInstances * COST.appInstanceMonthly;
  const monthlyLb = COST.lbMonthly + (cfg.rateLimitEnabled ? COST.rateLimitMonthly : 0);
  const monthlyCache = cacheEnabled
    ? COST.cacheMonthly + (Math.max(1, cfg.cacheRpsCapacity) / 1000) * COST.cacheScalePerK
    : 0;

  const monthlyDb = dbEnabled
    ? COST.dbMonthly +
      (baseDbCap / 100) * COST.dbScalePer100 +
      (cfg.replicationEnabled ? 55 : 0) +
      (cfg.partitioningEnabled ? 35 : 0) +
      (cfg.dbPoolerEnabled ? COST.dbPoolerMonthly : 0)
    : 0;

  const monthlyQueue = asyncQueueEnabled
    ? COST.queueMonthly + (Math.max(10, cfg.queueWorkerQps) / 100) * COST.queueWorkerPer100
    : 0;

  const originRequests = originClientRps * SECONDS_PER_MONTH;
  const cdnRequests = cdnHitsRps * SECONDS_PER_MONTH;
  const monthlyEgressGB = (originRequests * cfg.payloadKB) / (1024 * 1024);
  const monthlyCdnGB = (cdnRequests * cfg.payloadKB) / (1024 * 1024);
  const monthlyEgress = monthlyEgressGB * COST.egressPerGB;
  const monthlyCdn = cdnEnabled ? COST.cdnMonthly + monthlyCdnGB * COST.cdnEgressPerGB : 0;
  const monthlyRequests = clientRps * SECONDS_PER_MONTH;

  const monthlyTotal =
    monthlyCompute + monthlyLb + monthlyCdn + monthlyCache + monthlyDb + monthlyQueue + monthlyEgress;
  const costPerMillionReq = monthlyRequests > 0 ? (monthlyTotal / monthlyRequests) * 1_000_000 : 0;

  const egressLabel =
    monthlyEgressGB >= 1024
      ? `Origin egress (${(monthlyEgressGB / 1024).toFixed(1)} TB)`
      : `Origin egress (${Math.round(monthlyEgressGB)} GB)`;

  const breakdown = [
    { label: "Compute (App tier)", value: monthlyCompute },
    { label: "Load balancer", value: monthlyLb },
    ...(cdnEnabled ? [{ label: "CDN / Edge delivery", value: monthlyCdn }] : []),
    { label: "Cache", value: monthlyCache },
    { label: "Database", value: monthlyDb },
    ...(asyncQueueEnabled ? [{ label: "Queue + workers", value: monthlyQueue }] : []),
    { label: egressLabel, value: monthlyEgress },
  ];

  // Diagram nodes/edges/hotspots/SPOFs
  const nodeStatus = (s: number): SystemStatus => (s < 0.75 ? "healthy" : s < 1 ? "degraded" : "overloaded");

  const hotspots: SimResult["diagram"]["hotspots"] = [];
  if (satDb >= 0.75) hotspots.push({ label: "DB saturation", severity: satDb >= 1 ? "high" : "med" });
  if (cacheEnabled && satCache >= 0.75) hotspots.push({ label: "Cache capacity", severity: satCache >= 1 ? "high" : "med" });
  if (satApp >= 0.75) hotspots.push({ label: "App tier saturation", severity: satApp >= 1 ? "high" : "med" });
  if (skew >= 0.35 && ((dbEnabled && satDb >= 0.75) || (cacheEnabled && satCache >= 0.75))) {
    hotspots.push({ label: "Hot-key skew", severity: skew >= 0.7 || satDb >= 1 || satCache >= 1 ? "high" : "med" });
  }
  if (dbEnabled && connSat >= 0.8) {
    hotspots.push({ label: "DB connection pressure", severity: connSat >= 1 ? "high" : "med" });
  }
  if (retryStorm) {
    hotspots.push({ label: "Retry storm", severity: retryMultiplier >= 1.5 ? "high" : "med" });
  }
  if (shedRps >= 1) {
    hotspots.push({ label: "Load shedding (429)", severity: shedRate >= 0.3 ? "med" : "low" });
  }
  if (asyncQueueEnabled && satQueue >= 0.75) {
    hotspots.push({ label: "Queue consumer lag", severity: satQueue >= 1 ? "high" : "med" });
  }
  if (cacheColdStart) hotspots.push({ label: "Cache cold start", severity: "high" });
  if (cfg.chaosAzOutage) hotspots.push({ label: "AZ outage (-33% cap)", severity: "high" });
  if (dbOutage) hotspots.push({ label: "DB outage (no replica)", severity: "high" });
  else if (dbFailoverDegraded) hotspots.push({ label: "DB failover (55% cap)", severity: "high" });
  if (hotspots.length === 0) hotspots.push({ label: "No hotspots", severity: "low" });

  const spofs: SimResult["diagram"]["spofs"] = [];
  if (appInstances === 1) {
    spofs.push({
      id: "app",
      label: "Single app instance",
      detail: "One instance crash or deploy restart causes total downtime.",
      severity: "high",
    });
  }
  if (dbEnabled && !cfg.replicationEnabled) {
    spofs.push({
      id: "db",
      label: "Unreplicated database",
      detail: "Primary failure causes an outage and potential data loss risk.",
      severity: "high",
    });
  }

  return {
    status,
    traffic: { rps: clientRps, reads: clientReads, writes: clientWrites },
    retries: {
      policy: cfg.retryPolicy,
      multiplier: retryMultiplier,
      extraRps: retryExtraRps,
      effectiveRps: rps,
      storm: retryStorm,
    },
    rateLimit: {
      enabled: cfg.rateLimitEnabled,
      limitRps,
      acceptedRps: acceptedClientRps,
      shedRps,
      shedRate,
      downstreamErrorRate,
    },
    saturation: {
      app: satApp,
      cache: satCache,
      db: satDb,
      queue: satQueue,
      worst,
      bottleneck,
    },
    queue: {
      enabled: asyncQueueEnabled,
      incomingRps: queueIncoming,
      drainCapQps: queueCap,
      drainedQps: queueDrained,
      backlogPerSec: queueBacklog,
      sat: satQueue,
    },
    chaos: {
      activeFaults,
      dbOutage,
      singleAppOutage,
    },
    skew: {
      active: skew > 0.001,
      cacheFactor: cacheSkewFactor,
      dbFactor: dbSkewFactor,
      cacheAvg: satCacheAvg,
      dbAvg: satDbAvg,
    },
    cdn: {
      enabled: cdnEnabled,
      hitRate: cdnHitRateEff,
      edgeHitsRps: cdnHitsRps,
      originRps: originClientRps,
      monthlyCdn,
    },
    cache: {
      hitRate,
      hits: cacheHits,
      misses: cacheMisses,
    },
    db: {
      readLoad: dbReadLoad,
      writeLoad: dbWriteLoad,
      effReadCap,
      effWriteCap,
      satRead: satDbRead,
      satWrite: satDbWrite,
      connsUsed,
      connsMax,
      connSat,
    },
    latency: {
      p50,
      p95,
      p99,
      paths: {
        hitMs: hitLatency,
        missMs: missLatency,
        writeMs: writeLatency,
      },
      notes,
    },
    errors: {
      rate: errorRate,
      reason: errorReason,
    },
    cost: {
      monthlyCompute,
      monthlyCdn,
      monthlyCache,
      monthlyDb,
      monthlyQueue,
      monthlyLb,
      monthlyEgress,
      monthlyEgressGB,
      monthlyTotal,
      costPerMillionReq,
      breakdown,
    },
    diagram: {
      nodes: [
        {
          id: "client",
          title: "Clients",
          subtitle: "Mobile/Web",
          status: "healthy",
          metrics: [{ k: "RPS", v: String(Math.round(clientRps)) }],
        },
        ...(cdnEnabled
          ? [
              {
                id: "cdn",
                title: "CDN / Edge",
                subtitle: `Hit ${Math.round(cdnHitRateEff * 100)}% reads`,
                status: "healthy" as SystemStatus,
                metrics: [
                  { k: "Edge", v: `${Math.round(cdnHitsRps)} rps` },
                  { k: "Origin", v: `${Math.round(originClientRps)} rps` },
                ],
              },
            ]
          : []),
        {
          id: "lb",
          title: "Load Balancer",
          subtitle: cfg.rateLimitEnabled ? `TLS · RL ${Math.round(limitRps)} rps` : "TLS + routing",
          status: nodeStatus(satApp * 0.85),
          metrics: [{ k: "Tail", v: `${Math.round(p95)} ms` }],
        },
        {
          id: "app",
          title: "App Servers",
          subtitle: singleAppOutage
            ? "OUTAGE (0 inst)"
            : cfg.chaosAzOutage
              ? `${appInstances} inst (AZ −33%)`
              : `${appInstances} instances`,
          status: nodeStatus(satApp),
          metrics: [
            { k: "Sat", v: singleAppOutage ? "DOWN" : `${Math.round(satApp * 100)}%` },
            { k: "Cap", v: `${Math.round(appCapacity)} rps` },
          ],
        },
        {
          id: "cache",
          title: "Cache",
          subtitle: cacheEnabled
            ? cacheColdStart
              ? "COLD START (0%)"
              : `Hit ${Math.round(hitRate * 100)}%`
            : "Disabled",
          status: cacheEnabled ? (cacheColdStart ? "overloaded" : nodeStatus(satCache)) : "healthy",
          metrics: cacheEnabled
            ? [
                { k: "Sat", v: `${Math.round(satCache * 100)}%` },
                { k: "Cap", v: `${Math.round(cacheCapacity)} rps` },
              ]
            : [{ k: "Note", v: "—" }],
        },
        ...(asyncQueueEnabled
          ? [
              {
                id: "queue",
                title: "Queue + Workers",
                subtitle: queueBacklog >= 1 ? `Lag +${Math.round(queueBacklog)}/s` : "Async writes",
                status: nodeStatus(satQueue),
                metrics: [
                  { k: "Sat", v: `${Math.round(satQueue * 100)}%` },
                  { k: "Drain", v: `${Math.round(queueCap)} qps` },
                ],
              },
            ]
          : []),
        {
          id: "db",
          title: "Database",
          subtitle: dbEnabled
            ? dbOutage
              ? "OUTAGE (no replica)"
              : dbFailoverDegraded
                ? "FAILOVER (55% cap)"
                : `${cfg.replicationEnabled ? "Replicated" : "Single"} · ${cfg.partitioningEnabled ? "Partitioned" : "No partitions"}`
            : "Disabled",
          status: dbEnabled ? nodeStatus(satDb) : "healthy",
          metrics: dbEnabled
            ? [
                { k: "Sat", v: dbOutage ? "DOWN" : `${Math.round(satDb * 100)}%` },
                { k: "QPS", v: `${Math.round(dbReadLoad + dbWriteLoad)}` },
              ]
            : [{ k: "Note", v: "—" }],
        },
      ],
      edges: [
        { from: "client", to: "lb", label: "HTTP" },
        { from: "lb", to: "app", label: "route" },
        { from: "app", to: "cache", label: cacheEnabled ? "read" : "—" },
        { from: "app", to: "db", label: "write + miss" },
        { from: "cache", to: "db", label: cacheEnabled ? "miss" : "—" },
      ],
      hotspots,
      spofs,
    },
  };
}
