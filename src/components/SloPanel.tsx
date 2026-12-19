import type { SimResult } from "../types/system";

export type SloProfileKey = "saas" | "highScale" | "startup";

type SloProfile = {
  name: string;
  description: string;
  maxP99Ms: number;
  maxErrorRate: number; // 0..1
  maxMonthlyCost: number;
  requireNoSpof: boolean;
};

const SLO_PROFILES: Record<SloProfileKey, SloProfile> = {
  saas: {
    name: "Standard SaaS",
    description: "Balanced availability, tail latency, and cost guardrail.",
    maxP99Ms: 150,
    maxErrorRate: 0.005, // 0.50%
    maxMonthlyCost: 2000,
    requireNoSpof: true,
  },
  highScale: {
    name: "High-Scale API",
    description: "Strict tail latency and 99.9% availability target.",
    maxP99Ms: 120,
    maxErrorRate: 0.001, // 0.10%
    maxMonthlyCost: 5000,
    requireNoSpof: true,
  },
  startup: {
    name: "Startup Budget",
    description: "Cost-first target with relaxed latency and error headroom.",
    maxP99Ms: 250,
    maxErrorRate: 0.01, // 1.00%
    maxMonthlyCost: 1500,
    requireNoSpof: true,
  },
};

export default function SloPanel(props: {
  sim: SimResult;
  profileKey: SloProfileKey;
  onChangeProfile: (k: SloProfileKey) => void;
}) {
  const { sim, profileKey, onChangeProfile } = props;
  const target = SLO_PROFILES[profileKey];

  const checks = [
    {
      label: "p99 latency",
      actual: `${Math.round(sim.latency.p99)} ms`,
      goal: `≤ ${target.maxP99Ms} ms`,
      pass: sim.latency.p99 <= target.maxP99Ms,
    },
    {
      label: "Error rate",
      actual: `${(sim.errors.rate * 100).toFixed(2)}%`,
      goal: `≤ ${(target.maxErrorRate * 100).toFixed(2)}%`,
      pass: sim.errors.rate <= target.maxErrorRate,
    },
    {
      label: "Monthly budget",
      actual: `$${Math.round(sim.cost.monthlyTotal)}`,
      goal: `≤ $${target.maxMonthlyCost}`,
      pass: sim.cost.monthlyTotal <= target.maxMonthlyCost,
    },
    {
      label: "Availability (SPOF)",
      actual: sim.diagram.spofs.length === 0 ? "0 SPOFs" : `${sim.diagram.spofs.length} SPOF`,
      goal: "No SPOFs",
      pass: !target.requireNoSpof || sim.diagram.spofs.length === 0,
    },
  ];

  const passed = checks.filter((c) => c.pass).length;
  const allPass = passed === checks.length;

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="sloHeader">
        <div>
          <div className="card-title">SLO Scorecard</div>
          <div className="card-subtitle">{target.description}</div>
        </div>
        <span className={`pill ${allPass ? "pill-healthy" : "pill-overloaded"}`}>
          {allPass ? "PASS" : "FAIL"} · {passed}/{checks.length}
        </span>
      </div>

      <div className="btnRow" style={{ marginTop: 10 }}>
        {(Object.keys(SLO_PROFILES) as SloProfileKey[]).map((k) => (
          <button
            key={k}
            className={`btn ${k === profileKey ? "btn-primary" : ""}`}
            onClick={() => onChangeProfile(k)}
          >
            {SLO_PROFILES[k].name}
          </button>
        ))}
      </div>

      <div className="sloGrid">
        {checks.map((c) => (
          <div
            key={c.label}
            className={`sloCheck ${c.pass ? "sloCheck-pass" : "sloCheck-fail"}`}
          >
            <div className="sloCheckTop">
              <span className="sloCheckLabel">{c.label}</span>
              <span className={`sloBadge ${c.pass ? "sloBadge-pass" : "sloBadge-fail"}`}>
                {c.pass ? "PASS" : "FAIL"}
              </span>
            </div>
            <div className="sloCheckVal">{c.actual}</div>
            <div className="sloCheckGoal">Target {c.goal}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
