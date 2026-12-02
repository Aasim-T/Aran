'use client';

import { useState } from 'react';

const findings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

function shortHash(hash) {
  if (!hash || hash.length < 18) return hash || 'Unavailable';
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

export default function CameraEvidence({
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

  return (
    <figure className="drone-feed camera-panel">
      <div className="feed-heading">
        <div className="heading-group">
          <h2>Camera evidence</h2>
          <span className="fixture-tag">
            {imported ? 'Packet PNG' : 'Simulated approach fixture'}
          </span>
        </div>
        {showFrame && (
          <button
            type="button"
            className="toggle-chip"
            aria-pressed={showZone}
            onClick={() => setShowZone(prev => !prev)}
          >
            {showZone ? 'Hide drop zone' : 'Show drop zone'}
          </button>
        )}
      </div>

      {!showFrame ? (
        <div className="camera-standby-box">
          <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="28" height="28" rx="3" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" />
            <path d="M10 13V10H13M23 10H26V13M10 23V26H13M23 26H26V23" stroke="var(--accent-primary)" strokeWidth="1.5" />
            <circle cx="18" cy="18" r="3.5" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          <p className="standby-title">Awaiting Pad B approach frame</p>
          <p className="standby-copy">
            {busy
              ? 'Aircraft is completing the delivery flight. The destination snapshot unlocks and runs through EfficientDet-Lite0 upon return to Pad A.'
              : 'Launch a delivery mission to capture the 512 × 512 px approach PNG and inspect drop-zone detections.'}
          </p>
        </div>
      ) : (
        <>
          <div className="blackbox-frame">
            <div className="frame-mount">
              <div aria-hidden="true" className="frame-scale">
                <span>0</span>
                <span>256</span>
                <span>512 px</span>
              </div>
              <div className="camera-image">
                <img
                  src={frameUrl || fallbackImage}
                  alt={
                    imported
                      ? 'Verified camera frame extracted from the imported flight packet'
                      : `Simulated approach camera frame for ${scenarioLabel || 'delivery pad'}`
                  }
                  width={512}
                  height={512}
                />
                {showZone && (
                  <div className="drop-zone-overlay" style={zoneStyle} aria-hidden="true">
                    <span>Drop zone {zone[0]}–{zone[2]} px</span>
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
                      key={index}
                      style={{ left: x, top: y, width, height }}
                    >
                      <span>
                        Person {Math.round(score * 100)}%{inZone ? ' · In zone' : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {inferenceBusy && (
              <p className="inference-banner" role="status">
                Running EfficientDet-Lite0 inference on captured PNG…
              </p>
            )}
          </div>

          <div className="camera-telemetry">
            <div>
              <span className="meta-label">Source</span>
              <strong>{imported ? 'Verified .aegis packet' : `${scenarioLabel || 'Pad approach'} (fixture)`}</strong>
            </div>
            <div>
              <span className="meta-label">Vision finding</span>
              <strong>{findingText || (inferenceBusy ? 'Analyzing…' : 'Pending')}</strong>
            </div>
            <div>
              <span className="meta-label">Detections</span>
              <strong className="mono">
                {vision ? `${detections.length} (${detections.filter(d => d.inZone).length} in zone)` : '—'}
              </strong>
            </div>
            <div>
              <span className="meta-label">Zone contrast</span>
              <strong className="mono">{vision?.contrast != null ? `${vision.contrast}` : '—'}</strong>
            </div>
            <div>
              <span className="meta-label">Model</span>
              <strong>{vision?.name || 'EfficientDet-Lite0 int8 v1'}</strong>
            </div>
            <div>
              <span className="meta-label">Frame SHA-256</span>
              <strong className="mono" title={vision?.frame || result?.anchor?.frame || ''}>
                {shortHash(vision?.frame || result?.anchor?.frame)}
              </strong>
            </div>
          </div>
        </>
      )}
    </figure>
  );
}
