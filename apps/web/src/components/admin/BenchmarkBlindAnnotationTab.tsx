// Author: Antigravity | Date: 2026-12-07 | Tool created by Antigravity
import { useCallback, useEffect, useMemo, useState } from "react";

import type {
  OfflineAdjudicationQueueItem,
  OfflineAgreementSummary,
  OfflineAnnotationInput,
  OfflineBlindCase,
  OfflineEmotionLabel,
  OfflineSplitReport,
} from "../../../../../shared/types/api";
import {
  EMOTION_LABEL_ZH,
  EMOTION_LABELS,
  EMOTION_SHORTCUT_KEYS,
  emotionLabelZh,
  POLARITY_ZH,
} from "./benchmarkLabels";

interface BlindDraft {
  labels: OfflineEmotionLabel[];
  intensity: 0 | 1 | 2 | 3 | 4;
  polarity: "affirmed" | "negated" | "uncertain";
  needsHuman: boolean;
  rationale: string;
  dirty: boolean;
}

interface AdjudicationDraft {
  label: OfflineEmotionLabel;
  rationale: string;
}

const DEFAULT_BLIND_DRAFT: BlindDraft = {
  labels: ["unknown"],
  intensity: 0,
  polarity: "uncertain",
  needsHuman: false,
  rationale: "",
  dirty: false,
};

const DEFAULT_ADJUDICATION_DRAFT: AdjudicationDraft = {
  label: "unknown",
  rationale: "",
};

export interface BenchmarkBlindAnnotationTabProps {
  cases: OfflineBlindCase[];
  batchOffset: number;
  batchLimit: number;
  totalCases: number;
  agreement: OfflineAgreementSummary | null;
  adjudicationQueue: OfflineAdjudicationQueueItem[];
  splitReport: OfflineSplitReport | null;
  canReview: boolean;
  busy: boolean;
  loading: boolean;
  onChangeBatchOffset: (offset: number) => Promise<void>;
  onSaveAnnotation: (caseId: string, payload: OfflineAnnotationInput) => Promise<boolean>;
  onAdjudicateCase: (
    caseId: string,
    payload: OfflineAnnotationInput & { rationale: string; manual_clause: string },
  ) => Promise<boolean>;
}

