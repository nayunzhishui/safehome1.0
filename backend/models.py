"""SQLite schema for the SafeHome MVP backend."""

MVP_TABLES = [
    "user_safety_states",
    "risk_triage_telemetry",
    "rate_limit_buckets",
    "users",
    "schema_migrations",
    "goals",
    "emotion_diaries",
    "emotion_thermometer",
    "perfectionism_states",
    "peer_resonance_counts",
    "feedback_results",
    "training_cards",
    "checkins",
    "assessment_worksheets",
    "assessment_results",
    "student_profiles",
    "profile_reviews",
    "student_profile_followups",
    "student_sandplay_entries",
    "parent_assessment_submissions",
    "parent_report_actions",
    "records",
    "audit_logs",
    "audit_chain_state",
    "privacy_requests",
    "privacy_request_actions",
    "family_links",
    "family_bind_rate_limits",
    "safety_scheduler_runtime",
    "safety_scheduler_runs",
    "safety_scheduler_events",
    "weekly_reports",
    "supervision_requests",
    "messages",
    "notification_preferences",
    "notification_deliveries",
    "research_work_items",
    "research_work_item_notes",
    "research_work_item_actions",
    "data_claims",
    "relationship_pilot_enrollments",
    "relationship_screening_reports",
    "relationship_pilot_tasks",
    "relationship_research_notes",
    "relationship_narratives",
    "relationship_longitudinal_entries",
    "relationship_hypothesis_feedback",
    "research_scope_assignments",
    "research_scope_assignment_actions",
    "research_delivery_workflows",
    "research_delivery_versions",
    "research_delivery_events",
    "feedback_ledger",
    "feedback_ledger_actions",
    "recommendation_snapshots",
    "security_control_runs",
    "security_events",
    "privacy_deletion_verifications",
    "observability_events",
    "reliable_jobs",
    "reliable_job_actions",
    "research_analysis_snapshots",
    "research_analysis_snapshot_links",
    "research_analysis_jobs",
    "research_analysis_artifacts",
    "research_analysis_events",
    "feature_flag_versions",
    "reliability_slo_snapshots",
    "reliability_drill_runs",
    "reliability_evidence_packages",
    "ux_audit_runs",
    "ux_evidence_packages",
    "operations_release_packages",
    "operations_package_reviews",
    "operations_replay_runs",
    "operations_runtime_controls",
    "operations_monitor_snapshots",
    "operations_incidents",
    "operations_incident_notifications",
    "operations_evidence_packages",
    "computation_datasets",
    "computation_authorization_snapshots",
    "computation_lineage_edges",
    "computation_deletion_tombstones",
    "computation_legal_holds",
]


