// Author: Antigravity | Date: 2026-12-01 | Tool created by Antigravity
// 移动端 H5 与官网 7 簇试玩分域客户端（W5-02 · DEF-12 / DEF-14 / DEF-27）。
// 仅依赖 ./httpClient 与 ../authState，不碰旧全量 client；接口不可达或纯静态演示时平滑回退内置同源 7 簇配置。
import { saveAuthSession, type AuthUser } from "../authState";
import { createIdempotencyKey, DomainApiError, requestDomainJson } from "./httpClient";

const ANON_ID_KEY = "safehome:h5:anon_id";
const UTM_CACHE_KEY = "safehome:h5:utm";
const WECHAT_OAUTH_STATE_KEY = "safehome:h5:wechat_oauth_state";
const WECHAT_OAUTH_STATE_MAX_AGE_MS = 10 * 60 * 1000;

export function createWechatOAuthState(): string {
  let state = "";
  const cryptoObj =
    typeof window !== "undefined" && window.crypto
      ? window.crypto
      : typeof globalThis !== "undefined" && "crypto" in globalThis
        ? globalThis.crypto
        : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = cryptoObj.getRandomValues(new Uint8Array(32));
    state = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  } else if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    state = (cryptoObj.randomUUID() + cryptoObj.randomUUID()).replace(/-/g, "").slice(0, 64);
  } else {
    const chunks: string[] = [];
    while (chunks.join("").length < 64) {
      chunks.push(Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0"));
    }
    state = chunks.join("").slice(0, 64);
  }
  try {
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.setItem(
        WECHAT_OAUTH_STATE_KEY,
        JSON.stringify({ state, created_at: Date.now() }),
      );
    }
  } catch {
    // 无痕/受限浏览器禁止写入 sessionStorage 时静默兜底，不中断跳转
  }
  return state;
}

export function consumeAndVerifyWechatOAuthState(incomingState: string | null): boolean {
  try {
    const raw = window.sessionStorage.getItem(WECHAT_OAUTH_STATE_KEY);
    window.sessionStorage.removeItem(WECHAT_OAUTH_STATE_KEY);
    if (!incomingState || !raw) return false;
    const stored = JSON.parse(raw) as { state?: string; created_at?: number };
    const age = Date.now() - Number(stored.created_at);
    return stored.state === incomingState && Number.isFinite(age) && age >= 0 && age < WECHAT_OAUTH_STATE_MAX_AGE_MS;
  } catch {
    return false;
  }
}
const ALLOWED_CHANNELS = new Set([
  "xhs",
  "dy",
  "h5",
  "school",
  "oak",
  "miniprogram",
  "web",
  "gzh",
  "sph",
  "group",
  "interview",
  "other",
]);
const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:/-]{1,64}$/;

export type H5FunnelEventName =
  | "landing_view"
  | "triage_complete"
  | "micro_practice_done"
  | "sample_report_view"
  | "order_created"
  | "order_paid";

export interface UtmAttribution {
  channel: string;
  utm_source: string;
  utm_medium: string;
  utm_campaign: string;
}

export interface H5EventPayload {
  target_type?: string;
  target_id?: string;
  status?: "success" | "failed" | "shown" | "clicked" | "completed" | "skipped" | "recovered" | "escalated";
  channel?: string;
}

export type TriageStageKey = "all" | "preschool" | "primary" | "teen";

export interface TriageRecommendedWorkshop {
  workshop: string;
  sub_mode?: string;
  label: string;
}

export interface TriageExpandedSceneItem {
  id: string;
  label: string;
  cluster_id: string;
  stages: TriageStageKey[];
  recommended_workshop?: TriageRecommendedWorkshop;
  card_id?: string;
}

export interface TriageTemperatureRoute {
  primary_card_id: string;
  backup_card_id?: string;
  post_cool_card_id?: string;
  why_this_card: string;
  safety_check_first?: boolean;
}

export interface TriageClusterItem {
  cluster_id: string;
  index_label: string;
  button_label: string;
  stage_labels?: Partial<Record<TriageStageKey, string>>;
  sub_scenes?: Partial<Record<TriageStageKey, readonly string[]>>;
  recommended_workshop?: TriageRecommendedWorkshop;
  member_scenarios?: readonly string[];
  library_cluster: string;
  normalize_line: string;
  micro_title: string;
  why_short: string;
  steps: readonly [string, string, string];
  cold_fallback: string;
  grounding_title: string;
  grounding_steps: readonly [string, string, string];
  routes_by_temperature: {
    "0_to_3_low": TriageTemperatureRoute;
    "4_to_7_mid": TriageTemperatureRoute;
    "8_to_10_high": TriageTemperatureRoute;
  };
}

export interface TriageClustersResult {
  version: string;
  non_medical_disclaimer: string;
  boundary_notice?: string;
  enabled_for_production?: boolean;
  review_status?: string;
  scene_clusters: TriageClusterItem[];
  expanded_scenes: TriageExpandedSceneItem[];
  gate_closed?: boolean;
  from_fallback: boolean;
}

export interface PeerResonanceResult {
  ok: boolean;
  rate_limited?: boolean;
  offline?: boolean;
  message: string;
  n?: number;
}

export interface WechatH5LoginResponse {
  token: string;
  user: AuthUser;
  anon_id?: string;
  identity_source?: string;
}

export interface CommerceSuppressionInfo {
  suppressed: boolean;
  reason?: string;
  cooldown_until?: string | null;
}

