"use client";

import Link from "next/link";
import { ArrowLeft, Package, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { mediaRequest } from "@/components/media/client";

export const productTypes = {
  website_3d: "3D website",
  blender_project: "Blender project",
  nextjs_template: "Next.js template",
  desktop_app: "Desktop app",
  other: "Other",
};

export function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : "The request failed. Please try again.";
}

export function save<T>(path: string, body: object, method = "POST", signal?: AbortSignal) {
  return mediaRequest<T>(path, { method, body: JSON.stringify(body), signal });
}

export function useCatalogue<T>(path: string, keepPolling?: (data: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function tick() {
      try {
        const result = await mediaRequest<T>(path, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setData(result); setError("");
        if (keepPolling?.(result)) timer = setTimeout(tick, 3000);
      } catch (reason) {
        if (!controller.signal.aborted) setError(errorText(reason));
      }
    }
    void tick();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, revision, keepPolling]);
  return { data, error, refresh };
}

export function Cover({ url, large = false }: { url?: string | null; large?: boolean }) {
  const [broken, setBroken] = useState("");
  return <div className={large ? "software-cover large" : "software-cover"}>
    {url && url !== broken
      ? <Image src={url} unoptimized fill sizes={large ? "150px" : "260px"} alt="" onError={() => setBroken(url)} />
      : <Package size={large ? 40 : 32} strokeWidth={1.3} aria-hidden="true" />}
  </div>;
}

export function BackToLibrary() {
  return <Link className="software-back" href="/software"><ArrowLeft size={14} />Software library</Link>;
}

export function Problem({ error, retry }: { error: string; retry?: () => void }) {
  if (!error) return null;
  return <div className="media-error" role="alert"><div>{error}</div>
    {retry && <button type="button" className="media-button" onClick={retry}><RefreshCw size={13} />Retry</button>}
  </div>;
}

export function StorageSetup({ steps }: { steps?: string[] }) {
  if (!steps?.length) return null;
  return <div className="media-notice" role="status">
    <strong>Private storage setup required</strong>
    <ul>{steps.map(step => <li key={step}>{step}</li>)}</ul>
  </div>;
}
