'use client';

import { useEffect, useRef, useState } from 'react';

const tiers = [
  ['Normal', 'Vault protected', 'Standard withdrawal limits and allowance controls are in effect.'],
  ['Throttled', 'Withdrawals throttled', 'The withdrawal cap is reduced to 25% with a 30-second cooldown.'],
  ['Reserve rebalance', 'Reserve defense active', 'Operator actions are locked. The protocol requests a 25% reserve transfer.'],
  ['Frozen', 'Vault frozen', 'Withdrawals are blocked. The protocol requests a sweep to the cold reserve.'],
];

const demo = {
  tier: 0,
  vaultEpoch: '1',
  threatScore: 20,
  outflowPoints: 20,
  marketPoints: 0,
  approvalPoints: 0,
  testAssetBalance: '2485000000000000000000',
};

const history = [0, 0, 0, 0, 0, 0, 20, 20, 0, 0, 0, 0, 0, 20, 20, 20, 0, 0, 0, 0, 0, 0, 20, 20, 20];
const views = { overview: 'Overview', activity: 'Activity log', tiers: 'Defense tiers' };

function readSnapshot(json) {
  // Preserve full-width integers emitted as JSON numbers by the Python CLI.
  const data = JSON.parse(json.replace(/^\uFEFF/, '').replace(
    /("(?:testAssetBalance|vaultEpoch)"\s*:\s*)(\d+)(?=\s*[,}])/g,
    '$1"$2"',
  ));

  const unsigned = value => typeof value === 'string' && /^\d+$/.test(value);
  const limits = { tier: 3, threatScore: 100, outflowPoints: 255, marketPoints: 255, approvalPoints: 255 };
  if (!data || !unsigned(data.testAssetBalance) || !unsigned(data.vaultEpoch)) {
    throw new Error('Invalid snapshot');
  }
  for (const [key, max] of Object.entries(limits)) {
    if (!Number.isInteger(data[key]) || data[key] < 0 || data[key] > max) {
      throw new Error('Invalid snapshot');
    }
  }
  return data;
}

function formatBalance(raw) {
  const units = BigInt(raw);
  const scale = 10n ** 18n;
  const whole = (units / scale).toLocaleString('en-US');
  const fraction = String(units % scale).padStart(18, '0').replace(/0+$/, '');
  return fraction ? [whole, fraction].join('.') : whole;
}


