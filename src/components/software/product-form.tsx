"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Settings2 } from "lucide-react";
import type { ProductRow } from "@/lib/software/types";
import { ProductPriceTier } from "./product-price-tier";
import { BackToLibrary, errorText, Problem, productTypes, save } from "./shared";

function slugify(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function NewProduct() {
  const router = useRouter();
  return <section className="software-page">
    <BackToLibrary />
    <div className="page-heading"><h1>New product</h1></div>
    <ProductForm onSaved={product => router.push(`/software/${product.id}`)} />
  </section>;
}

export function ProductForm({ product, onSaved }: { product?: ProductRow; onSaved: (product: ProductRow) => void }) {
  const [slug, setSlug] = useState(product?.slug || "");
  const [customSlug, setCustomSlug] = useState(Boolean(product));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    function value(key: string) { return String(form.get(key) ?? "").trim(); }
    setError(""); setBusy(true);
    try {
      const { product: saved } = await save<{ product: ProductRow }>(
        product ? `/api/software/products/${product.id}` : "/api/software/products", {
          title: value("title"), slug: slug.trim(), product_type: value("product_type"),
          summary: value("summary") || null, cover_url: value("cover_url") || null,
          price_tier_id: value("price_tier_id"), studio_scene_id: value("studio_scene_id") || null,
          studio_url: value("studio_url") || null, demo_url: value("demo_url") || null,
          internal_notes: value("internal_notes") || null,
          ...(product ? {
            archived: form.has("archived"), expected_updated_at: product.updated_at,
            included_in_shop: form.has("included_in_shop"), shop_compatibility: value("shop_compatibility") || null,
          } : {}),
        }, product ? "PATCH" : "POST");
      onSaved(saved);
    } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  return <form className="panel software-form" onSubmit={submit}>
    <fieldset disabled={busy}>
      <div className="software-fields">
        <label>Title<input name="title" required defaultValue={product?.title} onChange={event => { if (!customSlug) setSlug(slugify(event.target.value)); }} /></label>
        <label>Product type<select name="product_type" defaultValue={product?.product_type || ""} required>
          <option value="" disabled>Choose a type</option>{Object.entries(productTypes).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
        </select></label>
        <label>Slug<input name="slug" value={slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Lowercase letters and numbers separated with hyphens" onChange={event => { setSlug(event.target.value); setCustomSlug(true); }} required /></label>
        <div><label>Cover image URL<input type="url" name="cover_url" placeholder="https://…" defaultValue={product?.cover_url || ""} /></label>
          <Link className="software-field-link" href="/dashboard/media" target="_blank" rel="noopener noreferrer">Choose or upload artwork in Media library ↗</Link>
        </div>
        <label className="wide">Short description<textarea name="summary" defaultValue={product?.summary || ""} rows={3} /></label>
        <ProductPriceTier initialTierId={product?.price_tier_id} />
      </div>
      {product && <div className="software-shop-details">
        <label className="software-check"><input type="checkbox" name="included_in_shop" defaultChecked={product.included_in_shop} aria-describedby="shop-listing-help" />Include in software shop</label>
        <p id="shop-listing-help">The shop is unlisted and accessible by direct link. An upcoming product appears as Coming soon until you make its verified stable release current. Archiving the product or withdrawing its current stable release hides it.</p>
        <div className="software-fields"><label className="wide">Customer-facing compatibility<textarea name="shop_compatibility" rows={2} maxLength={1000} defaultValue={product.shop_compatibility || ""} aria-describedby="shop-compatibility-help" /></label></div>
        <p id="shop-compatibility-help">Write public requirements for the current stable release. Review them when you change that release.</p>
      </div>}
      <details className="software-advanced"><summary><Settings2 size={15} />Advanced</summary>
        <div className="software-fields">
          <label>Studio scene ID<input name="studio_scene_id" defaultValue={product?.studio_scene_id || ""} /></label>
          <div><label>Studio editor URL<input type="url" name="studio_url" defaultValue={product?.studio_url || ""} /></label>
            {product?.studio_url && <a className="software-field-link" href={product.studio_url} target="_blank" rel="noopener noreferrer">Open Studio editor ↗</a>}
          </div>
          <div><label>Viewer demo URL<input type="url" name="demo_url" defaultValue={product?.demo_url || ""} /></label>
            {product?.demo_url && <a className="software-field-link" href={product.demo_url} target="_blank" rel="noopener noreferrer">Open Viewer demo ↗</a>}
          </div>
          <label className="wide">Internal notes<textarea name="internal_notes" defaultValue={product?.internal_notes || ""} /></label>
        </div>
        {product && <label className="software-check"><input type="checkbox" name="archived" defaultChecked={product.archived} />Archive product</label>}
      </details>
      <Problem error={error} />
      <button className="button button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : product ? "Save details" : "Create product"}</button>
    </fieldset>
  </form>;
}
