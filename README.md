# System Design Simulator

An interactive backend system-design simulator built for **L4/L5 (Senior Software Engineer)** reasoning — making bottlenecks, tail latency (`p50/p95/p99`), error cascades, cost/unit economics, and resilience trade-offs visible in real time.

---

## ✨ What This Simulator Models

**Clients → CDN / Edge *(optional)* → Load Balancer *(+ optional HTTP 429 rate limiter)* → App Tier → Origin Cache → Async Queue + Workers *(optional)* → Database *(+ optional PgBouncer pooler)***

By adjusting traffic patterns, scaling knobs, resilience controls, and chaos faults, you can explore:
- Which tier becomes the real bottleneck (**App**, **Cache**, **Queue**, or **DB**)
- Why **enabling a healthy cache helps** while low hit rates hurt (additive hit/miss/write path latency)
- How **hot-key skew** saturates a single shard even when average DB utilization looks healthy (and why partitioning alone won't fix it)
- How blindly scaling App instances without a **connection pooler** exhausts DB connections
- How **naive retries** trigger cascading retry storms — and how **backoff + jitter** or **edge rate limiting (429)** breaks the loop
- How **async queues** cut client-facing write latency while introducing eventual consistency and consumer lag
- How **CDN / edge caching** slashes both origin load and monthly internet egress cost (`$/1M requests`)
- How **Single Points of Failure (SPOFs)** turn chaos faults (`Cache cold start`, `AZ outage`, `DB failover`) into full outages

The goal is **directional correctness and senior-level intuition**, not exact cloud billing prediction.

---

## 🎛️ Controls & Capabilities

### Traffic & Edge Resilience
- **RPS**, **Read ratio (`0%–100%`)**, and **Payload size (`2–200 KB`)** — payload affects cache hit rate, transfer latency, and internet egress cost
- **Hot-key skew (`0%–100%`)** — models peak hot-shard utilization vs average (`peak% (avg Y%)`)
- **Retry policy** — `Off` / `Naive` / `Backoff + jitter` (6-iteration fixed-point feedback solver: errors → retries → effective RPS → more errors)
- **Rate limiting (HTTP 429)** — edge token-bucket cap that sheds excess traffic to protect downstream tiers and break retry storms

### Compute & Data Tiers
- **App Tier** — instances, RPS/instance, autoscaling toggle
- **Cache & CDN** — edge CDN toggle + read hit rate, origin cache toggle + base hit rate + capacity (hit rate degrades with payload size and *cache* saturation)
- **Database** — shared additive read+write capacity, QPS capacity, write penalty, replication (read boost + failover standby), partitioning (write boost), and **connection pooler** (PgBouncer / RDS Proxy)
- **Async Queue + Workers** — decouples writes from the sync path, exposes queue saturation & backlog growth (`+msg/s`), softens write hot-key skew

### Chaos / Game Day Fault Injection
- **Cache cold start** — forces hit rate to `0%`, routing all reads to DB
- **AZ outage (−33%)** — removes 1/3 of App, Cache, and Queue capacity (100% outage if running 1 app instance)
- **DB failover** — drops replicated DB capacity to `55%`, or causes a **100% outage** if unreplicated

### Analysis & Interview Tools
- **Live Request Flow** — dynamic tier-to-tier percentages with bottleneck highlighting
- **SLO Scorecard** — pass/fail checks (`p99`, error rate, monthly budget, zero SPOFs) for *Standard SaaS*, *High-Scale API*, and *Startup Budget* profiles
- **A/B Architecture Compare** — pin Snapshot A, experiment live, inspect color-coded deltas across latency/errors/DB sat/cost/unit economics, and restore with one click
- **Component Info Drawer** — live metrics + explanations + jump-to-control links for every node and section
- **Recommended Actions** — tier-scoped bottleneck, SPOF, hot-key skew, connection pool, retry storm, and queue lag recommendations

---

## 📊 Key Metrics

- **System Status:** `HEALTHY` (`< 75%`) / `DEGRADED` (`75%–99%`) / `OVERLOADED` (`≥ 100%`)
- **Latency:** `p50`, `p95`, `p99`, plus active **path latencies** (`Hit` / `Miss` / `Write`)
- **Reliability:** Combined client error rate (`Backend 5xx` + `429 shed`), smooth ramp from `0.85 → 1.0` (`0% → 1.5%`) and uncapped excess-demand drop rate above `1.0`
- **Cost & Unit Economics:** Monthly total breakdown and **`$/1M requests`**
- **Resilience:** Active **Hotspots** (aligned with `≥ 75%` degraded threshold) and **SPOFs** (`Single app instance`, `Unreplicated database`)

---

## 💰 Simplified Cost Model

| Component | Cost Assumption |
| :--- | :--- |
| App compute | `$32` / instance / month |
| Load balancer | `$22` base / month (+`$15` with edge rate limiting) |
| CDN / Edge | `$18` base / month + `$0.03` / GB delivered |
| Cache | `$55` base + `$18` / 1,000 RPS capacity |
| Database | `$140` base + `$35` / 100 QPS (+`$55` replication, +`$35` partitioning, +`$25` connection pooler) |
| Queue + workers | `$30` base + `$24` / 100 drain QPS |
| Origin egress | `$0.09` / GB (based on incoming origin client RPS × payload size) |

Costs exist to reinforce **real-world trade-offs** (for example, how payload size and origin egress can dominate compute/DB spend), not exact cloud billing.

---

## 🧪 Built-in Presets

- **Baseline:** Balanced healthy workload (`250 rps`, `0%` skew, replicated DB, `4/4` on *Standard SaaS*)
- **Read-heavy:** `500 rps`, `92%` reads — toggle **CDN / edge cache** ON to cut `p50` in half and save `~$500/mo`
- **Write-heavy:** `380 rps`, `45%` reads, partitioned DB — toggle **Async write queue** ON to cut write latency, or push **Hot-key skew** to `100%` to see why partitioning won't save a hot shard
- **Spiky traffic:** `820 rps`, `30%` skew, **Naive retries** — showcases a live retry storm; fix with **Backoff + jitter** or **Rate limiting (429)**
- **High scale:** `1200 rps` with pooler, rate limiter, and async queue ON — toggle pooler OFF to trigger DB connection exhaustion, or lower drain cap to watch consumer lag build

---

## 💻 Local Development

```bash
npm install
npm run dev      # starts local dev server at /system-design-simulator/
npm run lint     # ESLint
npm run build    # TypeScript check + Vite production build
```

---

## 🔍 Intentional Simplifications & Next Milestones

- Single service (no multi-service RPC fan-out graph)
- Steady-state solver (no time-series traffic curves or autoscaling boot lag yet)
- Simplified queueing curves rather than discrete-event simulation
- Future milestone candidates: **time-series flash-sale / diurnal playback**, **multi-service fan-out tail amplification**, **replica/shard count sliders with replication lag**, and **shareable URL configs**
