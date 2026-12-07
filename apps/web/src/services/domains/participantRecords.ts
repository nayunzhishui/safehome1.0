import { useEffect, useRef, useState } from "react";
import type { ListResponse } from "../../../../../shared/types/api";
import { researchApi } from "../domainApi";

export const RECORD_PAGE_SIZE = 100;

// Walk real backend pages once: local text filters and aggregate metrics must
// not silently describe only the first 100 records. Rows render progressively.
export function useRecordPages<T extends { id: string }>(load: (offset: number) => Promise<ListResponse<T>>) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setItems([]);
    setCounts({});
    setTotal(0);
    setLoading(true);
    setError("");
    void (async () => {
      try {
        let offset = 0;
        const records = new Map<string, T>();
        do {
          const result = await load(offset);
          if (!active) return;
          const count = result.total ?? result.items.length;
          if (!offset) setCounts(result.counts ?? {});
          setTotal(count);
          result.items.forEach((item) => records.set(item.id, item));
          setItems([...records.values()]);
          offset += result.items.length;
          if (offset >= count) break;
          if (!result.items.length) throw new Error("列表未读取完整，请刷新重试。");
        } while (active);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "读取失败，请刷新重试。");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [load, revision]);
  return { items, total, counts, loading, error, complete: !loading && !error, refresh: () => setRevision((value) => value + 1) };
}

export function useRecordLocation() {
  const [location, setLocation] = useState(() => window.location.pathname + window.location.search);
  useEffect(() => {
    const sync = () => setLocation(window.location.pathname + window.location.search);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const url = new URL(location, window.location.origin);
  function navigate(path: string) {
    window.history.pushState(null, "", path);
    setLocation(path);
  }
  return { url, navigate };
}

export function useRecordExport(download: (params: { type: string; confirm_high_risk?: boolean }) => Promise<Blob>, type: string) {
  const [canExport, setCanExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    let active = true;
    void researchApi.getResearchCapabilities().then((result) => {
      if (active) setCanExport(result.capability_ids.includes("research.export"));
    }).catch(() => { if (active) setCanExport(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  async function exportCsv(confirmHighRisk = false) {
    if (!canExport || busy.current) return;
    busy.current = true;
    setExporting(true);
    try {
      const blob = await download({ type, confirm_high_risk: confirmHighRisk });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `safehome_${type}_redacted.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setToast({ text: "已开始下载授权范围内的脱敏 CSV。", error: false });
    } catch (reason) {
      setToast({ text: reason instanceof Error ? reason.message : "导出失败，请重试。", error: true });
    } finally {
      busy.current = false;
      setExporting(false);
    }
  }
  return { canExport, exporting, toast, exportCsv };
}

export function recordTime(value?: string | null) {
  if (!value) return "未记录时间";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export function participantCode(value?: string | null) {
  return value ? value.slice(-6) : "匿名参与者";
}
