"""Add entry reservations and feedback spans

Revision ID: 7f2b9c1d4e8a
Revises: 0a3a5ead7ef5
Create Date: 2026-07-17 12:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7f2b9c1d4e8a"
down_revision: str | Sequence[str] | None = "0a3a5ead7ef5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # Track who has reserved an entry (status = 'in_progress') and when,
    # plus when it was completed. Completed entries are now kept (not deleted)
    # so the queue retains an audit trail.
    op.execute("""
        ALTER TABLE queue_entries
            ADD COLUMN reserved_by VARCHAR(255),
            ADD COLUMN reserved_at TIMESTAMPTZ,
            ADD COLUMN completed_at TIMESTAMPTZ
    """)
    op.execute("""
        CREATE INDEX ix_queue_entries_queue_id_reserved_by
        ON queue_entries(queue_id, reserved_by)
        WHERE status = 'in_progress'
    """)

    # Feedback can optionally reference a text span inside the trace's JSON.
    # span_path is a JSON array of keys/indices, e.g. ["outputs", "answer"],
    # whose first element is the trace section ("inputs" or "outputs").
    # span_start_index/span_end_index are character offsets into the string
    # value at that path (end exclusive).
    op.execute("""
        ALTER TABLE feedback
            ADD COLUMN span_path JSONB,
            ADD COLUMN span_start_index INTEGER,
            ADD COLUMN span_end_index INTEGER
    """)


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("""
        ALTER TABLE feedback
            DROP COLUMN IF EXISTS span_path,
            DROP COLUMN IF EXISTS span_start_index,
            DROP COLUMN IF EXISTS span_end_index
    """)
    op.execute("DROP INDEX IF EXISTS ix_queue_entries_queue_id_reserved_by")
    op.execute("""
        ALTER TABLE queue_entries
            DROP COLUMN IF EXISTS reserved_by,
            DROP COLUMN IF EXISTS reserved_at,
            DROP COLUMN IF EXISTS completed_at
    """)
