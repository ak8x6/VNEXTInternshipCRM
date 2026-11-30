/**
 * Signed-in Dataverse data loaders & narrow Lead updater for CA01 Today (§8.5).
 *
 * Uses ONLY the generated Power Apps Code App Dataverse services — zero raw fetch(),
 * zero stored credentials, zero Maker/Admin fallback, max 50 records per server page.
 */

import { ActivitypointersService } from "../generated/services/ActivitypointersService";
import { Vn_leadsService } from "../generated/services/Vn_leadsService";
import { Vn_opportunitiesService } from "../generated/services/Vn_opportunitiesService";
import {
    evaluateOpportunityTodayRisk,
    type OpportunityTodayRiskEvaluation,
} from "../domain/dealRisk";
import {
    buildAtRiskClosingOpportunitiesQueryOptions,
    buildDueActivitiesQueryOptions,
    buildDueLeadsQueryOptions,
    classifyActivityTiming,
    classifyLeadTiming,
    getActivityEntityLogicalName,
    type NarrowLeadPatchPayload,
    type OpportunityQueueScope,
} from "../domain/todayQueries";
import {
    cleanGuid,
    extractDateOnlyYmd,
    formatLocalActivityDateTime,
    getUtcTodayYmd,
    parseCrmError,
    type ParsedCrmError,
} from "../utils/odataUtils";

const LEAD_STATUS_LABELS: Readonly<Record<number, string>> = {
    100000000: "New",
    100000001: "Contacted",
    100000002: "Qualified",
    100000003: "Disqualified",
};

const LEAD_RATING_LABELS: Readonly<Record<number, string>> = {
    100000000: "Hot",
    100000001: "Warm",
    100000002: "Cold",
};

const LEAD_SOURCE_LABELS: Readonly<Record<number, string>> = {
    100000000: "Website",
    100000001: "Referral",
    100000002: "Cold Call",
    100000003: "Event",
};

const PRIORITY_LABELS: Readonly<Record<number, string>> = {
    0: "Low",
    1: "Normal",
    2: "High",
};

const STAGE_LABELS: Readonly<Record<number, string>> = {
    100000000: "Qualify",
    100000001: "Develop",
    100000002: "Propose",
    100000003: "Close",
};

const FORMATTED_SUFFIX = "@OData.Community.Display.V1.FormattedValue";

function readFormatted(row: Record<string, unknown>, field: string): string | null {
    const val = row[`${field}${FORMATTED_SUFFIX}`];
    return typeof val === "string" && val.trim() ? val.trim() : null;
}

function readString(row: Record<string, unknown>, field: string): string | null {
    const val = row[field];
    return typeof val === "string" && val.trim() ? val.trim() : null;
}

function readNumber(row: Record<string, unknown>, field: string): number | null {
    const val = row[field];
    return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function formatUsd(amount: number | null, formattedFromOData: string | null): string {
    if (formattedFromOData) {
        return formattedFromOData;
    }
    if (amount === null) {
        return "—";
    }
    try {
        return new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 2,
        }).format(amount);
    } catch {
        return `$${amount.toFixed(2)}`;
    }
}

export interface TodayLeadItem {
    readonly id: string;
    readonly name: string;
    readonly companyName: string | null;
    readonly statusCode: number | null;
    readonly statusLabel: string;
    readonly ratingLabel: string;
    readonly sourceLabel: string;
    readonly nextStep: string;
    readonly nextFollowUpYmd: string | null;
    readonly timing: "Overdue" | "Due Today" | "Upcoming";
    readonly ownerLabel: string | null;
}

export interface TodayActivityItem {
    readonly id: string;
    readonly subject: string;
    readonly entityLogicalName: "task" | "phonecall" | null;
    readonly typeLabel: string;
    readonly regardingLabel: string | null;
    readonly priorityLabel: string;
    readonly scheduledEndIso: string | null;
    readonly scheduledEndLocalLabel: string;
    readonly timing: "Overdue" | "Due Today";
}

export interface TodayOpportunityItem {
    readonly id: string;
    readonly name: string;
    readonly accountLabel: string | null;
    readonly ownerLabel: string | null;
    readonly stageLabel: string;
    readonly totalLabel: string;
    readonly nextStep: string | null;
    readonly risk: OpportunityTodayRiskEvaluation;
}

export type PagedFetchResult<T> =
    | {
          readonly ok: true;
          readonly items: readonly T[];
          readonly nextSkipToken: string | null;
      }
    | {
          readonly ok: false;
          readonly error: ParsedCrmError;
      };