export interface H5SkuItem {
  id?: string;
  sku_id?: string;
  name: string;
  description?: string;
  price_fen: number | null;
  on_sale?: boolean;
  platforms?: string[];
  entitlements?: Array<{ type: string; valid_days?: number | null }>;
}

export interface H5PatternProgress {
  record_count: number;
  initial_threshold: number;
  deepened_threshold: number;
  unlock_stage: string;
}

export interface H5SkusResponse {
  enabled: boolean;
  items: H5SkuItem[];
  commerce_suppression: CommerceSuppressionInfo;
  pattern_progress?: H5PatternProgress | null;
  offline_fallback?: boolean;
  requires_login?: boolean;
}

export interface WechatJsapiPayParams {
  appId?: string;
  timeStamp?: string;
  nonceStr?: string;
  package?: string;
  signType?: string;
  paySign?: string;
}

export interface H5OrderCreateResult {
  order?: {
    id: string;
    sku_id: string;
    amount_fen: number;
    status: string;
    out_trade_no?: string;
  };
  pay_params?: WechatJsapiPayParams;
  jsapi_params?: WechatJsapiPayParams;
  idempotent_replay?: boolean;
}

export const NON_MEDICAL_DISCLAIMER =
  "本工具仅作家庭日常情绪稳态与沟通微练习参考，不替代医院精神心理科诊断、临床治疗或危机干预。";

export const DEFAULT_GROUNDING_STEPS: readonly [string, string, string] = [
  "先停下手里的事，两只脚平踩地面，感受鞋底或地面托住你的重量。",
  "跟着节拍慢慢吸气 4 秒、轻轻呼气 6 秒，让肩膀往下沉两厘米。",
  "先去喝一口温水或离开现场一分钟，等心跳慢下来再决定下一句话。",
];

