import type { SimConfig } from "../types/system";

export type PresetKey = "baseline" | "readHeavy" | "writeHeavy" | "spikyTraffic" | "highScale";

type Preset = {
  name: string;
  description: string;
  config: SimConfig;
};

const base: SimConfig = {
  rps: 250,
  readRatio: 0.8,
  payloadKB: 12,
  hotKeySkew: 0,
  retryPolicy: "backoffJitter",
  rateLimitEnabled: false,
  rateLimitRps: 500,

  cdnEnabled: false,
  cdnHitRate: 0.5,

  appInstances: 4,
  appRpsPerInstance: 120,
  autoscale: true,

  cacheEnabled: true,
  baseCacheHitRate: 0.72,
  cacheRpsCapacity: 800,

  dbEnabled: true,
  dbQpsCapacity: 280,
  dbWritePenalty: 1.35,
  replicationEnabled: true,
  partitioningEnabled: false,
  dbPoolerEnabled: false,

  asyncQueueEnabled: false,
  queueWorkerQps: 150,

  chaosCacheColdStart: false,
  chaosAzOutage: false,
  chaosDbFailover: false,

  baseLatencyMs: 55,
};

export const PRESETS: Record<PresetKey, Preset> = {
  baseline: {
    name: "Baseline",
    description: "Balanced workload with cache + DB replication.",
    config: base,
  },
  readHeavy: {
    name: "Read-heavy",
    description: "High read ratio; cache helps a lot.",
    config: {
      ...base,
      rps: 500,
      readRatio: 0.92,
      hotKeySkew: 0.15,
      cdnHitRate: 0.65,
      baseCacheHitRate: 0.82,
      appInstances: 6,
      dbQpsCapacity: 320,
    },
  },
  writeHeavy: {
    name: "Write-heavy",
    description: "Writes stress DB; partitioning helps.",
    config: {
      ...base,
      rps: 380,
      readRatio: 0.45,
      hotKeySkew: 0.1,
      cdnHitRate: 0.3,
      baseCacheHitRate: 0.55,
      dbWritePenalty: 1.65,
      partitioningEnabled: true,
      appInstances: 6,
      dbQpsCapacity: 320,
      queueWorkerQps: 300,
    },
  },
  spikyTraffic: {
    name: "Spiky traffic",
    description: "Short bursts with hot-key skew and naive retries trigger cascading overload.",
    config: {
      ...base,
      rps: 820,
      readRatio: 0.75,
      hotKeySkew: 0.3,
      cdnHitRate: 0.45,
      retryPolicy: "naive",
      rateLimitEnabled: false,
      rateLimitRps: 450,
      appInstances: 5,
      baseCacheHitRate: 0.68,
      cacheRpsCapacity: 650,
      dbQpsCapacity: 320,
      queueWorkerQps: 200,
    },
  },
  highScale: {
    name: "High scale",
    description: "Scaled out app + cache; DB kept stable.",
    config: {
      ...base,
      rps: 1200,
      readRatio: 0.86,
      hotKeySkew: 0.2,
      cdnHitRate: 0.55,
      rateLimitEnabled: true,
      rateLimitRps: 1500,
      appInstances: 14,
      cacheRpsCapacity: 2500,
      dbQpsCapacity: 650,
      replicationEnabled: true,
      partitioningEnabled: true,
      dbPoolerEnabled: true,
      asyncQueueEnabled: true,
      queueWorkerQps: 300,
      baseLatencyMs: 48,
    },
  },
};
