import * as React from "react";
import {
    DealHealthEvaluation,
    DealHealthInput,
    DealHealthStatus,
    RiskReason,
    STALE_DAYS_THRESHOLD,
    evaluateDealHealth,
} from "../logic/dealHealth";
import { UtcClockController } from "../logic/utcClockController";

export interface DealHealthViewProps {
    readonly input: DealHealthInput;
    readonly clockController: UtcClockController;
    readonly instanceId: string;
}

function StatusIcon({ status }: { readonly status: DealHealthStatus }): React.ReactElement {
    const commonProps: React.SVGProps<SVGSVGElement> = {
        width: 14,
        height: 14,
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": true,
        focusable: false,
    };

    switch (status) {
        case "Healthy":
            return (
                <svg {...commonProps}>
                    <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.6" />
                    <path
                        d="M4.5 8.2L6.8 10.5L11.5 5.5"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            );
        case "At Risk":
            return (
                <svg {...commonProps}>
                    <path
                        d="M8 1.6L14.8 13.8H1.2L8 1.6Z"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                    />
                    <path
                        d="M8 5.6V9.6"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                    />
                    <circle cx="8" cy="11.9" r="0.95" fill="currentColor" />
                </svg>
            );
        case "Closed":
            return (
                <svg {...commonProps}>
                    <rect
                        x="3"
                        y="7.2"
                        width="10"
                        height="7"
                        rx="1.5"
                        stroke="currentColor"
                        strokeWidth="1.5"
                    />
                    <path
                        d="M5.2 7.2V5.2C5.2 3.65 6.45 2.4 8 2.4C9.55 2.4 10.8 3.65 10.8 5.2V7.2"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                    />
                </svg>
            );
        case "Data unavailable":
            return (
                <svg {...commonProps}>
                    <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
                    <path
                        d="M6.1 6.1C6.25 5.1 7.05 4.45 8.1 4.45C9.2 4.45 10 5.15 10 6.1C10 6.9 9.5 7.35 8.75 7.8C8.2 8.15 7.95 8.45 7.95 9.15"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                    />
                    <circle cx="8" cy="11.6" r="0.95" fill="currentColor" />
                </svg>
            );
    }
}

function hasReason(reasons: readonly RiskReason[], code: RiskReason["code"]): boolean {
    return reasons.some((r) => r.code === code);
}

function formatAgeSuffix(days: number | null): string {
    if (days === null) {
        return "";
    }
    if (days === 0) {
        return " (today)";
    }
    return days === 1 ? " (1 day ago)" : ` (${days} days ago)`;
}

function getToneSuffix(status: DealHealthStatus): string {
    switch (status) {
        case "Healthy":
            return "healthy";
        case "At Risk":
            return "at-risk";
        case "Closed":
            return "closed";
        case "Data unavailable":
            return "unavailable";
    }
}

function joinClasses(...classes: (string | false | undefined)[]): string {
    return classes.filter(Boolean).join(" ");
}