// 与 content/scene_cluster_triage_routing.json 同源的 7 簇兜底配置（白话短名 + 3 分钟 5 格骨架，零内部码）
export const DEFAULT_TRIAGE_CLUSTERS: readonly TriageClusterItem[] = [
  {
    cluster_id: "CL-01",
    index_label: "01",
    button_label: "作业考分催不动",
    stage_labels: {
      all: "作业考分催不动",
      preschool: "吃饭穿衣绘本磨蹭",
      primary: "作业考分催不动",
      teen: "成绩排名启动卡壳",
    },
    sub_scenes: {
      all: ["写作业迟迟不动笔", "错题反复提醒仍走神", "考分起伏心里发紧"],
      preschool: ["绘本共读坐不住走神", "练琴或早教卡壳发脾气", "穿衣吃饭反复提醒不动"],
      primary: ["作业涂改忍不住想替改", "口算听写拖到深夜", "单元测验起伏心里慌"],
      teen: ["月考排名波动担心掉队", "周末迟迟不肯启动复习", "一问学习进度就僵住"],
    },
    recommended_workshop: {
      workshop: "rule",
      sub_mode: "guide",
      label: "把必须改成灵活指南",
    },
    library_cluster: "homework",
    normalize_line: "催到这一步还在坚持，说明你很在意他。",
    micro_title: "三秒停顿，把催促缩成 10 分钟第一步",
    why_short: "火气刚往上顶时先停三秒松开盯梢，把整堆任务缩成一个孩子能动手的 10 分钟小起点。",
    steps: [
      "把嘴边要出口的催促先停三秒，慢慢呼一口长气，离开书桌半步。",
      "不讲大道理，只给两个温和选项：“你想先写 10 分钟语文，还是先算 3 道数学？”",
      "孩子动笔后不再贴身盯着，去倒杯水，10 分钟后再轻声看一眼进度。",
    ],
    cold_fallback: "如果孩子没回应、摆冷脸：先退半步，留一句“你先缓五分钟，选好先做哪项叫我”就够了。",
    grounding_title: "先离桌 60 秒躯体落地",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "exam_micro_start",
        backup_card_id: "exam_effort_process_notice",
        why_this_card: "趁气氛平稳把成堆作业缩成 10 分钟单一步骤，先肯定过程细节，避免陷入贴身监工。",
      },
      "4_to_7_mid": {
        primary_card_id: "three_second_pause",
        backup_card_id: "exam_score_night_split_two_days",
        why_this_card: "火气刚往上顶时先停三秒松开催促；若是出分当晚，先隔开 24 小时再看错题。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_body_grounding",
        post_cool_card_id: "co_exam_pause_before_score",
        why_this_card: "高紧绷时不在书桌边讲道理或审卷子；确认安全后先离场 60 秒躯体落地降温。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-02",
    index_label: "02",
    button_label: "早晨出门像打仗",
    stage_labels: {
      all: "早晨出门像打仗",
      preschool: "早晨穿衣入园哭闹",
      primary: "早晨出门像打仗",
      teen: "早起赖床出门卡点",
    },
    sub_scenes: {
      all: ["起床赖床反复叫不动", "早饭吃得慢怕迟到", "出门前忘带书包物品"],
      preschool: ["穿衣挑袜子磨蹭哭闹", "吃饭挑食含在嘴里", "入园分离拉扯不肯进门"],
      primary: ["起床洗漱催十遍才动", "书包校卡临出门才找", "送学路上忍不住数落"],
      teen: ["闹钟响几遍仍起不来", "踩点出门全家神经绷紧", "顺嘴叮嘱两句就烦躁"],
    },
    recommended_workshop: {
      workshop: "phrases",
      sub_mode: "swap",
      label: "急话换成合作一句",
    },
    library_cluster: "morning",
    normalize_line: "早上兵荒马乱很正常，你已经在尽力了。",
    micro_title: "早高峰只报一次时间点，跨出门不翻旧账",
    why_short: "越连环催越容易卡死，用一次客观时间提示替代情绪催促，跨出门就把早晨画上句号。",
    steps: [
      "看一眼表，深呼一口气，把嗓音刻意放低半度再开口。",
      "只报一次客观时间与动作：“还有 8 分钟出门，水杯和书包在门口凳子上。”",
      "跨出家门后不再追评刚才慢了，把玄关归位留到今晚睡前 3 分钟提前摆好。",
    ],
    cold_fallback: "如果孩子没回应、摆冷脸：不加第二句批评，安静递过外套，送学路上给彼此留几分钟安静。",
    grounding_title: "先停下连环催促，60 秒稳住身体",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "morning_bag_prep_3min",
        backup_card_id: "door_visual_checklist",
        why_this_card: "把早晨大部分摩擦前移到睡前 3 分钟玄关归位与清单，替代反复口头催促。",
      },
      "4_to_7_mid": {
        primary_card_id: "morning_one_line_handoff",
        backup_card_id: "morning_car_walk_no_nag",
        why_this_card: "早高峰只报一次客观时间点，跨出门后在送学路上不再翻旧账。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_body_signal_check",
        post_cool_card_id: "parent_after_conflict_repair",
        why_this_card: "怕迟到快顶不住时先识别身体紧绷急刹车；放学后再补一句 1 分钟轻修复。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-03",
    index_label: "03",
    button_label: "睡前手机拉扯烦",
    stage_labels: {
      all: "睡前手机拉扯烦",
      preschool: "哄睡磨蹭不肯躺下",
      primary: "睡前看屏幕拉扯烦",
      teen: "熬夜刷手机难收尾",
    },
    sub_scenes: {
      all: ["到点收手机谈判僵住", "熄灯前反复找借口拖延", "越晚越烦双方顶牛"],
      preschool: ["哄睡反复下床喝水找玩具", "不肯关灯要大人一直陪", "睡前看动画停不下来"],
      primary: ["约好时间到了仍不交平板", "写完作业还要看一集视频", "催刷牙上床拉锯半小时"],
      teen: ["熄灯后躲在房间刷手机", "打游戏到深夜叫不动", "强行收设备怕彻底闹僵"],
    },
    recommended_workshop: {
      workshop: "bedtime",
      sub_mode: "close",
      label: "睡前温和收尾仪式",
    },
    library_cluster: "bedtime",
    normalize_line: "睡前的拉扯最磨人，累了也很正常。",
    micro_title: "提前温和预告，一起把手机停在客厅充电",
    why_short: "突然夺机最容易点燃对抗；给大脑留出收尾换挡时间，大人一起停机更好落地。",
    steps: [
      "不站在床边抢屏幕，先放缓呼吸，走近到能平视说话的距离。",
      "给一个具体的收尾缓冲：“这一局或这条看完，5 分钟后我们一起把手机放客厅充电。”",
      "到点时先放下自己的手机示范，递上一句低声晚安，不再在睡前讲大道理。",
    ],
    cold_fallback: "如果孩子没回应、摆冷脸：稳住底线但不加狠话，留一句“我知道还没看够，我先放好我的，等你两分钟”。",
    grounding_title: "不抢屏幕，先退开 60 秒降温",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "family_media_agreement_3rules",
        backup_card_id: "phone_curiosity_before_rule",
        why_this_card: "在周末或饭后平稳期共同敲定 3 条双向用屏约定，先好奇内容再守边界。",
      },
      "4_to_7_mid": {
        primary_card_id: "bedtime_15min_preview",
        backup_card_id: "bedtime_phone_dock_together",
        why_this_card: "提前 15 分钟温和预告给大脑留换挡时间，大人小孩一起把手机停在客厅充电。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_body_grounding",
        post_cool_card_id: "specific_request_replace_threat",
        why_this_card: "不在气头上突袭抢手机或拔网线；先稳住身体，再把狠话换成具体收尾请求。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-04",
    index_label: "04",
    button_label: "顶嘴关门聊不拢",
    stage_labels: {
      all: "顶嘴关门聊不拢",
      preschool: "公共场合哭闹撒泼",
      primary: "顶嘴倔强说不听",
      teen: "关门沉默聊不拢",
    },
    sub_scenes: {
      all: ["说话带刺一开口就顶嘴", "孩子受委屈不知怎么接", "冷战关门聊不进去"],
      preschool: ["商场或户外大闹怕被看", "输了游戏立刻大哭摔东西", "跟同伴抢玩具受委屈"],
      primary: ["讲道理翻白眼捂耳朵", "被同学排斥回家闷闷不乐", "遇到挫折怕输直接放弃"],
      teen: ["回房间反锁门拒绝交流", "一关心就被嫌烦少管我", "在学校闹矛盾不愿开口"],
    },
    recommended_workshop: {
      workshop: "repair",
      sub_mode: "three_step",
      label: "降温后三步关系修复",
    },
    library_cluster: "talk",
    normalize_line: "被顶回来会难受，这不代表你做错了。",
    micro_title: "先接住情绪，留一句带退路的短话",
    why_short: "硬碰硬只会把门关得更紧；先停下辩对错，用一句不追问的短话把连接底座留住。",
    steps: [
      "感受到胸口被顶得发堵时，先停住不反驳，用 6 秒慢呼气让喉咙松下来。",
      "把讲道理换成一句简短接住：“你刚才听上去挺委屈的，我先不急着说结论。”",
      "不敲门逼问，给自己倒杯温水，把真正要聊的事放到双方平复后的 10 分钟。",
    ],
    cold_fallback: "如果孩子没回应、摆冷脸：隔门轻声留一句“你先在屋里缓一缓，想聊的时候出来找我”，然后安静离开。",
    grounding_title: "不对吼、不拧门把，先做 60 秒着陆",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "one_open_question",
        backup_card_id: "parent_connection_moment",
        why_this_card: "平时用 5 分钟不问分数的轻松连接和一句带退路的开放问句，把沟通底座垫稳。",
      },
      "4_to_7_mid": {
        primary_card_id: "validation_before_advice",
        backup_card_id: "prfq_cm_tolerance",
        why_this_card: "孩子顶嘴或关门时，先接情绪不急着讲道理，给“我还没猜准”留空间。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_body_grounding",
        post_cool_card_id: "pp_conflict_repair_3step",
        why_this_card: "反锁门或僵持时不对吼不硬拧门把；先降温，次日用三句话温和修复。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-05",
    index_label: "05",
    button_label: "班群通知心里慌",
    stage_labels: {
      all: "班群通知心里慌",
      preschool: "育儿圈同龄对比慌",
      primary: "班群接龙心里慌",
      teen: "升学对比听着心慌",
    },
    sub_scenes: {
      all: ["班群打卡接龙越看越慌", "班主任点名或私信心一紧", "听别人家进度忍不住比较"],
      preschool: ["育儿圈晒绘本识字心里慌", "同龄娃作息习惯一比就急", "亲友议论带娃方式怕失职"],
      primary: ["家长群晒工整作业心里紧", "班群提醒漏签字怕丢脸", "听说同学报班担心落后"],
      teen: ["家长群聊模考分数心发慌", "亲友打听升学去向倍感压力", "刷到别人家自律作息自责"],
    },
    recommended_workshop: {
      workshop: "prevention",
      sub_mode: "comparison",
      label: "班群比较 60 秒断链",
    },
    library_cluster: "group",
    normalize_line: "看到通知心里一紧，很多家长都会这样。",
    micro_title: "倒扣手机三分钟，把小疏漏和羞耻感拆开",
    why_short: "群消息最容易触发“我没教好丢脸了”的羞耻感；先把事实和自我评价拆开，不秒回、不迁怒。",
    steps: [
      "把手机屏幕倒扣在桌面，先做 3 次 4 秒吸气 / 6 秒呼气，等心慌峰值退下去。",
      "在心里把两件事拆开：事实只是“有一项小事没完成”，不等于“我是不合格家长”。",
      "10 分钟后再用简短客观的语气回复老师，进孩子房间前先决定只谈解决不翻旧账。",
    ],
    cold_fallback: "如果孩子没回应、摆冷脸：不把群里的焦虑转嫁到他身上，只说“老师提醒了这件事，我们晚饭后花 5 分钟一起补上”。",
    grounding_title: "倒扣手机，60 秒把羞耻峰值降下来",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "pp_value_basket",
        backup_card_id: "pp_safe_micro_experiment",
        why_this_card: "平时拓宽自我价值篮子，折叠静音非必要攀比消息，减轻长期评价紧绷。",
      },
      "4_to_7_mid": {
        primary_card_id: "pp_error_three_layers",
        backup_card_id: "defusion_noticing_thought",
        why_this_card: "看到私信或群点名瞬间，把具体小疏漏与“我没教好丢脸了”的评价拆开。",
      },
      "8_to_10_high": {
        primary_card_id: "breathing_space_3min",
        post_cool_card_id: "pp_inner_referee",
        why_this_card: "倒扣手机先做呼吸降温，不在羞耻顶峰秒回长道歉或进门拿孩子撒气。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-06",
    index_label: "06",
    button_label: "分工带娃两头压",
    stage_labels: {
      all: "分工带娃两头压",
      preschool: "独自带娃隔代分歧",
      primary: "职场辅导两头压",
      teen: "家庭分担孤立过载",
    },
    sub_scenes: {
      all: ["伴侣育儿标准不同难放手", "隔代意见不合夹在中间", "加班和带娃两头透支"],
      preschool: ["独自一拖一或一拖二透支", "隔代宠溺喂饭观念冲突", "孩子突发发烧打乱全天"],
      primary: ["下班加班回家还要盯作业", "二胎争抢同时应付不过来", "家务辅导全扛在一人肩上"],
      teen: ["伴侣回避沟通只剩一人盯", "工作高压叠加陪考耗竭", "突发状况没人能整包接手"],
    },
    recommended_workshop: {
      workshop: "prevention",
      sub_mode: "handoff",
      label: "低风险放手分工约",
    },
    library_cluster: "load",
    normalize_line: "两头压着喘不过气，不是你不够好。",
    micro_title: "今晚主动降档一件小事，温和说出一项具体交接",
    why_short: "硬扛到透支最容易在最累时爆发；把“必须全部做好”松开一格，换一次清楚的分担请求。",
    steps: [
      "先停下手头非紧急的家务 5 分钟，坐下来喝一口温水，承认自己今天已经够累了。",
      "从今晚清单里划掉一件留一点小瑕疵也完全没事的小事（比如碗明早再洗、衣服晚一天叠）。",
      "用具体时段向伴侣或家人发出单件请求：“今晚 8 点到 8 点半能请你陪孩子洗漱吗？我想歇半小时。”",
    ],
    cold_fallback: "如果家人或孩子暂时没接住：先把今晚标准再降一格，只守住安全与睡觉两件底线，明天再沟通分工。",
    grounding_title: "先暂停硬扛，给自己 60 秒喘息着陆",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "pp_rule_to_guide",
        backup_card_id: "relationship_gentle_expression",
        why_this_card: "趁精力尚可把家务与日程里的“必须清单”松成弹性指南，商定 1 件伴侣整包交接。",
      },
      "4_to_7_mid": {
        primary_card_id: "coparent_warmth_buffer",
        backup_card_id: "support_reach_out",
        why_this_card: "伴侣温差或多孩过载时先做温和换手，主动拉进伴侣或家人按时段切块接力。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_recharge_break",
        post_cool_card_id: "erq_suppression_release",
        why_this_card: "双压透支时先切入 5 分钟补能与应急降档，不再硬憋扛下所有。",
        safety_check_first: true,
      },
    },
  },
  {
    cluster_id: "CL-07",
    index_label: "07",
    button_label: "忍不住火又自责",
    stage_labels: {
      all: "忍不住火又自责",
      preschool: "累到没忍住吼又悔",
      primary: "催作业失控又自责",
      teen: "话重闹僵深夜自责",
    },
    sub_scenes: {
      all: ["没忍住发火后深深自责", "白天硬憋晚上突然引爆", "睡前反复回放失误睡不着"],
      preschool: ["累到极限忍不住吼哭孩子", "发完火看着小脸满心愧疚", "总觉得自己不够温柔失职"],
      primary: ["催作业失控拍桌子又后悔", "吼完孩子躺下翻来覆去自责", "把一整天用心一票否决"],
      teen: ["情急说出重话闹僵后懊悔", "硬憋委屈到崩溃爆发", "深夜回想对话怕伤了关系"],
    },
    recommended_workshop: {
      workshop: "referee",
      sub_mode: "volume",
      label: "给育儿裁判拧低音量",
    },
    library_cluster: "guilt",
    normalize_line: "这一刻火气顶上来，说明你已经扛了很久。",
    micro_title: "把耳边苛责调低两格，先照顾刚才失控的自己",
    why_short: "吼完后的自我攻击只会让人更耗竭；先让身体稳下来，再像安慰一位疲惫的好朋友那样对自己说一句话。",
    steps: [
      "双手轻轻捂住胸口或交叠搭在肩上，做 3 次 4 秒吸气 / 6 秒呼气，感受掌心的温度。",
      "留意脑子里骂自己的那句话，在心里把它往远处移半米、音量从 10 调到 3。",
      "对自己说一句站得住脚的话：“我刚才确实声音大了，但我不是坏家长，我只是扛太久太累了；平静后我还可以轻轻修复。”",
    ],
    cold_fallback: "如果孩子还在生气、不愿说话：不用急着逼他原谅，留一句“刚才妈妈/爸爸太急声音大了，对不起，等你舒服一点我们再聊”。",
    grounding_title: "确认安全后，先做 60 秒身体着陆",
    grounding_steps: DEFAULT_GROUNDING_STEPS,
    routes_by_temperature: {
      "0_to_3_low": {
        primary_card_id: "pp_six_part_slice",
        backup_card_id: "healthy_habit_micro",
        why_this_card: "情绪平稳时拆清“硬憋→引爆→自责”的触发链条，留出一个 5 分钟自我照顾微习惯。",
      },
      "4_to_7_mid": {
        primary_card_id: "parent_self_compassion_break",
        backup_card_id: "pp_inner_referee",
        why_this_card: "吼完孩子反复倒带攻击自己时，给耳边苛责调低音量，用自我关怀截断羞耻反刍。",
      },
      "8_to_10_high": {
        primary_card_id: "parent_body_grounding",
        post_cool_card_id: "scs_common_humanity",
        why_this_card: "优先核查安全并提供官方紧急求助热线；确认安全后仅做 60 秒躯体落地降温。",
        safety_check_first: true,
      },
    },
  },
];

