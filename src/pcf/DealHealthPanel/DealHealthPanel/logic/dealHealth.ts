/**
 * Pure deterministic BR30 Opportunity Deal Health evaluation engine for PCF01 (DealHealthPanel).
 *
 * Specification alignment (VNEXT Internship 2026 CRM BRD/SRS v1.4.2):
 * - §1.1: Today = current UTC date; Stale after 14 days (vn_StaleDays) without explicit Opportunity business progress.
 * - §3.3 BR30: An Open deal is At Risk if:
 *     (1) Expected Close Date is before UTC Today, OR
 *     (2) Last Progress On is more than 14 days before the UTC as-of instant, OR
 *     (3) Next Follow-up Date is before UTC Today.
 *   Surface all applicable reasons and source values; no risk flag for closed deals;
 *   null/missing required data is Data unavailable, never Healthy.
 * - §8.5 PCF01: Read-only component with zero business outputs (getOutputs returns {}).
 */

export const STALE_DAYS_THRESHOLD = 14;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const STALE_THRESHOLD_MS = STALE_DAYS_THRESHOLD * MS_PER_DAY;

export const OPPORTUNITY_STATE_ACTIVE = 0;
export const OPPORTUNITY_STATE_INACTIVE = 1;

/** Dataverse DateTimeBehavior integer values from attribute metadata. */
export const DATETIME_BEHAVIOR_USER_LOCAL = 1;
export const DATETIME_BEHAVIOR_DATE_ONLY = 2;
export const DATETIME_BEHAVIOR_TIMEZONE_INDEPENDENT = 3;

export const STAGE_LABELS: Readonly<Record<number, string>> = {
    100000000: "Qualify",
    100000001: "Develop",
    100000002: "Propose",
    100000003: "Close",
};

export const STATE_LABELS: Readonly<Record<number, string>> = {
    0: "Open",
    1: "Closed",
};

export type DealHealthStatus = "Healthy" | "At Risk" | "Closed" | "Data unavailable";

export type RiskReasonCode =
    | "EXPECTED_CLOSE_OVERDUE"
    | "STALE_PROGRESS"
    | "FOLLOWUP_OVERDUE";

export interface UtcDateParts {
    readonly year: number;
    readonly month: number; // 1..12
    readonly day: number;   // 1..31
}

export interface RiskReason {
    readonly code: RiskReasonCode;
    readonly title: string;
    readonly detail: string;
    readonly sourceField: "vn_expectedclosedate" | "vn_lastprogresson" | "vn_nextfollowupdate";
    readonly sourceValue: string;
}

export interface DealHealthInput {
    readonly lastProgressOnUtc: Date | null;
    readonly expectedCloseDate: UtcDateParts | null;
    readonly nextFollowupDate: UtcDateParts | null;
    readonly stage: number | null;
    readonly stageFormatted?: string | null;
    readonly stateCode: number | null;
    readonly stateCodeFormatted?: string | null;
    readonly nextStep: string | null;
}

export interface DealSourceFacts {
    readonly expectedCloseDate: string | null;
    readonly lastProgressOnUtc: string | null;
    readonly daysSinceLastProgress: number | null;
    readonly nextFollowupDate: string | null;
    readonly stageLabel: string;
    readonly stateLabel: string;
    readonly nextStep: string | null;
}

export interface DealHealthEvaluation {
    readonly status: DealHealthStatus;
    readonly summary: string;
    readonly reasons: readonly RiskReason[];
    readonly missingFields: readonly string[];
    readonly evaluatedAtUtc: string;
    readonly utcToday: string;
    readonly staleDaysThreshold: number;
    readonly sourceFacts: DealSourceFacts;
}

function pad2(n: number): string {
    return n < 10 ? `0${n}` : `${n}`;
}

