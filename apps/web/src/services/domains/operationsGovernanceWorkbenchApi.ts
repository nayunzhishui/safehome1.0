// Author: Antigravity | Date: 2026-12-14 | Tool created by Antigravity
import type {
  ID,
  ISODateTime,
  OperationsCapability,
  OperationsCapabilityRegistry,
  OperationsMonitoringSnapshot,
  OperationsPackageReview,
  OperationsReplayRun,
} from "../../../../../shared/types/api";
import { requestDomainJson } from "./httpClient";

export type OperationsIncidentType =
  | "unauthorized_access"
  | "data_leak"
  | "severe_adverse_event"
  | "ai_safety_failure"
  | "psychological_content_misdelivery"
  | "cross_object_disclosure"
  | "deletion_failure"
  | "high_risk_feedback_error"
  | "external_message_misdelivery";

export type OperationsRiskLevel = "low" | "medium" | "high";
export type OperationsTargetEnvironment = "local_synthetic" | "production_candidate";
export type OperationsMonitorEnvironment =
  | "local_synthetic"
  | "test_cloud"
  | "production_observation";
export type OperationsApprovalDomain = "research" | "psychology" | "security";
export type OperationsPackageStateAction = "pause" | "resume" | "retire";
export type OperationsNotificationAction = "dispatch" | "fail";

export interface OperationsRuntimeImpact {
  scope: string;
  cross_module_enforcement_verified: boolean;
}

export interface OperationsAssetCard {
  id: string;
  card_type: "dataset" | "rule" | "model";
  current_status: string;
  source?: { url?: string; version?: string; population?: string; context?: string };
  license?: { name?: string; rights_status?: string };
  bias?: string[];
  failure_modes?: string[];
  out_of_domain?: string[];
  admission_criteria?: string[];
  disable_criteria?: string[];
}

export interface OperationsPackageApprovalSummary {
  id: ID;
  package_id?: ID;
  stage?: "review" | "approval";
  domain: string;
  decision: string;
  reviewer_id?: ID;
  reviewer_role: string;
  evidence_ref?: string;
  note?: string | null;
  created_at: ISODateTime;
}

export interface OperationsReplayRunSummary {
  id: ID;
  package_id: ID;
  suite_version: string;
  metrics?: {
    total?: number;
    passed?: number;
    failed?: number;
    high_severity_regressions?: number;
    behavior_diff_count?: number;
    wording_diff_count?: number;
  };
  snapshot_hash: string;
  status: string;
  high_severity_regressions: number;
  wording_diff_count: number;
  contains_real_data?: boolean;
  created_at: ISODateTime;
}

export interface OperationsGovernancePackage {
  id: ID;
  package_version: string;
  previous_package_id?: ID | null;
  risk_level: OperationsRiskLevel;
  target_environment: OperationsTargetEnvironment;
  capability_ids: string[];
  manifest_hash: string;
  artifact_count: number;
  status: string;
  proposed_by: ID;
  submitted_at?: ISODateTime | null;
  released_by?: ID | null;
  released_at?: ISODateTime | null;
  paused_by?: ID | null;
  paused_at?: ISODateTime | null;
  pause_reason_code?: string | null;
  retired_by?: ID | null;
  retired_at?: ISODateTime | null;
  created_at?: ISODateTime;
  updated_at?: ISODateTime;
  production_release_approved: boolean;
  reviews?: OperationsPackageReview[];
  approvals?: OperationsPackageApprovalSummary[];
  replay_runs?: OperationsReplayRunSummary[];
  runtime_impact?: OperationsRuntimeImpact;
}

export interface OperationsRuntimeControlRecord {
  capability_id: string;
  active_package_id?: ID | null;
  previous_package_id?: ID | null;
  state: string;
  version: number;
  reason_code?: string | null;
  changed_by?: ID | null;
  changed_at?: ISODateTime | null;
  production_release_approved?: boolean;
}

export interface OperationsGovernanceIncidentNotification {
  id: ID;
  incident_id?: ID;
  recipient_role: string;
  status: "queued" | "retry_queued" | "dispatched" | string;
  attempt_count: number;
  last_error_code?: string | null;
  dispatched_by?: ID | null;
  dispatched_at?: ISODateTime | null;
  next_attempt_at?: ISODateTime | null;
  created_at: ISODateTime;
  updated_at?: ISODateTime;
}

export interface OperationsGovernanceIncident {
  id: ID;
  capability_id: string;
  package_id?: ID | null;
  incident_type: OperationsIncidentType | string;
  severity: "high" | "critical";
  status: string;
  summary_code: string;
  evidence_refs?: string[];
  evidence_hold_hash: string;
  capability_disabled: boolean;
  notification_required?: boolean;
  notifications: OperationsGovernanceIncidentNotification[];
  postmortem?: Record<string, unknown>;
  postmortem_by?: ID | null;
  postmortem_at?: ISODateTime | null;
  reported_by?: ID | null;
  reported_at: ISODateTime;
  updated_at?: ISODateTime;
  runtime_impact?: OperationsRuntimeImpact;
}

