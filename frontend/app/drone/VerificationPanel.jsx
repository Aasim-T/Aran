'use client';

import { useRef, useState } from 'react';

function FileDropField({ name, label, accept, hint, fileInfo, onFileSelected }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  function handleChange(event) {
    const file = event.target.files?.[0] ?? null;
    onFileSelected(name, file);
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file || !inputRef.current) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    inputRef.current.files = transfer.files;
    onFileSelected(name, file);
  }

  function handleClear() {
    if (!inputRef.current) return;
    inputRef.current.value = '';
    onFileSelected(name, null);
  }

  return (
    <div
      className="intake-field"
      data-dragging={dragging}
      data-filled={Boolean(fileInfo)}
      onDragOver={event => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <div className="intake-header">
        <label htmlFor={`file-${name}`}>
          {label} <span className="req-mark">Required</span>
        </label>
        <span className="intake-accept mono">{accept}</span>
      </div>

      <p className="intake-hint">{hint}</p>

      <input
        ref={inputRef}
        id={`file-${name}`}
        name={name}
        type="file"
        accept={accept}
        tabIndex={-1}
        aria-hidden="true"
        className="native-file-input"
        onChange={handleChange}
      />

      <div className="intake-control">
        {fileInfo ? (
          <div className="file-selected">
            <div className="file-meta">
              <strong title={fileInfo.name}>{fileInfo.name}</strong>
              <span className="mono">{(fileInfo.size / 1024).toFixed(1)} KB</span>
            </div>
            <div className="file-actions">
              <button
                type="button"
                className="btn-inline"
                onClick={() => inputRef.current?.click()}
              >
                Replace
              </button>
              <button type="button" className="btn-inline" onClick={handleClear}>
                Clear
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="file-trigger"
            onClick={() => inputRef.current?.click()}
          >
            Select or drop {accept} file
          </button>
        )}
      </div>
    </div>
  );
}

export default function VerificationPanel({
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
  const [files, setFiles] = useState({ packet: null, proof: null, deployment: null });
  const [showKey, setShowKey] = useState(false);

  function handleFileSelected(name, file) {
    setFiles(prev => ({
      ...prev,
      [name]: file ? { name: file.name, size: file.size } : null,
    }));
  }

  return (
    <section className="verification-workspace" aria-labelledby="verify-heading">
      <div className="workspace-header">
        <div>
          <h2 id="verify-heading">Published flight verification</h2>
          <p className="workspace-lead">
            Independently verify an encrypted flight bundle against Base Sepolia, Unichain Sepolia, and Reactive Lasna receipts directly in your browser.
          </p>
        </div>
        <span className="provenance-badge" data-provenance={imported ? 'onchain' : 'neutral'}>
          {imported ? 'Receipts verified' : 'Testnet verifier'}
        </span>
      </div>

      <div className="verification-grid">
        <form className="verify-form" onSubmit={onSubmit} noValidate>
          <div className="intake-grid">
            <FileDropField
              name="packet"
              label="Encrypted record"
              accept=".aran,.aegis,.rotorwitness"
              hint="AES-256-GCM flight packet containing the signed records and PNG frame."
              fileInfo={files.packet}
              onFileSelected={handleFileSelected}
            />
            <FileDropField
              name="proof"
              label="Verdict proof"
              accept=".json"
              hint="Transaction hashes and attested vision output (proof.json)."
              fileInfo={files.proof}
              onFileSelected={handleFileSelected}
            />
            <FileDropField
              name="deployment"
              label="Trusted deployment manifest"
              accept=".json"
              hint="Expected FlightRegistry, FlightEvidence, and FlightJudge contract addresses."
              fileInfo={files.deployment}
              onFileSelected={handleFileSelected}
            />

            <div className="intake-field key-field">
              <div className="intake-header">
                <label htmlFor="verify-decryption-key">
                  Decryption key <span className="req-mark">Required</span>
                </label>
                <span className="intake-accept mono">hex / 256-bit</span>
              </div>
              <p className="intake-hint">
                Used locally in Web Crypto to decrypt the packet. Never logged or transmitted off-device.
              </p>
              <div className="key-input-wrap">
                <input
                  id="verify-decryption-key"
                  type={showKey ? 'text' : 'password'}
                  value={keyValue}
                  onChange={event => onKeyChange(event.target.value)}
                  placeholder="0x…"
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn-inline"
                  onClick={() => setShowKey(prev => !prev)}
                  aria-label={showKey ? 'Hide decryption key' : 'Show decryption key'}
                >
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
          </div>

          <div className="verify-actions">
            <button type="submit" className="btn-primary" disabled={busy} aria-busy={busy && operation === 'verify'}>
              {busy && operation === 'verify' ? 'Verifying receipts…' : 'Verify against testnets'}
            </button>
            <span className="verify-rpc-note">
              Queries public Base Sepolia, Unichain Sepolia, and Reactive Lasna RPCs.
            </span>
          </div>

          {operation === 'verify' && status && (
            <p className="feedback-status" role="status">
              {status}{' '}
              {imported && (
                <button type="button" className="link-btn" onClick={onOpenRecorder}>
                  Inspect verified timeline
                </button>
              )}
            </p>
          )}
          {operation === 'verify' && error && (
            <p className="feedback-error" role="alert">
              {error}
            </p>
          )}

          {imported?.links?.length > 0 && (
            <div className="verified-receipts">
              <h3>Confirmed cross-chain receipts</h3>
              <ul className="receipt-links">
                {imported.links.map(([label, url]) => (
                  <li key={label}>
                    <a href={url} target="_blank" rel="noreferrer">
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </form>

        <aside className="reactive-architecture" aria-label="Cross-chain coordination architecture">
          <div className="arch-header">
            <h3>Reactive Network coordination</h3>
            <span className="arch-mode-tag">
              {imported ? 'Active proof matched' : 'Protocol architecture'}
            </span>
          </div>
          <p className="arch-intro">
            Instead of trusting the drone operator to hold and judge its own logs, Aran separates custody across three networks before rendering a verdict:
          </p>

          <ol className="chain-flow">
            <li className="chain-node" data-verified={Boolean(imported)}>
              <div className="node-meta">
                <span className="chain-name">Base Sepolia</span>
                <code className="contract-name">FlightRegistry.sol</code>
              </div>
              <p>
                Anchors flight checkpoints, seals the ciphertext bundle &amp; frame SHA-256, opens cases, and stores the final verdict callback.
              </p>
            </li>
            <li className="chain-node" data-verified={Boolean(imported)}>
              <div className="node-meta">
                <span className="chain-name">Unichain Sepolia</span>
                <code className="contract-name">FlightEvidence.sol</code>
              </div>
              <p>
                Receives independent release observations and EfficientDet-Lite0 vision attestations from distinct authorized accounts.
              </p>
            </li>
            <li className="chain-node" data-verified={Boolean(imported)}>
              <div className="node-meta">
                <span className="chain-name">Reactive Lasna</span>
                <code className="contract-name">FlightJudge.sol</code>
              </div>
              <p>
                Listens cross-chain, matches records by flight ID and action, closes incomplete cases via cron after the evidence window, and emits the authenticated callback to Base.
              </p>
            </li>
          </ol>

          <p className="arch-disclaimer">
            {imported
              ? 'All six steps above matched the supplied proof and trusted deployment manifest.'
              : 'No testnet transactions are initiated automatically. Supply a deployed proof bundle on the left to verify live testnet receipts.'}
          </p>
        </aside>
      </div>
    </section>
  );
}
