/**
 * Signed-in Dataverse read loaders & single-authority EXT10 (`vn_QualifyLead`) invoker for CA02 (§7.1, §8.5).
 *
 * Security & Architecture Guarantees:
 * - ZERO direct browser creation of Accounts, Contacts, Opportunities, or BPF rows.
 * - Uses ONLY generated Dataverse services (`Vn_leadsService`, `AccountsService`, `ContactsService`)
 *   for read lookups and generated `Vn_QualifyLeadService` for qualification.
 * - Executes strictly under the signed-in user's hosted Dataverse connection.
 */

import { AccountsService } from "../generated/services/AccountsService";
import { ContactsService } from "../generated/services/ContactsService";
import { Vn_leadsService } from "../generated/services/Vn_leadsService";
import { Vn_QualifyLeadService } from "../generated/services/Vn_QualifyLeadService";
import type {
    Vn_QualifyLeadRequest,
    Vn_QualifyLeadResponse,
} from "../generated/models/Vn_QualifyLeadModel";
import {
    assessLeadQualificationReadiness,
    buildActiveAccountsQueryOptions,
    buildMatchingContactsQueryOptions,
    buildQualifyOpenLeadsQueryOptions,
    QUALIFY_LEAD_DETAIL_SELECT,
    type LeadReadinessAssessment,
} from "../domain/qualifyLogic";
import {
    cleanGuid,
    extractDateOnlyYmd,
    formatUtcTimestamp,
    normalizeRowVersion,
    parseCrmError,
    type ParsedCrmError,
} from "../utils/odataUtils";
import type { PagedFetchResult } from "./todayService";

const FORMATTED_SUFFIX = "@OData.Community.Display.V1.FormattedValue";

const LEAD_STATUS_LABELS: Readonly<Record<number, string>> = {
    100000000: "New",
    100000001: "Contacted",
    100000002: "Qualified",
    100000003: "Disqualified",
};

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

export interface QualifyLeadPickerItem {
    readonly id: string;
    readonly name: string;
    readonly companyName: string | null;
    readonly statusCode: number | null;
    readonly statusLabel: string;
    readonly nextFollowUpYmd: string | null;
}

export interface QualifyLeadDetail {
    readonly id: string;
    readonly name: string;
    readonly stateCode: number | null;
    readonly statusCode: number | null;
    readonly statusLabel: string;
    readonly companyName: string | null;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly email: string | null;
    readonly phone: string | null;
    readonly need: string | null;
    readonly nextStep: string | null;
    readonly nextFollowUpYmd: string | null;
    readonly budget: number | null;
    readonly budgetFormatted: string | null;
    readonly buyingTargetDateYmd: string | null;
    readonly rowVersion: string;
    readonly existingQualifiedAccountId: string | null;
    readonly existingQualifiedContactId: string | null;
    readonly existingQualifiedOpportunityId: string | null;
    readonly qualifiedOnUtcLabel: string | null;
    readonly readiness: LeadReadinessAssessment;
}

export interface ActiveAccountOption {
    readonly id: string;
    readonly name: string;
}

export interface ActiveContactOption {
    readonly id: string;
    readonly fullName: string;
    readonly email: string | null;
    readonly phone: string | null;
}

export type SingleFetchResult<T> =
    | { readonly ok: true; readonly data: T }
    | { readonly ok: false; readonly error: ParsedCrmError };

