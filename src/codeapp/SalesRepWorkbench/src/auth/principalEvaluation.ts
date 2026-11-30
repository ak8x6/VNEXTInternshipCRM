/**
 * Pure deterministic SR03/SR04 principal verification rules (§6.1, §8.5, §9).
 *
 * Kept free of browser/SDK imports so it can be unit-tested directly in Node
 * and imported cleanly by the live Power Apps SDK wrapper (`identityGuard.ts`).
 */

import { cleanGuid, isValidGuid, type WorkbenchErrorKind } from "../utils/odataUtils";

export const SYSTEMUSER_EQUAL_USER_ID_FILTER =
    "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')";

export const MODEL_DRIVEN_APP_UNIQUE_NAME = "vn_VNEXTSalesCRM";

export interface SessionIdentitySnapshot {
    readonly fullName?: string;
    readonly objectId?: string;
    readonly systemUserId?: string;
    readonly userPrincipalName?: string;
    readonly dataverseOrgUrl?: string;
    readonly environmentId?: string;
    readonly appId?: string;
}

export interface SystemUserPrincipalRow {
    readonly systemuserid?: string;
    readonly fullname?: string;
    readonly internalemailaddress?: string;
    readonly azureactivedirectoryobjectid?: string;
    readonly isdisabled?: boolean;
    readonly _businessunitid_value?: string;
    readonly businessunitidname?: string;
    readonly "_businessunitid_value@OData.Community.Display.V1.FormattedValue"?: string;
}

export interface VerifiedPrincipal {
    readonly systemUserId: string;
    readonly fullName: string;
    readonly email: string;
    readonly entraObjectId: string;
    readonly businessUnitId: string;
    readonly businessUnitName: string;
    readonly dataverseOrgUrl: string | null;
    readonly modelDrivenAppId: string | null;
    readonly verifiedAtUtc: string;
}

export type PrincipalVerificationResult =
    | {
          readonly ok: true;
          readonly principal: VerifiedPrincipal;
      }
    | {
          readonly ok: false;
          readonly kind: Extract<WorkbenchErrorKind, "access_denied" | "transient">;
          readonly reason: string;
          readonly correlationId: string | null;
      };

/**
 * Pure deterministic verification of the Dataverse `eq-userid` query result against the Power Apps host session.
 */
export function evaluatePrincipalVerification(
    session: SessionIdentitySnapshot | null | undefined,
    rows: readonly SystemUserPrincipalRow[] | null | undefined,
    modelDrivenAppId: string | null = null,
    verifiedAt: Date = new Date()
): PrincipalVerificationResult {
    if (!session) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Signed-in Power Apps user session is unavailable. Open this app inside the hosted Power Apps environment as an authorized CRM user.",
            correlationId: null,
        };
    }

    if (!Array.isArray(rows) || rows.length !== 1) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Effective Dataverse user identity could not be verified via the fixed systemuser eq-userid query. Access denied (no fallback connection permitted).",
            correlationId: null,
        };
    }

    const row = rows[0];
    const systemUserId = cleanGuid(row.systemuserid);
    if (!isValidGuid(systemUserId)) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Dataverse systemuser record is missing a valid user identifier.",
            correlationId: null,
        };
    }

    if (row.isdisabled === true) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Your Dataverse user account is disabled and cannot access the Sales Rep Workbench.",
            correlationId: null,
        };
    }

    const businessUnitId = cleanGuid(row._businessunitid_value);
    if (!isValidGuid(businessUnitId)) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Effective user Business Unit could not be verified.",
            correlationId: null,
        };
    }

    // Cross-verify session Entra objectId against Dataverse azureactivedirectoryobjectid when both are present
    const sessionOid = cleanGuid(session.objectId);
    const rowOid = cleanGuid(row.azureactivedirectoryobjectid);
    if (sessionOid && rowOid && sessionOid !== rowOid) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Signed-in Entra session identity does not match the effective Dataverse connection principal. Access denied.",
            correlationId: null,
        };
    }

    // Cross-verify session systemUserId against Dataverse eq-userid systemuserid when both are present
    const sessionSystemUserId = cleanGuid(session.systemUserId);
    if (sessionSystemUserId && sessionSystemUserId !== systemUserId) {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Session user identifier does not match the effective Dataverse principal. Access denied.",
            correlationId: null,
        };
    }

    const formattedBu =
        row["_businessunitid_value@OData.Community.Display.V1.FormattedValue"]?.trim() ||
        row.businessunitidname?.trim() ||
        "Assigned Business Unit";

    const fullName = row.fullname?.trim() || session.fullName?.trim() || "CRM User";
    const email = row.internalemailaddress?.trim() || session.userPrincipalName?.trim() || "";
    const orgUrl = session.dataverseOrgUrl?.trim().replace(/\/+$/, "") || null;

    return {
        ok: true,
        principal: {
            systemUserId,
            fullName,
            email,
            entraObjectId: rowOid || sessionOid,
            businessUnitId,
            businessUnitName: formattedBu,
            dataverseOrgUrl: orgUrl,
            modelDrivenAppId: isValidGuid(modelDrivenAppId) ? cleanGuid(modelDrivenAppId) : null,
            verifiedAtUtc: verifiedAt.toISOString(),
        },
    };
}
