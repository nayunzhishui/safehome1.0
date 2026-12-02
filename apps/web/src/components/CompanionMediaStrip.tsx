// Author: Antigravity | Date: 2026-11-25 | Tool created by Antigravity
import React, { useEffect, useMemo, useState } from "react";
import {
  getScaleExplainers,
  resolveExplainerVideoUrl,
  type ScaleExplainerItem,
} from "../services/domains/contentLibraryApi";
import { sanitizeParentCopy } from "../utils/parentCopySanitizer";

let cachedExplainersPromise: Promise<ScaleExplainerItem[]> | null = null;
let cachedExplainersList: ScaleExplainerItem[] | null = null;

function loadAllExplainersCached(): Promise<ScaleExplainerItem[]> {
  if (cachedExplainersList) return Promise.resolve(cachedExplainersList);
  if (!cachedExplainersPromise) {
    cachedExplainersPromise = getScaleExplainers()
      .then((res) => {
        const list = Array.isArray(res.explainers) ? res.explainers : [];
        cachedExplainersList = list;
        return list;
      })
      .catch(() => {
        cachedExplainersPromise = null;
        return [];
      });
  }
  return cachedExplainersPromise;
}

export function sanitizeMediaLabel(raw?: string): string {
  return sanitizeParentCopy(raw)
    .replace(/[（(][A-Z0-9-]{2,}[）)]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export interface CompanionMediaStripProps {
  /** Preferred explainer ID (e.g. "SA-04") — never rendered directly to user */
  explainerId?: string;
  /** Optional worksheet_id to auto-match against explainers */
  worksheetId?: string;
  /** Landscape for Web desktop/tablet, portrait optional */
  orientation?: "landscape" | "portrait";
  /** Quiet kicker label above title */
  kicker?: string;
  /** Fallback title if API hasn't returned yet */
  fallbackTitle: string;
  /** Fallback duration text */
  fallbackDuration?: string;
  /** Short step-by-step text guide shown alongside video */
  steps?: string[];
  /** Explicit instruction: what to write right after watching */
  writingPrompt: string;
  /** Optional vague vs concrete comparison */
  vagueExample?: string;
  concreteExample?: string;
  /** Start expanded so user immediately sees playable video */
  defaultExpanded?: boolean;
  /** Show selector tabs to browse all 9 explainers (e.g. on Growth/Assessment overview) */
  allowSwitcher?: boolean;
  /** Optional callback when user clicks "已了解，开始写" */
  onReadyToWrite?: () => void;
}

export function CompanionMediaStrip({
  explainerId,
  worksheetId,
  orientation = "landscape",
  kicker = "伴随短片与写法导览",
  fallbackTitle,
  fallbackDuration = "约 75 秒",
  steps,
  writingPrompt,
  vagueExample,
  concreteExample,
  defaultExpanded = true,
  allowSwitcher = false,
  onReadyToWrite,
}: CompanionMediaStripProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [explainers, setExplainers] = useState<ScaleExplainerItem[]>(cachedExplainersList || []);
  const [selectedId, setSelectedId] = useState<string>(explainerId || "");
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    let active = true;
    loadAllExplainersCached().then((items) => {
      if (!active) return;
      setExplainers(items);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (explainerId) setSelectedId(explainerId);
  }, [explainerId]);

  const matchedExplainer = useMemo<ScaleExplainerItem | null>(() => {
    if (!explainers.length) return null;
    if (selectedId) {
      const byId = explainers.find((item) => item.id.toUpperCase() === selectedId.toUpperCase());
      if (byId) return byId;
    }
    if (worksheetId) {
      const byWs = explainers.find((item) =>
        (item.worksheet_ids || []).some((wid) => wid === worksheetId),
      );
      if (byWs) return byWs;
    }
    return explainers[0] || null;
  }, [explainers, selectedId, worksheetId]);

  const videoSrc = useMemo(() => {
    if (matchedExplainer) {
      if (matchedExplainer.has_playable_video !== true) return "";
      return resolveExplainerVideoUrl(matchedExplainer, orientation);
    }
    return "";
  }, [matchedExplainer, orientation]);
  const hasPlayableVideo = Boolean(videoSrc);

  useEffect(() => {
    setVideoFailed(false);
  }, [videoSrc]);

  const displayTitle = useMemo(() => {
    if (matchedExplainer) {
      const clean = sanitizeMediaLabel(
        matchedExplainer.display_title || matchedExplainer.title || matchedExplainer.scale_name,
      );
      if (clean) return clean;
    }
    return sanitizeMediaLabel(fallbackTitle);
  }, [matchedExplainer, fallbackTitle]);

  const durationText = matchedExplainer?.duration_sec
    ? `约 ${Math.max(45, Math.round(matchedExplainer.duration_sec))} 秒`
    : fallbackDuration;

  const derivedSteps = useMemo(() => {
    if (steps && steps.length > 0) return steps;
    const guide = matchedExplainer?.pre_test_guide;
    const out: string[] = [];
    if (guide?.measures) out.push(`看清关注什么：${sanitizeMediaLabel(guide.measures)}`);
    if (guide?.does_not_measure) out.push(`明确不测什么：${sanitizeMediaLabel(guide.does_not_measure)}`);
    if (guide?.how_to_use) out.push(`怎么拿来用：${sanitizeMediaLabel(guide.how_to_use)}`);
    return out;
  }, [steps, matchedExplainer]);

  return (
    <section className="cp-media-strip" aria-label={displayTitle}>
      <button
        type="button"
        className="cp-guide-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="cp-stack-sm cp-media-head-copy">
          <span className="cp-kicker">
            {hasPlayableVideo ? `${kicker} · ${durationText}` : "写法导览"}
          </span>
          <span className="cp-media-title">{displayTitle}</span>
        </span>
        <span className="cp-help cp-media-toggle">
          {hasPlayableVideo
            ? (expanded ? "收起短片与导览" : "展开观看短片")
            : (expanded ? "收起写法导览" : "展开写法导览")}
        </span>
      </button>

      {expanded && (
        <div className="cp-stack-sm">
          {allowSwitcher && explainers.length > 1 && (
            <div className="cp-pills" role="group" aria-label="切换说明短片">
              {explainers.map((item) => {
                const label = sanitizeMediaLabel(item.scale_name || item.display_title || item.title);
                const isActive = matchedExplainer?.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`cp-pill${isActive ? " is-active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => setSelectedId(item.id)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <div className={`cp-media-grid${hasPlayableVideo ? "" : " cp-media-grid--text-only"}`}>
            {/* Real HTML5 Video Player (Landscape MP4 stream with graceful text fallback) */}
            {hasPlayableVideo && (
              <div className="cp-media-video-box">
                {!videoFailed ? (
                  <video
                    key={videoSrc}
                    className="cp-media-video"
                    controls
                    playsInline
                    preload="metadata"
                    src={videoSrc}
                    onError={() => setVideoFailed(true)}
                  >
                    你的浏览器暂不支持视频播放，请直接查看右侧文字要点。
                  </video>
                ) : (
                  <div className="cp-media-video-fallback">
                    <span className="cp-media-title">文字导览模式 · {displayTitle}</span>
                    <p className="cp-help">
                      短片暂时未能加载，先看右侧 3 条要点也能顺利开始练习。
                    </p>
                    <button
                      type="button"
                      className="cp-btn cp-btn-ghost cp-btn-sm"
                      onClick={() => setVideoFailed(false)}
                    >
                      重新加载短片
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Text Guide Points + Explicit Writing Prompt */}
            <div className="cp-stack-sm">
              {derivedSteps.length > 0 && (
                <ol className="cp-step-list">
                  {derivedSteps.slice(0, 3).map((step, i) => (
                    <li key={`${i}-${step.slice(0, 12)}`} className="cp-step-item">
                      <span className="cp-step-num" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                      <span className="cp-media-step-text">{step}</span>
                    </li>
                  ))}
                </ol>
              )}

              {(vagueExample || concreteExample) && (
                <div className="cp-guide-compare">
                  {vagueExample && (
                    <div className="cp-guide-col">
                      <span className="cp-help">偏笼统的写法</span>
                      <span className="cp-media-example-vague">{vagueExample}</span>
                    </div>
                  )}
                  {concreteExample && (
                    <div className="cp-guide-col">
                      <span className="cp-help cp-media-example-good-label">
                        具体可用的写法
                      </span>
                      <span className="cp-media-example-good">{concreteExample}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="cp-guide-prompt cp-row-between">
            <span>看完后这一步怎么写：{writingPrompt}</span>
            <button
              type="button"
              className="cp-btn cp-btn-ghost cp-btn-sm"
              onClick={() => {
                setExpanded(false);
                onReadyToWrite?.();
              }}
            >
              已了解，开始写
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
