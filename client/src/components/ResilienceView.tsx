import React, { useMemo, useState } from "react";
import { Activity, Eye, EyeOff, GitBranch, Layers3, ShieldAlert, ShieldCheck, Unlink } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  type EdgeVisualStyle,
  type GraphEdgeData,
  type GraphNodeData,
  InteractiveNetworkGraph,
  type NodeVisualStyle,
} from "./InteractiveNetworkGraph";

export type ResilienceStrategyId = "baseline" | "degree" | "bridge" | "random";

export interface ResilienceNodeState {
  removed: boolean;
  componentIndex: number;
  componentSize: number;
}

export interface ResilienceGraphNode extends GraphNodeData {
  scenarioState: Record<ResilienceStrategyId, ResilienceNodeState>;
}

export interface ResilienceScenario {
  id: string;
  label: string;
  removedCount: number;
  removedNodes: string[];
  componentCount: number;
  largestComponent: number;
  largestComponentPct: number;
  survivingEdges: number;
  survivingEdgesPct: number;
  isolatedNodes: number;
  fragmentation: number;
  componentSizes: number[];
}

export interface ResiliencePayload {
  removalPercent: number;
  original: {
    componentCount: number;
    largestComponent: number;
    totalNodes: number;
    totalEdges: number;
    isolatedCount: number;
  };
  curve: Array<{
    percent: number;
    removedCount: number;
    degreeLargestPct: number;
    bridgeLargestPct: number;
    randomLargestPct: number;
    degreeComponents: number;
    bridgeComponents: number;
    randomComponents: number;
  }>;
  scenarios: ResilienceScenario[];
  graph: {
    nodes: ResilienceGraphNode[];
    edges: GraphEdgeData[];
  };
}

interface ResilienceViewProps {
  data?: ResiliencePayload;
  isPending: boolean;
  isFetching: boolean;
  errorMessage?: string;
  removalPercent: number;
  onChangeRemovalPercent: (value: number) => void;
}

const SCENARIO_COLORS: Record<ResilienceStrategyId, string> = {
  baseline: "#2f827a",
  degree: "#d6453a",
  bridge: "#e4a24b",
  random: "#5276a5",
};

const SCENARIO_DESCRIPTIONS: Record<ResilienceStrategyId, string> = {
  baseline: "Original intact network before any node removals.",
  degree: "Targeted hub attack: removes the highest-degree actors first.",
  bridge: "Targeted bottleneck attack: removes highest-betweenness bridge actors first.",
  random: "Uniform random failure control: removes the same percentage of nodes at random.",
};

function fmt(value: number | undefined) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value ?? 0);
}

function pctFmt(value: number | undefined) {
  return `${(value ?? 0).toFixed(1)}%`;
}