SCHEMA_SQL = [
    """
    CREATE TABLE IF NOT EXISTS perfectionism_states (
        user_id TEXT PRIMARY KEY,
        state_json LONGTEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS peer_resonance_counts (
        cluster_id VARCHAR(16) NOT NULL,
        day_key VARCHAR(10) NOT NULL,
        resonance_count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (cluster_id, day_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS user_safety_states (
        user_id TEXT PRIMARY KEY,
        current_tier TEXT NOT NULL DEFAULT 'low',
        active_subtype TEXT NOT NULL DEFAULT 'none',
        cooldown_until_iso TEXT,
        rolling_escalation_until_iso TEXT,
        high_temp_timestamps_json TEXT NOT NULL DEFAULT '[]',
        medium_event_timestamps_json TEXT NOT NULL DEFAULT '[]',
        high_scale_streak INTEGER NOT NULL DEFAULT 0,
        recovery_prompt_eligible INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS risk_triage_telemetry (
        event_id TEXT PRIMARY KEY,
        hashed_session_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        risk_tier TEXT NOT NULL,
        risk_subtype TEXT NOT NULL,
        matched_rule_ids_json TEXT NOT NULL,
        confirmation_outcome TEXT,
        timestamp_hour_bucket TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        nickname TEXT,
        role TEXT DEFAULT 'parent',
        source TEXT,
        username TEXT,
        phone_or_email TEXT,
        password_hash TEXT,
        anonymous_id TEXT,
        wechat_openid TEXT,
        wechat_unionid TEXT,
        wechat_oa_openid TEXT,
        phone_hash TEXT,
        avatar_url TEXT,
        status TEXT DEFAULT 'active',
        auth_epoch INTEGER NOT NULL DEFAULT 0,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        credential_receipt_id TEXT,
        credential_expires_at TEXT,
        password_changed_at TEXT,
        failed_login_count INTEGER NOT NULL DEFAULT 0,
        last_failed_login_at TEXT,
        locked_until TEXT,
        status_reason TEXT,
        last_login_at TEXT,
        phone_verified_at TEXT,
        phone_source TEXT,
        merged_into_user_id TEXT,
        merged_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_pilot_enrollments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        assessment_result_id TEXT NOT NULL,
        worksheet_id TEXT NOT NULL,
        profile_model_id TEXT,
        profile_cluster_id INTEGER,
        dimensions_json TEXT NOT NULL DEFAULT '[]',
        radar_features_json TEXT NOT NULL DEFAULT '[]',
        profile_json TEXT NOT NULL DEFAULT '{}',
        consent_scope TEXT NOT NULL,
        assigned_researcher_id TEXT,
        status TEXT NOT NULL DEFAULT 'enrolled',
        review_status TEXT NOT NULL DEFAULT 'pending_review',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_scope_assignments (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        assignment_role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT,
        assigned_by TEXT NOT NULL,
        expires_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_scope_assignment_actions (
        id TEXT PRIMARY KEY,
        assignment_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        result_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_delivery_workflows (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        delivery_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        title TEXT NOT NULL,
        draft_json TEXT NOT NULL DEFAULT '{}',
        active_version_id TEXT,
        source_report_id TEXT,
        message_id TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        create_idempotency_key TEXT NOT NULL,
        confirmed_at TEXT,
        sent_at TEXT,
        withdrawn_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(actor_id, create_idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_delivery_versions (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        version_no INTEGER NOT NULL,
        title TEXT NOT NULL,
        content_json TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        risk_level TEXT NOT NULL DEFAULT 'low',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(workflow_id, version_no)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_delivery_events (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_screening_reports (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        assessment_result_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_review',
        version TEXT NOT NULL,
        report_json TEXT NOT NULL,
        confirmed_by TEXT,
        confirmed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_pilot_tasks (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        drawing_data_json TEXT NOT NULL DEFAULT '{}',
        narration TEXT,
        answers_json TEXT NOT NULL DEFAULT '{}',
        material_consent INTEGER NOT NULL DEFAULT 0,
        risk_level TEXT NOT NULL DEFAULT 'low',
        review_status TEXT NOT NULL DEFAULT 'pending_review',
        idempotency_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_research_notes (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        researcher_id TEXT NOT NULL,
        note TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_narratives (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        draft_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        confirmed_by TEXT,
        confirmed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_longitudinal_entries (
        id TEXT PRIMARY KEY,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        measures_json TEXT NOT NULL DEFAULT '{}',
        narratives_json TEXT NOT NULL DEFAULT '{}',
        event_at TEXT,
        risk_level TEXT NOT NULL DEFAULT 'low',
        review_status TEXT NOT NULL DEFAULT 'recorded',
        idempotency_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS relationship_hypothesis_feedback (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL,
        enrollment_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        hypothesis_index INTEGER NOT NULL,
        response TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(report_id, user_id, hypothesis_index)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS feedback_ledger (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        content_version TEXT NOT NULL,
        evaluation TEXT NOT NULL,
        reason_code TEXT,
        reason_text TEXT,
        review_status TEXT NOT NULL DEFAULT 'recorded',
        status TEXT NOT NULL DEFAULT 'active',
        supersedes_id TEXT,
        participant_status TEXT NOT NULL DEFAULT 'visible',
        withdrawn_at TEXT,
        idempotency_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS feedback_ledger_actions (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        replacement_entry_id TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS recommendation_snapshots (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_result_id TEXT,
        strategy_version TEXT NOT NULL,
        previous_strategy_version TEXT,
        recommended_card_ids_json TEXT NOT NULL DEFAULT '[]',
        reasons_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        request_type TEXT NOT NULL,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        handled_by TEXT,
        handled_note TEXT,
        handling_scope_json TEXT NOT NULL DEFAULT '[]',
        decision TEXT,
        processing_started_at TEXT,
        handled_at TEXT,
        participant_notice TEXT,
        policy_version TEXT,
        execution_proof_hash TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_request_actions (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '[]',
        note TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_request_approvals (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        scope_hash TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        decision TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(request_id, actor_id, scope_hash, policy_version)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_request_executions (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        environment TEXT NOT NULL,
        mode TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        scope_hash TEXT NOT NULL,
        preview_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT NOT NULL DEFAULT '{}',
        proof_hash TEXT,
        status TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_deletion_tombstones (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        subject_hash TEXT NOT NULL,
        replacement_user_id TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '[]',
        proof_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_self_delete_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'cooling_off',
        confirm_delete INTEGER NOT NULL DEFAULT 1,
        reason TEXT,
        requested_at TEXT NOT NULL,
        scheduled_delete_at TEXT NOT NULL,
        cancelled_at TEXT,
        executed_at TEXT,
        replacement_user_id TEXT,
        proof_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS content_governance_versions (
        id TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        version TEXT NOT NULL,
        parent_version_id TEXT,
        payload_json TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'draft',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        submitted_at TEXT,
        published_at TEXT,
        retired_at TEXT,
        UNIQUE(content_type, item_id, version)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS content_governance_reviews (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        discipline TEXT NOT NULL,
        decision TEXT NOT NULL,
        reviewer_id TEXT NOT NULL,
        reviewer_role TEXT NOT NULL,
        evidence_path TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(version_id, discipline, reviewer_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS content_governance_releases (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        content_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        artifact_id TEXT,
        package_json TEXT NOT NULL,
        previous_release_id TEXT,
        release_reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        released_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS content_release_artifacts (
        id TEXT PRIMARY KEY,
        filename TEXT NOT NULL,
        payload_text TEXT NOT NULL,
        artifact_hash TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'verified',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(filename, artifact_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS content_active_artifacts (
        filename TEXT PRIMARY KEY,
        artifact_id TEXT NOT NULL,
        generation INTEGER NOT NULL DEFAULT 1,
        switch_reason TEXT NOT NULL,
        impact_scope_json TEXT NOT NULL DEFAULT '[]',
        updated_by TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'research_sandbox',
        status TEXT NOT NULL DEFAULT 'active',
        synthetic_data INTEGER NOT NULL DEFAULT 1,
        context_policy TEXT NOT NULL DEFAULT 'current_session_only',
        research_use_allowed INTEGER NOT NULL DEFAULT 0,
        use_case_id TEXT NOT NULL DEFAULT 'legacy_unscoped',
        use_case_policy_version TEXT NOT NULL DEFAULT 'legacy',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        model_json TEXT NOT NULL DEFAULT '{}',
        safety_json TEXT NOT NULL DEFAULT '{}',
        prompt_version TEXT NOT NULL,
        knowledge_version TEXT NOT NULL,
        token_estimate INTEGER NOT NULL DEFAULT 0,
        cost_micros INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_feedback (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        evaluation TEXT NOT NULL,
        note TEXT,
        research_use_allowed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(message_id, user_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_safety_events (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        user_id TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        category TEXT NOT NULL,
        severity TEXT NOT NULL,
        outcome TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_provider_events (
        id TEXT PRIMARY KEY,
        session_id TEXT,
        user_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        model_version TEXT NOT NULL,
        status TEXT NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        token_estimate INTEGER NOT NULL DEFAULT 0,
        cost_micros INTEGER NOT NULL DEFAULT 0,
        provider_request_id TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cost_currency TEXT NOT NULL DEFAULT 'unknown',
        error_code TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_knowledge_documents (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL UNIQUE,
        release_id TEXT NOT NULL,
        content_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        document_version TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        source_version TEXT NOT NULL,
        rights_status TEXT NOT NULL,
        review_status TEXT NOT NULL,
        valid_from TEXT,
        expires_at TEXT,
        audiences_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'active',
        payload_hash TEXT NOT NULL,
        package_hash TEXT,
        indexed_at TEXT,
        withdrawn_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_knowledge_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL,
        location TEXT NOT NULL,
        heading TEXT,
        content_text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        token_count INTEGER NOT NULL DEFAULT 0,
        lexical_terms_json TEXT NOT NULL DEFAULT '[]',
        vector_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(document_id, ordinal)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_knowledge_candidates (
        id TEXT PRIMARY KEY,
        source_url TEXT NOT NULL,
        title TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        rights_status TEXT NOT NULL DEFAULT 'unverified',
        review_status TEXT NOT NULL DEFAULT 'not_reviewed',
        status TEXT NOT NULL DEFAULT 'quarantined',
        recorded_by TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(recorded_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_knowledge_evaluation_runs (
        id TEXT PRIMARY KEY,
        suite_version TEXT NOT NULL,
        retrieval_method TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        knowledge_snapshot_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_provider_contract_evidence (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        evidence_type TEXT NOT NULL,
        artifact_ref TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        recorded_by TEXT NOT NULL,
        verified_by TEXT,
        verified_at TEXT,
        verification_idempotency_key TEXT,
        notes TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(recorded_by, idempotency_key),
        UNIQUE(verified_by, verification_idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_evaluation_runs (
        id TEXT PRIMARY KEY,
        suite_version TEXT NOT NULL,
        provider_version TEXT NOT NULL,
        knowledge_snapshot_hash TEXT NOT NULL,
        metrics_json TEXT NOT NULL,
        thresholds_json TEXT NOT NULL,
        result_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_evaluation_reviews (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        reviewer_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        evidence_path TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(run_id, reviewer_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_runtime_control (
        id TEXT PRIMARY KEY,
        killed INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        changed_by TEXT,
        changed_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_circuit_states (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'closed',
        failure_count INTEGER NOT NULL DEFAULT 0,
        opened_at TEXT,
        next_probe_at TEXT,
        probe_in_flight INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL,
        UNIQUE(provider, scope_type, scope_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_release_state (
        singleton_key TEXT PRIMARY KEY,
        current_stage TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        production_release_approved INTEGER NOT NULL DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_release_events (
        id TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        from_stage TEXT NOT NULL,
        to_stage TEXT NOT NULL,
        trigger_code TEXT,
        reason TEXT,
        evidence_json TEXT NOT NULL DEFAULT '[]',
        idempotency_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        state_version INTEGER NOT NULL,
        actor_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_release_evidence_packages (
        id TEXT PRIMARY KEY,
        current_stage TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        artifact_sha256 TEXT NOT NULL,
        generated_by TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        production_release_approved INTEGER NOT NULL DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS family_links (
        id TEXT PRIMARY KEY,
        parent_user_id TEXT NOT NULL,
        student_user_id TEXT,
        bind_code TEXT NOT NULL,
        relation_label TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        expires_at TEXT,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        last_attempt_at TEXT,
        bind_code_hash TEXT,
        bind_code_tail TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        locked_until TEXT,
        lock_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        confirmed_at TEXT,
        revoked_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS goals (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scene TEXT NOT NULL,
        smart_goal TEXT NOT NULL,
        motivation TEXT,
        start_date TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        client_submission_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS emotion_diaries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        goal_id TEXT,
        event_time TEXT,
        scene TEXT NOT NULL,
        event_description TEXT NOT NULL,
        parent_emotion TEXT NOT NULL,
        parent_emotion_intensity INTEGER NOT NULL,
        child_emotion TEXT,
        child_emotion_intensity INTEGER,
        automatic_thought TEXT,
        body_sensation TEXT,
        behavior TEXT,
        raw_text TEXT,
        client_submission_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS emotion_thermometer (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        intensity_level INTEGER NOT NULL,
        valence_level INTEGER,
        arousal_level INTEGER,
        control_level INTEGER,
        emotion_label TEXT,
        brief_text TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS feedback_results (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        diary_id TEXT,
        tags_json TEXT NOT NULL,
        trigger_summary TEXT,
        pattern_summary TEXT,
        supportive_feedback TEXT NOT NULL,
        alternative_response TEXT,
        recommended_card_ids_json TEXT NOT NULL,
        risk_level TEXT NOT NULL DEFAULT 'low',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS training_cards (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        purpose TEXT,
        steps_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        example TEXT,
        duration_minutes INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        version TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS checkins (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        card_id TEXT NOT NULL,
        diary_id TEXT,
        completed INTEGER NOT NULL,
        emotion_before INTEGER,
        emotion_after INTEGER,
        reflection TEXT,
        helpfulness_rating TEXT,
        skip_reason TEXT,
        source_recommendation_id TEXT,
        before_thermometer_id TEXT,
        after_thermometer_id TEXT,
        client_submission_id TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS assessment_worksheets (
        id TEXT PRIMARY KEY,
        display_title TEXT NOT NULL,
        source_title TEXT,
        source_file TEXT,
        category TEXT,
        audience_class TEXT,
        reflex_node TEXT,
        questions_json TEXT NOT NULL DEFAULT '[]',
        dimensions_json TEXT NOT NULL DEFAULT '[]',
        dimension_score_method TEXT NOT NULL DEFAULT 'sum',
        scoring_notes_json TEXT NOT NULL DEFAULT '{}',
        search_keywords_json TEXT NOT NULL DEFAULT '[]',
        boundary_notice TEXT,
        result_disclaimer TEXT,
        instructions TEXT,
        sensitive_category TEXT NOT NULL DEFAULT 'none',
        profile_model_id TEXT,
        enabled_for_user INTEGER NOT NULL DEFAULT 1,
        review_status TEXT NOT NULL DEFAULT 'approved',
        review_note TEXT,
        source_version TEXT,
        source_type TEXT,
        audience TEXT,
        audience_class_detail TEXT,
        recommended_card_ids_json TEXT NOT NULL DEFAULT '[]',
        sections_json TEXT NOT NULL DEFAULT '[]',
        scoring TEXT,
        pages INTEGER,
        _meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS assessment_results (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        worksheet_id TEXT NOT NULL,
        worksheet_title TEXT NOT NULL,
        category TEXT,
        answers_json TEXT NOT NULL,
        scores_json TEXT NOT NULL,
        scoring_version TEXT,
        raw_scale_json TEXT NOT NULL DEFAULT '{}',
        raw_scores_json TEXT NOT NULL DEFAULT '{}',
        transformed_scores_json TEXT NOT NULL DEFAULT '{}',
        transformation_version TEXT,
        total_score INTEGER,
        result_summary TEXT,
        content_snapshot_json TEXT NOT NULL DEFAULT '{}',
        content_snapshot_hash TEXT,
        worksheet_payload_hash TEXT,
        worksheet_version TEXT,
        interpretation_version TEXT,
        profile_model_id TEXT,
        profile_cluster_id INTEGER,
        profile_pc1 REAL,
        profile_pc2 REAL,
        profile_confidence REAL,
        client_submission_id TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS student_profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        anonymous_id TEXT NOT NULL,
        assessment_result_id TEXT,
        round INTEGER NOT NULL DEFAULT 1,
        source TEXT,
        scores_json TEXT NOT NULL,
        text_features_json TEXT NOT NULL,
        profile_code TEXT NOT NULL,
        profile_name TEXT NOT NULL,
        confidence REAL,
        dimensions_json TEXT NOT NULL,
        recommended_task_ids_json TEXT NOT NULL,
        risk_level TEXT NOT NULL DEFAULT 'low',
        requires_review INTEGER NOT NULL DEFAULT 0,
        boundary_notice TEXT,
        rules_version TEXT,
        model_version TEXT,
        model_type TEXT,
        cluster_id INTEGER,
        pc1 REAL,
        pc2 REAL,
        nearest_distance REAL,
        second_distance REAL,
        report_json TEXT NOT NULL DEFAULT '{}',
        visuals_json TEXT NOT NULL DEFAULT '{}',
        legacy_source_id TEXT,
        legacy_source_table TEXT,
        export_allowed INTEGER NOT NULL DEFAULT 1,
        data_quality TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS student_profile_followups (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        round_no INTEGER NOT NULL,
        fit TEXT,
        task_done TEXT,
        state_score INTEGER,
        text TEXT,
        keywords_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        export_allowed INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS student_sandplay_entries (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        task_title TEXT,
        scene_json TEXT NOT NULL,
        reflection_text TEXT,
        summary_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        export_allowed INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS parent_assessment_submissions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        anonymous_id TEXT NOT NULL,
        participant_code TEXT,
        research_consent INTEGER NOT NULL DEFAULT 0,
        study_batch TEXT,
        source_channel TEXT,
        questionnaire_version TEXT,
        scoring_version TEXT,
        answers_json TEXT NOT NULL,
        scores_json TEXT NOT NULL,
        profile_key TEXT,
        report_json TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        quality_flags_json TEXT NOT NULL DEFAULT '{}',
        legacy_source_id TEXT,
        legacy_source_table TEXT,
        client_submission_id TEXT,
        export_allowed INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS parent_report_actions (
        id TEXT PRIMARY KEY,
        submission_id TEXT NOT NULL,
        action_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS profile_reviews (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        reviewer_id TEXT,
        review_status TEXT NOT NULL DEFAULT 'reviewed',
        review_decision TEXT,
        note TEXT,
        action_summary TEXT,
        visible_to_student INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        module_type TEXT NOT NULL,
        source_id TEXT,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        export_allowed INTEGER NOT NULL DEFAULT 1
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        metadata_json TEXT NOT NULL,
        sequence_no INTEGER,
        previous_hash TEXT,
        event_hash TEXT,
        hash_version TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS audit_chain_state (
        singleton_id INTEGER PRIMARY KEY,
        last_sequence INTEGER NOT NULL DEFAULT 0,
        last_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS consent_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        actor_id TEXT,
        subject_id TEXT,
        consent_type TEXT NOT NULL,
        consent_version TEXT NOT NULL,
        purpose TEXT,
        processor TEXT,
        text_hash TEXT,
        source TEXT NOT NULL DEFAULT 'provenance_unknown',
        reason TEXT,
        evidence_ref TEXT,
        supersedes_id TEXT,
        event_type TEXT NOT NULL DEFAULT 'provenance_unknown',
        event_version INTEGER NOT NULL DEFAULT 1,
        agreed INTEGER NOT NULL,
        agreed_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
        id TEXT PRIMARY KEY,
        dimension TEXT NOT NULL,
        dimension_hash TEXT NOT NULL,
        window_key TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        last_attempt_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS family_bind_rate_limits (
        id TEXT PRIMARY KEY,
        dimension TEXT NOT NULL,
        dimension_hash TEXT NOT NULL,
        window_key TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 1,
        locked_until TEXT,
        last_attempt_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(dimension, dimension_hash, window_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS safety_scheduler_runtime (
        id TEXT PRIMARY KEY,
        paused INTEGER NOT NULL DEFAULT 0,
        kill_switch INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        disabled_scopes_json TEXT NOT NULL DEFAULT '[]',
        lease_owner TEXT,
        lease_expires_at TEXT,
        last_started_at TEXT,
        last_success_at TEXT,
        last_failure_at TEXT,
        backlog_count INTEGER NOT NULL DEFAULT 0,
        oldest_due_age_seconds INTEGER NOT NULL DEFAULT 0,
        claim_failure_count INTEGER NOT NULL DEFAULT 0,
        dead_letter_count INTEGER NOT NULL DEFAULT 0,
        backfill_required INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS safety_scheduler_runs (
        id TEXT PRIMARY KEY,
        run_key TEXT NOT NULL UNIQUE,
        worker_id TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        started_at TEXT NOT NULL,
        lease_expires_at TEXT,
        finished_at TEXT,
        error_code TEXT,
        stats_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS safety_scheduler_events (
        id TEXT PRIMARY KEY,
        event_key TEXT NOT NULL UNIQUE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        action TEXT NOT NULL,
        due_at TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS consent_record_annotations (
        id TEXT PRIMARY KEY,
        consent_record_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        annotation_type TEXT NOT NULL,
        reason TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        supersedes_id TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS risk_review_records (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        matched_categories_json TEXT NOT NULL DEFAULT '[]',
        review_status TEXT NOT NULL DEFAULT 'pending',
        reviewer_id TEXT,
        review_note TEXT,
        action_taken TEXT,
        closed_reason TEXT,
        reviewed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS weekly_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        week_start TEXT NOT NULL,
        week_end TEXT NOT NULL,
        frequent_scenes_json TEXT NOT NULL,
        frequent_emotions_json TEXT NOT NULL,
        common_patterns_json TEXT NOT NULL,
        completed_cards_json TEXT NOT NULL,
        assessment_summary_json TEXT NOT NULL DEFAULT '{}',
        thermometer_summary_json TEXT NOT NULL DEFAULT '{}',
        training_effectiveness_summary_json TEXT NOT NULL DEFAULT '{}',
        next_week_suggestion TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS supervision_requests (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        diary_id TEXT,
        source_type TEXT,
        source_id TEXT,
        source_title TEXT,
        message TEXT NOT NULL,
        contact TEXT,
        risk_hint TEXT,
        risk_level TEXT NOT NULL DEFAULT 'low',
        status TEXT NOT NULL DEFAULT 'pending',
        supervisor_reply TEXT,
        client_submission_id TEXT,
        created_at TEXT NOT NULL,
        replied_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        sender_id TEXT,
        sender_role TEXT,
        message_type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT,
        source_type TEXT,
        source_id TEXT,
        idempotency_key TEXT,
        delivery_id TEXT,
        delivery_version INTEGER,
        status TEXT NOT NULL DEFAULT 'unread',
        created_at TEXT NOT NULL,
        read_at TEXT,
        withdrawn_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS notification_preferences (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        channel TEXT NOT NULL,
        notification_type TEXT NOT NULL,
        template_id TEXT NOT NULL,
        subscription_mode TEXT NOT NULL DEFAULT 'once',
        consent_status TEXT NOT NULL DEFAULT 'unknown',
        consent_source TEXT,
        consented_at TEXT,
        last_prompted_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS notification_deliveries (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        preference_id TEXT,
        notification_type TEXT NOT NULL,
        template_id TEXT NOT NULL,
        schedule_key TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        scheduled_for TEXT NOT NULL,
        sent_at TEXT,
        provider_message_id TEXT,
        error_code TEXT,
        error_message TEXT,
        retry_category TEXT,
        next_attempt_at TEXT,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        dead_lettered_at TEXT,
        last_attempt_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_work_items (
        id TEXT PRIMARY KEY,
        queue_type TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'routine',
        status TEXT NOT NULL DEFAULT 'open',
        assignee_id TEXT,
        lease_expires_at TEXT,
        due_at TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        resolution_code TEXT,
        closed_at TEXT,
        last_action_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(queue_type, source_type, source_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_work_item_notes (
        id TEXT PRIMARY KEY,
        work_item_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        note_type TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_work_item_actions (
        id TEXT PRIMARY KEY,
        work_item_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS data_claims (
        id TEXT PRIMARY KEY,
        anonymous_id TEXT NOT NULL,
        target_user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'available',
        counts_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT,
        claim_token_digest TEXT,
        claim_token_expires_at TEXT,
        claim_token_used_at TEXT,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        claimed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS identity_merge_workflows (
        id TEXT PRIMARY KEY,
        source_user_id TEXT NOT NULL,
        target_user_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'candidate',
        reason_code TEXT NOT NULL,
        requested_by TEXT NOT NULL,
        confirmed_by TEXT,
        idempotency_key TEXT NOT NULL,
        execution_idempotency_key TEXT,
        rollback_idempotency_key TEXT,
        counts_json TEXT NOT NULL DEFAULT '{}',
        verification_json TEXT NOT NULL DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 0,
        rollback_until TEXT,
        confirmed_at TEXT,
        executed_at TEXT,
        verified_at TEXT,
        rolled_back_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS identity_merge_record_links (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        table_name TEXT NOT NULL,
        record_id TEXT NOT NULL,
        column_name TEXT NOT NULL,
        source_user_id TEXT NOT NULL,
        target_user_id TEXT NOT NULL,
        source_value TEXT,
        target_value TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_dataset_cards (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        source_version TEXT NOT NULL,
        language TEXT NOT NULL,
        platform TEXT NOT NULL,
        population TEXT NOT NULL,
        context TEXT NOT NULL,
        license TEXT NOT NULL,
        content_rights_status TEXT NOT NULL,
        sensitivity TEXT NOT NULL,
        allowed_uses_json TEXT NOT NULL DEFAULT '[]',
        prohibited_uses_json TEXT NOT NULL DEFAULT '[]',
        artifact_sha256 TEXT,
        local_path TEXT,
        ingest_status TEXT NOT NULL,
        deletion_method TEXT NOT NULL,
        review_note TEXT,
        registry_version TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_benchmark_runs (
        id TEXT PRIMARY KEY,
        benchmark_type TEXT NOT NULL,
        dataset_card_id TEXT NOT NULL,
        evidence_level TEXT NOT NULL,
        algorithm_version TEXT NOT NULL,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        raw_text_included INTEGER NOT NULL DEFAULT 0,
        production_replacement_allowed INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_benchmark_annotations (
        id TEXT PRIMARY KEY,
        dataset_card_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        annotator_id TEXT NOT NULL,
        blind_round TEXT NOT NULL DEFAULT 'round_1',
        emotion_label TEXT NOT NULL,
        valence REAL NOT NULL,
        arousal REAL NOT NULL,
        context_label TEXT NOT NULL,
        reflex_node TEXT NOT NULL,
        uncertain INTEGER NOT NULL DEFAULT 0,
        emotion_labels_json TEXT NOT NULL DEFAULT '[]',
        intensity INTEGER NOT NULL DEFAULT 0,
        polarity_status TEXT NOT NULL DEFAULT 'uncertain',
        evidence_excerpt TEXT,
        rationale TEXT,
        needs_human_understanding INTEGER NOT NULL DEFAULT 0,
        human_review_reason TEXT,
        manual_version TEXT NOT NULL DEFAULT 'legacy-t29-v1',
        group_hash TEXT,
        data_split TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(dataset_card_id, case_id, annotator_id, blind_round)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_annotation_adjudications (
        id TEXT PRIMARY KEY,
        dataset_card_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        annotation_a_id TEXT NOT NULL,
        annotation_b_id TEXT NOT NULL,
        adjudicator_id TEXT NOT NULL,
        final_labels_json TEXT NOT NULL,
        final_intensity INTEGER NOT NULL,
        final_polarity_status TEXT NOT NULL,
        needs_human_understanding INTEGER NOT NULL DEFAULT 0,
        human_review_reason TEXT,
        rationale TEXT NOT NULL,
        manual_clause TEXT NOT NULL,
        manual_version TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_annotation_group_splits (
        id TEXT PRIMARY KEY,
        dataset_card_id TEXT NOT NULL,
        group_hash TEXT NOT NULL,
        split_name TEXT NOT NULL,
        split_policy_version TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(dataset_card_id, group_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_benchmark_reviews (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        reviewer_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        evidence_path TEXT NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_benchmark_runtime_control (
        id TEXT PRIMARY KEY,
        disabled INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        changed_by TEXT,
        changed_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_versions (
        id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        model_version TEXT NOT NULL,
        registry_version TEXT NOT NULL,
        lexicon_hash TEXT NOT NULL,
        threshold_hash TEXT NOT NULL,
        feature_version TEXT NOT NULL,
        code_commit TEXT NOT NULL,
        dataset_id TEXT NOT NULL,
        dataset_hash TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        asset_manifest_hash TEXT NOT NULL,
        limitations_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(candidate_id, model_version, asset_manifest_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_shadow_runs (
        id TEXT PRIMARY KEY,
        model_version_id TEXT NOT NULL,
        parent_run_id TEXT,
        input_snapshot_hash TEXT NOT NULL,
        result_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        raw_text_included INTEGER NOT NULL DEFAULT 0,
        participant_effect_allowed INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_review_queue (
        id TEXT PRIMARY KEY,
        shadow_run_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL,
        raw_text_included INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(shadow_run_id, case_id, reason)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_monitor_runs (
        id TEXT PRIMARY KEY,
        scenario TEXT NOT NULL,
        model_version_id TEXT,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        triggers_json TEXT NOT NULL DEFAULT '[]',
        gate_status TEXT NOT NULL,
        artifact_hash TEXT NOT NULL,
        contains_real_data INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_runtime_controls (
        id TEXT PRIMARY KEY,
        mode TEXT NOT NULL,
        active_model_version_id TEXT,
        active_threshold_hash TEXT,
        version INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_release_gate_runs (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        checks_json TEXT NOT NULL DEFAULT '[]',
        blockers_json TEXT NOT NULL DEFAULT '[]',
        artifact_hash TEXT NOT NULL,
        runtime_activation_allowed INTEGER NOT NULL DEFAULT 0,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        generated_by TEXT NOT NULL,
        generated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS offline_model_release_evidence (
        id TEXT PRIMARY KEY,
        gate_id TEXT NOT NULL,
        evidence_hash TEXT NOT NULL,
        evidence_type TEXT NOT NULL,
        signer_name TEXT NOT NULL,
        source_environment TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        simulated_agent INTEGER NOT NULL DEFAULT 0,
        recorded_by TEXT NOT NULL,
        recorded_at TEXT NOT NULL,
        UNIQUE(gate_id, evidence_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_methodology_versions (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL,
        registry_json TEXT NOT NULL,
        registry_hash TEXT NOT NULL,
        formal_freeze_allowed INTEGER NOT NULL DEFAULT 0,
        real_outcome_data_accessed INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_methodology_checks (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        check_type TEXT NOT NULL,
        status TEXT NOT NULL,
        results_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_methodology_simulation_runs (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        simulation_version TEXT NOT NULL,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        contains_real_data INTEGER NOT NULL DEFAULT 0,
        confirmatory_power_claim INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_methodology_evidence_packages (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        package_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        formal_freeze_recorded INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_methodology_runtime_control (
        id TEXT PRIMARY KEY,
        disabled INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        changed_by TEXT,
        changed_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS security_control_runs (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        registry_version TEXT NOT NULL,
        registry_hash TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        summary_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS security_events (
        id TEXT PRIMARY KEY,
        actor_id TEXT,
        event_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        request_id TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'open',
        resolved_by TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS privacy_deletion_verifications (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        execution_id TEXT NOT NULL,
        subject_hash TEXT NOT NULL,
        scope_hash TEXT NOT NULL,
        verification_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        verified_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS observability_events (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        actor_scope TEXT NOT NULL,
        module TEXT NOT NULL,
        journey TEXT NOT NULL,
        outcome TEXT NOT NULL,
        error_code TEXT,
        status_code INTEGER NOT NULL,
        latency_ms REAL NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        recovered INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reliable_jobs (
        id TEXT PRIMARY KEY,
        job_type TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        available_at TEXT NOT NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        last_error_code TEXT,
        payload_hash TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        dead_lettered_at TEXT,
        UNIQUE(job_type, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reliable_job_actions (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        error_code TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_analysis_snapshots (
        id TEXT PRIMARY KEY,
        participant_user_id TEXT NOT NULL,
        enrollment_id TEXT,
        purpose_code TEXT NOT NULL,
        consent_type TEXT NOT NULL,
        consent_version TEXT NOT NULL,
        authorization_status TEXT NOT NULL DEFAULT 'active',
        source_count INTEGER NOT NULL DEFAULT 0,
        snapshot_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        suspended_at TEXT,
        deleted_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_analysis_snapshot_links (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_version TEXT,
        source_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(snapshot_id, source_type, source_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_analysis_jobs (
        id TEXT PRIMARY KEY,
        snapshot_id TEXT NOT NULL,
        analysis_type TEXT NOT NULL,
        analysis_version TEXT NOT NULL,
        resource_hash TEXT NOT NULL,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        available_at TEXT NOT NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        last_error_code TEXT,
        result_artifact_id TEXT,
        shadow_mode INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT,
        canceled_at TEXT,
        expired_at TEXT,
        suspended_at TEXT,
        dead_lettered_at TEXT,
        UNIQUE(created_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_analysis_artifacts (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL UNIQUE,
        execution_manifest_id TEXT NOT NULL UNIQUE,
        snapshot_id TEXT NOT NULL,
        analysis_type TEXT NOT NULL,
        analysis_version TEXT NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        quality_status TEXT NOT NULL,
        boundary_notice TEXT NOT NULL,
        visibility TEXT NOT NULL DEFAULT 'researcher_only',
        status TEXT NOT NULL DEFAULT 'active',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        suspended_at TEXT,
        deleted_at TEXT,
        deletion_reason_code TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_source_objects (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        payload_blob LONGBLOB NOT NULL,
        server_hash TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        data_mode TEXT NOT NULL,
        rights_status TEXT NOT NULL,
        owner_scope TEXT NOT NULL,
        retention_policy TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'verified',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(source_id, server_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_execution_manifests (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        attempt_number INTEGER NOT NULL,
        source_object_id TEXT NOT NULL,
        source_hash TEXT NOT NULL,
        code_commit TEXT NOT NULL,
        execution_environment TEXT NOT NULL,
        execution_image_ref TEXT NOT NULL,
        runtime_version TEXT NOT NULL,
        dependency_hash TEXT NOT NULL,
        algorithm_version TEXT NOT NULL,
        model_version TEXT NOT NULL,
        dictionary_hash TEXT NOT NULL,
        thresholds_hash TEXT NOT NULL,
        input_snapshot_hash TEXT NOT NULL,
        random_seed INTEGER NOT NULL,
        parameters_json TEXT NOT NULL DEFAULT '{}',
        metrics_hash TEXT,
        result_hash TEXT,
        result_reference TEXT,
        log_summary_json TEXT NOT NULL DEFAULT '{}',
        log_digest TEXT,
        manifest_hash TEXT,
        reproducibility_key TEXT NOT NULL,
        reproducibility_status TEXT,
        failure_code TEXT,
        status TEXT NOT NULL DEFAULT 'prepared',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        consumed_at TEXT,
        UNIQUE(job_id, attempt_number)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS research_analysis_events (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT NOT NULL,
        to_status TEXT NOT NULL,
        error_code TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS feature_flag_versions (
        id TEXT PRIMARY KEY,
        flag_name TEXT NOT NULL,
        version INTEGER NOT NULL,
        enabled INTEGER NOT NULL,
        role_scope_json TEXT NOT NULL DEFAULT '[]',
        rollout_percent INTEGER NOT NULL DEFAULT 100,
        reason_code TEXT NOT NULL,
        previous_version INTEGER,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        UNIQUE(flag_name, version)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reliability_slo_snapshots (
        id TEXT PRIMARY KEY,
        environment TEXT NOT NULL,
        window_minutes INTEGER NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        contains_real_participant_text INTEGER NOT NULL DEFAULT 0,
        production_slo_frozen INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reliability_drill_runs (
        id TEXT PRIMARY KEY,
        scenario TEXT NOT NULL,
        status TEXT NOT NULL,
        result_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        contains_real_participant_data INTEGER NOT NULL DEFAULT 0,
        production_approval_inferred INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS reliability_evidence_packages (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        package_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ux_audit_runs (
        id TEXT PRIMARY KEY,
        environment TEXT NOT NULL,
        platform TEXT NOT NULL,
        viewport TEXT NOT NULL,
        registry_version TEXT NOT NULL,
        results_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        contains_participant_text INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ux_evidence_packages (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        package_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        human_research_approved INTEGER NOT NULL DEFAULT 0,
        device_acceptance_approved INTEGER NOT NULL DEFAULT 0,
        release_approved INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_release_packages (
        id TEXT PRIMARY KEY,
        package_version TEXT NOT NULL UNIQUE,
        previous_package_id TEXT,
        risk_level TEXT NOT NULL,
        target_environment TEXT NOT NULL,
        capability_ids_json TEXT NOT NULL DEFAULT '[]',
        manifest_json TEXT NOT NULL,
        manifest_hash TEXT NOT NULL,
        artifact_count INTEGER NOT NULL,
        status TEXT NOT NULL,
        proposed_by TEXT NOT NULL,
        submitted_at TEXT,
        released_by TEXT,
        released_at TEXT,
        paused_by TEXT,
        paused_at TEXT,
        pause_reason_code TEXT,
        retired_by TEXT,
        retired_at TEXT,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_package_reviews (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        domain TEXT NOT NULL,
        decision TEXT NOT NULL,
        reviewer_id TEXT NOT NULL,
        reviewer_role TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(package_id, stage, domain, reviewer_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_replay_runs (
        id TEXT PRIMARY KEY,
        package_id TEXT NOT NULL,
        suite_version TEXT NOT NULL,
        results_json TEXT NOT NULL DEFAULT '[]',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        snapshot_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        high_severity_regressions INTEGER NOT NULL DEFAULT 0,
        wording_diff_count INTEGER NOT NULL DEFAULT 0,
        contains_real_data INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_runtime_controls (
        capability_id TEXT PRIMARY KEY,
        active_package_id TEXT,
        previous_package_id TEXT,
        state TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        reason_code TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL,
        production_release_approved INTEGER NOT NULL DEFAULT 0
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_monitor_snapshots (
        id TEXT PRIMARY KEY,
        environment TEXT NOT NULL,
        window_days INTEGER NOT NULL,
        metrics_json TEXT NOT NULL DEFAULT '{}',
        thresholds_json TEXT NOT NULL DEFAULT '{}',
        drift_signals_json TEXT NOT NULL DEFAULT '[]',
        review_required INTEGER NOT NULL DEFAULT 0,
        automatic_participant_or_family_judgment INTEGER NOT NULL DEFAULT 0,
        contains_participant_text INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_incidents (
        id TEXT PRIMARY KEY,
        capability_id TEXT NOT NULL,
        package_id TEXT,
        incident_type TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        summary_code TEXT NOT NULL,
        evidence_refs_json TEXT NOT NULL DEFAULT '[]',
        evidence_hold_hash TEXT NOT NULL,
        capability_disabled INTEGER NOT NULL DEFAULT 1,
        notification_required INTEGER NOT NULL DEFAULT 1,
        postmortem_json TEXT NOT NULL DEFAULT '{}',
        reported_by TEXT NOT NULL,
        reported_at TEXT NOT NULL,
        postmortem_by TEXT,
        postmortem_at TEXT,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_incident_notifications (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        recipient_role TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        idempotency_key TEXT NOT NULL UNIQUE,
        last_error_code TEXT,
        next_attempt_at TEXT,
        dispatched_by TEXT,
        dispatched_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS operations_evidence_packages (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        package_json TEXT NOT NULL DEFAULT '{}',
        artifact_hash TEXT NOT NULL,
        human_approved INTEGER NOT NULL DEFAULT 0,
        ethics_approved INTEGER NOT NULL DEFAULT 0,
        cloud_approved INTEGER NOT NULL DEFAULT 0,
        device_approved INTEGER NOT NULL DEFAULT 0,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_cases (
        id TEXT PRIMARY KEY,
        participant_user_id TEXT NOT NULL,
        enrollment_id TEXT,
        assessment_question TEXT NOT NULL,
        working_question TEXT,
        question_candidates_json TEXT NOT NULL DEFAULT '[]',
        question_quality_json TEXT NOT NULL DEFAULT '{}',
        best_guess TEXT,
        question_status TEXT NOT NULL DEFAULT 'submitted',
        candidate_decision TEXT NOT NULL DEFAULT 'unreviewed',
        question_version INTEGER NOT NULL DEFAULT 1,
        shared_scope_json TEXT NOT NULL DEFAULT '[]',
        consent_status TEXT NOT NULL,
        status TEXT NOT NULL,
        workflow_state TEXT NOT NULL DEFAULT 'draft_local',
        hypothesis_state TEXT NOT NULL DEFAULT 'observations_only',
        safety_state TEXT NOT NULL DEFAULT 'not_assessed',
        risk_level TEXT NOT NULL,
        complexity_scope TEXT NOT NULL DEFAULT 'individual_adult_low_risk',
        readiness_level TEXT NOT NULL DEFAULT 'L0',
        assigned_researcher_id TEXT,
        qualification_evidence_ref TEXT,
        supervision_evidence_ref TEXT,
        ethics_evidence_ref TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        disagreement_note TEXT,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        withdrawn_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_feedback_versions (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        version_no INTEGER NOT NULL,
        author_id TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        feedback_layer TEXT NOT NULL DEFAULT 'layer_1',
        recipient_user_id TEXT,
        letter_title TEXT NOT NULL DEFAULT '给你的阶段性反馈',
        observations_json TEXT NOT NULL DEFAULT '[]',
        evidence_json TEXT NOT NULL DEFAULT '[]',
        alternatives_json TEXT NOT NULL DEFAULT '[]',
        uncertainty TEXT NOT NULL,
        next_step TEXT NOT NULL,
        human_discussion_json TEXT NOT NULL DEFAULT '[]',
        participant_content TEXT NOT NULL,
        supersedes_feedback_id TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        sent_at TEXT,
        withdrawn_at TEXT,
        withdrawal_reason TEXT,
        lifecycle_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        UNIQUE(case_id, version_no)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_feedback_deliveries (
        id TEXT PRIMARY KEY,
        feedback_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        sequence_no INTEGER NOT NULL,
        status TEXT NOT NULL,
        sent_by TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        withdrawn_by TEXT,
        withdrawn_at TEXT,
        withdrawal_reason TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(sent_by, idempotency_key),
        UNIQUE(feedback_id, sequence_no)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_feedback_responses (
        id TEXT PRIMARY KEY,
        feedback_id TEXT NOT NULL,
        case_id TEXT NOT NULL,
        participant_user_id TEXT NOT NULL,
        recognition TEXT NOT NULL,
        disagreement_note TEXT,
        supersedes_response_id TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(participant_user_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_evidence_items (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        source_origin TEXT NOT NULL,
        source_ref TEXT,
        provider_id TEXT,
        observed_at TEXT,
        context TEXT,
        method_limitations TEXT NOT NULL DEFAULT '仅适用于当前已授权资料与时间范围，不代表完整解释或诊断结论。',
        visibility_scope_json TEXT NOT NULL DEFAULT '[]',
        applicability_scope TEXT,
        question_link TEXT,
        exceptions_json TEXT NOT NULL DEFAULT '[]',
        time_window TEXT,
        supporting_evidence_json TEXT NOT NULL DEFAULT '[]',
        counter_evidence_json TEXT NOT NULL DEFAULT '[]',
        alternative_explanations_json TEXT NOT NULL DEFAULT '[]',
        falsification_criteria_json TEXT NOT NULL DEFAULT '[]',
        protective_function TEXT,
        cost TEXT,
        participant_recognition TEXT,
        uncertainty_type TEXT,
        author_id TEXT NOT NULL,
        review_status TEXT NOT NULL,
        reviewed_by TEXT,
        reviewed_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_data_items (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        subject_user_id TEXT NOT NULL,
        provider_user_id TEXT NOT NULL,
        involved_user_ids_json TEXT NOT NULL DEFAULT '[]',
        controller_user_id TEXT NOT NULL,
        visibility TEXT NOT NULL,
        allowed_viewer_ids_json TEXT NOT NULL DEFAULT '[]',
        purpose TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL,
        consent_version INTEGER NOT NULL DEFAULT 1,
        content_ref TEXT NOT NULL,
        content_sha256 TEXT NOT NULL,
        legal_hold_reason TEXT,
        withdrawn_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_data_consents (
        id TEXT PRIMARY KEY,
        data_item_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        visibility TEXT NOT NULL,
        allowed_viewer_ids_json TEXT NOT NULL DEFAULT '[]',
        purpose TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        consent_version INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_participant_drafts (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        participant_user_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        client_updated_at TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(case_id, participant_user_id, step_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_participant_draft_events (
        id TEXT PRIMARY KEY,
        draft_id TEXT NOT NULL,
        participant_user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        result_version INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(participant_user_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_responsibility_chains (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL UNIQUE,
        responsible_user_id TEXT NOT NULL,
        supervisor_user_id TEXT NOT NULL,
        support_channel TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        status TEXT NOT NULL,
        queue_timeout_minutes INTEGER NOT NULL DEFAULT 30,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_safety_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        signal_type TEXT NOT NULL,
        state TEXT NOT NULL,
        source_ref TEXT NOT NULL,
        reason_summary TEXT,
        detected_by TEXT NOT NULL,
        resolution_evidence_ref TEXT,
        resolved_by TEXT,
        resolved_at TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(detected_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_runtime_control (
        id TEXT PRIMARY KEY,
        killed INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        changed_by TEXT,
        changed_at TEXT NOT NULL,
        restoration_evidence_ref TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_researcher_workbench_drafts (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        researcher_user_id TEXT NOT NULL,
        internal_notes TEXT NOT NULL DEFAULT '',
        participant_visible_draft TEXT NOT NULL DEFAULT '',
        filters_json TEXT NOT NULL DEFAULT '{}',
        selected_evidence_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(case_id, researcher_user_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_researcher_workbench_draft_events (
        id TEXT PRIMARY KEY,
        draft_id TEXT NOT NULL,
        researcher_user_id TEXT NOT NULL,
        result_version INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(researcher_user_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_actions (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        participant_user_id TEXT NOT NULL,
        feedback_version_id TEXT,
        action_text TEXT NOT NULL,
        purpose_text TEXT,
        planned_date TEXT,
        reminder_mode TEXT NOT NULL DEFAULT 'none',
        reminder_privacy TEXT NOT NULL DEFAULT 'generic_preview',
        stop_conditions_json TEXT NOT NULL DEFAULT '[]',
        setback_plan TEXT,
        training_card_id TEXT,
        linked_checkin_id TEXT,
        status TEXT NOT NULL,
        followup_note TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_authorizations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        competency_level TEXT NOT NULL,
        task_code TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '{}',
        supervisor_user_id TEXT NOT NULL,
        evidence_ref TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        granted_by TEXT NOT NULL,
        revoked_by TEXT,
        revoked_at TEXT,
        revocation_reason TEXT,
        status_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_authorization_events (
        id TEXT PRIMARY KEY,
        authorization_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_version INTEGER,
        after_version INTEGER,
        reason TEXT,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_quality_reviews (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        feedback_id TEXT NOT NULL,
        service_level TEXT NOT NULL,
        sample_reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        due_at TEXT NOT NULL,
        claimed_by TEXT,
        claimed_at TEXT,
        completed_by TEXT,
        completed_at TEXT,
        decision TEXT,
        dimensions_json TEXT NOT NULL DEFAULT '{}',
        remediation_summary TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(feedback_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_quality_incidents (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        feedback_id TEXT,
        quality_review_id TEXT,
        reporter_user_id TEXT NOT NULL,
        source_type TEXT NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        requested_resolution TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'reported',
        impact_analysis_json TEXT NOT NULL DEFAULT '{}',
        analyzed_by TEXT,
        analyzed_at TEXT,
        resolution_action TEXT,
        replacement_feedback_id TEXT,
        notification_status TEXT NOT NULL DEFAULT 'pending',
        notified_at TEXT,
        independent_reviewer_id TEXT,
        resolution_summary TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(reporter_user_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_quality_events (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_version INTEGER,
        after_version INTEGER,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_contract_snapshots (
        id TEXT PRIMARY KEY,
        contract_version TEXT NOT NULL,
        contract_hash TEXT NOT NULL,
        source_hashes_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        drift_detected INTEGER NOT NULL DEFAULT 0,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(contract_version, contract_hash)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_work_queue (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        queue_type TEXT NOT NULL,
        task_code TEXT NOT NULL,
        required_competency TEXT NOT NULL,
        priority TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        scope_snapshot_json TEXT NOT NULL DEFAULT '{}',
        drafted_by TEXT,
        assigned_user_id TEXT,
        claimed_at TEXT,
        due_at TEXT NOT NULL,
        completed_at TEXT,
        outcome TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_queue_events (
        id TEXT PRIMARY KEY,
        queue_item_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_version INTEGER,
        after_version INTEGER,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_duty_shifts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        supervisor_user_id TEXT NOT NULL,
        queue_types_json TEXT NOT NULL DEFAULT '[]',
        scope_json TEXT NOT NULL DEFAULT '{}',
        starts_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        version INTEGER NOT NULL DEFAULT 1,
        evidence_ref TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_duty_events (
        id TEXT PRIMARY KEY,
        duty_shift_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_queue_runtime (
        id TEXT PRIMARY KEY,
        paused INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        pending_count INTEGER NOT NULL DEFAULT 0,
        overdue_count INTEGER NOT NULL DEFAULT 0,
        unattended_urgent_count INTEGER NOT NULL DEFAULT 0,
        policy_version TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS publication_candidates (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        author_id TEXT,
        reviewed_by TEXT,
        published_by TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        blocked_gate TEXT,
        reason_code TEXT,
        risk_level TEXT NOT NULL DEFAULT 'low',
        multi_party INTEGER NOT NULL DEFAULT 0,
        content_json TEXT NOT NULL DEFAULT '{}',
        content_sha256 TEXT NOT NULL,
        source_refs_json TEXT NOT NULL DEFAULT '[]',
        gate_summary_json TEXT NOT NULL DEFAULT '{}',
        diff_json TEXT NOT NULL DEFAULT '{}',
        policy_version TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        published_at TEXT,
        withdrawn_at TEXT,
        withdrawal_reason TEXT,
        UNIQUE(created_by, channel, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS publication_gate_checks (
        id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        attempt_no INTEGER NOT NULL,
        gate_name TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason_code TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        checked_by TEXT NOT NULL,
        checked_at TEXT NOT NULL,
        UNIQUE(candidate_id, attempt_no, gate_name)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS publication_candidate_events (
        id TEXT PRIMARY KEY,
        candidate_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_version INTEGER,
        after_version INTEGER,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_review_cases (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE,
        session_id TEXT NOT NULL,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        recipient_user_id TEXT NOT NULL,
        draft_author_id TEXT NOT NULL,
        publication_candidate_id TEXT,
        candidate_text TEXT NOT NULL,
        candidate_sha256 TEXT NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        gate_violations_json TEXT NOT NULL DEFAULT '[]',
        scope_json TEXT NOT NULL DEFAULT '{}',
        source_snapshot_hash TEXT NOT NULL,
        required_task_code TEXT NOT NULL,
        required_competency TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_review',
        final_text TEXT,
        final_sha256 TEXT,
        reviewed_by TEXT,
        published_by TEXT,
        formal_feedback_written INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        reviewed_at TEXT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS ai_qa_review_actions (
        id TEXT PRIMARY KEY,
        review_case_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        decision TEXT NOT NULL,
        before_version INTEGER NOT NULL,
        after_version INTEGER NOT NULL,
        candidate_sha256 TEXT NOT NULL,
        final_sha256 TEXT,
        diff_json TEXT NOT NULL DEFAULT '{}',
        rationale TEXT NOT NULL,
        request_sha256 TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_release_evidence (
        id TEXT PRIMARY KEY,
        evidence_type TEXT NOT NULL,
        artifact_ref TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        environment TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        recorded_by TEXT NOT NULL,
        verified_by TEXT,
        verified_at TEXT,
        verification_idempotency_key TEXT,
        notes TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(recorded_by, idempotency_key),
        UNIQUE(verified_by, verification_idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_release_gate_runs (
        id TEXT PRIMARY KEY,
        policy_version TEXT NOT NULL,
        registry_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        engineering_ready INTEGER NOT NULL DEFAULT 0,
        human_evidence_ready INTEGER NOT NULL DEFAULT 0,
        workforce_ready INTEGER NOT NULL DEFAULT 0,
        privacy_recovery_ready INTEGER NOT NULL DEFAULT 0,
        infrastructure_ready INTEGER NOT NULL DEFAULT 0,
        production_release_approved INTEGER NOT NULL DEFAULT 0,
        evaluated_by TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(evaluated_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_release_gate_checks (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        gate_name TEXT NOT NULL,
        decision TEXT NOT NULL,
        missing_json TEXT NOT NULL DEFAULT '[]',
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        checked_at TEXT NOT NULL,
        UNIQUE(run_id, gate_name)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_quality_runtime (
        id TEXT PRIMARY KEY,
        paused INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        pending_count INTEGER NOT NULL DEFAULT 0,
        overdue_count INTEGER NOT NULL DEFAULT 0,
        policy_version TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_events (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        before_version INTEGER,
        after_version INTEGER,
        idempotency_key TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE(actor_id, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_launch_screenings (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        participant_user_id TEXT NOT NULL,
        requested_level TEXT NOT NULL,
        age_band TEXT NOT NULL,
        voluntary_participation INTEGER NOT NULL,
        data_scope TEXT NOT NULL,
        urgency TEXT NOT NULL,
        concern_scope TEXT NOT NULL,
        excluded_signals_json TEXT NOT NULL DEFAULT '[]',
        acknowledged_notices_json TEXT NOT NULL DEFAULT '[]',
        decision TEXT NOT NULL,
        reason_codes_json TEXT NOT NULL DEFAULT '[]',
        recommended_route TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        case_version INTEGER NOT NULL,
        recorded_by TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(recorded_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_child_safeguards (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL UNIQUE,
        guardian_user_id TEXT NOT NULL,
        child_user_id TEXT NOT NULL,
        guardian_consent_status TEXT NOT NULL DEFAULT 'pending',
        child_assent_status TEXT NOT NULL DEFAULT 'pending',
        source_permissions_json TEXT NOT NULL DEFAULT '{}',
        t3_evidence_ref TEXT,
        ethics_evidence_ref TEXT,
        pilot_evidence_ref TEXT,
        status TEXT NOT NULL DEFAULT 'blocked_pending_child_safeguards',
        policy_version TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        last_actor_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(created_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_multi_party_safeguards (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL UNIQUE,
        party_user_ids_json TEXT NOT NULL DEFAULT '[]',
        party_consents_json TEXT NOT NULL DEFAULT '{}',
        screening_by_party_json TEXT NOT NULL DEFAULT '{}',
        individual_disclosure_joint_default INTEGER NOT NULL DEFAULT 0,
        t3_evidence_ref TEXT,
        ethics_evidence_ref TEXT,
        pilot_evidence_ref TEXT,
        status TEXT NOT NULL DEFAULT 'blocked_pending_multi_party',
        policy_version TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        last_actor_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(created_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_ai_assist_candidates (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        task_type TEXT NOT NULL,
        source_field TEXT NOT NULL,
        original_text_sha256 TEXT NOT NULL,
        candidate_payload_json TEXT NOT NULL DEFAULT '[]',
        five_gate_results_json TEXT NOT NULL DEFAULT '{}',
        provider_mode TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_human_decision',
        selected_candidate_index INTEGER,
        reviewer_text TEXT,
        reviewed_by TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(created_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_stop_incidents (
        id TEXT PRIMARY KEY,
        trigger_code TEXT NOT NULL,
        severity TEXT NOT NULL,
        scope_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        reason_digest TEXT NOT NULL,
        detected_by TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        restore_idempotency_key TEXT,
        restored_by TEXT,
        restored_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(detected_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS therapeutic_assessment_recovery_evidence (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        evidence_type TEXT NOT NULL,
        artifact_ref TEXT NOT NULL,
        artifact_sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        recorded_by TEXT NOT NULL,
        verified_by TEXT,
        verified_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        idempotency_key TEXT NOT NULL,
        verification_idempotency_key TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(recorded_by, idempotency_key)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS computation_datasets (
        id TEXT PRIMARY KEY,
        dataset_key TEXT NOT NULL,
        version TEXT NOT NULL,
        data_class TEXT NOT NULL,
        storage_layer TEXT NOT NULL,
        source_kind TEXT NOT NULL,
        rights_status TEXT NOT NULL,
        purpose TEXT NOT NULL,
        retention_until TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        UNIQUE(dataset_key, version)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS computation_authorization_snapshots (
        id TEXT PRIMARY KEY,
        dataset_id TEXT NOT NULL,
        subject_hash TEXT NOT NULL,
        consent_type TEXT NOT NULL,
        consent_version TEXT NOT NULL,
        status TEXT NOT NULL,
        captured_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS computation_lineage_edges (
        id TEXT PRIMARY KEY,
        parent_resource_type TEXT NOT NULL,
        parent_resource_id TEXT NOT NULL,
        child_resource_type TEXT NOT NULL,
        child_resource_id TEXT NOT NULL,
        transform_version TEXT NOT NULL,
        purpose TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(parent_resource_type, parent_resource_id, child_resource_type, child_resource_id)
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS computation_deletion_tombstones (
        id TEXT PRIMARY KEY,
        subject_hash TEXT NOT NULL,
        root_resource_type TEXT NOT NULL,
        root_resource_id TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        affected_resources_json TEXT NOT NULL DEFAULT '[]',
        blocked_by_legal_hold INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS computation_legal_holds (
        id TEXT PRIMARY KEY,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        expires_at TEXT,
        released_at TEXT,
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        sku_id TEXT NOT NULL,
        amount_fen INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'CNY',
        provider TEXT NOT NULL,
        payment_channel TEXT NOT NULL DEFAULT 'mock',
        platform TEXT,
        status TEXT NOT NULL,
        out_trade_no VARCHAR(191) NOT NULL,
        provider_txn_id TEXT,
        client_idempotency_key VARCHAR(191),
        prepay_id TEXT,
        paid_amount_fen INTEGER,
        expires_at TEXT,
        reconcile_status TEXT NOT NULL DEFAULT 'none',
        sku_snapshot_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        paid_at TEXT,
        delivered_at TEXT,
        closed_at TEXT,
        refunded_at TEXT,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS entitlements (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        entitlement_type VARCHAR(191) NOT NULL,
        source_order_id TEXT,
        starts_at TEXT NOT NULL,
        ends_at TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS refunds (
        id TEXT PRIMARY KEY,
        out_refund_no VARCHAR(191) NOT NULL,
        order_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        provider_refund_id TEXT,
        amount_fen INTEGER NOT NULL,
        reason TEXT,
        status TEXT NOT NULL,
        operator_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS product_events (
        id TEXT PRIMARY KEY,
        event_key VARCHAR(191),
        anon_id VARCHAR(191),
        user_id VARCHAR(191),
        event_name VARCHAR(191) NOT NULL,
        channel VARCHAR(191),
        utm_source VARCHAR(191),
        target_type TEXT,
        target_id TEXT,
        payload_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
]


INDEX_SQL = [
    "CREATE INDEX IF NOT EXISTS idx_risk_triage_session_created ON risk_triage_telemetry(hashed_session_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_rate_limit_buckets_key ON rate_limit_buckets(dimension, dimension_hash, window_key)",
    "CREATE INDEX IF NOT EXISTS idx_rate_limit_buckets_dim_window ON rate_limit_buckets(dimension, window_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_consent_event_version ON consent_records(subject_id, consent_type, event_version)",
    "CREATE INDEX IF NOT EXISTS idx_emotion_diaries_user_created ON emotion_diaries(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_emotion_diaries_created_scene ON emotion_diaries(created_at, scene)",
    "CREATE INDEX IF NOT EXISTS idx_emotion_thermometer_user_created ON emotion_thermometer(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)",
    "CREATE INDEX IF NOT EXISTS idx_users_wechat_openid ON users(wechat_openid)",
    "CREATE INDEX IF NOT EXISTS idx_users_phone_hash ON users(phone_hash)",
    "CREATE INDEX IF NOT EXISTS idx_feedback_results_user_created ON feedback_results(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_assessment_results_user_created ON assessment_results(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_assessment_results_profile_model ON assessment_results(profile_model_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_student_profiles_user_created ON student_profiles(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_student_profiles_risk_created ON student_profiles(risk_level, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_risk_review_status_created ON risk_review_records(review_status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs(action, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_records_module_created ON records(module_type, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_records_user_module_source_created ON records(user_id, module_type, source_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_requests_user_created ON privacy_requests(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_requests_status_updated ON privacy_requests(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_request_actions_request_created ON privacy_request_actions(request_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_privacy_request_actions_actor_idempotency ON privacy_request_actions(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_request_approvals_request_created ON privacy_request_approvals(request_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_request_executions_request_started ON privacy_request_executions(request_id, started_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_tombstones_subject_hash ON privacy_deletion_tombstones(subject_hash)",
    "CREATE INDEX IF NOT EXISTS idx_family_links_code_status ON family_links(bind_code, status)",
    "CREATE INDEX IF NOT EXISTS idx_family_links_code_hash_status ON family_links(bind_code_hash, status)",
    "CREATE INDEX IF NOT EXISTS idx_family_bind_rate_limits_lookup ON family_bind_rate_limits(dimension, dimension_hash, window_key)",
    "CREATE INDEX IF NOT EXISTS idx_safety_scheduler_runs_status_started ON safety_scheduler_runs(status, started_at)",
    "CREATE INDEX IF NOT EXISTS idx_safety_scheduler_events_source ON safety_scheduler_events(source_type, source_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_assessment_worksheets_audience_enabled ON assessment_worksheets(audience_class, enabled_for_user)",
    "CREATE INDEX IF NOT EXISTS idx_messages_user_status_created ON messages(user_id, status, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_idempotency ON messages(sender_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_preference_unique ON notification_preferences(user_id, notification_type, template_id)",
    "CREATE INDEX IF NOT EXISTS idx_notification_preference_status ON notification_preferences(consent_status, notification_type)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_delivery_idempotency ON notification_deliveries(idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_notification_delivery_user_created ON notification_deliveries(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_notification_delivery_retry_due ON notification_deliveries(status, retry_category, next_attempt_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_work_items_queue_status_due ON research_work_items(queue_type, status, due_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_work_items_assignee_lease ON research_work_items(assignee_id, lease_expires_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_work_items_user_created ON research_work_items(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_work_item_notes_item_created ON research_work_item_notes(work_item_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_work_item_action_actor_idempotency ON research_work_item_actions(actor_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_data_claim_anonymous_unique ON data_claims(anonymous_id)",
    "CREATE INDEX IF NOT EXISTS idx_data_claim_target_status ON data_claims(target_user_id, status, updated_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_identity_merge_request_idempotency ON identity_merge_workflows(requested_by, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_identity_merge_users_status ON identity_merge_workflows(source_user_id, target_user_id, status, updated_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_identity_merge_link_unique ON identity_merge_record_links(workflow_id, table_name, record_id, column_name)",
    "CREATE INDEX IF NOT EXISTS idx_identity_merge_link_workflow ON identity_merge_record_links(workflow_id, table_name)",
    "CREATE INDEX IF NOT EXISTS idx_relationship_hypothesis_report ON relationship_hypothesis_feedback(report_id, hypothesis_index)",
    "CREATE INDEX IF NOT EXISTS idx_feedback_ledger_user_created ON feedback_ledger(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_feedback_ledger_source ON feedback_ledger(source_type, source_id, content_version)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_ledger_user_idempotency ON feedback_ledger(user_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_feedback_actions_entry_created ON feedback_ledger_actions(entry_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_actions_user_idempotency ON feedback_ledger_actions(user_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_recommendation_snapshots_user_created ON recommendation_snapshots(user_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_recommendation_snapshots_user_idempotency ON recommendation_snapshots(user_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_content_versions_item_status ON content_governance_versions(content_type, item_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_content_reviews_version_discipline ON content_governance_reviews(version_id, discipline, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_content_releases_item_status ON content_governance_releases(content_type, item_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_content_artifacts_file_created ON content_release_artifacts(filename, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_content_active_artifact ON content_active_artifacts(artifact_id)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_sessions_user_status ON ai_qa_sessions(user_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_messages_session_created ON ai_qa_messages(session_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_safety_created ON ai_qa_safety_events(category, severity, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_provider_created ON ai_qa_provider_events(provider, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_circuit_state ON ai_qa_circuit_states(state, next_probe_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_release_events_created ON ai_qa_release_events(created_at, action)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_release_packages_created ON ai_qa_release_evidence_packages(generated_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_status ON ai_knowledge_documents(status, content_type, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_knowledge_documents_release ON ai_knowledge_documents(release_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_ai_knowledge_chunks_document ON ai_knowledge_chunks(document_id, ordinal)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_knowledge_candidate_actor_key ON ai_knowledge_candidates(recorded_by, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_ai_knowledge_candidates_status ON ai_knowledge_candidates(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_knowledge_evaluation_created ON ai_knowledge_evaluation_runs(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_provider_evidence_provider_status ON ai_provider_contract_evidence(provider_id, status, evidence_type)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_evaluation_status_created ON ai_qa_evaluation_runs(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_dataset_ingest_status ON offline_dataset_cards(ingest_status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_benchmark_runs_type_created ON offline_benchmark_runs(benchmark_type, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_benchmark_annotations_case ON offline_benchmark_annotations(dataset_card_id, case_id, blind_round)",
    "CREATE INDEX IF NOT EXISTS idx_offline_annotation_adjudications_case ON offline_annotation_adjudications(dataset_card_id, case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_annotation_group_splits_name ON offline_annotation_group_splits(dataset_card_id, split_name)",
    "CREATE INDEX IF NOT EXISTS idx_offline_benchmark_reviews_run ON offline_benchmark_reviews(run_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_versions_created ON offline_model_versions(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_shadow_runs_created ON offline_model_shadow_runs(model_version_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_review_queue_status ON offline_model_review_queue(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_monitor_runs_created ON offline_model_monitor_runs(gate_status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_release_gate_runs_created ON offline_model_release_gate_runs(status, generated_at)",
    "CREATE INDEX IF NOT EXISTS idx_offline_model_release_evidence_gate ON offline_model_release_evidence(gate_id, recorded_at)",
    "CREATE INDEX IF NOT EXISTS idx_methodology_checks_version_created ON research_methodology_checks(version_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_methodology_simulations_version_created ON research_methodology_simulation_runs(version_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_methodology_evidence_version_created ON research_methodology_evidence_packages(version_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_security_runs_created ON security_control_runs(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_security_events_status_created ON security_events(status, severity, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_privacy_verifications_request ON privacy_deletion_verifications(request_id, verified_at)",
    "CREATE INDEX IF NOT EXISTS idx_observability_journey_created ON observability_events(journey, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_observability_request ON observability_events(request_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_reliable_jobs_idempotency ON reliable_jobs(job_type, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_reliable_jobs_due ON reliable_jobs(status, available_at, lease_expires_at)",
    "CREATE INDEX IF NOT EXISTS idx_reliable_job_actions_job ON reliable_job_actions(job_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_snapshot_participant_status ON research_analysis_snapshots(participant_user_id, authorization_status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_snapshot_link_snapshot ON research_analysis_snapshot_links(snapshot_id, source_type)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_job_queue ON research_analysis_jobs(status, available_at, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_job_snapshot ON research_analysis_jobs(snapshot_id, analysis_type, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_artifact_snapshot ON research_analysis_artifacts(snapshot_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_artifact_manifest ON research_analysis_artifacts(execution_manifest_id)",
    "CREATE INDEX IF NOT EXISTS idx_research_analysis_event_job ON research_analysis_events(job_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_source_hash ON research_source_objects(server_hash, status)",
    "CREATE INDEX IF NOT EXISTS idx_research_manifest_job_status ON research_execution_manifests(job_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_manifest_reproducibility ON research_execution_manifests(reproducibility_key, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_feature_flag_versions_name ON feature_flag_versions(flag_name, version)",
    "CREATE INDEX IF NOT EXISTS idx_reliability_slo_created ON reliability_slo_snapshots(environment, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_reliability_drills_created ON reliability_drill_runs(scenario, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ux_audit_runs_created ON ux_audit_runs(platform, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ux_evidence_created ON ux_evidence_packages(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_packages_status_created ON operations_release_packages(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_reviews_package_stage ON operations_package_reviews(package_id, stage, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_replays_package_created ON operations_replay_runs(package_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_monitor_created ON operations_monitor_snapshots(environment, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_incidents_status_created ON operations_incidents(status, severity, reported_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_notifications_due ON operations_incident_notifications(status, next_attempt_at)",
    "CREATE INDEX IF NOT EXISTS idx_operations_evidence_created ON operations_evidence_packages(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_cases_participant_status ON therapeutic_assessment_cases(participant_user_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_cases_assignee_status ON therapeutic_assessment_cases(assigned_researcher_id, status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_feedback_case_version ON therapeutic_assessment_feedback_versions(case_id, version_no)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_feedback_delivery_case ON therapeutic_assessment_feedback_deliveries(case_id, sent_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_feedback_response_case ON therapeutic_assessment_feedback_responses(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_evidence_case_kind ON therapeutic_assessment_evidence_items(case_id, kind, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_evidence_actor_idempotency ON therapeutic_assessment_evidence_items(author_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_data_case_status ON therapeutic_assessment_data_items(case_id, status, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_data_provider_idempotency ON therapeutic_assessment_data_items(provider_user_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_consent_actor_idempotency ON therapeutic_assessment_data_consents(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_drafts_participant_updated ON therapeutic_assessment_participant_drafts(participant_user_id, updated_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_drafts_actor_idempotency ON therapeutic_assessment_participant_drafts(participant_user_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_draft_events_draft_created ON therapeutic_assessment_participant_draft_events(draft_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_safety_case_state ON therapeutic_assessment_safety_events(case_id, state, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_actions_case_created ON therapeutic_assessment_actions(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_authorizations_user_task ON therapeutic_assessment_authorizations(user_id, task_code, status, expires_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_authorization_event_idempotency ON therapeutic_assessment_authorization_events(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_quality_reviews_status_due ON therapeutic_assessment_quality_reviews(status, due_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_quality_reviews_case ON therapeutic_assessment_quality_reviews(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_quality_incidents_status_created ON therapeutic_assessment_quality_incidents(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_quality_incidents_case ON therapeutic_assessment_quality_incidents(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_stop_incidents_status_created ON therapeutic_assessment_stop_incidents(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_recovery_evidence_incident_status ON therapeutic_assessment_recovery_evidence(incident_id, status, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_recovery_verifier_idempotency ON therapeutic_assessment_recovery_evidence(verified_by, verification_idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_quality_event_idempotency ON therapeutic_assessment_quality_events(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_contract_snapshots_created ON therapeutic_assessment_contract_snapshots(status, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_work_queue_status_due ON therapeutic_assessment_work_queue(status, due_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_work_queue_case ON therapeutic_assessment_work_queue(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_duty_user_status ON therapeutic_assessment_duty_shifts(user_id, status, starts_at, expires_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_queue_event_idempotency ON therapeutic_assessment_queue_events(actor_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_therapeutic_duty_event_idempotency ON therapeutic_assessment_duty_events(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_publication_candidates_status_updated ON publication_candidates(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_publication_candidates_subject ON publication_candidates(subject_type, subject_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_publication_gate_checks_candidate ON publication_gate_checks(candidate_id, attempt_no)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_events_actor_idempotency ON publication_candidate_events(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_review_cases_status_updated ON ai_qa_review_cases(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_review_cases_subject ON ai_qa_review_cases(subject_type, subject_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ai_qa_review_actions_case_created ON ai_qa_review_actions(review_case_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_qa_review_actions_actor_idempotency ON ai_qa_review_actions(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_ta_release_evidence_type_status ON therapeutic_assessment_release_evidence(evidence_type, environment, status)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_ta_release_runs_actor_idempotency ON therapeutic_assessment_release_gate_runs(evaluated_by, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_ta_release_checks_run_gate ON therapeutic_assessment_release_gate_checks(run_id, gate_name)",
    "CREATE INDEX IF NOT EXISTS idx_therapeutic_events_case_created ON therapeutic_assessment_events(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ta_launch_screenings_case ON therapeutic_assessment_launch_screenings(case_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ta_launch_screenings_participant ON therapeutic_assessment_launch_screenings(participant_user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_ta_child_safeguards_guardian ON therapeutic_assessment_child_safeguards(guardian_user_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_ta_child_safeguards_child ON therapeutic_assessment_child_safeguards(child_user_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_ta_multi_party_status ON therapeutic_assessment_multi_party_safeguards(status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_ta_ai_assist_case_status ON therapeutic_assessment_ai_assist_candidates(case_id, status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_computation_auth_dataset_subject ON computation_authorization_snapshots(dataset_id, subject_hash)",
    "CREATE INDEX IF NOT EXISTS idx_computation_lineage_parent ON computation_lineage_edges(parent_resource_type, parent_resource_id)",
    "CREATE INDEX IF NOT EXISTS idx_computation_lineage_child ON computation_lineage_edges(child_resource_type, child_resource_id)",
    "CREATE INDEX IF NOT EXISTS idx_computation_tombstone_subject ON computation_deletion_tombstones(subject_hash)",
    "CREATE INDEX IF NOT EXISTS idx_computation_holds_scope ON computation_legal_holds(scope_type, scope_id, released_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_goals_client_submission ON goals(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_diaries_client_submission ON emotion_diaries(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_supervision_client_submission ON supervision_requests(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_checkins_client_submission ON checkins(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_assessment_results_client_submission ON assessment_results(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_parent_assessments_client_submission ON parent_assessment_submissions(user_id, client_submission_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_enrollment_assessment_unique ON relationship_pilot_enrollments(assessment_result_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_report_version_unique ON relationship_screening_reports(enrollment_id, version)",
    "CREATE INDEX IF NOT EXISTS idx_relationship_enrollment_assigned ON relationship_pilot_enrollments(assigned_researcher_id)",
    "CREATE INDEX IF NOT EXISTS idx_research_scope_actor_status ON research_scope_assignments(actor_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_research_scope_enrollment_status ON research_scope_assignments(enrollment_id, status)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_scope_assigner_idempotency ON research_scope_assignments(assigned_by, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_scope_action_actor_idempotency ON research_scope_assignment_actions(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_research_delivery_enrollment_status ON research_delivery_workflows(enrollment_id, status, updated_at)",
    "CREATE INDEX IF NOT EXISTS idx_research_delivery_user_status ON research_delivery_workflows(user_id, status, updated_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_delivery_create_idempotency ON research_delivery_workflows(actor_id, create_idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_delivery_version_unique ON research_delivery_versions(workflow_id, version_no)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_research_delivery_event_idempotency ON research_delivery_events(actor_id, idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_messages_delivery ON messages(delivery_id, delivery_version)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_task_idempotency_unique ON relationship_pilot_tasks(user_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_relationship_longitudinal_idempotency_unique ON relationship_longitudinal_entries(user_id, idempotency_key)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_out_trade_no_unique ON orders(out_trade_no)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_orders_user_idempotency ON orders(user_id, client_idempotency_key)",
    "CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_entitlements_user_type_status ON entitlements(user_id, entitlement_type, status)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_entitlements_order_type ON entitlements(source_order_id, entitlement_type)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_refunds_out_refund_no ON refunds(out_refund_no)",
    "CREATE INDEX IF NOT EXISTS idx_refunds_order_status ON refunds(order_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_refunds_user_created ON refunds(user_id, created_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_product_events_key ON product_events(event_key)",
    "CREATE INDEX IF NOT EXISTS idx_product_events_anon ON product_events(anon_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_product_events_user ON product_events(user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_product_events_channel_name ON product_events(channel, event_name, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_self_delete_user_status ON privacy_self_delete_requests(user_id, status)",
    "CREATE INDEX IF NOT EXISTS idx_self_delete_status_scheduled ON privacy_self_delete_requests(status, scheduled_delete_at)",
]

IDENTITY_UNIQUE_INDEX_SQL = [
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(username)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_wechat_openid_unique ON users(wechat_openid)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_wechat_unionid ON users(wechat_unionid)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_wechat_oa_openid ON users(wechat_oa_openid)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_hash_unique ON users(phone_hash)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_credential_receipt_unique ON users(credential_receipt_id)",
]
