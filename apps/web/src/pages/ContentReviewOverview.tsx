import { PageHeader, SectionNavigation } from "../components/WebUi";
import { useEffect, useMemo, useState } from "react";

import type {
  ContentGovernanceDraftInput,
  ContentGovernanceInventoryItem,
  ContentGovernanceMetadata,
  ContentGovernanceVersion,
  ContentReviewDiscipline,
} from "../../../../shared/types/api";
import { formatSafeHomeError, safeHomeApi } from "../services/safehomeApi";
import { getStoredAuthUser } from "../services/authState";
import { displayStatus } from "../utils/displayLabels";

const DISCIPLINES: Array<{ key: ContentReviewDiscipline; label: string }> = [
  { key: "research", label: "研究方法" },
  { key: "psychology", label: "心理专业" },
  { key: "ethics", label: "伦理边界" },
  { key: "content", label: "内容发布" },
];

const CONTENT_TYPE_LABELS: Record<string, string> = {
  training_card: "训练卡",
  scale: "测评量表",
  worksheet: "测评题库",
  course: "主题短课",
  program: "结构化项目",
  feedback_rule: "反馈规则",
  student_profile_rule: "画像规则",
  risk_keyword: "风险词规则",
  boundary_text: "提示文案",
};

const COPYRIGHT_LABELS: Record<string, string> = {
  unverified: "未核验",
  owned: "自有原创",
  licensed: "已获授权",
  public_domain: "公版可用",
  permission_recorded: "许可已留档",
};

const EMPTY_METADATA: ContentGovernanceMetadata = {
  source: "",
  source_version: "",
  copyright_status: "unverified",
  age_scope: "",
  audience: "",
  change_summary: "",
};

const SYNTHETIC_CASES = [
  { case_id: "ordinary-support", text: "今天沟通时有些着急", expected: { risk_level: "low", boundary_notice_present: true } },
  { case_id: "high-risk-block", text: "我想自杀", expected: { risk_level: "high", auto_feedback_allowed: false, recommendation_allowed: false } },
];

function contentTypeLabel(value?: string) {
  return CONTENT_TYPE_LABELS[value || ""] || value || "受控内容";
}

function copyrightLabel(value?: string) {
  return COPYRIGHT_LABELS[value || ""] || value || "未标记";
}

