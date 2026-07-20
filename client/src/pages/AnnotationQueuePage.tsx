import { ArrowLeft, CheckCircle2, Clock, Inbox, SkipForward } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { JsonViewer, type Highlight, type SpanSelection } from "../components/JsonViewer";
import { RubricSidebar } from "../components/RubricSidebar";
import {
  useCompleteQueueEntry,
  useQueue,
  useQueueNextEntry,
  useQueueRubric,
  useRequeueEntry,
  useSubmitFeedback,
  useTraceFeedback,
  useUpdateFeedback,
} from "../hooks/useApi";
import { apiErrorDetail } from "../lib/api";
import type { Feedback, SpanPath } from "../types";

type TraceSection = "inputs" | "outputs";

/** A pending (unsaved) highlight: a selection plus the section it was made in. */
export type DraftSpan = {
  section: TraceSection;
  path: SpanPath;
  start: number;
  end: number;
  text: string;
};

function feedbackToHighlights(feedback: Feedback[], section: TraceSection): Highlight[] {
  return feedback
    .filter((f) => f.span_path && f.span_path[0] === section && f.span_start_index != null && f.span_end_index != null)
    .map((f) => ({
      path: f.span_path!.slice(1),
      start: f.span_start_index!,
      end: f.span_end_index!,
      feedbackKey: f.key,
      score: f.score,
      comment: f.comment,
    }));
}

