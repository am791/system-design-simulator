import { useState } from "react";
import type { SimConfig, SimResult } from "../types/system";
import RecommendedActions from "./RecommendedActions";
import { COST_MODEL_NOTE } from "../data/notes";

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

export default function MetricsPanel(props: {
  sim: SimResult;
  config: SimConfig;
  onJump: (anchorId: string) => void;
}) {
  const { sim } = props;
  const [showCostNote, setShowCostNote] = useState(false);

  return (
    <div className="card">
      <div className="section">
        <div className="h2">Performance</div>
        <div className="p">Latency and reliability derived from current saturation.</div>

        <table className="table">
          <tbody>
            <tr>
              <td>p50 latency</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.latency.p50)} ms</td>
            </tr>
            <tr>
              <td>p95 latency</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.latency.p95)} ms</td>
            </tr>
            <tr>
              <td>p99 latency</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.latency.p99)} ms</td>
            </tr>
            <tr>
              <td>Error rate</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{(sim.errors.rate * 100).toFixed(2)}%</td>
            </tr>
            {sim.rateLimit.shedRps >= 1 && (
              <tr>
                <td>Backend 5xx / 429 shed</td>
                <td style={{ textAlign: "right", fontWeight: 900 }}>
                  {(sim.rateLimit.downstreamErrorRate * 100).toFixed(2)}% / {(sim.rateLimit.shedRate * 100).toFixed(1)}%
                </td>
              </tr>
            )}
            <tr>
              <td>Primary issue</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{sim.errors.reason}</td>
            </tr>
          </tbody>
        </table>

        <div className="small" style={{ marginTop: 10 }}>
          <b>Path latencies:</b>{" "}
          {props.config.cacheEnabled && props.config.readRatio > 0
            ? `Hit ${Math.round(sim.latency.paths.hitMs)} ms`
            : "Hit —"}{" "}
          ·{" "}
          {props.config.readRatio > 0
            ? `${props.config.cacheEnabled ? "Miss" : "DB read"} ${Math.round(sim.latency.paths.missMs)} ms`
            : "Read —"}{" "}
          ·{" "}
          {props.config.readRatio < 1
            ? `Write ${Math.round(sim.latency.paths.writeMs)} ms`
            : "Write —"}
        </div>

        {sim.latency.notes.length > 0 && (
          <div style={{ marginTop: 10 }} className="small">
            <b>Notes:</b>
            <ul style={{ margin: "6px 0 0 16px" }}>
              {sim.latency.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="section">
        <div className="h2">Saturation</div>
        <div className="p">Anything near 100% is risky (tail latency + timeouts).</div>

        <table className="table">
          <tbody>
            <tr>
              <td>App tier</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{pct(sim.saturation.app)}</td>
            </tr>
            <tr>
              <td>Cache</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>
                {sim.skew.active && props.config.cacheEnabled
                  ? `${pct(sim.saturation.cache)} (avg ${pct(sim.skew.cacheAvg)})`
                  : pct(sim.saturation.cache)}
              </td>
            </tr>
            <tr>
              <td>DB</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>
                {sim.skew.active && props.config.dbEnabled
                  ? `${pct(sim.saturation.db)} (avg ${pct(sim.skew.dbAvg)})`
                  : pct(sim.saturation.db)}
              </td>
            </tr>
            {props.config.dbEnabled && (
              <tr>
                <td>DB connections</td>
                <td style={{ textAlign: "right", fontWeight: 900 }}>
                  {sim.db.connsUsed} / {sim.db.connsMax} ({pct(sim.db.connSat)})
                </td>
              </tr>
            )}
            {props.config.asyncQueueEnabled && (
              <tr>
                <td>Queue + workers</td>
                <td style={{ textAlign: "right", fontWeight: 900 }}>
                  {sim.queue.backlogPerSec >= 1
                    ? `${pct(sim.queue.sat)} (+${Math.round(sim.queue.backlogPerSec)}/s)`
                    : pct(sim.queue.sat)}
                </td>
              </tr>
            )}
            <tr>
              <td>Bottleneck</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{sim.saturation.bottleneck.toUpperCase()}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="section">
        <div className="h2">Traffic breakdown</div>
        <div className="p">Reads may be served by cache; misses hit DB.</div>

        <table className="table">
          <tbody>
            <tr>
              <td>Total RPS</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.traffic.rps)}</td>
            </tr>
            <tr>
              <td>Reads</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.traffic.reads)}</td>
            </tr>
            <tr>
              <td>Writes</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.traffic.writes)}</td>
            </tr>
            {sim.cdn.enabled && (
              <>
                <tr>
                  <td>Edge CDN hits</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.cdn.edgeHitsRps)} rps</td>
                </tr>
                <tr>
                  <td>Origin RPS</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.cdn.originRps)} rps</td>
                </tr>
              </>
            )}
            {sim.rateLimit.shedRps >= 1 && (
              <>
                <tr>
                  <td>Accepted</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>{Math.round(sim.rateLimit.acceptedRps)} rps</td>
                </tr>
                <tr>
                  <td>Shed (429)</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>
                    {Math.round(sim.rateLimit.shedRps)} rps ({(sim.rateLimit.shedRate * 100).toFixed(1)}%)
                  </td>
                </tr>
              </>
            )}
            {sim.retries.extraRps >= 1 && (
              <>
                <tr>
                  <td>Retry traffic</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>
                    +{Math.round(sim.retries.extraRps)} rps ({sim.retries.multiplier.toFixed(2)}×)
                  </td>
                </tr>
                <tr>
                  <td>Effective RPS</td>
                  <td style={{ textAlign: "right", fontWeight: 900 }}>
                    {Math.round(sim.retries.effectiveRps)}
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      </div>

      <div className="section">
        <div className="labelWithInfo">
          <div className="h2">Cost (monthly estimate)</div>
          <button
            className="miniInfoBtn"
            title={COST_MODEL_NOTE}
            aria-label="Toggle cost model note"
            aria-expanded={showCostNote}
            onClick={() => setShowCostNote((v) => !v)}
          >
            ⓘ
          </button>
        </div>

        {/* <div className="p">Simple cost model (change constants in simulator.ts).</div> */}

        <table className="table">
          <tbody>
            {sim.cost.breakdown.map((b) => (
              <tr key={b.label}>
                <td>{b.label}</td>
                <td style={{ textAlign: "right", fontWeight: 900 }}>${Math.round(b.value)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ fontWeight: 900 }}>Total</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>${Math.round(sim.cost.monthlyTotal)}</td>
            </tr>
            <tr>
              <td>Cost / 1M requests</td>
              <td style={{ textAlign: "right", fontWeight: 900 }}>${sim.cost.costPerMillionReq.toFixed(2)}</td>
            </tr>
          </tbody>
        </table>

        {showCostNote && (
          <div className="small" style={{ marginTop: 10 }}>
            <b>Cost Model Note: </b>
            This simulator uses a simplified cost model to highlight relative trade-offs (scale vs performance vs cost).<br />
            If we want cloud-accurate estimates, we can plug in AWS/GCP pricing tables and instance/DB/cache SKUs as a future enhancement.
          </div>
        )}
      </div>

      <RecommendedActions
        sim={props.sim}
        config={props.config}
        onJump={props.onJump}
      />

    </div>
  );
}