export function getOrCreateAnonId(): string {
  if (typeof window === "undefined") return "h5_ssr_guest00";
  try {
    const existing = window.localStorage.getItem(ANON_ID_KEY);
    if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) return existing;
    const raw =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 20)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    const next = `h5_${raw}`;
    window.localStorage.setItem(ANON_ID_KEY, next);
    return next;
  } catch {
    return `h5_${Date.now().toString(36)}guest`;
  }
}

function sanitizeUtmToken(raw: string | null): string {
  const clean = String(raw || "").trim();
  return clean && SAFE_TOKEN_RE.test(clean) ? clean : "";
}

export function readUtmParams(search?: string): UtmAttribution {
  const qs = search !== undefined ? search : typeof window !== "undefined" ? window.location.search : "";
  const params = new URLSearchParams(qs);
  let cached: Partial<UtmAttribution> = {};
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(UTM_CACHE_KEY);
      if (raw) cached = JSON.parse(raw) as Partial<UtmAttribution>;
    } catch {
      cached = {};
    }
  }

  const rawChannel = String(params.get("channel") || params.get("utm_source") || cached.channel || "h5")
    .trim()
    .toLowerCase();
  const channel = ALLOWED_CHANNELS.has(rawChannel) ? rawChannel : "h5";
  const result: UtmAttribution = {
    channel,
    utm_source: sanitizeUtmToken(params.get("utm_source")) || cached.utm_source || channel,
    utm_medium: sanitizeUtmToken(params.get("utm_medium")) || cached.utm_medium || "",
    utm_campaign: sanitizeUtmToken(params.get("utm_campaign")) || cached.utm_campaign || "",
  };

  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(UTM_CACHE_KEY, JSON.stringify(result));
    } catch {
      // Ignore storage failures
    }
  }
  return result;
}

