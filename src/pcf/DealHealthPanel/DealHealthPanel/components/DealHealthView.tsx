import * as React from "react";
import {
    FluentProvider,
    makeStyles,
    mergeClasses,
    shorthands,
    tokens,
    webLightTheme,
} from "@fluentui/react-components";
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

const useStyles = makeStyles({
    provider: {
        backgroundColor: "transparent",
        width: "100%",
    },
    card: {
        width: "100%",
        boxSizing: "border-box",
        backgroundColor: tokens.colorNeutralBackground1,
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke1),
        ...shorthands.borderRadius(tokens.borderRadiusMedium),
        ...shorthands.padding("14px", "16px"),
        display: "flex",
        flexDirection: "column",
        rowGap: "12px",
        color: tokens.colorNeutralForeground1,
        fontFamily: tokens.fontFamilyBase,
    },
    cardHealthy: {
        borderLeftWidth: "4px",
        borderLeftStyle: "solid",
        borderLeftColor: "#107c10",
    },
    cardAtRisk: {
        borderLeftWidth: "4px",
        borderLeftStyle: "solid",
        borderLeftColor: "#a4262c",
    },
    cardClosed: {
        borderLeftWidth: "4px",
        borderLeftStyle: "solid",
        borderLeftColor: "#5c5c5c",
    },
    cardUnavailable: {
        borderLeftWidth: "4px",
        borderLeftStyle: "solid",
        borderLeftColor: "#8a4b08",
    },
    header: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "12px",
        rowGap: "8px",
    },
    titleGroup: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: "8px",
        rowGap: "6px",
    },
    title: {
        marginTop: "0",
        marginBottom: "0",
        fontSize: tokens.fontSizeBase400,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase400,
        color: tokens.colorNeutralForeground1,
    },
    readOnlyTag: {
        fontSize: tokens.fontSizeBase100,
        fontWeight: tokens.fontWeightMedium,
        color: tokens.colorNeutralForeground3,
        backgroundColor: tokens.colorNeutralBackground3,
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("1px", "6px"),
    },
    statusBadge: {
        display: "inline-flex",
        alignItems: "center",
        columnGap: "6px",
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase200,
        ...shorthands.borderRadius(tokens.borderRadiusCircular),
        ...shorthands.padding("4px", "10px"),
        ...shorthands.border("1px", "solid", "transparent"),
        letterSpacing: "0.02em",
    },
    badgeHealthy: {
        backgroundColor: "#eff8ef",
        color: "#0b5a0b",
        ...shorthands.borderColor("#9fd89f"),
    },
    badgeAtRisk: {
        backgroundColor: "#fdf3f4",
        color: "#8f1d22",
        ...shorthands.borderColor("#f1aeb5"),
    },
    badgeClosed: {
        backgroundColor: "#f3f2f1",
        color: "#323130",
        ...shorthands.borderColor("#c8c6c4"),
    },
    badgeUnavailable: {
        backgroundColor: "#fff8e6",
        color: "#7a4100",
        ...shorthands.borderColor("#e6c373"),
    },
    summaryText: {
        marginTop: "0",
        marginBottom: "0",
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        color: tokens.colorNeutralForeground2,
    },
    calloutUnavailable: {
        backgroundColor: "#fff8e6",
        ...shorthands.border("1px", "solid", "#e6c373"),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("10px", "12px"),
        color: "#5c3000",
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    calloutRisk: {
        backgroundColor: "#fdf3f4",
        ...shorthands.border("1px", "solid", "#f1aeb5"),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("10px", "12px"),
        color: "#5f1316",
    },
    calloutHeading: {
        marginTop: "0",
        marginBottom: "6px",
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: tokens.lineHeightBase200,
    },
    reasonList: {
        marginTop: "0",
        marginBottom: "0",
        paddingLeft: "18px",
        display: "flex",
        flexDirection: "column",
        rowGap: "6px",
    },
    reasonItem: {
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    reasonTitle: {
        fontWeight: tokens.fontWeightSemibold,
    },
    factsGrid: {
        marginTop: "0",
        marginBottom: "0",
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
        columnGap: "12px",
        rowGap: "10px",
        backgroundColor: tokens.colorNeutralBackground2,
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("10px", "12px"),
    },
    factItem: {
        display: "flex",
        flexDirection: "column",
        rowGap: "2px",
        minWidth: "0",
    },
    factItemWide: {
        gridColumn: "1 / -1",
    },
    factLabel: {
        fontSize: tokens.fontSizeBase100,
        fontWeight: tokens.fontWeightSemibold,
        color: tokens.colorNeutralForeground3,
        textTransform: "uppercase",
        letterSpacing: "0.03em",
    },
    factValue: {
        marginLeft: "0",
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightRegular,
        color: tokens.colorNeutralForeground1,
        overflowWrap: "anywhere",
    },
    factValueFlagged: {
        color: "#8f1d22",
        fontWeight: tokens.fontWeightSemibold,
    },
    factValueMissing: {
        color: "#7a4100",
        fontWeight: tokens.fontWeightSemibold,
    },
    footer: {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        columnGap: "12px",
        rowGap: "6px",
        paddingTop: "8px",
        borderTopWidth: "1px",
        borderTopStyle: "solid",
        borderTopColor: tokens.colorNeutralStroke2,
        fontSize: tokens.fontSizeBase100,
        color: tokens.colorNeutralForeground3,
    },
    rulesButton: {
        appearance: "none",
        backgroundColor: tokens.colorNeutralBackground1,
        color: tokens.colorBrandForeground1,
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke1),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("3px", "8px"),
        fontSize: tokens.fontSizeBase100,
        fontWeight: tokens.fontWeightSemibold,
        fontFamily: tokens.fontFamilyBase,
        cursor: "pointer",
        ":hover": {
            backgroundColor: tokens.colorNeutralBackground1Hover,
        },
        ":focus-visible": {
            outlineStyle: "solid",
            outlineWidth: "2px",
            outlineColor: "#0f6cbd",
            outlineOffset: "2px",
        },
    },
    rulesPanel: {
        backgroundColor: tokens.colorNeutralBackground2,
        ...shorthands.border("1px", "solid", tokens.colorNeutralStroke2),
        ...shorthands.borderRadius(tokens.borderRadiusSmall),
        ...shorthands.padding("10px", "12px"),
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        color: tokens.colorNeutralForeground2,
    },
    rulesList: {
        marginTop: "6px",
        marginBottom: "0",
        paddingLeft: "18px",
        display: "flex",
        flexDirection: "column",
        rowGap: "4px",
    },
});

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

