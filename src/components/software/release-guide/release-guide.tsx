import { useState } from "react";
import { BookOpen, ChevronDown, ExternalLink, Plus } from "lucide-react";
import { categories, scopes } from "@/lib/software/release-guide/checklist";
import { newUpdate, progressKey, readProgress, toggle, type Progress } from "@/lib/software/release-guide/progress";
import { productFacts, sceneFor, standards, websites, type Product } from "@/lib/software/release-guide/reference";
import type { Registry } from "@/lib/software/release-guide/registry";
import type { Scope } from "@/lib/software/release-guide/types";
import { ReleaseChecklist } from "./checklist";
import { KitchenSink, SceneReference } from "./reference";
import { PromptGenerator } from "./prompt-generator";
import "./guide.css";

type GuideProps = { registry: Registry; products?: Product[]; unavailable: boolean };

export function ReleaseGuide({ registry, products, unavailable }: GuideProps) {
  const [selected, setSelected] = useState("");
  const choices = websites(products ?? []);
  const product = !unavailable && choices.find(p => p.id === selected);
  const placeholder = unavailable ? "Catalogue unavailable. Retry above." : !products ? "Loading websites…"
    : !choices.length ? "No active 3D websites" : "Choose a website…";

  return <details className="panel rg">
    <summary className="rg-heading">
      <span className="rg-book"><BookOpen size={20} /></span>
      <span><strong>3D Website Update &amp; Release Guide</strong>
        <small>Find repositories, follow the release steps and generate a Codex prompt for your next update.</small>
      </span>
      <ChevronDown size={18} />
    </summary>
    <div className="rg-body">
      <div className="rg-line">
        <label className="rg-field">Select a 3D website
          <select disabled={unavailable || !choices.length} value={product ? selected : ""} onChange={e => setSelected(e.target.value)}>
            <option value="">{placeholder}</option>
            {choices.map(p => <option key={p.id} value={p.id}>{p.title} · {p.studio_scene_id || p.slug}</option>)}
          </select>
        </label>
        <a href={standards} target="_blank" rel="noopener noreferrer">Scene Standards <ExternalLink size={13} /></a>
      </div>
      {product && <Update key={progressKey(product)} registry={registry} product={product} />}
      <KitchenSink registry={registry} />
    </div>
  </details>;
}

function Update({ registry, product }: { registry: Registry; product: Product }) {
  const scene = sceneFor(registry, product);
  const key = progressKey(product);
  const [progress, setProgress] = useState(() => newUpdate());
  const [scope, setScope] = useState<Scope>("local");
  const [warning, setWarning] = useState("");
  // Only mounted after a user selection. Never automatically apply a previous job.
  const [previous, setPrevious] = useState(() => {
    try {
      const saved = readProgress(window.localStorage.getItem(key));
      return saved && (saved.changes.length || saved.ticks.length) ? saved : null;
    }
    catch { return null; }
  });

  function save(next: Progress) {
    if (previous && !window.confirm("Replace the saved checklist with this new update?")) return;
    setPrevious(null);
    setProgress(next);
    try {
      const stored = readProgress(localStorage.getItem(key));
      if (stored && stored.started > next.started) {
        setWarning("A newer update is saved in another tab. These changes stay in this tab.");
        return;
      }
      localStorage.setItem(key, JSON.stringify(next));
      setWarning("");
    } catch {
      setWarning("Browser storage unavailable. Progress stays in this tab.");
    }
  }

  function start() {
    if (!previous && !window.confirm("Start a new update? This clears the current request, change types and ticks.")) return;
    if (previous && !window.confirm("Start a new update and replace the saved checklist?")) return;
    setPrevious(null);
    const blank = newUpdate();
    setProgress(blank);
    setScope("local");
    try {
      localStorage.setItem(key, JSON.stringify(blank));
      setWarning("");
    } catch { setWarning("Browser storage unavailable."); }
  }

  return <>
    <div className="rg-facts">{productFacts(product).map(fact => <span key={fact}>{fact}</span>)}</div>
    <SceneReference registry={registry} scene={scene} product={product} />
    <section className="rg-section">
      <div className="rg-line">
        <h3>What are you changing?</h3>
        <button className="media-button" type="button" onClick={start}><Plus size={14} />Start a new update</button>
      </div>
      {previous && <div className="rg-resume">
        <span>Saved locally · {new Date(previous.started).toLocaleDateString()} · {previous.ticks.length} ticked</span>
        <button className="media-button" type="button" onClick={() => {
          setProgress(previous); setPrevious(null); setScope("local");
        }}>Resume checklist</button>
      </div>}
      <p>Select all that apply. Progress is saved in this browser. Confirm dependencies against the latest source.</p>
      {warning && <p role="status" className="rg-alert">{warning}</p>}
      <div className="rg-choices" role="group" aria-label="Change types">
        {categories.map(c => <label key={c.id}>
          <input type="checkbox" checked={progress.changes.includes(c.id)}
            onChange={() => save({ ...progress, changes: toggle(progress.changes, c.id) })} />
          <span>{c.title}<small>{c.hint}</small></span>
        </label>)}
      </div>
    </section>
    {progress.changes.length > 0 && <>
      <a className="rg-jump" href="#guide-prompt">{scopes[scope].title} · Change scope <ChevronDown size={13} /></a>
      <ReleaseChecklist progress={progress} save={save} sceneId={scene?.id} scope={scope} />
    </>}
    <div id="guide-prompt">
      <PromptGenerator key={progress.started} changes={progress.changes} registry={registry}
        product={product} scope={scope} onScope={setScope} />
    </div>
  </>;
}
