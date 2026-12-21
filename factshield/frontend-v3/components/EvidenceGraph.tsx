"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { KnowledgeGraph, KnowledgeGraphEdge } from "@/lib/api";

interface EvidenceGraphProps {
  graph: KnowledgeGraph;
}

type GraphDetails =
  | { kind: "node"; title: string; body: string }
  | { kind: "edge"; title: string; body: string }
  | null;

const NODE_STYLES: Record<string, { background: string; border: string; font: string }> = {
  claim: { background: "#1b1813", border: "#1b1813", font: "#fffdf8" },
  person: { background: "#fffdf8", border: "#7a7366", font: "#1b1813" },
  org: { background: "#fffdf8", border: "#7a7366", font: "#1b1813" },
  place: { background: "#fffdf8", border: "#7a7366", font: "#1b1813" },
  topic: { background: "#fffdf8", border: "#7a7366", font: "#1b1813" },
  mentions: { background: "#f5f2eb", border: "#bdb4a2", font: "#4a453c" },
  supports: { background: "#e1efe5", border: "#1f6a43", font: "#1f6a43" },
  refutes: { background: "#f8e3df", border: "#a3261c", font: "#a3261c" },
};

const EDGE_STYLES: Record<string, { color: string; highlight: string; dashes: boolean }> = {
  mentions: { color: "#bdb4a2", highlight: "#4a453c", dashes: true },
  supports: { color: "#1f6a43", highlight: "#1f6a43", dashes: false },
  refutes: { color: "#a3261c", highlight: "#a3261c", dashes: false },
};

function truncate(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function wrapEvidenceLabel(text: string, maxLineLength = 26, maxLines = 3) {
  const words = truncate(text, maxLineLength * maxLines).split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;
    if (candidate.length <= maxLineLength) {
      currentLine = candidate;
      continue;
    }

    if (currentLine) {
      lines.push(currentLine);
    }
    currentLine = word;

    if (lines.length === maxLines - 1) {
      break;
    }
  }

  if (currentLine && lines.length < maxLines) {
    lines.push(currentLine);
  }

  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[lines.length - 1] = truncate(lines[lines.length - 1], maxLineLength - 3) + "...";
  }

  return lines.join("\n");
}