export interface OperationsGovernanceWorkbenchData {
  runtime_impact?: OperationsRuntimeImpact;
  registry: OperationsCapabilityRegistry;
  asset_cards: { cards: OperationsAssetCard[] };
  packages: OperationsGovernancePackage[];
  runtime_controls: OperationsRuntimeControlRecord[];
  monitor_snapshots: OperationsMonitoringSnapshot[];
  incidents: OperationsGovernanceIncident[];
  evidence_packages: Array<Record<string, unknown>>;
  production_release_approved: boolean;
}

export interface CreateOperationsPackageInput {
  package_version: string;
  risk_level: OperationsRiskLevel;
  target_environment: OperationsTargetEnvironment;
  previous_package_id?: string;
}

export interface ReviewOperationsPackageInput {
  decision: "recommended" | "changes_requested";
  evidence_ref: string;
  note?: string;
}

export interface ApproveOperationsPackageInput {
  domain: OperationsApprovalDomain;
  decision: "approved" | "rejected";
  evidence_ref: string;
  note?: string;
}

export interface ReleaseOperationsPackageInput {
  confirmation?: string;
}

export interface CreateMonitorSnapshotInput {
  environment?: OperationsMonitorEnvironment;
  window_days?: number;
}

export interface ReportOperationsIncidentInput {
  capability_id: string;
  incident_type: OperationsIncidentType;
  severity: "high" | "critical";
  summary_code: string;
  evidence_refs: string[];
  package_id?: string;
}

export interface RecordOperationsPostmortemInput {
  root_cause_code: string;
  corrective_actions: string[];
  evidence_refs?: string[];
}

export type { OperationsCapability, OperationsReplayRun };

const BASE_PATH = "/api/operations-governance";

