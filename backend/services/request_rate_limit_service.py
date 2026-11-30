"""Shared request protection using optional Redis or dedicated database buckets."""

from contextlib import closing
from datetime import datetime, timezone
import random
import time

from database import get_connection, new_id
from services import redis_service


def increment_db_limit(conn, *, dimension, dimension_hash, window_key, timestamp):
    params = (new_id('request_limit'), dimension, dimension_hash, window_key,
              timestamp, timestamp, timestamp)
    if getattr(conn, 'provider', 'sqlite') == 'mysql':
        update = '''ON DUPLICATE KEY UPDATE attempt_count = attempt_count + 1,
            last_attempt_at = VALUES(last_attempt_at), updated_at = VALUES(updated_at)'''
    else:
        update = '''ON CONFLICT(dimension, dimension_hash, window_key) DO UPDATE SET
            attempt_count = rate_limit_buckets.attempt_count + 1,
            last_attempt_at = excluded.last_attempt_at, updated_at = excluded.updated_at'''
    conn.execute('''INSERT INTO rate_limit_buckets
        (id, dimension, dimension_hash, window_key, attempt_count,
         last_attempt_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?) ''' + update, params)
    row = conn.execute('''SELECT attempt_count FROM rate_limit_buckets
        WHERE dimension = ? AND dimension_hash = ? AND window_key = ?''',
        (dimension, dimension_hash, window_key)).fetchone()
    return int(row['attempt_count'])


def purge_expired_rate_limit_buckets(dimension, *, cutoff=None):
    """Delete only expired windows of one dimension in a separate transaction."""
    if cutoff is None:
        cutoff = datetime.fromtimestamp(int(time.time()) - 86400, timezone.utc).isoformat()
    with closing(get_connection()) as conn:
        try:
            delete_target = (
                'rate_limit_buckets FROM rate_limit_buckets FORCE INDEX (idx_rate_limit_buckets_dim_window)'
                if getattr(conn, 'provider', 'sqlite') == 'mysql'
                else 'FROM rate_limit_buckets INDEXED BY idx_rate_limit_buckets_dim_window'
            )
            cursor = conn.execute(
                f'''DELETE {delete_target}
                WHERE dimension = ? AND window_key < ?''', (dimension, cutoff)
            )
            conn.commit()
            return cursor.rowcount
        except Exception:
            conn.rollback()
            raise


def rate_limit(key, *, limit, window_seconds, fail_open: bool = False, cleanup_probability=0.01):
    """Prefer available Redis; otherwise count in a committed database transaction.

    Callers pass a namespaced, already hashed identity, never a raw IP or token.
    Sampled cleanup is independent of the request's counter transaction.
    """
    dimension, digest = key.split(':', 1)
    limit, window_seconds = max(1, int(limit)), max(1, int(window_seconds))
    if redis_service.settings()['enabled']:
        try:
            decision = redis_service.rate_limit(
                key, limit=limit, window_seconds=window_seconds, unavailable_policy='deny'
            )
            if decision.get('available'):
                return decision
        except Exception:
            pass
    now = int(time.time())
    start = now // window_seconds * window_seconds
    timestamp = datetime.fromtimestamp(now, timezone.utc).isoformat()
    window_key = datetime.fromtimestamp(start, timezone.utc).isoformat()
    decision = {'available': False, 'allowed': fail_open, 'limit': limit,
                'remaining': limit if fail_open else 0, 'retry_after': max(1, start + window_seconds - now),
                'reason': 'database_unavailable'}
    try:
        with closing(get_connection()) as conn:
            try:
                count = increment_db_limit(conn, dimension=dimension,
                    dimension_hash=digest, window_key=window_key, timestamp=timestamp)
                conn.commit()
            except Exception:
                conn.rollback()
                raise
        decision.update(available=True, allowed=count <= limit,
                        remaining=max(0, limit - count),
                        reason='allowed' if count <= limit else 'rate_limited')
    except Exception:
        return decision
    if random.random() < cleanup_probability:
        cutoff = datetime.fromtimestamp(min(now - 86400, start), timezone.utc).isoformat()
        try:
            purge_expired_rate_limit_buckets(dimension, cutoff=cutoff)
        except Exception:
            pass
    return decision
