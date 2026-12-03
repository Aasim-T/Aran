'use client';

import { memo, useEffect, useRef, useState } from 'react';

const findings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

const recordMeta = {
  'Flight started': { category: 'Operation', phase: 'Pad A launch', shortLabel: 'Started' },
  'Drop intended': { category: 'Operation', phase: 'Pad B approach', shortLabel: 'Intended' },
  'Camera captured': { category: 'Camera', phase: 'Approach snapshot', shortLabel: 'Camera' },
  'Actuator observed': { category: 'Actuator', phase: 'Parcel release', shortLabel: 'Actuator' },
  'Flight closed': { category: 'Operation', phase: 'Pad A seal', shortLabel: 'Closed' },
};

const simulatorPhaseWindows = [
  { id: 'takeoff', label: 'Takeoff', weight: 18 },
  { id: 'outbound', label: 'Outbound', weight: 20 },
  { id: 'delivery', label: 'Delivery', weight: 28 },
  { id: 'return', label: 'Return', weight: 18 },
  { id: 'landing', label: 'Landing', weight: 16 },
];

function formatValue(value) {
  if (typeof value === 'boolean') return value ? 'true (confirmed)' : 'false';
  return String(value);
}

function formatCompactPayload(kind, value) {
  if (typeof value === 'boolean') return value ? 'Confirmed' : 'False';
  const str = String(value);
  if (kind === 'Camera captured' && str.startsWith('0x') && str.length > 20) {
    return `${str.slice(0, 10)}…${str.slice(-6)}`;
  }
  return str;
}

function formatHexPreview(hex, expanded) {
  if (!hex || typeof hex !== 'string') return '';
  if (expanded || hex.length <= 28) return hex;
  return `${hex.slice(0, 14)}…${hex.slice(-10)}`;
}

function formatDeltaMs(deltaMs) {
  if (deltaMs >= 1000) return `+${(deltaMs / 1000).toFixed(2)}s`;
  return `+${deltaMs}ms`;
}

function computeChronographNodes(records) {
  if (!records.length) return { tMin: 0, tMax: 0, spanMs: 0, nodes: [] };
  const tMin = records[0].fields[3];
  const tMax = records.at(-1).fields[3];
  const spanMs = Math.max(0, tMax - tMin);
  const laneLastPillPct = [-100, -100, -100];
  const MIN_LANE_GAP_PCT = 21;

  const nodes = records.map((record, index) => {
    const [, , sequence, time, kind] = record.fields;
    const meta = recordMeta[kind] || { category: 'Event', phase: 'Flight', shortLabel: kind };
    const deltaMs = Math.max(0, time - tMin);
    const rawPct = spanMs > 0 ? (deltaMs / spanMs) * 100 : 0;

    let chosenLane = -1;
    let bestLane = 0;
    for (let lane = 0; lane < 3; lane++) {
      if (rawPct - laneLastPillPct[lane] >= MIN_LANE_GAP_PCT) {
        chosenLane = lane;
        break;
      }
      if (laneLastPillPct[lane] < laneLastPillPct[bestLane]) {
        bestLane = lane;
      }
    }
    if (chosenLane === -1) {
      chosenLane = bestLane;
    }

    const unclampedPillPct =
      laneLastPillPct[chosenLane] < 0
        ? rawPct
        : Math.max(rawPct, laneLastPillPct[chosenLane] + MIN_LANE_GAP_PCT);
    const pillPct = Math.min(100, Math.max(0, unclampedPillPct));
    laneLastPillPct[chosenLane] = pillPct;

    return {
      index,
      record,
      sequence,
      kind,
      meta,
      time,
      deltaMs,
      isoTime: new Date(time).toISOString(),
      rawPct,
      pillPct,
      lane: chosenLane,
    };
  });

  return { tMin, tMax, spanMs, nodes };
}

function CopyButton({ value, label }) {
  const [copyState, setCopyState] = useState('idle');

  async function handleCopy(event) {
    event?.stopPropagation?.();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(String(value));
      setCopyState('copied');
      setTimeout(() => setCopyState('idle'), 1800);
    } catch {
      setCopyState('failed');
      setTimeout(() => setCopyState('idle'), 2200);
    }
  }

  return (
    <button type="button" className="copy-btn" onClick={handleCopy} aria-label={label}>
      {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  );
}