export async function trackH5Event(eventName: H5FunnelEventName, payload: H5EventPayload = {}): Promise<void> {
  const anonId = getOrCreateAnonId();
  const utm = readUtmParams();
  const channel = payload.channel && ALLOWED_CHANNELS.has(payload.channel) ? payload.channel : utm.channel;
  const body: Record<string, unknown> = {
    event_name: eventName,
    anon_id: anonId,
    channel,
    utm_source: utm.utm_source || channel,
  };
  if (payload.target_type && SAFE_TOKEN_RE.test(payload.target_type)) body.target_type = payload.target_type;
  if (payload.target_id && SAFE_TOKEN_RE.test(payload.target_id)) body.target_id = payload.target_id;
  const metadata: Record<string, string> = { channel };
  if (payload.status) metadata.status = payload.status;
  body.metadata = metadata;

  try {
    await requestDomainJson("/api/product-events", {
      method: "POST",
      body,
    });
  } catch {
    // 离线或纯静态预览下静默容错，绝不阻断交互或污染控制台
  }
}

export const DEFAULT_EXPANDED_SCENES: readonly TriageExpandedSceneItem[] = [
  { id: "es_01", label: "隔代教养意见不合", cluster_id: "CL-06", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "prevention", sub_mode: "handoff", label: "低风险放手分工约" }, card_id: "coparent_warmth_buffer" },
  { id: "es_02", label: "二胎或多孩手足争抢", cluster_id: "CL-06", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "up", sub_mode: "grounding", label: "先稳身体再处理" }, card_id: "three_second_pause" },
  { id: "es_03", label: "兴趣班或练琴卡壳哭", cluster_id: "CL-01", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "rule", sub_mode: "guide", label: "把必须改成灵活指南" }, card_id: "exam_effort_process_notice" },
  { id: "es_04", label: "孩子受同伴委屈或怕输", cluster_id: "CL-04", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "phrases", sub_mode: "swap", label: "先接情绪再开口" }, card_id: "validation_before_advice" },
  { id: "es_05", label: "吃饭挑食与日常自理磨蹭", cluster_id: "CL-02", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "experiment", sub_mode: "safe", label: "微瑕放手小实验" }, card_id: "alternative_behavior" },
  { id: "es_06", label: "突发发烧生病打乱全天", cluster_id: "CL-06", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "pie", sub_mode: "ease", label: "应急减法留喘息" }, card_id: "support_reach_out" },
  { id: "es_07", label: "职场加班与带娃两头透支", cluster_id: "CL-06", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "pie", sub_mode: "ease", label: "价值饼图留喘息" }, card_id: "parent_recharge_break" },
  { id: "es_08", label: "哄睡磨蹭反复下床", cluster_id: "CL-03", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "bedtime", sub_mode: "close", label: "睡前温和收尾" }, card_id: "bedtime_15min_preview" },
  { id: "es_09", label: "公共场合哭闹怕被议论", cluster_id: "CL-04", stages: ["preschool", "primary", "all"], recommended_workshop: { workshop: "rule", sub_mode: "error", label: "失误三层拿掉羞耻" }, card_id: "parent_body_grounding" },
  { id: "es_10", label: "作业涂改错题忍不住替改", cluster_id: "CL-01", stages: ["primary", "all"], recommended_workshop: { workshop: "experiment", sub_mode: "safe", label: "微瑕放手小实验" }, card_id: "exam_micro_start" },
  { id: "es_11", label: "考分波动担心掉队", cluster_id: "CL-01", stages: ["primary", "teen", "all"], recommended_workshop: { workshop: "rule", sub_mode: "error", label: "拆开分数与自我价值" }, card_id: "exam_score_night_split_two_days" },
  { id: "es_12", label: "睡前收手机谈判僵住", cluster_id: "CL-03", stages: ["primary", "teen", "all"], recommended_workshop: { workshop: "phrases", sub_mode: "swap", label: "急话换成合作一句" }, card_id: "bedtime_phone_dock_together" },
  { id: "es_13", label: "家长群打卡晒娃心里发慌", cluster_id: "CL-05", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "prevention", sub_mode: "comparison", label: "班群比较 60 秒断链" }, card_id: "defusion_noticing_thought" },
  { id: "es_14", label: "伴侣育儿标准不同不敢放手", cluster_id: "CL-06", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "prevention", sub_mode: "handoff", label: "低风险放手分工约" }, card_id: "relationship_gentle_expression" },
  { id: "es_15", label: "青春期关门沉默不愿开口", cluster_id: "CL-04", stages: ["teen", "all"], recommended_workshop: { workshop: "repair", sub_mode: "three_step", label: "留门缝温和连接" }, card_id: "one_open_question" },
  { id: "es_16", label: "没忍住发火后深夜反复自责", cluster_id: "CL-07", stages: ["preschool", "primary", "teen", "all"], recommended_workshop: { workshop: "bedtime", sub_mode: "close", label: "睡前合上今天" }, card_id: "parent_self_compassion_break" },
];

