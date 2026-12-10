// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 支持性测评专属「测前三句导览与页内 16:9 科普动画」组件（Stage 13 · W13-07）：
// 复用后端 /api/content-map/scale-explainers 下发的 pre_test_guide（measures / does_not_measure / how_to_use）
// 与 16:9 科普动画短片，采用点击即播宣纸封面幕布（首屏零视频流量占用），
// 同时支持在作答页（默认收起）与报告页（含关联知识卡直达）两种形态使用。
import React, { useEffect, useState } from "react";
import { AppLink } from "../router";
import {
  resolveScaleExplainerPlayUrl,
  type ScaleExplainerItem,
} from "../services/domains/assessmentCenterApi";

function formatDurationBadge(seconds?: number): string {
  const s = Math.round(Number(seconds) || 0);
  if (s <= 0) return "约 60 秒";
  if (s < 100) return `约 ${s} 秒`;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return rem >= 10 ? `约 ${mins} 分 ${rem} 秒` : `约 ${mins} 分钟`;
}

export interface RelatedKnowledgeLink {
  id: string;
  title: string;
}

export interface ScaleExplainerPreGuideProps {
  explainer: ScaleExplainerItem;
  mode?: "pretest" | "result";
  variant?: "scale" | "tutorial";
  relatedKnowledgeCards?: RelatedKnowledgeLink[];
}

export function ScaleExplainerPreGuide({
  explainer,
  mode = "pretest",
  variant = "scale",
  relatedKnowledgeCards = [],
}: ScaleExplainerPreGuideProps) {
  const [expanded, setExpanded] = useState(mode === "result");
  const [videoActivated, setVideoActivated] = useState(false);

  useEffect(() => {
    setExpanded(mode === "result");
    setVideoActivated(false);
  }, [explainer.id, mode]);

  const guide = explainer.pre_test_guide;
  const videoUrl = resolveScaleExplainerPlayUrl(explainer);
  const canPlayVideo = Boolean(explainer.has_playable_video && videoUrl);
  const durationLabel = formatDurationBadge(explainer.duration_sec);
  const isTutorial = variant === "tutorial";
  const cleanTitle = (explainer.display_title || explainer.title || "")
    .replace(/^(?:SA|T|G)-\d+[：:]\s*/i, "")
    .trim();

  if (mode === "pretest") {
    return (
      <section
        className="ac-preguide"
        aria-label={isTutorial ? "写作示范导览与教学动画" : "测前导览与量表科普动画"}
      >
        <button
          type="button"
          className="ac-preguide-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="ac-preguide-toggle-main">
            <span className="ac-preguide-tag">{durationLabel}{isTutorial ? "示范" : "科普"}</span>
            <strong>
              {isTutorial
                ? cleanTitle || "写前看 90 秒示范：怎么写清一件刚发生的小事"
                : "测前先看懂：这份量表看什么、不测什么"}
            </strong>
          </span>
          <span className="ac-preguide-toggle-hint">{expanded ? "收起" : isTutorial ? "展开示范" : "展开导览"}</span>
        </button>

        {expanded ? (
          <div className="ac-preguide-body">
            {guide ? (
              <div className="ac-preguide-points">
                {guide.measures ? (
                  <div className="ac-preguide-point">
                    <span className="ac-preguide-point-label">
                      {isTutorial ? "这段示范讲什么" : "这份量表看什么"}
                    </span>
                    <p>{guide.measures}</p>
                  </div>
                ) : null}
                {guide.does_not_measure ? (
                  <div className="ac-preguide-point is-boundary">
                    <span className="ac-preguide-point-label">
                      {isTutorial ? "不用担心的事" : "它不测什么"}
                    </span>
                    <p>{guide.does_not_measure}</p>
                  </div>
                ) : null}
                {guide.how_to_use ? (
                  <div className="ac-preguide-point">
                    <span className="ac-preguide-point-label">
                      {isTutorial ? "怎么上手最省力" : "测完怎么用"}
                    </span>
                    <p>{guide.how_to_use}</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {canPlayVideo ? (
              <div className="ac-preguide-stage">
                {videoActivated ? (
                  <video
                    className="ac-preguide-video"
                    controls
                    playsInline
                    autoPlay
                    preload="metadata"
                    src={videoUrl}
                  />
                ) : (
                  <button
                    type="button"
                    className="ac-preguide-cover"
                    onClick={() => setVideoActivated(true)}
                  >
                    <span className="ac-preguide-play-circle" aria-hidden="true">
                      ▶
                    </span>
                    <strong className="ac-preguide-cover-title">
                      {cleanTitle || (isTutorial ? "观看写作示范动画" : "观看量表科普动画")}
                    </strong>
                    <span className="ac-preguide-cover-sub">
                      点击页内播放（{durationLabel}，随时可暂停继续{isTutorial ? "记录" : "答题"}）
                    </span>
                  </button>
                )}
              </div>
            ) : null}

            <div className="ac-preguide-foot">
              <AppLink
                to={`/companion/courses?explainer=${encodeURIComponent(explainer.id)}`}
                className="cp-text-link"
              >
                去主题短课全屏观看 →
              </AppLink>
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  // Result Report mode: calm card bridging explainer video + related knowledge cards
  return (
    <section className="ac-result-section ac-result-explainer" aria-label="读懂这份量表的科普动画与知识卡">
      <div className="ac-history-head">
        <h2>看懂这份量表在说什么</h2>
        <AppLink
          to={`/companion/courses?explainer=${encodeURIComponent(explainer.id)}`}
          className="cp-text-link"
        >
          去主题短课观看 →
        </AppLink>
      </div>

      {guide?.how_to_use || guide?.does_not_measure ? (
        <div className="ac-preguide-points">
          {guide.does_not_measure ? (
            <div className="ac-preguide-point is-boundary">
              <span className="ac-preguide-point-label">解读边界</span>
              <p>{guide.does_not_measure}</p>
            </div>
          ) : null}
          {guide.how_to_use ? (
            <div className="ac-preguide-point">
              <span className="ac-preguide-point-label">测完可以怎么用</span>
              <p>{guide.how_to_use}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      {canPlayVideo ? (
        <div className="ac-preguide-stage">
          {videoActivated ? (
            <video
              className="ac-preguide-video"
              controls
              playsInline
              autoPlay
              preload="metadata"
              src={videoUrl}
            />
          ) : (
            <button
              type="button"
              className="ac-preguide-cover"
              onClick={() => setVideoActivated(true)}
            >
              <span className="ac-preguide-play-circle" aria-hidden="true">
                ▶
              </span>
              <strong className="ac-preguide-cover-title">
                {cleanTitle || "观看量表科普动画"}
              </strong>
              <span className="ac-preguide-cover-sub">
                点击页内播放（{durationLabel}，帮你温和读懂维度含义）
              </span>
            </button>
          )}
        </div>
      ) : null}

      {relatedKnowledgeCards.length > 0 ? (
        <div className="ac-related-knowledge">
          <span className="ac-history-subhead">延伸精读知识卡</span>
          <div className="ac-related-knowledge-list">
            {relatedKnowledgeCards.map((card) => (
              <AppLink
                key={card.id}
                to={`/companion/library?card=${encodeURIComponent(card.id)}`}
                className="ac-related-knowledge-link"
              >
                <strong>{card.title}</strong>
                <span aria-hidden="true">去精读 →</span>
              </AppLink>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
