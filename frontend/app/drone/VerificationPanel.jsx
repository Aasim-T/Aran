'use client';

import { memo, useRef, useState } from 'react';
import { outcomes, reasons } from '../../lib/blackbox/evidence.mjs';
import {
  TOPOLOGY_NODES,
  classifyError,
  formatFileSize,
  inspectClientFile,
  validateHexKeyFormat,
} from '../../lib/blackbox/verification-helpers.mjs';

function assignInputFiles(input, file) {
  if (!input || !file || typeof DataTransfer === 'undefined') return;
  const transfer = new DataTransfer();
  transfer.items.add(file);
  input.files = transfer.files;
}

function clearInputFiles(input) {
  if (!input) return;
  input.value = '';
}

function IntakeRow({
  index,
  id,
  name,
  label,
  accept,
  acceptLabel,
  placeholder,
  file,
  check,
  onSelectFile,
  disabled,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const openPicker = () => inputRef.current?.click();

  const handleChange = (event) => {
    const nextFile = event.target.files?.[0] || null;
    onSelectFile(nextFile);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = event.dataTransfer?.files?.[0];
    if (!dropped) return;
    assignInputFiles(inputRef.current, dropped);
    onSelectFile(dropped);
  };

  const handleClear = () => {
    clearInputFiles(inputRef.current);
    onSelectFile(null);
  };

  const stateAttr = check?.state === 'invalid' ? 'invalid' : file ? 'supplied' : 'empty';

  return (
    <div
      className="intake-row"
      data-dragging={dragging ? 'true' : undefined}
      data-state={stateAttr}
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="file"
        accept={accept}
        className="native-file-input"
        onChange={handleChange}
      />

      <div className="intake-row-top">
        <div className="intake-row-title">
          <span className="intake-index mono">{index}</span>
          <label htmlFor={id}>{label}</label>
        </div>
        <span
          className="intake-accept mono"
          data-tone={check?.state === 'formatted' ? 'formatted' : check?.state === 'invalid' ? 'invalid' : undefined}
        >
          {check?.state === 'formatted' ? check.message : acceptLabel}
        </span>
      </div>

      {file ? (
        <div className="file-selected compact-file-selected">
          <div className="file-meta">
            <strong title={file.name}>{file.name}</strong>
            <span className="mono">{formatFileSize(file.size)}</span>
          </div>
          <div className="file-actions">
            <button type="button" className="btn-ghost-sm" onClick={openPicker} disabled={disabled}>
              Replace
            </button>
            <button type="button" className="btn-ghost-sm" onClick={handleClear} disabled={disabled}>
              Clear
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="file-trigger compact-trigger" onClick={openPicker} disabled={disabled}>
          {placeholder}
        </button>
      )}

      {check?.state === 'invalid' && (
        <p className="intake-feedback" data-tone="invalid">
          {check.message}
        </p>
      )}
    </div>
  );
}

const VerificationPanel = memo(function VerificationPanel({
  keyValue,
  onKeyChange,
  busy,
  operation,
  status,
  error,
  imported,
  onSubmit,
  onOpenRecorder,
}) {
  const [packetFile, setPacketFile] = useState(null);
  const [proofFile, setProofFile] = useState(null);
  const [deploymentFile, setDeploymentFile] = useState(null);
  const [checks, setChecks] = useState({ packet: null, proof: null, deployment: null });
  const [showKey, setShowKey] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState('lasna');

  const formRef = useRef(null);
  const nodeBtnRefs = useRef([]);

  const handleTopologyKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % TOPOLOGY_NODES.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + TOPOLOGY_NODES.length) % TOPOLOGY_NODES.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TOPOLOGY_NODES.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    setSelectedNodeId(TOPOLOGY_NODES[nextIndex].id);
    nodeBtnRefs.current[nextIndex]?.focus();
  };
  const verifying = busy && operation === 'verify';
  const hasKey = Boolean(keyValue.trim());
  const keyCheck = validateHexKeyFormat(keyValue);
  const readyCount = [packetFile, proofFile, deploymentFile, hasKey].filter(Boolean).length;
  const receiptLinks = (imported?.links ?? []).map(([label, url]) => ({ label, url }));
  const receiptsVerified = receiptLinks.length > 0;

  const selectedNode = TOPOLOGY_NODES.find((node) => node.id === selectedNodeId) || TOPOLOGY_NODES[2];
  const nodeLinks = receiptsVerified
    ? receiptLinks.filter((link) => {
        const lowerLabel = link.label.toLowerCase();
        return selectedNode.linkKeys.some((k) => lowerLabel.includes(k));
      })
    : [];

  const handleFileChange = (field, setter) => async (file) => {
    setter(file);
    if (!file) {
      setChecks((prev) => ({ ...prev, [field]: null }));
      return;
    }
    const result = await inspectClientFile(field, file);
    setChecks((prev) => ({ ...prev, [field]: result }));
  };

  const handleResetAll = () => {
    formRef.current?.querySelectorAll('input[type="file"]').forEach((input) => {
      clearInputFiles(input);
    });
    setPacketFile(null);
    setProofFile(null);
    setDeploymentFile(null);
    setChecks({ packet: null, proof: null, deployment: null });
    onKeyChange('');
  };

  const errorMeta = error && !verifying ? classifyError(error) : null;
  const verdictText = imported ? outcomes[imported.outcome] || 'Unknown outcome' : '';
  const reasonText = imported ? reasons[imported.reason] || 'No rule reason recorded' : '';
  const verdictTone = imported?.outcome === 1 ? 'danger' : imported?.outcome === 2 ? 'success' : 'warning';

  const nodeVerified = (nodeId) => {
    if (!receiptsVerified) return false;
    if (nodeId === 'lasna') return true;
    if (nodeId === 'base-seal') {
      return receiptLinks.some((link) => /seal|case/i.test(link.label));
    }
    if (nodeId === 'unichain') {
      return receiptLinks.some((link) => /observer|vision/i.test(link.label));
    }
    if (nodeId === 'base-callback') {
      return receiptLinks.some((link) => /callback/i.test(link.label));
    }
    return false;
  };

  return (
    <section className="panel verify-workspace" aria-labelledby="verify-heading">
      <header className="verify-head">
        <div>
          <p className="verify-eyebrow">INDEPENDENT CROSS-CHAIN AUDIT</p>
          <h1 id="verify-heading">Published Verification</h1>
          <p className="verify-subtitle">Examine published flight evidence and verdicts.</p>
        </div>
        <span className="verify-surface-badge mono" data-verified={receiptsVerified ? 'true' : undefined}>
          {receiptsVerified ? 'Receipts verified' : 'Testnet verifier'}
        </span>
      </header>

      <div className="verification-layout">
        <article className="reactive-architecture" aria-labelledby="arch-heading">
          <div className="verify-panel-head">
            <div>
              <p className="verify-eyebrow">CROSS-CHAIN TOPOLOGY</p>
              <h2 id="arch-heading">Reactive Coordination</h2>
            </div>
            <span className="verify-surface-badge mono" data-verified={receiptsVerified ? 'true' : undefined}>
              {receiptsVerified ? 'Receipts matched' : 'Reference architecture'}
            </span>
          </div>

          <div className="verify-topology" role="group" aria-label="Cross-chain verification architecture">
            <div className="topology-sources">
              {TOPOLOGY_NODES.slice(0, 2).map((node, idx) => {
                const active = selectedNodeId === node.id;
                const matched = nodeVerified(node.id);
                return (
                  <button
                    key={node.id}
                    ref={(el) => {
                      nodeBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    className="topo-node"
                    data-network={node.network}
                    data-active={active ? 'true' : undefined}
                    data-verified={matched ? 'true' : undefined}
                    aria-pressed={active}
                    onClick={() => setSelectedNodeId(node.id)}
                    onKeyDown={(event) => handleTopologyKeyDown(event, idx)}
                  >
                    <div className="topo-node-top">
                      <span className="topo-step mono">{node.step}</span>
                      <span className="topo-chain">{node.chain}</span>
                      <span className="topo-chain-id mono">{node.chainId}</span>
                    </div>
                    <strong className="topo-title">{node.title}</strong>
                    <span className="topo-contract mono">{node.contract}</span>
                  </button>
                );
              })}
            </div>

            <div className="topo-bridge topo-bridge-sources" aria-hidden="true">
              <svg viewBox="0 0 400 22" className="topo-bridge-svg" preserveAspectRatio="none">
                <path
                  d="M 100 0 V 10 H 300 V 0 M 200 10 V 20"
                  fill="none"
                  stroke={receiptsVerified ? '#6FD6AE' : '#3D4858'}
                  strokeWidth="1.5"
                />
                <path
                  d="M 195 15 L 200 21 L 205 15"
                  fill="none"
                  stroke={receiptsVerified ? '#6FD6AE' : '#9DBBFF'}
                  strokeWidth="1.5"
                />
              </svg>
              <span className="topo-edge-label mono">
                FlightSealed + CaseOpened (84532) / Observation + Vision (1301)
              </span>
            </div>

            {(() => {
              const hub = TOPOLOGY_NODES[2];
              const active = selectedNodeId === hub.id;
              const matched = nodeVerified(hub.id);
              return (
                <button
                  ref={(el) => {
                    nodeBtnRefs.current[2] = el;
                  }}
                  type="button"
                  className="topo-node topo-node-hub"
                  data-network={hub.network}
                  data-active={active ? 'true' : undefined}
                  data-verified={matched ? 'true' : undefined}
                  aria-pressed={active}
                  onClick={() => setSelectedNodeId(hub.id)}
                  onKeyDown={(event) => handleTopologyKeyDown(event, 2)}
                >
                  <div className="topo-node-top">
                    <span className="topo-step mono">{hub.step}</span>
                    <span className="topo-chain">{hub.chain}</span>
                    <span className="topo-chain-id mono">Chain {hub.chainId} · Rule v1 · 90s cron</span>
                  </div>
                  <strong className="topo-title">{hub.title}</strong>
                  <span className="topo-contract mono">
                    {hub.contract} — Cross-chain log matcher &amp; verdict evaluation
                  </span>
                </button>
              );
            })()}

            <div className="topo-bridge" aria-hidden="true">
              <svg viewBox="0 0 400 20" className="topo-bridge-svg" preserveAspectRatio="none">
                <path
                  d="M 200 0 V 17"
                  fill="none"
                  stroke={receiptsVerified ? '#6FD6AE' : '#3D4858'}
                  strokeWidth="1.5"
                />
                <path
                  d="M 195 13 L 200 19 L 205 13"
                  fill="none"
                  stroke="#6FD6AE"
                  strokeWidth="1.5"
                />
              </svg>
              <span className="topo-edge-label mono" data-accent="callback">
                Authenticated Reactive callback → publishVerdict
              </span>
            </div>

            {(() => {
              const dest = TOPOLOGY_NODES[3];
              const active = selectedNodeId === dest.id;
              const matched = nodeVerified(dest.id);
              return (
                <button
                  key={dest.id}
                  ref={(el) => {
                    nodeBtnRefs.current[3] = el;
                  }}
                  type="button"
                  className="topo-node topo-node-dest"
                  data-network={dest.network}
                  data-active={active ? 'true' : undefined}
                  data-verified={matched ? 'true' : undefined}
                  aria-pressed={active}
                  onClick={() => setSelectedNodeId(dest.id)}
                  onKeyDown={(event) => handleTopologyKeyDown(event, 3)}
                >
                  <div className="topo-node-top">
                    <span className="topo-step mono">{dest.step}</span>
                    <span className="topo-chain">{dest.chain}</span>
                    <span className="topo-chain-id mono">{dest.chainId}</span>
                  </div>
                  <strong className="topo-title">{dest.title}</strong>
                  <span className="topo-contract mono">{dest.contract} — Published Verdict Registry</span>
                </button>
              );
            })()}
          </div>

          <section className="verify-inspector" aria-live="polite" aria-label="Selected network specification">
            <div className="verify-inspector-head">
              <div className="verify-inspector-title">
                <span className="inspector-badge mono" data-network={selectedNode.network}>
                  {selectedNode.chain} ({selectedNode.chainId})
                </span>
                <h3>{selectedNode.contract} — {selectedNode.title}</h3>
              </div>
              <span className="verify-surface-badge mono" data-verified={nodeVerified(selectedNode.id) ? 'true' : undefined}>
                {nodeVerified(selectedNode.id) ? 'Receipt matched' : 'Reference spec'}
              </span>
            </div>
            <p className="verify-inspector-summary">{selectedNode.summary}</p>
            <div className="verify-inspector-meta">
              <div className="verify-inspector-block">
                <span className="verify-inspector-label">Emitted events / triggers</span>
                <div className="verify-inspector-chips">
                  {selectedNode.events.map((evt) => (
                    <span key={evt} className="verify-inspector-chip mono">{evt}</span>
                  ))}
                </div>
              </div>
              <div className="verify-inspector-block">
                <span className="verify-inspector-label">Trust &amp; authorization rule</span>
                <p className="verify-inspector-trust">{selectedNode.trust}</p>
              </div>
            </div>
            {nodeLinks.length > 0 && (
              <div className="receipt-links">
                {nodeLinks.map((link) => (
                  <a key={link.label + link.url} href={link.url} target="_blank" rel="noreferrer" className="mono">
                    {link.label} ↗
                  </a>
                ))}
              </div>
            )}
          </section>

          <p className="verify-arch-note">
            Topology documents reference contract roles; nodes mark verified only after matching live testnet receipts.
          </p>
        </article>

        <form ref={formRef} className="verify-form" onSubmit={onSubmit} noValidate>
          <div className="verify-panel-head">
            <div>
              <p className="verify-eyebrow">EVIDENCE BUNDLE</p>
              <h2>Evidence Intake</h2>
            </div>
            <span className="verify-surface-badge mono" data-ready={readyCount === 4 ? 'true' : undefined}>
              {readyCount} / 4 inputs supplied
            </span>
          </div>

          <div className="intake-ledger">
            <IntakeRow
              index="01"
              id="verify-packet"
              name="packet"
              label="Encrypted flight record"
              accept=".aran,.aegis,.rotorwitness"
              acceptLabel=".aran / .aegis"
              placeholder="Select or drop encrypted record"
              file={packetFile}
              check={checks.packet}
              onSelectFile={handleFileChange('packet', setPacketFile)}
              disabled={busy}
            />

            <IntakeRow
              index="02"
              id="verify-proof"
              name="proof"
              label="Published verdict proof"
              accept=".json"
              acceptLabel=".json"
              placeholder="Select or drop proof.json"
              file={proofFile}
              check={checks.proof}
              onSelectFile={handleFileChange('proof', setProofFile)}
              disabled={busy}
            />

            <IntakeRow
              index="03"
              id="verify-deployment"
              name="deployment"
              label="Trusted deployment manifest"
              accept=".json"
              acceptLabel=".json"
              placeholder="Select or drop deployment.json"
              file={deploymentFile}
              check={checks.deployment}
              onSelectFile={handleFileChange('deployment', setDeploymentFile)}
              disabled={busy}
            />

            <div className="intake-row intake-key-row" data-state={keyCheck?.state || (hasKey ? 'supplied' : 'empty')}>
              <div className="intake-row-top">
                <div className="intake-row-title">
                  <span className="intake-index mono">04</span>
                  <label htmlFor="verify-decryption-key">Decryption key</label>
                </div>
                <span
                  className="intake-accept mono"
                  data-tone={keyCheck?.state === 'formatted' ? 'formatted' : keyCheck?.state === 'invalid' ? 'invalid' : undefined}
                >
                  {keyCheck?.state === 'formatted' ? keyCheck.message : 'AES-256-GCM · hex'}
                </span>
              </div>

              <div className="key-input-wrap">
                <input
                  id="verify-decryption-key"
                  type={showKey ? 'text' : 'password'}
                  value={keyValue}
                  onChange={(event) => onKeyChange(event.target.value)}
                  placeholder="0x... (local Web Crypto only)"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => setShowKey((current) => !current)}
                  aria-label={showKey ? 'Hide decryption key' : 'Show decryption key'}
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
                {hasKey && (
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={() => onKeyChange('')}
                    disabled={busy}
                    aria-label="Clear decryption key"
                  >
                    Clear
                  </button>
                )}
              </div>

              {keyCheck?.state === 'invalid' ? (
                <p className="intake-feedback" data-tone="invalid">
                  {keyCheck.message}
                </p>
              ) : (
                <p className="intake-hint-inline">
                  Used strictly in browser memory to decrypt the record; never stored or sent off-device.
                </p>
              )}
            </div>
          </div>

          <div className="verify-actions">
            <button type="submit" className="btn-primary verify-submit-btn" disabled={busy}>
              {verifying ? 'Verifying against testnets...' : 'Verify against testnets'}
            </button>
            {readyCount > 0 && (
              <button type="button" className="btn-tertiary-sm" onClick={handleResetAll} disabled={busy}>
                Clear inputs
              </button>
            )}
          </div>
          <p className="verify-rpc-note">
            Queries public Base Sepolia, Unichain Sepolia, and Reactive Lasna RPCs.
          </p>
        </form>

        <section className="verify-results-panel" aria-live="polite" aria-label="Verification status and results">
          {verifying ? (
            <div className="verify-status-banner" data-tone="pending">
              <div className="verify-status-main">
                <span className="verify-status-dot" data-tone="pending" aria-hidden="true" />
                <div>
                  <p className="verify-eyebrow">VERIFICATION IN PROGRESS</p>
                  <h3>Querying public testnets &amp; checking custody</h3>
                  <p>{status || 'Fetching public Base Sepolia, Unichain Sepolia, and Reactive Lasna receipts...'}</p>
                </div>
              </div>
            </div>
          ) : imported ? (
            <div className="verify-verified-wrap">
              <div className="verify-verified-grid">
                <div className="verify-proof-card" data-tone="success">
                  <div className="verify-card-top">
                    <span className="verify-eyebrow">PROOF &amp; CUSTODY INTEGRITY</span>
                    <span className="verify-surface-badge mono" data-verified="true">Receipts matched</span>
                  </div>
                  <h3>Published evidence verified</h3>
                  <p>
                    AES-256-GCM decryption, SHA-256 hash chain ({imported.records.length} signed events), and public
                    testnet receipts matched the published deployment.
                  </p>
                </div>

                <div className="verify-verdict-card" data-tone={verdictTone}>
                  <div className="verify-card-top">
                    <span className="verify-eyebrow">EVALUATED SAFETY-RULE OUTCOME</span>
                    <span className="verify-surface-badge mono" data-verdict-tone={verdictTone}>
                      Rule v1 Verdict
                    </span>
                  </div>
                  <h3>{verdictText}</h3>
                  <p>
                    Finding reason: <strong>{reasonText}</strong>
                    {imported.witness ? ` · Release ${imported.witness.released ? 'observed' : 'not observed'}` : ''}
                    {imported.vision ? ` · Vision finding #${imported.vision.finding}` : ''}
                  </p>
                </div>
              </div>

              <div className="verify-verified-footer">
                {receiptsVerified && (
                  <div className="receipt-links">
                    {receiptLinks.map((link) => (
                      <a key={link.label + link.url} href={link.url} target="_blank" rel="noreferrer" className="mono">
                        {link.label} ↗
                      </a>
                    ))}
                  </div>
                )}
                <button type="button" className="btn-secondary-sm" onClick={onOpenRecorder}>
                  Inspect verified timeline in Flight Recorder
                </button>
              </div>
            </div>
          ) : errorMeta ? (
            <div className="verify-status-banner" data-tone={errorMeta.tone}>
              <div className="verify-status-main">
                <span className="verify-status-dot" data-tone={errorMeta.tone} aria-hidden="true" />
                <div>
                  <p className="verify-eyebrow">VERIFICATION UNSUCCESSFUL · {errorMeta.label.toUpperCase()}</p>
                  <h3>Verification unsuccessful</h3>
                  <p>{error}</p>
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary-sm"
                onClick={() => formRef.current?.requestSubmit()}
                disabled={busy}
              >
                Retry verification
              </button>
            </div>
          ) : (
            <div className="verify-status-banner" data-tone="neutral">
              <div className="verify-status-main">
                <span className="verify-status-dot" data-tone="neutral" aria-hidden="true" />
                <div>
                  <p className="verify-eyebrow">STANDBY · {readyCount} OF 4 INPUTS SUPPLIED</p>
                  <h3>
                    {readyCount === 4 ? 'Bundle ready for public verification' : 'Awaiting required artifacts'}
                  </h3>
                  <p>
                    Supply the encrypted record, proof.json, trusted deployment manifest, and local AES-GCM key to
                    independently decrypt records and verify receipts across Base Sepolia, Unichain Sepolia, and Reactive
                    Lasna.
                  </p>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </section>
  );
});

export default VerificationPanel;
