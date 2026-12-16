"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import type { Registry } from "@/lib/software/release-guide/registry";
import { ReleaseGuide } from "./release-guide/release-guide";
import type { ProductListItem } from "@/lib/software/types";
import { Badge } from "@/components/ui/badge";
import { Cover, Problem, StorageSetup, errorText, productTypes, save, useCatalogue } from "./shared";

export function SoftwareLibrary({ registry }: { registry: Registry }) {
  const { data, error, refresh } = useCatalogue<{ products: ProductListItem[]; storage_setup?: string[] }>("/api/software/products");
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [archived, setArchived] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [cleanupError, setCleanupError] = useState("");
  const [notice, setNotice] = useState("");
  const query = search.trim().toLowerCase();
  const products = data?.products.filter(product =>
    (!product.archived || archived) && (!type || type === product.product_type) &&
    [product.title, product.slug, product.summary].some(value => value?.toLowerCase().includes(query))
  );

  async function cleanup() {
    setCleaning(true); setCleanupError(""); setNotice("");
    try {
      const result = await save<{ cleaned: number; failed: number }>("/api/software/cleanup", {});
      setNotice(`Cleaned up ${result.cleaned} expired uploads.${result.failed ? ` ${result.failed} could not be cleaned up. Retry cleanup.` : ""}`);
      refresh();
    } catch (reason) { setCleanupError(errorText(reason)); }
    finally { setCleaning(false); }
  }

  return <section className="software-page">
    <div className="page-heading"><div><h1>Software Downloads</h1></div>
      <div className="media-actions"><Link href="/software/price-tiers" className="media-button">Price tiers</Link>
        <Link href="/software/orders" className="media-button">Orders</Link>
        <Link href="/software/new" className="button button-primary"><Plus size={16} />New product</Link>
      </div>
    </div>
    <StorageSetup steps={data?.storage_setup} />
    <Problem error={error} retry={refresh} />
    <div className="panel software-library">
      <div className="media-toolbar software-toolbar">
        <label className="media-search"><Search size={17} /><span className="sr-only">Search products</span>
          <input type="search" placeholder="Search products" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label><span className="sr-only">Product type</span><select value={type} onChange={event => setType(event.target.value)}>
          <option value="">All types</option>
          {Object.entries(productTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="software-check"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />Show archived</label>
      </div>
      {products && products.length > 0 && <ul className="software-grid">{products.map(product =>
        <li key={product.id}>
          <Link href={`/software/${product.id}`} className="software-card">
            <Cover url={product.cover_url} />
            <div className="software-card-body"><span className="software-kind">{productTypes[product.product_type]}</span>
              <h2>{product.title}</h2>
              <div className="software-card-meta"><span>{product.current_stable_version ? `Stable ${product.current_stable_version}` : "No stable release"}</span>
                {product.archived && <Badge>Archived</Badge>}{product.has_draft && <Badge tone="warning">Draft</Badge>}
              </div>
            </div>
          </Link>
        </li>
      )}</ul>}
      {products?.length === 0 && <div className="software-empty">
        {query || type || !!data?.products.length
          ? "No products match these filters."
          : <><h2>No products yet</h2><p>Choose <Link className="software-field-link" href="/software/new">New product</Link> to create one, or run <code>supabase/seeds/software_studio_products.sql</code> to add the eight Studio products.</p></>}
      </div>}
      {!data && !error && <p className="software-empty" role="status">Loading products…</p>}
    </div>
    <details className="software-advanced software-maintenance"><summary>Upload maintenance</summary>
      <p>Remove expired upload sessions and their abandoned draft files.</p>
      <button type="button" className="media-button" disabled={cleaning} onClick={cleanup}>{cleaning ? "Cleaning up…" : "Clean up expired uploads"}</button>
      <Problem error={cleanupError} />{notice && <p role="status">{notice}</p>}
    </details>
    <ReleaseGuide registry={registry} products={data?.products} unavailable={!!error} />
  </section>;
}
