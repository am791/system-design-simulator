// src/components/RecommendedActions.tsx
import type { SimResult, SimConfig } from "../types/system";
import { getRecommendations } from "../utils/recommendations";

export default function RecommendedActions(props: {
  sim: SimResult;
  config: SimConfig;
  onJump: (anchorId: string) => void;
}) {
  const { sim, config, onJump } = props;
  const recs = getRecommendations(sim, config);

  if (!recs.length) return null;

  return (
    <div className="card recCard">
      <div className="card-title">Recommended actions</div>
      <div className="card-subtitle">
        Based on current bottleneck and saturation
      </div>

      <div className="recList">
        {recs.map((r, idx) => (
          <div key={idx} className="recItem">
            <div className="recHeader">
              <span className="recTitle">{r.title}</span>
              <span className={`pill pill-${r.severity}`}>
                {r.badge}
              </span>
            </div>

            <div className="recReason">{r.reason}</div>

            <ul className="recActions">
              {r.actions.map((a, i) => (
                <li key={i}>
                  <button
                    className="recActionBtn"
                    onClick={() => onJump(mapActionToSection(a))}
                  >
                    {a}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

/* Maps action text to ControlPanel section IDs */
function mapActionToSection(action: string) {
  const a = action.toLowerCase();

  if (a.includes("queue") || a.includes("worker") || a.includes("dlq") || a.includes("lag")) {
    return "sec-queue";
  }
  if (a.includes("cache")) return "sec-cache";
  if (a.includes("db") || a.includes("write") || a.includes("partition") || a.includes("replication")) {
    return "sec-db";
  }
  if (a.includes("instance") || a.includes("app") || a.includes("compute")) return "sec-app";
  if (
    a.includes("retry") ||
    a.includes("backoff") ||
    a.includes("jitter") ||
    a.includes("circuit") ||
    a.includes("skew") ||
    a.includes("traffic") ||
    a.includes("rate") ||
    a.includes("payload") ||
    a.includes("variance") ||
    a.includes("uneven")
  ) {
    return "sec-traffic";
  }

  return "sec-app";
}
