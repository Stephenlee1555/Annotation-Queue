from datetime import datetime
from typing import Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, model_validator


class TracingProjectBase(BaseModel):
    name: str


class TracingProjectCreate(TracingProjectBase):
    pass


class TracingProject(TracingProjectBase):
    id: UUID
    created_at: datetime
    modified_at: datetime

    model_config = ConfigDict(from_attributes=True)


class TraceBase(BaseModel):
    project_id: UUID
    inputs: dict | None = None
    outputs: dict | None = None
    trace_metadata: dict | None = None
    start_time: datetime
    end_time: datetime | None = None


class TraceCreate(TraceBase):
    pass


class Trace(TraceBase):
    id: UUID

    model_config = ConfigDict(from_attributes=True)


class TraceQueryRequest(BaseModel):
    trace_ids: list[UUID] | None = None
    project_id: UUID | None = None
    session_id: str | None = None


class QueueBase(BaseModel):
    name: str


class QueueCreate(QueueBase):
    pass


class QueueUpdate(BaseModel):
    name: str | None = None


class Queue(QueueBase):
    id: UUID
    created_at: datetime
    modified_at: datetime
    pending_count: int
    in_progress_count: int = 0
    completed_count: int = 0

    model_config = ConfigDict(from_attributes=True)


class QueueRubricItemBase(BaseModel):
    feedback_key: str
    description: str


class QueueRubricItemCreate(QueueRubricItemBase):
    pass


class QueueRubricItemUpdate(BaseModel):
    description: str | None = None


class QueueRubricItem(QueueRubricItemBase):
    id: UUID
    queue_id: UUID

    model_config = ConfigDict(from_attributes=True)


class QueuePopulateRequest(BaseModel):
    trace_ids: list[UUID]


class QueueEntryBase(BaseModel):
    trace_id: UUID
    queue_id: UUID


class QueueEntry(QueueEntryBase):
    id: UUID
    status: str
    added_at: datetime
    reserved_by: str | None = None
    reserved_at: datetime | None = None
    completed_at: datetime | None = None
    trace: Trace

    model_config = ConfigDict(from_attributes=True)


class FeedbackSpanMixin(BaseModel):
    """Optional reference to a text span inside the trace's JSON.

    span_path is a list of keys/indices addressing a string value, whose first
    element is the trace section ("inputs" or "outputs"), e.g.
    ["outputs", "answer"]. span_start_index/span_end_index are character
    offsets into that string (end exclusive).
    """

    span_path: list[str | int] | None = None
    span_start_index: int | None = None
    span_end_index: int | None = None

    @model_validator(mode="after")
    def validate_span(self) -> Self:
        has_indices = self.span_start_index is not None or self.span_end_index is not None
        if has_indices:
            if self.span_path is None:
                raise ValueError("span_start_index/span_end_index require span_path")
            if self.span_start_index is None or self.span_end_index is None:
                raise ValueError("span_start_index and span_end_index must be provided together")
            if self.span_start_index < 0 or self.span_end_index < self.span_start_index:
                raise ValueError("span indices must satisfy 0 <= span_start_index <= span_end_index")
        return self


class FeedbackCreate(FeedbackSpanMixin):
    trace_id: UUID
    key: str
    score: float | None = None
    comment: str | None = None


class FeedbackUpdate(FeedbackSpanMixin):
    score: float | None = None
    comment: str | None = None


class Feedback(FeedbackSpanMixin):
    id: UUID
    trace_id: UUID
    key: str
    score: float | None = None
    comment: str | None = None
    created_at: datetime
    modified_at: datetime

    model_config = ConfigDict(from_attributes=True)
