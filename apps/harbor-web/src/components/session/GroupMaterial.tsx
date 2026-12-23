import { groupText } from "@/lib/group-language";
import { useMemo, useRef, useEffect, useState } from "preact/hooks";
import { createPackageAssetResolvers } from "@harbor/renderer-adapter";
import type { RuntimeItemPayload } from "@/lib/runtime-session";
import "./group-material.css";

function Viewer({ url, alt }: { url: string; alt: string }) {
  const [zoom, set] = useState(1);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  function close() {
    show(false);
    toggle.current?.focus();
  }
  return (
    <div
      class="group-viewer"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={toggle}
        aria-expanded={open}
        class="secondary-action"
        onClick={() => show(!open)}
      >
        {open ? groupText.close : groupText.zoom} · {alt}
      </button>
      {open && (
        <>
          <div class="group-scale">
            <button
              type="button"
              aria-label={groupText.less}
              disabled={zoom === 1}
              onClick={() => set(zoom - 1)}
            >
              −
            </button>
            <output>{zoom * 100}%</output>
            <button
              type="button"
              aria-label={groupText.more}
              disabled={zoom === 5}
              onClick={() => set(zoom + 1)}
            >
              +
            </button>
          </div>
          <div tabIndex={0} role="region" aria-label={alt} class="group-image">
            <img alt={alt} src={url} style={{ width: zoom * 100 + "%", maxWidth: "none" }} />
          </div>
          <button type="button" class="secondary-action" onClick={close}>
            {groupText.close}
          </button>
        </>
      )}
    </div>
  );
}
export function GroupMaterial({
  item,
  index,
  size,
  locks,
}: {
  item: RuntimeItemPayload["item"];
  index: number;
  size: number;
  locks: boolean;
}) {
  const label = useRef<HTMLDivElement>(null);
  const images = useMemo(() => {
    const doc = new DOMParser().parseFromString(item.xml, "application/xml");
    const { resolveAsset } = createPackageAssetResolvers({
      itemHref: item.href,
      assets: item.assets,
    });
    return Array.from(doc.querySelectorAll('[class^="qflow-group-"] img')).flatMap((img) => {
      const url = resolveAsset(img.getAttribute("src") ?? "");
      return url ? [{ url, alt: img.getAttribute("alt") ?? "" }] : [];
    });
  }, [item]);
  useEffect(() => {
    label.current?.focus();
  }, [item.id]);
  return (
    <div class="group-progress">
      <div tabIndex={-1} ref={label} role="status">
        {groupText.progress(index, size)} {locks && " · " + groupText.locks}
      </div>
      {images.map(({ url, alt }, n) => (
        <Viewer key={url + n} url={url} alt={alt} />
      ))}
    </div>
  );
}
