import { ChevronDown, History, RotateCcw } from "lucide-react";
import { checklist, rollback, stages, versions, withinScope, type Check } from "@/lib/software/release-guide/checklist";
import { toggle, type Progress } from "@/lib/software/release-guide/progress";
import type { Scope } from "@/lib/software/release-guide/types";
import { Notes } from "./reference";

type Props = {
  sceneId?: string;
  progress: Progress;
  scope: Scope;
  save: (next: Progress) => void;
};

function CheckItem({ check, done, onChange }: { check: Check; done?: boolean; onChange?: () => void }) {
  return <li className="rg-item">
    {onChange && <input type="checkbox" aria-label={check.title} checked={done} onChange={onChange} />}
    <details>
      <summary>{check.title} <ChevronDown size={13} /></summary>
      <p>{check.detail}</p>
    </details>
    {onChange && <span data-priority={check.relevance}>{check.relevance}</span>}
  </li>;
}

export function ReleaseChecklist({ sceneId, progress, scope, save }: Props) {
  const checks = checklist(progress.changes, sceneId, scope);
  const active = checks.filter(c => c.relevance !== "Not required" && withinScope(c, scope));
  const complete = active.filter(c => progress.ticks.includes(c.id)).length;
  function reset() {
    if (window.confirm("Clear all ticks for this update? Your change types and request will stay here.")) {
      save({ ...progress, ticks: [] });
    }
  }

  return <section className="rg-section">
    <div className="rg-line">
      <div><h3>Release checklist</h3>
        <p aria-live="polite">{complete} of {active.length} applicable checks completed</p>
      </div>
      <button className="media-button" type="button" onClick={reset} disabled={!progress.ticks.length}>
        <RotateCcw size={13} />Reset checklist
      </button>
    </div>
    <progress value={complete} max={active.length || 1} aria-label="Checklist progress" />
    <p>Counts follow the scope below. Ticks are personal notes. Verify deployments independently.</p>
    <div className="rg-rows">
      {stages.map((title, i) => {
        const current = active.filter(c => c.stage === i + 1);
        const others = checks.filter(c => c.stage === i + 1 && !current.includes(c));
        const deferred = others.filter(c => c.relevance !== "Not required");
        const skipped = others.filter(c => c.relevance === "Not required");
        const count = current.filter(c => progress.ticks.includes(c.id)).length;
        return <details key={title} className="rg-row rg-stage">
          <summary>
            <span className="rg-num">0{i + 1}</span>{title}
            <span className="rg-count">{i === 5 ? "Owner only" : current.length ? count + " / " + current.length
              : deferred.length ? "Outside scope" : "Not required"}</span><ChevronDown size={16} />
          </summary>
          {i === 5 && <p className="rg-alert">Separate owner decision. No generated prompt authorises commercial publication or a stable change.</p>}
          <ul>{current.map(c => <CheckItem key={c.id} check={c} done={progress.ticks.includes(c.id)}
            onChange={() => save({ ...progress, ticks: toggle(progress.ticks, c.id) })} />)}</ul>
          {deferred.length > 0 && <>
            <h4>{i === 5 ? "Manual record only · excluded from progress and prompts" : "Outside the selected scope"}</h4>
            <ul>{deferred.map(c => <CheckItem key={c.id} check={c} done={progress.ticks.includes(c.id)}
              onChange={c.gate === "owner" ? () => save({ ...progress, ticks: toggle(progress.ticks, c.id) }) : undefined} />)}</ul>
          </>}
          {skipped.length > 0 && <details className="rg-more">
            <summary>Not required for the selected changes ({skipped.length})</summary>
            <ul>{skipped.map(c => <CheckItem key={c.id} check={c} />)}</ul>
          </details>}
        </details>;
      })}
      <details className="rg-row">
        <summary><History size={16} />Verification &amp; rollback<ChevronDown size={16} /></summary>
        <h4>Version identifiers</h4><Notes items={versions} />
        <h4>Recovery sequence</h4><Notes items={rollback} />
      </details>
    </div>
  </section>;
}
