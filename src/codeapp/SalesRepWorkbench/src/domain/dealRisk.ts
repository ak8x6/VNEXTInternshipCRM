/**
 * Deterministic BR30 Opportunity Risk & Closing-Soon evaluation for CA01 Today (§1.1, §3.3, §8.5).
 *
 * Parity guarantee: Matches `PCF01` (`DealHealthPanel/logic/dealHealth.ts`) exact UTC calendar and
 * 14-day stale-progress thresholds so Today and Opportunity Summary never disagree.
 */

import {
    extractDateOnlyYmd,
    formatUtcTimestamp,
    getUtcTodayYmd,
} from "../utils/odataUtils";

export const STALE_DAYS_THRESHOLD = 14;
export const CLOSING_SOON_DAYS = 7;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const STALE_THRESHOLD_MS = STALE_DAYS_THRESHOLD * MS_PER_DAY;

export type TodayDealStatus = "At Risk" | "Closing Soon" | "Healthy" | "Data unavailable";

export type DealRiskReasonCode =
    | "EXPECTED_CLOSE_OVERDUE"
    | "STALE_PROGRESS"
    | "FOLLOWUP_OVERDUE";

export interface DealRiskReason {
    readonly code: DealRiskReasonCode;
    readonly label: string;
    readonly detail: string;
    readonly sourceValue: string;
}

export interface OpportunityRiskSource {
    readonly expectedCloseDate: string | null | undefined;
    readonly lastProgressOn: string | null | undefined;
    readonly nextFollowupDate: string | null | undefined;
    readonly stateCode: number | null | undefined;
    readonly statusCode?: number | null | undefined;
}

export interface OpportunityTodayRiskEvaluation {
    readonly status: TodayDealStatus;
    readonly reasons: readonly DealRiskReason[];
    readonly missingFields: readonly string[];
    readonly closingInDays: number | null;
    readonly expectedCloseYmd: string | null;
    readonly nextFollowupYmd: string | null;
    readonly lastProgressUtcLabel: string | null;
    readonly daysSinceLastProgress: number | null;
}

function parseYmdToUtcMidnightMs(ymd: string): number | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    if (!match) {
        return null;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const ms = Date.UTC(year, month - 1, day);
    const check = new Date(ms);
    if (
        check.getUTCFullYear() !== year ||
        check.getUTCMonth() + 1 !== month ||
        check.getUTCDate() !== day
    ) {
        return null;
    }
    return ms;
}

function diffYmdDays(targetYmd: string, baseYmd: string): number | null {
    const a = parseYmdToUtcMidnightMs(targetYmd);
    const b = parseYmdToUtcMidnightMs(baseYmd);
    if (a === null || b === null) {
        return null;
    }
    return Math.round((a - b) / MS_PER_DAY);
}

function pluralDays(n: number): string {
    return n === 1 ? "1 day" : `${n} days`;
}

/**
 * Evaluates BR30 deal risk and closing-soon status for an Open Opportunity at `utcNow`.
 */
