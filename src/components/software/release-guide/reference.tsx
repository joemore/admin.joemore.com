import { useState } from "react";
import { Check, ChevronDown, Copy, ExternalLink, FolderGit2, NotebookText, Terminal } from "lucide-react";
import { missingScene } from "@/lib/software/release-guide/build-prompt";
import { commandReference, destinations, referenceEditor, standards, type Product } from "@/lib/software/release-guide/reference";
import type { Registry } from "@/lib/software/release-guide/registry";
import type { Scene } from "@/lib/software/release-guide/types";

export function Notes({ items }: { items: string[] }) {
  return <ul className="rg-notes">{items.map(line => <li key={line}>{line}</li>)}</ul>;
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copied");
    } catch {
      setFeedback("Select the text to copy");
    }
  }
  return <button type="button" className="rg-copy" aria-label={"Copy " + label} title={"Copy " + label}
    onClick={copy} onBlur={() => setFeedback("")}>
    {feedback === "Copied" ? <Check size={14} /> : <Copy size={14} />}
    <span role="status">{feedback}</span>
  </button>;
}

function References({ registry, scene, product }: { registry: Registry; scene?: Scene; product?: Product }) {
  return <details className="rg-row">
    <summary><FolderGit2 size={17} />Repositories &amp; destinations<ChevronDown size={16} /></summary>
    <p>Check the current branch and receipt before using any recorded path. The release ID comes from the verified manifest.</p>
    <dl className="rg-paths">
      {destinations(registry, scene, product).map(({ label, value, href }) =>
        <div key={label}>
          <dt>{label}</dt>
          <dd>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{value} <ExternalLink size={12} /></a> : <code>{value}</code>}</dd>
          <dd><CopyValue label={label} value={value} /></dd>
        </div>)}
    </dl>
  </details>;
}

function Commands({ registry, scene }: { registry: Registry; scene: Scene }) {
  return <details className="rg-row">
    <summary><Terminal size={17} />Command reference<ChevronDown size={16} /></summary>
    <p>Choose only the relevant commands. Check scripts, prerequisites and ports first. Work in isolated copies and set path variables to reviewed inputs and fresh outputs. Copying runs nothing.</p>
    <ul className="rg-commands">
      {commandReference(registry, scene).map(({ purpose, cwd, command, note }) =>
        <li key={cwd + command}>
          <small>{purpose} · {cwd}</small>
          <div><code>{command}</code><CopyValue label={command} value={command} /></div>
          {note && <p>{note}</p>}
        </li>)}
    </ul>
  </details>;
}

function Instructions({ scene }: { scene: Scene }) {
  return <>
    <h4>Source and outputs</h4><Notes items={scene.sources} />
    <h4>Scene checks</h4><Notes items={scene.checks} />
    <h4>Viewer and Studio</h4><Notes items={scene.viewer} />
    <h4>Packaging</h4><Notes items={scene.packaging} />
    {scene.exceptions && <><h4>Exceptions and evidence</h4><Notes items={scene.exceptions} /></>}
  </>;
}

export function SceneReference({ registry, scene, product }: { registry: Registry; scene?: Scene; product: Product }) {
  return <div className="rg-rows">
    <References registry={registry} scene={scene} product={product} />
    {scene ? <>
      <details className="rg-row">
        <summary><NotebookText size={17} />Specific instructions for {scene.name}<ChevronDown size={16} /></summary>
        <p>Source review · {registry.reviewed}</p>
        <Instructions scene={scene} />
        {scene.id === "monitor-pile" &&
          <details className="rg-more"><summary>Afterglow · Historical release example</summary><Notes items={registry.afterglow} /></details>}
      </details>
      <Commands registry={registry} scene={scene} />
    </> : <p className="rg-alert">{missingScene}</p>}
  </div>;
}

export function KitchenSink({ registry }: { registry: Registry }) {
  return <details className="rg-more rg-kitchen">
    <summary>Kitchen Sink · Unlisted technical reference</summary>
    <div className="media-actions">
      <a href={referenceEditor} target="_blank" rel="noopener noreferrer">Open example <ExternalLink size={12} /></a>
      <a href={standards + "/kitchen-sink-adoption"} target="_blank" rel="noopener noreferrer">Typed media rules <ExternalLink size={12} /></a>
    </div>
    <Instructions scene={registry.reference} />
    <References registry={registry} scene={registry.reference} />
    <Commands registry={registry} scene={registry.reference} />
  </details>;
}
