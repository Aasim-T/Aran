'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord,
  encryptFlight,
  evaluateEvidence,
  flightDocument,
  outcomes,
  reasons,
  sha256,
  verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';
import AranLogo from './AranLogo';
import FlightScene, { FLIGHT_DURATION } from './FlightScene';
import CameraEvidence from './CameraEvidence';
import FlightRecorder from './FlightRecorder';
import VerificationPanel from './VerificationPanel';

const scenarios = {
  clear: {
    code: '01',
    label: 'Clear drop zone',
    description: 'Pad approach clear of people during parcel release.',
    image: 'clear',
    expectation: 'Expected: No breach',
  },
  occupied: {
    code: '02',
    label: 'Person in drop zone',
    description: 'Worker remains inside Pad B perimeter when parcel releases.',
    image: 'occupied',
    expectation: 'Expected: Rule breach',
  },
  missing: {
    code: '03',
    label: 'Missing observer report',
    description: 'Person in drop zone while external observer report is absent.',
    image: 'occupied',
    expectation: 'Expected: Human review',
  },
};

function getActivePhaseLabel(elapsedMs, landed, busy) {
  if (!busy && !landed) return 'Standby on Pad A';
  if (landed) return 'Landed at Pad A';
  const progress = Math.min(1, elapsedMs / FLIGHT_DURATION);
  if (progress >= 0.84) return 'Final descent & landing on Pad A';
  if (progress >= 0.66) return 'Return transit (Pad B → Pad A)';
  if (progress >= 0.38) return 'Pad B approach & parcel release';
  if (progress >= 0.18) return 'Outbound transit (Pad A → Pad B)';
  return 'Takeoff ascent from Pad A';
}

const monolithFlightSteps = [
  { id: 'takeoff', label: 'Takeoff' },
  { id: 'outbound', label: 'Outbound' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'return', label: 'Return' },
  { id: 'landing', label: 'Landing' },
];

function getMonolithStepIndex(elapsedMs, landed) {
  if (landed) return 5;
  const progress = Math.min(1, elapsedMs / FLIGHT_DURATION);
  if (progress >= 0.84) return 4;
  if (progress >= 0.66) return 3;
  if (progress >= 0.38) return 2;
  if (progress >= 0.18) return 1;
  return 0;
}

function getMonolithRailProgress(elapsedMs, landed) {
  if (landed) return 1;
  const p = Math.max(0, Math.min(1, elapsedMs / FLIGHT_DURATION));
  if (p >= 0.84) return 1;
  if (p >= 0.66) return 0.75 + 0.25 * ((p - 0.66) / 0.18);
  if (p >= 0.38) return 0.5 + 0.25 * ((p - 0.38) / 0.28);
  if (p >= 0.18) return 0.25 + 0.25 * ((p - 0.18) / 0.2);
  return 0.25 * (p / 0.18);
}

const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
};

const tabs = [
  { id: 'mission', label: 'Mission Control' },
  { id: 'recorder', label: 'Flight Recorder' },
  { id: 'verify', label: 'Verification' },
];

function OutcomeIcon({ outcome, hasError }) {
  if (hasError || outcome === 1) {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6.5 6.5L11.5 11.5M11.5 6.5L6.5 11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (outcome === 2) {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="1.5" />
        <path d="M5.8 9.2L8 11.4L12.4 6.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (outcome === 3) {
    return (
      <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path d="M9 2.5L16 14.5H2L9 2.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M9 7V10.5M9 12.6V13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" />
      <circle cx="9" cy="9" r="2" fill="currentColor" />
    </svg>
  );
}

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function localFlight(scenarioKey, onStage) {
  const scenario = scenarios[scenarioKey] || scenarios.clear;
  onStage?.('sealing');
  const recorder = Wallet.createRandom();
  const flightId = hexlify(randomBytes(32));
  const records = [];
  await addRecord(records, recorder, flightId, 'Flight started', scenario.label);
  await addRecord(records, recorder, flightId, 'Drop intended', true);
  const image = await fetch(`/blackbox/${scenario.image}.png`);
  if (!image.ok) throw new Error('The simulated camera frame could not load.');
  const bytes = new Uint8Array(await image.arrayBuffer());
  const frame = await sha256(bytes);
  await addRecord(records, recorder, flightId, 'Camera captured', frame);
  const checkpoint = records.at(-1).hash;
  await addRecord(records, recorder, flightId, 'Actuator observed', true);
  const head = await addRecord(records, recorder, flightId, 'Flight closed', true);
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, bytes, records));
  onStage?.('inferring');
  const inference = await fetch('/api/blackbox/infer', {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: bytes,
  });
  const vision = await inference.json();
  if (!inference.ok) throw new Error(vision.error);
  if (vision.frame !== frame) throw new Error('Vision used a different frame.');
  onStage?.('evaluating');
  const witness = scenarioKey === 'missing' ? null : { frame, bundle: encrypted.packetHash, released: true };
  const anchor = {
    flightId,
    recorder: recorder.address,
    frame,
    head,
    bundle: encrypted.packetHash,
    checkpoints: [
      { count: 3, previous: ZeroHash, head: checkpoint },
      { count: records.length, previous: checkpoint, head },
    ],
  };
  const [outcome, reason] = evaluateEvidence({ ...anchor, witness, vision });
  return { ...encrypted, anchor, witness, vision, outcome, reason, records, links: [], scenarioKey };
}