export function BenchmarkBlindAnnotationTab({
  cases,
  batchOffset,
  batchLimit,
  totalCases,
  agreement,
  adjudicationQueue,
  splitReport,
  canReview,
  busy,
  loading,
  onChangeBatchOffset,
  onSaveAnnotation,
  onAdjudicateCase,
}: BenchmarkBlindAnnotationTabProps) {
  const [subView, setSubView] = useState<"blind" | "adjudication">("blind");
  const [filterMode, setFilterMode] = useState<"all" | "pending" | "done">("all");
  const [selectedCaseId, setSelectedCaseId] = useState<string>("");

  // Per-case isolated drafts: eliminates cross-case bleed on switch.
  const [draftsByCaseId, setDraftsByCaseId] = useState<Record<string, BlindDraft>>({});
  // Per-case isolated saved cache in current session: prefills when revisiting a case.
  const [savedByCaseId, setSavedByCaseId] = useState<Record<string, BlindDraft>>({});
  // Per-case isolated third-party adjudication drafts: eliminates cross-item typing corruption.
  const [adjudicationDrafts, setAdjudicationDrafts] = useState<Record<string, AdjudicationDraft>>(
    {},
  );

  const annotatedCount = useMemo(
    () => cases.filter((item) => item.already_annotated).length,
    [cases],
  );
  const pendingCount = cases.length - annotatedCount;

  const filteredCases = useMemo(() => {
    if (filterMode === "pending") return cases.filter((item) => !item.already_annotated);
    if (filterMode === "done") return cases.filter((item) => item.already_annotated);
    return cases;
  }, [cases, filterMode]);

  const selectedCase = useMemo(() => {
    if (!filteredCases.length) return null;
    return filteredCases.find((item) => item.id === selectedCaseId) || filteredCases[0];
  }, [filteredCases, selectedCaseId]);

  useEffect(() => {
    if (selectedCase && selectedCase.id !== selectedCaseId) {
      setSelectedCaseId(selectedCase.id);
    }
  }, [selectedCase, selectedCaseId]);

  const currentDraft: BlindDraft = useMemo(() => {
    if (!selectedCase) return DEFAULT_BLIND_DRAFT;
    return (
      draftsByCaseId[selectedCase.id] ||
      savedByCaseId[selectedCase.id] ||
      DEFAULT_BLIND_DRAFT
    );
  }, [draftsByCaseId, savedByCaseId, selectedCase]);

  const updateCurrentDraft = useCallback(
    (updater: (prev: BlindDraft) => BlindDraft) => {
      if (!selectedCase) return;
      const caseId = selectedCase.id;
      setDraftsByCaseId((prev) => {
        const base = prev[caseId] || savedByCaseId[caseId] || DEFAULT_BLIND_DRAFT;
        return { ...prev, [caseId]: updater(base) };
      });
    },
    [savedByCaseId, selectedCase],
  );

  const toggleLabel = useCallback(
    (item: OfflineEmotionLabel) => {
      updateCurrentDraft((prev) => {
        const nextLabels = prev.labels.includes(item)
          ? prev.labels.filter((label) => label !== item)
          : prev.labels.length < 3
            ? [...prev.labels.filter((label) => label !== "unknown"), item]
            : prev.labels;
        return { ...prev, labels: nextLabels, dirty: true };
      });
    },
    [updateCurrentDraft],
  );

  const resetCurrentDraft = useCallback(() => {
    if (!selectedCase) return;
    setDraftsByCaseId((prev) => {
      const next = { ...prev };
      delete next[selectedCase.id];
      return next;
    });
  }, [selectedCase]);

  const handleSelectCase = useCallback((caseId: string) => {
    setSelectedCaseId(caseId);
  }, []);

  const handleSaveCurrent = useCallback(async () => {
    if (!selectedCase || busy || currentDraft.labels.length === 0) return;
    const targetId = selectedCase.id;
    const snapshot: BlindDraft = { ...currentDraft, dirty: false };
    const positive = snapshot.labels.some((item) => item === "positive" || item === "calm");

    const ok = await onSaveAnnotation(targetId, {
      emotion_labels: snapshot.labels,
      intensity: snapshot.intensity,
      polarity_status: snapshot.polarity,
      valence: positive ? 0.7 : snapshot.labels.includes("unknown") ? 0 : -0.7,
      arousal: snapshot.labels.includes("calm") ? 0.2 : snapshot.intensity / 4,
      context: "synthetic_daily_reflection",
      reflex_node: "emotion",
      rationale: snapshot.rationale,
      needs_human_understanding: snapshot.needsHuman,
      human_review_reason: snapshot.needsHuman ? "context_missing" : undefined,
    });
    if (!ok) return;

    setSavedByCaseId((prev) => ({ ...prev, [targetId]: snapshot }));
    setDraftsByCaseId((prev) => {
      const next = { ...prev };
      delete next[targetId];
      return next;
    });

    // Auto-advance to the next unannotated case in current batch.
    const currentIdx = cases.findIndex((item) => item.id === targetId);
    const nextPending =
      cases.slice(currentIdx + 1).find((item) => !item.already_annotated && item.id !== targetId) ||
      cases.find((item) => !item.already_annotated && item.id !== targetId);
    if (nextPending) {
      setSelectedCaseId(nextPending.id);
    }
  }, [busy, cases, currentDraft, onSaveAnnotation, selectedCase]);

  // Keyboard shortcuts: 1-9/0/-/= select emotion label (when not focused in text inputs); Ctrl+Enter saves.
  useEffect(() => {
    if (subView !== "blind" || !selectedCase) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() || "";
      const isTextControl =
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (tag === "INPUT" && (target as HTMLInputElement).type !== "checkbox") ||
        Boolean(target?.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        void handleSaveCurrent();
        return;
      }

      if (isTextControl || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const shortcutIndex = EMOTION_SHORTCUT_KEYS.indexOf(event.key);
      if (shortcutIndex >= 0 && shortcutIndex < EMOTION_LABELS.length) {
        event.preventDefault();
        toggleLabel(EMOTION_LABELS[shortcutIndex]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSaveCurrent, selectedCase, subView, toggleLabel]);

  const batchStarts = useMemo(() => {
    const starts: number[] = [];
    for (let start = 0; start < totalCases; start += batchLimit) {
      starts.push(start);
    }
    return starts;
  }, [batchLimit, totalCases]);

  const batchProgressPct = cases.length ? Math.round((annotatedCount / cases.length) * 100) : 0;
  const doubleProgressCount = agreement?.complete_double_annotated_cases || 0;
  const doubleProgressPct = Math.min(100, Math.round((doubleProgressCount / 200) * 100));

  function getAdjudicationDraft(caseId: string): AdjudicationDraft {
    return adjudicationDrafts[caseId] || DEFAULT_ADJUDICATION_DRAFT;
  }

  function patchAdjudicationDraft(caseId: string, patch: Partial<AdjudicationDraft>) {
    setAdjudicationDrafts((prev) => ({
      ...prev,
      [caseId]: { ...(prev[caseId] || DEFAULT_ADJUDICATION_DRAFT), ...patch },
    }));
  }

  return (
    <div className="wbBenchStack" aria-label="双人盲标与分歧裁决">
      {canReview ? (
        <div className="wbToolbar wbToolbar--split">
          <div className="wbSegmented" role="tablist" aria-label="盲标与裁决视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={subView === "blind"}
              className="wbSegmentedBtn"
              onClick={() => setSubView("blind")}
            >
              合成中文双人盲标
              <span className="wbSegmentedCount wbTabular">
                {annotatedCount}/{cases.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subView === "adjudication"}
              className="wbSegmentedBtn"
              onClick={() => setSubView("adjudication")}
            >
              第三人分歧裁决
              <span className="wbSegmentedCount wbTabular">{adjudicationQueue.length}</span>
            </button>
          </div>
          <div className="wbPillGroup">
            <span className="wbPill wbPill--neutral wbTabular">
              双人完整：{doubleProgressCount} / 200 例
            </span>
            <span className="wbPill wbPill--neutral wbTabular">
              一致性 κ：{agreement?.emotion_cohen_kappa ?? "待计算"}
            </span>
            <span className={`wbPill ${splitReport?.passed ? "wbPill--teal" : "wbPill--warn"}`}>
              防泄漏切分：{splitReport?.passed ? "通过" : "待检查"}
            </span>
          </div>
        </div>
      ) : null}

      {subView === "blind" ? (
        <section className="wbPane wbBenchPane" aria-label="合成中文双人盲标">
          <div className="wbPaneHeader">
            <div>
              <h2>合成中文双人盲标</h2>
              <p className="rdScopeFootnote">
                独立标注每条合成文本的情绪类别、强度与语气；支持数字键 1 至 9、0、-、= 勾选标签，Ctrl+Enter 快速保存并跳下一条待标。
              </p>
            </div>
            <span className="wbPill wbPill--teal wbTabular">
              本批进度 {annotatedCount} / {cases.length} 例（{batchProgressPct}%）
            </span>
          </div>

          <div className="wbBlindProgressWrap">
            <div className="wbBlindProgressTrack" aria-hidden="true">
              <span
                className="wbBlindProgressFill"
                style={{ width: `${canReview ? doubleProgressPct : batchProgressPct}%` }}
              />
            </div>
            <div className="wbBlindProgressMeta wbTabular">
              <span>
                {canReview
                  ? `全量双人盲标达标进度：${doubleProgressCount} / 200 例（${doubleProgressPct}%）`
                  : `当前批次已完成：${annotatedCount} / ${cases.length} 例`}
              </span>
              <span>
                当前显示范围：第 {batchOffset + 1} 至 {Math.min(batchOffset + cases.length, totalCases)} 例 / 共{" "}
                {totalCases} 例
              </span>
            </div>
          </div>

          <div className="wbToolbar wbToolbar--split">
            <div className="wbSegmented" role="group" aria-label="样例状态筛选">
              <button
                type="button"
                className="wbSegmentedBtn"
                aria-pressed={filterMode === "all"}
                onClick={() => setFilterMode("all")}
              >
                全部
                <span className="wbSegmentedCount wbTabular">{cases.length}</span>
              </button>
              <button
                type="button"
                className="wbSegmentedBtn"
                aria-pressed={filterMode === "pending"}
                onClick={() => setFilterMode("pending")}
              >
                仅看待标
                <span className="wbSegmentedCount wbTabular">{pendingCount}</span>
              </button>
              <button
                type="button"
                className="wbSegmentedBtn"
                aria-pressed={filterMode === "done"}
                onClick={() => setFilterMode("done")}
              >
                已标
                <span className="wbSegmentedCount wbTabular">{annotatedCount}</span>
              </button>
            </div>

            <div className="wbFilterChipRow" aria-label="240 例批次切换">
              {batchStarts.map((start) => {
                const end = Math.min(start + batchLimit, totalCases);
                return (
                  <button
                    key={start}
                    type="button"
                    className={`wbFilterChip wbTabular ${batchOffset === start ? "isActive" : ""}`}
                    disabled={loading}
                    onClick={() => void onChangeBatchOffset(start)}
                  >
                    {start + 1}–{end}
                  </button>
                );
              })}
            </div>
          </div>

          {loading && !cases.length ? (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>正在读取合成盲标样例...</p>
            </div>
          ) : (
            <div className="wbSplitLayout wbBlindSplit">
              <div className="wbBlindListPane" role="listbox" aria-label="合成样例列表">
                {filteredCases.length ? (
                  filteredCases.map((item) => {
                    const globalIdx =
                      batchOffset + cases.findIndex((origin) => origin.id === item.id) + 1;
                    const isSelected = selectedCase?.id === item.id;
                    const hasDirtyDraft = Boolean(draftsByCaseId[item.id]?.dirty);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={`wbListRow ${isSelected ? "isActive" : ""}`}
                        onClick={() => handleSelectCase(item.id)}
                      >
                        <div className="wbListRowTop">
                          <span className="wbListRowTitle wbTabular">样例 {globalIdx}</span>
                          <div className="wbPillGroup">
                            {hasDirtyDraft ? (
                              <span className="wbPill wbPill--warn">草稿</span>
                            ) : null}
                            <span
                              className={`wbPill ${
                                item.already_annotated ? "wbPill--teal" : "wbPill--neutral"
                              }`}
                            >
                              {item.already_annotated ? "已标" : "待标"}
                            </span>
                          </div>
                        </div>
                        <p className="wbListRowExcerpt">{item.text}</p>
                      </button>
                    );
                  })
                ) : (
                  <div className="wbEmptyPane wbEmptyPane--compact">
                    <p>当前筛选条件下暂无样例，可切换筛选或查看下一批次。</p>
                  </div>
                )}
              </div>

              <div className="wbBlindEditorPane">
                {selectedCase ? (
                  <>
                    <div className="wbSourceExcerpt">
                      <div className="wbListRowTop">
                        <strong className="wbDetailBlockTitle">
                          当前标注文本（样例{" "}
                          {batchOffset +
                            cases.findIndex((origin) => origin.id === selectedCase.id) +
                            1}
                          ）
                        </strong>
                        <span
                          className={`wbPill ${
                            selectedCase.already_annotated ? "wbPill--teal" : "wbPill--warn"
                          }`}
                        >
                          {selectedCase.already_annotated ? "已有历史标注" : "待标注"}
                        </span>
                      </div>
                      <p>{selectedCase.text}</p>
                    </div>

                    {currentDraft.dirty ? (
                      <div className="wbInlineConfirm">
                        <span>当前样例有未保存修改；切换样例会自动保留草稿，不会串入其他样例。</span>
                        <button
                          type="button"
                          className="wbGhostBtn wbCompactBtn"
                          onClick={resetCurrentDraft}
                        >
                          重置本条草稿
                        </button>
                      </div>
                    ) : null}

                    <fieldset className="wbBlindLabelFieldset">
                      <legend>情绪线索（最多选 3 项，可按数字键快选）</legend>
                      <div className="wbBlindLabelGrid">
                        {EMOTION_LABELS.map((item, idx) => {
                          const checked = currentDraft.labels.includes(item);
                          return (
                            <label
                              key={item}
                              className={`wbBlindLabelChip ${checked ? "isChecked" : ""}`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleLabel(item)}
                              />
                              <span>{EMOTION_LABEL_ZH[item]}</span>
                              <kbd className="wbKbdHint">{EMOTION_SHORTCUT_KEYS[idx]}</kbd>
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                    <div className="wbEditorGrid2">
                      <label className="wbFormField" htmlFor="benchmark-intensity">
                        情绪强度（0 至 4）
                        <select
                          id="benchmark-intensity"
                          value={currentDraft.intensity}
                          onChange={(event) =>
                            updateCurrentDraft((prev) => ({
                              ...prev,
                              intensity: Number(event.target.value) as 0 | 1 | 2 | 3 | 4,
                              dirty: true,
                            }))
                          }
                        >
                          {[0, 1, 2, 3, 4].map((val) => (
                            <option key={val} value={val}>
                              {val} 分
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="wbFormField" htmlFor="benchmark-polarity">
                        表达极性
                        <select
                          id="benchmark-polarity"
                          value={currentDraft.polarity}
                          onChange={(event) =>
                            updateCurrentDraft((prev) => ({
                              ...prev,
                              polarity: event.target.value as BlindDraft["polarity"],
                              dirty: true,
                            }))
                          }
                        >
                          <option value="affirmed">肯定表达</option>
                          <option value="negated">否定表达</option>
                          <option value="uncertain">语气不确定</option>
                        </select>
                      </label>
                    </div>

                    <label className="wbInlineCheckRow">
                      <input
                        type="checkbox"
                        checked={currentDraft.needsHuman}
                        onChange={(event) =>
                          updateCurrentDraft((prev) => ({
                            ...prev,
                            needsHuman: event.target.checked,
                            dirty: true,
                          }))
                        }
                      />
                      <span>需要人工进一步核对语境</span>
                    </label>

                    <label className="wbFormField" htmlFor="benchmark-rationale">
                      <span className="wbFieldHeader">
                        <span>标注依据说明</span>
                        <span className="wbCharCount">{currentDraft.rationale.length} / 400</span>
                      </span>
                      <textarea
                        id="benchmark-rationale"
                        value={currentDraft.rationale}
                        onChange={(event) =>
                          updateCurrentDraft((prev) => ({
                            ...prev,
                            rationale: event.target.value,
                            dirty: true,
                          }))
                        }
                        maxLength={400}
                        placeholder="简述判断该情绪线索的词句依据（选填）"
                      />
                    </label>

                    <div className="wbActionRow">
                      <button
                        className="primaryButton wbAutoBtn"
                        disabled={busy || currentDraft.labels.length === 0}
                        type="button"
                        onClick={() => void handleSaveCurrent()}
                      >
                        保存当前标注并跳下一条（Ctrl+Enter）
                      </button>
                      <button
                        type="button"
                        className="secondaryButton wbAutoBtn"
                        disabled={busy}
                        onClick={resetCurrentDraft}
                      >
                        恢复默认
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="wbEmptyPane wbEmptyPane--compact">
                    <p>暂无待标注的合成样例。</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="wbPane wbBenchPane" aria-label="第三人独立分歧裁决">
          <div className="wbPaneHeader">
            <div>
              <h2>第三人独立分歧裁决</h2>
              <p className="rdScopeFootnote">
                每条分歧样例拥有独立裁决草稿，前两轮标注者身份自动脱敏；保存后保留原始双人标注记录。
              </p>
            </div>
            <span className="wbPill wbPill--warn wbTabular">{adjudicationQueue.length} 条待裁决</span>
          </div>

          {adjudicationQueue.length ? (
            <div className="wbBenchStack">
              {adjudicationQueue.map((item) => {
                const draft = getAdjudicationDraft(item.case_id);
                const validRationale = draft.rationale.trim().length >= 5;
                return (
                  <article className="wbBenchSubCard" key={item.case_id}>
                    <div className="wbBenchSubCardTop">
                      <h3 className="wbDetailBlockTitle">样例裁决</h3>
                      <span className="wbPill wbPill--neutral wbMono">{item.case_id}</span>
                    </div>
                    <div className="wbSourceExcerpt">
                      <p>{item.text}</p>
                    </div>
                    <div className="wbBenchTwoCol">
                      {item.annotations.map((annotation) => (
                        <div key={annotation.annotation_id} className="wbSoftBand">
                          <strong>标注位 {annotation.slot}</strong>
                          <span className="wbTabular">
                            {annotation.emotion_labels.map(emotionLabelZh).join("、")} / 强度{" "}
                            {annotation.intensity} /{" "}
                            {POLARITY_ZH[annotation.polarity_status] || "待核对语气"}
                          </span>
                          <p className="wbMuted" style={{ margin: 0 }}>
                            {annotation.rationale || "未填写依据"}
                          </p>
                        </div>
                      ))}
                    </div>

                    <div className="wbEditorGrid2">
                      <label className="wbFormField" htmlFor={`adjudication-${item.case_id}`}>
                        裁决最终标签
                        <select
                          id={`adjudication-${item.case_id}`}
                          value={draft.label}
                          onChange={(event) =>
                            patchAdjudicationDraft(item.case_id, {
                              label: event.target.value as OfflineEmotionLabel,
                            })
                          }
                        >
                          {EMOTION_LABELS.map((label) => (
                            <option key={label} value={label}>
                              {EMOTION_LABEL_ZH[label]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label
                        className="wbFormField"
                        htmlFor={`adjudication-reason-${item.case_id}`}
                      >
                        <span className="wbFieldHeader">
                          <span>裁决理由（至少 5 字）</span>
                          <span className="wbCharCount">{draft.rationale.trim().length} 字</span>
                        </span>
                        <textarea
                          id={`adjudication-reason-${item.case_id}`}
                          value={draft.rationale}
                          onChange={(event) =>
                            patchAdjudicationDraft(item.case_id, {
                              rationale: event.target.value,
                            })
                          }
                          placeholder="写明依据标注手册判定该标签的理由"
                        />
                      </label>
                    </div>

                    <div className="wbActionRow">
                      <button
                        className="wbTonalBtn wbAutoBtn"
                        type="button"
                        disabled={busy || !validRationale}
                        onClick={async () => {
                          const ok = await onAdjudicateCase(item.case_id, {
                            emotion_labels: [draft.label],
                            intensity: 2,
                            polarity_status: draft.label === "unknown" ? "uncertain" : "affirmed",
                            valence:
                              draft.label === "positive" || draft.label === "calm"
                                ? 0.7
                                : draft.label === "unknown"
                                  ? 0
                                  : -0.7,
                            arousal: draft.label === "calm" ? 0.2 : 0.5,
                            context: "synthetic_daily_reflection",
                            reflex_node: "emotion",
                            rationale: draft.rationale.trim(),
                            manual_clause: `标签边界：${EMOTION_LABEL_ZH[draft.label]}`,
                          });
                          if (ok) {
                            setAdjudicationDrafts((prev) => {
                              const next = { ...prev };
                              delete next[item.case_id];
                              return next;
                            });
                          }
                        }}
                      >
                        保存裁决结论
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="wbEmptyPane wbEmptyPane--compact">
              <p>当前没有待裁决的分歧样例。</p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
