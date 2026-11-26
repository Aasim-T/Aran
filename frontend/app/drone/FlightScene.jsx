export const FLIGHT_DURATION = 8000;

export default function FlightScene({ run, landed, landing }) {
  return (
    <figure className="drone-feed flight-preview">
      <div className="feed-heading">
        <h2>3D flight simulation</h2>
        <span>{landed ? 'Landed at ' + landing : run ? 'In flight' : 'Ready on pad'}</span>
      </div>
      <div className="flight-stage" aria-hidden="true" key={run} data-run={run > 0} data-landed={landed}
        style={{ '--flight-time': FLIGHT_DURATION + 'ms' }}>
        <div className="flight-ground">
          <div className="flight-pad flight-pad-start">A</div>
          <div className="flight-pad flight-pad-end">B</div>
          <div className="flight-shadow" />
        </div>
        <div className="flight-motion">
          <div className="flight-attitude">
            <div className="flight-body" />
            <div className="flight-arm" />
            <div className="flight-arm flight-arm-cross" />
            <div className="flight-nose" />
            <div className="flight-skid" />
            <div className="flight-skid flight-skid-right" />
            {['front-left', 'front-right', 'rear-left', 'rear-right'].map(position => (
              <div className={'flight-motor ' + position} key={position}><i /></div>
            ))}
          </div>
        </div>
      </div>
      <figcaption><strong>A · Launch pad</strong><strong>B · {landing}</strong></figcaption>
    </figure>
  );
}
