FROM python:3.11-slim@sha256:bab1b7ef4b450c81002278d035eff85ebe394ae94df904f7a3ba14f7e16e487b

WORKDIR /app

RUN apt-get update \
    && apt-get install --no-install-recommends --only-upgrade -y libpcre2-8-0 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements-prod.txt /app/backend/requirements-prod.txt
RUN pip install --no-cache-dir setuptools==82.0.0 \
    && pip install --no-cache-dir -r /app/backend/requirements-prod.txt \
    && pip check

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV APP_ENV=production
ENV DEPLOYMENT_CHANNEL=public_2c
ENV TRUST_PROXY_HOPS=1
ENV HOME=/app/data
ENV CONTENT_DIR=/app/content
ENV MAX_REQUEST_BODY_BYTES=1048576

# The production image is deliberately fail-closed. Database credentials,
# application secrets and approved production capabilities are injected only
# by the deployment platform at runtime.
ENV PRODUCTION_FEATURES_UNLOCKED=0 \
    CONTENT_GOVERNANCE_PUBLISH_ENABLED=0 \
    PRIVACY_EXECUTION_ENABLED=0 \
    PRIVACY_PRODUCTION_EXECUTION_ENABLED=0 \
    RESEARCH_OPERATIONS_WRITE_ENABLED=0 \
    AI_QA_ENABLED=0 \
    AI_QA_SANDBOX_ENABLED=0 \
    AI_QA_REAL_PROVIDER_ENABLED=0 \
    OFFLINE_EXTERNAL_INGEST_ENABLED=0 \
    OFFLINE_PRODUCTION_REPLACEMENT_ALLOWED=0 \
    RELIABILITY_FAULT_INJECTION_ENABLED=0 \
    OPERATIONS_PRODUCTION_RELEASE_ENABLED=0 \
    COMMERCE_ENABLED=0 \
    TRUST_CLOUDBASE_IDENTITY_HEADERS=0 \
    STRICT_RESEARCH_EXPORT_OPT_IN=1

COPY backend /app/backend
COPY content /app/content
COPY shared /app/shared
COPY config/rc0810/database_profiles.json /app/config/rc0810/database_profiles.json
COPY config/rc0810/operations_reliability_policy.json config/rc0810/research_execution_manifest_policy.json config/rc0810/database_recovery_policy.json /app/config/rc0810/
COPY deploy/verify_rc0810_f03_images.py /app/verify_rc0810_f03_images.py

RUN addgroup --system safehome \
    && adduser --system --ingroup safehome safehome \
    && mkdir -p /app/data \
    && chown -R safehome:safehome /app/data

WORKDIR /app/backend

USER safehome

ENTRYPOINT ["python", "/app/verify_rc0810_f03_images.py", "--entrypoint", "--profile", "production", "--"]
CMD ["gunicorn", "-c", "gunicorn.conf.py", "wsgi:app"]
