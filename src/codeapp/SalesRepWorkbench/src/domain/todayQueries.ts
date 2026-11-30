/**
 * Pure server-filtered, selected-column, 50-row paged OData query builders
 * and narrow Lead update validators for CA01 Today (§1.1, §3.3, §8.5).
 */

import type { IGetAllOptions } from "../generated/models/CommonModels";
import type { CrmRecordEntity } from "../utils/crmLinks";
import { getUtcTodayYmd } from "../utils/odataUtils";
import { CLOSING_SOON_DAYS, MS_PER_DAY, STALE_DAYS_THRESHOLD } from "./dealRisk";

/** §8.5 hard page cap: server-filtered pages of at most 50 records. */
export const TODAY_PAGE_SIZE = 50;

export const OWNER_EQUAL_USER_ID_FILTER =
    "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='ownerid')";

export const LEAD_STATUS_NEW = 100000000;
export const LEAD_STATUS_CONTACTED = 100000001;
export const OPPORTUNITY_STATUS_OPEN = 100000000;

export type OpportunityQueueScope = "my" | "permitted";

/** Selected columns only for Due Open Leads (V02-aligned + narrow inline edit columns). */
export const LEAD_TODAY_SELECT: readonly string[] = [
    "vn_leadid",
    "vn_name",
    "vn_companyname",
    "vn_rating",
    "vn_source",
    "vn_nextstep",
    "vn_nextfollowupdate",
    "statuscode",
    "statecode",
    "_ownerid_value",
];

/** Selected columns only for Due/Overdue Native Tasks & Phone Calls (V10/V11-aligned). */
export const ACTIVITY_TODAY_SELECT: readonly string[] = [
    "activityid",
    "subject",
    "activitytypecode",
    "scheduledend",
    "prioritycode",
    "statecode",
    "_regardingobjectid_value",
    "_ownerid_value",
];

/** Selected columns only for At-Risk / Closing Open Opportunities (V08/BR30-aligned). */
export const OPPORTUNITY_TODAY_SELECT: readonly string[] = [
    "vn_opportunityid",
    "vn_name",
    "vn_stage",
    "vn_total",
    "vn_probability",
    "vn_expectedclosedate",
    "vn_nextfollowupdate",
    "vn_lastprogresson",
    "vn_nextstep",
    "statecode",
    "statuscode",
    "_vn_account_value",
    "_ownerid_value",
];

