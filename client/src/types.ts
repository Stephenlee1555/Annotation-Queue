export type TracingProject = {
  id: string;
  name: string;
  created_at: string;
  modified_at: string;
};

export type Trace = {
  id: string;
  project_id: string;
  inputs: Record<string, unknown> | null;
  outputs: Record<string, unknown> | null;
  trace_metadata: Record<string, unknown> | null;
  start_time: string;
  end_time: string | null;
};

export type Queue = {
  id: string;
  name: string;
  created_at: string;
  modified_at: string;
  pending_count: number;
  in_progress_count: number;
  completed_count: number;
};

export type QueueEntry = {
  id: string;
  trace_id: string;
  queue_id: string;
  status: string;
  added_at: string;
  reserved_by: string | null;
  reserved_at: string | null;
  completed_at: string | null;
  trace: Trace;
};

export type QueueRubricItem = {
  id: string;
  queue_id: string;
  feedback_key: string;
  description: string;
};

/**
 * A reference to a text span inside a trace's JSON. `span_path` addresses a
 * string value; its first element is the trace section ("inputs" | "outputs"),
 * e.g. ["outputs", "answer"]. Indices are character offsets into that string
 * (end exclusive).
 */
export type SpanPath = (string | number)[];

export type Feedback = {
  id: string;
  trace_id: string;
  key: string;
  score: number | null;
  comment: string | null;
  span_path: SpanPath | null;
  span_start_index: number | null;
  span_end_index: number | null;
  created_at: string;
  modified_at: string;
};

export type FeedbackCreate = {
  trace_id: string;
  key: string;
  score?: number | null;
  comment?: string | null;
  span_path?: SpanPath | null;
  span_start_index?: number | null;
  span_end_index?: number | null;
};

export type FeedbackUpdate = {
  score?: number | null;
  comment?: string | null;
  span_path?: SpanPath | null;
  span_start_index?: number | null;
  span_end_index?: number | null;
};
