import React, { useEffect, useMemo, useState } from "react";
import { Activity, Pause, Play, RotateCcw, SkipForward, SlidersHorizontal, Sparkles, Target } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  type EdgeVisualStyle,
  type GraphEdgeData,
  type GraphNodeData,
  InteractiveNetworkGraph,
  type NodeVisualStyle,
} from "./InteractiveNetworkGraph";

export interface SimulationStrategyResult {
  id: string;
  label: string;
  averageSpread: number;
  minSpread: number;
  maxSpread: number;
  variability: number;
  communityCoverage: number;
  seeds: string[];
  curve: number[];
  waves: string[][];
  activationEdges: Array<{ source: string; target: string; round: number }>;
}

export interface SimulationPayload {
  datasetId: string;
  parameters: {
    seedBudget: number;
    trials: number;
    activationProbability: number;
    run?: number;
  };
  totalNodes: number;
  results: SimulationStrategyResult[];
  winner?: string;
  graph: {
    nodes: GraphNodeData[];
    edges: GraphEdgeData[];
  };
}

interface SeedSimulationViewProps {
  data?: SimulationPayload;
  isPending: boolean;
  isFetching: boolean;
  errorMessage?: string;
  seedBudget: number;
  activationProbability: number;
  trials: number;
  onChangeSeedBudget: (value: number) => void;
  onChangeProbability: (value: number) => void;
  onChangeTrials: (value: number) => void;
  onRerun: () => void;
}

const STRATEGY_COLORS: Record<string, string> = {
  degree: "#e4a24b",
  centrality: "#2f827a",
  community: "#8172a2",
  random: "#667982",
};

const STRATEGY_DESCRIPTIONS: Record<string, string> = {
  degree: "Targets top high-degree hubs with the most direct connections.",
  centrality: "Targets structural bridges (high betweenness & closeness) linking clusters.",
  community: "Distributes seeds across distinct audience segments to avoid overlap.",
  random: "Uniform random baseline to verify whether structured targeting beats luck.",
};

function fmt(value: number | undefined) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value ?? 0);
}