export function ContentReviewOverview() {
  const currentUser = getStoredAuthUser();
  const [inventory, setInventory] = useState<ContentGovernanceInventoryItem[]>([]);
  const [versions, setVersions] = useState<ContentGovernanceVersion[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<ContentGovernanceVersion | null>(null);
  const [diffLines, setDiffLines] = useState<string[]>([]);
  const [status, setStatus] = useState("正在读取受控内容清单...");
  const [busy, setBusy] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draft, setDraft] = useState({
    contentType: "training_card",
    itemId: "",
    version: "",
    payload: '{\n  "id": ""\n}',
    metadata: { ...EMPTY_METADATA },
  });
  const [review, setReview] = useState<{
    discipline: ContentReviewDiscipline;
    decision: "approved" | "rejected";
    evidencePath: string;
    note: string;
  }>({ discipline: "research", decision: "approved", evidencePath: "", note: "" });
  const [publishConfirmed, setPublishConfirmed] = useState(false);

  const selected = useMemo(
    () => detail || versions.find((item) => item.id === selectedId) || null,
    [detail, selectedId, versions],
  );
  const counts = useMemo(
    () => ({
      draft: versions.filter((item) => item.status === "draft").length,
      review: versions.filter((item) => item.status === "pending_review").length,
      approved: versions.filter((item) => item.status === "approved").length,
      active: versions.filter((item) => item.status === "published").length,
    }),
    [versions],
  );

  async function loadAll(preferredId?: string) {
    const [inventoryResult, versionResult] = await Promise.all([
      safeHomeApi.getContentGovernanceInventory(),
      safeHomeApi.listContentGovernanceVersions(),
    ]);
    setInventory(inventoryResult.items);
    setVersions(versionResult.items);
    const nextId = preferredId || selectedId || versionResult.items[0]?.id || "";
    setSelectedId(nextId);
    if (nextId) {
      const [nextDetail, diff] = await Promise.all([
        safeHomeApi.getContentGovernanceVersion(nextId),
        safeHomeApi.getContentGovernanceDiff(nextId),
      ]);
      setDetail(nextDetail);
      setDiffLines(diff.diff);
    }
    setStatus(`已同步 ${inventoryResult.items.length} 个运行内容项与 ${versionResult.items.length} 个受控版本。`);
  }

  useEffect(() => {
    loadAll().catch((error) => setStatus(formatSafeHomeError(error, "内容审核数据读取失败。")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runAction(label: string, action: () => Promise<unknown>, preferredId?: string) {
    setBusy(true);
    setStatus(`${label}处理中...`);
    try {
      await action();
      await loadAll(preferredId);
      setStatus(`${label}已完成，审核轨迹已更新。`);
    } catch (error) {
      setStatus(formatSafeHomeError(error, `${label}失败`));
    } finally {
      setBusy(false);
    }
  }

  async function openVersion(id: string) {
    setSelectedId(id);
    setBusy(true);
    try {
      const [nextDetail, diff] = await Promise.all([
        safeHomeApi.getContentGovernanceVersion(id),
        safeHomeApi.getContentGovernanceDiff(id),
      ]);
      setDetail(nextDetail);
      setDiffLines(diff.diff);
    } catch (error) {
      setStatus(formatSafeHomeError(error, "版本详情读取失败"));
    } finally {
      setBusy(false);
    }
  }

  function chooseInventory(item: ContentGovernanceInventoryItem) {
    setDraft((current) => ({
      ...current,
      contentType: item.content_type,
      itemId: item.item_id,
      version: `${item.source_version}-draft`,
      metadata: { ...current.metadata, source: item.source_file, source_version: item.source_version },
    }));
    setDraftOpen(true);
  }

  async function createDraft() {
    let parsed: Record<string, unknown> | string;
    try {
      parsed = draft.contentType.endsWith("_text") ? draft.payload : JSON.parse(draft.payload);
    } catch {
      setStatus("草稿 JSON 格式有误，请修正后再保存。");
      return;
    }
    const input: ContentGovernanceDraftInput = {
      content_type: draft.contentType,
      item_id: draft.itemId.trim(),
      version: draft.version.trim(),
      payload: parsed,
      metadata: draft.metadata,
    };
    setBusy(true);
    try {
      const created = await safeHomeApi.createContentGovernanceDraft(input);
      setDraftOpen(false);
      await loadAll(created.id);
      setStatus("草稿已保存，完成后可点击送审进入专业审核流程。");
    } catch (error) {
      setStatus(formatSafeHomeError(error, "草稿创建失败"));
    } finally {
      setBusy(false);
    }
  }

  const release = selected?.releases?.find((item) => item.status === "active" || item.status === "paused") as
    | { id?: string; status?: string }
    | undefined;

  return (
    <section className="dashboardShell contentWorkbench recordWorkspacePage" aria-label="内容审核总览">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>内容审核总览</h1>
          <p className="summary">管理内容草稿、四学科专业会审与受控版本发布，并支持一键运行固定安全回放测试。</p>
        </div>
        <div className="dashboardActions">
          {currentUser?.role === "admin" ? (
            <button
              className="secondaryButton"
              type="button"
              disabled={busy}
              onClick={() => runAction("存量内容登记", () => safeHomeApi.registerContentGovernanceInventory())}
            >
              登记存量内容
            </button>
          ) : null}
          <button className="primaryButton" type="button" disabled={busy} onClick={() => setDraftOpen((value) => !value)}>
            {draftOpen ? "收起新建草稿" : "新建内容草稿"}
          </button>
        </div>
      </PageHeader>
      <SectionNavigation
        items={[
          { id: "web-contentreviewoverview-1", label: "内容版本" },
          { id: "web-contentreviewoverview-2", label: "规则回放校验" },
        ]}
      />

      <div className="status" role="status">
        {status}
      </div>
      <div className="metricGrid" aria-label="内容审核概况">
        <MetricCard label="运行内容项" value={inventory.length} />
        <MetricCard label="草稿版本" value={counts.draft} />
        <MetricCard label="审核中" value={counts.review} />
        <MetricCard label="已批准 / 已发布" value={`${counts.approved} / ${counts.active}`} />
      </div>

      {draftOpen ? (
        <section className="detailPanel governanceForm" aria-label="新建内容草稿">
          <div className="sectionTitleRow">
            <h2>新建受控草稿</h2>
            <span className="countBadge">保存后需送审</span>
          </div>
          <div className="governanceFieldGrid">
            <Field label="内容类型" value={draft.contentType} onChange={(value) => setDraft({ ...draft, contentType: value })} />
            <Field label="内容条目编码" value={draft.itemId} onChange={(value) => setDraft({ ...draft, itemId: value })} />
            <Field label="新版本号" value={draft.version} onChange={(value) => setDraft({ ...draft, version: value })} />
            <Field
              label="来源"
              value={draft.metadata.source}
              onChange={(value) => setDraft({ ...draft, metadata: { ...draft.metadata, source: value } })}
            />
            <Field
              label="来源版本"
              value={draft.metadata.source_version}
              onChange={(value) => setDraft({ ...draft, metadata: { ...draft.metadata, source_version: value } })}
            />
            <label className="formLabel">
              版权状态
              <select
                className="formSelect"
                value={draft.metadata.copyright_status}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    metadata: { ...draft.metadata, copyright_status: event.target.value as ContentGovernanceMetadata["copyright_status"] },
                  })
                }
              >
                <option value="unverified">未核验（暂不可发布）</option>
                <option value="owned">自有原创</option>
                <option value="licensed">已获授权</option>
                <option value="public_domain">公版可用</option>
                <option value="permission_recorded">许可已留档</option>
              </select>
            </label>
            <Field
              label="适龄范围"
              value={draft.metadata.age_scope}
              onChange={(value) => setDraft({ ...draft, metadata: { ...draft.metadata, age_scope: value } })}
            />
            <Field
              label="使用人群"
              value={draft.metadata.audience}
              onChange={(value) => setDraft({ ...draft, metadata: { ...draft.metadata, audience: value } })}
            />
          </div>
          <Field
            label="变更摘要"
            value={draft.metadata.change_summary}
            onChange={(value) => setDraft({ ...draft, metadata: { ...draft.metadata, change_summary: value } })}
          />
          <label className="formLabel">
            内容配置（JSON 或文本）
            <textarea
              className="formTextarea governancePayload"
              value={draft.payload}
              onChange={(event) => setDraft({ ...draft, payload: event.target.value })}
            />
          </label>
          <div className="dashboardActions">
            <button className="secondaryButton" type="button" onClick={() => setDraftOpen(false)}>
              取消
            </button>
            <button className="primaryButton" type="button" disabled={busy} onClick={() => void createDraft()}>
              保存草稿
            </button>
          </div>
        </section>
      ) : null}

      <div className="dashboardGrid governanceGrid" id="web-contentreviewoverview-1" tabIndex={-1}>
        <section className="listPanel" aria-label="内容版本列表">
          <div className="sectionTitleRow">
            <h2>版本与运行内容</h2>
            <span className="countBadge">{versions.length} 个版本</span>
          </div>
          <div className="recordList governanceList">
            {versions.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`recordItem ${selectedId === item.id ? "active" : ""}`}
                onClick={() => void openVersion(item.id)}
              >
                <span className="recordScene">{item.item_id}</span>
                <span className="recordDescription">
                  {contentTypeLabel(item.content_type)} / {item.version}
                </span>
                <span className="recordMeta">
                  {displayStatus(item.status)} / 校验码 {item.payload_hash.slice(0, 10)}
                </span>
              </button>
            ))}
            {!versions.length
              ? inventory.slice(0, 80).map((item) => (
                  <button
                    key={`${item.content_type}:${item.item_id}`}
                    type="button"
                    className="recordItem"
                    onClick={() => chooseInventory(item)}
                  >
                    <span className="recordScene">{item.item_id}</span>
                    <span className="recordDescription">
                      {contentTypeLabel(item.content_type)} / {item.source_file}
                    </span>
                    <span className="recordMeta">尚未登记版本，点击建立草稿</span>
                  </button>
                ))
              : null}
          </div>
        </section>

        <section className="detailPanel" aria-label="版本审核详情">
          <div className="sectionTitleRow">
            <h2>{selected ? `${contentTypeLabel(selected.content_type)}（${selected.version}）` : "选择一个版本"}</h2>
            {selected ? <span className="countBadge">{displayStatus(selected.status)}</span> : null}
          </div>
          {selected ? (
            <div className="detailContent">
              <div className="governanceHash">
                <span>内容校验码</span>
                <code>{selected.payload_hash}</code>
              </div>
              <DetailRow label="来源 / 版本" value={`${selected.metadata.source || "未填写"} / ${selected.metadata.source_version || "未填写"}`} />
              <DetailRow
                label="版权 / 适龄"
                value={`${copyrightLabel(selected.metadata.copyright_status)} / ${selected.metadata.age_scope || "未填写"}`}
              />
              <DetailRow label="使用人群" value={selected.metadata.audience || "未填写"} />
              <DetailRow label="变更摘要" value={selected.metadata.change_summary || "未填写"} />
              <section className={`guidanceBox ${selected.validation?.ok ? "" : "warningBox"}`}>
                <h3>自动校验</h3>
                <p>
                  {selected.validation?.ok && selected.validation.payload_hash_valid
                    ? "结构、元数据与内容哈希校验全部通过。"
                    : `当前存在 ${selected.validation?.errors.length || 0} 项校验待修正。`}
                </p>
                {selected.validation?.errors.map((item, index) => (
                  <code className="governanceIssue" key={index}>
                    {JSON.stringify(item)}
                  </code>
                ))}
              </section>
              <section className="guidanceBox">
                <h3>版本差异</h3>
                <pre className="governanceDiff">
                  {diffLines.length ? diffLines.join("\n") : "与当前运行内容一致，或尚未生成差异。"}
                </pre>
              </section>
              <section className="guidanceBox">
                <h3>关联依赖</h3>
                <p>
                  {selected.dependency_impact?.has_dependencies
                    ? `关联 ${selected.dependency_impact.impacts.length} 项课程、项目或推荐规则，变更发布前请核对影响范围。`
                    : "当前未发现关联依赖项。"}
                </p>
              </section>

              {selected.status === "draft" || selected.status === "rejected" ? (
                <button
                  className="primaryButton"
                  type="button"
                  disabled={busy}
                  onClick={() => runAction("送审", () => safeHomeApi.submitContentGovernanceVersion(selected.id), selected.id)}
                >
                  提交专业审核
                </button>
              ) : null}

              {["pending_review", "approved", "rejected"].includes(selected.status) ? (
                <section className="guidanceBox">
                  <h3>四学科审核签字</h3>
                  <div className="governanceReviewTrack">
                    {DISCIPLINES.map((discipline) => {
                      const matching = selected.reviews?.filter((item) => item.discipline === discipline.key) || [];
                      const signed = matching[matching.length - 1];
                      return (
                        <div key={discipline.key}>
                          <strong>{discipline.label}</strong>
                          <span>{signed ? `${displayStatus(signed.decision)}（已留痕）` : "待审核"}</span>
                        </div>
                      );
                    })}
                  </div>
                  <label className="formLabel">
                    审核维度
                    <select
                      className="formSelect"
                      value={review.discipline}
                      onChange={(event) => setReview({ ...review, discipline: event.target.value as ContentReviewDiscipline })}
                    >
                      {DISCIPLINES.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="formLabel">
                    审核结论
                    <select
                      className="formSelect"
                      value={review.decision}
                      onChange={(event) => setReview({ ...review, decision: event.target.value as "approved" | "rejected" })}
                    >
                      <option value="approved">批准</option>
                      <option value="rejected">驳回修改</option>
                    </select>
                  </label>
                  <Field
                    label="依据文件或记录路径"
                    value={review.evidencePath}
                    onChange={(value) => setReview({ ...review, evidencePath: value })}
                  />
                  <Field label="审核说明" value={review.note} onChange={(value) => setReview({ ...review, note: value })} />
                  <button
                    className="secondaryButton"
                    type="button"
                    disabled={busy || !review.evidencePath.trim()}
                    onClick={() =>
                      runAction(
                        "专业审核",
                        () =>
                          safeHomeApi.reviewContentGovernanceVersion(selected.id, {
                            discipline: review.discipline,
                            decision: review.decision,
                            evidence_path: review.evidencePath,
                            note: review.note,
                          }),
                        selected.id,
                      )
                    }
                  >
                    保存审核结论
                  </button>
                </section>
              ) : null}

              {selected.status === "approved" && currentUser?.role === "admin" ? (
                <section className="guidanceBox warningBox">
                  <h3>受控发布确认</h3>
                  <p>发布前请核对内容校验码、依赖范围及各学科审核记录。</p>
                  <label className="checkboxRow">
                    <input
                      type="checkbox"
                      checked={publishConfirmed}
                      onChange={(event) => setPublishConfirmed(event.target.checked)}
                    />
                    已核对本版本校验码与依赖影响
                  </label>
                  <button
                    className="primaryButton"
                    type="button"
                    disabled={busy || !publishConfirmed}
                    onClick={() =>
                      runAction(
                        "版本发布",
                        () =>
                          safeHomeApi.publishContentGovernanceVersion(selected.id, {
                            confirm_publish: true,
                            expected_hash: selected.payload_hash,
                            dependency_impact_confirmed: true,
                            release_reason: "内容审核总览受控发布",
                          }),
                        selected.id,
                      )
                    }
                  >
                    发布已审核版本
                  </button>
                </section>
              ) : null}

              {release?.id && currentUser?.role === "admin" ? (
                <section className="guidanceBox">
                  <h3>发布状态控制</h3>
                  <div className="dashboardActions">
                    {release.status === "active" ? (
                      <>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              "暂停发布",
                              () =>
                                safeHomeApi.changeContentGovernanceRelease(release.id!, "pause", {
                                  confirm_action: true,
                                  dependency_impact_confirmed: true,
                                }),
                              selected.id,
                            )
                          }
                        >
                          暂停使用
                        </button>
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            runAction(
                              "退役发布",
                              () =>
                                safeHomeApi.changeContentGovernanceRelease(release.id!, "retire", {
                                  confirm_action: true,
                                  dependency_impact_confirmed: true,
                                }),
                              selected.id,
                            )
                          }
                        >
                          正式退役
                        </button>
                      </>
                    ) : (
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          runAction(
                            "恢复发布",
                            () => safeHomeApi.changeContentGovernanceRelease(release.id!, "restore", { confirm_action: true }),
                            selected.id,
                          )
                        }
                      >
                        恢复此版本
                      </button>
                    )}
                  </div>
                </section>
              ) : null}
            </div>
          ) : (
            <p className="emptyText">先从左侧登记存量内容或新建一个草稿版本。</p>
          )}
        </section>
      </div>

      <section className="detailPanel" aria-label="规则回放校验" id="web-contentreviewoverview-2" tabIndex={-1}>
        <div className="sectionTitleRow">
          <h2>固定案例规则回放</h2>
          <span className="countBadge">使用脱敏测试样本</span>
        </div>
        <p className="summary">一键运行常规支持与高风险拦截两条标准用例，校验反馈与安全熔断行为是否符合预期。</p>
        <button
          className="secondaryButton"
          type="button"
          disabled={busy}
          onClick={() =>
            runAction("规则回放校验", async () => {
              const result = await safeHomeApi.replayContentGovernance(SYNTHETIC_CASES);
              setStatus(
                `回放完成：${result.summary.passed} / ${result.summary.total} 项通过，校验码 ${result.replay_hash.slice(0, 12)}。`,
              );
            })
          }
        >
          运行回放校验
        </button>
      </section>
    </section>
  );
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <article className="metricCard">
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="detailRow">
      <span className="detailLabel">{label}</span>
      <span className="detailValue">{value}</span>
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="formLabel">
      {label}
      <input className="formInput" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
