import { PageHeader } from "../components/WebUi";
import { useState } from "react";

import { safeHomeApi } from "../services/safehomeApi";
import type { EmotionDiary, FeedbackResult, TrainingCard } from "../../../../shared/types/api";

type StepStatus = "idle" | "running" | "success" | "error";

interface SmokeState {
  status: StepStatus;
  message: string;
  diary?: EmotionDiary;
  feedback?: FeedbackResult;
  cards?: TrainingCard[];
}

export function IntegrationSmokeTest() {
  const [state, setState] = useState<SmokeState>({
    status: "idle",
    message: "确认本地接口服务正常后，点击按钮验证核心三步数据链路。",
  });

  async function runSmokeTest() {
    setState({ status: "running", message: "正在创建测试情绪事件记录…" });

    try {
      const diary = await safeHomeApi.createDiary({
        scene: "作业拖延",
        event_description: "孩子一直不开始写作业，我忍不住催了很多次。",
        parent_emotion: "着急",
        parent_emotion_intensity: 8,
        automatic_thought: "他就是故意拖。",
        behavior: "反复催促。",
      });

      setState({ status: "running", message: "正在生成即时支持反馈…", diary });

      const feedback = await safeHomeApi.generateFeedback({ diary_id: diary.id });

      setState({ status: "running", message: "正在获取匹配训练卡推荐…", diary, feedback });

      const cards = await safeHomeApi.recommendCards({ tags: feedback.tags });

      setState({
        status: "success",
        message: "联调通过：已完成情绪记录、即时反馈与训练卡推荐三步校验。",
        diary,
        feedback,
        cards: cards.items,
      });
    } catch (error) {
      setState({
        status: "error",
        message: error instanceof Error ? error.message : "联调失败，请确认本地接口服务已启动并已登录管理员账号。",
      });
    }
  }

  return (
    <section className="dashboardShell recordWorkspacePage" aria-label="核心链路联调测试">
      <PageHeader className="dashboardHeader">
        <div>
          <h1>核心链路联调测试</h1>
          <p className="summary">一键校验情绪事件记录、即时支持反馈与训练卡推荐三步接口链路是否畅通。</p>
        </div>
        <div className="dashboardActions">
          <button className="primaryButton" type="button" onClick={() => void runSmokeTest()} disabled={state.status === "running"}>
            {state.status === "running" ? "联调执行中…" : "运行三步联调"}
          </button>
        </div>
      </PageHeader>

      <div className={`status ${state.status}`} role="status" aria-live="polite">{state.message}</div>

      {state.diary ? (
        <section className="panel resultBlock">
          <h2>步骤一：情绪事件记录</h2>
          <p>{state.diary.event_description}</p>
        </section>
      ) : null}

      {state.feedback ? (
        <section className="panel resultBlock">
          <h2>步骤二：即时支持反馈</h2>
          <p>{state.feedback.supportive_feedback}</p>
          <p className="rdScopeFootnote">匹配标签：{state.feedback.labels.join("、")}</p>
        </section>
      ) : null}

      {state.cards ? (
        <section className="panel resultBlock">
          <h2>步骤三：推荐训练卡</h2>
          <ul>
            {state.cards.map((card) => (
              <li key={card.id}>{card.title}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
