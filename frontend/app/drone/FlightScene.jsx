export const FLIGHT_DURATION = 12000;

function getFlightPhase(run, landed, progress) {
  if (landed) return 'Landed at Pad A';
  if (!run) return 'Ready on Pad A';
  if (progress < 0.17) return 'Takeoff ascent';
  if (progress < 0.35) return 'Outbound transit (A to B)';
  if (progress < 0.65) return 'Pad B drop zone';
  if (progress < 0.89) return 'Return transit (B to A)';
  return 'Final descent to Pad A';
}

export default function FlightScene({ run, landed, elapsedMs = 0, scenarioLabel }) {
  const progress = run > 0 ? (landed ? 1 : Math.min(1, elapsedMs / FLIGHT_DURATION)) : 0;
  const phase = getFlightPhase(run, landed, progress);
  const parcelReleased = landed || (run > 0 && progress >= 0.5);
  const statusBadge = landed ? 'Landed at base' : run > 0 ? 'In flight' : 'Standby';

  return (
    <figure className="drone-feed flight-preview">
      <div className="feed-heading">
        <div className="heading-group">
          <h2>3D flight simulation</h2>
          {scenarioLabel && <span className="scenario-tag">{scenarioLabel}</span>}
        </div>
        <span className="status-pill" data-state={landed ? 'landed' : run > 0 ? 'active' : 'idle'}>
          {statusBadge}
        </span>
      </div>

      <div
        className="flight-stage"
        aria-hidden="true"
        key={run}
        data-run={run > 0}
        data-landed={landed}
        style={{ '--flight-time': `${FLIGHT_DURATION}ms` }}
      >
        <div className="stage-hud">
          <span>{phase}</span>
          <span className="mono">{(elapsedMs / 1000).toFixed(1)}s / {(FLIGHT_DURATION / 1000).toFixed(0)}.0s</span>
        </div>

        <div className="flight-ground">
          <div className="flight-pad flight-pad-start">A</div>
          <div className="flight-pad flight-pad-end">B</div>
          <div className="flight-shadow" />
          <div className="flight-parcel flight-parcel-delivered" />
        </div>

        <div className="flight-motion">
          <div className="flight-attitude">
            <div className="flight-body" />
            <div className="flight-arm" />
            <div className="flight-arm flight-arm-cross" />
            <div className="flight-nose" />
            <div className="flight-parcel flight-parcel-carried" />
            <div className="flight-skid" />
            <div className="flight-skid flight-skid-right" />
            {['front-left', 'front-right', 'rear-left', 'rear-right'].map(position => (
              <div className={`flight-motor ${position}`} key={position}>
                <i />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mission-progress-bar" aria-hidden="true">
        <div className="mission-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
      </div>

      <figcaption className="flight-telemetry-bar">
        <div>
          <span className="meta-label">Route</span>
          <strong>Pad A → Pad B → Pad A</strong>
        </div>
        <div>
          <span className="meta-label">Parcel</span>
          <strong>{parcelReleased ? 'Released at Pad B' : 'Secured on aircraft'}</strong>
        </div>
        <div>
          <span className="meta-label">Phase</span>
          <strong>{phase}</strong>
        </div>
      </figcaption>
    </figure>
  );
}