export const operationsGovernanceWorkbenchApi = {
  getWorkbench(
    options: { signal?: AbortSignal } = {},
  ): Promise<OperationsGovernanceWorkbenchData> {
    return requestDomainJson<OperationsGovernanceWorkbenchData>(`${BASE_PATH}/workbench`, {
      signal: options.signal,
      fallbackMessage: "运营治理工作台数据读取失败，请确认当前账号权限与环境配置。",
    });
  },

  getPackageDetail(
    packageId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<OperationsGovernancePackage> {
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}`,
      {
        signal: options.signal,
        fallbackMessage: "发布包详情读取失败，请稍后重试。",
      },
    );
  },

  createPackage(input: CreateOperationsPackageInput): Promise<OperationsGovernancePackage> {
    const body: Record<string, unknown> = {
      package_version: input.package_version.trim(),
      risk_level: input.risk_level,
      target_environment: input.target_environment,
    };
    if (input.previous_package_id?.trim()) {
      body.previous_package_id = input.previous_package_id.trim();
    }
    return requestDomainJson<OperationsGovernancePackage>(`${BASE_PATH}/packages`, {
      method: "POST",
      body,
      fallbackMessage: "创建不可变发布包失败，请检查版本号与参数。",
    });
  },

  runReplay(packageId: string): Promise<OperationsReplayRunSummary> {
    return requestDomainJson<OperationsReplayRunSummary>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/replay`,
      {
        method: "POST",
        fallbackMessage: "固定基准回放执行失败，请检查制品完整性或稍后重试。",
      },
    );
  },

  submitPackage(packageId: string): Promise<OperationsGovernancePackage> {
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/submit`,
      {
        method: "POST",
        fallbackMessage: "发布包提交审核失败，请确认已完成有效基线回放。",
      },
    );
  },

  reviewPackage(
    packageId: string,
    input: ReviewOperationsPackageInput,
  ): Promise<OperationsGovernancePackage> {
    const body: Record<string, unknown> = {
      decision: input.decision,
      evidence_ref: input.evidence_ref.trim().slice(0, 191),
    };
    if (input.note?.trim()) {
      body.note = input.note.trim().slice(0, 1000);
    }
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/reviews`,
      {
        method: "POST",
        body,
        fallbackMessage: "登记独立审核意见失败，请核对分离规则与证据编号。",
      },
    );
  },

  approvePackage(
    packageId: string,
    input: ApproveOperationsPackageInput,
  ): Promise<OperationsGovernancePackage> {
    const body: Record<string, unknown> = {
      domain: input.domain,
      decision: input.decision,
      evidence_ref: input.evidence_ref.trim().slice(0, 191),
    };
    if (input.note?.trim()) {
      body.note = input.note.trim().slice(0, 1000);
    }
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/approvals`,
      {
        method: "POST",
        body,
        fallbackMessage: "登记领域批准结论失败，请核对角色权限与独立审核状态。",
      },
    );
  },

  releasePackage(
    packageId: string,
    input: ReleaseOperationsPackageInput = {},
  ): Promise<OperationsGovernancePackage> {
    const body: Record<string, unknown> = {};
    if (input.confirmation) {
      body.confirmation = input.confirmation;
    }
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/release`,
      {
        method: "POST",
        body,
        fallbackMessage: "发布包切换失败，请核对发布门禁与运行开关状态。",
      },
    );
  },

  changePackageState(
    packageId: string,
    action: OperationsPackageStateAction,
    reasonCode: string,
  ): Promise<OperationsGovernancePackage> {
    return requestDomainJson<OperationsGovernancePackage>(
      `${BASE_PATH}/packages/${encodeURIComponent(packageId)}/${action}`,
      {
        method: "POST",
        body: { reason_code: reasonCode.trim() },
        fallbackMessage: "发布包状态变更失败，请核对当前状态或重新加载。",
      },
    );
  },

  rollbackRuntime(
    targetPackageId: string,
    reasonCode: string,
  ): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>(`${BASE_PATH}/runtime/rollback`, {
      method: "POST",
      body: {
        target_package_id: targetPackageId,
        reason_code: reasonCode.trim(),
      },
      fallbackMessage: "运行态回滚失败，请检查目标包状态与事件停用标记。",
    });
  },

  createMonitorSnapshot(
    input: CreateMonitorSnapshotInput = {},
  ): Promise<OperationsMonitoringSnapshot> {
    const windowDays =
      typeof input.window_days === "number" && Number.isFinite(input.window_days)
        ? Math.max(1, Math.min(365, Math.trunc(input.window_days)))
        : 30;
    return requestDomainJson<OperationsMonitoringSnapshot>(
      `${BASE_PATH}/monitoring/snapshots`,
      {
        method: "POST",
        body: {
          environment: input.environment || "local_synthetic",
          window_days: windowDays,
        },
        fallbackMessage: "聚合运行监测快照采集失败，请稍后重试。",
      },
    );
  },

  reportIncident(
    input: ReportOperationsIncidentInput,
  ): Promise<OperationsGovernanceIncident> {
    const body: Record<string, unknown> = {
      capability_id: input.capability_id,
      incident_type: input.incident_type,
      severity: input.severity,
      summary_code: input.summary_code.trim(),
      evidence_refs: input.evidence_refs.map((item) => item.trim()).filter(Boolean),
    };
    if (input.package_id?.trim()) {
      body.package_id = input.package_id.trim();
    }
    return requestDomainJson<OperationsGovernanceIncident>(`${BASE_PATH}/incidents`, {
      method: "POST",
      body,
      fallbackMessage: "应急事件登记失败，请检查必填字段与证据引用。",
    });
  },

  recordPostmortem(
    incidentId: string,
    input: RecordOperationsPostmortemInput,
  ): Promise<OperationsGovernanceIncident> {
    return requestDomainJson<OperationsGovernanceIncident>(
      `${BASE_PATH}/incidents/${encodeURIComponent(incidentId)}/postmortem`,
      {
        method: "POST",
        body: {
          root_cause_code: input.root_cause_code.trim(),
          corrective_actions: input.corrective_actions.map((item) => item.trim()).filter(Boolean),
          evidence_refs: (input.evidence_refs || []).map((item) => item.trim()).filter(Boolean),
        },
        fallbackMessage: "事件复盘登记失败，请确认已填写根因代码与纠正措施。",
      },
    );
  },

  updateIncidentNotification(
    incidentId: string,
    notificationId: string,
    action: OperationsNotificationAction,
    errorCode?: string,
  ): Promise<OperationsGovernanceIncidentNotification> {
    const body: Record<string, unknown> =
      action === "fail" && errorCode?.trim() ? { error_code: errorCode.trim().slice(0, 120) } : {};
    return requestDomainJson<OperationsGovernanceIncidentNotification>(
      `${BASE_PATH}/incidents/${encodeURIComponent(incidentId)}/notifications/${encodeURIComponent(notificationId)}/${action}`,
      {
        method: "POST",
        body,
        fallbackMessage: "事件通知状态更新失败，请确认管理员权限。",
      },
    );
  },

  createEvidencePackage(): Promise<Record<string, unknown>> {
    return requestDomainJson<Record<string, unknown>>(`${BASE_PATH}/evidence-packages`, {
      method: "POST",
      fallbackMessage: "生成上线前核对归档包失败，请确认督导或管理员权限。",
    });
  },
};
