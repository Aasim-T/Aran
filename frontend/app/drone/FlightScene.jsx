export const FLIGHT_DURATION = 12000;

export default function FlightScene({ run, landed, gated = false, waiting = false, released = false }) {
  return (
    <figure className="drone-feed flight-preview">
      <div className="feed-heading">
        <h2>3D flight simulation</h2>
        <span>{landed ? 'Landed at base' : waiting ? 'At drop zone · Awaiting permission' : run ? 'In flight' : 'Ready on pad'}</span>
      </div>
      <div className="flight-stage" aria-hidden="true" key={run} data-run={run > 0} data-landed={landed}
        data-gated={gated} data-waiting={waiting} data-released={released}
        style={{ '--flight-time': FLIGHT_DURATION + 'ms' }}>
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
              <div className={'flight-motor ' + position} key={position}><i /></div>
            ))}
          </div>
        </div>
      </div>
      <figcaption><strong>A · Base and return</strong><strong>B · Parcel delivery</strong></figcaption>
    </figure>
  );
}
