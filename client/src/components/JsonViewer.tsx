import clsx from "clsx";
import { useRef, useState } from "react";
import type { SpanPath } from "../types";

/** A highlighted character range inside one JSON string value. */
export type Highlight = {
  /** Path of the string value within this viewer's data (no section prefix). */
  path: SpanPath;
  /** Character offsets into the string value (end exclusive). */
  start: number;
  end: number;
  /** Feedback info shown in the hover tooltip. */
  feedbackKey: string;
  score: number | null;
  comment: string | null;
  /** Draft highlights (not yet saved) are styled differently. */
  isDraft?: boolean;
};

/** A text selection the user made inside one JSON string value. */
export type SpanSelection = {
  path: SpanPath;
  start: number;
  end: number;
  text: string;
};

type JsonViewerProps = {
  data: unknown;
  highlights?: Highlight[];
  /** Called when the user selects text within a single string value. */
  onSelectSpan?: (selection: SpanSelection) => void;
};

const INDENT_PX = 18;

function pathKey(path: SpanPath): string {
  return JSON.stringify(path);
}

/**
 * Renders one JSON string value. The raw string (exactly as stored, so
 * character offsets line up with feedback span indices) lives inside a span
 * tagged with data-json-path; the surrounding quotes are outside it so DOM
 * text offsets map 1:1 onto string indices.
 */
function JsonString({
  value,
  path,
  highlights,
  onHoverHighlights,
}: {
  value: string;
  path: SpanPath;
  highlights: Highlight[];
  onHoverHighlights: (highlights: Highlight[] | null, e?: React.MouseEvent) => void;
}) {
  // Split the string at every highlight boundary; each resulting segment is
  // either plain or covered by one or more highlights.
  const boundaries = new Set<number>([0, value.length]);
  for (const h of highlights) {
    boundaries.add(Math.max(0, Math.min(h.start, value.length)));
    boundaries.add(Math.max(0, Math.min(h.end, value.length)));
  }
  const cuts = Array.from(boundaries).sort((a, b) => a - b);

  const segments: React.ReactNode[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [segStart, segEnd] = [cuts[i], cuts[i + 1]];
    if (segStart === segEnd) continue;
    const text = value.slice(segStart, segEnd);
    const covering = highlights.filter((h) => h.start <= segStart && h.end >= segEnd && h.start !== h.end);
    if (covering.length === 0) {
      segments.push(<span key={segStart}>{text}</span>);
    } else {
      const hasDraft = covering.some((h) => h.isDraft);
      segments.push(
        <mark
          key={segStart}
          className={clsx(
            "rounded-sm px-0 cursor-pointer",
            hasDraft
              ? "bg-blue-200 outline outline-1 outline-dashed outline-blue-500"
              : "bg-yellow-200 hover:bg-yellow-300"
          )}
          onMouseEnter={(e) => onHoverHighlights(covering, e)}
          onMouseMove={(e) => onHoverHighlights(covering, e)}
          onMouseLeave={() => onHoverHighlights(null)}
        >
          {text}
        </mark>
      );
    }
  }

  return (
    <span className="text-green-700">
      "
      <span data-json-path={pathKey(path)} className="whitespace-pre-wrap">
        {segments}
      </span>
      "
    </span>
  );
}

function JsonNode({
  value,
  path,
  highlightsByPath,
  onHoverHighlights,
}: {
  value: unknown;
  path: SpanPath;
  highlightsByPath: Map<string, Highlight[]>;
  onHoverHighlights: (highlights: Highlight[] | null, e?: React.MouseEvent) => void;
}): React.ReactNode {
  if (typeof value === "string") {
    return (
      <JsonString
        value={value}
        path={path}
        highlights={highlightsByPath.get(pathKey(path)) ?? []}
        onHoverHighlights={onHoverHighlights}
      />
    );
  }
  if (typeof value === "number") {
    return <span className="text-blue-700">{JSON.stringify(value)}</span>;
  }
  if (typeof value === "boolean") {
    return <span className="text-purple-700">{JSON.stringify(value)}</span>;
  }
  if (value === null || value === undefined) {
    return <span className="text-gray-400">null</span>;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-gray-600">[]</span>;
    return (
      <>
        <span className="text-gray-600">[</span>
        {value.map((item, i) => (
          <div key={i} style={{ paddingLeft: INDENT_PX }}>
            <JsonNode
              value={item}
              path={[...path, i]}
              highlightsByPath={highlightsByPath}
              onHoverHighlights={onHoverHighlights}
            />
            {i < value.length - 1 && <span className="text-gray-600">,</span>}
          </div>
        ))}
        <span className="text-gray-600">]</span>
      </>
    );
  }
  // Plain object
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return <span className="text-gray-600">{"{}"}</span>;
  return (
    <>
      <span className="text-gray-600">{"{"}</span>
      {entries.map(([key, val], i) => (
        <div key={key} style={{ paddingLeft: INDENT_PX }}>
          <span className="text-gray-800 font-medium">"{key}"</span>
          <span className="text-gray-600">: </span>
          <JsonNode
            value={val}
            path={[...path, key]}
            highlightsByPath={highlightsByPath}
            onHoverHighlights={onHoverHighlights}
          />
          {i < entries.length - 1 && <span className="text-gray-600">,</span>}
        </div>
      ))}
      <span className="text-gray-600">{"}"}</span>
    </>
  );
}