export const DealHealthView: React.FC<DealHealthViewProps> = ({
    input,
    clockController,
    instanceId,
}) => {
    const styles = useStyles();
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

    const cardToneClass =
        evaluation.status === "Healthy"
            ? styles.cardHealthy
            : evaluation.status === "At Risk"
                ? styles.cardAtRisk
                : evaluation.status === "Closed"
                    ? styles.cardClosed
                    : styles.cardUnavailable;

    const badgeToneClass =
        evaluation.status === "Healthy"
            ? styles.badgeHealthy
            : evaluation.status === "At Risk"
                ? styles.badgeAtRisk
                : evaluation.status === "Closed"
                    ? styles.badgeClosed
                    : styles.badgeUnavailable;

    const headingId = `${instanceId}-heading`;
    const summaryId = `${instanceId}-summary`;
    const rulesPanelId = `${instanceId}-rules`;

    const expectedCloseFlagged = hasReason(evaluation.reasons, "EXPECTED_CLOSE_OVERDUE");
    const staleProgressFlagged = hasReason(evaluation.reasons, "STALE_PROGRESS");
    const followupFlagged = hasReason(evaluation.reasons, "FOLLOWUP_OVERDUE");

    const isOpen = evaluation.status !== "Closed";

    return (
        <FluentProvider theme={webLightTheme} className={styles.provider}>
            <section
                className={mergeClasses(styles.card, cardToneClass)}
                role="region"
                aria-labelledby={headingId}
                aria-describedby={summaryId}
            >
                <header className={styles.header}>
                    <div className={styles.titleGroup}>
                        <h3 id={headingId} className={styles.title}>
                            Deal Health
                        </h3>
                        <span className={styles.readOnlyTag} aria-label="Read-only indicator">
                            Read-only · BR30
                        </span>
                    </div>

                    <span
                        className={mergeClasses(styles.statusBadge, badgeToneClass)}
                        role="status"
                        aria-live="polite"
                        aria-label={`Deal health status: ${evaluation.status}`}
                    >
                        <StatusIcon status={evaluation.status} />
                        <span>{evaluation.status}</span>
                    </span>
                </header>

                <p id={summaryId} className={styles.summaryText} aria-live="polite">
                    {evaluation.summary}
                </p>

                {evaluation.missingFields.length > 0 && (
                    <div
                        className={styles.calloutUnavailable}
                        role="alert"
                        aria-label="Missing required deal health data"
                    >
                        <p className={styles.calloutHeading}>
                            Missing required risk inputs (cannot report Healthy):
                        </p>
                        <ul className={styles.reasonList}>
                            {evaluation.missingFields.map((field) => (
                                <li key={field} className={styles.reasonItem}>
                                    {field} is not populated.
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {evaluation.reasons.length > 0 && (
                    <div
                        className={styles.calloutRisk}
                        role="region"
                        aria-label="Active BR30 risk reasons"
                    >
                        <p className={styles.calloutHeading}>
                            {evaluation.status === "At Risk"
                                ? `Active Risk Reasons (${evaluation.reasons.length})`
                                : `Detected Risk Signals on Available Dates (${evaluation.reasons.length})`}
                        </p>
                        <ul className={styles.reasonList}>
                            {evaluation.reasons.map((reason) => (
                                <li key={reason.code} className={styles.reasonItem}>
                                    <span className={styles.reasonTitle}>{reason.title}:</span>{" "}
                                    <span>{reason.detail}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                <dl className={styles.factsGrid} aria-label="Source Opportunity dates and context">
                    <div className={styles.factItem}>
                        <dt className={styles.factLabel}>Expected Close Date</dt>
                        <dd
                            className={mergeClasses(
                                styles.factValue,
                                expectedCloseFlagged && styles.factValueFlagged,
                                isOpen && evaluation.sourceFacts.expectedCloseDate === null && styles.factValueMissing
                            )}
                        >
                            {evaluation.sourceFacts.expectedCloseDate
                                ? `${evaluation.sourceFacts.expectedCloseDate}${expectedCloseFlagged ? " (Overdue)" : ""}`
                                : "Missing"}
                        </dd>
                    </div>

                    <div className={styles.factItem}>
                        <dt className={styles.factLabel}>Last Progress On (UTC)</dt>
                        <dd
                            className={mergeClasses(
                                styles.factValue,
                                staleProgressFlagged && styles.factValueFlagged,
                                isOpen && evaluation.sourceFacts.lastProgressOnUtc === null && styles.factValueMissing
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

                    <div className={styles.factItem}>
                        <dt className={styles.factLabel}>Next Follow-up Date</dt>
                        <dd
                            className={mergeClasses(
                                styles.factValue,
                                followupFlagged && styles.factValueFlagged,
                                isOpen && evaluation.sourceFacts.nextFollowupDate === null && styles.factValueMissing
                            )}
                        >
                            {evaluation.sourceFacts.nextFollowupDate
                                ? `${evaluation.sourceFacts.nextFollowupDate}${followupFlagged ? " (Overdue)" : ""}`
                                : "Missing"}
                        </dd>
                    </div>

                    <div className={styles.factItem}>
                        <dt className={styles.factLabel}>Stage</dt>
                        <dd className={styles.factValue}>{evaluation.sourceFacts.stageLabel}</dd>
                    </div>

                    <div className={styles.factItem}>
                        <dt className={styles.factLabel}>Opportunity State</dt>
                        <dd
                            className={mergeClasses(
                                styles.factValue,
                                evaluation.sourceFacts.stateLabel === "Unavailable" && styles.factValueMissing
                            )}
                        >
                            {evaluation.sourceFacts.stateLabel}
                        </dd>
                    </div>

                    <div className={mergeClasses(styles.factItem, styles.factItemWide)}>
                        <dt className={styles.factLabel}>Next Step</dt>
                        <dd className={styles.factValue}>
                            {evaluation.sourceFacts.nextStep ?? "Not set"}
                        </dd>
                    </div>
                </dl>

                <footer className={styles.footer}>
                    <span>
                        Evaluated: {evaluation.evaluatedAtUtc} · UTC Today: {evaluation.utcToday} ·
                        Refreshes every 60s
                    </span>
                    <button
                        type="button"
                        className={styles.rulesButton}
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
                        className={styles.rulesPanel}
                        role="region"
                        aria-label="BR30 deal health evaluation rules"
                    >
                        <strong>BR30 Deterministic Risk Criteria (UTC):</strong>
                        <ul className={styles.rulesList}>
                            <li>
                                <strong>Expected Close overdue:</strong> Expected Close Date is
                                before UTC Today.
                            </li>
                            <li>
                                <strong>Stale deal:</strong> Last Progress On is more than{" "}
                                {STALE_DAYS_THRESHOLD} days before the UTC evaluation instant.
                            </li>
                            <li>
                                <strong>Follow-up overdue:</strong> Next Follow-up Date is before
                                UTC Today.
                            </li>
                            <li>
                                <strong>Closed / Missing data:</strong> Closed Opportunities carry
                                no active risk; missing required dates show Data unavailable rather
                                than Healthy.
                            </li>
                        </ul>
                    </div>
                )}
            </section>
        </FluentProvider>
    );
};