const cameraPerspectives = [
  { id: 'overview', label: 'Overview', ariaLabel: 'Overview camera: full operational route' },
  { id: 'tracking', label: 'Tracking', ariaLabel: 'Tracking camera: follow aircraft' },
  { id: 'topdown', label: 'Top-down', ariaLabel: 'Top-down camera: corridor plan view' },
  { id: 'delivery', label: 'Delivery', ariaLabel: 'Delivery Close-up camera: inspect Pad B drop zone' },
];

export default function DroneConsole() {
  const [activeTab, setActiveTab] = useState('mission');
  const [scenario, setScenario] = useState('clear');
  const [flight, setFlight] = useState(null);
  const [imported, setImported] = useState(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [operation, setOperation] = useState('record');
  const [busy, setBusy] = useState(false);
  const [frameUrl, setFrameUrl] = useState('');
  const [flightRun, setFlightRun] = useState(0);
  const [landed, setLanded] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [processingStage, setProcessingStage] = useState('idle');
  const [showConfig, setShowConfig] = useState(false);
  const [keyCopyState, setKeyCopyState] = useState('idle');
  const [tamperState, setTamperState] = useState({
    status: 'pending',
    title: 'Awaiting flight record',
    detail: 'Launch a simulated mission to seal an encrypted packet and test one-byte tampering.',
  });

  const configHeadingRef = useRef(null);
  const outcomeHeadingRef = useRef(null);
  const monolithRef = useRef(null);
  const focusBtnRef = useRef(null);
  const navRef = useRef(null);
  const tabRefs = useRef({});
  const lastMeasuredTabRef = useRef(activeTab);
  const [navPill, setNavPill] = useState({ left: 0, width: 0, ready: false, animate: false });
  const [focusMode, setFocusMode] = useState(false);
  const [cameraView, setCameraView] = useState('overview');
  const [isDesktopViewport, setIsDesktopViewport] = useState(true);

  const result = imported ?? flight;
  const recordCount = result?.records?.length ?? 0;

  const measureNavPill = useCallback(shouldAnimate => {
    const navEl = navRef.current;
    const activeEl = tabRefs.current[activeTab];
    if (!navEl || !activeEl) return;
    const navRect = navEl.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const nextLeft = activeRect.left - navRect.left - navEl.clientLeft;
    const nextWidth = activeRect.width;
    if (nextWidth <= 0) return;
    setNavPill(prev => ({
      left: nextLeft,
      width: nextWidth,
      ready: true,
      animate: prev.ready && shouldAnimate,
    }));
  }, [activeTab]);

  useLayoutEffect(() => {
    const tabChanged = lastMeasuredTabRef.current !== activeTab;
    lastMeasuredTabRef.current = activeTab;
    measureNavPill(tabChanged);
  }, [activeTab, recordCount, measureNavPill]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return undefined;
    const ro = new ResizeObserver(() => measureNavPill(false));
    ro.observe(navEl);
    for (const tabEl of Object.values(tabRefs.current)) {
      if (tabEl) ro.observe(tabEl);
    }
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled) measureNavPill(false);
    });
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [measureNavPill]);
  const showFrame = landed || Boolean(imported);
  const activeScenario = scenarios[scenario];
  const detections = Array.isArray(result?.vision?.detections) ? result.vision.detections : [];
  const inZoneCount = detections.filter(d => d.inZone).length;
  const sealStateText = imported
    ? 'On-chain verified'
    : tamperState.status === 'tampered'
      ? 'Tampering detected'
      : flight
        ? 'Sealed locally'
        : 'Pending';

  const hasRecordError = operation === 'record' && Boolean(error) && !busy;
  const railPhase =
    busy && operation === 'record' && !landed
      ? 'FLIGHT_ACTIVE'
      : busy && operation === 'record' && landed && !result
        ? 'EVIDENCE_PROCESSING'
        : result && !busy && !showConfig
          ? 'RESULT_AVAILABLE'
          : hasRecordError && !showConfig
            ? 'ERROR'
            : 'READY';

  useEffect(() => {
    const syncFromHash = () => {
      const hash = window.location.hash.replace('#', '');
      if (hash === 'timeline' || hash === 'recorder') setActiveTab('recorder');
      else if (hash === 'verify' || hash === 'verification') setActiveTab('verify');
      else if (hash === 'mission') setActiveTab('mission');
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 961px)');
    const syncViewport = () => setIsDesktopViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setFocusMode(wasFocused => {
          if (wasFocused) requestAnimationFrame(() => focusBtnRef.current?.focus());
          return false;
        });
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  useEffect(() => {
    if (!focusMode) return undefined;
    const onKeyDown = event => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('dialog.camera-lightbox[open]')) return;
      event.preventDefault();
      setFocusMode(false);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      requestAnimationFrame(() => focusBtnRef.current?.focus());
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusMode]);

  async function toggleFocusMode() {
    if (!focusMode) {
      setFocusMode(true);
      try {
        if (document.fullscreenEnabled && monolithRef.current?.requestFullscreen) {
          await monolithRef.current.requestFullscreen();
        }
      } catch {
        // CSS expanded Focus Mode fallback stays active smoothly when fullscreen is denied or unsupported
      }
    } else {
      setFocusMode(false);
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore fullscreen exit errors
      }
      requestAnimationFrame(() => focusBtnRef.current?.focus());
    }
  }

  function handleCameraKeyDown(event, index) {
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % cameraPerspectives.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + cameraPerspectives.length) % cameraPerspectives.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = cameraPerspectives.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextCam = cameraPerspectives[nextIndex];
    setCameraView(nextCam.id);
    const bar = event.currentTarget.parentElement;
    bar?.querySelectorAll('button')?.[nextIndex]?.focus();
  }

  const switchTab = useCallback(tabId => {
    setActiveTab(tabId);
    if (typeof window !== 'undefined') {
      const nextHash = tabId === 'mission' ? '#mission' : tabId === 'recorder' ? '#recorder' : '#verify';
      window.history.replaceState(null, '', nextHash);
    }
  }, []);

  const handleGoToMission = useCallback(() => switchTab('mission'), [switchTab]);
  const handleOpenRecorder = useCallback(() => switchTab('recorder'), [switchTab]);
  const handleGoToVerify = useCallback(() => switchTab('verify'), [switchTab]);

  const handleDownloadPacket = useCallback(() => {
    if (flight) download('flight.aran', new Blob([flight.packet], { type: 'application/json' }));
  }, [flight]);

  function handleTabKeyDown(event, index) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextTab = tabs[(index + delta + tabs.length) % tabs.length];
    switchTab(nextTab.id);
    document.getElementById(`tab-${nextTab.id}`)?.focus();
  }

  function handleScenarioChange(nextScenario) {
    if (busy) return;
    setScenario(nextScenario);
  }

  function handleOpenConfigure() {
    setShowConfig(true);
    requestAnimationFrame(() => configHeadingRef.current?.focus({ preventScroll: true }));
  }

  async function copyLocalKey() {
    if (!flight?.key) return;
    try {
      await navigator.clipboard.writeText(flight.key);
      setKeyCopyState('copied');
      setTimeout(() => setKeyCopyState('idle'), 1800);
    } catch {
      setKeyCopyState('failed');
      setTimeout(() => setKeyCopyState('idle'), 2200);
    }
  }

  async function run() {
    setOperation('record');
    setBusy(true);
    setError('');
    setFlight(null);
    setShowConfig(false);
    setCopiedKey(false);
    setProcessingStage('idle');
    setStatus('Running simulated delivery mission…');
    setLanded(false);
    setElapsedMs(0);
    setFlightRun(previous => previous + 1);
    setImported(null);
    if (frameUrl) URL.revokeObjectURL(frameUrl);
    setFrameUrl('');
    setTamperState({
      status: 'pending',
      title: 'Recording telemetry…',
      detail: 'Flight events are being sequenced and sealed.',
    });

    let ticker = null;
    try {
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduced) {
        const started = performance.now();
        ticker = setInterval(() => {
          setElapsedMs(Math.min(FLIGHT_DURATION, performance.now() - started));
        }, 150);
        await new Promise(resolve => setTimeout(resolve, FLIGHT_DURATION));
      }
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      setElapsedMs(FLIGHT_DURATION);
      setLanded(true);
      setProcessingStage('sealing');
      setStatus('Drone returned to Pad A. Preparing local flight record and vision check…');
      const created = await localFlight(scenario, stage => setProcessingStage(stage));
      setProcessingStage('verifying');
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setProcessingStage('idle');
      setStatus('Local evidence and signatures verified against simulator checkpoint.');
      setTamperState({
        status: 'confirmed',
        title: 'Integrity confirmed',
        detail: 'SHA-256 seal, AES-256-GCM decryption, and all 5 ECDSA signatures verified locally.',
      });
      requestAnimationFrame(() => outcomeHeadingRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      setFlight(null);
      setStatus('');
      setProcessingStage('idle');
      setError(err.message);
      setTamperState({
        status: 'error',
        title: 'Verification failed',
        detail: err.message,
      });
    } finally {
      if (ticker) clearInterval(ticker);
      setBusy(false);
    }
  }

  const checkTamper = useCallback(async () => {
    if (!flight) return;
    setOperation('record');
    setError('');
    setStatus('');
    const changed = flight.packet.slice();
    changed[changed.length - 10] ^= 1;
    try {
      await verifyPacket(changed, flight.key, flight.anchor);
      setError('Tampered evidence unexpectedly passed verification.');
    } catch (err) {
      const message = `Tamper detected. ${err.message}.`;
      setStatus(message);
      setTamperState({
        status: 'tampered',
        title: 'Tampering detected',
        detail: `Modifying 1 byte in the encrypted flight record invalidated the bundle: ${err.message}.`,
      });
    }
  }, [flight]);

  const verifyImport = useCallback(async event => {
    event.preventDefault();
    setOperation('verify');
    setError('');
    const data = new FormData(event.currentTarget);
    try {
      for (const name of ['packet', 'proof', 'deployment']) {
        const file = data.get(name);
        if (!(file instanceof File) || file.size === 0 || file.size > 5_000_000) {
          throw new Error(`Choose a valid ${name} file under 5 MB.`);
        }
      }
      const keyInput = data.get('decryptionKey');
      const trimmedKey = (typeof keyInput === 'string' ? keyInput : key).trim();
      if (!trimmedKey) {
        throw new Error('Enter the decryption key.');
      }
      setBusy(true);
      setFlight(null);
      setStatus('Reading testnet receipts and checking evidence…');
      setImported(null);
      setFrameUrl(prevUrl => {
        if (prevUrl) URL.revokeObjectURL(prevUrl);
        return '';
      });
      const packet = new Uint8Array(await data.get('packet').arrayBuffer());
      const proof = JSON.parse(await data.get('proof').text());
      const deployment = JSON.parse(await data.get('deployment').text());
      const checked = await verifyPublishedFlight(packet, trimmedKey, proof, deployment, {
        base: process.env.NEXT_PUBLIC_BASE_RPC_URL,
        unichain: process.env.NEXT_PUBLIC_UNICHAIN_RPC_URL,
        lasna: process.env.NEXT_PUBLIC_LASNA_RPC_URL,
      });
      setImported(checked);
      setFrameUrl(URL.createObjectURL(new Blob([checked.frame], { type: 'image/png' })));
      setStatus('Evidence and verdict verified against the configured testnet contracts.');
      setTamperState({
        status: 'confirmed',
        title: 'On-chain bundle verified',
        detail: 'Ciphertext digest, signatures, checkpoints, and Reactive verdict matched testnet receipts.',
      });
    } catch (err) {
      setStatus('');
      setError(err.shortMessage || err.message);
    } finally {
      setBusy(false);
    }
  }, [key]);

  const activePhaseLabel = getActivePhaseLabel(elapsedMs, landed, busy);
  const activeStepIndex = getMonolithStepIndex(elapsedMs, landed);
  const railProgress = getMonolithRailProgress(elapsedMs, landed);
  const parcelReleasedLive = landed || (flightRun > 0 && elapsedMs >= FLIGHT_DURATION * 0.5);
  const activeDestination = parcelReleasedLive ? 'Pad A (Return)' : 'Pad B (Drop zone)';

  const monolithStateTitle =
    railPhase === 'FLIGHT_ACTIVE'
      ? 'IN FLIGHT'
      : railPhase === 'EVIDENCE_PROCESSING'
        ? 'PROCESSING'
        : railPhase === 'RESULT_AVAILABLE' || railPhase === 'ERROR'
          ? 'EVALUATED'
          : 'READY';

  const monolithStateDesc =
    railPhase === 'FLIGHT_ACTIVE'
      ? activePhaseLabel
      : railPhase === 'EVIDENCE_PROCESSING'
        ? 'Simulation completed at Pad A. Sealing events and evaluating approach evidence.'
        : railPhase === 'RESULT_AVAILABLE'
          ? imported
            ? 'Published cross-chain flight bundle verified against configured testnets.'
            : 'Flight completed — local browser safety-rule evaluation available.'
          : railPhase === 'ERROR'
            ? 'Flight completed — evidence evaluation unavailable.'
            : 'Prepare delivery parameters, inspect Pad A staging, and launch flight operations.';

  const sceneInsetRight = !isDesktopViewport
    ? 0
    : railPhase === 'FLIGHT_ACTIVE'
      ? 40
      : railPhase === 'RESULT_AVAILABLE' || railPhase === 'ERROR'
        ? 392
        : 388;
  const sceneInsetTop = isDesktopViewport ? 132 : 84;
  const sceneInsetBottom = !isDesktopViewport
    ? 54
    : railPhase === 'READY'
      ? 28
      : 96;

  const processingSteps = [
    { id: 'completed', label: 'Flight completed at Pad A', state: 'done' },
    {
      id: 'sealing',
      label: 'Sign 5 flight events & encrypt record',
      state: processingStage === 'sealing' ? 'active' : 'done',
    },
    {
      id: 'inferring',
      label: 'Camera inference (EfficientDet-Lite0)',
      state:
        processingStage === 'inferring'
          ? 'active'
          : processingStage === 'evaluating' || processingStage === 'verifying'
            ? 'done'
            : 'pending',
    },
    {
      id: 'evaluating',
      label: 'Local rule evaluation & seal check',
      state:
        processingStage === 'evaluating' || processingStage === 'verifying'
          ? 'active'
          : 'pending',
    },
  ];

  const contextLabel =
    railPhase === 'FLIGHT_ACTIVE'
      ? 'Mission in flight'
      : railPhase === 'EVIDENCE_PROCESSING'
        ? 'Processing evidence'
        : busy && operation === 'verify'
          ? 'Verifying receipts'
          : imported
            ? 'Testnet proof verified'
            : flight
              ? 'Local simulation sealed'
              : 'Simulator standby';

  const contextDotState =
    railPhase === 'FLIGHT_ACTIVE' || railPhase === 'EVIDENCE_PROCESSING' || (busy && operation === 'verify')
      ? 'running'
      : imported
        ? 'onchain'
        : flight
          ? 'local'
          : hasRecordError
            ? 'error'
            : 'idle';

  return (
    <div className="aran-shell">
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>

      <header className="mast">
        <div className="mast-inner">
          <div className="mast-left">
            <a
              href="#mission"
              className="brand"
              onClick={event => {
                event.preventDefault();
                switchTab('mission');
              }}
            >
              <AranLogo size={26} />
              <span className="brand-wordmark">ARAN</span>
            </a>
          </div>

          <nav
            ref={navRef}
            className="workspace-nav"
            aria-label="Operational workspaces"
            role="tablist"
            data-pill-ready={navPill.ready}
          >
            <span
              className="nav-active-pill"
              aria-hidden="true"
              data-animate={navPill.animate}
              style={
                navPill.ready
                  ? {
                      width: `${navPill.width}px`,
                      transform: `translate3d(${navPill.left}px, 0, 0)`,
                    }
                  : undefined
              }
            />
            {tabs.map((tab, index) => (
              <button
                key={tab.id}
                ref={el => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                className="nav-tab"
                onClick={() => switchTab(tab.id)}
                onKeyDown={event => handleTabKeyDown(event, index)}
              >
                <span className="nav-tab-label" data-text={tab.label}>
                  {tab.label}
                </span>
                {tab.id === 'recorder' && result && (
                  <span className="tab-count mono">{result.records.length}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="mast-right" aria-live="polite">
            <span className="context-dot" data-state={contextDotState} />
            <span className="context-text">{contextLabel}</span>
          </div>
        </div>
      </header>

      <main id="main-workspace" className="workspace" data-active-tab={activeTab}>
        {busy && activeTab !== 'mission' && (
          <div className="active-flight-banner" role="status">
            <span>
              {railPhase === 'EVIDENCE_PROCESSING'
                ? 'Flight completed at Pad A — processing camera evidence and local seal.'
                : `Simulated mission in progress (${(elapsedMs / 1000).toFixed(1)}s / ${(FLIGHT_DURATION / 1000).toFixed(0)}s) — state preserved.`}
            </span>
            <button type="button" className="link-btn" onClick={() => switchTab('mission')}>
              Return to Mission Control
            </button>
          </div>
        )}

        <div
          id="panel-mission"
          role="tabpanel"
          aria-labelledby="tab-mission"
          inert={activeTab !== 'mission'}
          className={`workspace-panel ${activeTab === 'mission' ? 'is-active' : 'is-offscreen'}`}
        >
          <section
            ref={monolithRef}
            className="monolith-workspace"
            data-phase={railPhase}
            data-focus-mode={focusMode}
            aria-label="Mission Control Flight Operations"
          >
            <div className="monolith-stage">
              <FlightScene
                variant="monolith"
                cameraMode={cameraView}
                run={flightRun}
                landed={landed}
                sealed={Boolean(result) && !busy}
                processing={railPhase === 'EVIDENCE_PROCESSING'}
                hasError={hasRecordError}
                elapsedMs={elapsedMs}
                insetRight={sceneInsetRight}
                insetTop={sceneInsetTop}
                insetBottom={sceneInsetBottom}
                scenarioLabel={
                  busy || !result
                    ? activeScenario.label
                    : imported
                      ? 'Published bundle'
                      : (scenarios[result.scenarioKey]?.label || activeScenario.label)
                }
              />

              {/* Upper-Left Signature State Typography */}
              <div className="monolith-title-hud">
                <p className="monolith-eyebrow">AUTONOMOUS FLIGHT OPERATIONS</p>
                <h1 className="monolith-state-heading">{monolithStateTitle}</h1>
                <p className="monolith-state-desc">{monolithStateDesc}</p>
              </div>

              {/* Manual Camera Perspective Selector */}
              <div className="monolith-camera-bar" role="group" aria-label="Camera perspective">
                {cameraPerspectives.map((cam, index) => (
                  <button
                    key={cam.id}
                    type="button"
                    className="monolith-camera-btn"
                    aria-pressed={cameraView === cam.id}
                    aria-label={cam.ariaLabel}
                    title={cam.ariaLabel}
                    onClick={() => setCameraView(cam.id)}
                    onKeyDown={event => handleCameraKeyDown(event, index)}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>

              {/* Persistent Top-Right Focus Mode Toggle */}
              <button
                ref={focusBtnRef}
                type="button"
                className="monolith-focus-btn"
                onClick={toggleFocusMode}
                aria-pressed={focusMode}
                aria-label={focusMode ? 'Exit focus mode' : 'Enter focus mode'}
                title={focusMode ? 'Exit Focus Mode (Esc)' : 'Enter Focus Mode'}
              >
                {focusMode ? (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M6 2.5V6H2.5M10 2.5V6H13.5M6 13.5V10H2.5M10 13.5V10H13.5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M2.5 6V2.5H6M13.5 6V2.5H10M2.5 10V13.5H6M13.5 10V13.5H10"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
                <span>{focusMode ? 'Exit focus' : 'Focus'}</span>
              </button>
            </div>

            {/* Contextual Floating Islands & Adaptive Bottom Instruments */}
            <aside
              className="monolith-hud mission-rail"
              data-phase={railPhase}
              aria-label="Contextual mission controls and instruments"
            >
              <span className="sr-only" aria-live="polite">
                {railPhase === 'READY'
                  ? 'Mission workspace ready for launch.'
                  : railPhase === 'FLIGHT_ACTIVE'
                    ? `Mission in flight: ${activePhaseLabel}.`
                    : railPhase === 'EVIDENCE_PROCESSING'
                      ? 'Flight complete at Pad A. Processing camera inference and local record seal.'
                      : railPhase === 'RESULT_AVAILABLE'
                        ? `Evaluation complete: ${outcomes[result.outcome]}.`
                        : `Evaluation unavailable: ${error}`}
              </span>

              {railPhase === 'READY' && (
                <div className="monolith-phase-group" key="monolith-ready">
                  <section className="monolith-island flight-manifest" aria-labelledby="manifest-heading">
                    <header className="manifest-header">
                      <div className="manifest-header-top">
                        <p className="manifest-eyebrow">MISSION PREPARATION</p>
                        <span className="manifest-count mono">3 profiles</span>
                      </div>
                      <h2 id="manifest-heading" ref={configHeadingRef} tabIndex={-1} className="manifest-title">
                        Flight Manifest
                      </h2>
                      <p className="manifest-instruction">
                        Select one test profile to arm autonomous flight execution.
                      </p>
                    </header>

                    <div className="manifest-section">
                      <fieldset className="scenario-fieldset" disabled={busy}>
                        <legend className="sr-only">Delivery test profile</legend>
                        <div className="cartridge-list">
                          {Object.entries(scenarios).map(([value, detail]) => {
                            const selected = scenario === value;
                            return (
                              <label
                                key={value}
                                className="cartridge-row"
                                data-selected={selected}
                              >
                                <input
                                  type="radio"
                                  name="delivery-scenario"
                                  value={value}
                                  checked={selected}
                                  onChange={() => handleScenarioChange(value)}
                                />
                                <span className="cartridge-code mono">{detail.code}</span>
                                <span className="cartridge-body">
                                  <span className="cartridge-title">{detail.label}</span>
                                  <span className="cartridge-desc">{detail.description}</span>
                                </span>
                                <span className="cartridge-indicator" aria-hidden="true" />
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    </div>

                    <div className="manifest-section manifest-route-block" aria-label="Mission route schematic">
                      <div className="manifest-subrow">
                        <span className="manifest-sublabel">Mission route</span>
                        <span className="manifest-route-code mono">Pad A → Pad B → Pad A</span>
                      </div>
                      <ol className="route-schematic">
                        <li className="route-node">
                          <span className="route-track-row">
                            <span className="route-dot" aria-hidden="true" />
                            <span className="route-line" aria-hidden="true" />
                          </span>
                          <span className="route-stage">Departure</span>
                          <span className="route-pad mono">Pad A</span>
                        </li>
                        <li className="route-node">
                          <span className="route-track-row">
                            <span className="route-dot" aria-hidden="true" />
                            <span className="route-line" aria-hidden="true" />
                          </span>
                          <span className="route-stage">Delivery</span>
                          <span className="route-pad mono">Pad B</span>
                        </li>
                        <li className="route-node">
                          <span className="route-track-row">
                            <span className="route-dot" aria-hidden="true" />
                          </span>
                          <span className="route-stage">Return</span>
                          <span className="route-pad mono">Pad A</span>
                        </li>
                      </ol>
                    </div>

                    <div className="manifest-section manifest-profile-block">
                      <dl className="manifest-specs" aria-label="Planned flight profile">
                        <div>
                          <dt>Planned duration</dt>
                          <dd className="mono">{(FLIGHT_DURATION / 1000).toFixed(1)}s</dd>
                        </div>
                        <div>
                          <dt>Execution</dt>
                          <dd>Autonomous sim</dd>
                        </div>
                      </dl>
                    </div>

                    <div className="manifest-footer">
                      <button
                        className="launch-btn btn-primary manifest-launch-btn"
                        type="button"
                        onClick={run}
                        disabled={busy}
                      >
                        <span className="launch-profile-code mono">{activeScenario.code}</span>
                        <span className="launch-label">Initiate flight</span>
                        <svg
                          className="launch-arrow"
                          width="16"
                          height="16"
                          viewBox="0 0 16 16"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path
                            d="M3.5 8H12.5M9 4.5L12.5 8L9 11.5"
                            stroke="currentColor"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>

                      {(result || hasRecordError) && (
                        <div className="monolith-return-bar">
                          {result && (
                            <span className="retention-note">Previous record retained in Flight Recorder.</span>
                          )}
                          <button
                            type="button"
                            className="btn-tertiary-sm full-w"
                            onClick={() => setShowConfig(false)}
                          >
                            Back to latest result
                          </button>
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              )}

              {railPhase === 'FLIGHT_ACTIVE' && (
                <div className="monolith-phase-group" key="monolith-flight">
                  <section className="monolith-island telemetry-island" aria-label="Live flight instruments">
                    <div className="telemetry-primary">
                      <span className="meta-label">Elapsed / Planned</span>
                      <div className="telemetry-hero mono">
                        {(elapsedMs / 1000).toFixed(1)}s
                        <span> / {(FLIGHT_DURATION / 1000).toFixed(0)}.0s</span>
                      </div>
                    </div>

                    <dl className="telemetry-meta-list">
                      <div>
                        <dt>Cargo</dt>
                        <dd data-released={parcelReleasedLive}>
                          {parcelReleasedLive ? 'Released at Pad B' : 'Secured in bay'}
                        </dd>
                      </div>
                      <div>
                        <dt>Destination</dt>
                        <dd>{activeDestination}</dd>
                      </div>
                      <div>
                        <dt>Expectation</dt>
                        <dd className="mono">{activeScenario.expectation.replace('Expected: ', '')}</dd>
                      </div>
                    </dl>
                  </section>

                  <div className="monolith-bottom-bar progression-bar">
                    <div className="monolith-timeline-inner">
                      <div className="monolith-timeline-rail" aria-hidden="true">
                        <div
                          className="monolith-timeline-fill"
                          style={{ transform: `scaleX(${railProgress})` }}
                        />
                      </div>
                      <ol className="monolith-flight-track" aria-label="Mission flight progression">
                        {monolithFlightSteps.map((step, idx) => {
                          const stepState =
                            idx < activeStepIndex ? 'done' : idx === activeStepIndex ? 'active' : 'pending';
                          return (
                            <li
                              key={step.id}
                              className="phase-node"
                              data-state={stepState}
                            >
                              <span className="phase-track-head">
                                <span className="phase-dot" aria-hidden="true" />
                              </span>
                              <span className="phase-name">{step.label}</span>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  </div>
                </div>
              )}

              {railPhase === 'EVIDENCE_PROCESSING' && (
                <div className="monolith-phase-group" key="monolith-processing">
                  <section className="monolith-island processing-island" aria-labelledby="processing-heading">
                    <div className="module-header">
                      <h2 id="processing-heading">Evidence pipeline</h2>
                      <span className="module-tag processing-tag">Pad A landed</span>
                    </div>

                    <ol className="processing-checklist" aria-label="Evidence processing pipeline">
                      {processingSteps.map(step => (
                        <li key={step.id} data-step-state={step.state}>
                          <span className="step-dot" aria-hidden="true" />
                          <span>{step.label}</span>
                        </li>
                      ))}
                    </ol>

                    <p className="feedback-status" role="status">
                      {status || 'Processing camera evidence and local flight record…'}
                    </p>
                  </section>

                  <div className="monolith-bottom-bar bottom-compact">
                    <dl className="monolith-spec-strip" aria-label="Completed flight summary">
                      <div>
                        <dt>Flight completed</dt>
                        <dd className="mono">{(FLIGHT_DURATION / 1000).toFixed(1)}s</dd>
                      </div>
                      <div>
                        <dt>Aircraft</dt>
                        <dd>Landed at Pad A</dd>
                      </div>
                      <div>
                        <dt>Parcel</dt>
                        <dd>Released at Pad B</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}

              {railPhase === 'ERROR' && (
                <div className="monolith-phase-group" key="monolith-error">
                  <section className="monolith-island investigation-panel" aria-labelledby="error-heading">
                    <div className="investigation-section">
                      <div className="module-header">
                        <h2 id="error-heading">Local rule evaluation</h2>
                        <span className="provenance-chip" data-provenance="neutral">
                          Failed
                        </span>
                      </div>

                      <div className="verdict-card" data-error="true" role="alert">
                        <div className="verdict-title-row">
                          <span className="verdict-icon">
                            <OutcomeIcon outcome={null} hasError />
                          </span>
                          <h3>Evaluation unavailable</h3>
                        </div>
                        <p className="verdict-reason">{error}</p>
                        <p className="verdict-disclaimer">
                          Evidence processing did not complete. No safety-rule conclusion was drawn.
                        </p>
                      </div>
                    </div>

                    <div className="investigation-section">
                      <div className="postflight-secondary-row">
                        <button type="button" className="btn-primary" onClick={run}>
                          Retry mission
                        </button>
                        <button type="button" className="btn-secondary-sm" onClick={handleOpenConfigure}>
                          Change scenario
                        </button>
                      </div>
                    </div>
                  </section>

                  <div className="monolith-bottom-bar bottom-compact">
                    <dl className="monolith-spec-strip" aria-label="Completed flight summary">
                      <div>
                        <dt>Duration</dt>
                        <dd className="mono">{(FLIGHT_DURATION / 1000).toFixed(1)}s</dd>
                      </div>
                      <div>
                        <dt>Route</dt>
                        <dd className="mono">Pad A → Pad B → Pad A</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}

              {railPhase === 'RESULT_AVAILABLE' && result && (
                <div className="monolith-phase-group" key="monolith-evaluated">
                  <section className="monolith-island investigation-panel" aria-labelledby="verdict-heading">
                    {/* 1. Actual Rule Verdict & 2. Supporting Explanation */}
                    <div className="investigation-section">
                      <div className="module-header">
                        <h2 id="verdict-heading" ref={outcomeHeadingRef} tabIndex={-1}>
                          {imported ? 'Published verdict' : 'Local rule evaluation'}
                        </h2>
                        <span
                          className="provenance-chip"
                          data-provenance={imported ? 'onchain' : 'local'}
                        >
                          {imported ? 'On-chain verified' : 'Local simulation'}
                        </span>
                      </div>

                      <div className="verdict-card" data-outcome={result.outcome}>
                        <div className="verdict-title-row">
                          <span className="verdict-icon">
                            <OutcomeIcon outcome={result.outcome} hasError={false} />
                          </span>
                          <h3>{outcomes[result.outcome]}</h3>
                        </div>
                        <p className="verdict-reason">{reasons[result.reason]}</p>
                        <p className="verdict-followup">{followUp[result.outcome]}</p>
                        <p className="verdict-disclaimer">
                          {imported
                            ? 'Confirmed against Base Sepolia, Unichain Sepolia, and Reactive Lasna receipts.'
                            : 'Local browser evaluation only — not an on-chain Reactive verdict.'}
                        </p>
                      </div>
                    </div>

                    {/* 3. Relevant Evidence & Embedded Camera Viewer */}
                    <div className="investigation-section">
                      <dl className="mission-summary-grid" aria-label="Mission evidence summary">
                        <div>
                          <dt>Scenario</dt>
                          <dd>
                            {imported
                              ? 'Imported bundle'
                              : (scenarios[result.scenarioKey]?.label || activeScenario.label)}
                          </dd>
                        </div>
                        <div>
                          <dt>Signed events</dt>
                          <dd className="mono">{result.records.length}</dd>
                        </div>
                        <div>
                          <dt>Detections</dt>
                          <dd className="mono">
                            {result.vision ? `${inZoneCount} in zone (${detections.length})` : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt>Observer report</dt>
                          <dd>{result.witness?.released ? 'Release reported' : 'Missing'}</dd>
                        </div>
                        <div>
                          <dt>Parcel state</dt>
                          <dd>Released at Pad B</dd>
                        </div>
                        <div>
                          <dt>Record seal</dt>
                          <dd>{sealStateText}</dd>
                        </div>
                      </dl>

                      <CameraEvidence
                        showFrame={showFrame}
                        frameUrl={frameUrl}
                        fallbackImage={`/blackbox/${scenarios[result?.scenarioKey]?.image || activeScenario.image}.png`}
                        imported={Boolean(imported)}
                        busy={busy}
                        landed={landed}
                        result={result}
                        scenarioLabel={scenarios[result?.scenarioKey]?.label || activeScenario.label}
                      />
                    </div>

                    {/* 4. Record Integrity & 5. Actions */}
                    <div className="investigation-section">
                      {tamperState.status === 'tampered' && (
                        <div className="tamper-alert-inline" role="status">
                          <strong>{tamperState.title}</strong>
                          <span>{tamperState.detail}</span>
                        </div>
                      )}

                      {flight && !imported && (
                        <div className="rail-postflight">
                          <button
                            type="button"
                            className="btn-primary full-w"
                            onClick={() =>
                              download('flight.aran', new Blob([flight.packet], { type: 'application/json' }))
                            }
                          >
                            Download flight record
                          </button>
                          <div className="postflight-secondary-row">
                            <button
                              type="button"
                              className="btn-secondary-sm"
                              onClick={() => switchTab('recorder')}
                            >
                              Inspect timeline
                            </button>
                            <button
                              type="button"
                              className="btn-tertiary-sm"
                              onClick={checkTamper}
                              disabled={busy}
                            >
                              Test integrity
                            </button>
                          </div>
                          <details className="key-disclosure">
                            <summary>Local decryption key</summary>
                            <p className="key-note">
                              Sensitive 256-bit AES key. Share separately from the exported <code>flight.aran</code> record.
                            </p>
                            <div className="code-with-copy">
                              <code className="blackbox-key">{flight.key}</code>
                              <button
                                type="button"
                                className="copy-mini"
                                onClick={copyLocalKey}
                                aria-label="Copy local decryption key"
                              >
                                {keyCopyState === 'copied' ? 'Copied' : keyCopyState === 'failed' ? 'Copy failed' : 'Copy'}
                              </button>
                            </div>
                          </details>
                        </div>
                      )}

                      <div className="postflight-secondary-row">
                        <button type="button" className="btn-secondary-sm" onClick={run} disabled={busy}>
                          Launch again
                        </button>
                        <button
                          type="button"
                          className="btn-tertiary-sm"
                          onClick={handleOpenConfigure}
                        >
                          Change scenario
                        </button>
                      </div>
                    </div>
                  </section>

                  <div className="monolith-bottom-bar bottom-compact">
                    <dl className="monolith-spec-strip" aria-label="Completed flight summary">
                      <div>
                        <dt>Duration</dt>
                        <dd className="mono">{imported ? 'Imported' : `${(FLIGHT_DURATION / 1000).toFixed(1)}s`}</dd>
                      </div>
                      <div>
                        <dt>Route</dt>
                        <dd className="mono">Pad A → Pad B → Pad A</dd>
                      </div>
                      <div>
                        <dt>Parcel</dt>
                        <dd>Released at Pad B</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}
            </aside>
          </section>
        </div>

        <div
          id="panel-recorder"
          role="tabpanel"
          aria-labelledby="tab-recorder"
          inert={activeTab !== 'recorder'}
          className={`workspace-panel ${activeTab === 'recorder' ? 'is-active' : 'is-offscreen'}`}
        >
          <FlightRecorder
            result={result}
            flight={flight}
            imported={Boolean(imported)}
            tamperState={tamperState}
            busy={busy}
            scenarioLabel={
              result
                ? imported
                  ? 'Imported bundle'
                  : (scenarios[result.scenarioKey]?.label || '')
                : ''
            }
            durationMs={imported ? null : FLIGHT_DURATION}
            isPreviousRecord={Boolean(result && showConfig && !busy)}
            onCheckTamper={checkTamper}
            onDownloadPacket={handleDownloadPacket}
            onGoToMission={handleGoToMission}
            onGoToVerify={handleGoToVerify}
          />
        </div>

        <div
          id="panel-verify"
          role="tabpanel"
          aria-labelledby="tab-verify"
          inert={activeTab !== 'verify'}
          className={`workspace-panel ${activeTab === 'verify' ? 'is-active' : 'is-offscreen'}`}
        >
          <VerificationPanel
            keyValue={key}
            onKeyChange={setKey}
            busy={busy}
            operation={operation}
            status={status}
            error={error}
            imported={imported}
            onSubmit={verifyImport}
            onOpenRecorder={handleOpenRecorder}
          />
        </div>
      </main>
    </div>
  );
}
