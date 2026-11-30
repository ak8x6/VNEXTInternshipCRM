/**
 * Pure deterministic BR03 Lead readiness assessment, server-paged lookup query builders,
 * and strict 3-path EXT10 (`vn_QualifyLead`) payload validation for CA02 Qualify (§7.1, §8.5).
 *
 * Parity guarantee: Matches `DomainValidators.ValidateLeadQualificationReadiness`,
 * `DomainValidators.ResolveCustomerSelectionPath`, and `QualifyLeadApiPlugin.cs` 1:1.
 */

import type { IGetAllOptions } from "../generated/models/CommonModels";
import type { Vn_QualifyLeadRequest } from "../generated/models/Vn_QualifyLeadModel";
import {
    cleanGuid,
    extractDateOnlyYmd,
    getUtcTodayYmd,
    isValidGuid,
    normalizeRowVersion,
} from "../utils/odataUtils";
import { OWNER_EQUAL_USER_ID_FILTER } from "./todayQueries";

export const QUALIFY_PAGE_SIZE = 50;

export const LEAD_STATE_ACTIVE = 0;
export const LEAD_STATUS_NEW = 100000000;
export const LEAD_STATUS_CONTACTED = 100000001;
export const LEAD_STATUS_QUALIFIED = 100000002;
export const LEAD_STATUS_DISQUALIFIED = 100000003;

export const MAX_LEAD_BUDGET = 1_000_000_000;
export const MAX_EMAIL_LENGTH = 254;

export type CustomerSelectionPath =
    | "reuse_account_and_contact"
    | "reuse_account_create_contact"
    | "create_account_and_contact";

export const QUALIFY_LEAD_PICKER_SELECT: readonly string[] = [
    "vn_leadid",
    "vn_name",
    "vn_companyname",
    "statuscode",
    "statecode",
    "vn_nextfollowupdate",
];

export const QUALIFY_LEAD_DETAIL_SELECT: readonly string[] = [
    "vn_leadid",
    "vn_name",
    "statecode",
    "statuscode",
    "vn_companyname",
    "vn_firstname",
    "vn_lastname",
    "vn_email",
    "vn_phone",
    "vn_need",
    "vn_nextstep",
    "vn_nextfollowupdate",
    "vn_budget",
    "vn_buyingtargetdate",
    "_vn_account_value",
    "_vn_contact_value",
    "_vn_opportunity_value",
    "vn_qualifiedon",
    "versionnumber",
];

export const QUALIFY_ACCOUNT_SELECT: readonly string[] = [
    "accountid",
    "name",
    "statecode",
];

export const QUALIFY_CONTACT_SELECT: readonly string[] = [
    "contactid",
    "fullname",
    "emailaddress1",
    "telephone1",
    "_parentcustomerid_value",
    "statecode",
];

function escapeODataStringLiteral(value: string): string {
    return value.replace(/'/g, "''");
}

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
 * Exact parity with `DomainValidators.IsValidEmail` (`DomainValidators.cs`).
 */
export function isValidLeadEmail(email: string | null | undefined): boolean {
    if (!email) {
        return false;
    }
    const trimmed = email.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_EMAIL_LENGTH) {
        return false;
    }
    if (/\s/.test(trimmed)) {
        return false;
    }
    const parts = trimmed.split("@");
    if (parts.length !== 2 || parts[0].length === 0 || parts[1].length === 0) {
        return false;
    }
    const host = parts[1];
    if (!host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
        return false;
    }
    const labels = host.split(".");
    if (labels.length < 2) {
        return false;
    }
    return labels.every((lbl) => lbl.length > 0);
}

/**
 * Exact parity with `DomainValidators.ValidateLeadQualificationReadiness` budget rule.
 */
