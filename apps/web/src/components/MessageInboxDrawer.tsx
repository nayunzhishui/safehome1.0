// Author: Antigravity | Date: 2026-12-10 | Tool created by Antigravity
// 站内消息宣纸信笺抽屉（MessageInboxDrawer）：
// 对接后端 /api/messages 全部 5 接口，支持未读筛选、单条展开自动标已读、一键全部已读，
// 并承接 /api/journey/today 映射而来的 /companion?message=<id> 直达链路。
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AppLink } from "../router";
import {
  getMyMessageDetail,
  listMyMessages,
  markAllMyMessagesRead,
  type InAppMessageItem,
} from "../services/domains/parentCompanionApi";

export interface MessageInboxDrawerProps {
  open: boolean;
  initialMessageId?: string | null;
  onClose: () => void;
  onUnreadChange?: (count: number) => void;
}

const MESSAGE_TYPE_LABELS: Record<string, string> = {
  supervision_feedback: "督导回复",
  researcher_message: "项目留言",
  relationship_stage_feedback: "阶段反馈",
  relationship_report: "阶段报告",
  relationship_narrative: "阶段手记",
  system: "陪伴提醒",
};

function formatMessageTime(iso?: string | null): string {
  if (!iso) return "";
  return String(iso).slice(5, 16).replace("T", " ");
}

function getTypeLabel(messageType?: string): string {
  const key = String(messageType || "").trim();
  return MESSAGE_TYPE_LABELS[key] || "陪伴消息";
}

