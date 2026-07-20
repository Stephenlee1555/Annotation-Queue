"""Business logic for queues and queue operations."""

from uuid import UUID

import asyncpg
import orjson

from src.sql_utils import prepare_query

# Reservations older than this are considered abandoned (e.g. the annotator
# closed their browser) and can be claimed by other annotators.
RESERVATION_TIMEOUT_MINUTES = 30

QUEUE_WITH_COUNTS_SELECT = """
    SELECT q.id, q.name, q.created_at, q.modified_at,
           COUNT(qe.id) FILTER (WHERE qe.status = 'pending') AS pending_count,
           COUNT(qe.id) FILTER (WHERE qe.status = 'in_progress') AS in_progress_count,
           COUNT(qe.id) FILTER (WHERE qe.status = 'completed') AS completed_count
    FROM queues q
    LEFT JOIN queue_entries qe ON qe.queue_id = q.id
"""


async def create_queue(conn: asyncpg.Connection, name: str) -> dict:
    """Create a new queue."""
    query, params = prepare_query(
        """
        INSERT INTO queues (name)
        VALUES ($name)
        RETURNING id, name, created_at, modified_at,
                  0 AS pending_count, 0 AS in_progress_count, 0 AS completed_count
        """,
        name=name,
    )
    row = await conn.fetchrow(query, *params)
    return dict(row)


async def list_queues(conn: asyncpg.Connection) -> list[dict]:
    """List all queues with entry counts by status."""
    rows = await conn.fetch(
        QUEUE_WITH_COUNTS_SELECT
        + """
        GROUP BY q.id, q.name, q.created_at, q.modified_at
        ORDER BY q.created_at DESC
        """
    )
    return [dict(row) for row in rows]


async def get_queue(conn: asyncpg.Connection, queue_id: UUID) -> dict | None:
    """Get a specific queue by ID with entry counts by status."""
    query, params = prepare_query(
        QUEUE_WITH_COUNTS_SELECT
        + """
        WHERE q.id = $queue_id
        GROUP BY q.id, q.name, q.created_at, q.modified_at
        """,
        queue_id=queue_id,
    )
    row = await conn.fetchrow(query, *params)
    return dict(row) if row else None


async def update_queue(conn: asyncpg.Connection, queue_id: UUID, name: str | None) -> dict | None:
    """Update a queue."""
    if name is None:
        return None  # Signal no fields to update

    query, params = prepare_query(
        """
        UPDATE queues
        SET name = $name, modified_at = NOW()
        WHERE id = $queue_id
        RETURNING id
        """,
        name=name,
        queue_id=queue_id,
    )
    row = await conn.fetchrow(query, *params)
    if not row:
        return False  # False signals not found
    return await get_queue(conn, queue_id)


async def delete_queue(conn: asyncpg.Connection, queue_id: UUID) -> bool:
    """Delete a queue. Returns True if deleted, False if not found."""
    query, params = prepare_query(
        """
        DELETE FROM queues
        WHERE id = $queue_id
        """,
        queue_id=queue_id,
    )
    result = await conn.execute(query, *params)
    return result != "DELETE 0"


async def populate_queue(
    conn: asyncpg.Connection, queue_id: UUID, trace_ids: list[UUID]
) -> tuple[bool, list[UUID] | None]:
    """
    Populate a queue with traces.
    Returns (success, missing_trace_ids).
    - (True, None) if successful
    - (False, None) if queue not found
    - (False, [missing_ids]) if some traces not found
    """
    # Verify queue exists
    query, params = prepare_query(
        "SELECT EXISTS(SELECT 1 FROM queues WHERE id = $queue_id)",
        queue_id=queue_id,
    )
    exists = await conn.fetchval(query, *params)
    if not exists:
        return False, None

    # Verify all traces exist
    query, params = prepare_query(
        "SELECT id FROM traces WHERE id = ANY($trace_ids::uuid[])",
        trace_ids=trace_ids,
    )
    rows = await conn.fetch(query, *params)
    found_trace_ids = {row["id"] for row in rows}
    missing_trace_ids = [tid for tid in trace_ids if tid not in found_trace_ids]

    if missing_trace_ids:
        return False, missing_trace_ids

    # Insert queue entries in batch using executemany
    await conn.executemany(
        """
        INSERT INTO queue_entries (queue_id, trace_id, status)
        VALUES ($1, $2, 'pending')
        """,
        [(queue_id, trace_id) for trace_id in trace_ids],
    )

    return True, None


def _entry_row_to_dict(row: asyncpg.Record) -> dict:
    """Convert a queue_entries + traces join row into a QueueEntry dict."""
    result = dict(row)
    trace_data = {
        "id": result["trace_id"],
        "project_id": result["project_id"],
        "inputs": result["inputs"],
        "outputs": result["outputs"],
        "trace_metadata": result["trace_metadata"],
        "start_time": result["start_time"],
        "end_time": result["end_time"],
    }

    # Convert JSON strings to dicts
    for field in ["inputs", "outputs", "trace_metadata"]:
        if trace_data[field] and isinstance(trace_data[field], str):
            trace_data[field] = orjson.loads(trace_data[field])

    return {
        "id": result["id"],
        "trace_id": result["trace_id"],
        "queue_id": result["queue_id"],
        "status": result["status"],
        "added_at": result["added_at"],
        "reserved_by": result["reserved_by"],
        "reserved_at": result["reserved_at"],
        "completed_at": result["completed_at"],
        "trace": trace_data,
    }