export function evaluateOpportunityTodayRisk(
    opp: OpportunityRiskSource,
    utcNow: Date = new Date()
): OpportunityTodayRiskEvaluation {
    const utcTodayYmd = getUtcTodayYmd(utcNow);
    const expectedCloseYmd = extractDateOnlyYmd(opp.expectedCloseDate);
    const nextFollowupYmd = extractDateOnlyYmd(opp.nextFollowupDate);

    const lastProgressDate = opp.lastProgressOn ? new Date(opp.lastProgressOn) : null;
    const validLastProgress =
        lastProgressDate && !Number.isNaN(lastProgressDate.getTime()) ? lastProgressDate : null;
    const lastProgressUtcLabel = validLastProgress ? formatUtcTimestamp(validLastProgress) : null;

    const elapsedMs =
        validLastProgress !== null ? utcNow.getTime() - validLastProgress.getTime() : null;
    const daysSinceLastProgress =
        elapsedMs !== null ? Math.max(0, Math.floor(elapsedMs / MS_PER_DAY)) : null;

    const missingFields: string[] = [];
    const reasons: DealRiskReason[] = [];
    let closingInDays: number | null = null;

    // Only evaluate active Open Opportunities for active risk signals
    if (opp.stateCode !== 0) {
        return {
            status: "Healthy",
            reasons: [],
            missingFields: [],
            closingInDays: null,
            expectedCloseYmd,
            nextFollowupYmd,
            lastProgressUtcLabel,
            daysSinceLastProgress,
        };
    }

    // 1. Expected Close Date < UTC Today (or closing within 0..7 UTC days)
    if (!expectedCloseYmd) {
        missingFields.push("Expected Close Date");
    } else {
        const dayDiff = diffYmdDays(expectedCloseYmd, utcTodayYmd);
        if (dayDiff === null) {
            missingFields.push("Expected Close Date");
        } else if (dayDiff < 0) {
            const overdue = Math.abs(dayDiff);
            reasons.push({
                code: "EXPECTED_CLOSE_OVERDUE",
                label: "Expected Close overdue",
                detail: `Expected Close ${expectedCloseYmd} (${pluralDays(overdue)} overdue)`,
                sourceValue: expectedCloseYmd,
            });
        } else if (dayDiff <= CLOSING_SOON_DAYS) {
            closingInDays = dayDiff;
        }
    }

    // 2. Last Progress On strictly > 14 UTC days before as-of instant
    if (validLastProgress === null || elapsedMs === null || !lastProgressUtcLabel) {
        missingFields.push("Last Progress On");
    } else if (elapsedMs > STALE_THRESHOLD_MS) {
        const floorDays = Math.floor(elapsedMs / MS_PER_DAY);
        const ageText =
            floorDays > STALE_DAYS_THRESHOLD
                ? `${pluralDays(floorDays)} since last progress`
                : `>${STALE_DAYS_THRESHOLD} days since last progress`;
        reasons.push({
            code: "STALE_PROGRESS",
            label: "Stale progress (>14d)",
            detail: `Last Progress ${lastProgressUtcLabel} (${ageText})`,
            sourceValue: lastProgressUtcLabel,
        });
    }

    // 3. Next Follow-up Date < UTC Today
    if (!nextFollowupYmd) {
        missingFields.push("Next Follow-up Date");
    } else {
        const dayDiff = diffYmdDays(nextFollowupYmd, utcTodayYmd);
        if (dayDiff === null) {
            missingFields.push("Next Follow-up Date");
        } else if (dayDiff < 0) {
            const overdue = Math.abs(dayDiff);
            reasons.push({
                code: "FOLLOWUP_OVERDUE",
                label: "Follow-up overdue",
                detail: `Next Follow-up ${nextFollowupYmd} (${pluralDays(overdue)} overdue)`,
                sourceValue: nextFollowupYmd,
            });
        }
    }

    if (missingFields.length > 0) {
        return {
            status: "Data unavailable",
            reasons,
            missingFields,
            closingInDays,
            expectedCloseYmd,
            nextFollowupYmd,
            lastProgressUtcLabel,
            daysSinceLastProgress,
        };
    }

    if (reasons.length > 0) {
        return {
            status: "At Risk",
            reasons,
            missingFields: [],
            closingInDays,
            expectedCloseYmd,
            nextFollowupYmd,
            lastProgressUtcLabel,
            daysSinceLastProgress,
        };
    }

    if (closingInDays !== null) {
        return {
            status: "Closing Soon",
            reasons: [],
            missingFields: [],
            closingInDays,
            expectedCloseYmd,
            nextFollowupYmd,
            lastProgressUtcLabel,
            daysSinceLastProgress,
        };
    }

    return {
        status: "Healthy",
        reasons: [],
        missingFields: [],
        closingInDays: null,
        expectedCloseYmd,
        nextFollowupYmd,
        lastProgressUtcLabel,
        daysSinceLastProgress,
    };
}
