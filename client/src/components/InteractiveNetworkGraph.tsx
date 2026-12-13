import React, { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, RotateCcw, Tag, ZoomIn, ZoomOut } from "lucide-react";

export interface GraphNodeData {
  user_id: string;
  community_label: string;
  color: string;
  degree: number;
  inDegree: number;
  outDegree: number;
  betweenness: number;
  closeness: number;
  clustering: number;
}

export interface GraphEdgeData {
  source: string;
  target: string;
  weight: number;
  interaction_type?: string;
}

export type NodeVisualRole =
  | "seed"
  | "activated"
  | "unreached"
  | "removed"
  | "giant"
  | "fragment"
  | "isolated"
  | "normal";

export interface NodeVisualStyle {
  role: NodeVisualRole;
  fillColor: string;
  ringColor?: string;
  radius: number;
  opacity: number;
  showLabel?: boolean;
  badgeText?: string;
  statusText: string;
}

export interface EdgeVisualStyle {
  status: "cascade" | "severed" | "surviving" | "dimmed" | "normal";
  stroke: string;
  strokeWidth: number;
  opacity: number;
  dashed?: boolean;
  arrow?: boolean;
}

interface InteractiveNetworkGraphProps {
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
  getNodeStyle: (node: GraphNodeData) => NodeVisualStyle;
  getEdgeStyle: (edge: GraphEdgeData) => EdgeVisualStyle;
  selectedNodeId: string | null;
  onSelectNode: (node: GraphNodeData | null) => void;
  legendItems: Array<{ label: string; color: string; shape?: "dot" | "ring" | "cross" | "line" | "dashed" }>;
  height?: number;
  ariaLabel?: string;
  emptyMessage?: string;
  headerRight?: React.ReactNode;
}

interface LayoutNode extends GraphNodeData {
  x: number;
  y: number;
}

function hashString(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

/**
 * Deterministic community-clustered force layout so actors in the same segment
 * cluster together while bridges span across communities, remaining stable
 * across strategy switches.
 */
function computeClusteredLayout(
  nodes: GraphNodeData[],
  edges: GraphEdgeData[],
  width: number,
  height: number,
): LayoutNode[] {
  const n = nodes.length;
  if (n === 0) return [];

  const communities = Array.from(new Set(nodes.map(node => node.community_label))).sort();
  const commIndex = new Map(communities.map((label, idx) => [label, idx]));
  const numComms = Math.max(communities.length, 1);

  const cx = width / 2;
  const cy = height / 2;
  const ringRx = width * 0.31;
  const ringRy = height * 0.29;

  const clusterCenter = (label: string) => {
    const idx = commIndex.get(label) ?? 0;
    if (numComms === 1) return { x: cx, y: cy };
    const angle = (idx / numComms) * Math.PI * 2 - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * ringRx,
      y: cy + Math.sin(angle) * ringRy,
    };
  };

  const pos = nodes.map((node, index) => {
    const center = clusterCenter(node.community_label);
    const angle = hashString(node.user_id) * Math.PI * 2 + index * 0.618;
    const jitter = 22 + hashString(`${node.user_id}_r`) * 52;
    return {
      ...node,
      x: center.x + Math.cos(angle) * jitter,
      y: center.y + Math.sin(angle) * jitter,
      vx: 0,
      vy: 0,
    };
  });

  const indexById = new Map(pos.map((node, idx) => [node.user_id, idx]));
  const validEdges = edges
    .map(edge => ({
      s: indexById.get(edge.source),
      t: indexById.get(edge.target),
      sameComm:
        indexById.get(edge.source) !== undefined &&
        indexById.get(edge.target) !== undefined &&
        pos[indexById.get(edge.source)!].community_label === pos[indexById.get(edge.target)!].community_label,
    }))
    .filter((e): e is { s: number; t: number; sameComm: boolean } => e.s !== undefined && e.t !== undefined && e.s !== e.t);

  const iterations = n > 90 ? 55 : 75;
  const repulsionK = n > 80 ? 820 : 1150;

  for (let iter = 0; iter < iterations; iter += 1) {
    const cooling = 1 - iter / iterations;
    const stepLimit = 14 * (0.35 + 0.65 * cooling);

    // Pairwise repulsion
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = pos[i].x - pos[j].x;
        const dy = pos[i].y - pos[j].y;
        const distSq = dx * dx + dy * dy + 0.01;
        if (distSq > 26000) continue;
        const dist = Math.sqrt(distSq);
        const force = repulsionK / distSq;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        pos[i].vx += fx;
        pos[i].vy += fy;
        pos[j].vx -= fx;
        pos[j].vy -= fy;
      }
    }

    // Edge spring attraction
    for (const edge of validEdges) {
      const a = pos[edge.s];
      const b = pos[edge.t];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) + 0.01;
      const ideal = edge.sameComm ? 48 : 115;
      const strength = edge.sameComm ? 0.045 : 0.018;
      const force = (dist - ideal) * strength;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Gentle community cohesion & center gravity
    for (let i = 0; i < n; i += 1) {
      const node = pos[i];
      const center = clusterCenter(node.community_label);
      node.vx += (center.x - node.x) * 0.032;
      node.vy += (center.y - node.y) * 0.032;
      node.vx += (cx - node.x) * 0.008;
      node.vy += (cy - node.y) * 0.008;

      const speed = Math.sqrt(node.vx * node.vx + node.vy * node.vy);
      if (speed > stepLimit) {
        node.vx = (node.vx / speed) * stepLimit;
        node.vy = (node.vy / speed) * stepLimit;
      }
      node.x = Math.max(42, Math.min(width - 42, node.x + node.vx));
      node.y = Math.max(38, Math.min(height - 38, node.y + node.vy));
      node.vx *= 0.45;
      node.vy *= 0.45;
    }
  }

  return pos.map(({ vx: _vx, vy: _vy, ...rest }) => rest);
}