function formatUtcIsoSeconds(date: Date): string {
    return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

function addUtcDaysYmd(utcNow: Date, days: number): string {
    const shifted = new Date(
        Date.UTC(
            utcNow.getUTCFullYear(),
            utcNow.getUTCMonth(),
            utcNow.getUTCDate() + days
        )
    );
    return getUtcTodayYmd(shifted);
}

/**
 * Returns the end of the user's current local calendar day as an ISO UTC string
 * for server-filtering UserLocal `activitypointer.scheduledend` (§1.1).
 */
export function getEndOfLocalDayUtcIso(localNow: Date = new Date()): string {
    const endOfLocalDay = new Date(
        localNow.getFullYear(),
        localNow.getMonth(),
        localNow.getDate(),
        23,
        59,
        59,
        999
    );
    return formatUtcIsoSeconds(endOfLocalDay);
}

/**
 * Builds server-filtered, 50-row paged query options for signed-in user's Due Open Leads (V02).
 */
export function buildDueLeadsQueryOptions(
    utcNow: Date = new Date(),
    skipToken?: string
): IGetAllOptions {
    const utcTodayYmd = getUtcTodayYmd(utcNow);
    const options: IGetAllOptions = {
        select: [...LEAD_TODAY_SELECT],
        filter: `statecode eq 0 and ${OWNER_EQUAL_USER_ID_FILTER} and vn_nextfollowupdate le ${utcTodayYmd}`,
        orderBy: ["vn_nextfollowupdate asc", "vn_rating asc"],
        maxPageSize: TODAY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

/**
 * Builds server-filtered, 50-row paged query options for signed-in user's unfinished
 * due/overdue native Tasks & Phone Calls (V10/V11).
 */
export function buildDueActivitiesQueryOptions(
    localNow: Date = new Date(),
    skipToken?: string
): IGetAllOptions {
    const endOfLocalTodayUtc = getEndOfLocalDayUtcIso(localNow);
    const options: IGetAllOptions = {
        select: [...ACTIVITY_TODAY_SELECT],
        filter: `statecode eq 0 and ${OWNER_EQUAL_USER_ID_FILTER} and (activitytypecode eq 'task' or activitytypecode eq 'phonecall') and scheduledend le ${endOfLocalTodayUtc}`,
        orderBy: ["scheduledend asc", "prioritycode desc"],
        maxPageSize: TODAY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

/**
 * Builds server-filtered, 50-row paged query options for relevant At-Risk or Closing-Soon
 * Open Opportunities (V08/BR30).
 *
 * - `scope = "my"`: restricts to signed-in user's owned Open Opportunities (`EqualUserId`).
 * - `scope = "permitted"`: lets Dataverse RBAC enforce Business Unit / role visibility server-side.
 */
export function buildAtRiskClosingOpportunitiesQueryOptions(
    utcNow: Date = new Date(),
    scope: OpportunityQueueScope = "my",
    skipToken?: string
): IGetAllOptions {
    const utcTodayYmd = getUtcTodayYmd(utcNow);
    const closingSoonYmd = addUtcDaysYmd(utcNow, CLOSING_SOON_DAYS);
    const staleCutoffIso = formatUtcIsoSeconds(
        new Date(utcNow.getTime() - STALE_DAYS_THRESHOLD * MS_PER_DAY)
    );

    const ownerClause = scope === "my" ? ` and ${OWNER_EQUAL_USER_ID_FILTER}` : "";
    const riskOrClosingClause = `(vn_expectedclosedate le ${closingSoonYmd} or vn_nextfollowupdate lt ${utcTodayYmd} or vn_lastprogresson lt ${staleCutoffIso} or vn_lastprogresson eq null)`;

    const options: IGetAllOptions = {
        select: [...OPPORTUNITY_TODAY_SELECT],
        filter: `statecode eq 0 and statuscode eq ${OPPORTUNITY_STATUS_OPEN}${ownerClause} and ${riskOrClosingClause}`,
        orderBy: ["vn_expectedclosedate asc", "vn_nextfollowupdate asc"],
        maxPageSize: TODAY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

export function classifyLeadTiming(
    nextFollowupYmd: string | null,
    utcTodayYmd: string
): "Overdue" | "Due Today" | "Upcoming" {
    if (!nextFollowupYmd) {
        return "Upcoming";
    }
    if (nextFollowupYmd < utcTodayYmd) {
        return "Overdue";
    }
    if (nextFollowupYmd === utcTodayYmd) {
        return "Due Today";
    }
    return "Upcoming";
}

export function classifyActivityTiming(
    scheduledEndIso: string | null | undefined,
    now: Date = new Date()
): "Overdue" | "Due Today" {
    if (!scheduledEndIso) {
        return "Due Today";
    }
    const dt = new Date(scheduledEndIso);
    if (Number.isNaN(dt.getTime())) {
        return "Due Today";
    }
    return dt.getTime() < now.getTime() ? "Overdue" : "Due Today";
}

/**
 * Resolves Dataverse activitypointer `activitytypecode` (string or legacy numeric code)
 * to a Model-Driven entity logical name (`"task"` or `"phonecall"`).
 */
export function getActivityEntityLogicalName(
    activityTypeCode: string | number | null | undefined
): Extract<CrmRecordEntity, "task" | "phonecall"> | null {
    if (activityTypeCode === 4212 || String(activityTypeCode).toLowerCase() === "task") {
        return "task";
    }
    if (activityTypeCode === 4210 || String(activityTypeCode).toLowerCase() === "phonecall") {
        return "phonecall";
    }
    return null;
}

export interface LeadQuickUpdateInput {
    readonly statusCode: number | null | undefined;
    readonly nextStep: string;
    readonly nextFollowUpDate: string;
}

export interface NarrowLeadPatchPayload {
    readonly vn_nextstep: string;
    readonly vn_nextfollowupdate: string;
}

export type LeadQuickUpdateValidationResult =
    | {
          readonly ok: true;
          readonly payload: NarrowLeadPatchPayload;
      }
    | {
          readonly ok: false;
          readonly error: string;
      };

function isValidIsoDateOnly(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) {
        return false;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const check = new Date(Date.UTC(year, month - 1, day));
    return (
        check.getUTCFullYear() === year &&
        check.getUTCMonth() + 1 === month &&
        check.getUTCDate() === day
    );
}

/**
 * Validates and builds the narrow authorized Lead update payload (§8.5 + PL01 DomainValidators.ValidateOpenLead).
 * Permits ONLY `vn_nextstep` and `vn_nextfollowupdate` — zero out-of-scope Lead mutations.
 */
export function validateLeadQuickUpdate(
    input: LeadQuickUpdateInput
): LeadQuickUpdateValidationResult {
    const trimmedDate = input.nextFollowUpDate.trim();
    if (!trimmedDate || !isValidIsoDateOnly(trimmedDate)) {
        return {
            ok: false,
            error: "Next Follow-up Date is required and must be a valid YYYY-MM-DD date.",
        };
    }

    const trimmedStep = input.nextStep.trim();
    if (input.statusCode === LEAD_STATUS_CONTACTED && trimmedStep.length === 0) {
        return {
            ok: false,
            error: "Contacted Leads require a nonblank Next Step (matches server rule PL01).",
        };
    }

    if (trimmedStep.length > 500) {
        return {
            ok: false,
            error: "Next Step must be 500 characters or fewer.",
        };
    }

    return {
        ok: true,
        payload: {
            vn_nextstep: trimmedStep,
            vn_nextfollowupdate: trimmedDate,
        },
    };
}
