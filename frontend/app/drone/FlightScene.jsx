'use client';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

import { FLIGHT_DURATION } from '../../lib/blackbox/mission-state.mjs';

export { FLIGHT_DURATION };

const PAD_A_X = -1.72;
const PAD_B_X = 1.72;
const PAD_TOP_Y = 0.068;
const CRUISE_Y = 1.06;
const RELEASE_HOVER_Y = 0.18;
const MODEL_SCALE = 1.06;
const HEADING_Y = Math.PI * 0.4;
// Vertex min-Y of Cardboard primitive inside delivery-drone.glb is ~0.11m
const PARCEL_MESH_BASE_Y = 0.11;

const flightStages = [
  { id: 'ready', label: 'Ready' },
  { id: 'launch', label: 'Launch' },
  { id: 'transit', label: 'Transit' },
  { id: 'release', label: 'Release' },
  { id: 'return', label: 'Return' },
  { id: 'complete', label: 'Sealed' },
];

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function getStageIndex(run, landed, sealed, progress) {
  if (sealed || landed) return 5;
  if (!run) return 0;
  if (progress >= 0.65) return 4;
  if (progress >= 0.44) return 3;
  if (progress >= 0.17) return 2;
  return 1;
}

function getFlightPhaseLabel({ run, landed, sealed, processing, hasError, stageIndex }) {
  if (hasError) return 'Landed at Pad A · Evaluation unavailable';
  if (sealed) return 'Landed at Pad A · Evidence sealed';
  if (landed && processing) return 'Landed at Pad A · Processing camera & seal';
  if (landed) return 'Landed at Pad A · Waiting for evidence';
  if (!run) return 'Standby on Pad A';
  switch (stageIndex) {
    case 4:
      return 'Return transit (Pad B → Pad A)';
    case 3:
      return 'Pad B approach & parcel release';
    case 2:
      return 'Outbound transit (Pad A → Pad B)';
    case 1:
    default:
      return 'Takeoff ascent from Pad A';
  }
}

function createSeamlessFloorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 1024, 1024);

  // Subtle calibrated industrial graphite test-bay floor fading seamlessly into #090C12
  const grad = ctx.createRadialGradient(512, 512, 72, 512, 512, 488);
  grad.addColorStop(0, 'rgba(21, 28, 39, 0.94)');
  grad.addColorStop(0.48, 'rgba(15, 20, 29, 0.72)');
  grad.addColorStop(1, 'rgba(9, 12, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Minor hairline engineering grid (restrained low-contrast matte lines)
  const step = 32;
  ctx.strokeStyle = 'rgba(148, 163, 181, 0.048)';
  ctx.lineWidth = 1;
  for (let i = step; i < 1024; i += step) {
    if (i % 128 === 0) continue;
    ctx.beginPath();
    ctx.moveTo(i, 48);
    ctx.lineTo(i, 976);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(48, i);
    ctx.lineTo(976, i);
    ctx.stroke();
  }

  // Major 128px calibration bays
  ctx.strokeStyle = 'rgba(157, 187, 255, 0.095)';
  ctx.lineWidth = 1;
  for (let i = 128; i < 1024; i += 128) {
    ctx.beginPath();
    ctx.moveTo(i, 48);
    ctx.lineTo(i, 976);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(48, i);
    ctx.lineTo(976, i);
    ctx.stroke();
  }

  // Subtle tick crosshairs at major intersections
  ctx.strokeStyle = 'rgba(157, 187, 255, 0.16)';
  for (let x = 256; x <= 768; x += 128) {
    for (let y = 256; y <= 768; y += 128) {
      ctx.beginPath();
      ctx.moveTo(x - 5, y);
      ctx.lineTo(x + 5, y);
      ctx.moveTo(x, y - 5);
      ctx.lineTo(x, y + 5);
      ctx.stroke();
    }
  }

  // Radial alpha mask so zero visible floor edge ever appears
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(512, 512, 110, 512, 512, 492);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.62, 'rgba(255,255,255,0.72)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, 1024, 1024);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  grad.addColorStop(0, 'rgba(3, 5, 9, 0.72)');
  grad.addColorStop(0.45, 'rgba(5, 8, 14, 0.36)');
  grad.addColorStop(1, 'rgba(13, 17, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createRotorWashTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.translate(128, 128);
  // Subtle opposed blade sweep arcs so rotation feels crisp and physical
  for (const baseAngle of [0, Math.PI]) {
    const arc = ctx.createRadialGradient(0, 0, 22, 0, 0, 122);
    arc.addColorStop(0, 'rgba(220, 232, 255, 0)');
    arc.addColorStop(0.3, 'rgba(220, 232, 255, 0.14)');
    arc.addColorStop(0.85, 'rgba(157, 187, 255, 0.22)');
    arc.addColorStop(1, 'rgba(157, 187, 255, 0)');
    ctx.fillStyle = arc;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 122, baseAngle, baseAngle + Math.PI * 0.42);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(157, 187, 255, 0.2)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 120, 0, Math.PI * 2);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createPadTexture({ code, subtitle, strokeColor, fillTint }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  // Anodized dark graphite test-deck base
  ctx.fillStyle = '#121822';
  ctx.fillRect(0, 0, 1024, 1024);

  const grad = ctx.createRadialGradient(512, 448, 36, 512, 448, 460);
  grad.addColorStop(0, fillTint);
  grad.addColorStop(1, 'rgba(14, 19, 28, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 1024);

  // Subtle internal surface panel seams
  ctx.strokeStyle = 'rgba(241, 243, 246, 0.05)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(512, 64);
  ctx.lineTo(512, 760);
  ctx.moveTo(64, 448);
  ctx.lineTo(960, 448);
  ctx.stroke();

  // Precision perimeter frame & recessed safety inset
  ctx.strokeStyle = strokeColor;
  ctx.globalAlpha = 0.78;
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, 952, 952);

  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = '#F1F3F6';
  ctx.lineWidth = 3;
  ctx.strokeRect(66, 66, 892, 892);
  ctx.globalAlpha = 1;

  // Fiducial corner alignment brackets
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 7;
  for (const [cx, cy, dx, dy] of [
    [94, 94, 1, 1],
    [930, 94, -1, 1],
    [94, 780, 1, -1],
    [930, 780, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + dy * 48);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + dx * 48, cy);
    ctx.stroke();
  }

  // Calibrated landing & drop-zone target reticle
  const cy = 448;
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.globalAlpha = 0.56;
  ctx.lineWidth = 5;
  ctx.setLineDash([26, 18]);
  ctx.beginPath();
  ctx.arc(512, cy, 224, 0, Math.PI * 2);
  ctx.stroke();

  ctx.setLineDash([]);
  ctx.globalAlpha = 0.24;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(512, cy, 136, 0, Math.PI * 2);
  ctx.stroke();

  ctx.globalAlpha = 0.34;
  ctx.beginPath();
  ctx.moveTo(224, cy);
  ctx.lineTo(800, cy);
  ctx.moveTo(512, cy - 264);
  ctx.lineTo(512, cy + 264);
  ctx.stroke();
  ctx.restore();

  // Sharp technical nomenclature on front apron lip
  ctx.textAlign = 'center';
  ctx.fillStyle = '#E8ECF4';
  ctx.font = '700 78px "IBM Plex Mono", monospace';
  ctx.fillText(code, 512, 872);

  ctx.fillStyle = strokeColor;
  ctx.font = '600 38px "IBM Plex Mono", monospace';
  ctx.fillText(subtitle, 512, 932);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function buildLandingPad({ x, code, subtitle, colorHex, strokeCss, fillTint }) {
  const group = new THREE.Group();
  group.position.set(x, 0, 0);

  // Lower structural plinth base
  const skirtGeo = new THREE.BoxGeometry(1.80, PAD_TOP_Y * 0.48, 1.58);
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x111722,
    roughness: 0.58,
    metalness: 0.46,
  });
  const skirt = new THREE.Mesh(skirtGeo, plinthMat);
  skirt.position.y = PAD_TOP_Y * 0.24;
  skirt.castShadow = true;
  skirt.receiveShadow = true;
  group.add(skirt);

  // Upper precision deck body
  const upperGeo = new THREE.BoxGeometry(1.66, PAD_TOP_Y * 0.54, 1.44);
  const upperMat = new THREE.MeshStandardMaterial({
    color: 0x17202e,
    roughness: 0.46,
    metalness: 0.52,
  });
  const upper = new THREE.Mesh(upperGeo, upperMat);
  upper.position.y = PAD_TOP_Y * 0.73;
  upper.castShadow = true;
  upper.receiveShadow = true;
  group.add(upper);

  // Corner deck cleats / structural tie-down brackets for physical depth in close-ups
  const cleatGeo = new THREE.BoxGeometry(0.065, 0.016, 0.065);
  const cleatMat = new THREE.MeshStandardMaterial({
    color: 0x2a3649,
    roughness: 0.36,
    metalness: 0.68,
  });
  for (const [cx, cz] of [
    [-0.78, -0.67],
    [0.78, -0.67],
    [-0.78, 0.67],
    [0.78, 0.67],
  ]) {
    const cleat = new THREE.Mesh(cleatGeo, cleatMat);
    cleat.position.set(cx, PAD_TOP_Y + 0.008, cz);
    cleat.castShadow = true;
    cleat.receiveShadow = true;
    group.add(cleat);
  }

  // Calibrated top deck plate
  const deckGeo = new THREE.PlaneGeometry(1.58, 1.36);
  const deckMat = new THREE.MeshStandardMaterial({
    map: createPadTexture({ code, subtitle, strokeColor: strokeCss, fillTint }),
    roughness: 0.80,
    metalness: 0.14,
  });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.rotation.x = -Math.PI * 0.5;
  deck.position.y = PAD_TOP_Y + 0.002;
  deck.receiveShadow = true;
  group.add(deck);

  // Restrained deck perimeter hairline
  const rimGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.67, PAD_TOP_Y * 0.34, 1.45));
  const rimMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.44 });
  const rim = new THREE.LineSegments(rimGeo, rimMat);
  rim.position.y = PAD_TOP_Y * 0.84;
  group.add(rim);

  return group;
}