function normalizeExpandedScene(raw: unknown): TriageExpandedSceneItem | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const label = typeof obj.label === "string" ? obj.label.trim() : "";
  const clusterId = typeof obj.cluster_id === "string" ? obj.cluster_id.trim() : "";
  if (!id || !label || !clusterId) return null;
  const rawStages = Array.isArray(obj.stages) ? obj.stages : [];
  const validStages = rawStages.filter(
    (s): s is TriageStageKey => s === "all" || s === "preschool" || s === "primary" || s === "teen",
  );
  const stages: TriageStageKey[] = validStages.length > 0 ? validStages : ["all"];
  const rawRw = obj.recommended_workshop;
  const recommended_workshop =
    rawRw &&
    typeof rawRw === "object" &&
    typeof (rawRw as Record<string, unknown>).workshop === "string" &&
    typeof (rawRw as Record<string, unknown>).label === "string"
      ? {
          workshop: String((rawRw as Record<string, unknown>).workshop).trim(),
          sub_mode:
            typeof (rawRw as Record<string, unknown>).sub_mode === "string"
              ? String((rawRw as Record<string, unknown>).sub_mode).trim()
              : undefined,
          label: String((rawRw as Record<string, unknown>).label).trim(),
        }
      : undefined;
  const card_id = typeof obj.card_id === "string" && obj.card_id.trim() ? obj.card_id.trim() : undefined;
  return { id, label, cluster_id: clusterId, stages, recommended_workshop, card_id };
}

