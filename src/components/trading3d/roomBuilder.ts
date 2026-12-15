import * as THREE from 'three';
import type { DebateTurn, MarketTicker, OrderBookSnapshot, TradingSignal } from '../../engine/types';
import { getCompanyPlaqueLines } from '../../data/companyProfile';
import type { Locale } from '../../i18n/translations';
import type { LiveWorkDialogueFrame } from './agentDialogue';

export interface RoomScreens {
  marketTex: THREE.CanvasTexture;
  marketCtx: CanvasRenderingContext2D;
  verdictTex: THREE.CanvasTexture;
  verdictCtx: CanvasRenderingContext2D;
  debateTex: THREE.CanvasTexture;
  debateCtx: CanvasRenderingContext2D;
  drawScreens: (params: {
    ticker: MarketTicker | null;
    orderBook: OrderBookSnapshot | null;
    signal: TradingSignal | null;
    activeTurn: DebateTurn | null;
    liveDialogue?: LiveWorkDialogueFrame | null;
    tradingMode: string;
    locale?: Locale;
  }) => void;
  dispose: () => void;
}

function createScreenCanvas(width = 768, height = 384): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return { canvas, ctx, tex };
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines) break;
    } else {
      current = test;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

export function buildTradingRoomEnvironment(
  scene: THREE.Scene,
  maxAnisotropy: number,
): {
  screens: RoomScreens;
  masterCrystal: THREE.Mesh;
  gimbalOuter: THREE.Mesh;
  gimbalInner: THREE.Mesh;
  orbitalRing: THREE.Mesh;
  chandelierOuter: THREE.Mesh;
  shieldRing: THREE.Mesh;
  shieldMat: THREE.MeshStandardMaterial;
  crystalMat: THREE.MeshPhysicalMaterial;
  holoBars: THREE.InstancedMesh;
  companyBoardProxy: THREE.Mesh;
  holoFieldMat: THREE.ShaderMaterial;
  quantumParticles: THREE.Points;
  speakerBeacon: THREE.Mesh;
  speakerBeaconMat: THREE.ShaderMaterial;
  disposeGeometryAndMaterials: () => void;
} {
  const roomGroup = new THREE.Group();
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTexs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    disposableTexs.push(t);
    return t;
  };

  // 1. Stepped Institutional Obsidian & Brushed-Titanium Trading Floor + Command Dais
  const outerDeckGeo = trackGeo(new THREE.CylinderGeometry(11.8, 12.4, 0.24, 64));
  const darkDeckMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x090f1c,
      metalness: 0.78,
      roughness: 0.32,
    }),
  );
  const outerDeck = new THREE.Mesh(outerDeckGeo, darkDeckMat);
  outerDeck.position.y = -0.14;
  outerDeck.receiveShadow = true;
  roomGroup.add(outerDeck);

  const innerDaisGeo = trackGeo(new THREE.CylinderGeometry(4.55, 4.92, 0.14, 48));
  const daisMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0f1a2d,
      metalness: 0.82,
      roughness: 0.25,
    }),
  );
  const innerDais = new THREE.Mesh(innerDaisGeo, daisMat);
  innerDais.position.y = 0.05;
  innerDais.receiveShadow = true;
  roomGroup.add(innerDais);

  const titaniumMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x64748b,
      metalness: 0.9,
      roughness: 0.22,
    }),
  );
  const champagneGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      emissive: 0x785609,
      emissiveIntensity: 0.35,
      metalness: 0.92,
      roughness: 0.18,
    }),
  );

  // Subtle architectural grid & concentric calibration strips (polygonOffset prevents Z-fighting)
  const gridHelper = new THREE.GridHelper(36, 36, 0x1e3a5f, 0x0b1526);
  gridHelper.position.y = -0.005;
  roomGroup.add(gridHelper);

  const floorRingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0369a1,
      emissiveIntensity: 0.5,
      metalness: 0.85,
      roughness: 0.2,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  [4.55, 6.95, 9.25, 11.4].forEach((r) => {
    const rGeo = trackGeo(new THREE.RingGeometry(r - 0.032, r + 0.032, 64));
    const rMesh = new THREE.Mesh(rGeo, floorRingMat);
    rMesh.rotation.x = -Math.PI / 2;
    rMesh.position.y = 0.025;
    roomGroup.add(rMesh);
  });

  // Radial brushed-cyan floor conduit spokes connecting dais to outer workstations
  const spokeGeo = trackGeo(new THREE.BoxGeometry(0.04, 0.015, 4.55));
  for (let s = 0; s < 8; s++) {
    const ang = (s / 8) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, floorRingMat);
    spoke.position.set(Math.sin(ang) * 6.9, 0.02, Math.cos(ang) * 6.9);
    spoke.rotation.y = ang;
    roomGroup.add(spoke);
  }

  // 2. Architectural Framing Pillars + Twin Accent Fins along rear perimeter (open front +Z for camera)
  const pillarBodyGeo = trackGeo(new THREE.BoxGeometry(0.46, 6.2, 0.68));
  const pillarStripGeo = trackGeo(new THREE.BoxGeometry(0.075, 5.6, 0.075));
  const pillarCapGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.14, 0.82));
  const pillarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x141f32,
      metalness: 0.78,
      roughness: 0.38,
    }),
  );
  const stripMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x22d3ee }));

  const pillarAngles = [-0.9, -0.7, -0.5, -0.3, -0.1].map((f) => f * Math.PI);
  pillarAngles.forEach((ang, idx) => {
    // Skip direct center rear behind main curved verdict screen
    if (idx === 2) return;
    const pGroup = new THREE.Group();
    const px = Math.cos(ang) * 10.75;
    const pz = Math.sin(ang) * 10.75;
    pGroup.position.set(px, 3.0, pz);
    pGroup.lookAt(0, 3.0, 0);

    const body = new THREE.Mesh(pillarBodyGeo, pillarMat);
    pGroup.add(body);
    const strip = new THREE.Mesh(pillarStripGeo, stripMat);
    strip.position.set(0, 0, 0.35);
    pGroup.add(strip);
    const capTop = new THREE.Mesh(pillarCapGeo, titaniumMat);
    capTop.position.set(0, 3.08, 0);
    pGroup.add(capTop);
    const capBase = new THREE.Mesh(pillarCapGeo, titaniumMat);
    capBase.position.set(0, -2.92, 0);
    pGroup.add(capBase);
    roomGroup.add(pGroup);
  });

  // Overhead Suspended "Quantum Halo" Ceiling Chandelier (frames war room cleanly above plaque & ZENITH view)
  const chandelierGroup = new THREE.Group();
  chandelierGroup.position.set(0, 7.35, 0);

  const chandelierOuterGeo = trackGeo(new THREE.TorusGeometry(4.95, 0.09, 14, 64));
  const chandelierOuter = new THREE.Mesh(chandelierOuterGeo, titaniumMat);
  chandelierOuter.rotation.x = Math.PI / 2;
  chandelierGroup.add(chandelierOuter);

  const chandelierGlowGeo = trackGeo(new THREE.TorusGeometry(4.82, 0.032, 10, 64));
  const chandelierGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.72,
    }),
  );
  const chandelierGlow = new THREE.Mesh(chandelierGlowGeo, chandelierGlowMat);
  chandelierGlow.rotation.x = Math.PI / 2;
  chandelierGlow.position.y = -0.06;
  chandelierGroup.add(chandelierGlow);

  const chandelierGoldGeo = trackGeo(new THREE.TorusGeometry(3.45, 0.04, 10, 64));
  const chandelierGold = new THREE.Mesh(chandelierGoldGeo, champagneGoldMat);
  chandelierGold.rotation.x = Math.PI / 2;
  chandelierGold.position.y = -0.14;
  chandelierGroup.add(chandelierGold);

  const strutGeo = trackGeo(new THREE.BoxGeometry(1.5, 0.06, 0.1));
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const strut = new THREE.Mesh(strutGeo, pillarMat);
    strut.position.set(Math.cos(ang) * 4.2, -0.06, Math.sin(ang) * 4.2);
    strut.rotation.y = -ang;
    chandelierGroup.add(strut);
  }
  roomGroup.add(chandelierGroup);

  // 3. Central Holographic Conference War-Room Table
  const tableGroup = new THREE.Group();
  const tablePedestalGeo = trackGeo(new THREE.CylinderGeometry(1.12, 1.58, 0.74, 24));
  const tablePedestal = new THREE.Mesh(tablePedestalGeo, daisMat);
  tablePedestal.position.y = 0.42;
  tableGroup.add(tablePedestal);

  // Table outer titanium + subtle gold dual rim
  const tableRimGeo = trackGeo(new THREE.TorusGeometry(2.58, 0.135, 16, 64));
  const tableRim = new THREE.Mesh(tableRimGeo, titaniumMat);
  tableRim.rotation.x = Math.PI / 2;
  tableRim.position.y = 0.82;
  tableGroup.add(tableRim);

  const tableGoldTrimGeo = trackGeo(new THREE.TorusGeometry(2.71, 0.025, 10, 64));
  const tableGoldTrim = new THREE.Mesh(tableGoldTrimGeo, champagneGoldMat);
  tableGoldTrim.rotation.x = Math.PI / 2;
  tableGoldTrim.position.y = 0.82;
  tableGroup.add(tableGoldTrim);

  // Table translucent holographic glass deck
  const tableTopGeo = trackGeo(new THREE.CylinderGeometry(2.54, 2.54, 0.06, 48));
  const tableTopMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x09192b,
      metalness: 0.25,
      roughness: 0.12,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.84,
    }),
  );
  const tableTop = new THREE.Mesh(tableTopGeo, tableTopMat);
  tableTop.position.y = 0.81;
  tableTop.receiveShadow = true;
  tableGroup.add(tableTop);

  // Recessed tabletop holo emitter ring & subtle center beam column
  const emitterRingGeo = trackGeo(new THREE.RingGeometry(1.22, 1.3, 48));
  const emitterRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
    }),
  );
  const emitterRing = new THREE.Mesh(emitterRingGeo, emitterRingMat);
  emitterRing.rotation.x = -Math.PI / 2;
  emitterRing.position.y = 0.855;
  tableGroup.add(emitterRing);

  const holoColumnGeo = trackGeo(new THREE.CylinderGeometry(0.62, 1.12, 1.4, 24, 1, true));
  const holoColumnMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const holoColumn = new THREE.Mesh(holoColumnGeo, holoColumnMat);
  holoColumn.position.y = 1.54;
  tableGroup.add(holoColumn);

  // Custom GLSL Holographic Tabletop Harmonic Energy Field (zero GC, additive blend)
  const holoFieldGeo = trackGeo(new THREE.RingGeometry(0.78, 2.48, 72, 1));
  const holoFieldMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPrimaryColor: { value: new THREE.Color(0x22d3ee) },
        uSecondaryColor: { value: new THREE.Color(0x10b981) },
        uIntensity: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vLocalPos;
        void main() {
          vLocalPos = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uPrimaryColor;
        uniform vec3 uSecondaryColor;
        uniform float uIntensity;
        varying vec2 vLocalPos;

        void main() {
          float r = length(vLocalPos);
          float angle = atan(vLocalPos.y, vLocalPos.x);

          // Soft inner & outer annular boundary fade
          float radialMask = smoothstep(0.78, 0.94, r) * (1.0 - smoothstep(2.18, 2.48, r));

          // Expanding outward radar sweep waves
          float wave = 0.5 + 0.5 * sin(r * 13.0 - uTime * 2.6);
          float sweepRing = pow(wave, 5.0);

          // Fine concentric calibration ripples + 6-fold hex-sector resonance
          float fineRings = smoothstep(0.65, 1.0, 0.5 + 0.5 * sin(r * 34.0 + uTime * 0.9)) * 0.25;
          float hexHarmonic = 0.5 + 0.5 * cos(angle * 6.0 - uTime * 0.85);
          float sweepBeam = pow(max(0.0, cos(angle - uTime * 0.95)), 12.0) * 0.55;

          vec3 col = mix(uPrimaryColor, uSecondaryColor, 0.35 + 0.45 * hexHarmonic);
          float alpha = radialMask * (0.12 + sweepRing * 0.34 + fineRings + sweepBeam * 0.26) * uIntensity;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.72));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const holoField = new THREE.Mesh(holoFieldGeo, holoFieldMat);
  holoField.rotation.x = -Math.PI / 2;
  holoField.position.y = 0.858;
  tableGroup.add(holoField);

  // Quantum Orbital Data Particle Field floating around central hologram
  const particleSpriteCanvas = document.createElement('canvas');
  particleSpriteCanvas.width = 64;
  particleSpriteCanvas.height = 64;
  const pCtx = particleSpriteCanvas.getContext('2d')!;
  const pGrad = pCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
  pGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  pGrad.addColorStop(0.35, 'rgba(103, 232, 249, 0.85)');
  pGrad.addColorStop(1, 'rgba(14, 165, 233, 0)');
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 64, 64);
  const particleSpriteTex = trackTex(new THREE.CanvasTexture(particleSpriteCanvas));
  particleSpriteTex.colorSpace = THREE.SRGBColorSpace;

  const particleCount = 120;
  const pPositions = new Float32Array(particleCount * 3);
  const pColors = new Float32Array(particleCount * 3);
  const cCyan = new THREE.Color(0x38bdf8);
  const cEmerald = new THREE.Color(0x34d399);
  const cGold = new THREE.Color(0xfbbf24);
  for (let i = 0; i < particleCount; i++) {
    // Deterministic Fibonacci-spiral orbital band around table
    const t = i / particleCount;
    const theta = i * 2.399963229728653;
    const radius = 2.25 + ((i * 37) % 19) * 0.11;
    const height = 1.18 + Math.sin(t * Math.PI * 5 + i * 0.4) * 0.95 + 0.85;
    pPositions[i * 3] = Math.cos(theta) * radius;
    pPositions[i * 3 + 1] = height;
    pPositions[i * 3 + 2] = Math.sin(theta) * radius;
    const palette = i % 7 === 0 ? cGold : i % 2 === 0 ? cCyan : cEmerald;
    pColors[i * 3] = palette.r;
    pColors[i * 3 + 1] = palette.g;
    pColors[i * 3 + 2] = palette.b;
  }
  const particleGeo = trackGeo(new THREE.BufferGeometry());
  particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
  particleGeo.setAttribute('color', new THREE.BufferAttribute(pColors, 3));
  const particleMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.14,
      map: particleSpriteTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    }),
  );
  const quantumParticles = new THREE.Points(particleGeo, particleMat);
  roomGroup.add(quantumParticles);

  // Active Speaker Floor Beacon Aura (tracks active debating agent smoothly)
  const speakerBeaconGeo = trackGeo(new THREE.RingGeometry(0.42, 0.82, 40));
  const speakerBeaconMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: new THREE.Color(0x22d3ee) },
        uOpacity: { value: 0.82 },
      },
      vertexShader: `
        varying vec2 vLocal;
        void main() {
          vLocal = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vLocal;
        void main() {
          float r = length(vLocal);
          float band = smoothstep(0.42, 0.52, r) * (1.0 - smoothstep(0.68, 0.82, r));
          float pulse = 0.6 + 0.4 * sin(r * 22.0 - uTime * 5.0);
          gl_FragColor = vec4(uColor, band * pulse * uOpacity);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  const speakerBeacon = new THREE.Mesh(speakerBeaconGeo, speakerBeaconMat);
  speakerBeacon.rotation.x = -Math.PI / 2;
  speakerBeacon.position.set(0, 0.145, 0);
  speakerBeacon.visible = false;
  roomGroup.add(speakerBeacon);

  // Mini Holographic Candlestick Cluster floating over tabletop center
  const holoBarGeo = trackGeo(new THREE.BoxGeometry(0.11, 1, 0.11));
  const holoBarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0f172a,
      metalness: 0.35,
      roughness: 0.22,
    }),
  );
  const holoBars = new THREE.InstancedMesh(holoBarGeo, holoBarMat, 14);
  holoBars.frustumCulled = false;
  tableGroup.add(holoBars);

  // Master AI Orchestrator Gyroscopic Hologram above table center
  const masterGroup = new THREE.Group();
  masterGroup.position.set(0, 1.98, 0);

  const crystalGeo = trackGeo(new THREE.OctahedronGeometry(0.56, 0));
  const crystalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x22d3ee,
      emissive: 0x0e7490,
      emissiveIntensity: 0.8,
      metalness: 0.2,
      roughness: 0.1,
      clearcoat: 1.0,
    }),
  );
  const masterCrystal = new THREE.Mesh(crystalGeo, crystalMat);
  masterGroup.add(masterCrystal);

  const gimbalOuter = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.98, 0.036, 12, 48)),
    titaniumMat,
  );
  masterGroup.add(gimbalOuter);

  const gimbalInner = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.76, 0.026, 12, 48)),
    champagneGoldMat,
  );
  gimbalInner.rotation.x = Math.PI / 2.5;
  masterGroup.add(gimbalInner);

  const orbitalRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(1.18, 0.018, 8, 56)),
    emitterRingMat,
  );
  orbitalRing.rotation.x = Math.PI / 2;
  masterGroup.add(orbitalRing);

  tableGroup.add(masterGroup);
  roomGroup.add(tableGroup);

  // Contact shadow disc under conference table
  const shadowDisc = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(2.75, 36)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x020617,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    ),
  );
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.set(0, 0.125, 0);
  roomGroup.add(shadowDisc);

  // Risk Containment Shield Ring around main dais
  const shieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x064e3b,
      emissiveIntensity: 0.55,
      metalness: 0.72,
      roughness: 0.25,
    }),
  );
  const shieldRing = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(4.55, 0.055, 12, 64)),
    shieldMat,
  );
  shieldRing.rotation.x = Math.PI / 2;
  shieldRing.position.y = 0.16;
  roomGroup.add(shieldRing);

  // 4. Three Panoramic Curved Holographic Wall Screens behind the dais
  const marketCanvas = createScreenCanvas(768, 384);
  const verdictCanvas = createScreenCanvas(896, 420);
  const debateCanvas = createScreenCanvas(768, 384);
  [marketCanvas.tex, verdictCanvas.tex, debateCanvas.tex].forEach((t) => {
    t.anisotropy = maxAnisotropy;
  });

  const makeCurvedPanel = (
    tex: THREE.CanvasTexture,
    thetaStart: number,
    thetaLength: number,
    radius: number,
    height: number,
    yPos: number,
    frameColor: number,
  ) => {
    const geo = trackGeo(
      new THREE.CylinderGeometry(radius, radius, height, 32, 1, true, thetaStart, thetaLength),
    );
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, 1 - uv.getX(i));
    }
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0.97,
      }),
    );
    const screenMesh = new THREE.Mesh(geo, mat);
    screenMesh.position.y = yPos;
    roomGroup.add(screenMesh);

    const frameGeo = trackGeo(
      new THREE.CylinderGeometry(
        radius + 0.08,
        radius + 0.08,
        height + 0.18,
        32,
        1,
        true,
        thetaStart - 0.015,
        thetaLength + 0.03,
      ),
    );
    const frameMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: frameColor,
        metalness: 0.82,
        roughness: 0.28,
        side: THREE.BackSide,
      }),
    );
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.y = yPos;
    roomGroup.add(frameMesh);
  };

  makeCurvedPanel(verdictCanvas.tex, Math.PI - 0.34, 0.68, 9.4, 3.15, 3.62, 0x0f172a);
  makeCurvedPanel(marketCanvas.tex, Math.PI + 0.42, 0.56, 9.4, 2.85, 3.42, 0x0f172a);
  makeCurvedPanel(debateCanvas.tex, Math.PI - 0.98, 0.56, 9.4, 2.85, 3.42, 0x0f172a);

  // 5. Composite 6-Part Executive Corporate Plaque ("GIÁO SƯ · PROF.TOAN")
  const plaqueCanvas = createScreenCanvas(1024, 256);
  plaqueCanvas.tex.anisotropy = maxAnisotropy;
  {
    const ctx = plaqueCanvas.ctx;
    const W = 1024;
    const H = 256;
    const lines = getCompanyPlaqueLines();

    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#060B14');
    bgGrad.addColorStop(0.5, '#0D1728');
    bgGrad.addColorStop(1, '#060B14');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 10, W - 20, H - 20);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(20, 20, W - 40, H - 40);

    ctx.fillStyle = '#FBBF24';
    ctx.fillRect(W / 2 - 365, 48, 120, 2);
    ctx.fillRect(W / 2 + 245, 48, 120, 2);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#FCD34D';
    ctx.font = 'bold 21px monospace';
    ctx.fillText('INSTITUTIONAL CRYPTO QUANT WAR-ROOM', W / 2, 55);

    ctx.fillStyle = '#FEF3C7';
    ctx.font = 'bold 70px sans-serif';
    ctx.fillText(lines.title, W / 2, 134);

    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 23px monospace';
    ctx.fillText(lines.subtitle, W / 2, 180);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(lines.badgeLine, W / 2, 220);
    ctx.textAlign = 'left';

    plaqueCanvas.tex.needsUpdate = true;
  }

  const plaqueGroup = new THREE.Group();
  plaqueGroup.position.set(0, 5.92, -9.28);

  const plaqueChassisMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.85,
      roughness: 0.25,
    }),
  );

  const plaqueHousing = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.36, 1.38, 0.14)),
    plaqueChassisMat,
  );
  plaqueGroup.add(plaqueHousing);

  const plaqueBezel = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.46, 1.46, 0.06)),
    champagneGoldMat,
  );
  plaqueBezel.position.z = -0.02;
  plaqueGroup.add(plaqueBezel);

  const plaqueFaceMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: plaqueCanvas.tex,
    }),
  );
  const plaqueFace = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(5.16, 1.24)),
    plaqueFaceMat,
  );
  plaqueFace.position.z = 0.075;
  plaqueGroup.add(plaqueFace);

  const pylonGeo = trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 0.86, 10));
  [-1.95, 1.95].forEach((px) => {
    const pylon = new THREE.Mesh(pylonGeo, titaniumMat);
    pylon.position.set(px, -0.98, -0.06);
    plaqueGroup.add(pylon);
  });

  const crownRail = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(4.8, 0.045, 0.1)),
    champagneGoldMat,
  );
  crownRail.position.set(0, 0.76, 0.02);
  plaqueGroup.add(crownRail);

  const companyBoardProxy = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(5.5, 1.5, 0.4)),
    trackMat(new THREE.MeshBasicMaterial({ visible: false })),
  );
  companyBoardProxy.layers.set(1);
  companyBoardProxy.userData.companyBoard = true;
  plaqueGroup.add(companyBoardProxy);

  roomGroup.add(plaqueGroup);
  scene.add(roomGroup);

  const drawScreens: RoomScreens['drawScreens'] = ({
    ticker,
    orderBook,
    signal,
    activeTurn,
    liveDialogue,
    tradingMode,
    locale = 'vi',
  }) => {
    const isEn = locale === 'en';

    // --- Left Screen: Crypto Market Microstructure & Live L2 Depth Ladder ---
    {
      const ctx = marketCanvas.ctx;
      const W = 768;
      const H = 384;
      ctx.fillStyle = '#060C18';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#1E3A5F';
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, W - 16, H - 16);

      ctx.fillStyle = '#38BDF8';
      ctx.font = 'bold 22px monospace';
      ctx.fillText('CRYPTO L2 MICROSTRUCTURE FEED', 30, 44);

      const srcBadge =
        ticker?.dataStatus === 'LIVE_EXCHANGE' ? 'LIVE EXCHANGE' : (ticker?.dataStatus ?? 'SYNCING');
      ctx.fillStyle = ticker?.dataStatus === 'LIVE_EXCHANGE' ? '#10B981' : '#F59E0B';
      ctx.font = 'bold 19px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${ticker?.exchange ?? 'VENUE'} · ${srcBadge}`, W - 30, 44);
      ctx.textAlign = 'left';

      ctx.fillStyle = '#F8FAFC';
      ctx.font = 'bold 44px sans-serif';
      ctx.fillText(ticker ? `${ticker.symbol}` : 'BTC/USDT', 30, 104);

      ctx.fillStyle = '#22D3EE';
      ctx.font = 'bold 42px monospace';
      ctx.fillText(
        ticker
          ? `$${ticker.lastPrice.toLocaleString('en-US', {
              maximumFractionDigits: ticker.lastPrice < 10 ? 4 : 2,
            })}`
          : '--',
        30,
        158,
      );

      const chg = ticker?.change24hPct ?? 0;
      ctx.fillStyle = chg >= 0 ? '#10B981' : '#F43F5E';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(`${chg >= 0 ? '+' : ''}${chg.toFixed(2)}% (24H)`, 30, 196);

      const rows = [
        ['REGIME', ticker?.regime ?? 'SCANNING'],
        ['SPREAD', `${(orderBook?.spreadBps ?? ticker?.spreadBps ?? 0).toFixed(2)} bps`],
        ['IMBALANCE', `${((orderBook?.imbalanceRatio ?? 0) * 100).toFixed(1)}%`],
        [
          'RSI 14',
          `${ticker?.rsi14 !== null && ticker?.rsi14 !== undefined ? ticker.rsi14.toFixed(1) : '--'}`,
        ],
      ];
      rows.forEach(([k, v], i) => {
        const y = 248 + i * 30;
        ctx.fillStyle = '#94A3B8';
        ctx.font = '18px monospace';
        ctx.fillText(k, 30, y);
        ctx.fillStyle = '#E2E8F0';
        ctx.font = 'bold 18px monospace';
        ctx.fillText(v, 175, y);
      });

      // Right half: Live Bid / Ask Depth Bars from real OrderBook
      ctx.fillStyle = '#0B1424';
      ctx.fillRect(408, 74, 330, 282);
      ctx.strokeStyle = '#1E293B';
      ctx.lineWidth = 2;
      ctx.strokeRect(408, 74, 330, 282);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 15px monospace';
      ctx.fillText('LIVE L2 DEPTH (BID / ASK)', 424, 100);

      const bids = orderBook?.bids.slice(0, 6) ?? [];
      const asks = orderBook?.asks.slice(0, 6) ?? [];
      const maxUsd = Math.max(
        1,
        ...bids.map((b) => b.totalUsd),
        ...asks.map((a) => a.totalUsd),
      );
      for (let i = 0; i < 6; i++) {
        const y = 118 + i * 38;
        const b = bids[i];
        const a = asks[i];
        const bW = b ? Math.max(8, Math.round((b.totalUsd / maxUsd) * 136)) : 4;
        const aW = a ? Math.max(8, Math.round((a.totalUsd / maxUsd) * 136)) : 4;

        ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
        ctx.fillRect(570 - bW, y, bW, 24);
        ctx.fillStyle = '#10B981';
        ctx.font = '13px monospace';
        if (b) {
          ctx.textAlign = 'right';
          ctx.fillText(`$${Math.round(b.totalUsd / 1000)}k`, 564, y + 17);
        }

        ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
        ctx.fillRect(576, y, aW, 24);
        ctx.fillStyle = '#FB7185';
        ctx.textAlign = 'left';
        if (a) {
          ctx.fillText(`$${Math.round(a.totalUsd / 1000)}k`, 582, y + 17);
        }
      }
      ctx.textAlign = 'left';
      marketCanvas.tex.needsUpdate = true;
    }

    // --- Center Screen: Consensus Verdict & Quant Execution Levels ---
    {
      const ctx = verdictCanvas.ctx;
      const W = 896;
      const H = 420;
      ctx.fillStyle = '#060C18';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = tradingMode === 'EMERGENCY_STOP' ? '#EF4444' : '#0EA5E9';
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, W - 16, H - 16);

      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 19px monospace';
      ctx.fillText(
        `AI COMMITTEE · ${ticker?.symbol ?? 'CRYPTO'}`,
        36,
        44,
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = '#FBBF24';
      ctx.font = 'bold 17px monospace';
      ctx.fillText(signal?.strategyName?.slice(0, 26) ?? `MODE: ${tradingMode}`, W - 36, 44);
      ctx.textAlign = 'left';

      const dir = signal?.direction ?? 'SCANNING';
      const approved = signal?.state === 'APPROVED';
      ctx.fillStyle =
        dir === 'LONG' && approved
          ? '#10B981'
          : dir === 'SHORT' && approved
            ? '#F43F5E'
            : '#38BDF8';
      ctx.font = 'bold 54px sans-serif';
      ctx.fillText(dir, 36, 118);

      ctx.fillStyle = approved ? '#10B981' : '#F59E0B';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(
        signal
          ? `${signal.state} · CONF ${signal.confidenceScore}/100 · TIER ${signal.precisionTier ?? 'STANDARD'}`
          : liveDialogue
            ? `ACTIVE COMMS: ${liveDialogue.headline}`
            : `MODE: ${tradingMode}`,
        36,
        158,
      );

      const metrics = [
        ['ENTRY', signal ? `$${signal.entryRange[0].toFixed(2)}` : '--'],
        ['STOP LOSS', signal ? `$${signal.stopLoss.toFixed(2)}` : '--'],
        [
          'TAKE PROFIT (TP2)',
          signal?.takeProfitLevels?.[1] ? `$${signal.takeProfitLevels[1].toFixed(2)}` : '--',
        ],
        [
          'RISK / REWARD',
          signal ? `${signal.riskReward}x · ${signal.riskCheck.decision}` : '3-STAGE TRAIL',
        ],
      ];
      metrics.forEach(([label, val], idx) => {
        const bx = 36 + (idx % 2) * 415;
        const by = 188 + Math.floor(idx / 2) * 82;
        ctx.fillStyle = '#0B1424';
        ctx.fillRect(bx, by, 395, 68);
        ctx.strokeStyle = '#1E293B';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, 395, 68);

        ctx.fillStyle = '#64748B';
        ctx.font = '17px monospace';
        ctx.fillText(label, bx + 16, by + 24);

        ctx.fillStyle = '#F8FAFC';
        ctx.font = 'bold 23px monospace';
        ctx.fillText(val, bx + 16, by + 54);
      });

      const summary =
        signal?.reasoningSummary ??
        (isEn
          ? '19 Quant Agents actively synchronizing live orderbook, Kalman regime & risk checks. Click RUN for trade setup.'
          : '19 Robot AI đang giao tiếp đồng bộ sổ lệnh, Kalman & kiểm soát rủi ro. Nhấn RUN để xuất kèo giao dịch.');
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '19px sans-serif';
      const lines = wrapLines(ctx, summary, W - 72, 2);
      lines.forEach((ln, i) => ctx.fillText(ln, 36, 372 + i * 24));

      verdictCanvas.tex.needsUpdate = true;
    }

    // --- Right Screen: Live Inter-Agent Crypto Comms & Adversarial Debate Feed ---
    {
      const ctx = debateCanvas.ctx;
      const W = 768;
      const H = 384;
      ctx.fillStyle = '#060C18';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 4;
      ctx.strokeRect(8, 8, W - 16, H - 16);

      ctx.fillStyle = '#22D3EE';
      ctx.font = 'bold 21px monospace';
      ctx.fillText('LIVE INTER-AGENT CRYPTO COMMS', 30, 44);

      if (activeTurn) {
        const phaseColor =
          activeTurn.phase === 'VETO'
            ? '#F43F5E'
            : activeTurn.phase === 'CHALLENGE'
              ? '#F59E0B'
              : activeTurn.phase === 'VERDICT'
                ? '#10B981'
                : '#22D3EE';

        ctx.fillStyle = phaseColor;
        ctx.font = 'bold 21px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`STEP ${activeTurn.step}/7 · ${activeTurn.phase}`, W - 30, 44);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#F8FAFC';
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(activeTurn.speakerName, 30, 96);

        ctx.fillStyle = '#94A3B8';
        ctx.font = '20px sans-serif';
        ctx.fillText(
          `${isEn ? '→ Debating:' : '→ Giao tiếp:'} ${activeTurn.targetName}`,
          30,
          130,
        );

        ctx.fillStyle = '#E2E8F0';
        ctx.font = '22px sans-serif';
        const lines = wrapLines(ctx, activeTurn.argument, W - 60, 5);
        lines.forEach((ln, i) => ctx.fillText(ln, 30, 178 + i * 31));

        ctx.fillStyle = '#38BDF8';
        ctx.font = 'bold 19px monospace';
        ctx.fillText(activeTurn.evidenceMetric, 30, 352);
      } else if (liveDialogue && liveDialogue.bubbles.length > 0) {
        ctx.fillStyle = '#10B981';
        ctx.font = 'bold 19px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(liveDialogue.topicTag, W - 30, 44);
        ctx.textAlign = 'left';

        liveDialogue.bubbles.slice(0, 3).forEach((b, idx) => {
          const cardY = 66 + idx * 100;
          ctx.fillStyle = '#0B1424';
          ctx.fillRect(28, cardY, W - 56, 88);
          ctx.strokeStyle = b.accentCss;
          ctx.lineWidth = 2;
          ctx.strokeRect(28, cardY, W - 56, 88);

          ctx.fillStyle = b.accentCss;
          ctx.font = 'bold 16px monospace';
          ctx.fillText(`${b.shortTag} → ${b.partnerTag}`, 44, cardY + 26);

          ctx.textAlign = 'right';
          ctx.fillStyle = '#94A3B8';
          ctx.font = '15px monospace';
          ctx.fillText(b.metricText, W - 44, cardY + 26);
          ctx.textAlign = 'left';

          ctx.fillStyle = '#E2E8F0';
          ctx.font = '18px sans-serif';
          const lines = wrapLines(ctx, b.message, W - 92, 2);
          lines.forEach((ln, li) => ctx.fillText(ln, 44, cardY + 52 + li * 22));
        });
      } else {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '22px sans-serif';
        ctx.fillText(
          isEn ? 'All 19 AI agents active on floor.' : '19 Robot AI đang trực chiến trên sàn.',
          30,
          120,
        );
      }

      debateCanvas.tex.needsUpdate = true;
    }
  };

  return {
    screens: {
      marketTex: marketCanvas.tex,
      marketCtx: marketCanvas.ctx,
      verdictTex: verdictCanvas.tex,
      verdictCtx: verdictCanvas.ctx,
      debateTex: debateCanvas.tex,
      debateCtx: debateCanvas.ctx,
      drawScreens,
      dispose: () => {
        marketCanvas.tex.dispose();
        verdictCanvas.tex.dispose();
        debateCanvas.tex.dispose();
        plaqueCanvas.tex.dispose();
      },
    },
    masterCrystal,
    gimbalOuter,
    gimbalInner,
    orbitalRing,
    chandelierOuter,
    shieldRing,
    shieldMat,
    crystalMat,
    holoBars,
    companyBoardProxy,
    holoFieldMat,
    quantumParticles,
    speakerBeacon,
    speakerBeaconMat,
    disposeGeometryAndMaterials: () => {
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      disposableTexs.forEach((t) => t.dispose());
    },
  };
}
