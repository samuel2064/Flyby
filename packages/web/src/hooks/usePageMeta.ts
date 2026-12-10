import { useEffect } from "react";
import { applyPageMeta, PAGE_META, type MetaView } from "../lib/pageMeta";

/**
 * Keeps the browser title and the meta description in step with the page
 * the traveler actually opened, so tabs, bookmarks and shared links describe
 * the right thing.
 */
export function usePageMeta(view: MetaView): void {
  useEffect(() => {
    applyPageMeta(PAGE_META[view], document);
  }, [view]);
}