export function isValidLeadBudget(budget: number | null | undefined): boolean {
    if (budget === null || budget === undefined) {
        return true;
    }
    if (!Number.isFinite(budget) || budget < 0 || budget > MAX_LEAD_BUDGET) {
        return false;
    }
    const scaled = budget * 100;
    return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/**
 * Builds server-filtered, 50-row paged Open Leads picker query for the signed-in user.
 */
export function buildQualifyOpenLeadsQueryOptions(skipToken?: string): IGetAllOptions {
    const options: IGetAllOptions = {
        select: [...QUALIFY_LEAD_PICKER_SELECT],
        filter: `statecode eq 0 and ${OWNER_EQUAL_USER_ID_FILTER}`,
        orderBy: ["statuscode desc", "vn_nextfollowupdate asc"],
        maxPageSize: QUALIFY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

/**
 * Builds server-filtered, 50-row paged Active Accounts query (optional server-side name search).
 */
export function buildActiveAccountsQueryOptions(
    searchTerm?: string,
    skipToken?: string
): IGetAllOptions {
    const trimmed = searchTerm?.trim() ?? "";
    const filter = trimmed
        ? `statecode eq 0 and contains(name,'${escapeODataStringLiteral(trimmed)}')`
        : "statecode eq 0";

    const options: IGetAllOptions = {
        select: [...QUALIFY_ACCOUNT_SELECT],
        filter,
        orderBy: ["name asc"],
        maxPageSize: QUALIFY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

/**
 * Builds server-filtered, 50-row paged Active Matching Contacts query strictly scoped to `accountId`.
 */
export function buildMatchingContactsQueryOptions(
    accountId: string,
    skipToken?: string
): IGetAllOptions | null {
    const cleanAccount = cleanGuid(accountId);
    if (!isValidGuid(cleanAccount)) {
        return null;
    }
    const options: IGetAllOptions = {
        select: [...QUALIFY_CONTACT_SELECT],
        filter: `statecode eq 0 and _parentcustomerid_value eq ${cleanAccount}`,
        orderBy: ["fullname asc"],
        maxPageSize: QUALIFY_PAGE_SIZE,
    };
    if (skipToken && skipToken.trim()) {
        options.skipToken = skipToken.trim();
    }
    return options;
}

export interface LeadReadinessSource {
    readonly stateCode: number | null | undefined;
    readonly statusCode: number | null | undefined;
    readonly companyName: string | null | undefined;
    readonly lastName: string | null | undefined;
    readonly email: string | null | undefined;
    readonly phone: string | null | undefined;
    readonly need: string | null | undefined;
    readonly nextStep: string | null | undefined;
    readonly nextFollowUpDate: string | null | undefined;
    readonly budget: number | null | undefined;
}

export interface ReadinessCheckItem {
    readonly key: string;
    readonly label: string;
    readonly ok: boolean;
    readonly detail: string;
}

export interface LeadReadinessAssessment {
    readonly isReady: boolean;
    readonly isAlreadyQualified: boolean;
    readonly isDisqualified: boolean;
    readonly checks: readonly ReadinessCheckItem[];
    readonly missingLabels: readonly string[];
}

/**
 * Pure read-only BR03 readiness assessment mirroring `DomainValidators.ValidateLeadQualificationReadiness`.
 */
export function assessLeadQualificationReadiness(
    lead: LeadReadinessSource
): LeadReadinessAssessment {
    const isAlreadyQualified =
        lead.stateCode !== LEAD_STATE_ACTIVE && lead.statusCode === LEAD_STATUS_QUALIFIED;
    const isDisqualified =
        lead.stateCode !== LEAD_STATE_ACTIVE && !isAlreadyQualified;

    const hasEmail = Boolean(lead.email && lead.email.trim());
    const hasPhone = Boolean(lead.phone && lead.phone.trim());
    const emailFormatOk = !hasEmail || isValidLeadEmail(lead.email);
    const budgetOk = isValidLeadBudget(lead.budget);
    const followUpYmd = extractDateOnlyYmd(lead.nextFollowUpDate);

    const checks: ReadinessCheckItem[] = [
        {
            key: "status",
            label: "Active & Contacted",
            ok:
                lead.stateCode === LEAD_STATE_ACTIVE &&
                lead.statusCode === LEAD_STATUS_CONTACTED,
            detail:
                lead.stateCode === LEAD_STATE_ACTIVE &&
                lead.statusCode === LEAD_STATUS_CONTACTED
                    ? "Active Contacted Lead"
                    : "Lead must be Active with Status = Contacted",
        },
        {
            key: "company",
            label: "Company Name",
            ok: Boolean(lead.companyName && lead.companyName.trim()),
            detail: lead.companyName?.trim() || "Missing Company Name",
        },
        {
            key: "lastname",
            label: "Last Name",
            ok: Boolean(lead.lastName && lead.lastName.trim()),
            detail: lead.lastName?.trim() || "Missing Last Name",
        },
        {
            key: "contactChannel",
            label: "Email or Phone",
            ok: (hasEmail || hasPhone) && emailFormatOk,
            detail:
                !hasEmail && !hasPhone
                    ? "Missing Email and Phone"
                    : !emailFormatOk
                    ? "Email format is invalid"
                    : [lead.email?.trim(), lead.phone?.trim()].filter(Boolean).join(" / "),
        },
        {
            key: "need",
            label: "Business Need",
            ok: Boolean(lead.need && lead.need.trim()),
            detail: lead.need?.trim() ? "Provided" : "Missing Business Need",
        },
        {
            key: "nextStep",
            label: "Next Step",
            ok: Boolean(lead.nextStep && lead.nextStep.trim()),
            detail: lead.nextStep?.trim() ? "Provided" : "Missing Next Step",
        },
        {
            key: "nextFollowUp",
            label: "Next Follow-up Date",
            ok: Boolean(followUpYmd),
            detail: followUpYmd ? `${followUpYmd} (UTC)` : "Missing Next Follow-up Date",
        },
    ];

    if (lead.budget !== null && lead.budget !== undefined) {
        checks.push({
            key: "budget",
            label: "Optional Budget Validity",
            ok: budgetOk,
            detail: budgetOk
                ? "Valid USD budget"
                : "Budget must be between 0 and 1,000,000,000 (max 2 decimals)",
        });
    }

    const missingLabels = checks.filter((c) => !c.ok).map((c) => c.label);

    return {
        isReady: !isAlreadyQualified && !isDisqualified && missingLabels.length === 0,
        isAlreadyQualified,
        isDisqualified,
        checks,
        missingLabels,
    };
}

export interface QualifyFormDraft {
    readonly leadId: string;
    readonly expectedRowVersion: string | null | undefined;
    readonly opportunityName: string;
    readonly expectedCloseDateYmd: string;
    readonly path: CustomerSelectionPath;
    readonly existingAccountId?: string | null;
    readonly existingContactId?: string | null;
    readonly confirmCreateContact: boolean;
    readonly confirmCreateBoth: boolean;
}

export type QualifyPayloadValidationResult =
    | {
          readonly ok: true;
          readonly request: Vn_QualifyLeadRequest;
      }
    | {
          readonly ok: false;
          readonly error: string;
      };

/**
 * Validates Qualify inputs & builds the exact §7.1 `EXT10` (`vn_QualifyLead`) payload.
 * Guarantees Contact-without-Account can never be sent and creation confirmations are enforced.
 */
export function buildQualifyActionInput(
    draft: QualifyFormDraft,
    utcNow: Date = new Date()
): QualifyPayloadValidationResult {
    const leadId = cleanGuid(draft.leadId);
    if (!isValidGuid(leadId)) {
        return { ok: false, error: "Select a valid Lead before qualifying." };
    }

    const oppName = draft.opportunityName.trim();
    if (!oppName) {
        return { ok: false, error: "Opportunity Name is required." };
    }
    if (oppName.length > 200) {
        return { ok: false, error: "Opportunity Name must be 200 characters or fewer." };
    }

    const closeYmd = draft.expectedCloseDateYmd.trim();
    if (!closeYmd || !isValidIsoDateOnly(closeYmd)) {
        return {
            ok: false,
            error: "Expected Close Date is required and must be a valid YYYY-MM-DD date.",
        };
    }

    const utcTodayYmd = getUtcTodayYmd(utcNow);
    if (closeYmd < utcTodayYmd) {
        return {
            ok: false,
            error: `Expected Close Date must be on or after UTC Today (${utcTodayYmd}).`,
        };
    }

    const normalizedRowVersion = normalizeRowVersion(draft.expectedRowVersion);

    const request: Vn_QualifyLeadRequest = {
        id: leadId,
        OpportunityName: oppName,
        ExpectedCloseDate: `${closeYmd}T00:00:00Z`,
    };

    if (normalizedRowVersion) {
        request.ExpectedRowVersion = normalizedRowVersion;
    }

    if (draft.path === "reuse_account_and_contact") {
        const accId = cleanGuid(draft.existingAccountId);
        const conId = cleanGuid(draft.existingContactId);
        if (!isValidGuid(accId)) {
            return {
                ok: false,
                error: "Path 1 requires selecting an existing active Account.",
            };
        }
        if (!isValidGuid(conId)) {
            return {
                ok: false,
                error: "Path 1 requires selecting a matching active Contact under the chosen Account.",
            };
        }
        request.ExistingAccountId = accId;
        request.ExistingContactId = conId;
    } else if (draft.path === "reuse_account_create_contact") {
        const accId = cleanGuid(draft.existingAccountId);
        if (!isValidGuid(accId)) {
            return {
                ok: false,
                error: "Path 2 requires selecting an existing active Account.",
            };
        }
        if (!draft.confirmCreateContact) {
            return {
                ok: false,
                error: "Confirm creating a new Contact under the selected Account before submitting.",
            };
        }
        request.ExistingAccountId = accId;
    } else if (draft.path === "create_account_and_contact") {
        if (!draft.confirmCreateBoth) {
            return {
                ok: false,
                error: "Confirm creating a new Account and Contact from this Lead before submitting.",
            };
        }
    }

    return { ok: true, request };
}

/**
 * Picks a sensible default Expected Close Date for the Qualify form:
 * uses Lead's `vn_buyingtargetdate` if it is valid and >= UTC Today, otherwise UTC Today.
 */
export function resolveDefaultExpectedCloseYmd(
    buyingTargetDate: string | null | undefined,
    utcNow: Date = new Date()
): string {
    const utcTodayYmd = getUtcTodayYmd(utcNow);
    const targetYmd = extractDateOnlyYmd(buyingTargetDate);
    if (targetYmd && isValidIsoDateOnly(targetYmd) && targetYmd >= utcTodayYmd) {
        return targetYmd;
    }
    return utcTodayYmd;
}