ENTRY_WITH_TRACE_SELECT = """
    SELECT qe.id, qe.trace_id, qe.queue_id, qe.status, qe.added_at,
           qe.reserved_by, qe.reserved_at, qe.completed_at,
           t.project_id, t.inputs, t.outputs,
           t.trace_metadata, t.start_time, t.end_time
    FROM queue_entries qe
    JOIN traces t ON t.id = qe.trace_id
"""


async def get_next_entry(conn: asyncpg.Connection, queue_id: UUID, annotator_id: str) -> dict | None:
    """
    Get the next entry from a queue for the given annotator, reserving it.

    Opening an entry marks it 'in_progress' and records who reserved it, so
    other annotators never see it. If the annotator already holds an
    in-progress entry in this queue, that same entry is returned (reopening
    the page is idempotent). Otherwise the oldest pending entry is claimed
    atomically (FOR UPDATE SKIP LOCKED protects against concurrent claims).
    Reservations older than RESERVATION_TIMEOUT_MINUTES are treated as
    abandoned and can be reclaimed.

    Returns the entry dict, None if nothing is available, or False if the
    queue doesn't exist.
    """
    # Verify queue exists
    query, params = prepare_query(
        "SELECT EXISTS(SELECT 1 FROM queues WHERE id = $queue_id)",
        queue_id=queue_id,
    )
    exists = await conn.fetchval(query, *params)
    if not exists:
        return False  # Signal queue not found

    async with conn.transaction():
        # 1. If this annotator already has an entry reserved, return it.
        query, params = prepare_query(
            ENTRY_WITH_TRACE_SELECT
            + """
            WHERE qe.queue_id = $queue_id
              AND qe.status = 'in_progress'
              AND qe.reserved_by = $annotator_id
            ORDER BY qe.added_at
            LIMIT 1
            """,
            queue_id=queue_id,
            annotator_id=annotator_id,
        )
        row = await conn.fetchrow(query, *params)
        if row:
            return _entry_row_to_dict(row)

        # 2. Otherwise claim the oldest available entry (FIFO).
        query, params = prepare_query(
            """
            UPDATE queue_entries
            SET status = 'in_progress', reserved_by = $annotator_id, reserved_at = NOW()
            WHERE id = (
                SELECT id
                FROM queue_entries
                WHERE queue_id = $queue_id
                  AND (
                    status = 'pending'
                    OR (status = 'in_progress'
                        AND reserved_at < NOW() - make_interval(mins => $timeout_minutes))
                  )
                ORDER BY added_at
                LIMIT 1
                FOR UPDATE SKIP LOCKED
            )
            RETURNING id
            """,
            annotator_id=annotator_id,
            queue_id=queue_id,
            timeout_minutes=RESERVATION_TIMEOUT_MINUTES,
        )
        claimed = await conn.fetchrow(query, *params)
        if not claimed:
            return None  # Signal no available entries

        query, params = prepare_query(
            ENTRY_WITH_TRACE_SELECT + " WHERE qe.id = $entry_id",
            entry_id=claimed["id"],
        )
        row = await conn.fetchrow(query, *params)
        return _entry_row_to_dict(row)


async def complete_entry(conn: asyncpg.Connection, queue_id: UUID, entry_id: UUID) -> tuple[bool, str]:
    """
    Mark a queue entry as completed. The entry is kept (not deleted) so the
    queue retains a record of completed work; completed entries are never
    served by get_next_entry.

    Returns (success, message).
    - (True, "") if successful
    - (False, "queue_not_found") if queue doesn't exist
    - (False, "entry_not_found") if entry doesn't exist or doesn't belong to queue
    """
    # Verify queue exists
    query, params = prepare_query(
        "SELECT EXISTS(SELECT 1 FROM queues WHERE id = $queue_id)",
        queue_id=queue_id,
    )
    exists = await conn.fetchval(query, *params)
    if not exists:
        return False, "queue_not_found"

    query, params = prepare_query(
        """
        UPDATE queue_entries
        SET status = 'completed', completed_at = NOW()
        WHERE id = $entry_id AND queue_id = $queue_id
        """,
        entry_id=entry_id,
        queue_id=queue_id,
    )
    result = await conn.execute(query, *params)

    if result == "UPDATE 0":
        return False, "entry_not_found"

    return True, ""


async def requeue_entry(conn: asyncpg.Connection, queue_id: UUID, entry_id: UUID) -> tuple[bool, str]:
    """
    Requeue an entry: reset status to pending, release any reservation, and
    move it to the back of the queue (added_at = NOW()). Used to "skip" an
    entry or release it when an annotator leaves without completing.

    Returns (success, message).
    - (True, "") if successful
    - (False, "queue_not_found") if queue doesn't exist
    - (False, "entry_not_found") if entry doesn't exist or doesn't belong to queue
    """
    # Verify queue exists
    query, params = prepare_query(
        "SELECT EXISTS(SELECT 1 FROM queues WHERE id = $queue_id)",
        queue_id=queue_id,
    )
    exists = await conn.fetchval(query, *params)
    if not exists:
        return False, "queue_not_found"

    query, params = prepare_query(
        """
        UPDATE queue_entries
        SET status = 'pending', reserved_by = NULL, reserved_at = NULL,
            completed_at = NULL, added_at = NOW()
        WHERE id = $entry_id AND queue_id = $queue_id
        """,
        entry_id=entry_id,
        queue_id=queue_id,
    )
    result = await conn.execute(query, *params)

    if result == "UPDATE 0":
        return False, "entry_not_found"

    return True, ""
