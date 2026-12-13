// Author: Antigravity | Date: 2026-12-13 | Tool created by Antigravity
// 关系探索与关系成长仪表盘 Web 领域客户端：对接 public_2c 与 internal_admin 均已放开的本人关系探索接口。
import { createIdempotencyKey, requestDomainJson } from "./httpClient";

export interface RelationshipCurvePoint {
  round: number;
  value: number;
  created_at?: string;
}

export interface RelationshipTimelineItem {
  id: string;
  type: string;
  title: string;
  created_at?: string;
  summary?: string;
  risk_level?: string;
}

export interface RelationshipGrowthReport {
  change_summary?: string;
  important_events?: RelationshipTimelineItem[];
  self_narratives?: Array<{
    entry_type: string;
    created_at?: string;
    content?: Record<string, unknown>;
  }>;
  researcher_confirmations?: Array<{ id: string; title: string; created_at?: string }>;
  therapeutic_discussion_clues?: Array<{
    id: string;
    question: string;
    feedback_version?: number;
    created_at?: string;
  }>;
  therapeutic_action_clues?: Array<{
    id: string;
    action_text: string;
    status?: string;
    created_at?: string;
  }>;
  next_step?: string;
  four_layer_profile?: {
    basic?: Record<string, unknown>;
    tension?: { clues?: string[] };
    mechanism?: { hypotheses?: string[] };
    dynamic?: { rounds_count?: number; changes?: Array<{ dimension: string; from: number; to: number; change: number }> };
  };
  boundary_notice?: string;
}

export interface RelationshipGrowthData {
  user_id: string;
  latest_enrollment_id: string | null;
  can_record: boolean;
  curves: Record<string, RelationshipCurvePoint[]>;
  timeline: RelationshipTimelineItem[];
  growth_report: RelationshipGrowthReport;
}

export interface RelationshipEnrollmentItem {
  id: string;
  status?: string;
  created_at?: string;
  profile?: {
    profile_name?: string;
    display_name?: string;
  };
}

export interface RelationshipAssessmentProfilePosition {
  position?: {
    can_use_interpretation?: boolean;
    display_name?: string;
    profile_name?: string;
  };
  explanation?: string;
  strength_note?: string;
  small_step?: string;
  suggested_assessment_questions?: string[];
  boundary_notice?: string;
}

export function getRelationshipGrowth(): Promise<RelationshipGrowthData> {
  return requestDomainJson<RelationshipGrowthData>("/api/relationship-pilot/growth", {
    fallbackMessage: "暂时未能读取关系成长仪表盘，请稍后刷新。",
  });
}

export function listRelationshipEnrollments(): Promise<{ items: RelationshipEnrollmentItem[] }> {
  return requestDomainJson<{ items: RelationshipEnrollmentItem[] }>("/api/relationship-pilot/enrollments", {
    fallbackMessage: "暂时未能读取关系探索档案。",
  });
}

export function createRelationshipEnrollment(payload: {
  research_consent: boolean;
  consent_version?: string;
}): Promise<RelationshipEnrollmentItem> {
  return requestDomainJson<RelationshipEnrollmentItem>("/api/relationship-pilot/enrollments", {
    method: "POST",
    body: {
      research_consent: payload.research_consent,
      ...(payload.consent_version ? { consent_version: payload.consent_version } : {}),
    },
    fallbackMessage: "开启关系探索档案暂时未完成，请先确认已完成所需量表。",
  });
}

export function createRelationshipLongitudinalEntry(
  enrollmentId: string,
  payload:
    | {
        entry_type: "weekly_supplement";
        measures: {
          active_social_count: number;
          authentic_expression_count: number;
          setback_coping: string;
          approach_willingness: number;
          worry_intensity: number;
        };
        narratives?: { note?: string };
      }
    | {
        entry_type: "key_event";
        narratives: { event_summary: string; feeling?: string };
      },
  idempotencyKey = createIdempotencyKey("rel-long"),
): Promise<Record<string, unknown>> {
  return requestDomainJson<Record<string, unknown>>(
    `/api/relationship-pilot/enrollments/${encodeURIComponent(enrollmentId)}/longitudinal`,
    {
      method: "POST",
      body: payload,
      idempotencyKey,
      fallbackMessage: "保存关系补充记录暂时未完成，请稍后重试。",
    },
  );
}

export function getAssessmentProfilePosition(resultId: string): Promise<RelationshipAssessmentProfilePosition> {
  return requestDomainJson<RelationshipAssessmentProfilePosition>(
    `/api/assessment-results/${encodeURIComponent(resultId)}/profile-position`,
    {
      fallbackMessage: "暂时未能读取阶段性画像位置。",
    },
  );
}