function StatusGlyph({ status }) {
  if (status === 'confirmed') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path d="M5.4 8.2L7.2 10L10.8 6.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (status === 'tampered' || status === 'error') {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.4L14 13.4H2L8 2.4Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M8 6.3V9.3M8 11.4V11.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 5.8V8.4M8 10.4V10.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const FlightRecorder = memo(function FlightRecorder({
  result,
  flight,
  imported,
  tamperState,
  busy,
  scenarioLabel = '',
  durationMs = null,
  isPreviousRecord = false,
  onCheckTamper,
  onDownloadPacket,
  onGoToMission,
  onGoToVerify,
}) {
  const records = result?.records ?? [];
  const recordSignature = `${result?.anchor?.flightId ?? ''}:${result?.anchor?.bundle ?? ''}:${records.length}`;

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [keyOpen, setKeyOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);
  const [hashExpanded, setHashExpanded] = useState(false);

  useEffect(() => {
    setSelectedIndex(0);
    setKeyOpen(false);
    setRawOpen(false);
    setHashExpanded(false);
  }, [recordSignature]);

  const activeIndex = records.length > 0 ? Math.min(selectedIndex, records.length - 1) : 0;
  const chronoBtnRefs = useRef([]);
  const keyToggleBtnRef = useRef(null);

  function handleChronoKeyDown(event, index) {
    if (!chronoNodes.length) return;
    let nextIndex = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % chronoNodes.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + chronoNodes.length) % chronoNodes.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = chronoNodes.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setSelectedIndex(nextIndex);
    chronoBtnRefs.current[nextIndex]?.focus();
  }
  const { spanMs, nodes: chronoNodes } = computeChronographNodes(records);
  const selectedNode = chronoNodes[activeIndex] ?? null;
  const selectedRecord = selectedNode?.record ?? null;

  const isLocalMission = Boolean(flight && !imported);
  const showSimulatorReference = Boolean(result && !imported && durationMs);
  const recordScopeLabel = imported
    ? 'Published bundle'
    : isPreviousRecord
      ? 'Previous completed mission'
      : 'Current mission';

  const statusChipLabel = imported
    ? 'On-chain verified'
    : tamperState.status === 'tampered'
      ? 'Sealed locally (copy tamper tested)'
      : tamperState.status === 'confirmed'
        ? 'Sealed locally'
        : tamperState.title;

  const vaultStatusTitle =
    tamperState.status === 'tampered'
      ? 'Modified copy rejected (1-byte tamper test)'
      : tamperState.title;

  const vaultStatusDetail =
    tamperState.status === 'tampered'
      ? `One-byte alteration on a packet copy failed decryption/seal validation as expected (${tamperState.detail}). Original sealed flight.aran remains intact.`
      : tamperState.detail;

  return (
    <section className="trace-workspace" aria-labelledby="trace-heading">
      {/* 1. Compact Record Summary Header */}
      <header className="trace-header">
        <div className="trace-header-brand">
          <p className="trace-eyebrow">FLIGHT RECORDER / LOCAL EVIDENCE</p>
          <div className="trace-title-row">
            <h1 id="trace-heading" className="trace-title">
              TRACE
            </h1>
            <span
              className="provenance-chip"
              data-provenance={
                imported ? 'onchain' : result ? 'local' : 'neutral'
              }
            >
              {result ? statusChipLabel : 'Standby'}
            </span>
          </div>
          <p className="trace-subtitle">Recorded chronology and evidence examination.</p>
        </div>

        <dl className="trace-header-meta" aria-label="Flight record summary">
          <div>
            <dt>Record scope</dt>
            <dd>{result ? recordScopeLabel : 'No record'}</dd>
          </div>
          <div>
            <dt>Scenario</dt>
            <dd>{result ? (scenarioLabel || 'Unknown') : '—'}</dd>
          </div>
          <div>
            <dt>Signed events</dt>
            <dd className="mono">{result ? records.length : 0}</dd>
          </div>
          <div>
            <dt>Flight duration</dt>
            <dd className="mono">
              {result ? (durationMs ? `${(durationMs / 1000).toFixed(1)}s` : 'Imported') : '—'}
            </dd>
          </div>
        </dl>
      </header>

      {!result ? (
        <div className="trace-empty-state">
          {/* Restrained Empty Chronograph */}
          <div className="trace-chronograph trace-chronograph-empty" aria-label="Empty mission chronology">
            <div className="chrono-header">
              <div className="chrono-title-group">
                <h2>Chronograph</h2>
                <span className="chrono-axis-note mono">Awaiting sealed flight record</span>
              </div>
              <span className="module-tag mono">0 recorded events</span>
            </div>

            <div className="chrono-empty-grid" aria-hidden="true">
              <div className="chrono-empty-axis">
                <span className="mono">T+0ms</span>
                <span className="mono">25%</span>
                <span className="mono">50%</span>
                <span className="mono">75%</span>
                <span className="mono">Seal</span>
              </div>
              <div className="chrono-empty-tracks">
                <div className="chrono-empty-rail">
                  <span>Signed event chain</span>
                </div>
                <div className="chrono-empty-rail">
                  <span>Parcel release milestone</span>
                </div>
                <div className="chrono-empty-rail">
                  <span>Simulator execution phases</span>
                </div>
              </div>
            </div>
          </div>

          <div className="trace-empty-callout">
            <div className="empty-copy">
              <h2>No sealed flight record is available</h2>
              <p>
                Execute a simulated mission in Mission Control to record signed flight events, camera inference digests, and an AES-256-GCM sealed flight packet, or verify an exported bundle in Verification.
              </p>
            </div>
            <div className="empty-actions">
              <button type="button" className="btn-primary" onClick={onGoToMission}>
                Go to Mission Control
              </button>
              <button type="button" className="btn-secondary" onClick={onGoToVerify}>
                Verify a published bundle
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="trace-body">
          {/* 2. Full-Width Chronograph */}
          <section className="trace-chronograph" aria-label="Mission chronology">
            <div className="chrono-header">
              <div className="chrono-title-group">
                <h2>Chronograph</h2>
                <span className="chrono-axis-note mono">
                  Signed record span: +0ms → {formatDeltaMs(spanMs)}
                </span>
              </div>
              {selectedNode && (
                <div className="chrono-cursor-readout mono" aria-live="polite">
                  <span>
                    Selected: #{String(selectedNode.sequence).padStart(2, '0')} {selectedNode.kind}
                  </span>
                  <span className="chrono-readout-sep" aria-hidden="true">·</span>
                  <span>{formatDeltaMs(selectedNode.deltaMs)}</span>
                </div>
              )}
            </div>

            {/* Signed Event Track Area */}
            <div className="chrono-plot">
              <div className="chrono-grid-lines" aria-hidden="true">
                <span style={{ left: '0%' }} />
                <span style={{ left: '25%' }} />
                <span style={{ left: '50%' }} />
                <span style={{ left: '75%' }} />
                <span style={{ left: '100%' }} />
              </div>

              <div className="chrono-markers-stage" role="group" aria-label="Signed event chronology markers">
                {selectedNode && (
                  <div
                    className="chrono-cursor-line"
                    style={{ left: `${selectedNode.rawPct}%` }}
                    aria-hidden="true"
                  />
                )}
                {chronoNodes.map((node, nodeIdx) => {
                  const isSelected = node.index === activeIndex;
                  return (
                    <div
                      key={node.record.hash}
                      className="chrono-marker-anchor"
                      data-lane={node.lane}
                      style={{ left: `${node.pillPct}%` }}
                    >
                      <button
                        ref={el => {
                          chronoBtnRefs.current[nodeIdx] = el;
                        }}
                        type="button"
                        className="chrono-marker-btn"
                        data-selected={isSelected}
                        data-category={node.meta.category.toLowerCase()}
                        aria-pressed={isSelected}
                        aria-label={`Event ${node.sequence}: ${node.kind} at ${formatDeltaMs(node.deltaMs)} (${node.isoTime.slice(11, 23)} UTC)`}
                        onClick={() => setSelectedIndex(node.index)}
                        onKeyDown={event => handleChronoKeyDown(event, nodeIdx)}
                      >
                        <span className="chrono-seq mono">{String(node.sequence).padStart(2, '0')}</span>
                        <span className="chrono-kind">{node.meta.shortLabel}</span>
                      </button>
                      <span
                        className="chrono-stem"
                        data-selected={isSelected}
                        aria-hidden="true"
                      />
                    </div>
                  );
                })}
              </div>

              {/* True timestamp baseline + ticks */}
              <div className="chrono-time-axis">
                <div className="chrono-axis-track" aria-hidden="true">
                  {chronoNodes.map(node => (
                    <span
                      key={node.record.hash}
                      className="chrono-tick-dot"
                      data-selected={node.index === activeIndex}
                      style={{ left: `${node.rawPct}%` }}
                    />
                  ))}
                </div>
                <div className="chrono-axis-labels mono" aria-hidden="true">
                  <span>+0ms</span>
                  <span>{formatDeltaMs(Math.round(spanMs * 0.25))}</span>
                  <span>{formatDeltaMs(Math.round(spanMs * 0.5))}</span>
                  <span>{formatDeltaMs(Math.round(spanMs * 0.75))}</span>
                  <span>{formatDeltaMs(spanMs)}</span>
                </div>
              </div>
            </div>

            {/* Derived Simulator Execution & Parcel Tracks */}
            {showSimulatorReference && (
              <div className="chrono-sim-tracks" aria-label="Derived simulator flight and parcel tracks">
                <div className="chrono-sim-row">
                  <span className="chrono-track-label">
                    Simulator phases <small>(derived {(durationMs / 1000).toFixed(1)}s)</small>
                  </span>
                  <div className="chrono-phase-bar">
                    {simulatorPhaseWindows.map(phase => (
                      <div
                        key={phase.id}
                        className="chrono-phase-segment"
                        style={{ flex: phase.weight }}
                      >
                        <span>{phase.label}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="chrono-sim-row">
                  <span className="chrono-track-label">
                    Parcel state <small>(release @ {(durationMs / 2000).toFixed(1)}s)</small>
                  </span>
                  <div className="chrono-parcel-bar">
                    <div className="chrono-parcel-seg" data-state="carried">
                      <span>Secured in bay · Pad A → Pad B</span>
                    </div>
                    <span className="chrono-release-pin" title="Parcel released at Pad B (50% flight mark)">
                      <i aria-hidden="true" />
                      Release ({(durationMs / 2000).toFixed(1)}s)
                    </span>
                    <div className="chrono-parcel-seg" data-state="released">
                      <span>Released at Pad B</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 3. Split Inspection Region (~62:38): Black Box Ledger + Contextual Event Inspector */}
          <div className="trace-split">
            <section className="trace-ledger-panel" aria-labelledby="ledger-heading">
              <div className="trace-panel-head">
                <div>
                  <h2 id="ledger-heading">Black Box Ledger</h2>
                  <p className="trace-panel-sub">
                    ECDSA-signed chronological event log · click any row to inspect cryptographic links
                  </p>
                </div>
                <span className="module-tag mono">{records.length} records</span>
              </div>

              <div className="trace-table-scroll">
                <table className="trace-ledger-table" aria-label="Signed flight event ledger">
                  <thead>
                    <tr>
                      <th scope="col">Seq</th>
                      <th scope="col">Delta / UTC</th>
                      <th scope="col">Event</th>
                      <th scope="col">Recorded Payload</th>
                      <th scope="col" className="col-action">Inspect</th>
                    </tr>
                  </thead>
                  <tbody>
                    {chronoNodes.map(node => {
                      const [, , sequence, , kind, , value] = node.record.fields;
                      const isSelected = node.index === activeIndex;
                      return (
                        <tr
                          key={node.record.hash}
                          className="ledger-row"
                          data-selected={isSelected}
                          onClick={() => setSelectedIndex(node.index)}
                        >
                          <td className="mono ledger-seq">{String(sequence).padStart(2, '0')}</td>
                          <td className="mono ledger-time">
                            <strong>{formatDeltaMs(node.deltaMs)}</strong>
                            <span>{node.isoTime.slice(11, 23)} UTC</span>
                          </td>
                          <td>
                            <div className="ledger-event-cell">
                              <span className="ledger-event-kind">{kind}</span>
                              <span className="category-tag" data-category={node.meta.category.toLowerCase()}>
                                {node.meta.category}
                              </span>
                            </div>
                          </td>
                          <td className="mono ledger-payload">
                            {formatCompactPayload(kind, value)}
                          </td>
                          <td className="col-action">
                            <button
                              type="button"
                              className="ledger-inspect-btn"
                              aria-pressed={isSelected}
                              aria-label={`Inspect event ${sequence}: ${kind}`}
                              onClick={event => {
                                event.stopPropagation();
                                setSelectedIndex(node.index);
                              }}
                            >
                              {isSelected ? 'Active' : 'Inspect'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <aside className="trace-inspector-panel" aria-labelledby="inspector-heading">
              {selectedRecord && selectedNode && (() => {
                const [schemaVersion, flightId, sequence, , kind, actionId, value, previousHash] =
                  selectedRecord.fields;
                const checkpointNote =
                  sequence === 3
                    ? 'Anchored at Checkpoint 1 (events 1–3)'
                    : sequence === 5
                      ? 'Anchored at Checkpoint 2 (final chain head)'
                      : null;

                const isCameraEvent =
                  kind === 'Camera captured' && String(value) === result.anchor?.frame;

                const rawRecordJson = JSON.stringify(
                  {
                    fields: selectedRecord.fields,
                    hash: selectedRecord.hash,
                    signature: selectedRecord.signature,
                  },
                  null,
                  2,
                );

                return (
                  <>
                    <div className="trace-panel-head inspector-head">
                      <div>
                        <p className="inspector-eyebrow mono">
                          EVENT {String(sequence).padStart(2, '0')} / {String(records.length).padStart(2, '0')} · {selectedNode.meta.phase.toUpperCase()}
                        </p>
                        <h2 id="inspector-heading">{kind}</h2>
                      </div>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => setHashExpanded(prev => !prev)}
                        aria-pressed={hashExpanded}
                      >
                        {hashExpanded ? 'Compact hashes' : 'Full hashes'}
                      </button>
                    </div>

                    <dl className="inspector-kv-list">
                      <div>
                        <dt>Recorded UTC time</dt>
                        <dd className="mono">{selectedNode.isoTime}</dd>
                      </div>
                      <div>
                        <dt>Elapsed delta</dt>
                        <dd className="mono">{formatDeltaMs(selectedNode.deltaMs)} (since Event 01)</dd>
                      </div>
                      <div>
                        <dt>Schema &amp; action</dt>
                        <dd className="mono">
                          {schemaVersion} · action #{actionId}
                        </dd>
                      </div>
                      <div>
                        <dt>Recorded payload</dt>
                        <dd className="kv-copy-row">
                          <code className="mono">{formatValue(value)}</code>
                          <CopyButton
                            value={String(value)}
                            label={`Copy payload value for event ${sequence}`}
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>Record SHA-256</dt>
                        <dd className="kv-copy-row">
                          <code className="mono">{formatHexPreview(selectedRecord.hash, hashExpanded)}</code>
                          <CopyButton
                            value={selectedRecord.hash}
                            label={`Copy SHA-256 hash for event ${sequence}`}
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>Previous hash link</dt>
                        <dd className="kv-copy-row">
                          <code className="mono">{formatHexPreview(previousHash, hashExpanded)}</code>
                          <CopyButton
                            value={previousHash}
                            label={`Copy previous hash link for event ${sequence}`}
                          />
                        </dd>
                      </div>
                      {checkpointNote && (
                        <div>
                          <dt>Chain anchor</dt>
                          <dd>{checkpointNote}</dd>
                        </div>
                      )}
                      <div>
                        <dt>Recorder ECDSA signature</dt>
                        <dd className="kv-copy-row">
                          <code className="mono">
                            {formatHexPreview(selectedRecord.signature, hashExpanded)}
                          </code>
                          <CopyButton
                            value={selectedRecord.signature}
                            label={`Copy ECDSA signature for event ${sequence}`}
                          />
                        </dd>
                      </div>
                      <div>
                        <dt>Flight ID</dt>
                        <dd className="kv-copy-row">
                          <code className="mono">{formatHexPreview(flightId, hashExpanded)}</code>
                          <CopyButton
                            value={flightId}
                            label={`Copy flight ID for event ${sequence}`}
                          />
                        </dd>
                      </div>
                      {result.anchor?.recorder && (
                        <div>
                          <dt>Recorder address</dt>
                          <dd className="kv-copy-row">
                            <code className="mono">
                              {formatHexPreview(result.anchor.recorder, hashExpanded)}
                            </code>
                            <CopyButton
                              value={result.anchor.recorder}
                              label="Copy recorder address"
                            />
                          </dd>
                        </div>
                      )}
                    </dl>

                    {isCameraEvent && (
                      <div className="inspector-camera-link">
                        <div className="inspector-subhead">
                          <span>Linked camera evidence</span>
                          <span className="mono">Digest matched</span>
                        </div>
                        <p>
                          Event #03 commits frame digest matching camera evidence ({result.vision?.name || 'Vision model'}: <strong>{findings[result.vision?.finding] || 'Unavailable'}</strong>).
                        </p>
                      </div>
                    )}

                    <details
                      className="inspector-raw-details"
                      open={rawOpen}
                      onToggle={event => setRawOpen(event.currentTarget.open)}
                    >
                      <summary>Raw signed event JSON</summary>
                      <div className="raw-json-wrap">
                        <div className="raw-json-bar">
                          <span className="mono">records[{selectedNode.index}]</span>
                          <CopyButton
                            value={rawRecordJson}
                            label={`Copy raw JSON for event ${sequence}`}
                          />
                        </div>
                        <pre className="raw-json-pre mono">{rawRecordJson}</pre>
                      </div>
                    </details>

                    {result.links?.length > 0 && (
                      <div className="chain-receipts">
                        <h3>Verified testnet receipts</h3>
                        <ul className="receipt-links">
                          {result.links.map(([label, url]) => (
                            <li key={label}>
                              <a href={url} target="_blank" rel="noreferrer">
                                {label}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                );
              })()}
            </aside>
          </div>

          {/* 4. Cryptographic Custody & Integrity Vault Bar */}
          <section
            className="trace-vault-bar"
            aria-label="Cryptographic custody and integrity controls"
            onKeyDown={event => {
              if (event.key === 'Escape' && keyOpen) {
                event.preventDefault();
                setKeyOpen(false);
                keyToggleBtnRef.current?.focus();
              }
            }}
          >
            <div className="vault-main-row">
              <div className="vault-status-cluster">
                <div
                  className="vault-integrity-pill"
                  data-state={tamperState.status}
                  role="status"
                  aria-live="polite"
                >
                  <StatusGlyph status={tamperState.status} />
                  <div className="vault-integrity-copy">
                    <strong>{vaultStatusTitle}</strong>
                    <span>{vaultStatusDetail}</span>
                  </div>
                </div>

                {flight && (
                  <div className="vault-seal-meta">
                    <span className="meta-label">Original AES-256-GCM seal</span>
                    <div className="code-with-copy">
                      <code className="mono">{formatHexPreview(flight.packetHash, false)}</code>
                      <CopyButton value={flight.packetHash} label="Copy full packet SHA-256 seal" />
                    </div>
                  </div>
                )}
              </div>

              {isLocalMission ? (
                <div className="vault-actions">
                  <button
                    ref={keyToggleBtnRef}
                    type="button"
                    className="btn-secondary-sm"
                    aria-expanded={keyOpen}
                    onClick={() => setKeyOpen(prev => !prev)}
                  >
                    {keyOpen ? 'Hide decryption key' : 'Local decryption key'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary-sm"
                    onClick={onCheckTamper}
                    disabled={busy}
                  >
                    Test integrity
                  </button>
                  <button
                    type="button"
                    className="btn-primary vault-download-btn"
                    onClick={onDownloadPacket}
                    disabled={busy}
                  >
                    Download flight record
                  </button>
                </div>
              ) : (
                <p className="vault-imported-note">
                  Published testnet bundle verified against configured receipts. Local tamper test and packet export apply to simulated runs.
                </p>
              )}
            </div>

            {keyOpen && isLocalMission && (
              <div className="vault-key-drawer" role="region" aria-label="Local decryption key">
                <div className="vault-key-text">
                  <strong>256-bit AES decryption key</strong>
                  <span>
                    Deliver separately from exported <code>flight.aran</code> when sharing custody with an investigator.
                  </span>
                </div>
                <div className="code-with-copy vault-key-value">
                  <code className="blackbox-key">{flight.key}</code>
                  <CopyButton value={flight.key} label="Copy local decryption key" />
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
});

export default FlightRecorder;
