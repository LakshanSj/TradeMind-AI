import { Activity } from "lucide-react";
import type { ConnectionState } from "../types/market";
import StatusIndicator from "./StatusIndicator";

interface Props {
  overallStatus: ConnectionState;
  backendHealthy: boolean | null;
}

export default function Header({ overallStatus, backendHealthy }: Props) {
  return (
    <header className="header">
      <div className="header-brand">
        <Activity size={24} className="brand-icon" />
        <div>
          <h1>TradeMind AI</h1>
          <p>Cryptocurrency Market Intelligence Terminal · Research &amp; Decision Support</p>
        </div>
      </div>
      <div className="header-status">
        <span className="api-badge">
          API: {backendHealthy === null ? "Checking..." : backendHealthy ? "Healthy" : "Degraded"}
        </span>
        <StatusIndicator status={overallStatus} />
      </div>
    </header>
  );
}
