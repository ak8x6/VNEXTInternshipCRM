import { useCallback, useEffect, useState } from "react";
import {
    verifySignedInPrincipal,
    type VerifiedPrincipal,
} from "./auth/identityGuard";
import { getUtcTodayYmd } from "./utils/odataUtils";

/**
 * Strictly two screens per BRD/SRS §8.5 (CA01 Today & CA02 Qualify only).
 */
export type WorkbenchScreen = "today" | "qualify";

type AuthState =
    | { readonly status: "loading" }
    | {
          readonly status: "authenticated";
          readonly principal: VerifiedPrincipal;
      }
    | {
          readonly status: "access_denied";
          readonly reason: string;
          readonly correlationId: string | null;
      }
    | {
          readonly status: "transient_error";
          readonly reason: string;
          readonly correlationId: string | null;
      };

export function App() {
    const [authState, setAuthState] = useState<AuthState>({ status: "loading" });
    const [activeScreen, setActiveScreen] = useState<WorkbenchScreen>("today");
    const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);

    const runVerification = useCallback(async () => {
        setAuthState({ status: "loading" });
        const result = await verifySignedInPrincipal();
        if (result.ok) {
            setAuthState({ status: "authenticated", principal: result.principal });
        } else if (result.kind === "transient") {
            setAuthState({
                status: "transient_error",
                reason: result.reason,
                correlationId: result.correlationId,
            });
        } else {
            setAuthState({
                status: "access_denied",
                reason: result.reason,
                correlationId: result.correlationId,
            });
        }
    }, []);

    useEffect(() => {
        void runVerification();
    }, [runVerification]);

    if (authState.status === "loading") {
        return (
            <div className="vn-shell">
                <main className="vn-main">
                    <section
                        className="vn-state-box vn-state-box--loading"
                        role="status"
                        aria-live="polite"
                    >
                        <h1 className="vn-state-title">Verifying signed-in CRM identity...</h1>
                        <p className="vn-state-detail">
                            Checking your active Dataverse session via native systemuser
                            (eq-userid) and Business Unit scope.
                        </p>
                    </section>
                </main>
            </div>
        );
    }

    if (authState.status === "access_denied") {
        return (
            <div className="vn-shell">
                <main className="vn-main">
                    <section
                        className="vn-state-box vn-state-box--denied"
                        role="alert"
                        aria-label="Access denied"
                    >
                        <h1 className="vn-state-title">Access Denied</h1>
                        <p className="vn-state-detail">{authState.reason}</p>
                        {authState.correlationId && (
                            <p className="vn-state-detail vn-meta-code">
                                CorrelationId: {authState.correlationId}
                            </p>
                        )}
                        <button
                            type="button"
                            className="vn-btn"
                            onClick={() => void runVerification()}
                        >
                            Retry identity check
                        </button>
                    </section>
                </main>
            </div>
        );
    }

    if (authState.status === "transient_error") {
        return (
            <div className="vn-shell">
                <main className="vn-main">
                    <section
                        className="vn-state-box vn-state-box--transient"
                        role="alert"
                        aria-label="Connection issue"
                    >
                        <h1 className="vn-state-title">Temporary Connection Failure</h1>
                        <p className="vn-state-detail">{authState.reason}</p>
                        {authState.correlationId && (
                            <p className="vn-state-detail vn-meta-code">
                                CorrelationId: {authState.correlationId}
                            </p>
                        )}
                        <button
                            type="button"
                            className="vn-btn vn-btn--primary"
                            onClick={() => void runVerification()}
                        >
                            Retry
                        </button>
                    </section>
                </main>
            </div>
        );
    }

    const { principal } = authState;

    return (
        <div className="vn-shell">
            <header className="vn-topbar">
                <div className="vn-brand-block">
                    <h1 className="vn-app-title">VNEXT Sales Rep Workbench</h1>
                    <p className="vn-app-subtitle">
                        UTC Today: {getUtcTodayYmd()} · Signed-in Dataverse session (no fallback)
                    </p>
                </div>
                <div className="vn-user-chip" aria-label="Verified signed-in CRM user">
                    <strong>{principal.fullName}</strong>
                    {principal.email && <span>({principal.email})</span>}
                    <span className="vn-bu-badge">BU: {principal.businessUnitName}</span>
                </div>
            </header>

            <nav className="vn-nav" aria-label="Workbench screens">
                <button
                    type="button"
                    className={`vn-nav-tab ${activeScreen === "today" ? "vn-nav-tab--active" : ""}`}
                    aria-current={activeScreen === "today" ? "page" : undefined}
                    onClick={() => setActiveScreen("today")}
                >
                    Today (CA01)
                </button>
                <button
                    type="button"
                    className={`vn-nav-tab ${activeScreen === "qualify" ? "vn-nav-tab--active" : ""}`}
                    aria-current={activeScreen === "qualify" ? "page" : undefined}
                    onClick={() => setActiveScreen("qualify")}
                >
                    Qualify (CA02)
                </button>
            </nav>

            <main className="vn-main">
                {activeScreen === "today" ? (
                    <section className="vn-card" aria-label="Today screen">
                        <h2>Today Queue (CA01)</h2>
                        <p>
                            Signed-in principal verified via fixed systemuser eq-userid query.
                            Server-paged Today queues (Leads, Tasks/Phone Calls, At-Risk
                            Opportunities) will be mounted here in M4 Step 5.
                        </p>
                        <button
                            type="button"
                            className="vn-btn vn-btn--primary"
                            onClick={() => {
                                setSelectedLeadId(null);
                                setActiveScreen("qualify");
                            }}
                        >
                            Go to Qualify (CA02)
                        </button>
                    </section>
                ) : (
                    <section className="vn-card" aria-label="Qualify screen">
                        <h2>Qualify Lead (CA02)</h2>
                        <p>
                            Selected Lead: {selectedLeadId ?? "None selected yet"}. Read-only Lead
                            assessment and generated EXT10 (vn_QualifyLead) bound-action workflow
                            will be mounted here in M4 Step 6.
                        </p>
                    </section>
                )}
            </main>
        </div>
    );
}

export default App;