export function MessageInboxDrawer({
  open,
  initialMessageId = null,
  onClose,
  onUnreadChange,
}: MessageInboxDrawerProps) {
  const [filter, setFilter] = useState<"" | "unread">("");
  const [items, setItems] = useState<InAppMessageItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyMarkAll, setBusyMarkAll] = useState(false);

  const [activeDetail, setActiveDetail] = useState<InAppMessageItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const onUnreadChangeRef = useRef(onUnreadChange);
  onUnreadChangeRef.current = onUnreadChange;

  const notifyUnread = useCallback((nextUnread: number) => {
    setUnreadCount(nextUnread);
    onUnreadChangeRef.current?.(nextUnread);
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("safehome:messages-updated", { detail: { unreadCount: nextUnread } }),
      );
    }
  }, []);

  const loadList = useCallback(
    async (statusFilter: "" | "unread" = filter) => {
      setLoading(true);
      setError("");
      try {
        const res = await listMyMessages({ page: 1, page_size: 30, status: statusFilter });
        setItems(res.items || []);
        notifyUnread(typeof res.unread_count === "number" ? res.unread_count : 0);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "消息暂时未能读取，请稍后重试。");
      } finally {
        setLoading(false);
      }
    },
    [filter, notifyUnread],
  );

  const openMessage = useCallback(
    async (messageId: string) => {
      setDetailLoading(true);
      setDetailError("");
      try {
        const detail = await getMyMessageDetail(messageId);
        setActiveDetail(detail);
        setItems((prev) =>
          prev.map((row) =>
            row.id === messageId
              ? { ...row, ...detail, status: "read", is_unread: false }
              : row,
          ),
        );
        const countRes = await listMyMessages({ page: 1, page_size: 1 }).catch(() => null);
        if (countRes && typeof countRes.unread_count === "number") {
          notifyUnread(countRes.unread_count);
        }
      } catch (err: unknown) {
        setDetailError(err instanceof Error ? err.message : "这条消息暂时没打开，请稍后再试。");
      } finally {
        setDetailLoading(false);
      }
    },
    [notifyUnread],
  );

  useEffect(() => {
    if (!open) {
      setActiveDetail(null);
      setDetailError("");
      return;
    }
    void loadList(filter);
  }, [open, filter, loadList]);

  useEffect(() => {
    if (!open || !initialMessageId) return;
    void openMessage(initialMessageId);
  }, [open, initialMessageId, openMessage]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  async function handleMarkAllRead() {
    if (busyMarkAll || unreadCount <= 0) return;
    setBusyMarkAll(true);
    try {
      await markAllMyMessagesRead();
      setItems((prev) => prev.map((item) => ({ ...item, status: "read", is_unread: false })));
      notifyUnread(0);
    } catch {
      setError("全部标记已读暂时没成功，请稍后再试。");
    } finally {
      setBusyMarkAll(false);
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          className="cp-drawer-backdrop"
          data-no-brush-trail="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.aside
            className="cp-inbox-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="站内消息"
            initial={{ x: "100%", opacity: 0.92 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0.92 }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
          >
            <header className="cp-inbox-head">
              <div>
                <h2 className="cp-inbox-title">
                  {activeDetail ? "消息详情" : "站内消息"}
                </h2>
                {!activeDetail ? (
                  <p className="cp-help">
                    {unreadCount > 0 ? `有 ${unreadCount} 条未读消息` : "所有消息都已读过"}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                className="cp-btn cp-btn-ghost cp-btn-sm"
                onClick={onClose}
                aria-label="关闭站内消息"
              >
                关闭
              </button>
            </header>

            {activeDetail || detailLoading || detailError ? (
              <div className="cp-inbox-body">
                <button
                  type="button"
                  className="cp-inbox-back"
                  onClick={() => {
                    setActiveDetail(null);
                    setDetailError("");
                  }}
                >
                  ← 返回消息列表
                </button>

                {detailLoading ? (
                  <p className="cp-help">正在展开消息…</p>
                ) : detailError ? (
                  <div className="cp-banner cp-banner-warn" role="alert">
                    <p className="cp-copy-flush">{detailError}</p>
                  </div>
                ) : activeDetail ? (
                  <article className="cp-inbox-letter">
                    <div className="cp-row-between">
                      <span className="cp-inbox-type-badge">{getTypeLabel(activeDetail.message_type)}</span>
                      <span className="cp-help cp-tabular-nums">{formatMessageTime(activeDetail.created_at)}</span>
                    </div>
                    <h3 className="cp-inbox-letter-title">{activeDetail.title}</h3>
                    <p className="cp-inbox-letter-body">
                      {activeDetail.body?.trim() || "这条消息没有附加正文内容。"}
                    </p>
                    {activeDetail.source_type === "supervision_request" ? (
                      <div className="cp-inbox-letter-actions">
                        <AppLink
                          to="/companion/supervision"
                          className="cp-btn cp-btn-tonal cp-btn-sm"
                          onClick={onClose}
                        >
                          查看全部督导留言
                        </AppLink>
                      </div>
                    ) : null}
                  </article>
                ) : null}
              </div>
            ) : (
              <div className="cp-inbox-body">
                <div className="cp-inbox-toolbar">
                  <div className="cp-inbox-filter-group" role="tablist" aria-label="筛选消息状态">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === ""}
                      className={`cp-inbox-filter-pill${filter === "" ? " is-active" : ""}`}
                      onClick={() => setFilter("")}
                    >
                      全部消息
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={filter === "unread"}
                      className={`cp-inbox-filter-pill${filter === "unread" ? " is-active" : ""}`}
                      onClick={() => setFilter("unread")}
                    >
                      仅看未读{unreadCount > 0 ? ` (${unreadCount})` : ""}
                    </button>
                  </div>

                  {unreadCount > 0 ? (
                    <button
                      type="button"
                      className="cp-inbox-mark-all"
                      disabled={busyMarkAll}
                      onClick={() => {
                        void handleMarkAllRead();
                      }}
                    >
                      {busyMarkAll ? "处理中…" : "全部标已读"}
                    </button>
                  ) : null}
                </div>

                {loading ? (
                  <p className="cp-help">正在读取消息…</p>
                ) : error ? (
                  <div className="cp-banner cp-banner-warn" role="alert">
                    <p className="cp-copy-flush">{error}</p>
                    <div>
                      <button
                        type="button"
                        className="cp-btn cp-btn-secondary cp-btn-sm"
                        onClick={() => {
                          void loadList(filter);
                        }}
                      >
                        重新加载
                      </button>
                    </div>
                  </div>
                ) : items.length === 0 ? (
                  <div className="cp-inbox-empty">
                    <p className="cp-copy-soft">
                      {filter === "unread" ? "目前没有未读消息。" : "暂时还没有收到督导回复或阶段留言。"}
                    </p>
                    <p className="cp-help">
                      当老师回复你的督导补充，或阶段报告整理好时，消息会第一时间安静地出现在这里。
                    </p>
                  </div>
                ) : (
                  <div className="cp-inbox-list">
                    {items.map((msg) => {
                      const unread = msg.status === "unread" || Boolean(msg.is_unread);
                      return (
                        <button
                          key={msg.id}
                          type="button"
                          className={`cp-inbox-item${unread ? " is-unread" : ""}`}
                          onClick={() => {
                            void openMessage(msg.id);
                          }}
                        >
                          <div className="cp-inbox-item-top">
                            <span className="cp-inbox-item-head">
                              {unread ? <span className="cp-inbox-unread-dot" aria-label="未读" /> : null}
                              <span className="cp-inbox-type-badge">{getTypeLabel(msg.message_type)}</span>
                            </span>
                            <span className="cp-help cp-tabular-nums">{formatMessageTime(msg.created_at)}</span>
                          </div>
                          <strong className="cp-inbox-item-title">{msg.title}</strong>
                          {msg.body ? (
                            <p className="cp-inbox-item-excerpt">
                              {msg.body.slice(0, 68)}
                              {msg.body.length > 68 ? "…" : ""}
                            </p>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </motion.aside>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
