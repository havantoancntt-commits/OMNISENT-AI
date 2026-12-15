import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Eye,
  Layers,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { formatAssetPrice } from '../engine/symbolSearch';
import type {
  AgentState,
  DebateTurn,
  MarketTicker,
  OrderBookSnapshot,
  PortfolioSummary,
  TradingMode,
  TradingSignal,
} from '../engine/types';
import { CompanyDossierModal } from './CompanyProfileBoard';
import {
  buildLiveWorkDialogues,
  resolveBubbleScreenPlacements,
  type AgentDialogueBubble,
  type LiveWorkDialogueFrame,
  type ProjectedAnchor,
} from './trading3d/agentDialogue';
import { buildTradingRoomEnvironment, type RoomScreens } from './trading3d/roomBuilder';
import {
  buildRobotTradingStaff,
  computeRobotFocusPose,
  getAgentRoleColor,
  type RobotRig,
} from './trading3d/robotFactory';
import { buildRobotLiveWorkView } from './trading3d/workstationScreen';
import { useI18n } from '../i18n/I18nContext';
import type { Locale, TranslationKey } from '../i18n/translations';

export type CameraPreset = 'ROOM_WIDE' | 'DEBATE_TABLE' | 'ORDERBOOK' | 'RISK_ENFORCER' | 'ZENITH';

interface Workspace3DProps {
  agents: AgentState[];
  selectedTicker: MarketTicker | null;
  orderBook: OrderBookSnapshot | null;
  portfolio: PortfolioSummary;
  tradingMode: TradingMode;
  latestSignal?: TradingSignal | null;
  openPositionsCount?: number;
  compact?: boolean;
  debateRunning?: boolean;
  onSelectAgent?: (agent: AgentState) => void;
  onExpandFull?: () => void;
  onRunDebate?: () => void;
}

const CAMERA_TARGETS: Record<
  CameraPreset,
  { pos: [number, number, number]; target: [number, number, number]; labelKey: TranslationKey }
> = {
  ROOM_WIDE: { pos: [0, 5.35, 12.3], target: [0, 1.55, -0.6], labelKey: 'room.cam.ROOM_WIDE' },
  DEBATE_TABLE: { pos: [0, 3.6, 7.6], target: [0, 1.1, 0], labelKey: 'room.cam.DEBATE_TABLE' },
  ORDERBOOK: { pos: [10.6, 4.4, 8.2], target: [0, 0.8, 0], labelKey: 'room.cam.ORDERBOOK' },
  RISK_ENFORCER: { pos: [-5.8, 3.1, 6.8], target: [1.6, 0.9, 1.8], labelKey: 'room.cam.RISK_ENFORCER' },
  ZENITH: { pos: [0, 15.2, 4.0], target: [0, 0, -0.5], labelKey: 'room.cam.ZENITH' },
};

// Pre-allocated scratch math objects (zero GC inside animation loop)
const _vec3 = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _p2 = new THREE.Vector3();
const _s0 = new THREE.Vector3();
const _s1 = new THREE.Vector3();
const _s2 = new THREE.Vector3();
const _projVec3 = new THREE.Vector3();
const _projAnchors: ProjectedAnchor[] = [];

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function getPhaseColorHex(phase?: string): number {
  switch (phase) {
    case 'PROPOSE':
      return 0x22d3ee;
    case 'CHALLENGE':
      return 0xf59e0b;
    case 'REBUTTAL':
      return 0x818cf8;
    case 'VETO':
      return 0xf43f5e;
    case 'VERDICT':
    case 'RISK':
      return 0x10b981;
    case 'EXEC':
      return 0x34d399;
    case 'SYNC':
    default:
      return 0x38bdf8;
  }
}

function normalizeAngleDelta(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return THREE.MathUtils.clamp(a, -1.05, 1.05);
}

