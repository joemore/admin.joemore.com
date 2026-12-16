import { useRef, useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { buildPrompt, copyPrompt } from "@/lib/software/release-guide/build-prompt";
import { scopes } from "@/lib/software/release-guide/checklist";
import type { Registry } from "@/lib/software/release-guide/registry";
import type { Product } from "@/lib/software/release-guide/reference";
import type { Change, Scope } from "@/lib/software/release-guide/types";

type Props = {
  changes: Change[];
  registry: Registry;
  product: Product;
  scope: Scope;
  onScope: (value: Scope) => void;
};

export function PromptGenerator({ registry, product, changes, scope, onScope }: Props) {
  const [request, setRequest] = useState("");
  const [preview, setPreview] = useState(false);
  const [copied, setCopied] = useState("");
  const [failed, setFailed] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const prompt = buildPrompt(registry, product, { request, changes, scope });
  const success = !!prompt && copied === prompt;

  async function copy() {
    if (await copyPrompt(prompt, navigator.clipboard)) {
      setCopied(prompt);
      setFailed(false);
    } else {
      setPreview(true);
      setFailed(true);
      setCopied("");
      requestAnimationFrame(() => { area.current?.focus(); area.current?.select(); });
    }
  }
  return <section className="rg-section">
    <h3>Generate a Codex prompt</h3>
    <label className="rg-field">What would you like to change?
      <textarea rows={3} value={request} onChange={event => setRequest(event.target.value)}
        placeholder="Update the Neon Arcade loading indicator to have a more retro 1980s feel and make the mobile navigation smaller." />
    </label>
    <fieldset>
      <legend>Release scope</legend>
      <div className="rg-scopes">
        {(Object.keys(scopes) as Scope[]).map(id => <label key={id}>
          <input type="radio" name="guide-scope" value={id} checked={scope === id} onChange={() => onScope(id)} />
          <span>{scopes[id].title}<small>{scopes[id].hint}</small></span>
        </label>)}
      </div>
    </fieldset>
    <p>Your request stays in this tab. No commands run when you copy.</p>
    <div className="media-actions rg-actions">
      <button className="media-button" type="button" disabled={!prompt} aria-expanded={!!prompt && preview}
        onClick={() => setPreview(!preview)}>
        {preview && prompt ? <><EyeOff size={15} />Hide preview</> : <><Eye size={15} />Preview prompt</>}
      </button>
      <button className="button button-primary" type="button" disabled={!prompt} onClick={copy}>
        {success ? <Check size={15} /> : <Copy size={15} />}Copy Codex prompt
      </button>
      <span role="status">{!changes.length ? "Select a change type above." : !prompt ? "Describe the change in at least eight letters or digits."
        : failed ? "Clipboard unavailable. Select and copy the preview manually." : success ? "Prompt copied." : ""}</span>
    </div>
    {preview && prompt && <textarea aria-label="Codex prompt preview" className="rg-preview" readOnly rows={16} ref={area} value={prompt} />}
  </section>;
}