export const DealHealthView: React.FC<DealHealthViewProps> = ({
    input,
    clockController,
    instanceId,
}) => {
    const [utcNow, setUtcNow] = React.useState<Date>(() => clockController.getCurrentUtcNow());
    const [showRules, setShowRules] = React.useState<boolean>(false);

    React.useEffect(() => {
        setUtcNow(clockController.getCurrentUtcNow());
    }, [
        clockController,
        input.lastProgressOnUtc?.getTime(),
        input.expectedCloseDate?.year,
        input.expectedCloseDate?.month,
        input.expectedCloseDate?.day,
        input.nextFollowupDate?.year,
        input.nextFollowupDate?.month,
        input.nextFollowupDate?.day,
        input.stage,
        input.stateCode,
        input.nextStep,
    ]);

    React.useEffect(() => {
        const unsubscribe = clockController.subscribe((tickNow) => {
            setUtcNow(tickNow);
        });
        return () => {
            unsubscribe();
        };
    }, [clockController]);

    const evaluation: DealHealthEvaluation = evaluateDealHealth(input, utcNow);
    const tone = getToneSuffix(evaluation.status);

    const headingId = `${instanceId}-heading`;
    const summaryId = `${instanceId}-summary`;
    const rulesPanelId = `${instanceId}-rules`;

    const expectedCloseFlagged = hasReason(evaluation.reasons, "EXPECTED_CLOSE_OVERDUE");
    const staleProgressFlagged = hasReason(evaluation.reasons, "STALE_PROGRESS");
    const followupFlagged = hasReason(evaluation.reasons, "FOLLOWUP_OVERDUE");

    const isOpen = evaluation.status !== "Closed";

    return (
        <section
            className={`vn-dhp-card vn-dhp-card--${tone}`}
            role="region"
            aria-labelledby={headingId}
            aria-describedby={summaryId}
        >
            <header className="vn-dhp-header">
                <div className="vn-dhp-title-group">
                    <h3 id={headingId} className="vn-dhp-title">
                        Deal Health
                    </h3>
                    <span className="vn-dhp-readonly-tag" aria-label="Read-only indicator">
                        Read-only · BR30
                    </span>
                </div>

                <span
                    className={`vn-dhp-status-badge vn-dhp-status-badge--${tone}`}
                    role="status"
                    aria-live="polite"
                    aria-label={`Deal health status: ${evaluation.status}`}
                >
                    <StatusIcon status={evaluation.status} />
                    <span>{evaluation.status}</span>
                </span>
            </header>

            <p id={summaryId} className="vn-dhp-summary" aria-live="polite">
                {evaluation.summary}
            </p>

            {evaluation.missingFields.length > 0 && (
                <div
                    className="vn-dhp-callout vn-dhp-callout--unavailable"
                    role="alert"
                    aria-label="Missing required deal health data"
                >
                    <p className="vn-dhp-callout-heading">
                        Missing required risk inputs (cannot report Healthy):
                    </p>
                    <ul className="vn-dhp-reason-list">
                        {evaluation.missingFields.map((field) => (
                            <li key={field} className="vn-dhp-reason-item">
                                {field} is not populated.
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {evaluation.reasons.length > 0 && (
                <div
                    className="vn-dhp-callout vn-dhp-callout--risk"
                    role="region"
                    aria-label="Active BR30 risk reasons"
                >
                    <p className="vn-dhp-callout-heading">
                        {evaluation.status === "At Risk"
                            ? `Active Risk Reasons (${evaluation.reasons.length})`
                            : `Detected Risk Signals on Available Dates (${evaluation.reasons.length})`}
                    </p>
                    <ul className="vn-dhp-reason-list">
                        {evaluation.reasons.map((reason) => (
                            <li key={reason.code} className="vn-dhp-reason-item">
                                <span className="vn-dhp-reason-title">{reason.title}:</span>{" "}
                                <span>{reason.detail}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <dl className="vn-dhp-facts-grid" aria-label="Source Opportunity dates and context">
                <div className="vn-dhp-fact-item">
                    <dt className="vn-dhp-fact-label">Expected Close Date</dt>
                    <dd
                        className={joinClasses(
                            "vn-dhp-fact-value",
                            expectedCloseFlagged && "vn-dhp-fact-value--flagged",
                            isOpen &&
                                evaluation.sourceFacts.expectedCloseDate === null &&
                                "vn-dhp-fact-value--missing"
                        )}
                    >
                        {evaluation.sourceFacts.expectedCloseDate
                            ? `${evaluation.sourceFacts.expectedCloseDate}${expectedCloseFlagged ? " (Overdue)" : ""}`
                            : "Missing"}
                    </dd>
                </div>

                <div className="vn-dhp-fact-item">
                    <dt className="vn-dhp-fact-label">Last Progress On (UTC)</dt>
                    <dd
                        className={joinClasses(
                            "vn-dhp-fact-value",
                            staleProgressFlagged && "vn-dhp-fact-value--flagged",
                            isOpen &&
                                evaluation.sourceFacts.lastProgressOnUtc === null &&
                                "vn-dhp-fact-value--missing"
                        )}
                    >
                        {evaluation.sourceFacts.lastProgressOnUtc
                            ? `${evaluation.sourceFacts.lastProgressOnUtc}${
                                  isOpen
                                      ? formatAgeSuffix(evaluation.sourceFacts.daysSinceLastProgress)
                                      : ""
                              }${staleProgressFlagged ? " (Stale)" : ""}`
                            : "Missing"}
                    </dd>
                </div>

                <div className="vn-dhp-fact-item">
                    <dt className="vn-dhp-fact-label">Next Follow-up Date</dt>
                    <dd
                        className={joinClasses(
                            "vn-dhp-fact-value",
                            followupFlagged && "vn-dhp-fact-value--flagged",
                            isOpen &&
                                evaluation.sourceFacts.nextFollowupDate === null &&
                                "vn-dhp-fact-value--missing"
                        )}
                    >
                        {evaluation.sourceFacts.nextFollowupDate
                            ? `${evaluation.sourceFacts.nextFollowupDate}${followupFlagged ? " (Overdue)" : ""}`
                            : "Missing"}
                    </dd>
                </div>

                <div className="vn-dhp-fact-item">
                    <dt className="vn-dhp-fact-label">Stage</dt>
                    <dd className="vn-dhp-fact-value">{evaluation.sourceFacts.stageLabel}</dd>
                </div>

                <div className="vn-dhp-fact-item">
                    <dt className="vn-dhp-fact-label">Opportunity State</dt>
                    <dd
                        className={joinClasses(
                            "vn-dhp-fact-value",
                            evaluation.sourceFacts.stateLabel === "Unavailable" &&
                                "vn-dhp-fact-value--missing"
                        )}
                    >
                        {evaluation.sourceFacts.stateLabel}
                    </dd>
                </div>

                <div className="vn-dhp-fact-item vn-dhp-fact-item--wide">
                    <dt className="vn-dhp-fact-label">Next Step</dt>
                    <dd className="vn-dhp-fact-value">
                        {evaluation.sourceFacts.nextStep ?? "Not set"}
                    </dd>
                </div>
            </dl>

            <footer className="vn-dhp-footer">
                <span>
                    Evaluated: {evaluation.evaluatedAtUtc} · UTC Today: {evaluation.utcToday} ·
                    Refreshes every 60s
                </span>
                <button
                    type="button"
                    className="vn-dhp-rules-btn"
                    aria-expanded={showRules}
                    aria-controls={rulesPanelId}
                    onClick={() => setShowRules((prev) => !prev)}
                >
                    {showRules ? "Hide BR30 rules" : "Show BR30 rules"}
                </button>
            </footer>

            {showRules && (
                <div
                    id={rulesPanelId}
                    className="vn-dhp-rules-panel"
                    role="region"
                    aria-label="BR30 deal health evaluation rules"
                >
                    <strong>BR30 Deterministic Risk Criteria (UTC):</strong>
                    <ul className="vn-dhp-rules-list">
                        <li>
                            <strong>Expected Close overdue:</strong> Expected Close Date is before
                            UTC Today.
                        </li>
                        <li>
                            <strong>Stale deal:</strong> Last Progress On is more than{" "}
                            {STALE_DAYS_THRESHOLD} days before the UTC evaluation instant.
                        </li>
                        <li>
                            <strong>Follow-up overdue:</strong> Next Follow-up Date is before UTC
                            Today.
                        </li>
                        <li>
                            <strong>Closed / Missing data:</strong> Closed Opportunities carry no
                            active risk; missing required dates show Data unavailable rather than
                            Healthy.
                        </li>
                    </ul>
                </div>
            )}
        </section>
    );
};