export function InteractiveNetworkGraph({
  nodes,
  edges,
  getNodeStyle,
  getEdgeStyle,
  selectedNodeId,
  onSelectNode,
  legendItems,
  height = 430,
  ariaLabel = "Interactive network graph",
  emptyMessage = "No network data available for this view.",
  headerRight,
}: InteractiveNetworkGraphProps) {
  const VIEW_W = 860;
  const VIEW_H = 500;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [labelMode, setLabelMode] = useState<"auto" | "all" | "off">("auto");
  const [expanded, setExpanded] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const draggingRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  const layoutNodes = useMemo(
    () => computeClusteredLayout(nodes, edges, VIEW_W, VIEW_H),
    [nodes, edges],
  );

  const nodePosMap = useMemo(
    () => new Map(layoutNodes.map(node => [node.user_id, node])),
    [layoutNodes],
  );

  const focusId = hoveredNodeId ?? selectedNodeId;
  const neighborIds = useMemo(() => {
    if (!focusId) return null;
    const set = new Set<string>([focusId]);
    for (const edge of edges) {
      if (edge.source === focusId) set.add(edge.target);
      if (edge.target === focusId) set.add(edge.source);
    }
    return set;
  }, [focusId, edges]);

  const hoveredNode = hoveredNodeId ? nodePosMap.get(hoveredNodeId) ?? null : null;
  const hoveredStyle = hoveredNode ? getNodeStyle(hoveredNode) : null;
  const selectedNode = selectedNodeId ? nodePosMap.get(selectedNodeId) ?? null : null;
  const selectedStyle = selectedNode ? getNodeStyle(selectedNode) : null;

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onNativeWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.12 : 0.89;
      setZoom(prev => Math.max(0.55, Math.min(3.4, Number((prev * factor).toFixed(2)))));
    };
    svg.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => svg.removeEventListener("wheel", onNativeWheel);
  }, []);

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if ((event.target as HTMLElement).closest(".ing-node")) return;
    draggingRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current.active) return;
    const dx = event.clientX - draggingRef.current.startX;
    const dy = event.clientY - draggingRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) draggingRef.current.moved = true;
    setPan({
      x: draggingRef.current.origX + dx / zoom,
      y: draggingRef.current.origY + dy / zoom,
    });
  };

  const handlePointerUp = () => {
    if (draggingRef.current.active && !draggingRef.current.moved) {
      onSelectNode(null);
    }
    draggingRef.current.active = false;
  };

  if (nodes.length === 0) {
    return (
      <div className="ing-empty">
        <strong>{emptyMessage}</strong>
      </div>
    );
  }

  // Sort nodes so highlighted/focal nodes render on top of dimmed background nodes
  const renderOrder = [...layoutNodes].sort((a, b) => {
    const sa = getNodeStyle(a);
    const sb = getNodeStyle(b);
    const priority = (role: NodeVisualRole) => {
      if (role === "seed" || role === "removed") return 4;
      if (role === "activated" || role === "fragment" || role === "isolated") return 3;
      if (role === "giant" || role === "normal") return 2;
      return 1;
    };
    return priority(sa.role) - priority(sb.role);
  });

  const stageHeight = expanded ? Math.max(height + 160, 580) : height;

  return (
    <div className="ing-shell">
      <div className="ing-toolbar">
        <div className="ing-toolbar-left">
          <span className="ing-zoom-pill">{Math.round(zoom * 100)}%</span>
          <button type="button" className="ing-tool-btn" onClick={() => setZoom(z => Math.min(3.4, Number((z * 1.2).toFixed(2))))} title="Zoom in" aria-label="Zoom in">
            <ZoomIn size={14} />
          </button>
          <button type="button" className="ing-tool-btn" onClick={() => setZoom(z => Math.max(0.55, Number((z * 0.82).toFixed(2))))} title="Zoom out" aria-label="Zoom out">
            <ZoomOut size={14} />
          </button>
          <button type="button" className="ing-tool-btn" onClick={resetView} title="Reset pan & zoom" aria-label="Reset pan and zoom">
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className={`ing-tool-btn text ${labelMode !== "off" ? "active" : ""}`}
            onClick={() => setLabelMode(m => (m === "auto" ? "all" : m === "all" ? "off" : "auto"))}
            title="Cycle node label visibility"
          >
            <Tag size={13} />
            <span>Labels: {labelMode}</span>
          </button>
          <button
            type="button"
            className="ing-tool-btn"
            onClick={() => setExpanded(e => !e)}
            title={expanded ? "Compact graph height" : "Expand graph height"}
            aria-label={expanded ? "Compact graph height" : "Expand graph height"}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
        {headerRight && <div className="ing-toolbar-right">{headerRight}</div>}
      </div>

      <div className="ing-canvas-wrap" style={{ height: stageHeight }}>
        <svg
          ref={svgRef}
          className="ing-svg"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          role="img"
          aria-label={ariaLabel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        >
          <defs>
            <marker id="ing-arrow-cascade" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
              <path d="M0,0.5 L6.5,3.5 L0,6.5 z" fill="#d97724" />
            </marker>
            <marker id="ing-arrow-subtle" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0.5 L5.5,3 L0,5.5 z" fill="#9ba6a8" />
            </marker>
            <filter id="ing-glow" x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="3.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g transform={`translate(${VIEW_W / 2}, ${VIEW_H / 2}) scale(${zoom}) translate(${-VIEW_W / 2 + pan.x}, ${-VIEW_H / 2 + pan.y})`}>
            {/* Edges */}
            <g className="ing-edges">
              {edges.map((edge, idx) => {
                const source = nodePosMap.get(edge.source);
                const target = nodePosMap.get(edge.target);
                if (!source || !target || source.user_id === target.user_id) return null;

                const style = getEdgeStyle(edge);
                if (style.opacity <= 0.01) return null;

                const isIncidentToFocus =
                  focusId !== null && (edge.source === focusId || edge.target === focusId);
                const effectiveOpacity = focusId
                  ? isIncidentToFocus
                    ? Math.max(style.opacity, 0.9)
                    : Math.min(style.opacity, 0.08)
                  : style.opacity;

                // Shorten end point slightly so arrowheads land outside target node circle
                const targetStyle = getNodeStyle(target);
                const dx = target.x - source.x;
                const dy = target.y - source.y;
                const dist = Math.hypot(dx, dy) || 1;
                const pad = style.arrow ? targetStyle.radius + 3 : 0;
                const x2 = source.x + (dx / dist) * Math.max(dist - pad, 1);
                const y2 = source.y + (dy / dist) * Math.max(dist - pad, 1);

                return (
                  <line
                    key={`${edge.source}-${edge.target}-${idx}`}
                    x1={source.x}
                    y1={source.y}
                    x2={x2}
                    y2={y2}
                    stroke={isIncidentToFocus && style.status !== "severed" ? "#14243a" : style.stroke}
                    strokeWidth={isIncidentToFocus ? Math.max(style.strokeWidth, 1.9) : style.strokeWidth}
                    strokeOpacity={effectiveOpacity}
                    strokeDasharray={style.dashed ? "5 4" : undefined}
                    markerEnd={
                      style.arrow
                        ? style.status === "cascade"
                          ? "url(#ing-arrow-cascade)"
                          : "url(#ing-arrow-subtle)"
                        : undefined
                    }
                  />
                );
              })}
            </g>

            {/* Nodes */}
            <g className="ing-nodes">
              {renderOrder.map(node => {
                const style = getNodeStyle(node);
                const isSelected = selectedNodeId === node.user_id;
                const isHovered = hoveredNodeId === node.user_id;
                const isNeighbor = neighborIds ? neighborIds.has(node.user_id) : true;
                const effectiveOpacity = focusId ? (isNeighbor ? Math.max(style.opacity, 0.92) : 0.16) : style.opacity;
                const shouldShowLabel =
                  labelMode === "all" ||
                  isSelected ||
                  isHovered ||
                  (labelMode === "auto" && (style.showLabel || (focusId !== null && isNeighbor && neighborIds!.size <= 14)));

                return (
                  <g
                    key={node.user_id}
                    className={`ing-node ${isSelected ? "selected" : ""}`}
                    transform={`translate(${node.x}, ${node.y})`}
                    opacity={effectiveOpacity}
                    tabIndex={0}
                    role="button"
                    aria-label={`${node.user_id}: ${style.statusText}`}
                    onMouseEnter={() => setHoveredNodeId(node.user_id)}
                    onMouseLeave={() => setHoveredNodeId(prev => (prev === node.user_id ? null : prev))}
                    onClick={event => {
                      event.stopPropagation();
                      onSelectNode(isSelected ? null : node);
                    }}
                    onKeyDown={event => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectNode(isSelected ? null : node);
                      }
                    }}
                  >
                    {/* Outer emphasis ring for seeds, selected, or attacked nodes */}
                    {(style.ringColor || isSelected || isHovered) && (
                      <circle
                        r={style.radius + (isSelected ? 6 : 4.5)}
                        fill="none"
                        stroke={isSelected ? "#14243a" : style.ringColor ?? style.fillColor}
                        strokeWidth={isSelected ? 2.4 : 2}
                        strokeDasharray={style.role === "removed" ? "3 2" : undefined}
                        opacity={0.9}
                        filter={style.role === "seed" ? "url(#ing-glow)" : undefined}
                      />
                    )}

                    {/* Node body */}
                    <circle
                      r={style.radius}
                      fill={style.fillColor}
                      stroke="#ffffff"
                      strokeWidth={style.role === "seed" || style.role === "removed" ? 2 : 1.3}
                    />

                    {/* Cross mark for removed nodes */}
                    {style.role === "removed" && (
                      <g stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round">
                        <line x1={-style.radius * 0.45} y1={-style.radius * 0.45} x2={style.radius * 0.45} y2={style.radius * 0.45} />
                        <line x1={style.radius * 0.45} y1={-style.radius * 0.45} x2={-style.radius * 0.45} y2={style.radius * 0.45} />
                      </g>
                    )}

                    {/* Compact wave / role badge */}
                    {style.badgeText && (
                      <g transform={`translate(${style.radius * 0.72}, ${-style.radius * 0.72})`}>
                        <rect x={-9} y={-7} width={18} height={13} rx={4} fill="#14243a" stroke="#ffffff" strokeWidth={1} />
                        <text textAnchor="middle" dominantBaseline="central" fill="#ffffff" fontSize="7.5" fontFamily="var(--mono)" fontWeight={700}>
                          {style.badgeText}
                        </text>
                      </g>
                    )}

                    {/* Node label pill */}
                    {shouldShowLabel && (
                      <g transform={`translate(0, ${style.radius + 11})`}>
                        <rect
                          x={-(node.user_id.length * 3.2 + 6)}
                          y={-7}
                          width={node.user_id.length * 6.4 + 12}
                          height={14}
                          rx={3}
                          fill="rgba(251, 253, 252, 0.92)"
                          stroke="rgba(20, 36, 58, 0.16)"
                          strokeWidth={0.8}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#14243a"
                          fontSize="8.5"
                          fontFamily="var(--mono)"
                          fontWeight={style.role === "seed" || isSelected ? 700 : 500}
                        >
                          {node.user_id}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          </g>
        </svg>

        {/* Hover / Selection Floating HUD */}
        {(hoveredNode || selectedNode) && (
          <div className="ing-hud">
            {(() => {
              const target = hoveredNode ?? selectedNode!;
              const st = (hoveredNode ? hoveredStyle : selectedStyle)!;
              return (
                <>
                  <div className="ing-hud-head">
                    <span className="ing-hud-dot" style={{ background: st.fillColor }} />
                    <strong>{target.user_id}</strong>
                    <span className="ing-hud-status">{st.statusText}</span>
                    {!hoveredNode && selectedNode && (
                      <button type="button" className="ing-hud-clear" onClick={() => onSelectNode(null)}>
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="ing-hud-metrics">
                    <span><b>{target.community_label.replace("segment_", "Segment ")}</b></span>
                    <span>In <b>{target.inDegree}</b></span>
                    <span>Out <b>{target.outDegree}</b></span>
                    <span>Bridge <b>{Math.round(target.betweenness * 10) / 10}</b></span>
                    <span>Closeness <b>{target.closeness}</b></span>
                  </div>
                </>
              );
            })()}
          </div>
        )}

        <div className="ing-hint">Drag to pan · Scroll to zoom · Click any node to inspect 1-hop neighborhood</div>
      </div>

      {/* Legend */}
      <div className="ing-legend">
        {legendItems.map(item => (
          <span key={item.label} className="ing-legend-item">
            <i
              className={`ing-legend-swatch ${item.shape ?? "dot"}`}
              style={{
                background: item.shape === "dot" || !item.shape ? item.color : undefined,
                borderColor: item.color,
              }}
            />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}