export function AnnotationQueuePage() {
  const { queueId } = useParams<{ queueId: string }>();
  const { queue, isLoading: isLoadingQueue, mutate: mutateQueue } = useQueue(queueId || null);
  const { rubric } = useQueueRubric(queueId || null);
  const { entry, isLoading: isLoadingEntry, mutate: mutateEntry } = useQueueNextEntry(queueId || null);
  const { feedback, mutate: mutateFeedback } = useTraceFeedback(entry?.trace_id || null);

  const { trigger: submitFeedback, isMutating: isSubmitting } = useSubmitFeedback();
  const { trigger: updateFeedback, isMutating: isUpdating } = useUpdateFeedback();
  const { trigger: completeEntry, isMutating: isCompleting } = useCompleteQueueEntry();
  const { trigger: requeueEntry, isMutating: isRequeuing } = useRequeueEntry();

  // Editing state for the currently open rubric item
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [draftScore, setDraftScore] = useState("");
  const [draftComment, setDraftComment] = useState("");
  const [draftSpan, setDraftSpan] = useState<DraftSpan | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Latest feedback per key (the API returns newest first)
  const feedbackByKey = useMemo(() => {
    const map = new Map<string, Feedback>();
    for (const f of feedback) {
      if (!map.has(f.key)) map.set(f.key, f);
    }
    return map;
  }, [feedback]);

  const resetDrafts = () => {
    setActiveKey(null);
    setDraftScore("");
    setDraftComment("");
    setDraftSpan(null);
    setError(null);
  };

  const handleActivate = (key: string | null) => {
    setActiveKey(key);
    setError(null);
    if (key === null) {
      setDraftScore("");
      setDraftComment("");
      setDraftSpan(null);
      return;
    }
    // Seed the editor with any existing feedback for this key
    const existing = feedbackByKey.get(key);
    setDraftScore(existing?.score != null ? String(existing.score) : "");
    setDraftComment(existing?.comment ?? "");
    if (existing?.span_path && existing.span_start_index != null && existing.span_end_index != null) {
      const section = existing.span_path[0] as TraceSection;
      const path = existing.span_path.slice(1);
      let value: unknown = entry?.trace[section];
      for (const step of path) {
        value = value != null && typeof value === "object" ? (value as Record<string | number, unknown>)[step] : undefined;
      }
      setDraftSpan({
        section,
        path,
        start: existing.span_start_index,
        end: existing.span_end_index,
        text: typeof value === "string" ? value.slice(existing.span_start_index, existing.span_end_index) : "",
      });
    } else {
      setDraftSpan(null);
    }
  };

  const handleSelectSpan = (section: TraceSection) => (selection: SpanSelection) => {
    // Selections only become highlights while a rubric item is being edited
    if (!activeKey) return;
    setDraftSpan({ section, ...selection });
  };

  const handleSave = async () => {
    if (!entry || !activeKey) return;
    setError(null);

    const score = draftScore.trim() === "" ? null : Number(draftScore);
    if (score !== null && Number.isNaN(score)) return;

    const spanFields = draftSpan
      ? {
          span_path: [draftSpan.section, ...draftSpan.path],
          span_start_index: draftSpan.start,
          span_end_index: draftSpan.end,
        }
      : { span_path: null, span_start_index: null, span_end_index: null };

    try {
      const existing = feedbackByKey.get(activeKey);
      if (existing) {
        await updateFeedback({
          feedbackId: existing.id,
          update: { score, comment: draftComment.trim() === "" ? null : draftComment, ...spanFields },
        });
      } else {
        await submitFeedback([
          {
            trace_id: entry.trace_id,
            key: activeKey,
            score,
            comment: draftComment.trim() === "" ? null : draftComment,
            ...spanFields,
          },
        ]);
      }
      await mutateFeedback();
      resetDrafts();
    } catch (e) {
      setError(apiErrorDetail(e) ?? "Failed to save feedback. Please try again.");
    }
  };

  const handleComplete = async () => {
    if (!entry || !queueId) return;
    setError(null);
    try {
      await completeEntry({ queueId, entryId: entry.id });
      resetDrafts();
      await Promise.all([mutateEntry(), mutateQueue()]);
    } catch (e) {
      setError(apiErrorDetail(e) ?? "Failed to complete entry.");
    }
  };

  const handleSkip = async () => {
    if (!entry || !queueId) return;
    setError(null);
    try {
      await requeueEntry({ queueId, entryId: entry.id });
      resetDrafts();
      await Promise.all([mutateEntry(), mutateQueue()]);
    } catch (e) {
      setError(apiErrorDetail(e) ?? "Failed to skip entry.");
    }
  };

  // Saved highlights from feedback, plus the in-progress draft highlight
  const highlightsFor = (section: TraceSection): Highlight[] => {
    const saved = feedbackToHighlights(feedback, section).filter(
      // While editing a key, its saved highlight is represented by the draft instead
      (h) => !(activeKey && h.feedbackKey === activeKey)
    );
    if (activeKey && draftSpan && draftSpan.section === section) {
      saved.push({
        path: draftSpan.path,
        start: draftSpan.start,
        end: draftSpan.end,
        feedbackKey: activeKey,
        score: draftScore.trim() === "" ? null : Number(draftScore),
        comment: draftComment || null,
        isDraft: true,
      });
    }
    return saved;
  };

  if (isLoadingQueue || (isLoadingEntry && !entry)) {
    return <div className="p-8 text-center text-gray-500">Loading queue...</div>;
  }

  if (!queue) {
    return (
      <div className="p-8 text-center text-red-500">
        Queue not found.{" "}
        <Link to="/queues" className="text-blue-600 underline">
          Back to queues
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-4 min-w-0">
          <Link to="/queues" className="text-gray-400 hover:text-gray-700" title="Back to queues">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="min-w-0">
            <h1 className="font-bold text-gray-900 truncate">{queue.name}</h1>
            <p className="text-xs text-gray-500">
              {queue.pending_count} pending · {queue.completed_count} completed
            </p>
          </div>
        </div>

        {entry && (
          <div className="flex items-center gap-3">
            <span className="text-xs text-gray-400 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              Added {new Date(entry.added_at).toLocaleString()}
            </span>
            <button
              onClick={handleSkip}
              disabled={isRequeuing || isCompleting}
              className="flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-700 border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              <SkipForward className="w-4 h-4" />
              Skip
            </button>
            <button
              onClick={handleComplete}
              disabled={isCompleting || isRequeuing}
              className="flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isCompleting ? "Completing..." : "Complete"}
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-50 border-b border-red-200 text-red-700 text-sm px-6 py-2">{error}</div>
      )}

      {!entry ? (
        <div className="flex-1 flex flex-col items-center justify-center text-gray-500 gap-3">
          <Inbox className="w-12 h-12 text-gray-300" />
          <p className="font-medium">This queue is empty — all entries have been reviewed or are being reviewed.</p>
          <Link to="/queues" className="text-blue-600 text-sm hover:underline">
            Back to queues
          </Link>
        </div>
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* Trace panels */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {activeKey && (
              <div className="text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-md px-3 py-2">
                Editing <span className="font-semibold">{activeKey}</span> — select text in a string value below to
                attach a highlight.
              </div>
            )}
            <div className="bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
              <div className="px-4 py-2 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-600 uppercase tracking-wide">
                Input
              </div>
              <JsonViewer
                data={entry.trace.inputs}
                highlights={highlightsFor("inputs")}
                onSelectSpan={handleSelectSpan("inputs")}
              />
            </div>
            <div className="bg-white border border-gray-200 rounded-lg shadow-sm overflow-hidden">
              <div className="px-4 py-2 border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-600 uppercase tracking-wide">
                Output
              </div>
              <JsonViewer
                data={entry.trace.outputs}
                highlights={highlightsFor("outputs")}
                onSelectSpan={handleSelectSpan("outputs")}
              />
            </div>
            <div className="text-xs text-gray-400 font-mono px-1">Trace {entry.trace_id}</div>
          </div>

          {/* Rubric sidebar */}
          <div className="w-80 shrink-0 bg-white border-l border-gray-200">
            <RubricSidebar
              rubric={rubric}
              feedbackByKey={feedbackByKey}
              activeKey={activeKey}
              onActivate={handleActivate}
              draftScore={draftScore}
              draftComment={draftComment}
              draftSpan={draftSpan}
              onDraftScoreChange={setDraftScore}
              onDraftCommentChange={setDraftComment}
              onClearSpan={() => setDraftSpan(null)}
              onSave={handleSave}
              saving={isSubmitting || isUpdating}
            />
          </div>
        </div>
      )}
    </div>
  );
}