export function SeedSimulationView({
  data,
  isPending,
  isFetching,
  errorMessage,
  seedBudget,
  activationProbability,
  trials,
  onChangeSeedBudget,
  onChangeProbability,
  onChangeTrials,
  onRerun,
}: SeedSimulationViewProps) {
  const [activeStrategyId, setActiveStrategyId] = useState<string>("centrality");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeRound, setActiveRound] = useState<number | "all">("all");
  const [playing, setPlaying] = useState(false);

  // Sync default strategy to winner on first load if current selection missing
  useEffect(() => {
    if (!data?.results.length) return;
    if (!data.results.some(r => r.id === activeStrategyId)) {
      setActiveStrategyId(data.winner ?? data.results[0].id);
    }
  }, [data, activeStrategyId]);

  const activeStrategy = useMemo(
    () => data?.results.find(r => r.id === activeStrategyId) ?? data?.results[0],
    [data, activeStrategyId],
  );

  const maxWave = Math.max((activeStrategy?.waves.length ?? 1) - 1, 0);

  // Clamp activeRound when strategy or simulation updates
  useEffect(() => {
    if (activeRound !== "all" && activeRound > maxWave) {
      setActiveRound(maxWave);
    }
  }, [maxWave, activeRound]);

  // Step-by-step cascade playback timer
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setActiveRound(prev => {
        const current = prev === "all" ? 0 : prev;
        if (current >= maxWave) {
          setPlaying(false);
          return "all";
        }
        return current + 1;
      });
    }, 850);
    return () => window.clearInterval(timer);
  }, [playing, maxWave]);

  const effectiveRound = activeRound === "all" ? maxWave : activeRound;

  const { seedSet, nodeWaveMap, activeEdgeMap, activeCountAtRound, frontierCount } = useMemo(() => {
    const seeds = new Set<string>(activeStrategy?.seeds ?? []);
    const waveMap = new Map<string, number>();
    const edgeMap = new Map<string, number>();
    let totalAtRound = 0;

    if (activeStrategy) {
      activeStrategy.waves.forEach((waveNodes, roundIdx) => {
        if (roundIdx <= effectiveRound) {
          totalAtRound += waveNodes.length;
          for (const id of waveNodes) {
            if (!waveMap.has(id)) waveMap.set(id, roundIdx);
          }
        }
      });
      for (const edge of activeStrategy.activationEdges) {
        if (edge.round <= effectiveRound) {
          edgeMap.set(`${edge.source}\u0000${edge.target}`, edge.round);
        }
      }
    }

    const frontier = activeStrategy?.waves[effectiveRound]?.length ?? 0;
    return {
      seedSet: seeds,
      nodeWaveMap: waveMap,
      activeEdgeMap: edgeMap,
      activeCountAtRound: totalAtRound,
      frontierCount: frontier,
    };
  }, [activeStrategy, effectiveRound]);

  const strategyAccent = STRATEGY_COLORS[activeStrategy?.id ?? "centrality"] ?? "#2f827a";

  const getNodeStyle = (node: GraphNodeData): NodeVisualStyle => {
    if (seedSet.has(node.user_id)) {
      return {
        role: "seed",
        fillColor: "#e4a24b",
        ringColor: strategyAccent,
        radius: 11.5,
        opacity: 1,
        showLabel: true,
        badgeText: "S",
        statusText: `Seed node (${activeStrategy?.label ?? ""})`,
      };
    }

    const wave = nodeWaveMap.get(node.user_id);
    if (wave !== undefined) {
      const isFrontier = wave === effectiveRound && activeRound !== "all";
      return {
        role: "activated",
        fillColor: wave === 1 ? "#2f827a" : "#5276a5",
        ringColor: isFrontier ? "#2f827a" : undefined,
        radius: isFrontier ? 9 : 7.5,
        opacity: 0.96,
        showLabel: isFrontier || wave === 1,
        badgeText: `R${wave}`,
        statusText: `Activated in wave ${wave}`,
      };
    }

    return {
      role: "unreached",
      fillColor: "#c5d1d2",
      radius: Math.min(6.5, 4 + node.degree / 18),
      opacity: 0.42,
      showLabel: false,
      statusText: "Unreached in representative cascade",
    };
  };

  const getEdgeStyle = (edge: GraphEdgeData): EdgeVisualStyle => {
    const cascadeRound = activeEdgeMap.get(`${edge.source}\u0000${edge.target}`);
    if (cascadeRound !== undefined) {
      const isCurrentWave = activeRound !== "all" && cascadeRound === effectiveRound;
      return {
        status: "cascade",
        stroke: isCurrentWave ? "#d97724" : "#2f827a",
        strokeWidth: isCurrentWave ? 2.5 : 1.85,
        opacity: 0.92,
        arrow: true,
      };
    }

    const touchesActive = nodeWaveMap.has(edge.source) || nodeWaveMap.has(edge.target);
    return {
      status: touchesActive ? "normal" : "dimmed",
      stroke: touchesActive ? "#9eb0b2" : "#d3e0dc",
      strokeWidth: 0.85,
      opacity: touchesActive ? 0.28 : 0.14,
      arrow: false,
    };
  };

  // Multi-strategy diffusion curve data for Recharts
  const chartData = useMemo(() => {
    if (!data?.results.length) return [];
    const maxLen = Math.max(...data.results.map(r => r.curve.length), 1);
    return Array.from({ length: maxLen }, (_, round) => {
      const row: Record<string, number | string> = { round: `R${round}` };
      for (const res of data.results) {
        row[res.id] = res.curve[round] ?? res.curve[res.curve.length - 1] ?? 0;
      }
      return row;
    });
  }, [data]);

  return (
    <>
      <div className="experiment-controls panel sim-controls-panel">
        <div className="sim-params-header">
          <div>
            <span className="panel-kicker">INDEPENDENT CASCADE PARAMETERS</span>
            <strong>Compare all four seeding strategies on the live graph</strong>
            <span>Click any strategy card or pill below to highlight its chosen seed nodes and trace how influence spreads wave by wave.</span>
          </div>
          <button className="primary-button" onClick={onRerun} disabled={isFetching}>
            <Play size={16} />
            {isFetching ? "Running…" : "Run new trials"}
          </button>
        </div>

        <div className="sim-sliders">
          <label className="sim-slider-field">
            <div>
              <span>Seed budget</span>
              <strong>{seedBudget} seeds</strong>
            </div>
            <input
              type="range"
              min={1}
              max={12}
              step={1}
              value={seedBudget}
              onChange={e => onChangeSeedBudget(Number(e.target.value))}
            />
          </label>

          <label className="sim-slider-field">
            <div>
              <span>Activation probability</span>
              <strong>{Math.round(activationProbability * 100)}%</strong>
            </div>
            <input
              type="range"
              min={5}
              max={75}
              step={1}
              value={Math.round(activationProbability * 100)}
              onChange={e => onChangeProbability(Number(e.target.value) / 100)}
            />
          </label>

          <label className="sim-slider-field">
            <div>
              <span>Monte Carlo trials</span>
              <strong>{trials} runs</strong>
            </div>
            <input
              type="range"
              min={4}
              max={40}
              step={2}
              value={trials}
              onChange={e => onChangeTrials(Number(e.target.value))}
            />
          </label>
        </div>
      </div>

      {errorMessage && <div className="error-box">Simulation failed: {errorMessage}</div>}
      {isPending && (
        <div className="empty-state">
          <Activity size={20} />
          <strong>Running the network experiment…</strong>
          <span>Comparing Degree-based, Centrality-based, Community-aware, and Random baseline strategies.</span>
        </div>
      )}

      {data && (
        <>
          {/* 4 Strategy Comparison Cards */}
          <div className="simulation-grid">
            {data.results.map((result, index) => {
              const isWinner = result.id === data.winner;
              const isActive = result.id === activeStrategy?.id;
              const accent = STRATEGY_COLORS[result.id] ?? "#2f827a";
              return (
                <section
                  key={result.id}
                  className={`panel strategy-card interactive ${isWinner ? "recommended" : ""} ${isActive ? "active-strategy" : ""}`}
                  style={{ borderTop: `3px solid ${accent}` }}
                  onClick={() => {
                    setActiveStrategyId(result.id);
                    setSelectedNodeId(null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveStrategyId(result.id);
                      setSelectedNodeId(null);
                    }
                  }}
                >
                  <div className="strategy-head">
                    <div>
                      <span className="panel-kicker">
                        {isActive ? "VIEWING ON GRAPH" : isWinner ? "TOP RESULT IN THIS RUN" : `STRATEGY 0${index + 1}`}
                      </span>
                      <h2>{result.label}</h2>
                    </div>
                    {isWinner && <span className="recommend-tag">Best reach</span>}
                  </div>
                  <div className="big-spread">
                    {fmt(result.averageSpread)}
                    <span>
                      avg reached ({((result.averageSpread / Math.max(data.totalNodes, 1)) * 100).toFixed(1)}% of network)
                    </span>
                  </div>
                  <div className="spread-bar">
                    <i
                      style={{
                        width: `${Math.min(100, (result.averageSpread / Math.max(data.totalNodes, 1)) * 100)}%`,
                        background: accent,
                      }}
                    />
                  </div>
                  <div className="strategy-stats">
                    <span>
                      <strong>
                        {fmt(result.minSpread)}–{fmt(result.maxSpread)}
                      </strong>
                      range
                    </span>
                    <span>
                      <strong>{fmt(result.variability)}</strong>variability
                    </span>
                    <span>
                      <strong>{fmt(result.communityCoverage)}</strong>communities
                    </span>
                  </div>
                  <div className="seed-list">
                    {result.seeds.map(seed => (
                      <button
                        type="button"
                        key={seed}
                        className={`seed-chip ${selectedNodeId === seed && isActive ? "selected" : ""}`}
                        onClick={e => {
                          e.stopPropagation();
                          setActiveStrategyId(result.id);
                          setSelectedNodeId(prev => (prev === seed ? null : seed));
                        }}
                        title={`Highlight ${seed} on graph`}
                      >
                        {seed}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Interactive Network Visualization + Diffusion Trajectory */}
          <div className="viz-workspace-grid">
            <section className="panel viz-main-panel">
              <div className="viz-panel-head">
                <div>
                  <span className="panel-kicker">SEED & CASCADE TOPOLOGY</span>
                  <h2>{activeStrategy?.label} — highlighted seed & propagation map</h2>
                  <p className="viz-subtitle">{STRATEGY_DESCRIPTIONS[activeStrategy?.id ?? "centrality"]}</p>
                </div>
                <div className="strategy-pills" role="tablist" aria-label="Choose seeding strategy">
                  {data.results.map(res => (
                    <button
                      type="button"
                      key={res.id}
                      role="tab"
                      aria-selected={res.id === activeStrategy?.id}
                      className={`strategy-pill ${res.id === activeStrategy?.id ? "active" : ""}`}
                      style={
                        res.id === activeStrategy?.id
                          ? { borderColor: STRATEGY_COLORS[res.id], background: `${STRATEGY_COLORS[res.id]}18`, color: "#14243a" }
                          : undefined
                      }
                      onClick={() => {
                        setActiveStrategyId(res.id);
                        setSelectedNodeId(null);
                      }}
                    >
                      <i style={{ background: STRATEGY_COLORS[res.id] }} />
                      {res.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Wave Scrubber Bar */}
              <div className="wave-bar">
                <div className="wave-actions">
                  <button
                    type="button"
                    className="secondary-button compact"
                    onClick={() => {
                      if (!playing && activeRound === "all") setActiveRound(0);
                      setPlaying(p => !p);
                    }}
                  >
                    {playing ? <Pause size={14} /> : <Play size={14} />}
                    {playing ? "Pause cascade" : "Animate waves"}
                  </button>
                  <button
                    type="button"
                    className="quiet-button"
                    onClick={() => {
                      setPlaying(false);
                      setActiveRound(prev => {
                        const cur = prev === "all" ? 0 : prev;
                        return cur >= maxWave ? "all" : cur + 1;
                      });
                    }}
                  >
                    <SkipForward size={14} />
                    Step round
                  </button>
                  <button
                    type="button"
                    className={`quiet-button ${activeRound === "all" ? "active-pill" : ""}`}
                    onClick={() => {
                      setPlaying(false);
                      setActiveRound("all");
                    }}
                  >
                    <RotateCcw size={13} />
                    Show all ({maxWave} waves)
                  </button>
                </div>

                <div className="wave-rounds">
                  {Array.from({ length: maxWave + 1 }, (_, r) => (
                    <button
                      type="button"
                      key={r}
                      className={`round-chip ${effectiveRound === r && activeRound !== "all" ? "active" : r <= effectiveRound ? "reached" : ""}`}
                      onClick={() => {
                        setPlaying(false);
                        setActiveRound(r);
                      }}
                    >
                      {r === 0 ? "Seeds" : `R${r}`}
                    </button>
                  ))}
                </div>

                <div className="wave-readout">
                  <span>
                    <Target size={13} />
                    <b>{seedSet.size}</b> seeds
                  </span>
                  <span>
                    <Sparkles size={13} />
                    <b>{activeCountAtRound}</b> reached ({activeRound === "all" ? "final" : `round ${effectiveRound}`})
                  </span>
                  <span>
                    <SlidersHorizontal size={13} />
                    <b>{frontierCount}</b> in frontier
                  </span>
                </div>
              </div>

              <InteractiveNetworkGraph
                nodes={data.graph.nodes}
                edges={data.graph.edges}
                getNodeStyle={getNodeStyle}
                getEdgeStyle={getEdgeStyle}
                selectedNodeId={selectedNodeId}
                onSelectNode={node => setSelectedNodeId(node?.user_id ?? null)}
                ariaLabel={`${activeStrategy?.label} seed simulation network`}
                legendItems={[
                  { label: "Seed node (S)", color: "#e4a24b", shape: "dot" },
                  { label: "Wave 1 activated", color: "#2f827a", shape: "dot" },
                  { label: "Wave 2+ activated", color: "#5276a5", shape: "dot" },
                  { label: "Unreached node", color: "#c5d1d2", shape: "dot" },
                  { label: "Activation path", color: "#d97724", shape: "line" },
                ]}
              />
            </section>

            {/* Right Column: Multi-Strategy Diffusion Curve + Seed Breakdown */}
            <aside className="viz-side-stack">
              <section className="panel chart-panel compact-viz-card">
                <div className="panel-head">
                  <div>
                    <span className="panel-kicker">DIFFUSION TRAJECTORY</span>
                    <h2>Cumulative reach by wave</h2>
                  </div>
                  <Activity size={18} className="panel-icon" />
                </div>
                <div className="recharts-box">
                  <ResponsiveContainer width="100%" height={240}>
                    <LineChart data={chartData} margin={{ top: 14, right: 16, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e4ece9" />
                      <XAxis dataKey="round" tick={{ fontSize: 11, fill: "#667982" }} />
                      <YAxis tick={{ fontSize: 11, fill: "#667982" }} />
                      <Tooltip
                        contentStyle={{
                          background: "#fbfdfc",
                          border: "1px solid #d3e0dc",
                          borderRadius: 6,
                          fontSize: 12,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      {data.results.map(res => (
                        <Line
                          key={res.id}
                          type="monotone"
                          dataKey={res.id}
                          name={res.label}
                          stroke={STRATEGY_COLORS[res.id]}
                          strokeWidth={res.id === activeStrategy?.id ? 3 : 1.7}
                          strokeOpacity={res.id === activeStrategy?.id ? 1 : 0.62}
                          dot={{ r: res.id === activeStrategy?.id ? 3.5 : 2 }}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="panel compact-viz-card">
                <div className="panel-head">
                  <div>
                    <span className="panel-kicker">CHOSEN SEEDS ({activeStrategy?.label})</span>
                    <h2>Click a seed to focus</h2>
                  </div>
                </div>
                <div className="seed-inspector-list">
                  {activeStrategy?.seeds.map((seedId, idx) => {
                    const node = data.graph.nodes.find(n => n.user_id === seedId);
                    const selected = selectedNodeId === seedId;
                    return (
                      <button
                        type="button"
                        key={seedId}
                        className={`seed-inspector-row ${selected ? "selected" : ""}`}
                        onClick={() => setSelectedNodeId(prev => (prev === seedId ? null : seedId))}
                      >
                        <span className="seed-rank">0{idx + 1}</span>
                        <div className="seed-meta">
                          <strong>{seedId}</strong>
                          <span>{node?.community_label.replace("segment_", "Segment ") ?? "—"}</span>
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
