import { cleanGuid, isValidGuid } from "./odataUtils";

export type CrmRecordEntity =
    | "vn_lead"
    | "vn_opportunity"
    | "account"
    | "contact"
    | "task"
    | "phonecall";

/**
 * Builds a clean deep link to open a Dataverse record inside the VNEXT Sales CRM Model-Driven App (§8.5).
 * Uses dynamically resolved `dataverseOrgUrl` and `appmoduleid` — zero hardcoded environment URLs or GUIDs.
 */
export function buildModelDrivenRecordUrl(
    dataverseOrgUrl: string | null | undefined,
    appModuleId: string | null | undefined,
    entityLogicalName: CrmRecordEntity,
    recordId: string
): string | null {
    const cleanBase = dataverseOrgUrl?.trim().replace(/\/+$/, "") ?? "";
    const cleanId = cleanGuid(recordId);
    if (!cleanBase || !isValidGuid(cleanId)) {
        return null;
    }

    const params = new URLSearchParams();
    const cleanAppId = cleanGuid(appModuleId);
    if (isValidGuid(cleanAppId)) {
        params.set("appid", cleanAppId);
    }
    params.set("pagetype", "entityrecord");
    params.set("etn", entityLogicalName);
    params.set("id", cleanId);

    return `${cleanBase}/main.aspx?${params.toString()}`;
}