export function EvidenceGraph({ graph }: EvidenceGraphProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [details, setDetails] = useState<GraphDetails>(null);

  const filteredGraph = useMemo(() => {
    const claimNode = graph.nodes.find((node) => node.kind === "claim");
    const entityNodes = graph.nodes
      .filter((node) => node.kind === "entity")
      .sort((a, b) => (b.mentions ?? 0) - (a.mentions ?? 0))
      .slice(0, 6);
    const evidenceNodes = graph.nodes.filter((node) => node.kind === "evidence").slice(0, 3);

    const allowedNodeIds = new Set([
      claimNode?.id,
      ...entityNodes.map((node) => node.id),
      ...evidenceNodes.map((node) => node.id),
    ]);

    const nodes = graph.nodes.filter((node) => allowedNodeIds.has(node.id));
    const edges = graph.edges.filter((edge) => allowedNodeIds.has(edge.from) && allowedNodeIds.has(edge.to));

    return { nodes, edges };
  }, [graph]);

  useEffect(() => {
    if (!containerRef.current || !filteredGraph.nodes.length) {
      return;
    }

    let networkInstance: { destroy: () => void; on: (event: string, cb: (params?: { nodes?: string[]; edges?: string[] }) => void) => void } | null = null;

    const renderGraph = async () => {
      const vis = await import("vis-network/standalone");

      if (!containerRef.current) {
        return;
      }

      const nodeById = new Map(filteredGraph.nodes.map((node) => [node.id, node]));
      const edgeById = new Map<string, KnowledgeGraphEdge>();

      const nodes = filteredGraph.nodes.map((node) => {
        const style = NODE_STYLES[node.group] || NODE_STYLES.topic;
        const isEvidence = node.kind === "evidence";
        const level = node.kind === "claim" ? 0 : node.kind === "entity" ? 1 : 2;
        return {
          id: node.id,
          label: isEvidence ? wrapEvidenceLabel(node.label) : truncate(node.label, 30),
          shape: isEvidence ? "box" : "ellipse",
          size: isEvidence ? 18 : Math.max(18, node.size - 2),
          margin: isEvidence ? { top: 12, right: 12, bottom: 12, left: 12 } : undefined,
          widthConstraint: isEvidence ? { maximum: 240 } : { maximum: 150 },
          heightConstraint: isEvidence ? { minimum: 64 } : undefined,
          level,
          color: {
            background: style.background,
            border: style.border,
            highlight: { background: style.background, border: style.border },
          },
          font: {
            color: style.font,
            size: isEvidence ? 12 : 14,
            face: "Segoe UI",
            multi: "false",
          },
        };
      });

      const edges = filteredGraph.edges.map((edge, index) => {
        const style = EDGE_STYLES[edge.relation] || EDGE_STYLES.mentions;
        const edgeId = `edge-${index}`;
        edgeById.set(edgeId, edge);
        return {
          id: edgeId,
          from: edge.from,
          to: edge.to,
          font: {
            size: 10,
            align: "top",
            strokeWidth: 3,
            strokeColor: "#ffffff",
            color: style.highlight,
          },
          color: {
            color: style.color,
            highlight: style.highlight,
          },
          dashes: style.dashes,
          width: Math.max(2, (edge.weight ?? 0.5) * 6),
          arrows: edge.relation === "mentions" ? undefined : "to",
          smooth: {
            enabled: true,
            type: "cubicBezier",
            roundness: 0.38,
          },
        };
      });

      const createdNetwork = new vis.Network(
        containerRef.current,
        { nodes, edges },
        {
          autoResize: true,
          interaction: {
            dragNodes: false,
            dragView: true,
            hover: true,
            zoomView: true,
            navigationButtons: true,
          },
          physics: false,
          layout: {
            hierarchical: {
              enabled: true,
              direction: "LR",
              sortMethod: "directed",
              levelSeparation: 220,
              nodeSpacing: 210,
              treeSpacing: 260,
              blockShifting: true,
              edgeMinimization: true,
              parentCentralization: true,
            },
          },
          nodes: {
            borderWidth: 1.5,
            shadow: false,
          },
          edges: {
            shadow: false,
            selectionWidth: 1,
            hoverWidth: 0.5,
          },
        }
      );

      networkInstance = createdNetwork as typeof networkInstance;

      createdNetwork.on("click", (params) => {
        const selectedNodeId = params.nodes?.[0];
        const selectedEdgeId = params.edges?.[0];

        if (selectedNodeId) {
          const node = nodeById.get(selectedNodeId);
          if (node) {
            setDetails({
              kind: "node",
              title: `${node.kind.toUpperCase()} | ${node.group}`,
              body: node.label,
            });
            return;
          }
        }

        if (selectedEdgeId) {
          const edge = edgeById.get(selectedEdgeId);
          if (edge) {
            setDetails({
              kind: "edge",
              title: `${edge.relation.toUpperCase()} | ${Math.round((edge.weight ?? 0.5) * 100)}%`,
              body: `${edge.from} -> ${edge.to}`,
            });
            return;
          }
        }

        setDetails(null);
      });
    };

    void renderGraph();

    return () => {
      networkInstance?.destroy();
    };
  }, [filteredGraph]);

  if (!filteredGraph.nodes.length) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
        No evidence map: retrieval returned no supporting context.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-sheet">
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-b border-rule px-4 py-2 font-mono text-[11px] text-muted">
        <span>{graph.summary.entity_count} entities (top 6 shown)</span>
        <span>{graph.summary.evidence_count} evidence nodes</span>
        <span className="text-true">— supports</span>
        <span className="text-false">— refutes</span>
        <span>- - mentions</span>
      </div>
      <div ref={containerRef} className="min-h-0 flex-1" />
      <div className="shrink-0 border-t border-rule px-4 py-3 text-sm">
        {details ? (
          <>
            <div className="kicker">{details.title}</div>
            <div className="mt-1 text-ink-soft">{details.body}</div>
          </>
        ) : (
          <div className="text-muted">Read left to right: claim, entities, evidence. Click a node or line to inspect it.</div>
        )}
      </div>
    </div>
  );
}
