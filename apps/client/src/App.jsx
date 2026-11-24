import HealthStatus from './HealthStatus.jsx';

export default function App() {
  return (
    <main className="page">
      <h1>FactoryFlow</h1>
      <p className="muted">Production-line digital twin</p>
      <HealthStatus />
    </main>
  );
}