export async function fetchTriageClusters(): Promise<TriageClustersResult> {
  try {
    const data = await requestDomainJson<{
      version?: string;
      enabled_for_production?: boolean;
      review_status?: string;
      boundary_notice?: string;
      non_medical_disclaimer?: string;
      safety_redline_interceptor?: {
        non_medical_disclaimer?: string;
      };
      scene_clusters?: Array<{
        cluster_id: string;
        button_label: string;
        stage_labels?: Partial<Record<TriageStageKey, string>>;
        sub_scenes?: Partial<Record<TriageStageKey, string[]>>;
        recommended_workshop?: TriageRecommendedWorkshop;
        member_scenarios?: string[];
        routes_by_temperature?: TriageClusterItem["routes_by_temperature"];
      }>;
      expanded_scenes?: unknown[];
    }>("/api/content-map/triage-clusters");

    const disclaimer =
      data?.safety_redline_interceptor?.non_medical_disclaimer ||
      data?.non_medical_disclaimer ||
      NON_MEDICAL_DISCLAIMER;
    const remoteList = Array.isArray(data?.scene_clusters) ? data.scene_clusters : [];
    const remoteExpanded = Array.isArray(data?.expanded_scenes)
      ? data.expanded_scenes
          .map(normalizeExpandedScene)
          .filter((item): item is TriageExpandedSceneItem => item !== null)
      : [];

    // 严格尊重服务端发布门禁关闭：200 响应返回 enabled_for_production === false 或空簇时绝不静默回填默认簇
    if (data?.enabled_for_production === false || remoteList.length === 0) {
      return {
        version: data?.version || "",
        non_medical_disclaimer: disclaimer,
        boundary_notice: data?.boundary_notice || "",
        enabled_for_production: data?.enabled_for_production ?? false,
        review_status: data?.review_status,
        scene_clusters: [],
        expanded_scenes: [],
        gate_closed: true,
        from_fallback: false,
      };
    }

    const fallbackById = new Map(DEFAULT_TRIAGE_CLUSTERS.map((item) => [item.cluster_id, item]));
    const merged: TriageClusterItem[] = remoteList
      .map((remote, idx): TriageClusterItem | null => {
        const fallback = fallbackById.get(remote.cluster_id);
        if (!fallback) return null;
        return {
          ...fallback,
          index_label: fallback.index_label || String(idx + 1).padStart(2, "0"),
          button_label: remote.button_label || fallback.button_label,
          stage_labels: remote.stage_labels
            ? { ...fallback.stage_labels, ...remote.stage_labels }
            : fallback.stage_labels,
          sub_scenes: remote.sub_scenes
            ? { ...fallback.sub_scenes, ...remote.sub_scenes }
            : fallback.sub_scenes,
          recommended_workshop: remote.recommended_workshop || fallback.recommended_workshop,
          member_scenarios: Array.isArray(remote.member_scenarios)
            ? remote.member_scenarios
            : fallback.member_scenarios,
          routes_by_temperature: remote.routes_by_temperature || fallback.routes_by_temperature,
        };
      })
      .filter((item): item is TriageClusterItem => item !== null);

    if (merged.length === 0) {
      return {
        version: data?.version || "",
        non_medical_disclaimer: disclaimer,
        boundary_notice: data?.boundary_notice || "",
        enabled_for_production: data?.enabled_for_production ?? false,
        review_status: data?.review_status,
        scene_clusters: [],
        expanded_scenes: [],
        gate_closed: true,
        from_fallback: false,
      };
    }

    return {
      version: data?.version || "2026.11-triage-draft-v1",
      non_medical_disclaimer: disclaimer,
      boundary_notice: data?.boundary_notice || "",
      enabled_for_production: data?.enabled_for_production ?? true,
      review_status: data?.review_status,
      scene_clusters: merged,
      expanded_scenes: remoteExpanded,
      gate_closed: false,
      from_fallback: false,
    };
  } catch {
    return {
      version: "2026.11-triage-draft-v1",
      non_medical_disclaimer: NON_MEDICAL_DISCLAIMER,
      scene_clusters: [...DEFAULT_TRIAGE_CLUSTERS],
      expanded_scenes: [...DEFAULT_EXPANDED_SCENES],
      gate_closed: false,
      from_fallback: true,
    };
  }
}

