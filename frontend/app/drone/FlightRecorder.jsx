'use client';

import { useState } from 'react';

const findings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

const recordMeta = {
  'Flight started': { category: 'Operation', phase: 'Pad A launch' },
  'Drop intended': { category: 'Operation', phase: 'Pad B approach' },
  'Camera captured': { category: 'Camera', phase: 'Drop-zone snapshot' },
  'Actuator observed': { category: 'Actuator', phase: 'Parcel release' },
  'Flight closed': { category: 'Operation', phase: 'Pad A seal' },
};

function formatValue(kind, value) {
  if (typeof value === 'boolean') return value ? 'true (confirmed)' : 'false';
  if (typeof value === 'string' && value.startsWith('0x') && value.length > 20) {
    return value;
  }
  return value && typeof value === 'object' ? JSON.stringify(value) : String(value);
}

function CopyButton({ value, label }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className="copy-btn" onClick={handleCopy} aria-label={label}>
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export default function FlightRecorder({
  result,
  flight,
  imported,
  tamperState,
  busy,
  onCheckTamper,
  onDownloadPacket,
  onGoToMission,
}) {
  const records = result?.records ?? [];
  const provenanceLabel = imported
    ? 'Published testnet bundle (Base, Unichain, and Reactive Lasna verified)'
    : result
      ? 'Local browser-signed simulation (ephemeral demo wallet, verified locally)'
      : 'No active flight record';

  return (
    <section className="recorder-workspace" aria-labelledby="recorder-heading">
      <div className="workspace-header">
        <div>
          <h2 id="recorder-heading">Flight recorder &amp; evidence chronology</h2>
          <p className="workspace-lead">
            Compare the ordered flight-recorder hash chain, observer testimony, and vision inference bound to this mission.
          </p>
        </div>
        <span
          className="provenance-badge"
          data-provenance={imported ? 'onchain' : result ? 'local' : 'empty'}
        >
          {imported ? 'On-chain verified' : result ? 'Local simulation' : 'No record'}
        </span>
      </div>

      {!result ? (
        <div className="empty-workspace">
          <h3>No flight evidence recorded yet</h3>
          <p>
            Run a simulated delivery in Mission Control to generate ECDSA-signed flight events, or verify a published testnet bundle in Verification.
          </p>
          <button type="button" className="btn-primary" onClick={onGoToMission}>
            Go to Mission Control
          </button>
        </div>
      ) : (
        <div className="recorder-grid">
          <div className="chronology-column">
            <div className="custody-summary">
              <div className="custody-cell">
                <span className="meta-label">Provenance</span>
                <strong>{provenanceLabel}</strong>
              </div>
              <div className="custody-cell">
                <span className="meta-label">{result.decision ? "Reported action" : "Observer report"}</span>
                <strong>
                  {result.decision ? (result.decision.reported ? "Release reported" : "Parcel held") : result.witness
                    ? result.witness.released
                      ? 'Release observed'
                      : 'No release observed'
                    : 'Report missing'}
                </strong>
              </div>
              <div className="custody-cell">
                <span className="meta-label">Vision report</span>
                <strong>{findings[result.vision?.finding] || 'Report missing'}</strong>
              </div>
              <div className="custody-cell">
                <span className="meta-label">Model</span>
                <strong>{result.vision?.name || 'Unavailable'}</strong>
              </div>
            </div>

            <div className="timeline-header">
              {result.decision && <span className="meta-label">Authorization: {result.decision.status}</span>}
              <h3>Signed event chain</h3>
              <span className="mono">{records.length} linked records</span>
            </div>

            <ol className="event-chain">
              {records.map(record => {
                const [, flightId, sequence, time, kind, actionId, value, previousHash] = record.fields;
                const meta = recordMeta[kind] || { category: 'Event', phase: 'Flight' };
                const isoTime = new Date(time).toISOString();
                return (
                  <li key={record.hash} className="event-item" data-category={meta.category.toLowerCase()}>
                    <details>
                      <summary>
                        <span className="seq-badge mono">{String(sequence).padStart(2, '0')}</span>
                        <span className="category-tag">{meta.category}</span>
                        <span className="event-kind">{kind}</span>
                        <span className="event-phase">{meta.phase}</span>
                        <time dateTime={isoTime}>{isoTime.slice(11, 23)} UTC</time>
                      </summary>
                      <div className="event-details">
                        <div className="detail-row">
                          <span>Flight ID</span>
                          <div className="code-with-copy">
                            <code>{flightId}</code>
                            <CopyButton value={flightId} label={`Copy flight ID for event ${sequence}`} />
                          </div>
                        </div>
                        <div className="detail-row">
                          <span>Payload (action #{actionId})</span>
                          <code>{formatValue(kind, value)}</code>
                        </div>
                        <div className="detail-row">
                          <span>Record SHA-256</span>
                          <div className="code-with-copy">
                            <code>{record.hash}</code>
                            <CopyButton value={record.hash} label={`Copy SHA-256 hash for event ${sequence}`} />
                          </div>
                        </div>
                        <div className="detail-row">
                          <span>Previous link</span>
                          <code>{previousHash}</code>
                        </div>
                        <div className="detail-row">
                          <span>Recorder ECDSA signature</span>
                          <div className="code-with-copy">
                            <code>{record.signature}</code>
                            <CopyButton value={record.signature} label={`Copy signature for event ${sequence}`} />
                          </div>
                        </div>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ol>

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
          </div>

          <aside className="seal-column" aria-label="Evidence sealing and tamper verification">
            <div className="seal-panel">
              <h3>Encrypted packet &amp; integrity</h3>
              <p className="seal-explain">
                Aran seals the flight ID, signer address, 512 × 512 PNG frame, and all signed records inside an AES-256-GCM encrypted packet (<code>flight.aran</code>) anchored by its SHA-256 digest.
              </p>

              <div className="integrity-status" data-state={tamperState.status} role="status" aria-live="polite">
                <span className="meta-label">Integrity status</span>
                <strong>{tamperState.title}</strong>
                <p>{tamperState.detail}</p>
              </div>

              {flight && !imported ? (
                <div className="seal-actions">
                  <div className="digest-box">
                    <span className="meta-label">Packet SHA-256 seal</span>
                    <div className="code-with-copy">
                      <code>{flight.packetHash}</code>
                      <CopyButton value={flight.packetHash} label="Copy packet SHA-256 seal" />
                    </div>
                  </div>

                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onCheckTamper}
                    disabled={busy}
                  >
                    Test one-byte tampering
                  </button>

                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onDownloadPacket}
                    disabled={busy}
                  >
                    Download encrypted record (.aran)
                  </button>

                  <details className="key-disclosure">
                    <summary>Local decryption key</summary>
                    <p className="key-note">
                      Keep this 256-bit AES key separate from <code>flight.aran</code> when sharing custody with an investigator.
                    </p>
                    <div className="code-with-copy">
                      <code className="blackbox-key">{flight.key}</code>
                      <CopyButton value={flight.key} label="Copy local decryption key" />
                    </div>
                  </details>
                </div>
              ) : (
                <p className="seal-note">
                  This record was imported and verified against published testnet receipts. Local packet export and one-byte tamper simulation apply to flights generated in Mission Control.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