export async function fetchDueLeadsPage(
    utcNow: Date = new Date(),
    skipToken?: string
): Promise<PagedFetchResult<TodayLeadItem>> {
    try {
        const utcTodayYmd = getUtcTodayYmd(utcNow);
        const options = buildDueLeadsQueryOptions(utcNow, skipToken);
        const res = await Vn_leadsService.getAll(options);
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }

        const rawRows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: TodayLeadItem[] = rawRows
            .map((row) => {
                const id = cleanGuid(readString(row, "vn_leadid"));
                if (!id) {
                    return null;
                }
                const statusCode = readNumber(row, "statuscode");
                const ratingCode = readNumber(row, "vn_rating");
                const sourceCode = readNumber(row, "vn_source");
                const nextFollowUpYmd = extractDateOnlyYmd(readString(row, "vn_nextfollowupdate"));

                return {
                    id,
                    name: readString(row, "vn_name") ?? "Untitled Lead",
                    companyName: readString(row, "vn_companyname"),
                    statusCode,
                    statusLabel:
                        readFormatted(row, "statuscode") ??
                        (statusCode !== null ? LEAD_STATUS_LABELS[statusCode] : undefined) ??
                        "Open",
                    ratingLabel:
                        readFormatted(row, "vn_rating") ??
                        (ratingCode !== null ? LEAD_RATING_LABELS[ratingCode] : undefined) ??
                        "—",
                    sourceLabel:
                        readFormatted(row, "vn_source") ??
                        (sourceCode !== null ? LEAD_SOURCE_LABELS[sourceCode] : undefined) ??
                        "—",
                    nextStep: readString(row, "vn_nextstep") ?? "",
                    nextFollowUpYmd,
                    timing: classifyLeadTiming(nextFollowUpYmd, utcTodayYmd),
                    ownerLabel: readFormatted(row, "_ownerid_value"),
                };
            })
            .filter((item): item is TodayLeadItem => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export async function fetchDueActivitiesPage(
    localNow: Date = new Date(),
    skipToken?: string
): Promise<PagedFetchResult<TodayActivityItem>> {
    try {
        const options = buildDueActivitiesQueryOptions(localNow, skipToken);
        const res = await ActivitypointersService.getAll(options);
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }

        const rawRows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: TodayActivityItem[] = rawRows
            .map((row) => {
                const id = cleanGuid(readString(row, "activityid"));
                if (!id) {
                    return null;
                }
                const rawType = row["activitytypecode"] as string | number | null | undefined;
                const entityLogicalName = getActivityEntityLogicalName(rawType);
                const priorityCode = readNumber(row, "prioritycode");
                const scheduledEndIso = readString(row, "scheduledend");

                const fallbackTypeLabel =
                    entityLogicalName === "task"
                        ? "Task"
                        : entityLogicalName === "phonecall"
                        ? "Phone Call"
                        : "Activity";

                return {
                    id,
                    subject: readString(row, "subject") ?? "Untitled Activity",
                    entityLogicalName,
                    typeLabel: readFormatted(row, "activitytypecode") ?? fallbackTypeLabel,
                    regardingLabel: readFormatted(row, "_regardingobjectid_value"),
                    priorityLabel:
                        readFormatted(row, "prioritycode") ??
                        (priorityCode !== null ? PRIORITY_LABELS[priorityCode] : undefined) ??
                        "Normal",
                    scheduledEndIso,
                    scheduledEndLocalLabel: formatLocalActivityDateTime(scheduledEndIso),
                    timing: classifyActivityTiming(scheduledEndIso, localNow),
                };
            })
            .filter((item): item is TodayActivityItem => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export async function fetchAtRiskClosingOpportunitiesPage(
    utcNow: Date = new Date(),
    scope: OpportunityQueueScope = "my",
    skipToken?: string
): Promise<PagedFetchResult<TodayOpportunityItem>> {
    try {
        const options = buildAtRiskClosingOpportunitiesQueryOptions(utcNow, scope, skipToken);
        const res = await Vn_opportunitiesService.getAll(options);
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }

        const rawRows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: TodayOpportunityItem[] = rawRows
            .map((row) => {
                const id = cleanGuid(readString(row, "vn_opportunityid"));
                if (!id) {
                    return null;
                }
                const stageCode = readNumber(row, "vn_stage");
                const totalNum = readNumber(row, "vn_total");
                const risk = evaluateOpportunityTodayRisk(
                    {
                        expectedCloseDate: readString(row, "vn_expectedclosedate"),
                        lastProgressOn: readString(row, "vn_lastprogresson"),
                        nextFollowupDate: readString(row, "vn_nextfollowupdate"),
                        stateCode: readNumber(row, "statecode"),
                        statusCode: readNumber(row, "statuscode"),
                    },
                    utcNow
                );

                return {
                    id,
                    name: readString(row, "vn_name") ?? "Untitled Opportunity",
                    accountLabel: readFormatted(row, "_vn_account_value"),
                    ownerLabel: readFormatted(row, "_ownerid_value"),
                    stageLabel:
                        readFormatted(row, "vn_stage") ??
                        (stageCode !== null ? STAGE_LABELS[stageCode] : undefined) ??
                        "Open",
                    totalLabel: formatUsd(totalNum, readFormatted(row, "vn_total")),
                    nextStep: readString(row, "vn_nextstep"),
                    risk,
                };
            })
            .filter((item): item is TodayOpportunityItem => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export type LeadQuickUpdateSaveResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly error: ParsedCrmError };

/**
 * Executes the narrow authorized Lead update (ONLY `vn_nextstep` and `vn_nextfollowupdate`)
 * through the generated `Vn_leadsService` as the signed-in user.
 */
export async function saveLeadQuickUpdate(
    leadId: string,
    payload: NarrowLeadPatchPayload
): Promise<LeadQuickUpdateSaveResult> {
    try {
        const res = await Vn_leadsService.update(leadId, {
            vn_nextstep: payload.vn_nextstep,
            vn_nextfollowupdate: payload.vn_nextfollowupdate,
        });
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }
        return { ok: true };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}