export async function postPeerResonance(clusterId: string): Promise<PeerResonanceResult> {
  try {
    const data = await requestDomainJson<{ n?: number; count?: number; message?: string }>(
      "/api/insights/peer-resonance",
      {
        method: "POST",
        body: { cluster_id: clusterId },
      },
    );
    const n = typeof data?.n === "number" ? data.n : typeof data?.count === "number" ? data.count : undefined;
    return {
      ok: true,
      n,
      message: n && n >= 10 ? `已收到你的共鸣，近 30 天有 ${n}+ 位家长也卡在这一步。` : "已收到你的共鸣，很多家长也常卡在这一步，你不是一个人。",
    };
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 429) {
      return {
        ok: true,
        rate_limited: true,
        message: "今天已经收到过你的共鸣了，先照顾好此刻的自己。",
      };
    }
    return {
      ok: true,
      offline: true,
      message: "已在本机记下这一刻的共鸣，很多家长也曾经历过同样的时刻。",
    };
  }
}

export async function wechatH5Login(code: string): Promise<WechatH5LoginResponse> {
  const data = await requestDomainJson<WechatH5LoginResponse>("/api/auth/wechat-h5-login", {
    method: "POST",
    body: {
      code: code.trim(),
      anon_id: getOrCreateAnonId(),
    },
    fallbackMessage: "微信授权登录暂时未能完成，请稍后重试。",
  });
  if (data?.token && data?.user) {
    saveAuthSession(data.token, data.user);
  }
  return data;
}

export async function fetchH5Skus(): Promise<H5SkusResponse> {
  let bootstrapSuppression: CommerceSuppressionInfo | null = null;
  let bootstrapProgress: H5PatternProgress | null = null;
  let bootstrapCommerceEnabled: boolean | null = null;

  try {
    const boot = await requestDomainJson<{
      commerce_enabled?: boolean;
      pattern_progress?: H5PatternProgress | null;
      safety_state?: {
        commerce_suppression?: CommerceSuppressionInfo;
      };
    }>("/api/home/bootstrap");
    if (typeof boot?.commerce_enabled === "boolean") {
      bootstrapCommerceEnabled = boot.commerce_enabled;
    }
    if (boot?.pattern_progress && typeof boot.pattern_progress.record_count === "number") {
      bootstrapProgress = boot.pattern_progress;
    }
    if (boot?.safety_state?.commerce_suppression) {
      bootstrapSuppression = boot.safety_state.commerce_suppression;
    }
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 401) {
      return {
        enabled: false,
        items: [],
        commerce_suppression: { suppressed: false },
        pattern_progress: null,
        requires_login: true,
      };
    }
    // Bootstrap transient error falls through cleanly to SKU probe below
  }

  if (bootstrapSuppression?.suppressed) {
    return {
      enabled: Boolean(bootstrapCommerceEnabled),
      items: [],
      commerce_suppression: bootstrapSuppression,
      pattern_progress: bootstrapProgress,
      offline_fallback: false,
    };
  }

  if (bootstrapCommerceEnabled === false) {
    return {
      enabled: false,
      items: [],
      commerce_suppression: bootstrapSuppression || { suppressed: false },
      pattern_progress: bootstrapProgress,
      offline_fallback: false,
    };
  }

  try {
    const data = await requestDomainJson<{
      enabled?: boolean;
      items?: H5SkuItem[];
      commerce_suppression?: CommerceSuppressionInfo;
    }>("/api/commerce/skus?platform=h5");
    return {
      enabled: Boolean(data?.enabled),
      items: Array.isArray(data?.items) ? data.items : [],
      commerce_suppression: data?.commerce_suppression || bootstrapSuppression || { suppressed: false },
      pattern_progress: bootstrapProgress,
      offline_fallback: false,
    };
  } catch (error) {
    if (error instanceof DomainApiError && error.status === 401) {
      return {
        enabled: false,
        items: [],
        commerce_suppression: { suppressed: false },
        pattern_progress: bootstrapProgress,
        requires_login: true,
      };
    }
    return {
      enabled: false,
      items: [],
      commerce_suppression: bootstrapSuppression || { suppressed: false },
      pattern_progress: bootstrapProgress,
      offline_fallback: true,
    };
  }
}

export async function createH5Order(
  skuId: string,
  idempotencyKey?: string,
): Promise<H5OrderCreateResult> {
  const key = idempotencyKey || createIdempotencyKey("h5-order");
  return requestDomainJson<H5OrderCreateResult>("/api/commerce/orders", {
    method: "POST",
    idempotencyKey: key,
    body: {
      sku_id: skuId,
      platform: "h5",
      payment_channel: "wechat_jsapi",
      idempotency_key: key,
    },
    fallbackMessage: "订单创建暂时未能完成，请稍后重试。",
  });
}

export function isSkuPurchasable(sku: H5SkuItem): boolean {
  return Boolean(sku.on_sale === true && typeof sku.price_fen === "number" && sku.price_fen > 0);
}

export function formatYuan(priceFen: number): string {
  const yuan = priceFen / 100;
  return Number.isInteger(yuan) ? `¥${yuan}` : `¥${yuan.toFixed(2)}`;
}

export interface HomePeerClusterCount {
  cluster_id: string;
  scene: string;
  n: number | null;
  resonance_count: number | null;
  status: "available" | "insufficient_data";
}

export async function fetchHomePeerCounts(): Promise<Record<string, HomePeerClusterCount>> {
  try {
    const data = await requestDomainJson<{
      peer_counts?: {
        clusters?: HomePeerClusterCount[];
      };
    }>("/api/home/bootstrap");
    const clusters = data?.peer_counts?.clusters;
    if (!Array.isArray(clusters)) return {};
    const mapped: Record<string, HomePeerClusterCount> = {};
    for (const item of clusters) {
      if (item && typeof item.cluster_id === "string") {
        mapped[item.cluster_id] = item;
      }
    }
    return mapped;
  } catch {
    return {};
  }
}