export default function FlightScene({
  run,
  landed,
  sealed = false,
  processing = false,
  hasError = false,
  elapsedMs = 0,
  scenarioLabel,
  variant = 'standalone',
  cameraMode = 'overview',
  gated = false,
  waiting = false,
  released = false,
  insetRight = 0,
  insetTop = 0,
  insetBottom = 0,
}) {
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const scheduleRef = useRef(null);
  const labelElsRef = useRef({});
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [modelLoadError, setModelLoadError] = useState(false);

  const stateRef = useRef({
    run,
    landed,
    gated,
    waiting,
    released,
    startTime: 0,
    prevRun: 0,
    reducedMotion: false,
    cameraMode,
    prevCameraMode: cameraMode,
    targetInsetRight: insetRight,
    targetInsetTop: insetTop,
    targetInsetBottom: insetBottom,
    currentInsetRight: insetRight,
    currentInsetTop: insetTop,
    currentInsetBottom: insetBottom,
    droneX: PAD_A_X,
    droneY: PAD_TOP_Y,
    trackX: PAD_A_X,
    trackY: PAD_TOP_Y,
    parcelDropped: false,
  });

  if (run !== stateRef.current.prevRun) {
    stateRef.current.prevRun = run;
    stateRef.current.startTime = run > 0 ? performance.now() : 0;
  }
  stateRef.current.run = run;
  stateRef.current.landed = landed;
  stateRef.current.gated = gated;
  stateRef.current.waiting = waiting;
  stateRef.current.released = released;
  stateRef.current.cameraMode = cameraMode;
  stateRef.current.targetInsetRight = insetRight;
  stateRef.current.targetInsetTop = insetTop;
  stateRef.current.targetInsetBottom = insetBottom;

  useEffect(() => {
    scheduleRef.current?.();
  }, [run, landed, gated, waiting, released, cameraMode, insetRight, insetTop, insetBottom]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = stageRef.current;
    if (!canvas || !container) return undefined;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return undefined;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const onContextLost = event => {
      event.preventDefault();
      setWebglUnavailable(true);
    };
    const onContextRestored = () => {
      setWebglUnavailable(false);
      scheduleRef.current?.();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090c12);
    scene.fog = new THREE.Fog(0x090c12, 11, 23);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.045);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.90;

    // Low-FOV calibrated perspective camera for minimal engineering distortion
    const camera = new THREE.PerspectiveCamera(26, 16 / 9, 0.2, 42);
    let containerWidth = 960;
    let containerHeight = 540;
    const labelAnchorVec = new THREE.Vector3();

    function applyCameraFraming() {
      const width = containerWidth;
      const height = containerHeight;
      const aspect = width / height;
      const halfTan = Math.tan(THREE.MathUtils.degToRad(13));
      const s = stateRef.current;
      const ir = s.currentInsetRight;
      const it = s.currentInsetTop;
      const ib = s.currentInsetBottom;

      const leftPad = variant === 'monolith' && ir > 0 ? 24 : 0;
      const rightPad = variant === 'monolith' ? ir : 0;
      const topPad = variant === 'monolith' ? it : 0;
      const bottomPad = variant === 'monolith' ? ib : 0;

      const mode = variant === 'monolith' ? s.cameraMode : 'overview';
      const effectiveRightPad =
        mode === 'tracking' && variant === 'monolith' && width > 960 ? Math.max(rightPad, 308) : rightPad;
      const effectiveTopPad =
        mode === 'tracking' && variant === 'monolith' && width > 960 ? Math.max(topPad, 152) : topPad;

      const safeWidth = Math.max(260, width - leftPad - effectiveRightPad);
      const safeHeight = Math.max(200, height - effectiveTopPad - bottomPad);
      const isCompact = aspect < 1.25 || (effectiveRightPad === 0 && width < 720);

      let dist = 7.5;

      if (mode === 'tracking') {
        const reqHalfW = isCompact ? 1.46 : 1.56;
        const reqHalfH = 0.96;
        const distFromW = (reqHalfW * height) / (halfTan * safeWidth);
        const distFromH = (reqHalfH * height) / (halfTan * safeHeight);
        dist = Math.max(4.5, distFromW, distFromH);

        // Keep drone sharp while preserving route corridor awareness toward ground & target pad
        const tx = s.trackX * 0.92;
        const ty = 0.34 + s.trackY * 0.52;
        camera.position.set(tx - dist * 0.16, ty + dist * 0.34, dist * 0.94);
        camera.lookAt(tx, ty, 0);
      } else if (mode === 'topdown') {
        const reqHalfW = 2.78;
        const reqHalfH = isCompact ? 1.50 : 1.34;
        const distFromW = (reqHalfW * height) / (halfTan * safeWidth);
        const distFromH = (reqHalfH * height) / (halfTan * safeHeight);
        dist = Math.max(7.4, distFromW, distFromH);

        // Near-vertical engineering plan projection (tiny Z offset avoids lookAt singularity)
        camera.position.set(0, dist, 0.85);
        camera.lookAt(0, 0.22, 0);
      } else if (mode === 'delivery') {
        const reqHalfW = isCompact ? 1.32 : 1.40;
        const reqHalfH = 0.98;
        const distFromW = (reqHalfW * height) / (halfTan * safeWidth);
        const distFromH = (reqHalfH * height) / (halfTan * safeHeight);
        dist = Math.max(4.1, distFromW, distFromH);

        const targetX = PAD_B_X - 0.04;
        const targetY = 0.44;
        camera.position.set(targetX - dist * 0.22, targetY + dist * 0.35, dist * 0.92);
        camera.lookAt(targetX, targetY, 0);
      } else {
        // Default: Overview — three-quarter studio engineering framing
        const reqHalfW = variant === 'monolith' ? 2.78 : isCompact ? 2.74 : 2.96;
        const reqHalfH = variant === 'monolith' ? 1.40 : 1.30;
        const distFromW = (reqHalfW * height) / (halfTan * safeWidth);
        const distFromH = (reqHalfH * height) / (halfTan * safeHeight);
        dist = Math.max(6.4, distFromW, distFromH);

        camera.position.set(-dist * 0.13, dist * 0.39, dist * 0.95);
        camera.lookAt(0, isCompact ? 0.64 : 0.80, 0);
      }

      camera.aspect = aspect;
      if (variant === 'monolith') {
        const safeCenterX = leftPad + safeWidth * 0.5;
        const safeCenterY = effectiveTopPad + safeHeight * 0.5;
        const offsetX = width * 0.5 - safeCenterX;
        const offsetY = height * 0.5 - safeCenterY;
        camera.setViewOffset(width, height, offsetX, offsetY, width, height);
      } else {
        camera.clearViewOffset();
      }
      camera.updateProjectionMatrix();
    }

    function updateSpatialLabels() {
      if (variant !== 'monolith') return;
      const labels = labelElsRef.current;
      const width = containerWidth;
      const height = containerHeight;
      const s = stateRef.current;
      const leftBound = s.currentInsetRight > 0 ? 24 : 10;
      const rightBound = width - s.currentInsetRight - 10;
      const minY = Math.max(54, s.currentInsetTop - 8);
      const maxY = height - s.currentInsetBottom - 6;
      const showFacilityPins = width >= 520;
      const droneClearedPadB =
        s.landed || s.droneY > 0.72 || Math.abs(s.droneX - PAD_B_X) > 0.65;

      camera.updateMatrixWorld();

      labelAnchorVec.set(s.droneX, s.droneY + 0.12, 0).project(camera);
      const droneSx = (labelAnchorVec.x * 0.5 + 0.5) * width;
      const droneSy = (-labelAnchorVec.y * 0.5 + 0.5) * height;

      const specs = [
        {
          id: 'padA',
          x: PAD_A_X,
          y: 0.02,
          z: 0.94,
          show: showFacilityPins && s.cameraMode !== 'delivery',
        },
        {
          id: 'route',
          x: 0,
          y: CRUISE_Y + 0.14,
          z: s.cameraMode === 'topdown' ? -0.34 : 0,
          show: showFacilityPins && (s.cameraMode === 'overview' || s.cameraMode === 'topdown'),
        },
        {
          id: 'padB',
          x: PAD_B_X,
          y: 0.02,
          z: 0.94,
          show: showFacilityPins,
        },
        {
          id: 'parcelDelivered',
          x: PAD_B_X,
          y: 0.48,
          z: -0.26,
          show: s.parcelDropped && droneClearedPadB,
        },
      ];

      for (const item of specs) {
        const el = labels[item.id];
        if (!el) continue;
        if (!item.show) {
          el.style.opacity = '0';
          continue;
        }
        labelAnchorVec.set(item.x, item.y, item.z).project(camera);
        if (labelAnchorVec.z < -1 || labelAnchorVec.z > 1) {
          el.style.opacity = '0';
          continue;
        }
        const sx = (labelAnchorVec.x * 0.5 + 0.5) * width;
        const sy = (-labelAnchorVec.y * 0.5 + 0.5) * height;
        const halfLabelW = Math.max(32, (el.offsetWidth || 84) * 0.5 + 8);
        const nearDrone =
          s.run > 0 && !s.landed && Math.abs(sx - droneSx) < 88 && Math.abs(sy - droneSy) < 68;
        const insideTelemetryCard =
          width > 960 &&
          s.run > 0 &&
          !s.landed &&
          sx + halfLabelW > width - 306 &&
          sy < 260;

        if (
          nearDrone ||
          insideTelemetryCard ||
          sx - halfLabelW < leftBound ||
          sx + halfLabelW > rightBound ||
          sy < minY ||
          sy > maxY
        ) {
          el.style.opacity = '0';
          continue;
        }
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '1';
      }
    }

    function updateViewport() {
      containerWidth = Math.max(1, container.clientWidth);
      containerHeight = Math.max(1, container.clientHeight);
      renderer.setSize(containerWidth, containerHeight, false);
      applyCameraFraming();
      updateSpatialLabels();
      scheduleRef.current?.();
    }

    const resizeObserver = new ResizeObserver(updateViewport);
    resizeObserver.observe(container);

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    stateRef.current.reducedMotion = motionQuery.matches;
    const onMotionChange = event => {
      stateRef.current.reducedMotion = event.matches;
      scheduleRef.current?.();
    };
    motionQuery.addEventListener('change', onMotionChange);

    // Calibrated Blacksite Studio Lighting Rig (restrained contrast, soft shadows, crisp rim separation)
    const hemi = new THREE.HemisphereLight(0xdbe6ff, 0x151c27, 0.78);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf7faff, 1.62);
    keyLight.position.set(2.4, 6.8, 3.3);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.00045;
    keyLight.shadow.normalBias = 0.02;
    keyLight.shadow.camera.left = -3.3;
    keyLight.shadow.camera.right = 3.3;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -2.2;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 15;
    scene.add(keyLight);

    const frontFillLight = new THREE.DirectionalLight(0xc9d9f6, 0.72);
    frontFillLight.position.set(-3.1, 1.7, 4.5);
    scene.add(frontFillLight);

    const rimLight = new THREE.DirectionalLight(0xaec7ff, 1.44);
    rimLight.position.set(-0.3, 3.0, -4.6);
    scene.add(rimLight);

    // Seamless Blacksite Graphite Test Floor (radial alpha mask -> zero hard horizon seam)
    const floorTex = createSeamlessFloorTexture();
    const groundGeo = new THREE.PlaneGeometry(22, 22);
    const groundMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      transparent: true,
      roughness: 0.88,
      metalness: 0.14,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI * 0.5;
    ground.receiveShadow = true;
    scene.add(ground);

    // Subtle Connecting Corridor Apron Strip
    const apronGeo = new THREE.PlaneGeometry(3.44, 0.36);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x101620,
      roughness: 0.86,
      metalness: 0.16,
    });
    const apron = new THREE.Mesh(apronGeo, apronMat);
    apron.rotation.x = -Math.PI * 0.5;
    apron.position.set(0, 0.003, 0);
    apron.receiveShadow = true;
    scene.add(apron);

    const apronCenterGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(PAD_A_X + 0.86, 0.006, 0),
      new THREE.Vector3(PAD_B_X - 0.86, 0.006, 0),
    ]);
    const apronCenterMat = new THREE.LineDashedMaterial({
      color: 0x4d607c,
      dashSize: 0.14,
      gapSize: 0.12,
      transparent: true,
      opacity: 0.52,
    });
    const apronCenterLine = new THREE.Line(apronCenterGeo, apronCenterMat);
    apronCenterLine.computeLineDistances();
    scene.add(apronCenterLine);

    // Calibrated Industrial Pad A & Pad B Platforms
    const padA = buildLandingPad({
      x: PAD_A_X,
      code: 'PAD A',
      subtitle: 'BASE',
      colorHex: 0x9dbbff,
      strokeCss: '#9DBBFF',
      fillTint: 'rgba(157, 187, 255, 0.11)',
    });
    const padB = buildLandingPad({
      x: PAD_B_X,
      code: 'PAD B',
      subtitle: 'DROP ZONE',
      colorHex: 0x6fd6ae,
      strokeCss: '#6FD6AE',
      fillTint: 'rgba(111, 214, 174, 0.11)',
    });
    scene.add(padA);
    scene.add(padB);

    // Thin Filleted Flight Trajectory + Real Progress Trace
    const corridorCurve = new THREE.CurvePath();
    corridorCurve.add(new THREE.LineCurve3(new THREE.Vector3(PAD_A_X, 0.22, 0), new THREE.Vector3(PAD_A_X, CRUISE_Y - 0.18, 0)));
    corridorCurve.add(
      new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(PAD_A_X, CRUISE_Y - 0.18, 0),
        new THREE.Vector3(PAD_A_X, CRUISE_Y, 0),
        new THREE.Vector3(PAD_A_X + 0.18, CRUISE_Y, 0),
      ),
    );
    corridorCurve.add(new THREE.LineCurve3(new THREE.Vector3(PAD_A_X + 0.18, CRUISE_Y, 0), new THREE.Vector3(PAD_B_X - 0.18, CRUISE_Y, 0)));
    corridorCurve.add(
      new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(PAD_B_X - 0.18, CRUISE_Y, 0),
        new THREE.Vector3(PAD_B_X, CRUISE_Y, 0),
        new THREE.Vector3(PAD_B_X, CRUISE_Y - 0.18, 0),
      ),
    );
    corridorCurve.add(new THREE.LineCurve3(new THREE.Vector3(PAD_B_X, CRUISE_Y - 0.18, 0), new THREE.Vector3(PAD_B_X, 0.22, 0)));

    const corridorPoints = corridorCurve.getPoints(72);
    const corridorGeo = new THREE.BufferGeometry().setFromPoints(corridorPoints);
    const corridorMat = new THREE.LineDashedMaterial({
      color: 0x7fa2e8,
      dashSize: 0.10,
      gapSize: 0.08,
      transparent: true,
      opacity: 0.34,
    });
    const corridorLine = new THREE.Line(corridorGeo, corridorMat);
    corridorLine.computeLineDistances();
    scene.add(corridorLine);

    const activeRouteGeo = new THREE.BufferGeometry().setFromPoints(corridorPoints);
    activeRouteGeo.setDrawRange(0, 0);
    const activeRouteMat = new THREE.LineBasicMaterial({
      color: 0x9dbbff,
      transparent: true,
      opacity: 0.86,
    });
    const activeRouteLine = new THREE.Line(activeRouteGeo, activeRouteMat);
    scene.add(activeRouteLine);

    const gateGeo = new THREE.SphereGeometry(0.026, 16, 16);
    const gateMat = new THREE.MeshBasicMaterial({ color: 0x9dbbff });
    const gateA = new THREE.Mesh(gateGeo, gateMat);
    gateA.position.set(PAD_A_X + 0.05, CRUISE_Y - 0.05, 0);
    const gateB = new THREE.Mesh(gateGeo, gateMat);
    gateB.position.set(PAD_B_X - 0.05, CRUISE_Y - 0.05, 0);
    scene.add(gateA, gateB);

    // Soft Grounded Contact Shadows beneath Drone & Dropped Parcel
    const shadowTex = createContactShadowTexture();
    const droneShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const droneContactShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 1.25), droneShadowMat);
    droneContactShadow.rotation.x = -Math.PI * 0.5;
    droneContactShadow.position.set(PAD_A_X, PAD_TOP_Y + 0.004, 0);
    scene.add(droneContactShadow);

    const parcelShadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const parcelContactShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.52), parcelShadowMat);
    parcelContactShadow.rotation.x = -Math.PI * 0.5;
    parcelContactShadow.position.set(PAD_B_X, PAD_TOP_Y + 0.004, 0);
    parcelContactShadow.visible = false;
    scene.add(parcelContactShadow);

    // Dynamic Aircraft & Delivered Parcel Handles
    const droneRoot = new THREE.Group();
    droneRoot.position.set(PAD_A_X, PAD_TOP_Y, 0);
    scene.add(droneRoot);

    const droneAttitude = new THREE.Group();
    droneRoot.add(droneAttitude);

    const rotorEntries = [];
    const washTex = createRotorWashTexture();
    let attachedParcel = null;
    let deliveredParcel = null;

    let disposed = false;
    const loader = new GLTFLoader();
    loader.load(
      '/models/delivery-drone.glb',
      gltf => {
        if (disposed) return;
        setModelLoadError(false);
        const model = gltf.scene;
      model.scale.setScalar(MODEL_SCALE);
      model.rotation.y = HEADING_Y;

      model.traverse(node => {
        if (node.isMesh) {
          node.castShadow = true;
          node.receiveShadow = true;
          const materials = Array.isArray(node.material) ? node.material : [node.material];
          for (const mat of materials) {
            if (!mat) continue;
            if (mat.map) mat.map.anisotropy = 4;
            if (mat.normalMap) mat.normalMap.anisotropy = 4;
            if (mat.emissive && mat.name?.startsWith('Lamp_') && mat.emissiveIntensity !== undefined) {
              mat.emissiveIntensity = 1.15;
            }
          }
        }
      });

      attachedParcel = model.getObjectByName('Cargo_Parcel') || null;
      if (attachedParcel) {
        deliveredParcel = attachedParcel.clone(true);
        deliveredParcel.scale.setScalar(MODEL_SCALE);
        deliveredParcel.rotation.y = HEADING_Y;
        deliveredParcel.visible = false;
        scene.add(deliveredParcel);
      }

      const discGeo = new THREE.PlaneGeometry(0.54, 0.54);
      for (let i = 1; i <= 6; i++) {
        const rotor = model.getObjectByName(`Rotor_${i}`);
        if (!rotor) continue;
        const discMat = new THREE.MeshBasicMaterial({
          map: washTex,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const disc = new THREE.Mesh(discGeo, discMat);
        disc.rotation.x = -Math.PI * 0.5;
        disc.position.y = 0.012;
        rotor.add(disc);
        rotorEntries.push({
          rotor,
          discMat,
          direction: i % 2 === 0 ? 1 : -1,
        });
      }

      droneAttitude.add(model);
      scheduleRef.current?.();
    },
    undefined,
    () => {
      if (!disposed) setModelLoadError(true);
    },
  );

    let rafId = 0;
    let lastFrameMs = performance.now();

    function applyFlightPose(nowMs) {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const s = stateRef.current;
      const { run: currentRun, landed: isLanded, gated: isGated, released: isReleased, startTime, reducedMotion } = s;
      const allowRelease = !isGated || isReleased;

      let posX = PAD_A_X;
      let posY = PAD_TOP_Y;
      let bankZ = 0;
      let bankX = 0;
      let rotorThrottle = 0;
      let parcelAttached = true;
      let parcelDropped = false;
      let dropY = PAD_TOP_Y - PARCEL_MESH_BASE_Y * MODEL_SCALE;
      let routeProgress = 0;

      if (isLanded || (currentRun > 0 && reducedMotion)) {
        posX = PAD_A_X;
        posY = PAD_TOP_Y;
        bankZ = 0;
        bankX = 0;
        rotorThrottle = 0;
        parcelAttached = !allowRelease;
        parcelDropped = allowRelease;
        dropY = PAD_TOP_Y - PARCEL_MESH_BASE_Y * MODEL_SCALE;
        routeProgress = 1;
      } else if (currentRun > 0 && startTime > 0) {
        const t = clamp01((nowMs - startTime) / FLIGHT_DURATION);

        if (t < 0.06) {
          rotorThrottle = smoothstep(0.0, 0.06, t);
        } else if (t > 0.94) {
          rotorThrottle = 1 - smoothstep(0.94, 1.0, t);
        } else {
          rotorThrottle = 1;
        }

        if (t < 0.06) {
          posX = PAD_A_X;
          posY = PAD_TOP_Y;
          routeProgress = 0;
        } else if (t < 0.18) {
          const u = smoothstep(0.06, 0.18, t);
          posX = PAD_A_X;
          posY = THREE.MathUtils.lerp(PAD_TOP_Y, CRUISE_Y, u);
          bankZ = -0.025 * Math.sin(u * Math.PI);
          routeProgress = 0.20 * u;
        } else if (t < 0.38) {
          const u = smoothstep(0.18, 0.38, t);
          posX = THREE.MathUtils.lerp(PAD_A_X, PAD_B_X, u);
          posY = CRUISE_Y;
          bankZ = -0.105 * Math.sin(u * Math.PI);
          bankX = 0.015 * Math.sin(u * Math.PI);
          routeProgress = 0.20 + 0.60 * u;
        } else if (t < 0.48) {
          const u = smoothstep(0.38, 0.48, t);
          posX = PAD_B_X;
          posY = THREE.MathUtils.lerp(CRUISE_Y, RELEASE_HOVER_Y, u);
          bankZ = 0.02 * Math.sin(u * Math.PI);
          routeProgress = 0.80 + 0.20 * u;
        } else if (t < 0.56) {
          posX = PAD_B_X;
          posY = RELEASE_HOVER_Y;
          routeProgress = 1;
        } else if (t < 0.66) {
          const u = smoothstep(0.56, 0.66, t);
          posX = PAD_B_X;
          posY = THREE.MathUtils.lerp(RELEASE_HOVER_Y, CRUISE_Y, u);
          routeProgress = 1;
        } else if (t < 0.84) {
          const u = smoothstep(0.66, 0.84, t);
          posX = THREE.MathUtils.lerp(PAD_B_X, PAD_A_X, u);
          posY = CRUISE_Y;
          bankZ = 0.105 * Math.sin(u * Math.PI);
          bankX = -0.015 * Math.sin(u * Math.PI);
          routeProgress = 1;
        } else if (t < 0.94) {
          const u = smoothstep(0.84, 0.94, t);
          posX = PAD_A_X;
          posY = THREE.MathUtils.lerp(CRUISE_Y, PAD_TOP_Y, u);
          bankZ = -0.02 * Math.sin(u * Math.PI);
          routeProgress = 1;
        } else {
          posX = PAD_A_X;
          posY = PAD_TOP_Y;
          routeProgress = 1;
        }

        parcelAttached = !allowRelease || t < 0.5;
        parcelDropped = allowRelease && t >= 0.5;
        if (parcelDropped) {
          const settle = smoothstep(0.5, 0.545, t);
          const startDropY = RELEASE_HOVER_Y;
          const restedDropY = PAD_TOP_Y - PARCEL_MESH_BASE_Y * MODEL_SCALE;
          dropY = THREE.MathUtils.lerp(startDropY, restedDropY, settle);
        }
      }

      s.droneX = posX;
      s.droneY = posY;
      s.parcelDropped = parcelDropped;

      droneRoot.position.set(posX, posY, 0);
      droneAttitude.rotation.set(bankX, 0, bankZ);
      activeRouteGeo.setDrawRange(0, routeProgress > 0 ? Math.max(2, Math.round(routeProgress * corridorPoints.length)) : 0);

      // Keep soft contact shadow aligned vertically with pads vs apron ground
      const overPad = Math.abs(posX - PAD_A_X) < 0.86 || Math.abs(posX - PAD_B_X) < 0.86;
      const surfaceY = overPad ? PAD_TOP_Y + 0.004 : 0.005;
      const altitude = Math.max(0, posY - PAD_TOP_Y);
      const shadowScale = 1 + altitude * 0.25;
      droneContactShadow.position.set(posX, surfaceY, 0);
      droneContactShadow.scale.setScalar(shadowScale);
      droneShadowMat.opacity = Math.max(0.22, 0.82 - altitude * 0.42);

      for (const entry of rotorEntries) {
        entry.rotor.rotation.y += entry.direction * rotorThrottle * 30 * dt;
        entry.discMat.opacity = rotorThrottle * 0.85;
      }

      if (attachedParcel) {
        attachedParcel.visible = parcelAttached;
      }
      if (deliveredParcel) {
        deliveredParcel.visible = parcelDropped;
        deliveredParcel.position.set(PAD_B_X, dropY, 0);
      }
      parcelContactShadow.visible = parcelDropped;

      return dt;
    }

    function animate(nowMs) {
      rafId = 0;
      if (disposed || document.hidden) return;

      const dt = applyFlightPose(nowMs);
      const s = stateRef.current;

      let cameraDirty = s.cameraMode !== s.prevCameraMode;
      if (cameraDirty) {
        s.prevCameraMode = s.cameraMode;
        if (s.cameraMode === 'tracking') {
          s.trackX = s.droneX;
          s.trackY = s.droneY;
        }
      }

      const lerpAlpha = s.reducedMotion ? 1 : 0.22;
      const dR = s.targetInsetRight - s.currentInsetRight;
      const dT = s.targetInsetTop - s.currentInsetTop;
      const dB = s.targetInsetBottom - s.currentInsetBottom;
      let insetSettling = false;
      if (Math.abs(dR) > 0.5 || Math.abs(dT) > 0.5 || Math.abs(dB) > 0.5) {
        s.currentInsetRight = lerpAlpha === 1 ? s.targetInsetRight : s.currentInsetRight + dR * lerpAlpha;
        s.currentInsetTop = lerpAlpha === 1 ? s.targetInsetTop : s.currentInsetTop + dT * lerpAlpha;
        s.currentInsetBottom = lerpAlpha === 1 ? s.targetInsetBottom : s.currentInsetBottom + dB * lerpAlpha;
        cameraDirty = true;
        insetSettling = lerpAlpha < 1;
      } else if (dR !== 0 || dT !== 0 || dB !== 0) {
        s.currentInsetRight = s.targetInsetRight;
        s.currentInsetTop = s.targetInsetTop;
        s.currentInsetBottom = s.targetInsetBottom;
        cameraDirty = true;
      }

      let trackingSettling = false;
      if (s.cameraMode === 'tracking') {
        const followAlpha = s.reducedMotion ? 1 : Math.min(1, dt * 7);
        const dx = s.droneX - s.trackX;
        const dy = s.droneY - s.trackY;
        if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
          s.trackX += dx * followAlpha;
          s.trackY += dy * followAlpha;
          cameraDirty = true;
          trackingSettling = followAlpha < 1;
        } else if (dx !== 0 || dy !== 0) {
          s.trackX = s.droneX;
          s.trackY = s.droneY;
          cameraDirty = true;
        }
      }

      if (cameraDirty) {
        applyCameraFraming();
      }

      updateSpatialLabels();
      renderer.render(scene, camera);

      if ((s.run > 0 && !s.landed && !s.reducedMotion) || insetSettling || trackingSettling) {
        rafId = window.requestAnimationFrame(animate);
      }
    }

    scheduleRef.current = () => {
      if (disposed || rafId || document.hidden) return;
      rafId = window.requestAnimationFrame(animate);
    };

    const onVisibilityChange = () => {
      if (!document.hidden) {
        lastFrameMs = performance.now();
        scheduleRef.current?.();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    updateViewport();
    scheduleRef.current();

    return () => {
      disposed = true;
      scheduleRef.current = null;
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      motionQuery.removeEventListener('change', onMotionChange);
      scene.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat.map) mat.map.dispose();
            if (mat.normalMap) mat.normalMap.dispose();
            mat.dispose();
          }
        }
      });
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, []);

  const progress = run > 0 ? (landed ? 1 : Math.min(1, elapsedMs / FLIGHT_DURATION)) : 0;
  const stageIndex = getStageIndex(run, landed, sealed, progress);
  const phaseLabel = getFlightPhaseLabel({
    run,
    landed,
    sealed,
    processing,
    hasError,
    stageIndex,
  });
  const parcelReleased = landed || (run > 0 && progress >= 0.5);

  const badgeState = hasError
    ? 'error'
    : sealed
      ? 'completed'
      : landed && processing
        ? 'processing'
        : run > 0
          ? 'running'
          : 'standby';

  const statusBadge = hasError
    ? 'Unavailable'
    : sealed
      ? 'Sealed'
      : landed && processing
        ? 'Processing'
        : run > 0
          ? 'In flight'
          : 'Standby';

  if (variant === 'monolith') {
    return (
      <div
        ref={stageRef}
        className="monolith-canvas-host"
        data-run={run > 0}
        data-landed={landed}
        data-gated={gated}
        data-waiting={waiting}
        data-released={released}
        data-camera={cameraMode}
      >
        <canvas ref={canvasRef} className="sim-canvas" aria-hidden="true" />

        {/* Restrained Technical Spatial Annotations */}
        <div className="monolith-spatial-labels" aria-hidden="true">
          <span
            ref={el => {
              labelElsRef.current.padA = el;
            }}
            className="spatial-pin"
          >
            Pad A
          </span>
          <span
            ref={el => {
              labelElsRef.current.route = el;
            }}
            className="spatial-pin spatial-pin-route"
          >
            Route
          </span>
          <span
            ref={el => {
              labelElsRef.current.padB = el;
            }}
            className="spatial-pin spatial-pin-dropzone"
          >
            Pad B · Drop zone
          </span>
          <span
            ref={el => {
              labelElsRef.current.parcelDelivered = el;
            }}
            className="spatial-pin spatial-pin-delivered"
          >
            Parcel delivered
          </span>
        </div>

        {(webglUnavailable || modelLoadError) && (
          <div className="sim-webgl-fallback" role="status">
            {webglUnavailable
              ? '3D WebGL renderer unavailable in this browser context. Telemetry and evidence workflows remain active.'
              : '3D drone model asset could not load. Flight progression and evidence workflows remain active.'}
          </div>
        )}
      </div>
    );
  }

  return (
    <figure className="sim-workspace" aria-label="3D digital-twin drone simulation">
      <div
        ref={stageRef}
        className="flight-stage"
        data-run={run > 0}
        data-landed={landed}
        data-gated={gated}
        data-waiting={waiting}
        data-released={released}
      >
        <canvas ref={canvasRef} className="sim-canvas" aria-hidden="true" />

        {(webglUnavailable || modelLoadError) && (
          <div className="sim-webgl-fallback" role="status">
            {webglUnavailable
              ? '3D WebGL renderer unavailable in this browser context. Telemetry and evidence workflows remain active.'
              : '3D drone model asset could not load. Flight progression and evidence workflows remain active.'}
          </div>
        )}

        {/* Top overlays */}
        <div className="sim-overlay-top">
          <div className="sim-overlay-left">
            <div className="sim-view-row">
              <span className="sim-view-label">Digital twin simulation</span>
              {scenarioLabel && <span className="sim-scenario-chip">{scenarioLabel}</span>}
            </div>
            <span className="sim-phase-label">{phaseLabel}</span>
          </div>
          <span className="sim-state-badge" data-state={badgeState}>
            <i className="sim-state-dot" />
            {statusBadge}
          </span>
        </div>

        {/* Bottom inline telemetry bar */}
        <div className="sim-overlay-bottom">
          <div className="sim-stat">
            <span className="sim-stat-label">Route</span>
            <span className="sim-stat-value mono">Pad A → Pad B → Pad A</span>
          </div>
          <div className="sim-stat">
            <span className="sim-stat-label">Elapsed</span>
            <span className="sim-stat-value mono">
              {(elapsedMs / 1000).toFixed(1)}s / {(FLIGHT_DURATION / 1000).toFixed(0)}.0s
            </span>
          </div>
          <div className="sim-stat">
            <span className="sim-stat-label">Parcel</span>
            <span className="sim-stat-value">{parcelReleased ? 'Released at Pad B' : 'Secured in bay'}</span>
          </div>
        </div>
      </div>

      {/* Connected Mission Progression Track */}
      <figcaption className="progression-strip">
        <div className="mission-progress-bar" aria-hidden="true">
          <div className="mission-progress-fill" style={{ transform: `scaleX(${progress})` }} />
        </div>
        <ol className="phase-track" aria-label="Mission flight progression">
          {flightStages.map((stage, idx) => {
            let state = 'pending';
            if (idx === 5) {
              if (hasError) state = 'error';
              else if (sealed) state = 'done';
              else if (landed && processing) state = 'active';
            } else if (sealed || landed) {
              state = 'done';
            } else if (run > 0) {
              state = idx < stageIndex ? 'done' : idx === stageIndex ? 'active' : 'pending';
            } else if (idx === 0) {
              state = 'done';
            }

            const linkDone =
              idx < 4
                ? sealed || landed || (run > 0 && idx < stageIndex)
                : idx === 4
                  ? sealed || (landed && processing)
                  : false;

            return (
              <li key={stage.id} className="phase-node" data-state={state} data-link-done={linkDone}>
                <span className="phase-track-head">
                  <span className="phase-dot" aria-hidden="true" />
                  {idx < flightStages.length - 1 && (
                    <span className="phase-connector" aria-hidden="true" />
                  )}
                </span>
                <span className="phase-name">{stage.label}</span>
              </li>
            );
          })}
        </ol>
      </figcaption>
    </figure>
  );
}
