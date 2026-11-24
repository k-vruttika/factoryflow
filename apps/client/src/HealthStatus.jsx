import { useEffect, useState } from 'react';

// TODO(Phase 2): replace with an RTK Query endpoint once the store exists.
async function fetchHealth(signal) {
  const res = await fetch('/api/v1/health', { signal });
  let body = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON response (for example the proxy failed); handled below
  }
  if (!res.ok || body?.db !== 'connected') {
    const reason =
      body?.error?.message ?? (body?.db ? `database ${body.db}` : `HTTP ${res.status}`);
    throw new Error(reason);
  }
  return body;
}

export default function HealthStatus() {
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchHealth(controller.signal)
      .then((data) => setState({ phase: 'ok', data }))
      .catch((err) => {
        if (err.name !== 'AbortError') setState({ phase: 'error', message: err.message });
      });
    return () => controller.abort();
  }, []);

  if (state.phase === 'loading') {
    return <div className="panel skeleton" role="status" aria-label="Checking API health" />;
  }
  if (state.phase === 'error') {
    return (
      <div className="panel panel-alert" role="alert">
        <strong>API unreachable or unhealthy</strong>
        <p className="mono">{state.message}</p>
      </div>
    );
  }
  return (
    <div className="panel panel-good" role="status">
      <strong>API healthy, DB connected</strong>
      <p className="mono">
        v{state.data.version} · up {state.data.uptime}s
      </p>
    </div>
  );
}
