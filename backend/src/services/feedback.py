"""Business logic for feedback."""

from typing import Any
from uuid import UUID

import asyncpg
import orjson

from src import schemas
from src.sql_utils import prepare_query

FEEDBACK_RETURNING = (
    "id, trace_id, key, score, comment, span_path, span_start_index, span_end_index, created_at, modified_at"
)


def parse_feedback_row(row: asyncpg.Record) -> dict:
    """Convert a feedback row to a dict, deserializing the span_path JSONB."""
    result = dict(row)
    if result.get("span_path") and isinstance(result["span_path"], str):
        result["span_path"] = orjson.loads(result["span_path"])
    return result


def _serialize_span_path(span_path: list[str | int] | None) -> str | None:
    return orjson.dumps(span_path).decode() if span_path is not None else None


async def create_feedback_batch(
    conn: asyncpg.Connection,
    feedback_batch: list[schemas.FeedbackCreate],
) -> list[dict] | None:
    """Create multiple feedback items at once."""
    if not feedback_batch:
        return None  # Signal empty batch error

    # Validate all trace_ids exist
    trace_ids = {fb.trace_id for fb in feedback_batch}
    query, params = prepare_query(
        """
        SELECT id FROM traces
        WHERE id = ANY($trace_ids::uuid[])
        """,
        trace_ids=list(trace_ids),
    )
    traces = await conn.fetch(query, *params)
    found_trace_ids = {row["id"] for row in traces}
    missing_trace_ids = trace_ids - found_trace_ids
    if missing_trace_ids:
        return None, missing_trace_ids  # Signal missing traces

    # Insert all feedback items in batch
    rows = await conn.fetch(
        f"""
        INSERT INTO feedback (trace_id, key, score, comment, span_path, span_start_index, span_end_index)
        SELECT * FROM UNNEST(
            $1::uuid[], $2::text[], $3::float[], $4::text[], $5::jsonb[], $6::int[], $7::int[]
        )
        RETURNING {FEEDBACK_RETURNING}
        """,
        [fb.trace_id for fb in feedback_batch],
        [fb.key for fb in feedback_batch],
        [fb.score for fb in feedback_batch],
        [fb.comment for fb in feedback_batch],
        [_serialize_span_path(fb.span_path) for fb in feedback_batch],
        [fb.span_start_index for fb in feedback_batch],
        [fb.span_end_index for fb in feedback_batch],
    )

    return [parse_feedback_row(row) for row in rows]


async def get_feedback(conn: asyncpg.Connection, feedback_id: UUID) -> dict | None:
    """Get a specific feedback item by ID."""
    query, params = prepare_query(
        f"""
        SELECT {FEEDBACK_RETURNING}
        FROM feedback
        WHERE id = $feedback_id
        """,
        feedback_id=feedback_id,
    )
    row = await conn.fetchrow(query, *params)
    return parse_feedback_row(row) if row else None


async def update_feedback(
    conn: asyncpg.Connection,
    feedback_id: UUID,
    feedback_update: schemas.FeedbackUpdate,
) -> dict | None:
    """
    Update a feedback item. Only fields explicitly provided in the request are
    updated; passing an explicit null clears the field (e.g. removing a
    highlight by setting span_path/indices to null).
    """
    updates: dict[str, Any] = feedback_update.model_dump(exclude_unset=True)

    if not updates:
        return None  # Signal no fields to update

    if "span_path" in updates:
        updates["span_path"] = _serialize_span_path(updates["span_path"])

    # Build SET clause with named parameters
    set_clauses = [f"{field} = ${field}" for field in updates]
    set_clauses.append("modified_at = NOW()")

    query_str = f"""
        UPDATE feedback
        SET {", ".join(set_clauses)}
        WHERE id = $feedback_id
        RETURNING {FEEDBACK_RETURNING}
    """

    params_dict = dict(updates)
    params_dict["feedback_id"] = feedback_id

    query, params = prepare_query(query_str, **params_dict)
    row = await conn.fetchrow(query, *params)
    if not row:
        return False  # Signal not found

    return parse_feedback_row(row)


async def delete_feedback(conn: asyncpg.Connection, feedback_id: UUID) -> bool:
    """Delete a feedback item. Returns True if deleted, False if not found."""
    query, params = prepare_query(
        """
        DELETE FROM feedback
        WHERE id = $feedback_id
        """,
        feedback_id=feedback_id,
    )
    result = await conn.execute(query, *params)
    return result != "DELETE 0"
