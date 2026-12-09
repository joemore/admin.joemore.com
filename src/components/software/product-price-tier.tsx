"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PriceCurrencyDefinition, ProductTierOption, ProductTierOptions } from "@/lib/software/price-tier-types";
import { money } from "./price-tier-insights";
import { Problem, useCatalogue } from "./shared";

function tierPrice(tier: ProductTierOption, currency: PriceCurrencyDefinition) {
  const minor = currency.code === "GBP" ? tier.gbp_minor : tier.amounts.find(row => row.currency === currency.code)?.amount_minor;
  return minor === undefined ? null : money(minor / 10 ** currency.minor_units, currency);
}

export function ProductPriceTier({ initialTierId }: { initialTierId?: string | null }) {
  const { data, error, refresh } = useCatalogue<ProductTierOptions>("/api/software/price-tiers?product_options=1");
  const [tierId, setTierId] = useState(initialTierId ?? "");
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const selected = data?.tiers.find(tier => tier.id === tierId);
  const gbp = data?.currencies.find(currency => currency.code === "GBP");
  const usd = data?.currencies.find(currency => currency.code === "USD");
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !field.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  return <div ref={field} className="software-tier-field"
    onPointerLeave={event => { if (event.pointerType === "mouse" && !field.current?.contains(document.activeElement)) setOpen(false); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <label onPointerEnter={event => { if (event.pointerType === "mouse") setOpen(true); }}>
      Price tier
      <select name="price_tier_id" required value={selected?.id ?? ""} onFocus={() => setOpen(true)}
        aria-describedby={open && selected ? popoverId : undefined}
        onChange={event => { setTierId(event.target.value); setOpen(true); }}>
        <option value="" disabled>{!data ? "Loading price tiers…" : !data.tiers.length ? "No active price tiers" :
          tierId && !selected ? "Previous tier unavailable · Choose a tier" : "Choose a price tier"}</option>
        {data?.tiers.map(tier => {
          const dollar = usd && tierPrice(tier, usd);
          return <option value={tier.id} key={tier.id}>{tier.label} · {gbp && tierPrice(tier, gbp)} GBP · {dollar ? dollar + " USD" : usd ? "USD unset" : "USD disabled"}</option>;
        })}
      </select>
    </label>
    {selected && <button type="button" className="software-field-link software-tier-prices-button"
      aria-expanded={open} aria-controls={popoverId} onClick={() => setOpen(current => !current)}>Currency prices</button>}
    {selected && open && <section id={popoverId} role="region" aria-label={selected.label + " currency prices"} className="software-tier-popover">
      <strong>{selected.label}</strong>
      <dl>{data?.currencies.map(currency => <div key={currency.code}>
        <dt>{currency.code}</dt><dd>{tierPrice(selected, currency) ?? "Unset"}</dd>
      </div>)}</dl>
    </section>}
    <Problem error={error} retry={refresh} />
  </div>;
}
