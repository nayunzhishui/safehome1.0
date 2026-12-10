// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 宣纸画廊双版知识卡海报高清灯箱（PosterGalleryLightbox）：
// 支持「博物学手账水彩版 ↔ 青瓷叠层书页版」原位无缝切换（layoutId 滑轨）、
// 左右键盘/按钮连翻上一张下一张、一键保存高清海报与直达配套练习卡。
import React, { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppLink } from "../router";
import type { PosterEdition } from "../services/domains/contentLibraryApi";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface PosterLightboxCardMeta {
  id: string;
  title: string;
  clusterLabel: string;
  category: string;
  pairedCardId?: string;
  pairedCardTitle?: string;
}

export interface PosterGalleryLightboxProps {
  open: boolean;
  card: PosterLightboxCardMeta | null;
  edition: PosterEdition;
  posterUrl: string | null;
  posterFailed: boolean;
  downloadNotice: string;
  hasPrev: boolean;
  hasNext: boolean;
  onClose: () => void;
  onEditionChange: (edition: PosterEdition) => void;
  onPrev: () => void;
  onNext: () => void;
  onDownload: (posterUrl: string, title: string, edition: PosterEdition) => void;
  onPosterError: () => void;
}

export function PosterGalleryLightbox({
  open,
  card,
  edition,
  posterUrl,
  posterFailed,
  downloadNotice,
  hasPrev,
  hasNext,
  onClose,
  onEditionChange,
  onPrev,
  onNext,
  onDownload,
  onPosterError,
}: PosterGalleryLightboxProps) {
  const reduced = prefersReducedMotion();

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && hasPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === "ArrowRight" && hasNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, hasPrev, hasNext, onClose, onPrev, onNext]);

  return (
    <AnimatePresence>
      {open && card ? (
        <motion.div
          className="cp-lib-lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cp-lib-lightbox-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.01 : 0.2 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            className="cp-lib-lightbox-sheet"
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            transition={
              reduced
                ? { duration: 0.01 }
                : { type: "spring", stiffness: 320, damping: 28, mass: 0.88 }
            }
          >
            <header className="cp-lib-lightbox-head">
              <div className="cp-lib-lightbox-meta">
                <span className="cp-lib-badge">{card.clusterLabel}</span>
                <h2 id="cp-lib-lightbox-title" className="cp-lib-lightbox-title">
                  {card.title}
                </h2>
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={onClose}
              >
                关闭看图
              </button>
            </header>

            <div className="cp-lib-lightbox-controls">
              <div className="cp-lib-edition-switch cp-lib-edition-switch--morph" role="group" aria-label="灯箱切换海报风格">
                {(
                  [
                    { id: "watercolor", label: "手账水彩版" },
                    { id: "celadon", label: "青瓷书页版" },
                  ] as const
                ).map((item) => {
                  const active = edition === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`cp-lib-edition-btn${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => onEditionChange(item.id)}
                    >
                      {active ? (
                        <motion.span
                          layoutId="cp-lib-lightbox-edition-pill"
                          className="cp-lib-edition-pill-bg"
                          transition={
                            reduced
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 340, damping: 30 }
                          }
                        />
                      ) : null}
                      <span className="cp-lib-edition-btn-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="cp-lib-lightbox-actions">
                {posterUrl && !posterFailed ? (
                  <button
                    type="button"
                    className="cp-btn cp-btn-secondary cp-btn-sm"
                    onClick={() => onDownload(posterUrl, card.title, edition)}
                  >
                    保存当前海报图
                  </button>
                ) : null}
                {card.pairedCardId ? (
                  <AppLink
                    to={`/companion/training?card_id=${encodeURIComponent(card.pairedCardId)}`}
                    className="cp-btn cp-btn-primary cp-btn-sm"
                    onClick={onClose}
                  >
                    去练配套卡：{card.pairedCardTitle || "立即练习"}
                  </AppLink>
                ) : null}
              </div>
            </div>

            {downloadNotice ? (
              <p className="cp-help cp-lib-lightbox-status" role="status" aria-live="polite">
                {downloadNotice}
              </p>
            ) : null}

            <div className="cp-lib-lightbox-stage">
              <AnimatePresence mode="wait" initial={false}>
                {posterUrl && !posterFailed ? (
                  <motion.img
                    key={`${card.id}-${edition}`}
                    src={posterUrl}
                    alt={`${card.title}（${edition === "watercolor" ? "手账水彩版" : "青瓷书页版"}）`}
                    className="cp-lib-lightbox-img"
                    initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.99 }}
                    transition={{ duration: reduced ? 0.01 : 0.22 }}
                    onError={onPosterError}
                  />
                ) : (
                  <div key="fallback" className="cp-lib-poster-fallback" role="note">
                    <p className="cp-lib-muted">
                      当前图文海报加载受限，可关闭看图继续阅读完整的文字精读与今晚小动作。
                    </p>
                  </div>
                )}
              </AnimatePresence>
            </div>

            <footer className="cp-lib-lightbox-foot">
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={!hasPrev}
                onClick={onPrev}
              >
                上一张海报
              </button>
              <span className="cp-help">支持键盘左右键翻页，Esc 关闭</span>
              <button
                type="button"
                className="cp-btn cp-btn-outline cp-btn-sm"
                disabled={!hasNext}
                onClick={onNext}
              >
                下一张海报
              </button>
            </footer>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
