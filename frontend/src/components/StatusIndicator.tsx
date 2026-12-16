import type { ConnectionState } from "../types/market";

interface Props {
  status: ConnectionState;
  label?: string;
}

const STATUS_META: Record<ConnectionState, { text: string; className: string }> = {
  live: { text: "LIVE", className: "status-live" },
  connecting: { text: "CONNECTING", className: "status-warn" },
  reconnecting: { text: "RECONNECTING", className: "status-warn" },
  stale: { text: "STALE", className: "status-warn" },
  error: { text: "ERROR", className: "status-error" },
};

export default function StatusIndicator({ status, label }: Props) {
  const meta = STATUS_META[status];
  return (
    <span className={`status-pill ${meta.className}`}>
      <span className="status-dot" />
      {label ?? meta.text}
    </span>
  );
}
