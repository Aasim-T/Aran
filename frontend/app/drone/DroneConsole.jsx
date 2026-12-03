'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Wallet, ZeroHash, hexlify, randomBytes } from 'ethers';
import {
  addRecord,
  encryptFlight,
  flightDocument,
  outcomes,
  reasons,
  sha256,
  verifyPacket,
} from '../../lib/blackbox/evidence.mjs';
import { verifyPublishedFlight } from '../../lib/blackbox/chain.mjs';
import { releaseDisposition } from '../../lib/blackbox/release.mjs';
import { readOperatorWallet, releaseProofLinks, verifyLaunchProof } from '../../lib/blackbox/takeoff.mjs';
import {
  FLIGHT_DURATION,
  authorizationLabels,
  followUp,
  getActivePhaseLabel,
  getMonolithRailProgress,
  getMonolithStepIndex,
  isParcelReleased,
  monolithFlightSteps,
  resolveRailPhase,
  scenarios,
} from '../../lib/blackbox/mission-state.mjs';
import AranLogo from './AranLogo';
import FlightScene from './FlightScene';
import CameraEvidence from './CameraEvidence';
import FlightRecorder from './FlightRecorder';
import VerificationPanel from './VerificationPanel';

const scenarioTitles = {
  clear: 'Drop zone clear',
  occupied: 'Someone inside the drop zone',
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

async function sealAuthorizedFlight({
  flightId,
  frame,
  frameBytes,
  authorization,
  links,
  scenarioKey,
  wait,
  checkWallet,
  onDisposition,
}) {
  const recorder = Wallet.createRandom();
  const records = [];
  const sign = (kind, value) => addRecord(records, recorder, flightId, kind, value, Date.now(), 'aran-release-v2');
  await sign('Flight started', 'Simulated parcel delivery');
  await wait();
  await sign('Camera captured', frame);
  await sign('Drop intended', flightId);
  let walletPresent;
  try {
    await checkWallet();
    walletPresent = true;
  } catch {
    walletPresent = false;
  }
  const decision = releaseDisposition(
    walletPresent ? authorization : { status: 'unavailable' },
    Math.floor(Date.now() / 1000),
  );
  onDisposition(decision);
  await sign('Vision reported', authorization.vision);
  await sign('Release authorization', {
    requestId: flightId,
    status: decision.status,
    expiresAt: authorization.expiresAt,
    links,
  });
  await sign('Actuator observed', decision);
  await wait();
  await sign('Flight closed', true);
  const head = records.at(-1).hash;
  const encrypted = await encryptFlight(flightDocument(flightId, recorder.address, frameBytes, records));
  const anchor = {
    flightId,
    recorder: recorder.address,
    frame,
    head,
    bundle: encrypted.packetHash,
    checkpoints: [{ count: records.length, previous: ZeroHash, head }],
  };
  return { ...encrypted, anchor, vision: authorization.vision, decision, records, links, scenarioKey };
}

const cameraPerspectives = [
  { id: 'overview', label: 'Overview', ariaLabel: 'Overview camera: full operational route' },
  { id: 'tracking', label: 'Tracking', ariaLabel: 'Tracking camera: follow aircraft' },
  { id: 'topdown', label: 'Top-down', ariaLabel: 'Top-down camera: corridor plan view' },
  { id: 'delivery', label: 'Delivery', ariaLabel: 'Delivery Close-up camera: inspect Pad B drop zone' },
];

export default function DroneConsole() {
  const [activeTab, setActiveTab] = useState('mission');
  const recordedScenario = useRef('');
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
  const [gated, setGated] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [decision, setDecision] = useState(null);
  const [operator, setOperator] = useState('');
  const [walletMessage, setWalletMessage] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [proofLinks, setProofLinks] = useState([]);
  const [showConfig, setShowConfig] = useState(false);
  const [keyCopyState, setKeyCopyState] = useState('idle');
  const [tamperState, setTamperState] = useState({
    status: 'pending',
    title: 'Awaiting flight record',
    detail: 'Launch a mission to seal an encrypted packet and test one-byte tampering.',
  });

  const walletEpoch = useRef(0);
  const inProgress = useRef(false);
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

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider?.on) return undefined;
    const reset = () => {
      walletEpoch.current += 1;
      setOperator('');
      setWalletMessage('Wallet or network changed. Reconnect on Base Sepolia.');
    };
    const events = ['accountsChanged', 'chainChanged', 'disconnect'];
    events.forEach(event => provider.on(event, reset));
    return () => events.forEach(event => provider.removeListener?.(event, reset));
  }, []);

  async function connectWallet() {
    setConnecting(true);
    setWalletMessage('');
    setOperator('');
    try {
      const provider = window.ethereum;
      if (!provider?.request) throw new Error('Open Aran in a browser with an Ethereum wallet.');
      await provider.request({ method: 'eth_requestAccounts' });
      const epoch = walletEpoch.current;
      const address = await readOperatorWallet(provider);
      if (epoch !== walletEpoch.current) throw new Error('Wallet changed. Reconnect on Base Sepolia.');
      setOperator(address);
      setWalletMessage('Base Sepolia wallet connected.');
    } catch (err) {
      setWalletMessage(err.message || 'Wallet connection was not completed.');
    } finally {
      setConnecting(false);
    }
  }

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

  const showFrame = Boolean(frameUrl);
  const activeScenario = scenarios[scenario] || scenarios.clear;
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
  const showAuthorization = gated && !imported;
  const safetyHold = operation === 'record' && decision?.status === 'denied';
  const railPhase = resolveRailPhase({ busy, operation, landed, waiting, result, hasRecordError, safetyHold, showConfig });
  const isSafetyHold = railPhase === 'SAFETY_HOLD';
  const isHalted = isSafetyHold || railPhase === 'ERROR';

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
    if (inProgress.current || busy || !operator) return;
    inProgress.current = true;
    recordedScenario.current = activeScenario.label;
    const provider = window.ethereum;
    const epoch = walletEpoch.current;
    const checkWallet = async () => {
      const current = await readOperatorWallet(provider);
      if (current !== operator || epoch !== walletEpoch.current) throw new Error('Wallet changed during the mission.');
    };

    setOperation('record');
    setBusy(true);
    setFlightRun(0);
    setElapsedMs(0);
    setError('');
    setFlight(null);
    setProofLinks([]);
    setShowConfig(false);
    setKeyCopyState('idle');
    setStatus('Preflight: checking the wallet and fetching confirmed receipts. Drone grounded.');
    setLanded(false);
    setWaiting(false);
    setDecision(null);
    setGated(true);
    setImported(null);
    setFrameUrl(prevUrl => {
      if (prevUrl) URL.revokeObjectURL(prevUrl);
      return '';
    });
    setTamperState({
      status: 'pending',
      title: 'Awaiting authorization…',
      detail: 'Checking preflight release authorization before takeoff.',
    });

    let ticker = null;
    try {
      await checkWallet();
      const image = await fetch(`/blackbox/${scenario}.png`);
      if (!image.ok) throw new Error('The simulated camera frame could not load.');
      const frameBytes = new Uint8Array(await image.arrayBuffer());
      const frame = await sha256(frameBytes);
      const flightId = hexlify(randomBytes(32));
      setFrameUrl(URL.createObjectURL(new Blob([frameBytes], { type: 'image/png' })));
      setWaiting(true);
      await checkWallet();

      const response = await fetch('/api/blackbox/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: flightId, scene: scenario, frame }),
        signal: AbortSignal.timeout(110000),
      });
      if (!response.ok) throw new Error('Testnet authorization service is unavailable. Check the local deployment setup.');
      const authorization = await response.json();
      if (authorization?.status === 'denied') {
        setProofLinks(releaseProofLinks(authorization, flightId, frame));
        setDecision(releaseDisposition(authorization, Math.floor(Date.now() / 1000)));
        setStatus(authorization.vision.finding === 1
          ? 'The camera detected someone inside Pad B.'
          : 'Preflight could not confirm that Pad B was clear.');
        setTamperState({
          status: 'idle',
          title: 'Takeoff blocked by safety check',
          detail: 'The drone stayed at Pad A with the parcel. No flight record was created.',
        });
        return;
      }

      const links = verifyLaunchProof(authorization, flightId, frame, Math.floor(Date.now() / 1000));
      const current = await readOperatorWallet(provider);
      if (provider !== window.ethereum || current !== operator || epoch !== walletEpoch.current) {
        throw new Error('Wallet or network changed during preflight. Drone grounded.');
      }
      verifyLaunchProof(authorization, flightId, frame, Math.floor(Date.now() / 1000));
      setProofLinks(links);
      setWaiting(false);
      setStatus('Confirmed testnet receipts fetched. Simulated takeoff started.');
      setFlightRun(previous => previous + 1);

      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reducedMotion) {
        const started = performance.now();
        ticker = setInterval(() => {
          setElapsedMs(Math.min(FLIGHT_DURATION, performance.now() - started));
        }, 150);
      }
      const wait = () => (reducedMotion ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, FLIGHT_DURATION / 2)));

      const created = await sealAuthorizedFlight({
        flightId,
        frame,
        frameBytes,
        authorization,
        links,
        scenarioKey: scenario,
        wait,
        checkWallet,
        onDisposition: resultDisposition => {
          setDecision(resultDisposition);
          setStatus(resultDisposition.executed ? 'Parcel placed. Returning to base.' : 'Returning to base with the parcel.');
        },
      });
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      setElapsedMs(FLIGHT_DURATION);
      setLanded(true);
      await verifyPacket(created.packet, created.key, created.anchor);
      setFlight(created);
      setStatus('Simulated flight record sealed locally. Its authorization links to confirmed testnet receipts.');
      setTamperState({
        status: 'confirmed',
        title: 'Integrity confirmed',
        detail: `SHA-256 seal, AES-256-GCM decryption, and all ${created.records.length} ECDSA signatures verified locally.`,
      });
      requestAnimationFrame(() => outcomeHeadingRef.current?.focus({ preventScroll: true }));
    } catch (err) {
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      setStatus('');
      setError(err.message || 'Preflight could not complete.');
      setTamperState({
        status: 'error',
        title: 'Mission halted',
        detail: err.message || 'Preflight could not complete.',
      });
    } finally {
      if (ticker) clearInterval(ticker);
      inProgress.current = false;
      setWaiting(false);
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
    setProofLinks([]);
    setFlightRun(0);
    setDecision(null);
    setLanded(false);
    setGated(false);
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
      setStatus('Reading testnet receipts and checking the evidence…');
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

  const activePhaseLabel = waiting
    ? 'At drop zone · Awaiting permission'
    : getActivePhaseLabel(elapsedMs, landed, busy);
  const activeStepIndex = getMonolithStepIndex(elapsedMs, landed);
  const railProgress = getMonolithRailProgress(elapsedMs, landed);
  const parcelReleasedLive = isParcelReleased(elapsedMs, landed, flightRun, FLIGHT_DURATION, Boolean(decision?.executed));
  const activeDestination = parcelReleasedLive ? 'Pad A (Return)' : 'Pad B (Drop zone)';

  const monolithStateTitle =
    railPhase === 'FLIGHT_ACTIVE'
      ? 'IN FLIGHT'
      : railPhase === 'EVIDENCE_PROCESSING'
        ? waiting
          ? 'PREFLIGHT'
          : 'PROCESSING'
        : railPhase === 'RESULT_AVAILABLE' || isHalted
          ? isHalted ? 'GROUNDED' : 'EVALUATED'
          : 'READY';

  const monolithStateDesc =
    railPhase === 'FLIGHT_ACTIVE'
      ? activePhaseLabel
      : railPhase === 'EVIDENCE_PROCESSING'
        ? waiting
          ? 'Fetching confirmed Base Sepolia and Reactive Lasna release receipts before takeoff.'
          : 'Simulation completed at Pad A. Sealing authorized flight records.'
        : railPhase === 'RESULT_AVAILABLE'
          ? imported
            ? 'Published cross-chain flight bundle verified against configured testnets.'
            : 'Flight completed — local flight record linked to confirmed testnet receipts.'
          : isHalted
            ? isSafetyHold ? 'Safety check blocked takeoff. The parcel is still aboard.' : 'Preflight or evaluation blocked — drone grounded.'
            : 'Connect Base Sepolia wallet, select drop-zone scenario, and verify preflight receipts.';

  const sceneInsetRight = !isDesktopViewport
    ? 0
    : railPhase === 'FLIGHT_ACTIVE'
      ? 40
      : railPhase === 'RESULT_AVAILABLE' || isHalted
        ? 392
        : 388;
  const sceneInsetTop = isDesktopViewport ? 132 : 84;
  const sceneInsetBottom = !isDesktopViewport
    ? 54
    : railPhase === 'READY'
      ? 28
      : 96;

  const processingSteps = waiting
    ? [
        { id: 'wallet', label: 'Verify connected Base Sepolia wallet', state: 'done' },
        { id: 'request', label: 'Request Base & Reactive release authorization', state: 'active' },
        { id: 'takeoff', label: 'Unlock simulated drone takeoff', state: 'pending' },
      ]
    : [
        { id: 'completed', label: 'Flight completed at Pad A', state: 'done' },
        { id: 'sealing', label: 'Sign expanded aran-release-v2 records & seal', state: 'active' },
        { id: 'verify', label: 'Verify local AES-256-GCM custody bundle', state: 'pending' },
      ];

  const contextLabel = waiting
    ? 'Grounded · Awaiting receipts'
    : railPhase === 'FLIGHT_ACTIVE'
      ? 'Mission in flight'
      : busy && operation === 'verify'
        ? 'Verifying receipts'
        : imported
          ? 'On-chain verified'
          : flight
            ? 'Local record sealed'
            : operator
              ? 'Wallet ready'
              : 'Simulator ready';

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
              {waiting
                ? status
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
                gated={gated} waiting={false} released={Boolean(decision?.executed)}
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
                      : (scenarios[result.scenarioKey]?.label || recordedScenario.current || activeScenario.label)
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
                  ? 'Mission workspace ready for wallet verification.'
                  : railPhase === 'FLIGHT_ACTIVE'
                    ? `Mission in flight: ${activePhaseLabel}.`
                    : railPhase === 'EVIDENCE_PROCESSING'
                      ? waiting
                        ? 'Fetching preflight testnet authorization.'
                        : 'Flight complete at Pad A. Sealing flight record.'
                      : railPhase === 'RESULT_AVAILABLE'
                        ? showAuthorization && decision
                          ? `Authorization: ${authorizationLabels[decision.status]}.`
                          : `Evaluation complete: ${outcomes[result.outcome]}.`
                        : isSafetyHold ? status : `Mission halted: ${error}`}
              </span>

              {railPhase === 'READY' && (
                <div className="monolith-phase-group" key="monolith-ready">
                  <section className="monolith-island flight-manifest" aria-labelledby="manifest-heading">
                    <header className="manifest-header">
                      <div className="manifest-header-top">
                        <p className="manifest-eyebrow">MISSION PREPARATION</p>
                        <span className="manifest-count mono">2 profiles</span>
                      </div>
                      <h2 id="manifest-heading" ref={configHeadingRef} tabIndex={-1} className="manifest-title">
                        Flight Manifest
                      </h2>
                      <p className="manifest-instruction">
                        Connect Base Sepolia wallet and select a scenario to request takeoff.
                      </p>
                    </header>

                    <div className="manifest-wallet-block">
                      <div className="manifest-wallet-row">
                        <button
                          type="button"
                          className="btn-secondary-sm manifest-wallet-btn"
                          onClick={connectWallet}
                          disabled={busy || connecting}
                        >
                          {connecting ? 'Connecting…' : operator ? 'Reconnect wallet' : 'Connect wallet'}
                        </button>
                        {operator && (
                          <span className="manifest-wallet-address mono">
                            Base Sepolia · {operator.slice(0, 6)}…{operator.slice(-4)}
                          </span>
                        )}
                      </div>
                      {walletMessage && (
                        <p className="feedback-status" role="status">
                          {walletMessage}
                        </p>
                      )}
                    </div>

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
                                  <span className="cartridge-title">{scenarioTitles[value] || detail.label}</span>
                                  <span className="cartridge-desc">{detail.description}</span>
                                </span>
                                <span className="cartridge-indicator" aria-hidden="true" />
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    </div>

                    <p className="manifest-guard-note">
                      The recipient waits outside marked Pad B and collects the parcel after the drone leaves. Someone inside Pad B prevents release. The drop is blocked, not the recipient.
                    </p>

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

                    <div className="manifest-footer">
                      <button
                        className="launch-btn btn-primary manifest-launch-btn"
                        type="button"
                        onClick={run}
                        disabled={busy || connecting || !operator}
                        aria-busy={busy && operation === 'record'}
                      >
                        <span className="launch-profile-code mono">{activeScenario.code}</span>
                        <span className="launch-label">Verify receipts &amp; launch</span>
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
                  <section className="monolith-island telemetry-island" aria-label="Live telemetry">
                    <div className="telemetry-primary">
                      <span className="telemetry-eyebrow">Elapsed / Planned</span>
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
                      <h2 id="processing-heading">{waiting ? 'Preflight gate' : 'Evidence pipeline'}</h2>
                      <span className="module-tag processing-tag">
                        {waiting ? 'Grounded · Pad A' : 'Pad A landed'}
                      </span>
                    </div>

                    <ol className="processing-checklist" aria-label="Mission processing pipeline">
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
                    <dl className="monolith-spec-strip" aria-label="Flight summary">
                      <div>
                        <dt>Mode</dt>
                        <dd>{waiting ? 'Preflight authorization' : 'Sealing flight'}</dd>
                      </div>
                      <div>
                        <dt>Aircraft</dt>
                        <dd>{waiting ? 'Grounded at Pad A' : 'Landed at Pad A'}</dd>
                      </div>
                      <div>
                        <dt>Parcel</dt>
                        <dd>{decision?.executed ? 'Released at Pad B' : 'Held aboard'}</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}

              {isHalted && (
                <div className="monolith-phase-group" key="monolith-error">
                  <section className="monolith-island investigation-panel" aria-labelledby="error-heading">
                    <div className="investigation-section">
                      <div className="module-header">
                        <h2 id="error-heading">
                          {showAuthorization ? 'Release authorization' : imported ? 'Published on-chain verdict' : 'No live verdict'}
                        </h2>
                        <span className="provenance-chip" data-provenance="neutral">
                          Blocked
                        </span>
                      </div>

                      <div className="verdict-card" data-error={!isSafetyHold} data-outcome={isSafetyHold ? 3 : undefined} role={isSafetyHold ? undefined : 'alert'}>
                        <div className="verdict-title-row">
                          <span className="verdict-icon">
                            <OutcomeIcon outcome={isSafetyHold ? 3 : null} hasError={!isSafetyHold} />
                          </span>
                          <h3>{isSafetyHold ? 'Takeoff blocked by safety check' : 'Preflight failed'}</h3>
                        </div>
                        <p className="verdict-reason">{isSafetyHold ? status : error}</p>
                        <p className="verdict-disclaimer">
                          {decision?.status === 'denied'
                            ? 'Base Sepolia denied authorization. The drone stayed at Pad A with the parcel.'
                            : 'Authorization or preflight failed. Drone remained grounded.'}
                        </p>
                      </div>

                      {proofLinks.length > 0 && !flight?.links?.length && <ul className="blackbox-links" aria-label="Confirmed testnet receipts">
                        {proofLinks.map(([label, url]) => (
                          <li key={label}>
                            <a href={url} target="_blank" rel="noreferrer">
                              {label} ↗
                            </a>
                          </li>
                        ))}
                      </ul>}
                    </div>

                    <div className="investigation-section">
                      <div className="postflight-secondary-row">
                        <button type="button" className="btn-primary" onClick={run} disabled={busy || connecting || !operator} hidden={isSafetyHold}>
                          Retry mission
                        </button>
                        <button type="button" className="btn-secondary-sm" onClick={handleOpenConfigure}>
                          Change scenario
                        </button>
                      </div>
                    </div>
                  </section>

                  <div className="monolith-bottom-bar bottom-compact">
                    <dl className="monolith-spec-strip" aria-label="Halted flight summary">
                      <div>
                        <dt>Aircraft</dt>
                        <dd>Grounded at Pad A</dd>
                      </div>
                      <div>
                        <dt>Parcel</dt>
                        <dd>Held aboard</dd>
                      </div>
                    </dl>
                  </div>
                </div>
              )}

              {railPhase === 'RESULT_AVAILABLE' && result && (
                <div className="monolith-phase-group" key="monolith-evaluated">
                  <section className="monolith-island investigation-panel" aria-labelledby="verdict-heading">
                    <div className="investigation-section">
                      <div className="module-header">
                        <h2 id="verdict-heading" ref={outcomeHeadingRef} tabIndex={-1}>
                          {showAuthorization ? 'Release authorization' : imported ? 'Published on-chain verdict' : 'No live verdict'}
                        </h2>
                        <span
                          className="provenance-chip"
                          data-provenance={imported || showAuthorization ? 'onchain' : 'local'}
                        >
                          {imported ? 'On-chain verified' : 'Testnet authorized'}
                        </span>
                      </div>

                      <div
                        className="verdict-card"
                        data-outcome={showAuthorization ? (decision?.executed ? 2 : decision ? 3 : undefined) : result?.outcome}
                      >
                        <div className="verdict-title-row">
                          <span className="verdict-icon">
                            <OutcomeIcon
                              outcome={showAuthorization ? (decision?.executed ? 2 : 3) : result.outcome}
                              hasError={false}
                            />
                          </span>
                          <h3>
                            {showAuthorization
                              ? (decision ? authorizationLabels[decision.status] : 'Awaiting confirmation')
                              : outcomes[result.outcome]}
                          </h3>
                        </div>
                        {showAuthorization && decision ? (
                          <>
                            <p className="verdict-reason">
                              {decision.executed
                                ? 'Parcel placed at pad B.'
                                : decision.status === 'denied'
                                  ? 'Drone grounded. Parcel not released.'
                                  : 'Parcel held aboard.'}
                            </p>
                            {decision.violation && (
                              <p className="verdict-followup">
                                <strong>Possible policy violation.</strong> The controlled test report says the parcel was released despite a confirmed denial. The simulator kept the parcel aboard.
                              </p>
                            )}
                          </>
                        ) : (
                          <>
                            <p className="verdict-reason">{reasons[result.reason]}</p>
                            <p className="verdict-followup">{followUp[result.outcome]}</p>
                          </>
                        )}
                        <p className="verdict-disclaimer">
                          {imported
                            ? 'Confirmed against Base Sepolia, Unichain Sepolia, and Reactive Lasna receipts.'
                            : 'Simulated flight record sealed locally and linked to confirmed testnet receipts.'}
                        </p>
                      </div>

                      {proofLinks.length > 0 && !flight?.links?.length && <ul className="blackbox-links" aria-label="Confirmed testnet receipts">
                        {proofLinks.map(([label, url]) => (
                          <li key={label}>
                            <a href={url} target="_blank" rel="noreferrer">
                              {label} ↗
                            </a>
                          </li>
                        ))}
                      </ul>}
                    </div>

                    <div className="investigation-section">
                      <dl className="mission-summary-grid" aria-label="Mission evidence summary">
                        <div>
                          <dt>Scenario</dt>
                          <dd>
                            {imported
                              ? 'Imported bundle'
                              : (scenarios[result.scenarioKey]?.label || recordedScenario.current || activeScenario.label)}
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
                          <dt>Parcel state</dt>
                          <dd data-released={Boolean(decision?.executed || imported?.witness?.released)}>
                            {decision?.executed || imported?.witness?.released ? 'Released at Pad B' : 'Held aboard'}
                          </dd>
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
                        scenarioLabel={scenarios[result?.scenarioKey]?.label || recordedScenario.current || activeScenario.label}
                      />
                    </div>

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
                            onClick={handleDownloadPacket}
                          >
                            Download flight record
                          </button>
                          <div className="postflight-secondary-row">
                            <button
                              type="button"
                              className="btn-secondary-sm"
                              onClick={handleOpenRecorder}
                            >
                              Inspect {result.records.length} signed events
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
                        <button
                          type="button"
                          className="btn-secondary-sm"
                          onClick={run}
                          disabled={busy || connecting || !operator}
                        >
                          Verify receipts &amp; launch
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
                        <dd>{decision?.executed || imported?.witness?.released ? 'Released at Pad B' : 'Held aboard'}</dd>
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
                  : (scenarios[result.scenarioKey]?.label || recordedScenario.current || '')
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