export const Workspace3D: React.FC<Workspace3DProps> = ({
  agents,
  selectedTicker,
  orderBook,
  portfolio,
  tradingMode,
  latestSignal = null,
  openPositionsCount,
  compact = false,
  debateRunning = false,
  onSelectAgent,
  onExpandFull,
  onRunDebate,
}) => {
  const { locale, t } = useI18n();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPreset>('ROOM_WIDE');
  const [dockOpen, setDockOpen] = useState(() =>
    !compact && (typeof window === 'undefined' ? true : window.innerWidth >= 640),
  );
  const [showOrderBook3D, setShowOrderBook3D] = useState(true);
  const [showDebateBeams, setShowDebateBeams] = useState(true);
  const [showSpeechBubbles, setShowSpeechBubbles] = useState(true);
  const [debatePlaying, setDebatePlaying] = useState(true);
  const [activeTurnIdx, setActiveTurnIdx] = useState(0);
  const [liveTickIdx, setLiveTickIdx] = useState(0);
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(
    agents[0]?.id ?? null,
  );
  const [focusedAgentId, setFocusedAgentId] = useState<string | null>(null);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const debateRounds: DebateTurn[] = latestSignal?.debateRounds ?? [];

  // Reset debate playback step when active signal switches or clears
  const lastSignalIdRef = useRef<string | null>(null);
  useEffect(() => {
    const nextId = latestSignal?.id ?? null;
    if (nextId !== lastSignalIdRef.current) {
      lastSignalIdRef.current = nextId;
      setActiveTurnIdx(0);
      setDebatePlaying(Boolean(nextId));
    }
  }, [latestSignal?.id]);

  // Auto-advance robot debate transcript cleanly at 3.2s intervals
  useEffect(() => {
    if (!debatePlaying || debateRounds.length <= 1) return;
    const id = window.setInterval(() => {
      setActiveTurnIdx((prev) => (prev + 1) % debateRounds.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, [debatePlaying, debateRounds.length]);

  // Continuously rotate live peer-to-peer Crypto Quant work communication threads every 3.8s
  useEffect(() => {
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setLiveTickIdx((prev) => prev + 1);
    }, 3800);
    return () => window.clearInterval(id);
  }, []);

  const activeTurn: DebateTurn | null =
    debateRounds.length > 0 ? debateRounds[activeTurnIdx % debateRounds.length] : null;

  const effectiveOpenPosCount = openPositionsCount ?? (portfolio.usedMarginUsd > 0 ? 1 : 0);

  // Synthesize live, real-data Crypto Quant conversations across agents
  const liveDialogue: LiveWorkDialogueFrame = useMemo(
    () =>
      buildLiveWorkDialogues({
        agents,
        ticker: selectedTicker,
        orderBook,
        portfolio,
        signal: latestSignal,
        activeTurn,
        tradingMode,
        openPositionsCount: effectiveOpenPosCount,
        tickIndex: liveTickIdx,
        locale,
        maxBubbles: compact ? 2 : 3,
      }),
    [
      agents,
      selectedTicker,
      orderBook,
      portfolio,
      latestSignal,
      activeTurn,
      tradingMode,
      effectiveOpenPosCount,
      liveTickIdx,
      locale,
      compact,
    ],
  );

  const activeBubblesByAgent = useMemo(() => {
    const map: Record<string, AgentDialogueBubble> = {};
    for (const b of liveDialogue.bubbles) {
      map[b.agentId] = b;
    }
    return map;
  }, [liveDialogue]);

  const visibleBubbles = useMemo(() => {
    if (!showSpeechBubbles || webglUnavailable) return [];
    if (focusedAgentId) {
      return liveDialogue.bubbles.filter((b) => b.agentId === focusedAgentId);
    }
    return liveDialogue.bubbles;
  }, [showSpeechBubbles, webglUnavailable, focusedAgentId, liveDialogue]);

  // DOM element refs for zero-React-rerender 60fps speech bubble positioning
  const bubbleCardRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const bubbleTailRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const syncBubblesRef = useRef<(() => void) | null>(null);

  // Refs synced from React props so WebGL canvas never tears down on telemetry ticks
  const agentsRef = useRef(agents);
  agentsRef.current = agents;
  const tickerRef = useRef(selectedTicker);
  tickerRef.current = selectedTicker;
  const orderBookRef = useRef(orderBook);
  orderBookRef.current = orderBook;
  const tradingModeRef = useRef(tradingMode);
  tradingModeRef.current = tradingMode;
  const portfolioRef = useRef(portfolio);
  portfolioRef.current = portfolio;
  const signalRef = useRef(latestSignal);
  signalRef.current = latestSignal;
  const activeTurnRef = useRef(activeTurn);
  activeTurnRef.current = activeTurn;
  const liveDialogueRef = useRef(liveDialogue);
  liveDialogueRef.current = liveDialogue;
  const activeBubblesByAgentRef = useRef(activeBubblesByAgent);
  activeBubblesByAgentRef.current = activeBubblesByAgent;
  const visibleBubblesRef = useRef(visibleBubbles);
  visibleBubblesRef.current = visibleBubbles;
  const openPositionsCountRef = useRef(effectiveOpenPosCount);
  openPositionsCountRef.current = effectiveOpenPosCount;
  const showObRef = useRef(showOrderBook3D);
  showObRef.current = showOrderBook3D;
  const showBeamsRef = useRef(showDebateBeams);
  showBeamsRef.current = showDebateBeams;
  const showBubblesRef = useRef(showSpeechBubbles);
  showBubblesRef.current = showSpeechBubbles;
  const dockOpenRef = useRef(dockOpen);
  dockOpenRef.current = dockOpen;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const onSelectAgentRef = useRef(onSelectAgent);
  onSelectAgentRef.current = onSelectAgent;
  const localeRef = useRef<Locale>(locale);
  localeRef.current = locale;

  const agentStateFingerprint = agents
    .map((a) => `${a.id}:${a.status}:${a.enabled ? 1 : 0}:${a.latencyMs}:${a.currentTask}`)
    .join('|');

  const screensDirtyRef = useRef(true);
  const robotScreensDirtyRef = useRef(true);
  useEffect(() => {
    screensDirtyRef.current = true;
    robotScreensDirtyRef.current = true;
  }, [
    locale,
    selectedTicker?.lastPrice,
    selectedTicker?.symbol,
    selectedTicker?.marketType,
    selectedTicker?.exchange,
    orderBook?.timestampUtc,
    latestSignal?.id,
    debateRounds.length,
    activeTurnIdx,
    activeTurn?.step,
    activeTurn?.speakerId,
    liveTickIdx,
    liveDialogue.headline,
    tradingMode,
    portfolio.totalEquityUsd,
    portfolio.unrealizedPnlUsd,
    portfolio.totalClosedTrades,
    effectiveOpenPosCount,
    agentStateFingerprint,
  ]);

  // Immediately re-project speech bubbles whenever active bubbles or dock layout changes
  useEffect(() => {
    syncBubblesRef.current?.();
  }, [visibleBubbles, dockOpen, compact, focusedAgentId]);

  const robotRigsRef = useRef<Map<string, RobotRig>>(new Map());

  const presetRef = useRef<{
    active: boolean;
    pos: [number, number, number];
    target: [number, number, number];
  }>({
    active: false,
    pos: CAMERA_TARGETS.ROOM_WIDE.pos,
    target: CAMERA_TARGETS.ROOM_WIDE.target,
  });

  const triggerPreset = (nextPreset: CameraPreset) => {
    setFocusedAgentId(null);
    setPreset(nextPreset);
    const cfg = CAMERA_TARGETS[nextPreset];
    presetRef.current = {
      active: true,
      pos: cfg.pos,
      target: cfg.target,
    };
  };

  const focusRobotById = (agentId: string) => {
    setInspectedAgentId(agentId);
    setFocusedAgentId(agentId);
    const rig = robotRigsRef.current.get(agentId);
    if (rig) {
      const pose = computeRobotFocusPose(rig);
      presetRef.current = {
        active: true,
        pos: pose.pos,
        target: pose.target,
      };
    }
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    const isLowPowerMode = isSoftwareGl || isMobileViewport;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isLowPowerMode,
        powerPreference: isMobileViewport ? 'low-power' : 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(
      isSoftwareGl
        ? 1
        : isMobileViewport
          ? 1
          : Math.min(window.devicePixelRatio, compactRef.current ? 1.25 : 1.5),
    );
    renderer.shadowMap.enabled = !isLowPowerMode;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(container.clientWidth, 320);
    const initH = Math.max(container.clientHeight, 240);
    renderer.setSize(initW, initH);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060a11);
    scene.fog = new THREE.FogExp2(0x060a11, 0.02);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(45, initW / initH, 0.1, 140);
    camera.position.set(...CAMERA_TARGETS.ROOM_WIDE.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 1.05;
    controls.maxDistance = 26;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(...CAMERA_TARGETS.ROOM_WIDE.target);
    controls.addEventListener('start', () => {
      presetRef.current.active = false;
    });

    // Three-point warm/cool institutional lighting rig
    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x0f172a, 0.92);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1e0, 2.15);
    keyLight.position.set(8, 13, 9);
    if (!isLowPowerMode) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -11;
      keyLight.shadow.camera.right = 11;
      keyLight.shadow.camera.top = 11;
      keyLight.shadow.camera.bottom = -11;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x06b6d4, 1.4);
    rimLight.position.set(-9, 6, -8);
    scene.add(rimLight);

    // Build Institutional Crypto Quant 3D Trading Room + Panoramic Wall Holo-Screens
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const room = buildTradingRoomEnvironment(scene, maxAniso);
    const screens: RoomScreens = room.screens;

    // Build Composite Articulated 3D Robot Trading Staff + Individual Live Workstation Monitors
    let robotRigs = new Map<string, RobotRig>();
    let interactables: THREE.Object3D[] = [room.companyBoardProxy];
    let updateRobotScreensFn:
      | ((
          agents: AgentState[],
          ctxData: Parameters<ReturnType<typeof buildRobotTradingStaff>['updateScreens']>[1],
        ) => void)
      | null = null;
    let disposeRobotsFn: (() => void) | null = null;
    const ensureRobotsBuilt = () => {
      if (robotRigs.size === 0 && agentsRef.current.length > 0) {
        const built = buildRobotTradingStaff(scene, agentsRef.current, maxAniso);
        robotRigs = built.rigs;
        robotRigsRef.current = built.rigs;
        interactables = [room.companyBoardProxy, ...built.interactables];
        updateRobotScreensFn = built.updateScreens;
        disposeRobotsFn = built.dispose;
        robotScreensDirtyRef.current = true;
      }
    };
    ensureRobotsBuilt();

    // --- 3D Order Book Depth Towers flanking the trading floor ---
    const obCount = 20;
    const obGeo = new THREE.BoxGeometry(0.28, 1, 0.28);
    const obMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      metalness: 0.45,
      roughness: 0.35,
    });
    const obInstanced = new THREE.InstancedMesh(obGeo, obMat, obCount);
    obInstanced.frustumCulled = false;
    scene.add(obInstanced);

    // --- Primary 3D Inter-Agent Comms / Debate Beam Arc + Traveling Logic Pulses ---
    const arcSegments = 24;
    const arcPoints: THREE.Vector3[] = Array.from(
      { length: arcSegments + 1 },
      () => new THREE.Vector3(),
    );
    const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPoints);
    const arcMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.88,
    });
    const debateArcLine = new THREE.Line(arcGeo, arcMat);
    debateArcLine.frustumCulled = false;
    scene.add(debateArcLine);

    const pulseCount = 10;
    const pulseGeo = new THREE.SphereGeometry(0.085, 8, 8);
    const pulseMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const pulseInstanced = new THREE.InstancedMesh(pulseGeo, pulseMat, pulseCount);
    pulseInstanced.frustumCulled = false;
    scene.add(pulseInstanced);

    // --- Secondary Peer Synchronization Arc + Packets ---
    const secArcPoints: THREE.Vector3[] = Array.from(
      { length: arcSegments + 1 },
      () => new THREE.Vector3(),
    );
    const secArcGeo = new THREE.BufferGeometry().setFromPoints(secArcPoints);
    const secArcMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
    });
    const secondaryArcLine = new THREE.Line(secArcGeo, secArcMat);
    secondaryArcLine.frustumCulled = false;
    scene.add(secondaryArcLine);

    const secPulseCount = 5;
    const secPulseGeo = new THREE.SphereGeometry(0.055, 6, 6);
    const secPulseMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const secPulseInstanced = new THREE.InstancedMesh(secPulseGeo, secPulseMat, secPulseCount);
    secPulseInstanced.frustumCulled = false;
    scene.add(secPulseInstanced);

    // Project active conversing robot head positions to crisp HTML Speech Bubbles
    const updateSpeechBubbleDom = () => {
      if (!showBubblesRef.current || !container) return;
      const bubbles = visibleBubblesRef.current;
      if (bubbles.length === 0) return;

      const viewW = container.clientWidth;
      const viewH = container.clientHeight;
      if (viewW <= 0 || viewH <= 0) return;

      camera.updateMatrixWorld();
      _projAnchors.length = 0;

      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i];
        const rig = robotRigs.get(b.agentId);
        if (!rig) continue;
        _projVec3.set(
          rig.group.position.x,
          rig.group.position.y + rig.headCrownLocalY * rig.scale,
          rig.group.position.z,
        );
        _projVec3.project(camera);

        const sx = ((_projVec3.x + 1) * 0.5) * viewW;
        const sy = (-(_projVec3.y - 1) * 0.5) * viewH;
        _projAnchors.push({
          agentId: b.agentId,
          x: sx,
          y: sy,
          ndcZ: _projVec3.z,
          priority: b.priority,
          visible: _projVec3.z >= -1 && _projVec3.z <= 1,
        });
      }

      const isCompact = compactRef.current || viewW < 640;
      const boxW = isCompact
        ? viewW < 420
          ? Math.min(196, Math.max(170, Math.round(viewW * 0.48)))
          : Math.min(204, Math.max(164, Math.round(viewW * 0.42)))
        : Math.min(244, Math.max(200, Math.round(viewW * 0.22)));
      const boxH = isCompact ? 70 : 76;
      const bottomSafe = isCompact
        ? dockOpenRef.current
          ? 195
          : 58
        : dockOpenRef.current
          ? 248
          : 68;

      const placements = resolveBubbleScreenPlacements(_projAnchors, viewW, viewH, {
        boxWidth: boxW,
        boxHeight: boxH,
        topSafe: 54,
        bottomSafe,
        sidePad: 10,
      });

      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i];
        const el = bubbleCardRefs.current[b.agentId];
        if (!el) continue;
        const p = placements.get(b.agentId);
        if (!p || !p.visible) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          el.style.transform = 'translate3d(-9999px, -9999px, 0)';
          continue;
        }
        el.style.width = `${p.boxWidth}px`;
        el.style.transform = `translate3d(${p.boxLeft}px, ${p.boxTop}px, 0)`;
        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';

        const tailEl = bubbleTailRefs.current[b.agentId];
        if (tailEl) {
          tailEl.style.transform = `translate3d(${p.tailOffsetX - 5}px, 0, 0) rotate(45deg)`;
        }
      }
    };
    syncBubblesRef.current = updateSpeechBubbleDom;

    // Raycasting setup (Layer 1 simplified proxies)
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(interactables, false);
      if (hits.length > 0) {
        if (hits[0].object.userData.companyBoard) {
          setCompanyModalOpen(true);
          return;
        }
        const hitId = hits[0].object.userData.agentId as string | undefined;
        if (hitId) {
          focusRobotById(hitId);
          const found = agentsRef.current.find((a) => a.id === hitId);
          if (found && onSelectAgentRef.current) {
            onSelectAgentRef.current(found);
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(container.clientWidth, 280);
      const h = Math.max(container.clientHeight, 220);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      updateSpeechBubbleDom();
    });
    ro.observe(container);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let disposed = false;
    const startMs = performance.now();
    let lastMs = startMs;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 6);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 85);
        }
      };
      frameId = window.setTimeout(poll, 6);
    }

    let lastMobileDrawMs = 0;

    const tick = () => {
      if (disposed) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        frameId = window.setTimeout(tick, 450);
        return;
      }
      const nowMs = performance.now();
      const minFrameIntervalMs = isMobileViewport || compactRef.current ? 33 : 0;
      if (minFrameIntervalMs > 0 && nowMs - lastMobileDrawMs < minFrameIntervalMs) {
        frameId = requestAnimationFrame(tick);
        return;
      }
      lastMobileDrawMs = nowMs;
      const dt = Math.min((nowMs - lastMs) / 1000, 0.1);
      lastMs = nowMs;
      const elapsed = (nowMs - startMs) / 1000;

      ensureRobotsBuilt();

      // Redraw wall screens only when telemetry / dialogue / locale changes
      if (screensDirtyRef.current) {
        screensDirtyRef.current = false;
        screens.drawScreens({
          ticker: tickerRef.current,
          orderBook: orderBookRef.current,
          signal: signalRef.current,
          activeTurn: activeTurnRef.current,
          liveDialogue: liveDialogueRef.current,
          tradingMode: tradingModeRef.current,
          locale: localeRef.current,
        });
      }

      // Redraw individual robot workstation screens selectively
      if (robotScreensDirtyRef.current && updateRobotScreensFn) {
        robotScreensDirtyRef.current = false;
        updateRobotScreensFn(agentsRef.current, {
          ticker: tickerRef.current,
          orderBook: orderBookRef.current,
          portfolio: portfolioRef.current,
          signal: signalRef.current,
          activeTurn: activeTurnRef.current,
          activeBubblesByAgent: activeBubblesByAgentRef.current,
          tradingMode: tradingModeRef.current,
          openPositionsCount: openPositionsCountRef.current,
          locale: localeRef.current,
        });
      }

      // Smooth damped camera preset transitions
      if (presetRef.current.active) {
        _targetPos.set(...presetRef.current.pos);
        _targetLook.set(...presetRef.current.target);
        const lambda = 7.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLook.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLook.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLook.z, lambda, dt);
        if (camera.position.distanceTo(_targetPos) < 0.05) {
          presetRef.current.active = false;
        }
      }
      controls.update();

      // Rotate Master AI Hologram & Quantum Chandelier above Conference Table
      const isEmergency = tradingModeRef.current === 'EMERGENCY_STOP';
      const spinMult = isEmergency ? 0.15 : 1.0;
      room.masterCrystal.rotation.y += dt * 0.65 * spinMult;
      room.masterCrystal.rotation.x = Math.sin(elapsed * 0.6) * 0.12;
      room.gimbalOuter.rotation.y += dt * 0.35 * spinMult;
      room.gimbalOuter.rotation.x += dt * 0.18 * spinMult;
      room.gimbalInner.rotation.z -= dt * 0.45 * spinMult;
      room.orbitalRing.rotation.z += dt * 0.55 * spinMult;
      room.chandelierOuter.rotation.z -= dt * 0.06 * spinMult;
      room.quantumParticles.rotation.y += dt * 0.09 * spinMult;
      room.quantumParticles.rotation.x = Math.sin(elapsed * 0.25) * 0.03;
      room.holoFieldMat.uniforms.uTime.value = elapsed * (isEmergency ? 0.45 : 1.0);

      // Update Risk Shield & Holographic Field Shader Palette
      const dd = portfolioRef.current.currentDrawdownPct;
      if (isEmergency) {
        room.shieldMat.color.setHex(0xef4444);
        room.shieldMat.emissive.setHex(0x7f1d1d);
        room.crystalMat.color.setHex(0xef4444);
        room.holoFieldMat.uniforms.uPrimaryColor.value.setHex(0xef4444);
        room.holoFieldMat.uniforms.uSecondaryColor.value.setHex(0xf43f5e);
        room.holoFieldMat.uniforms.uIntensity.value = 0.72;
      } else if (dd > 4) {
        room.shieldMat.color.setHex(0xf59e0b);
        room.shieldMat.emissive.setHex(0x78350f);
        room.crystalMat.color.setHex(0xf59e0b);
        room.holoFieldMat.uniforms.uPrimaryColor.value.setHex(0xf59e0b);
        room.holoFieldMat.uniforms.uSecondaryColor.value.setHex(0xfbbf24);
        room.holoFieldMat.uniforms.uIntensity.value = 0.95;
      } else {
        room.shieldMat.color.setHex(0x10b981);
        room.shieldMat.emissive.setHex(0x064e3b);
        room.crystalMat.color.setHex(0x22d3ee);
        room.holoFieldMat.uniforms.uPrimaryColor.value.setHex(0x22d3ee);
        room.holoFieldMat.uniforms.uSecondaryColor.value.setHex(0x10b981);
        room.holoFieldMat.uniforms.uIntensity.value = 1.0;
      }

      // Tabletop Holographic Order-Depth Bars (14 bars driven by live L2 Order Book levels)
      const book = orderBookRef.current;
      const bids = book?.bids ?? [];
      const asks = book?.asks ?? [];
      const maxHoloUsd = Math.max(
        1,
        ...bids.slice(0, 7).map((b) => b.totalUsd),
        ...asks.slice(0, 7).map((a) => a.totalUsd),
      );
      const chg = tickerRef.current?.change24hPct ?? 0;
      for (let i = 0; i < 14; i++) {
        const angle = (i / 14) * Math.PI * 2;
        const r = 1.62;
        const isBidSlot = i < 7;
        const lvl = isBidSlot ? bids[i] : asks[i - 7];
        const barH = lvl
          ? Math.max(0.14, (lvl.totalUsd / maxHoloUsd) * 0.72)
          : 0.08;
        _dummy.position.set(Math.cos(angle) * r, 0.85 + barH / 2, Math.sin(angle) * r);
        _dummy.scale.set(1, barH, 1);
        _dummy.updateMatrix();
        room.holoBars.setMatrixAt(i, _dummy.matrix);
        const bullishBar = lvl ? isBidSlot : chg >= 0;
        _color.setHex(bullishBar ? 0x10b981 : 0xf43f5e);
        room.holoBars.setColorAt(i, _color);
      }
      room.holoBars.instanceMatrix.needsUpdate = true;
      if (room.holoBars.instanceColor) room.holoBars.instanceColor.needsUpdate = true;

      // Animate Articulated Robot Trading Staff & Active Inter-Agent Collaboration
      const turn = activeTurnRef.current;
      const dlg = liveDialogueRef.current;
      const primarySpeakerId = turn ? turn.speakerId : dlg.primaryPair[0];
      const primaryTargetId = turn ? turn.targetId : dlg.primaryPair[1];
      const secondarySpeakerId = dlg.secondaryPair?.[0] ?? null;
      const secondaryPartnerId = dlg.secondaryPair?.[1] ?? null;

      const speakerRig = robotRigs.get(primarySpeakerId);
      const targetRig = robotRigs.get(primaryTargetId);
      const secSpeakerRig = secondarySpeakerId ? robotRigs.get(secondarySpeakerId) : undefined;
      const secTargetRig = secondaryPartnerId ? robotRigs.get(secondaryPartnerId) : undefined;

      const activePhase = turn ? turn.phase : dlg.bubbles[0]?.phase ?? 'SYNC';
      const phaseHex = getPhaseColorHex(activePhase);

      if (speakerRig && !isEmergency) {
        room.speakerBeacon.visible = true;
        room.speakerBeacon.position.x = THREE.MathUtils.damp(
          room.speakerBeacon.position.x,
          speakerRig.seatPos.x,
          9.0,
          dt,
        );
        room.speakerBeacon.position.z = THREE.MathUtils.damp(
          room.speakerBeacon.position.z,
          speakerRig.seatPos.z,
          9.0,
          dt,
        );
        room.speakerBeacon.position.y = speakerRig.seatPos.y + 0.03;
        room.speakerBeaconMat.uniforms.uTime.value = elapsed;
        room.speakerBeaconMat.uniforms.uColor.value.setHex(phaseHex);
      } else {
        room.speakerBeacon.visible = false;
      }

      for (const ag of agentsRef.current) {
        const rig = robotRigs.get(ag.id);
        if (!rig) continue;

        const isSpeaker = ag.id === primarySpeakerId;
        const isTarget = ag.id === primaryTargetId;
        const isPeerActive = ag.id === secondarySpeakerId || ag.id === secondaryPartnerId;
        const roleHex = getAgentRoleColor(ag.category, ag.status);

        // Turn head smoothly toward conversing partner!
        let desiredHeadYaw = 0;
        if (isSpeaker && targetRig) {
          const toTargetYaw = Math.atan2(
            targetRig.seatPos.x - rig.seatPos.x,
            targetRig.seatPos.z - rig.seatPos.z,
          );
          desiredHeadYaw = normalizeAngleDelta(toTargetYaw - rig.baseYaw);
        } else if (isTarget && speakerRig) {
          const toSpeakerYaw = Math.atan2(
            speakerRig.seatPos.x - rig.seatPos.x,
            speakerRig.seatPos.z - rig.seatPos.z,
          );
          desiredHeadYaw = normalizeAngleDelta(toSpeakerYaw - rig.baseYaw);
        } else if (ag.id === secondarySpeakerId && secTargetRig) {
          const toPeerYaw = Math.atan2(
            secTargetRig.seatPos.x - rig.seatPos.x,
            secTargetRig.seatPos.z - rig.seatPos.z,
          );
          desiredHeadYaw = normalizeAngleDelta(toPeerYaw - rig.baseYaw);
        } else if (ag.enabled && ag.status === 'ONLINE') {
          desiredHeadYaw = Math.sin(elapsed * 0.75 + rig.baseYaw) * 0.16;
        }
        rig.headPivot.rotation.y = THREE.MathUtils.damp(
          rig.headPivot.rotation.y,
          desiredHeadYaw,
          6.0,
          dt,
        );

        // Speaker raises gesturing arm dynamically while conversing
        const desiredArmX = isSpeaker
          ? -1.08 + Math.sin(elapsed * 5.0) * 0.16
          : isTarget
            ? -0.45 + Math.sin(elapsed * 2.4) * 0.06
            : isPeerActive
              ? -0.32
              : 0;
        rig.armPivot.rotation.x = THREE.MathUtils.damp(
          rig.armPivot.rotation.x,
          desiredArmX,
          6.5,
          dt,
        );

        const liftY = isSpeaker ? 0.08 + Math.sin(elapsed * 3.0) * 0.025 : isPeerActive ? 0.03 : 0;
        rig.group.position.y = THREE.MathUtils.damp(
          rig.group.position.y,
          rig.seatPos.y + liftY,
          6.0,
          dt,
        );

        // Highlight active conversing visors, torsos & floor rings
        if (isSpeaker) {
          rig.torsoMat.color.setHex(phaseHex);
          rig.torsoMat.emissive.setHex(phaseHex);
          rig.torsoMat.emissiveIntensity = 0.85;
          rig.visorMat.color.setHex(0xffffff);
          rig.deskScreenMat.color.setHex(phaseHex);
          rig.haloMat.color.setHex(phaseHex);
          rig.haloMat.opacity = 1.0;
        } else if (isTarget || isPeerActive) {
          rig.torsoMat.color.setHex(roleHex);
          rig.torsoMat.emissive.setHex(phaseHex);
          rig.torsoMat.emissiveIntensity = isTarget ? 0.55 : 0.42;
          rig.visorMat.color.setHex(phaseHex);
          rig.deskScreenMat.color.setHex(phaseHex);
          rig.haloMat.color.setHex(phaseHex);
          rig.haloMat.opacity = isTarget ? 0.88 : 0.76;
        } else {
          rig.torsoMat.color.setHex(roleHex);
          rig.torsoMat.emissive.setHex(roleHex);
          rig.torsoMat.emissiveIntensity = ag.enabled ? 0.25 : 0.08;
          rig.visorMat.color.setHex(roleHex);
          rig.deskScreenMat.color.setHex(roleHex);
          rig.haloMat.color.setHex(roleHex);
          rig.haloMat.opacity = 0.55;
        }
      }

      // Primary 3D Comms Beam Arc + Animated Packets between Speaker & Partner
      const showPrimaryBeam = Boolean(showBeamsRef.current && !isEmergency && speakerRig && targetRig);
      debateArcLine.visible = showPrimaryBeam;
      pulseInstanced.visible = showPrimaryBeam;

      if (showPrimaryBeam && speakerRig && targetRig) {
        arcMat.color.setHex(phaseHex);
        pulseMat.color.setHex(phaseHex);

        _p0.set(speakerRig.seatPos.x, speakerRig.seatPos.y + 1.15, speakerRig.seatPos.z);
        _p2.set(targetRig.seatPos.x, targetRig.seatPos.y + 1.15, targetRig.seatPos.z);
        _p1.set(
          (_p0.x + _p2.x) * 0.5,
          Math.max(_p0.y, _p2.y) + 1.32,
          (_p0.z + _p2.z) * 0.5,
        );

        const posAttr = arcGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= arcSegments; i++) {
          const tNorm = i / arcSegments;
          const inv = 1 - tNorm;
          posAttr.setXYZ(
            i,
            inv * inv * _p0.x + 2 * inv * tNorm * _p1.x + tNorm * tNorm * _p2.x,
            inv * inv * _p0.y + 2 * inv * tNorm * _p1.y + tNorm * tNorm * _p2.y,
            inv * inv * _p0.z + 2 * inv * tNorm * _p1.z + tNorm * tNorm * _p2.z,
          );
        }
        posAttr.needsUpdate = true;

        for (let i = 0; i < pulseCount; i++) {
          const tNorm = (elapsed * 0.85 + i / pulseCount) % 1;
          const inv = 1 - tNorm;
          _vec3.set(
            inv * inv * _p0.x + 2 * inv * tNorm * _p1.x + tNorm * tNorm * _p2.x,
            inv * inv * _p0.y + 2 * inv * tNorm * _p1.y + tNorm * tNorm * _p2.y,
            inv * inv * _p0.z + 2 * inv * tNorm * _p1.z + tNorm * tNorm * _p2.z,
          );
          _dummy.position.copy(_vec3);
          _dummy.scale.setScalar(0.85 + Math.sin(tNorm * Math.PI) * 0.45);
          _dummy.updateMatrix();
          pulseInstanced.setMatrixAt(i, _dummy.matrix);
        }
        pulseInstanced.instanceMatrix.needsUpdate = true;
      }

      // Secondary Peer Synchronization Arc
      const showSecondaryBeam = Boolean(
        showBeamsRef.current && !isEmergency && secSpeakerRig && secTargetRig,
      );
      secondaryArcLine.visible = showSecondaryBeam;
      secPulseInstanced.visible = showSecondaryBeam;

      if (showSecondaryBeam && secSpeakerRig && secTargetRig) {
        _s0.set(secSpeakerRig.seatPos.x, secSpeakerRig.seatPos.y + 1.05, secSpeakerRig.seatPos.z);
        _s2.set(secTargetRig.seatPos.x, secTargetRig.seatPos.y + 1.05, secTargetRig.seatPos.z);
        _s1.set(
          (_s0.x + _s2.x) * 0.5,
          Math.max(_s0.y, _s2.y) + 0.95,
          (_s0.z + _s2.z) * 0.5,
        );

        const secPosAttr = secArcGeo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= arcSegments; i++) {
          const tNorm = i / arcSegments;
          const inv = 1 - tNorm;
          secPosAttr.setXYZ(
            i,
            inv * inv * _s0.x + 2 * inv * tNorm * _s1.x + tNorm * tNorm * _s2.x,
            inv * inv * _s0.y + 2 * inv * tNorm * _s1.y + tNorm * tNorm * _s2.y,
            inv * inv * _s0.z + 2 * inv * tNorm * _s1.z + tNorm * tNorm * _s2.z,
          );
        }
        secPosAttr.needsUpdate = true;

        for (let i = 0; i < secPulseCount; i++) {
          const tNorm = (elapsed * 0.65 + i / secPulseCount) % 1;
          const inv = 1 - tNorm;
          _vec3.set(
            inv * inv * _s0.x + 2 * inv * tNorm * _s1.x + tNorm * tNorm * _s2.x,
            inv * inv * _s0.y + 2 * inv * tNorm * _s1.y + tNorm * tNorm * _s2.y,
            inv * inv * _s0.z + 2 * inv * tNorm * _s1.z + tNorm * tNorm * _s2.z,
          );
          _dummy.position.copy(_vec3);
          _dummy.scale.setScalar(0.8 + Math.sin(tNorm * Math.PI) * 0.35);
          _dummy.updateMatrix();
          secPulseInstanced.setMatrixAt(i, _dummy.matrix);
        }
        secPulseInstanced.instanceMatrix.needsUpdate = true;
      }

      // Update 3D Order Book Depth Towers flanking the room wings
      obInstanced.visible = showObRef.current;
      if (showObRef.current) {
        const maxUsd = Math.max(
          1,
          ...bids.map((b) => b.totalUsd),
          ...asks.map((a) => a.totalUsd),
        );

        for (let i = 0; i < 10; i++) {
          const bUsd = bids[i]?.totalUsd;
          const bH = bUsd && bUsd > 0 ? Math.max(0.18, (bUsd / maxUsd) * 2.5) : 0.04;
          _dummy.position.set(-5.8 - i * 0.42, bH / 2, 1.4 + (i % 2) * 0.42);
          _dummy.scale.set(1, bH, 1);
          _dummy.updateMatrix();
          obInstanced.setMatrixAt(i, _dummy.matrix);
          _color.setHex(0x10b981);
          obInstanced.setColorAt(i, _color);

          const aUsd = asks[i]?.totalUsd;
          const aH = aUsd && aUsd > 0 ? Math.max(0.18, (aUsd / maxUsd) * 2.5) : 0.04;
          _dummy.position.set(5.8 + i * 0.42, aH / 2, 1.4 + (i % 2) * 0.42);
          _dummy.scale.set(1, aH, 1);
          _dummy.updateMatrix();
          obInstanced.setMatrixAt(10 + i, _dummy.matrix);
          _color.setHex(0xef4444);
          obInstanced.setColorAt(10 + i, _color);
        }
        obInstanced.instanceMatrix.needsUpdate = true;
        if (obInstanced.instanceColor) obInstanced.instanceColor.needsUpdate = true;
      }

      // Project floating inter-agent speech bubbles right above robot heads at 60fps
      updateSpeechBubbleDom();

      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    tick();

    return () => {
      disposed = true;
      syncBubblesRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      obGeo.dispose();
      obMat.dispose();
      arcGeo.dispose();
      arcMat.dispose();
      pulseGeo.dispose();
      pulseMat.dispose();
      secArcGeo.dispose();
      secArcMat.dispose();
      secPulseGeo.dispose();
      secPulseMat.dispose();
      screens.dispose();
      room.disposeGeometryAndMaterials();
      disposeRobotsFn?.();
      robotRigsRef.current = new Map();
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  const inspectedAgent =
    agents.find((a) => a.id === inspectedAgentId) ?? agents[0] ?? null;
  const inspectedIdx = inspectedAgent
    ? agents.findIndex((a) => a.id === inspectedAgent.id)
    : -1;
  const inspectedWorkView = inspectedAgent
    ? buildRobotLiveWorkView(inspectedAgent, {
        ticker: selectedTicker,
        orderBook,
        portfolio,
        signal: latestSignal,
        activeTurn,
        activeBubblesByAgent,
        tradingMode,
        openPositionsCount: effectiveOpenPosCount,
        locale,
      })
    : null;

  const stepInspectedRobot = (delta: number) => {
    if (agents.length === 0) return;
    const baseIdx = inspectedIdx >= 0 ? inspectedIdx : 0;
    const nextIdx = (baseIdx + delta + agents.length) % agents.length;
    const nextAgent = agents[nextIdx];
    if (nextAgent) {
      focusRobotById(nextAgent.id);
      onSelectAgent?.(nextAgent);
    }
  };

  const phaseBadgeClass = (phase?: DebateTurn['phase']) => {
    switch (phase) {
      case 'PROPOSE':
        return 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300';
      case 'CHALLENGE':
        return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
      case 'REBUTTAL':
        return 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300';
      case 'VETO':
        return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
      case 'VERDICT':
        return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
      default:
        return 'border-slate-700 bg-slate-800 text-slate-300';
    }
  };

  const primaryBubble = liveDialogue.bubbles[0];

  return (
    <div
      className={`relative w-full overflow-hidden rounded-xl border border-slate-800/90 bg-[#060A11] ${
        compact
          ? 'h-[360px] sm:h-[430px]'
          : 'h-[calc(100vh-235px)] min-h-[450px] sm:h-[calc(100vh-140px)] sm:min-h-[540px]'
      }`}
      data-testid="workspace-3d-container"
    >
      {/* Isolated WebGL Canvas Mount */}
      {webglUnavailable ? (
        <div className="flex h-full flex-col items-center justify-center p-6 text-center">
          <Cpu className="mb-3 h-10 w-10 text-cyan-400" />
          <p className="font-display text-base font-semibold text-slate-100">
            {t('room.fallback.title')}
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            {t('room.fallback.desc')}
          </p>
        </div>
      ) : (
        <div ref={mountRef} className="h-full w-full touch-none" />
      )}

      {/* Floating 3D-Projected Inter-Agent Work Speech Bubbles ("Bóng bóng giao tiếp") */}
      {showSpeechBubbles && !webglUnavailable && visibleBubbles.length > 0 && (
        <div
          className="pointer-events-none absolute inset-0 z-[6] overflow-hidden"
          data-testid="speech-bubble-layer"
        >
          {visibleBubbles.map((b) => (
            <button
              key={b.id}
              type="button"
              ref={(el) => {
                bubbleCardRefs.current[b.agentId] = el;
              }}
              onClick={() => {
                focusRobotById(b.agentId);
                const found = agents.find((a) => a.id === b.agentId);
                if (found) onSelectAgent?.(found);
              }}
              data-testid={`speech-bubble-${b.agentId}`}
              style={{
                transform: 'translate3d(-9999px, -9999px, 0)',
                opacity: 0,
                borderColor: `${b.accentCss}66`,
              }}
              className="group pointer-events-auto absolute top-0 left-0 rounded-xl border bg-[#07101E]/95 px-2.5 py-1.5 text-left shadow-[0_10px_28px_rgba(2,6,23,0.88)] transition-[opacity,border-color] duration-150 hover:border-cyan-300/80"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono leading-none">
                <span className="truncate font-semibold" style={{ color: b.accentCss }}>
                  {b.shortTag} → {b.partnerTag}
                </span>
                <span className="shrink-0 text-slate-400">{b.phase}</span>
              </div>
              <p className="mt-0.5 line-clamp-2 text-[11px] font-medium leading-[1.28] text-slate-100">
                {b.message}
              </p>
              <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums text-cyan-300">
                <span className="truncate">{b.metricText}</span>
              </div>
              <span
                ref={(el) => {
                  bubbleTailRefs.current[b.agentId] = el;
                }}
                aria-hidden="true"
                style={{ borderColor: `${b.accentCss}66` }}
                className="pointer-events-none absolute -bottom-[6px] left-0 h-2.5 w-2.5 border-r border-b bg-[#07101E]"
              />
            </button>
          ))}
        </div>
      )}

      {/* Top-Left Context Strip & Focused Return Control */}
      <div
        className={`absolute top-3 left-3 z-10 flex items-center gap-2 ${
          (compact && onExpandFull) || (!compact && onRunDebate)
            ? 'max-w-[calc(100%-185px)]'
            : 'max-w-[calc(100%-24px)]'
        }`}
      >
        {focusedAgentId && (
          <button
            type="button"
            onClick={() => triggerPreset('ROOM_WIDE')}
            aria-label={t('room.btn.exitRobotAria')}
            className="flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-cyan-500/50 bg-[#0B111D]/95 px-2.5 py-1.5 text-xs font-medium text-cyan-300 shadow-lg hover:bg-cyan-500/15"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="whitespace-nowrap">{t('room.btn.wholeRoom')}</span>
          </button>
        )}
        <div
          className={`pointer-events-none items-center gap-2 rounded-lg border border-slate-800 bg-[#0B111D]/92 px-3 py-1.5 text-xs ${
            focusedAgentId ? 'hidden sm:flex' : 'flex'
          }`}
        >
          <span className="truncate font-display font-semibold text-slate-100">
            {t('room.badge.title')}
          </span>
          <span className="hidden text-slate-600 sm:inline" aria-hidden="true">·</span>
          <span className="hidden truncate font-mono tabular-nums text-cyan-400 sm:inline">
            {selectedTicker
              ? `${selectedTicker.symbol} (${selectedTicker.exchange}) ${formatAssetPrice(selectedTicker.lastPrice)}`
              : t('room.badge.floorIdle')}
          </span>
          {latestSignal && (
            <>
              <span className="hidden text-slate-600 md:inline" aria-hidden="true">·</span>
              <span
                className={`hidden font-mono font-semibold md:inline ${
                  latestSignal.state === 'APPROVED'
                    ? latestSignal.direction === 'LONG'
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                    : 'text-amber-400'
                }`}
              >
                {latestSignal.direction} ({latestSignal.confidenceScore}/100)
              </span>
            </>
          )}
        </div>
      </div>

      {/* Top-Right Single Primary Action */}
      {compact && onExpandFull ? (
        <button
          type="button"
          onClick={onExpandFull}
          aria-label={t('room.btn.expandAria')}
          className="absolute top-3 right-3 z-10 flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0B111D]/92 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-cyan-500/60 hover:text-cyan-300"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          <span className="whitespace-nowrap">{t('room.btn.expand')}</span>
        </button>
      ) : (
        onRunDebate && (
          <button
            type="button"
            disabled={debateRunning || !selectedTicker}
            onClick={onRunDebate}
            aria-label={t('room.btn.runDebateAria')}
            className="absolute top-3 right-3 z-10 flex min-h-[40px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 shadow-lg transition-opacity hover:opacity-95 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="whitespace-nowrap">
              {debateRunning ? t('room.btn.running') : t('room.btn.runDebate')}
            </span>
          </button>
        )
      )}

      {/* Collapsible Bottom Control & Robot Debate Dock (Zero Viewport Occlusion) */}
      <div className="absolute bottom-3 left-1/2 z-10 w-[min(940px,calc(100%-24px))] -translate-x-1/2">
        <div className="mb-1.5 flex justify-center gap-2">
          <button
            type="button"
            onClick={() => setDockOpen((v) => !v)}
            className="flex min-h-[36px] items-center gap-1.5 rounded-t-lg border border-b-0 border-slate-700 bg-[#0B111D]/95 px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-cyan-300"
          >
            {dockOpen ? (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                <span>{t('room.dock.hide')}</span>
              </>
            ) : (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                <span>{t('room.dock.show')}</span>
              </>
            )}
          </button>
        </div>

        {dockOpen && (
          <div className="max-h-[235px] space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-[#0B111D]/95 p-2.5 shadow-2xl sm:max-h-none sm:space-y-2.5 sm:p-3">
            {/* Row 1: Camera Presets & 3D Layers */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:justify-between md:overflow-visible md:pb-0">
              <div className="flex shrink-0 items-center gap-1.5">
                {(Object.keys(CAMERA_TARGETS) as CameraPreset[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => triggerPreset(key)}
                    className={`min-h-[34px] shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      preset === key
                        ? 'border border-cyan-500/40 bg-cyan-500/20 text-cyan-300'
                        : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {t(CAMERA_TARGETS[key].labelKey)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => triggerPreset('ROOM_WIDE')}
                  aria-label={t('room.btn.resetViewAria')}
                  className="flex min-h-[34px] min-w-[34px] shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSpeechBubbles((v) => !v)}
                  aria-label={t('room.btn.bubblesAria')}
                  className={`flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    showSpeechBubbles
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>{t('room.btn.bubbles')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowOrderBook3D((v) => !v)}
                  className={`flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    showOrderBook3D
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>{t('room.btn.ob3d')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDebateBeams((v) => !v)}
                  className={`flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    showDebateBeams
                      ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>{t('room.btn.beams')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompanyModalOpen(true)}
                  aria-label={t('room.btn.companyAria')}
                  className="flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-200 whitespace-nowrap transition-colors hover:bg-amber-400/25"
                >
                  <Building2 className="h-3.5 w-3.5" />
                  <span>Prof.TOAN</span>
                </button>
              </div>
            </div>

            {/* Row 2: Live Adversarial Debate OR Live Peer Inter-Agent Work Thread */}
            <div className="rounded-lg border border-slate-800/90 bg-[#070B12] p-2.5">
              {activeTurn ? (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${phaseBadgeClass(
                          activeTurn.phase,
                        )}`}
                      >
                        {t('room.debate.stepLabel', {
                          step: activeTurn.step,
                          total: debateRounds.length,
                          phase: activeTurn.phase,
                        })}
                      </span>
                      <span className="font-semibold text-slate-100">{activeTurn.speakerName}</span>
                      <span className="text-slate-500" aria-hidden="true">→</span>
                      <span className="text-cyan-300">{activeTurn.targetName}</span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDebatePlaying(false);
                          setActiveTurnIdx(
                            (prev) => (prev - 1 + debateRounds.length) % debateRounds.length,
                          );
                        }}
                        aria-label={t('room.debate.prevAria')}
                        className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded border border-slate-800 bg-slate-900 text-slate-300 hover:text-cyan-300"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDebatePlaying((v) => !v)}
                        aria-label={
                          debatePlaying ? t('room.debate.pauseAria') : t('room.debate.playAria')
                        }
                        className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded border border-slate-800 bg-slate-900 text-cyan-300 hover:border-cyan-500/40"
                      >
                        {debatePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDebatePlaying(false);
                          setActiveTurnIdx((prev) => (prev + 1) % debateRounds.length);
                        }}
                        aria-label={t('room.debate.nextAria')}
                        className="flex min-h-[32px] min-w-[32px] items-center justify-center rounded border border-slate-800 bg-slate-900 text-slate-300 hover:text-cyan-300"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-200">{activeTurn.argument}</p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                    <span className="font-mono tabular-nums text-cyan-400">
                      {activeTurn.evidenceMetric}
                    </span>
                    {latestSignal && (
                      <span className="font-mono tabular-nums text-slate-300">
                        {t('room.debate.verdictPrefix')}{' '}
                        <strong
                          className={
                            latestSignal.state === 'APPROVED'
                              ? 'text-emerald-400'
                              : 'text-amber-400'
                          }
                        >
                          {latestSignal.direction}
                        </strong>
                        {' · '}SL {formatAssetPrice(latestSignal.stopLoss)} · TP{' '}
                        {latestSignal.takeProfitLevels[1]
                          ? formatAssetPrice(latestSignal.takeProfitLevels[1])
                          : '--'}{' '}
                        · R:R {latestSignal.riskReward}x
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className="font-semibold text-cyan-300">{t('room.comms.liveLabel')}</span>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-200">{liveDialogue.headline}</span>
                      {primaryBubble && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="tabular-nums text-emerald-300">{primaryBubble.metricText}</span>
                        </>
                      )}
                    </div>
                    <p className="truncate text-xs text-slate-300">
                      {primaryBubble
                        ? primaryBubble.message
                        : `${t('room.debate.idlePrefix')} RUN ${t('room.debate.idleSuffix')}`}
                    </p>
                  </div>
                  {onRunDebate && (
                    <button
                      type="button"
                      disabled={debateRunning}
                      onClick={onRunDebate}
                      className="min-h-[36px] shrink-0 rounded-lg bg-gradient-to-r from-cyan-500 to-emerald-500 px-3 text-xs font-bold text-slate-950 hover:opacity-95 disabled:opacity-50"
                    >
                      {debateRunning ? t('room.btn.running') : t('room.debate.runNow')}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Row 3: Inspected 3D Robot Workstation Monitor Telemetry & Focus Switcher */}
            {inspectedAgent && (
              <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[10px] text-slate-500">
                      [{inspectedIdx + 1}/{agents.length}]
                    </span>
                    <span className="font-semibold text-slate-100">{inspectedAgent.name}</span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono text-cyan-400">
                      {inspectedWorkView?.statusTag ?? inspectedAgent.status}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {inspectedAgent.latencyMs} ms
                    </span>
                    {inspectedWorkView && (
                      <>
                        <span className="hidden text-slate-600 sm:inline" aria-hidden="true">·</span>
                        <span className="hidden font-mono text-[11px] text-emerald-300 sm:inline">
                          {inspectedWorkView.metricLabel}: {inspectedWorkView.metricValue}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-slate-300">
                    {inspectedWorkView
                      ? `${inspectedWorkView.headline} — ${inspectedWorkView.body}`
                      : inspectedAgent.currentTask}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {portfolio.currentDrawdownPct > 4 && (
                    <div className="mr-1 flex items-center gap-1 text-xs text-amber-400">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      <span className="font-mono tabular-nums">
                        DD {portfolio.currentDrawdownPct}%
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => stepInspectedRobot(-1)}
                    aria-label={t('room.robot.prevAria')}
                    className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:text-cyan-300"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      focusedAgentId === inspectedAgent.id
                        ? triggerPreset('ROOM_WIDE')
                        : focusRobotById(inspectedAgent.id)
                    }
                    aria-label={t('room.robot.inspectAria')}
                    className={`flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      focusedAgentId === inspectedAgent.id
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/40 hover:text-cyan-300'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>
                      {focusedAgentId === inspectedAgent.id
                        ? t('room.robot.inspecting')
                        : t('room.robot.inspect')}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stepInspectedRobot(1)}
                    aria-label={t('room.robot.nextAria')}
                    className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:text-cyan-300"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {companyModalOpen && (
        <CompanyDossierModal
          agents={agents}
          tradingMode={tradingMode}
          onClose={() => setCompanyModalOpen(false)}
        />
      )}
    </div>
  );
};