export function ResilienceView({
  data,
  isPending,
  isFetching,
  errorMessage,
  removalPercent,
  onChangeRemovalPercent,
}: ResilienceViewProps) {
  const [activeStrategy, setActiveStrategy] = useState<ResilienceStrategyId>("bridge");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showSevered, setShowSevered] = useState(true);
  const [colorMode, setColorMode] = useState<"component" | "community">("component");

  const activeScenario = useMemo(
    () => data?.scenarios.find(s => s.id === activeStrategy),
    [data, activeStrategy],
  );

  const graphNodeMap = useMemo(
    () => new Map((data?.graph.nodes ?? []).map(n => [n.user_id, n])),
    [data],
  );

  const visibleNodes = useMemo(() => {
    if (!data?.graph.nodes) return [];
    if (showSevered || activeStrategy === "baseline") return data.graph.nodes;
    return data.graph.nodes.filter(node => !node.scenarioState[activeStrategy]?.removed);
  }, [data, showSevered, activeStrategy]);

  const getNodeStyle = (node: GraphNodeData): NodeVisualStyle => {
    const rNode = graphNodeMap.get(node.user_id);
    const state = rNode?.scenarioState[activeStrategy] ?? { removed: false, componentIndex: 0, componentSize: 1 };

    if (state.removed) {
      return {
        role: "removed",
        fillColor: "#d6453a",
        ringColor: "#d6453a",
        radius: 9.5,
        opacity: 0.96,
        showLabel: (activeScenario?.removedNodes.slice(0, 8) ?? []).includes(node.user_id),
        statusText: `Removed under ${activeScenario?.label ?? activeStrategy}`,
      };
    }

    if (activeStrategy !== "baseline" && state.componentIndex > 0) {
      if (state.componentSize === 1) {
        return {
          role: "isolated",
          fillColor: colorMode === "community" ? node.color : "#8c9ba0",
          ringColor: "#8c9ba0",
          radius: 5.5,
          opacity: 0.78,
          showLabel: false,
          statusText: "Isolated singleton (disconnected from network)",
        };
      }
      return {
        role: "fragment",
        fillColor: colorMode === "community" ? node.color : "#8172a2",
        ringColor: "#8172a2",
        radius: Math.min(8.5, 5.5 + node.degree / 16),
        opacity: 0.94,
        showLabel: false,
        badgeText: `F${state.componentIndex}`,
        statusText: `Detached fragment #${state.componentIndex} (${state.componentSize} nodes)`,
      };
    }

    return {
      role: "giant",
      fillColor: colorMode === "community" ? node.color : "#2f827a",
      radius: Math.min(10.5, 5 + node.degree / 14),
      opacity: 0.92,
      showLabel: false,
      statusText:
        activeStrategy === "baseline"
          ? `Intact component #${state.componentIndex + 1} (${state.componentSize} nodes)`
          : `Surviving giant component (${state.componentSize} nodes)`,
    };
  };

  const getEdgeStyle = (edge: GraphEdgeData): EdgeVisualStyle => {
    const srcRemoved = graphNodeMap.get(edge.source)?.scenarioState[activeStrategy]?.removed ?? false;
    const tgtRemoved = graphNodeMap.get(edge.target)?.scenarioState[activeStrategy]?.removed ?? false;
    const isSevered = activeStrategy !== "baseline" && (srcRemoved || tgtRemoved);

    if (isSevered) {
      if (!showSevered) {
        return { status: "severed", stroke: "#d6453a", strokeWidth: 0, opacity: 0, arrow: false };
      }
      return {
        status: "severed",
        stroke: "#d6453a",
        strokeWidth: 1.35,
        opacity: 0.58,
        dashed: true,
        arrow: false,
      };
    }

    const srcComp = graphNodeMap.get(edge.source)?.scenarioState[activeStrategy]?.componentIndex ?? 0;
    return {
      status: "surviving",
      stroke: activeStrategy !== "baseline" && srcComp > 0 ? "#8172a2" : "#7e9a9b",
      strokeWidth: Math.max(0.85, Math.min(2, edge.weight / 6)),
      opacity: 0.42,
      arrow: false,
    };
  };

  const baselineLargest = Math.max(data?.original.largestComponent ?? 1, 1);

  return (
    <>
      {/* Stress-Test Controls */}
      <div className="experiment-controls panel sim-controls-panel">
        <div className="sim-params-header">
          <div>
            <span className="panel-kicker">RESILIENCE STRESS CONTROLS</span>
            <strong>Simulate targeted attacks vs. random failure</strong>
            <span>
              Adjust removal intensity and click any strategy below to see edges sever, bridges collapse, and disconnected islands emerge.
            </span>
          </div>
          <div className="resilience-intensity-badge">
            <span>Removal intensity</span>
            <strong>
              {removalPercent}%{" "}
              {data ? `(${activeScenario?.removedCount ?? Math.ceil(data.original.totalNodes * (removalPercent / 100))} nodes)` : ""}
            </strong>
          </div>
        </div>

        <div className="sim-sliders single">
          <label className="sim-slider-field">
            <div>
              <span>Percentage of nodes removed</span>
              <strong>
                {removalPercent}% {isFetching ? "(updating…)" : ""}
              </strong>
            </div>
            <input
              type="range"
              min={1}
              max={30}
              step={1}
              value={removalPercent}
              onChange={e => onChangeRemovalPercent(Number(e.target.value))}
            />
          </label>
          <div className="preset-chips">
            {[2, 5, 10, 15, 20, 25].map(val => (
              <button
                type="button"
                key={val}
                className={`round-chip ${removalPercent === val ? "active" : ""}`}
                onClick={() => onChangeRemovalPercent(val)}
              >
                {val}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMessage && <div className="error-box">Resilience analysis failed: {errorMessage}</div>}
      {isPending && (
        <div className="empty-state">
          <ShieldCheck size={20} />
          <strong>Measuring network resilience…</strong>
          <span>Computing component retention and fragmentation across strategies.</span>
        </div>
      )}

      {data && (
        <>
          {/* Baseline + 3 Attack Strategy Cards */}
          <div className="resilience-grid">
            {/* Intact Baseline Card */}
            <section
              className={`panel resilience-card interactive ${activeStrategy === "baseline" ? "active-strategy" : ""}`}
              style={{ borderTop: `3px solid ${SCENARIO_COLORS.baseline}` }}
              onClick={() => {
                setActiveStrategy("baseline");
                setSelectedNodeId(null);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={e => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setActiveStrategy("baseline");
                }
              }}
            >
              <div className="scenario-card-top">
                <span className="panel-kicker">{activeStrategy === "baseline" ? "VIEWING ON GRAPH" : "BASELINE"}</span>
                <span className="severity low">intact network</span>
              </div>
              <div className="scenario-label">Original network (0% removed)</div>
              <div className="resilience-number">
                {fmt(data.original.largestComponent)}
                <span>largest component (100.0%)</span>
              </div>
              <div className="resilience-bars">
                <div>
                  <span>components</span>
                  <strong>{fmt(data.original.componentCount)}</strong>
                </div>
                <div>
                  <span>total edges</span>
                  <strong>{fmt(data.original.totalEdges)}</strong>
                </div>
              </div>
            </section>

            {/* 3 Removal Scenarios */}
            {data.scenarios.map(scenario => {
              const sid = scenario.id as ResilienceStrategyId;
              const isActive = activeStrategy === sid;
              const color = SCENARIO_COLORS[sid] ?? "#d6453a";
              const lossPct = Math.max(0, 100 - scenario.largestComponentPct);
              return (
                <section
                  key={scenario.id}
                  className={`panel resilience-card interactive ${isActive ? "active-strategy" : ""}`}
                  style={{ borderTop: `3px solid ${color}` }}
                  onClick={() => {
                    setActiveStrategy(sid);
                    setSelectedNodeId(null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveStrategy(sid);
                    }
                  }}
                >
                  <div className="scenario-card-top">
                    <span className="panel-kicker">{isActive ? "VIEWING ON GRAPH" : `−${scenario.removedCount} NODES`}</span>
                    <span className={`severity ${sid === "random" ? "low" : "high"}`}>
                      {sid === "random" ? "random baseline" : "targeted stress"}
                    </span>
                  </div>
                  <div className="scenario-label">{scenario.label}</div>
                  <div className="resilience-number">
                    {fmt(scenario.largestComponent)}
                    <span>
                      retained: {pctFmt(scenario.largestComponentPct)} (−{lossPct.toFixed(1)}% lost)
                    </span>
                  </div>
                  <div className="resilience-bars">
                    <div>
                      <span>components</span>
                      <strong>{fmt(scenario.componentCount)}</strong>
                    </div>
                    <div>
                      <span>edges left</span>
                      <strong>{pctFmt(scenario.survivingEdgesPct)}</strong>
                    </div>
                  </div>
                </section>
              );
            })}
          </div>

          {/* Main Interactive Resilience Graph + Side Analytics */}
          <div className="viz-workspace-grid">
            <section className="panel viz-main-panel">
              <div className="viz-panel-head">
                <div>
                  <span className="panel-kicker">LIVE FRAGMENTATION TOPOLOGY</span>
                  <h2>
                    {activeStrategy === "baseline"
                      ? "Intact baseline network"
                      : `${activeScenario?.label} (${removalPercent}% removed)`}
                  </h2>
                  <p className="viz-subtitle">{SCENARIO_DESCRIPTIONS[activeStrategy]}</p>
                </div>

                <div className="strategy-pills" role="tablist" aria-label="Choose resilience scenario">
                  {(["baseline", "degree", "bridge", "random"] as ResilienceStrategyId[]).map(sid => {
                    const label =
                      sid === "baseline"
                        ? "Intact baseline"
                        : sid === "degree"
                          ? "High-degree"
                          : sid === "bridge"
                            ? "High-betweenness"
                            : "Random";
                    return (
                      <button
                        type="button"
                        key={sid}
                        role="tab"
                        aria-selected={activeStrategy === sid}
                        className={`strategy-pill ${activeStrategy === sid ? "active" : ""}`}
                        style={
                          activeStrategy === sid
                            ? { borderColor: SCENARIO_COLORS[sid], background: `${SCENARIO_COLORS[sid]}18`, color: "#14243a" }
                            : undefined
                        }
                        onClick={() => {
                          setActiveStrategy(sid);
                          setSelectedNodeId(null);
                        }}
                      >
                        <i style={{ background: SCENARIO_COLORS[sid] }} />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resilience Impact Strip & Visual Toggles */}
              <div className="wave-bar">
                <div className="wave-actions">
                  <button
                    type="button"
                    className={`secondary-button compact ${showSevered ? "toggle-on" : ""}`}
                    onClick={() => setShowSevered(v => !v)}
                    disabled={activeStrategy === "baseline"}
                  >
                    {showSevered ? <Eye size={14} /> : <EyeOff size={14} />}
                    {showSevered ? "Showing severed nodes & edges" : "Hiding removed nodes"}
                  </button>
                  <button
                    type="button"
                    className="quiet-button"
                    onClick={() => setColorMode(m => (m === "component" ? "community" : "component"))}
                  >
                    <Layers3 size={14} />
                    Color: {colorMode === "component" ? "Component status" : "Community"}
                  </button>
                </div>

                <div className="wave-readout">
                  {activeStrategy === "baseline" ? (
                    <>
                      <span>
                        <ShieldCheck size={13} />
                        <b>{fmt(data.original.largestComponent)}</b> in giant component
                      </span>
                      <span>
                        <GitBranch size={13} />
                        <b>{fmt(data.original.componentCount)}</b> components
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        <ShieldAlert size={13} />
                        <b>{activeScenario?.removedCount}</b> removed
                      </span>
                      <span>
                        <Unlink size={13} />
                        <b>{activeScenario?.isolatedNodes}</b> isolated nodes
                      </span>
                      <span>
                        <Activity size={13} />
                        <b>{pctFmt(((activeScenario?.largestComponent ?? 0) / baselineLargest) * 100)}</b> retained
                      </span>
                    </>
                  )}
                </div>
              </div>

              <InteractiveNetworkGraph
                nodes={visibleNodes}
                edges={data.graph.edges}
                getNodeStyle={getNodeStyle}
                getEdgeStyle={getEdgeStyle}
                selectedNodeId={selectedNodeId}
                onSelectNode={node => setSelectedNodeId(node?.user_id ?? null)}
                ariaLabel={`Network resilience graph under ${activeStrategy} strategy`}
                legendItems={
                  colorMode === "component"
                    ? [
                        { label: "Giant component", color: "#2f827a", shape: "dot" },
                        { label: "Detached fragment (F#)", color: "#8172a2", shape: "dot" },
                        { label: "Isolated singleton", color: "#8c9ba0", shape: "dot" },
                        { label: "Removed node (×)", color: "#d6453a", shape: "dot" },
                        { label: "Severed link", color: "#d6453a", shape: "dashed" },
                      ]
                    : [
                        { label: "Node color = community", color: "#e4a24b", shape: "dot" },
                        { label: "Removed node (×)", color: "#d6453a", shape: "dot" },
                        { label: "Severed link", color: "#d6453a", shape: "dashed" },
                      ]
                }
              />
            </section>

            {/* Right Column: Degradation Curve + Targeted Node List */}
            <aside className="viz-side-stack">
              <section className="panel chart-panel compact-viz-card">
                <div className="panel-head">
                  <div>
                    <span className="panel-kicker">COLLAPSE CURVE (0% → 30%)</span>
                    <h2>Giant component retention</h2>
                  </div>
                  <Activity size={18} className="panel-icon" />
                </div>
                <div className="recharts-box">
                  <ResponsiveContainer width="100%" height={240}>
                    <LineChart data={data.curve} margin={{ top: 14, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4ece9" />
                      <XAxis dataKey="percent" tickFormatter={v => `${v}%`} tick={{ fontSize: 11, fill: "#667982" }} />
                      <YAxis domain={[0, 100]} tickFormatter={v => `${v}%`} tick={{ fontSize: 11, fill: "#667982" }} />
                      <Tooltip
                        formatter={(value: number) => `${value}%`}
                        labelFormatter={label => `${label}% nodes removed`}
                        contentStyle={{
                          background: "#fbfdfc",
                          border: "1px solid #d3e0dc",
                          borderRadius: 6,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <ReferenceLine x={removalPercent} stroke="#14243a" strokeDasharray="4 3" />
                      <Line
                        type="monotone"
                        dataKey="degreeLargestPct"
                        name="High-degree"
                        stroke={SCENARIO_COLORS.degree}
                        strokeWidth={activeStrategy === "degree" ? 3 : 1.8}
                        dot={{ r: 2.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="bridgeLargestPct"
                        name="High-betweenness"
                        stroke={SCENARIO_COLORS.bridge}
                        strokeWidth={activeStrategy === "bridge" ? 3 : 1.8}
                        dot={{ r: 2.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="randomLargestPct"
                        name="Random baseline"
                        stroke={SCENARIO_COLORS.random}
                        strokeWidth={activeStrategy === "random" ? 3 : 1.8}
                        dot={{ r: 2.5 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="panel compact-viz-card">
                <div className="panel-head">
                  <div>
                    <span className="panel-kicker">
                      {activeStrategy === "baseline"
                        ? "TOP STRUCTURAL BRIDGES"
                        : `TARGETED NODES (${activeScenario?.removedCount ?? 0} TOTAL)`}
                    </span>
                    <h2>{activeStrategy === "baseline" ? "Vulnerable nodes if attacked" : "Click to locate on graph"}</h2>
                  </div>
                </div>
                <div className="seed-inspector-list">
                  {activeStrategy === "baseline"
                    ? [...data.graph.nodes]
                        .sort((a, b) => b.betweenness - a.betweenness)
                        .slice(0, 8)
                        .map((node, idx) => (
                          <button
                            type="button"
                            key={node.user_id}
                            className={`seed-inspector-row ${selectedNodeId === node.user_id ? "selected" : ""}`}
                            onClick={() => setSelectedNodeId(prev => (prev === node.user_id ? null : node.user_id))}
                          >
                            <span className="seed-rank">0{idx + 1}</span>
                            <div className="seed-meta">
                              <strong>{node.user_id}</strong>
                              <span>{node.community_label.replace("segment_", "Segment ")}</span>
                            </div>
                            <div className="seed-scores">
                              <span>Deg {node.degree}</span>
                              <span>Bridge {fmt(node.betweenness)}</span>
                            </div>
                          </button>
                        ))
                    : (activeScenario?.removedNodes ?? []).slice(0, 10).map((nodeId, idx) => {
                        const node = graphNodeMap.get(nodeId);
                        const inGraph = Boolean(node);
                        return (
                          <button
                            type="button"
                            key={nodeId}
                            disabled={!inGraph}
                            className={`seed-inspector-row ${selectedNodeId === nodeId ? "selected" : ""}`}
                            onClick={() => inGraph && setSelectedNodeId(prev => (prev === nodeId ? null : nodeId))}
                          >
                            <span className="seed-rank removed">×{idx + 1}</span>
                            <div className="seed-meta">
                              <strong>{nodeId}</strong>
                              <span>{node ? node.community_label.replace("segment_", "Segment ") : "Outside visual sample"}</span>
                            </div>
                            <div className="seed-scores">
                              <span>Deg {node?.degree ?? "—"}</span>
                              <span>Bridge {node ? fmt(node.betweenness) : "—"}</span>
                            </div>
                          </button>
                        );
                      })}
                </div>
              </section>
            </aside>
          </div>
        </>
      )}
    </>
  );
}