export async function fetchQualifiableLeadsPage(
    skipToken?: string
): Promise<PagedFetchResult<QualifyLeadPickerItem>> {
    try {
        const res = await Vn_leadsService.getAll(buildQualifyOpenLeadsQueryOptions(skipToken));
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }
        const rows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: QualifyLeadPickerItem[] = rows
            .map((row) => {
                const id = cleanGuid(readString(row, "vn_leadid"));
                if (!id) {
                    return null;
                }
                const statusCode = readNumber(row, "statuscode");
                return {
                    id,
                    name: readString(row, "vn_name") ?? "Untitled Lead",
                    companyName: readString(row, "vn_companyname"),
                    statusCode,
                    statusLabel:
                        readFormatted(row, "statuscode") ??
                        (statusCode !== null ? LEAD_STATUS_LABELS[statusCode] : undefined) ??
                        "Open",
                    nextFollowUpYmd: extractDateOnlyYmd(readString(row, "vn_nextfollowupdate")),
                };
            })
            .filter((item): item is QualifyLeadPickerItem => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export async function fetchLeadQualificationDetail(
    leadId: string
): Promise<SingleFetchResult<QualifyLeadDetail>> {
    try {
        const cleanId = cleanGuid(leadId);
        const res = await Vn_leadsService.get(cleanId, {
            select: [...QUALIFY_LEAD_DETAIL_SELECT],
        });
        if (!res.success || !res.data) {
            return { ok: false, error: parseCrmError(res.error) };
        }

        const row = res.data as unknown as Record<string, unknown>;
        const stateCode = readNumber(row, "statecode");
        const statusCode = readNumber(row, "statuscode");
        const companyName = readString(row, "vn_companyname");
        const lastName = readString(row, "vn_lastname");
        const email = readString(row, "vn_email");
        const phone = readString(row, "vn_phone");
        const need = readString(row, "vn_need");
        const nextStep = readString(row, "vn_nextstep");
        const nextFollowUpRaw = readString(row, "vn_nextfollowupdate");
        const budget = readNumber(row, "vn_budget");

        // Extract opaque RowVersion from @odata.etag with safe versionnumber fallback
        const rowVersion =
            normalizeRowVersion(row["@odata.etag"] as string | null | undefined) ||
            normalizeRowVersion(row["versionnumber"] as string | number | null | undefined);

        const readiness = assessLeadQualificationReadiness({
            stateCode,
            statusCode,
            companyName,
            lastName,
            email,
            phone,
            need,
            nextStep,
            nextFollowUpDate: nextFollowUpRaw,
            budget,
        });

        const existingAcc = cleanGuid(readString(row, "_vn_account_value")) || null;
        const existingCon = cleanGuid(readString(row, "_vn_contact_value")) || null;
        const existingOpp = cleanGuid(readString(row, "_vn_opportunity_value")) || null;

        return {
            ok: true,
            data: {
                id: cleanGuid(readString(row, "vn_leadid")) || cleanId,
                name: readString(row, "vn_name") ?? "Untitled Lead",
                stateCode,
                statusCode,
                statusLabel:
                    readFormatted(row, "statuscode") ??
                    (statusCode !== null ? LEAD_STATUS_LABELS[statusCode] : undefined) ??
                    "Unknown",
                companyName,
                firstName: readString(row, "vn_firstname"),
                lastName,
                email,
                phone,
                need,
                nextStep,
                nextFollowUpYmd: extractDateOnlyYmd(nextFollowUpRaw),
                budget,
                budgetFormatted: readFormatted(row, "vn_budget"),
                buyingTargetDateYmd: extractDateOnlyYmd(readString(row, "vn_buyingtargetdate")),
                rowVersion,
                existingQualifiedAccountId: existingAcc,
                existingQualifiedContactId: existingCon,
                existingQualifiedOpportunityId: existingOpp,
                qualifiedOnUtcLabel: formatUtcTimestamp(readString(row, "vn_qualifiedon")),
                readiness,
            },
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export async function fetchActiveAccountsPage(
    searchTerm?: string,
    skipToken?: string
): Promise<PagedFetchResult<ActiveAccountOption>> {
    try {
        const res = await AccountsService.getAll(
            buildActiveAccountsQueryOptions(searchTerm, skipToken)
        );
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }
        const rows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: ActiveAccountOption[] = rows
            .map((row) => {
                const id = cleanGuid(readString(row, "accountid"));
                if (!id) {
                    return null;
                }
                return {
                    id,
                    name: readString(row, "name") ?? "Unnamed Account",
                };
            })
            .filter((item): item is ActiveAccountOption => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export async function fetchMatchingContactsPage(
    accountId: string,
    skipToken?: string
): Promise<PagedFetchResult<ActiveContactOption>> {
    const options = buildMatchingContactsQueryOptions(accountId, skipToken);
    if (!options) {
        return { ok: true, items: [], nextSkipToken: null };
    }

    try {
        const res = await ContactsService.getAll(options);
        if (!res.success) {
            return { ok: false, error: parseCrmError(res.error) };
        }
        const rows = (res.data ?? []) as unknown as Record<string, unknown>[];
        const items: ActiveContactOption[] = rows
            .map((row) => {
                const id = cleanGuid(readString(row, "contactid"));
                if (!id) {
                    return null;
                }
                return {
                    id,
                    fullName: readString(row, "fullname") ?? "Unnamed Contact",
                    email: readString(row, "emailaddress1"),
                    phone: readString(row, "telephone1"),
                };
            })
            .filter((item): item is ActiveContactOption => item !== null);

        return {
            ok: true,
            items,
            nextSkipToken: res.skipToken?.trim() ? res.skipToken.trim() : null,
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}

export type QualifyExecutionResult =
    | {
          readonly ok: true;
          readonly response: Vn_QualifyLeadResponse;
      }
    | {
          readonly ok: false;
          readonly error: ParsedCrmError;
      };

/**
 * Executes single-authority bound Custom API `EXT10` (`vn_QualifyLead`) via the generated service.
 */
export async function executeQualifyLead(
    request: Vn_QualifyLeadRequest
): Promise<QualifyExecutionResult> {
    try {
        const res = await Vn_QualifyLeadService.vn_QualifyLead(
            request.id,
            request.OpportunityName,
            request.ExpectedCloseDate,
            request.ExpectedRowVersion,
            request.ExistingAccountId,
            request.ExistingContactId
        );
        if (!res.success || !res.data) {
            return { ok: false, error: parseCrmError(res.error) };
        }

        const raw = res.data as unknown as Record<string, unknown>;
        return {
            ok: true,
            response: {
                AccountId: cleanGuid(readString(raw, "AccountId")),
                ContactId: cleanGuid(readString(raw, "ContactId")),
                OpportunityId: cleanGuid(readString(raw, "OpportunityId")),
                WasAlreadyQualified: Boolean(raw["WasAlreadyQualified"]),
                CorrelationId: readString(raw, "CorrelationId") ?? "",
            },
        };
    } catch (err) {
        return { ok: false, error: parseCrmError(err) };
    }
}
