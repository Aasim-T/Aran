'use client';

import { memo, useRef, useState } from 'react';

const findings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

function shortHash(hash) {
  if (!hash || hash.length < 16) return hash || 'Unavailable';
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

const CameraEvidence = memo(function CameraEvidence({
  showFrame,
  frameUrl,
  fallbackImage = '/blackbox/clear.png',
  imported,
  busy,
  landed,
  result,
  scenarioLabel,
}) {
  const [showZone, setShowZone] = useState(true);
  const [copyState, setCopyState] = useState('idle');
  const dialogRef = useRef(null);
  const dialogOpenerRef = useRef(null);

  function openLightbox(triggerEl) {
    dialogOpenerRef.current = triggerEl || document.activeElement;
    dialogRef.current?.showModal();
  }

  function closeLightbox() {
    dialogRef.current?.close();
  }

  const detections = Array.isArray(result?.vision?.detections) ? result.vision.detections : [];
  const vision = result?.vision;
  const zone = Array.isArray(vision?.zone) && vision.zone.length === 4 ? vision.zone : [80, 80, 432, 432];
  const zoneStyle = {
    left: `${(100 * zone[0]) / 512}%`,
    top: `${(100 * zone[1]) / 512}%`,
    width: `${(100 * (zone[2] - zone[0])) / 512}%`,
    height: `${(100 * (zone[3] - zone[1])) / 512}%`,
  };

  const findingText = vision?.finding ? findings[vision.finding] || 'Unavailable' : null;
  const inferenceBusy = busy && landed && !result;
  const hasEvidence = Boolean(result);
  const frameDigest = vision?.frame || result?.anchor?.frame;
  const activeSrc = frameUrl || fallbackImage;
  const frameAlt = imported
    ? 'Verified camera frame extracted from the imported flight packet'
    : `Simulated approach camera frame for ${scenarioLabel || 'delivery pad'}`;

  async function copyFrameDigest() {
    if (!frameDigest) return;
    try {
      await navigator.clipboard.writeText(frameDigest);
      setCopyState('copied');
      setTimeout(() => setCopyState('idle'), 1800);
    } catch {
      setCopyState('failed');
      setTimeout(() => setCopyState('idle'), 2200);
    }
  }

  function renderFrameOverlays(compact = false) {
    return (
      <>
        {showZone && (
          <div className="drop-zone-overlay" data-compact={compact} style={zoneStyle} aria-hidden="true">
            {!compact && <span>Drop zone {zone[0]}–{zone[2]} px</span>}
          </div>
        )}
        {detections.map((detection, index) => {
          const { box, score, inZone } = detection ?? {};
          if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || !Number.isFinite(score)) {
            return null;
          }
          const [x, y, width, height] = box.map(value => `${(100 * value) / 512}%`);
          return (
            <div
              className="camera-detection"
              data-inzone={Boolean(inZone)}
              data-compact={compact}
              data-above={box[1] >= 36}
              key={index}
              style={{ left: x, top: y, width, height }}
            >
              <span>
                {compact ? `${Math.round(score * 100)}%` : `Person ${Math.round(score * 100)}%${inZone ? ' · In zone' : ''}`}
              </span>
            </div>
          );
        })}
      </>
    );
  }

  return (
    <section className="rail-module camera-module" aria-labelledby="camera-evidence-heading">
      <div className="module-header">
        <div className="module-title-group">
          <h2 id="camera-evidence-heading">Camera evidence</h2>
          <span className="module-tag">
            {imported ? 'Record PNG' : 'Simulated frame'}
          </span>
        </div>
        {hasEvidence && (
          <div className="camera-actions-inline">
            <button
              type="button"
              className="btn-ghost-sm"
              aria-pressed={showZone}
              onClick={() => setShowZone(prev => !prev)}
            >
              {showZone ? 'Hide zone' : 'Zone'}
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={event => openLightbox(event.currentTarget)}
              aria-label="Expand camera evidence frame"
            >
              Expand
            </button>
          </div>
        )}
      </div>

      {inferenceBusy ? (
        <div className="camera-processing-compact" role="status">
          <span className="spinner-ring" aria-hidden="true" />
          <div className="processing-cam-copy">
            <strong>Processing camera frame</strong>
            <span>Running EfficientDet-Lite0 detection and SHA-256 digest verification…</span>
          </div>
        </div>
      ) : !showFrame || !hasEvidence ? (
        <div className="camera-empty-compact">
          <div className="empty-cam-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
              <rect x="2.5" y="4.5" width="15" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
              <circle cx="10" cy="10" r="2.75" stroke="var(--accent-blue)" strokeWidth="1.4" />
            </svg>
          </div>
          <p className="empty-cam-copy">
            {busy
              ? 'Flight in progress. Approach PNG renders and runs EfficientDet-Lite0 after Pad A return.'
              : 'Drop-zone camera frame renders after mission return and model evaluation.'}
          </p>
        </div>
      ) : (
        <>
          <div className="camera-split-view">
            <div className="camera-thumb-wrap">
              <div className="frame-scale" aria-hidden="true">
                <span>0</span>
                <span>256</span>
                <span>512</span>
              </div>
              <button
                type="button"
                className="camera-image-btn"
                onClick={event => openLightbox(event.currentTarget)}
                aria-label="Open full-size 512 by 512 camera frame inspection"
              >
                <span className="camera-image">
                  <img src={activeSrc} alt={frameAlt} width={512} height={512} />
                  {renderFrameOverlays(true)}
                </span>
              </button>
            </div>

            <dl className="camera-meta-stack">
              <div>
                <dt>Detection</dt>
                <dd>{findingText || (inferenceBusy ? 'Analyzing…' : 'Pending')}</dd>
              </div>
              <div>
                <dt>In zone / total</dt>
                <dd className="mono">
                  {vision ? `${detections.filter(d => d.inZone).length} / ${detections.length}` : '—'}
                </dd>
              </div>
              <div>
                <dt>Zone contrast</dt>
                <dd className="mono">{vision?.contrast != null ? `${vision.contrast}` : '—'}</dd>
              </div>
              <div>
                <dt>Frame SHA-256</dt>
                <dd className="inline-hash-row">
                  <span className="mono" title={frameDigest || ''}>
                    {shortHash(frameDigest)}
                  </span>
                  {frameDigest && (
                    <button
                      type="button"
                      className="copy-mini"
                      onClick={copyFrameDigest}
                      aria-label="Copy frame SHA-256 hash"
                    >
                      {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
                    </button>
                  )}
                </dd>
              </div>
            </dl>
          </div>

          <dialog
            ref={dialogRef}
            className="camera-lightbox"
            aria-labelledby="lightbox-title"
            onClose={() => {
              requestAnimationFrame(() => dialogOpenerRef.current?.focus?.({ preventScroll: true }));
            }}
            onClick={event => {
              if (event.target === dialogRef.current) closeLightbox();
            }}
          >
            <div className="lightbox-header">
              <div>
                <h3 id="lightbox-title">Camera frame inspection (512 × 512 px)</h3>
                <p>
                  {imported ? 'Verified flight record image' : `Simulated frame · ${scenarioLabel || 'Pad approach'}`}
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={closeLightbox}
              >
                Close
              </button>
            </div>
            <div className="lightbox-body">
              <div className="frame-scale" aria-hidden="true">
                <span>0</span>
                <span>256</span>
                <span>512 px</span>
              </div>
              <div className="camera-image">
                <img src={activeSrc} alt={frameAlt} width={512} height={512} />
                {renderFrameOverlays(false)}
              </div>
            </div>
          </dialog>
        </>
      )}
    </section>
  );
});

export default CameraEvidence;
