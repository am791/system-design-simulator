import type { SimConfig, SimResult } from "../types/system";

export type SimSnapshot = {
  label: string;
  config: SimConfig;
  sim: SimResult;
};

type MetricRow = {
  label: string;
  aText: string;
  bText: string;
  delta: number;
  deltaText: string;
  lowerIsBetter: boolean;
};

function signed(n: number, fmt: (abs: number) => string, eps = 0.0001) {
  if (Math.abs(n) < eps) return "—";
  return `${n > 0 ? "+" : "−"}${fmt(Math.abs(n))}`;
}

export default function SnapshotDiff(props: {
  snapshot: SimSnapshot | null;
  currentSim: SimResult;
  onPin: () => void;
  onRestore: () => void;
  onClear: () => void;
}) {
  const { snapshot, currentSim, onPin, onRestore, onClear } = props;

  if (!snapshot) {
    return (
      <div className="card" style={{ marginTop: 14 }}>
        <div className="sloHeader">
          <div>
            <div className="card-title">A/B Architecture Compare</div>
            <div className="card-subtitle">
              Pin the current setup as Snapshot A, tweak knobs, and compare live deltas.
            </div>
          </div>
          <button className="btn btn-primary" onClick={onPin}>
            Pin Snapshot A
          </button>
        </div>
      </div>
    );
  }

  const a = snapshot.sim;
  const b = currentSim;

  const rows: MetricRow[] = [
    {
      label: "p50 latency",
      aText: `${Math.round(a.latency.p50)} ms`,
      bText: `${Math.round(b.latency.p50)} ms`,
      delta: Math.round(b.latency.p50) - Math.round(a.latency.p50),
      deltaText: signed(Math.round(b.latency.p50) - Math.round(a.latency.p50), (v) => `${v} ms`, 0.5),
      lowerIsBetter: true,
    },
    {
      label: "p95 latency",
      aText: `${Math.round(a.latency.p95)} ms`,
      bText: `${Math.round(b.latency.p95)} ms`,
      delta: Math.round(b.latency.p95) - Math.round(a.latency.p95),
      deltaText: signed(Math.round(b.latency.p95) - Math.round(a.latency.p95), (v) => `${v} ms`, 0.5),
      lowerIsBetter: true,
    },
    {
      label: "p99 latency",
      aText: `${Math.round(a.latency.p99)} ms`,
      bText: `${Math.round(b.latency.p99)} ms`,
      delta: Math.round(b.latency.p99) - Math.round(a.latency.p99),
      deltaText: signed(Math.round(b.latency.p99) - Math.round(a.latency.p99), (v) => `${v} ms`, 0.5),
      lowerIsBetter: true,
    },
    {
      label: "Error rate",
      aText: `${(a.errors.rate * 100).toFixed(2)}%`,
      bText: `${(b.errors.rate * 100).toFixed(2)}%`,
      delta: b.errors.rate - a.errors.rate,
      deltaText: signed((b.errors.rate - a.errors.rate) * 100, (v) => `${v.toFixed(2)}%`, 0.005),
      lowerIsBetter: true,
    },
    {
      label: "DB saturation",
      aText: `${Math.round(a.saturation.db * 100)}%`,
      bText: `${Math.round(b.saturation.db * 100)}%`,
      delta: Math.round(b.saturation.db * 100) - Math.round(a.saturation.db * 100),
      deltaText: signed(
        Math.round(b.saturation.db * 100) - Math.round(a.saturation.db * 100),
        (v) => `${v}%`,
        0.5
      ),
      lowerIsBetter: true,
    },
    {
      label: "Monthly cost",
      aText: `$${Math.round(a.cost.monthlyTotal)}`,
      bText: `$${Math.round(b.cost.monthlyTotal)}`,
      delta: Math.round(b.cost.monthlyTotal) - Math.round(a.cost.monthlyTotal),
      deltaText: signed(
        Math.round(b.cost.monthlyTotal) - Math.round(a.cost.monthlyTotal),
        (v) => `$${v}`,
        0.5
      ),
      lowerIsBetter: true,
    },
    {
      label: "Cost / 1M req",
      aText: `$${a.cost.costPerMillionReq.toFixed(2)}`,
      bText: `$${b.cost.costPerMillionReq.toFixed(2)}`,
      delta: b.cost.costPerMillionReq - a.cost.costPerMillionReq,
      deltaText: signed(b.cost.costPerMillionReq - a.cost.costPerMillionReq, (v) => `$${v.toFixed(2)}`, 0.005),
      lowerIsBetter: true,
    },
  ];

  const deltaClass = (r: MetricRow) => {
    if (r.deltaText === "—") return "delta-neutral";
    const improved = r.lowerIsBetter ? r.delta < 0 : r.delta > 0;
    return improved ? "delta-good" : "delta-bad";
  };

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="sloHeader">
        <div>
          <div className="card-title">A/B Architecture Compare</div>
          <div className="card-subtitle">
            Comparing <b>Current</b> against Snapshot A ({snapshot.label}).
          </div>
        </div>
        <div className="btnRow">
          <button className="btn" onClick={onRestore}>
            Restore A
          </button>
          <button className="btn" onClick={onPin}>
            Update A
          </button>
          <button className="btn" onClick={onClear}>
            Clear
          </button>
        </div>
      </div>

      <table className="table" style={{ marginTop: 10 }}>
        <thead>
          <tr>
            <th style={{ textAlign: "left", fontSize: 11, color: "var(--muted)" }}>Metric</th>
            <th style={{ textAlign: "right", fontSize: 11, color: "var(--muted)" }}>Snapshot A</th>
            <th style={{ textAlign: "right", fontSize: 11, color: "var(--muted)" }}>Current</th>
            <th style={{ textAlign: "right", fontSize: 11, color: "var(--muted)" }}>Delta</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td style={{ textAlign: "right" }}>{r.aText}</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{r.bText}</td>
              <td style={{ textAlign: "right", fontWeight: 900 }} className={deltaClass(r)}>
                {r.deltaText}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
