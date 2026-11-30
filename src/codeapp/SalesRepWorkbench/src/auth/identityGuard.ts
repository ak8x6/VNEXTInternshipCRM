/**
 * SR03/SR04 Effective Principal & Signed-In User Verification (§6.1, §8.5, §9).
 *
 * Mandatory requirements:
 * - Uses the actual signed-in end-user Dataverse connection (zero stored credentials/secrets).
 * - Verifies effective principal using a fixed query on native `systemuser` with the
 *   supported `eq-userid` condition (`Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')`).
 * - Cross-checks Dataverse effective principal against host session identity (`objectId`, `systemUserId`),
 *   enabled status (`isdisabled !== true`), and Business Unit.
 * - If user connection is missing or mismatched, denies cleanly with zero Maker/Worker/Admin fallback.
 */

import { getContext, type IContext } from "@microsoft/power-apps/app";
import { AppmodulesService } from "../generated/services/AppmodulesService";
import { SystemusersService } from "../generated/services/SystemusersService";
import type { Systemusers } from "../generated/models/SystemusersModel";
import { parseCrmError } from "../utils/odataUtils";
import {
    evaluatePrincipalVerification,
    MODEL_DRIVEN_APP_UNIQUE_NAME,
    SYSTEMUSER_EQUAL_USER_ID_FILTER,
    type PrincipalVerificationResult,
    type SessionIdentitySnapshot,
    type SystemUserPrincipalRow,
    type VerifiedPrincipal,
} from "./principalEvaluation";

export {
    evaluatePrincipalVerification,
    MODEL_DRIVEN_APP_UNIQUE_NAME,
    SYSTEMUSER_EQUAL_USER_ID_FILTER,
    type PrincipalVerificationResult,
    type SessionIdentitySnapshot,
    type SystemUserPrincipalRow,
    type VerifiedPrincipal,
};

/**
 * Executes live SR03/SR04 verification against the hosted Power Apps session and Dataverse `systemuser`.
 */
export async function verifySignedInPrincipal(): Promise<PrincipalVerificationResult> {
    let hostContext: IContext;
    try {
        hostContext = await getContext();
    } catch {
        return {
            ok: false,
            kind: "access_denied",
            reason: "Power Apps host context is unavailable. Launch VNEXT Sales Rep Workbench from the hosted Power Apps environment using your signed-in CRM identity.",
            correlationId: null,
        };
    }

    const session: SessionIdentitySnapshot = {
        fullName: hostContext.user?.fullName,
        objectId: hostContext.user?.objectId,
        systemUserId: hostContext.user?.systemUserId,
        userPrincipalName: hostContext.user?.userPrincipalName,
        dataverseOrgUrl: hostContext.app?.dataverseOrgUrl,
        environmentId: hostContext.app?.environmentId,
        appId: hostContext.app?.appId,
    };

    try {
        const userResult = await SystemusersService.getAll({
            select: [
                "systemuserid",
                "fullname",
                "internalemailaddress",
                "azureactivedirectoryobjectid",
                "isdisabled",
                "_businessunitid_value",
            ],
            filter: SYSTEMUSER_EQUAL_USER_ID_FILTER,
            top: 2,
        });

        if (!userResult.success) {
            const parsed = parseCrmError(userResult.error);
            return {
                ok: false,
                kind: parsed.kind === "transient" ? "transient" : "access_denied",
                reason:
                    parsed.kind === "transient"
                        ? `Temporary error verifying your Dataverse connection: ${parsed.message}`
                        : `Access denied while verifying your Dataverse user identity: ${parsed.message}`,
                correlationId: parsed.correlationId,
            };
        }

        // Best-effort dynamic lookup of the Model-Driven App ID for deep links (zero hardcoded GUIDs)
        let modelDrivenAppId: string | null = null;
        try {
            const appRes = await AppmodulesService.getAll({
                select: ["appmoduleid", "uniquename"],
                filter: `uniquename eq '${MODEL_DRIVEN_APP_UNIQUE_NAME}'`,
                top: 1,
            });
            if (appRes.success && Array.isArray(appRes.data) && appRes.data.length > 0) {
                modelDrivenAppId = appRes.data[0].appmoduleid ?? null;
            }
        } catch {
            // Non-blocking: deep links gracefully omit appid if appmodule lookup is unavailable
        }

        const rows = (userResult.data ?? []) as unknown as Systemusers[];
        return evaluatePrincipalVerification(
            session,
            rows as unknown as SystemUserPrincipalRow[],
            modelDrivenAppId,
            new Date()
        );
    } catch (err) {
        const parsed = parseCrmError(err);
        return {
            ok: false,
            kind: parsed.kind === "transient" ? "transient" : "access_denied",
            reason:
                parsed.kind === "transient"
                    ? `Temporary error connecting to Dataverse: ${parsed.message}`
                    : `Access denied while verifying signed-in principal: ${parsed.message}`,
            correlationId: parsed.correlationId,
        };
    }
}