/**
 * Computes the character offset of (node, offsetInNode) within the element
 * that carries data-json-path, by walking its text nodes in document order.
 * Returns null if the position is not inside a JSON string value.
 */
function offsetWithinStringValue(node: Node, offsetInNode: number): { pathStr: string; offset: number } | null {
  let el: Node | null = node;
  while (el && !(el instanceof HTMLElement && el.dataset.jsonPath !== undefined)) {
    el = el.parentNode;
  }
  if (!el || !(el instanceof HTMLElement)) return null;

  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let current: Node | null = walker.nextNode();
  while (current) {
    if (current === node) {
      return { pathStr: el.dataset.jsonPath!, offset: offset + offsetInNode };
    }
    offset += current.textContent?.length ?? 0;
    current = walker.nextNode();
  }
  // Selection anchored on the element itself rather than a text node
  if (el === node) return { pathStr: el.dataset.jsonPath!, offset: offsetInNode };
  return null;
}

export function JsonViewer({ data, highlights = [], onSelectSpan }: JsonViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<{ highlights: Highlight[]; x: number; y: number } | null>(null);

  const highlightsByPath = new Map<string, Highlight[]>();
  for (const h of highlights) {
    const key = pathKey(h.path);
    highlightsByPath.set(key, [...(highlightsByPath.get(key) ?? []), h]);
  }

  const handleHoverHighlights = (hs: Highlight[] | null, e?: React.MouseEvent) => {
    if (!hs || !e) {
      setTooltip(null);
    } else {
      setTooltip({ highlights: hs, x: e.clientX, y: e.clientY });
    }
  };

  const handleMouseUp = () => {
    if (!onSelectSpan) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

    const anchor = offsetWithinStringValue(selection.anchorNode!, selection.anchorOffset);
    const focus = offsetWithinStringValue(selection.focusNode!, selection.focusOffset);
    // Only selections fully inside a single JSON string value are supported
    if (!anchor || !focus || anchor.pathStr !== focus.pathStr) return;

    const start = Math.min(anchor.offset, focus.offset);
    const end = Math.max(anchor.offset, focus.offset);
    if (start === end) return;

    const path = JSON.parse(anchor.pathStr) as SpanPath;
    // Read the value back out of the data to get the selected text
    let value: unknown = data;
    for (const step of path) {
      if (value == null || typeof value !== "object") return;
      value = (value as Record<string | number, unknown>)[step];
    }
    if (typeof value !== "string") return;

    onSelectSpan({ path, start, end, text: value.slice(start, end) });
    selection.removeAllRanges();
  };

  if (data == null) {
    return <div className="text-sm text-gray-400 italic p-3">No data</div>;
  }

  return (
    <div
      ref={containerRef}
      className="font-mono text-xs leading-5 p-3 overflow-auto select-text"
      onMouseUp={handleMouseUp}
    >
      <JsonNode value={data} path={[]} highlightsByPath={highlightsByPath} onHoverHighlights={handleHoverHighlights} />

      {tooltip && (
        <div
          className="fixed z-50 max-w-xs bg-gray-900 text-white text-xs rounded-lg shadow-lg px-3 py-2 pointer-events-none"
          style={{ left: tooltip.x + 12, top: tooltip.y + 12 }}
        >
          {tooltip.highlights.map((h, i) => (
            <div key={i} className={clsx(i > 0 && "mt-2 pt-2 border-t border-gray-700")}>
              <div className="font-semibold text-yellow-300">{h.feedbackKey}</div>
              <div className="text-gray-300">
                Score: <span className="text-white font-medium">{h.score ?? "—"}</span>
              </div>
              {h.comment && <div className="text-gray-300 mt-0.5 whitespace-pre-wrap">{h.comment}</div>}
              {h.isDraft && <div className="text-blue-300 italic mt-0.5">Unsaved highlight</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