export function formatUtcDateParts(parts: UtcDateParts): string {
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

export function formatUtcTimestamp(date: Date): string {
    const year = date.getUTCFullYear();
    const month = pad2(date.getUTCMonth() + 1);
    const day = pad2(date.getUTCDate());
    const hours = pad2(date.getUTCHours());
    const minutes = pad2(date.getUTCMinutes());
    return `${year}-${month}-${day} ${hours}:${minutes} UTC`;
}

export function getUtcTodayParts(utcNow: Date): UtcDateParts {
    return {
        year: utcNow.getUTCFullYear(),
        month: utcNow.getUTCMonth() + 1,
        day: utcNow.getUTCDate(),
    };
}

export function datePartsToUtcMidnightMs(parts: UtcDateParts): number {
    return Date.UTC(parts.year, parts.month - 1, parts.day);
}

/**
 * Returns whole calendar day difference (a - b) in pure UTC without DST/timezone distortion.
 * Negative means `a` is strictly before `b`.
 */
export function diffCalendarDays(a: UtcDateParts, b: UtcDateParts): number {
    return Math.round((datePartsToUtcMidnightMs(a) - datePartsToUtcMidnightMs(b)) / MS_PER_DAY);
}

/**
 * Extracts pure DateOnly calendar parts from a PCF Date parameter (`raw`).
 * Handles both UTC-midnight ISO Dates delivered by Dataverse UCI (e.g., "2026-12-24T00:00:00.000Z")
 * and local-midnight Dates created by local harnesses, avoiding timezone shift across UTC-12..UTC+14.
 */
export function extractDateOnlyParts(raw: Date | null | undefined): UtcDateParts | null {
    if (!raw || !(raw instanceof Date) || Number.isNaN(raw.getTime())) {
        return null;
    }

    const isUtcMidnight =
        raw.getUTCHours() === 0 &&
        raw.getUTCMinutes() === 0 &&
        raw.getUTCSeconds() === 0 &&
        raw.getUTCMilliseconds() === 0;

    if (isUtcMidnight) {
        return {
            year: raw.getUTCFullYear(),
            month: raw.getUTCMonth() + 1,
            day: raw.getUTCDate(),
        };
    }

    const isLocalMidnight =
        raw.getHours() === 0 &&
        raw.getMinutes() === 0 &&
        raw.getSeconds() === 0 &&
        raw.getMilliseconds() === 0;

    if (isLocalMidnight) {
        return {
            year: raw.getFullYear(),
            month: raw.getMonth() + 1,
            day: raw.getDate(),
        };
    }

    return {
        year: raw.getUTCFullYear(),
        month: raw.getUTCMonth() + 1,
        day: raw.getUTCDate(),
    };
}

/**
 * Extracts the true UTC instant from a PCF DateAndTime parameter (`raw`).
 * Live UCI verification confirms Dataverse delivers `vn_lastprogresson` (TimeZoneIndependent UTC)
 * as a JS Date whose UTC epoch already equals the stored UTC timestamp (e.g., 2026-11-24T13:58:23.000Z).
 * Reading `raw.getTime()` directly preserves exact UTC with zero local-timezone offset shift.
 */
export function extractLastProgressUtc(raw: Date | null | undefined): Date | null {
    if (!raw || !(raw instanceof Date) || Number.isNaN(raw.getTime())) {
        return null;
    }
    return new Date(raw.getTime());
}

function pluralizeDays(days: number): string {
    return days === 1 ? "1 day" : `${days} days`;
}

function resolveStageLabel(stage: number | null, formatted?: string | null): string {
    const trimmed = formatted?.trim();
    if (trimmed) {
        return trimmed;
    }
    if (stage !== null && stage in STAGE_LABELS) {
        return STAGE_LABELS[stage];
    }
    return "Not set";
}

function resolveStateLabel(stateCode: number | null, formatted?: string | null): string {
    if (stateCode !== null && stateCode in STATE_LABELS) {
        return STATE_LABELS[stateCode];
    }
    const trimmed = formatted?.trim();
    if (trimmed) {
        return trimmed;
    }
    return "Unavailable";
}

function isValidDate(value: Date | null): value is Date {
    return value instanceof Date && !Number.isNaN(value.getTime());
}

/**
 * Evaluates BR30 deal health deterministically at the supplied UTC instant.
 */
export function evaluateDealHealth(
    input: DealHealthInput,
    utcNow: Date = new Date()
): DealHealthEvaluation {
    const utcTodayParts = getUtcTodayParts(utcNow);
    const utcTodayStr = formatUtcDateParts(utcTodayParts);
    const evaluatedAtUtc = formatUtcTimestamp(utcNow);

    const validLastProgress = isValidDate(input.lastProgressOnUtc) ? input.lastProgressOnUtc : null;
    const elapsedProgressMs =
        validLastProgress !== null ? utcNow.getTime() - validLastProgress.getTime() : null;
    const daysSinceLastProgress =
        elapsedProgressMs !== null
            ? Math.max(0, Math.floor(elapsedProgressMs / MS_PER_DAY))
            : null;

    const normalizedNextStep = input.nextStep?.trim() ? input.nextStep.trim() : null;

    const sourceFacts: DealSourceFacts = {
        expectedCloseDate: input.expectedCloseDate ? formatUtcDateParts(input.expectedCloseDate) : null,
        lastProgressOnUtc: validLastProgress ? formatUtcTimestamp(validLastProgress) : null,
        daysSinceLastProgress,
        nextFollowupDate: input.nextFollowupDate ? formatUtcDateParts(input.nextFollowupDate) : null,
        stageLabel: resolveStageLabel(input.stage, input.stageFormatted),
        stateLabel: resolveStateLabel(input.stateCode, input.stateCodeFormatted),
        nextStep: normalizedNextStep,
    };

    // BR30 & §8.5: Closed deals (Inactive / Won or Lost) never carry an active risk flag.
    if (input.stateCode === OPPORTUNITY_STATE_INACTIVE) {
        return {
            status: "Closed",
            summary: "Closed Opportunity — no active risk flags apply.",
            reasons: [],
            missingFields: [],
            evaluatedAtUtc,
            utcToday: utcTodayStr,
            staleDaysThreshold: STALE_DAYS_THRESHOLD,
            sourceFacts,
        };
    }

    // Missing or unrecognized Opportunity state cannot be evaluated as Healthy or Closed.
    if (input.stateCode !== OPPORTUNITY_STATE_ACTIVE) {
        return {
            status: "Data unavailable",
            summary: "Opportunity state is unavailable; deal health cannot be confirmed.",
            reasons: [],
            missingFields: ["Opportunity State (statecode)"],
            evaluatedAtUtc,
            utcToday: utcTodayStr,
            staleDaysThreshold: STALE_DAYS_THRESHOLD,
            sourceFacts,
        };
    }

    // Open Opportunity: validate all required BR30 source facts and surface all applicable risk reasons.
    const missingFields: string[] = [];
    const reasons: RiskReason[] = [];

    // 1. Expected Close Date < UTC Today
    if (input.expectedCloseDate === null) {
        missingFields.push("Expected Close Date");
    } else {
        const dayDiff = diffCalendarDays(input.expectedCloseDate, utcTodayParts);
        if (dayDiff < 0) {
            const overdueDays = Math.abs(dayDiff);
            const sourceValue = formatUtcDateParts(input.expectedCloseDate);
            reasons.push({
                code: "EXPECTED_CLOSE_OVERDUE",
                title: "Expected Close Date overdue",
                detail: `Expected Close Date (${sourceValue}) is before UTC Today (${utcTodayStr}) — ${pluralizeDays(overdueDays)} overdue.`,
                sourceField: "vn_expectedclosedate",
                sourceValue,
            });
        }
    }

    // 2. Last Progress On strictly more than 14 days before UTC as-of instant
    if (validLastProgress === null || elapsedProgressMs === null) {
        missingFields.push("Last Progress On");
    } else if (elapsedProgressMs > STALE_THRESHOLD_MS) {
        const elapsedDaysFloor = Math.floor(elapsedProgressMs / MS_PER_DAY);
        const sourceValue = formatUtcTimestamp(validLastProgress);
        const ageLabel =
            elapsedDaysFloor > STALE_DAYS_THRESHOLD
                ? `${pluralizeDays(elapsedDaysFloor)} since last progress`
                : `more than ${STALE_DAYS_THRESHOLD} days since last progress`;
        reasons.push({
            code: "STALE_PROGRESS",
            title: "Stale — no recent business progress",
            detail: `Last Progress On (${sourceValue}) is ${ageLabel} (threshold: ${STALE_DAYS_THRESHOLD} UTC days).`,
            sourceField: "vn_lastprogresson",
            sourceValue,
        });
    }

    // 3. Next Follow-up Date < UTC Today
    if (input.nextFollowupDate === null) {
        missingFields.push("Next Follow-up Date");
    } else {
        const dayDiff = diffCalendarDays(input.nextFollowupDate, utcTodayParts);
        if (dayDiff < 0) {
            const overdueDays = Math.abs(dayDiff);
            const sourceValue = formatUtcDateParts(input.nextFollowupDate);
            reasons.push({
                code: "FOLLOWUP_OVERDUE",
                title: "Next Follow-up Date overdue",
                detail: `Next Follow-up Date (${sourceValue}) is before UTC Today (${utcTodayStr}) — ${pluralizeDays(overdueDays)} overdue.`,
                sourceField: "vn_nextfollowupdate",
                sourceValue,
            });
        }
    }

    // BR30 & §8.5: Missing required data is Data unavailable, never Healthy.
    if (missingFields.length > 0) {
        const missingList = missingFields.join(", ");
        const summary =
            reasons.length > 0
                ? `Required risk data unavailable (${missingList}); ${reasons.length} active risk ${reasons.length === 1 ? "signal" : "signals"} also detected on available dates.`
                : `Required risk data unavailable (${missingList}); cannot confirm Healthy status.`;
        return {
            status: "Data unavailable",
            summary,
            reasons,
            missingFields,
            evaluatedAtUtc,
            utcToday: utcTodayStr,
            staleDaysThreshold: STALE_DAYS_THRESHOLD,
            sourceFacts,
        };
    }

    if (reasons.length > 0) {
        return {
            status: "At Risk",
            summary: `${reasons.length} active BR30 risk ${reasons.length === 1 ? "factor" : "factors"} identified as of ${evaluatedAtUtc}.`,
            reasons,
            missingFields: [],
            evaluatedAtUtc,
            utcToday: utcTodayStr,
            staleDaysThreshold: STALE_DAYS_THRESHOLD,
            sourceFacts,
        };
    }

    return {
        status: "Healthy",
        summary: `No active BR30 risk flags as of ${evaluatedAtUtc}.`,
        reasons: [],
        missingFields: [],
        evaluatedAtUtc,
        utcToday: utcTodayStr,
        staleDaysThreshold: STALE_DAYS_THRESHOLD,
        sourceFacts,
    };
}
