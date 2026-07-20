import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, Highlighter, X } from "lucide-react";
import type { Feedback, QueueRubricItem } from "../types";
import type { DraftSpan } from "../pages/AnnotationQueuePage";

type RubricSidebarProps = {
  rubric: QueueRubricItem[];
  /** Latest existing feedback for this trace, keyed by feedback key. */
  feedbackByKey: Map<string, Feedback>;
  /** The rubric item currently open for editing (null = none). */
  activeKey: string | null;
  onActivate: (key: string | null) => void;
  draftScore: string;
  draftComment: string;
  draftSpan: DraftSpan | null;
  onDraftScoreChange: (value: string) => void;
  onDraftCommentChange: (value: string) => void;
  onClearSpan: () => void;
  onSave: () => void;
  saving: boolean;
};

export function RubricSidebar({
  rubric,
  feedbackByKey,
  activeKey,
  onActivate,
  draftScore,
  draftComment,
  draftSpan,
  onDraftScoreChange,
  onDraftCommentChange,
  onClearSpan,
  onSave,
  saving,
}: RubricSidebarProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="px-4 py-3 border-b border-gray-200 bg-gray-50">
        <h2 className="font-semibold text-gray-700 text-sm uppercase tracking-wide">Rubric</h2>
        <p className="text-xs text-gray-500 mt-1">Click a rubric item to score and comment on this trace.</p>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
        {rubric.length === 0 && (
          <div className="p-4 text-sm text-gray-500">This queue has no rubric items.</div>
        )}
        {rubric.map((item) => {
          const existing = feedbackByKey.get(item.feedback_key);
          const isActive = activeKey === item.feedback_key;
          const scoreValid = draftScore.trim() === "" || !Number.isNaN(Number(draftScore));

          return (
            <div key={item.id} className={clsx(isActive && "bg-blue-50/50")}>
              <button
                className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-gray-50 transition-colors"
                onClick={() => onActivate(isActive ? null : item.feedback_key)}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isActive ? (
                    <ChevronDown className="w-4 h-4 text-gray-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
                  )}
                  <span className="font-medium text-gray-900 text-sm truncate">{item.feedback_key}</span>
                  {existing && (
                    <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-800 rounded-full px-2 py-0.5 shrink-0">
                      <Check className="w-3 h-3" />
                      {existing.score ?? "—"}
                    </span>
                  )}
                  {existing?.span_path && (
                    <Highlighter className="w-3.5 h-3.5 text-yellow-600 shrink-0" />
                  )}
                </div>
              </button>

              {isActive && (
                <div className="px-4 pb-4 space-y-3">
                  <p className="text-xs text-gray-600">{item.description}</p>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Score</label>
                    <input
                      type="number"
                      step="any"
                      value={draftScore}
                      onChange={(e) => onDraftScoreChange(e.target.value)}
                      placeholder="e.g. 0.8"
                      className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Comment</label>
                    <textarea
                      value={draftComment}
                      onChange={(e) => onDraftCommentChange(e.target.value)}
                      rows={3}
                      placeholder="What did you observe?"
                      className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 resize-y"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Highlight</label>
                    {draftSpan ? (
                      <div className="flex items-start gap-2 bg-yellow-50 border border-yellow-200 rounded-md px-2 py-1.5">
                        <Highlighter className="w-3.5 h-3.5 text-yellow-600 mt-0.5 shrink-0" />
                        <span className="text-xs text-gray-700 line-clamp-2 break-all flex-1">
                          "{draftSpan.text}"
                        </span>
                        <button
                          onClick={onClearSpan}
                          className="text-gray-400 hover:text-red-500 shrink-0"
                          title="Remove highlight"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <p className="text-xs text-gray-400 italic">
                        Select text in the input or output JSON to attach a highlight.
                      </p>
                    )}
                  </div>

                  {!scoreValid && <p className="text-xs text-red-600">Score must be a number.</p>}

                  <div className="flex gap-2">
                    <button
                      onClick={onSave}
                      disabled={saving || !scoreValid}
                      className="flex-1 bg-blue-600 text-white text-sm font-medium rounded-md py-1.5 hover:bg-blue-700 disabled:opacity-50 transition-colors"
                    >
                      {saving ? "Saving..." : existing ? "Update feedback" : "Save feedback"}
                    </button>
                    <button
                      onClick={() => onActivate(null)}
                      className="px-3 text-sm text-gray-600 border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
