import DroneConsole from './DroneConsole';
import './drone.css';

export const metadata = {
  title: 'AEGIS | Drone black box',
  description: 'Reconstruct and verify the evidence behind a simulated drone incident.',
};

export default function DronePage() {
  return <DroneConsole />;
}