function RiskTimeline({ isDemo }) {
  const [hours, setHours] = useState(24);
  const samples = history.slice(-(hours + 1));

  return (
    <section className="glass card timeline" aria-labelledby="timeline-title">
      <div className="card-heading">
        <div><h2 id="timeline-title">Risk timeline</h2><p>Hourly threat score</p></div>
        {isDemo && (
          <select aria-label="Timeline period" value={hours} onChange={event => setHours(Number(event.target.value))}>
            <option value={24}>24 hours</option>
            <option value={6}>6 hours</option>
          </select>
        )}
      </div>
      {isDemo ? (
        <>
          <div className="chart" aria-hidden="true">
            <div className="chart-scale"><span>100</span><span>50</span><span>0</span></div>
            <div className="chart-grid">
              {samples.map((score, index) => (
                <div key={index} className="chart-column" title={`${hours - index}h ago · ${score} / 100`}>
                  <span style={{ '--score': `${score}%` }} />
                </div>
              ))}
            </div>
            <div className="chart-time"><span>−{hours}h</span><span>−{hours / 2}h</span><span>Now</span></div>
          </div>
          <details>
            <summary>View sample values</summary>
            <table>
              <thead><tr><th scope="col">Sample time</th><th scope="col">Threat score</th></tr></thead>
              <tbody>
                {[...samples].reverse().map((score, index) => (
                  <tr key={index}><th scope="row">{index === 0 ? 'Now' : `${index}h ago`}</th><td>{score} / 100</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : <p className="empty">This snapshot contains a single reading. Historical samples are unavailable.</p>}
    </section>
  );
}

function SignalBreakdown({ data }) {
  const signals = [
    ['Vault outflow', data.outflowPoints],
    ['Market movement', data.marketPoints],
    ['Watched approval', data.approvalPoints],
  ];

  return (
    <section className="glass card">
      <h2>Signal breakdown</h2>
      <p>Points contributing to the threat score</p>
      <ul className="signals">
        {signals.map(([label, points]) => (
          <li key={label}>
            <div><span>{label}</span><strong>{points} <small>pts</small></strong></div>
            <meter aria-label={label} min={0} max={Math.max(100, points)} value={points} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function VaultDetails({ data, tier }) {
  return (
    <section className="glass card">
      <h2>Vault details</h2>
      <dl className="vault-details">
        <div><dt>Vault balance</dt><dd className="balance">{formatBalance(data.testAssetBalance)} <small>demo tokens</small></dd></div>
        <div><dt>Defense tier</dt><dd>{data.tier} / {tier}</dd></div>
        <div><dt>Vault epoch</dt><dd>{data.vaultEpoch}</dd></div>
      </dl>
    </section>
  );
}

export default function Dashboard() {
  const [snapshot, setSnapshot] = useState(null);
  const [view, setView] = useState('overview');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInput = useRef(null);
  const data = snapshot ?? demo;
  const [tier, status, description] = tiers[data.tier];

  useEffect(() => {
    function syncView() {
      const hash = window.location.hash.slice(1);
      setView(Object.hasOwn(views, hash) ? hash : 'overview');
    }
    syncView();
    window.addEventListener('hashchange', syncView);
    return () => window.removeEventListener('hashchange', syncView);
  }, []);

  async function importSnapshot(event) {
    const file = event.currentTarget.files[0];
    event.currentTarget.value = '';
    if (!file) return;
    setImporting(true);
    setError('');
    try {
      setSnapshot(readSnapshot(await file.text()));
      window.location.hash = 'overview';
    } catch {
      setError('Could not read this snapshot. Choose JSON from testnet.py status.');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <a className="brand" href="#overview"><span className="brand-mark" aria-hidden="true">A</span>AEGIS</a>
        <div className="workspace"><span className="network">Base Sepolia</span><span>{snapshot ? 'Imported snapshot' : 'Demo workspace'}</span></div>
        <div className="actions">
          {snapshot && (
            <button type="button" disabled={importing} onClick={() => { setSnapshot(null); setError(''); }}>
              Use demo data
            </button>
          )}
          <button className="primary" type="button" disabled={importing} onClick={() => fileInput.current.click()}>
            {importing ? 'Importing snapshot' : 'Import snapshot'}
          </button>
        </div>
        <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={importSnapshot} />
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="workspace-grid">
        <aside>
          <nav className="glass nav" aria-label="Dashboard">
            <ul>
              {Object.entries(views).map(([id, label]) => (
                <li key={id}><a href={`#${id}`} aria-current={view === id ? 'page' : undefined}>{label}</a></li>
              ))}
            </ul>
          </nav>
        </aside>
        <main>
          <section id="overview" hidden={view !== 'overview'}>
            <div className="glass hero" data-tier={data.tier}>
              <div className="hero-art" aria-hidden="true" />
              <div className="hero-copy">
                <h1>Vault overview</h1>
                <div className="status">{status}</div>
                <p>{description}</p>
              </div>
              <div className="score">
                <div className="dial" aria-hidden="true" style={{ '--score': `${data.threatScore}%` }}>
                  <span>{data.threatScore}<small>/ 100</small></span>
                </div>
                <div>Threat score<span className="sr-only"> {data.threatScore} out of 100</span></div>
              </div>
            </div>
            <div className="cards">
              <VaultDetails data={data} tier={tier} />
              <SignalBreakdown data={data} />
              <RiskTimeline isDemo={!snapshot} />
            </div>
          </section>
          <section className="glass detail" id="activity" hidden={view !== 'activity'}>
            <h1>Activity log</h1>
            {snapshot ? <p>Snapshot imported at defense tier {data.tier} with threat score {data.threatScore}.</p> : (
              <ul className="activity">
                <li><time>2h ago</time><div><strong>Vault outflow observed</strong><p>Outflow contributed 20 points to the threat score.</p></div></li>
                <li><time>8h ago</time><div><strong>Outflow signal expired</strong><p>The threat score returned to zero.</p></div></li>
                <li><time>11h ago</time><div><strong>Vault outflow observed</strong><p>A sampled outflow raised the score to 20.</p></div></li>
              </ul>
            )}
          </section>
          <section className="glass detail" id="tiers" hidden={view !== 'tiers'}>
            <h1>Defense tiers</h1>
            <dl className="tier-list">
              {tiers.map(([name, , details], index) => (
                <div key={name}>
                  <dt>Tier {index} / {name}{index === data.tier && <span>Current</span>}</dt>
                  <dd>{details}</dd>
                </div>
              ))}
            </dl>
          </section>
        </main>
      </div>
    </div>
  );
}
