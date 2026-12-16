import { useState } from "react";
import { ImageIcon, LoaderCircle, RefreshCw } from "lucide-react";
import type { PhotographyView } from "@/lib/photography/types";
import { mediaRequest } from "@/components/media/client";

type Props = {
  item: Pick<PhotographyView, "id" | "thumbnail_url">;
  refresh?: () => Promise<string | null>;
};

export function ThumbnailImage({ item, refresh }: Props) {
  if (!item.thumbnail_url) return <ImageIcon size={24} strokeWidth={1.2} />;
  return <SignedThumbnail key={item.thumbnail_url} id={item.id} src={item.thumbnail_url} refresh={refresh} />;
}

function SignedThumbnail({ id, src, refresh }: { id: string; src: string; refresh?: Props["refresh"] }) {
  const [image, setImage] = useState({ src, attempt: 0 });
  const [state, setState] = useState<"show" | "loading" | "failed">("show");

  async function retry() {
    setState("loading");
    try {
      const url = refresh ? await refresh() : (await mediaRequest<{ item: Props["item"] }>(`/api/photography/${id}`)).item.thumbnail_url;
      if (!url) {
        setState("failed");
        return;
      }
      setImage({ src: url, attempt: image.attempt + 1 });
      setState("show");
    } catch {
      setState("failed");
    }
  }
  if (state === "loading") return <LoaderCircle size={15} className="spin" aria-label="Refreshing thumbnail" />;
  if (state === "failed")
    return (
      <button type="button" aria-label="Retry thumbnail" title="Retry thumbnail" className="photo-retry" onClick={() => void retry()}>
        <RefreshCw size={15} />
      </button>
    );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- Private signatures must go directly to R2.
    <img
      key={image.attempt}
      src={image.src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => {
        if (!image.attempt) void retry();
        else setState("failed");
      }}
    />
  );
}
