import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    evaluatePrincipalVerification,
    SYSTEMUSER_EQUAL_USER_ID_FILTER,
    type SessionIdentitySnapshot,
    type SystemUserPrincipalRow,
} from "../src/auth/principalEvaluation";
import {
    cleanGuid,
    extractDateOnlyYmd,
    formatLocalActivityDateTime,
    formatUtcTimestamp,
    getUtcTodayYmd,
    isValidGuid,
    normalizeRowVersion,
    parseCrmError,
} from "../src/utils/odataUtils";
import { buildModelDrivenRecordUrl } from "../src/utils/crmLinks";
import { dataSourcesInfo } from "../.power/schemas/appschemas/dataSourcesInfo";

const USER_ID = "57631bb0-88e3-f111-84ea-002248db522e";
const OTHER_USER_ID = "7cf4a856-89e3-f111-84ea-002248db522e";
const ENTRA_OID = "11111111-2222-3333-4444-555555555555";
const OTHER_ENTRA_OID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const BU_ID = "f28280ec-82e3-f111-84ea-002248db522e";
const APP_ID = "f03a5f41-b2e4-f111-84ea-002248db522e";

describe("SR03/SR04 principal verification (evaluatePrincipalVerification)", () => {
    const validSession: SessionIdentitySnapshot = {
        fullName: "Rep A1",
        objectId: ENTRA_OID,
        systemUserId: USER_ID,
        userPrincipalName: "repa1@example.com",
        dataverseOrgUrl: "https://org-sample.crm.dynamics.com/",
    };

    const validRow: SystemUserPrincipalRow = {
        systemuserid: USER_ID,
        fullname: "Rep A1",
        internalemailaddress: "repa1@example.com",
        azureactivedirectoryobjectid: ENTRA_OID,
        isdisabled: false,
        _businessunitid_value: BU_ID,
        "_businessunitid_value@OData.Community.Display.V1.FormattedValue": "Sales A",
    };

    it("uses the fixed Dataverse eq-userid condition on native systemuser", () => {
        assert.equal(
            SYSTEMUSER_EQUAL_USER_ID_FILTER,
            "Microsoft.Dynamics.CRM.EqualUserId(PropertyName='systemuserid')"
        );
    });

    it("accepts a matching active Dataverse principal and normalizes dynamic org URL", () => {
        const verifiedAt = new Date("2026-11-30T10:00:00Z");
        const result = evaluatePrincipalVerification(validSession, [validRow], APP_ID, verifiedAt);

        assert.equal(result.ok, true);
        if (result.ok) {
            assert.equal(result.principal.systemUserId, USER_ID);
            assert.equal(result.principal.fullName, "Rep A1");
            assert.equal(result.principal.email, "repa1@example.com");
            assert.equal(result.principal.entraObjectId, ENTRA_OID);
            assert.equal(result.principal.businessUnitId, BU_ID);
            assert.equal(result.principal.businessUnitName, "Sales A");
            assert.equal(result.principal.dataverseOrgUrl, "https://org-sample.crm.dynamics.com");
            assert.equal(result.principal.modelDrivenAppId, APP_ID);
            assert.equal(result.principal.verifiedAtUtc, "2026-11-30T10:00:00.000Z");
        }
    });

    it("denies access with zero fallback when Power Apps session is missing", () => {
        const result = evaluatePrincipalVerification(null, [validRow]);
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.kind, "access_denied");
        }
    });

    it("denies access when eq-userid query returns 0 or >1 rows", () => {
        const zeroRows = evaluatePrincipalVerification(validSession, []);
        assert.equal(zeroRows.ok, false);
        if (!zeroRows.ok) {
            assert.equal(zeroRows.kind, "access_denied");
        }

        const twoRows = evaluatePrincipalVerification(validSession, [validRow, validRow]);
        assert.equal(twoRows.ok, false);
        if (!twoRows.ok) {
            assert.equal(twoRows.kind, "access_denied");
        }
    });

    it("denies access when Dataverse user is disabled", () => {
        const result = evaluatePrincipalVerification(validSession, [
            { ...validRow, isdisabled: true },
        ]);
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.kind, "access_denied");
            assert.match(result.reason, /disabled/i);
        }
    });

    it("denies access when Business Unit cannot be verified", () => {
        const result = evaluatePrincipalVerification(validSession, [
            { ...validRow, _businessunitid_value: "" },
        ]);
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.kind, "access_denied");
            assert.match(result.reason, /Business Unit/i);
        }
    });

    it("denies access when session Entra objectId mismatches Dataverse connection principal", () => {
        const result = evaluatePrincipalVerification(
            { ...validSession, objectId: OTHER_ENTRA_OID },
            [validRow]
        );
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.kind, "access_denied");
            assert.match(result.reason, /Entra session identity/i);
        }
    });

    it("denies access when session systemUserId mismatches eq-userid Dataverse systemuserid", () => {
        const result = evaluatePrincipalVerification(
            { ...validSession, systemUserId: OTHER_USER_ID },
            [validRow]
        );
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.kind, "access_denied");
            assert.match(result.reason, /Session user identifier/i);
        }
    });
});

describe("OData, RowVersion, UTC/local date, and CRM error helpers", () => {
    it("cleans and validates GUID strings", () => {
        assert.equal(cleanGuid(`{${USER_ID.toUpperCase()}}`), USER_ID);
        assert.equal(isValidGuid(`{${USER_ID}}`), true);
        assert.equal(isValidGuid("not-a-guid"), false);
        assert.equal(isValidGuid(null), false);
    });

    it("normalizes Dataverse weak ETags and RowVersion values as opaque strings", () => {
        assert.equal(normalizeRowVersion('W/"4512981"'), "4512981");
        assert.equal(normalizeRowVersion("W/'4512981'"), "4512981");
        assert.equal(normalizeRowVersion('"9007199254740999123"'), "9007199254740999123");
        assert.equal(normalizeRowVersion("123456"), "123456");
        assert.equal(normalizeRowVersion(null), "");
        assert.equal(normalizeRowVersion("   "), "");
    });

    it("formats UTC calendar dates and UTC timestamps without local timezone drift", () => {
        const dt = new Date("2026-11-30T23:45:10Z");
        assert.equal(getUtcTodayYmd(dt), "2026-11-30");
        assert.equal(extractDateOnlyYmd("2026-12-05T00:00:00Z"), "2026-12-05");
        assert.equal(extractDateOnlyYmd("2026-12-05"), "2026-12-05");
        assert.equal(extractDateOnlyYmd("invalid"), null);
        assert.equal(formatUtcTimestamp("2026-11-24T13:58:23Z"), "2026-11-24 13:58 UTC");
    });

    it("formats native UserLocal activity timestamps with an explicit timezone indicator", () => {
        const formatted = formatLocalActivityDateTime(
            "2026-11-30T15:30:00Z",
            "en-US",
            "Asia/Beirut"
        );
        assert.match(formatted, /2026/);
        assert.match(formatted, /Nov/);
        assert.match(formatted, /30/);
        assert.match(formatted, /5:30|17:30/);
        assert.equal(formatLocalActivityDateTime(null), "No due date");
        assert.equal(formatLocalActivityDateTime("not-a-date"), "Invalid date");
    });

    it("classifies CRM access_denied, conflict, validation, and transient errors cleanly", () => {
        const corrId = "99999999-8888-7777-6666-555555555555";

        const conflict = parseCrmError({
            status: 412,
            message: `[CRM021] Lead has changed since it was loaded. (CorrelationId: ${corrId})`,
        });
        assert.equal(conflict.kind, "conflict");
        assert.equal(conflict.crmCode, "CRM021");
        assert.equal(conflict.correlationId, corrId);
        assert.equal(conflict.message, "[CRM021] Lead has changed since it was loaded.");

        const validation = parseCrmError({
            status: 400,
            message: JSON.stringify({
                error: {
                    message: `[CRM004] ExistingContactId cannot be supplied without ExistingAccountId. (CorrelationId: ${corrId})`,
                },
            }),
        });
        assert.equal(validation.kind, "validation");
        assert.equal(validation.crmCode, "CRM004");
        assert.equal(validation.correlationId, corrId);

        const denied = parseCrmError({
            status: 403,
            message: "Principal user lacks prvReadvn_lead privilege.",
            requestId: corrId,
        });
        assert.equal(denied.kind, "access_denied");
        assert.equal(denied.correlationId, corrId);

        const transient = parseCrmError({
            status: 503,
            message: "Dataverse service temporarily unavailable.",
            requestId: corrId,
        });
        assert.equal(transient.kind, "transient");
        assert.equal(transient.correlationId, corrId);
    });
});

describe("Model-Driven deep link builder (buildModelDrivenRecordUrl)", () => {
    it("builds a clean deep link using dynamic org URL and appmoduleid", () => {
        const url = buildModelDrivenRecordUrl(
            "https://org-sample.crm.dynamics.com/",
            APP_ID,
            "vn_lead",
            `{${USER_ID.toUpperCase()}}`
        );
        assert.equal(
            url,
            `https://org-sample.crm.dynamics.com/main.aspx?appid=${APP_ID}&pagetype=entityrecord&etn=vn_lead&id=${USER_ID}`
        );
    });

    it("omits appid gracefully when appModuleId is unavailable", () => {
        const url = buildModelDrivenRecordUrl(
            "https://org-sample.crm.dynamics.com",
            null,
            "vn_opportunity",
            USER_ID
        );
        assert.equal(
            url,
            `https://org-sample.crm.dynamics.com/main.aspx?pagetype=entityrecord&etn=vn_opportunity&id=${USER_ID}`
        );
    });

    it("returns null when org URL or record GUID is invalid", () => {
        assert.equal(buildModelDrivenRecordUrl("", APP_ID, "vn_lead", USER_ID), null);
        assert.equal(
            buildModelDrivenRecordUrl("https://org-sample.crm.dynamics.com", APP_ID, "vn_lead", "bad-id"),
            null
        );
    });
});

describe("Generated Dataverse dataSourcesInfo and EXT10 (vn_QualifyLead) bound-action metadata", () => {
    it("registers all 9 required Dataverse tables plus EXT10 bound action", () => {
        const expectedKeys = [
            "accounts",
            "activitypointers",
            "appmodules",
            "contacts",
            "phonecalls",
            "systemusers",
            "tasks",
            "vn_QualifyLead",
            "vn_leads",
            "vn_opportunities",
        ];
        for (const key of expectedKeys) {
            assert.ok(
                Object.prototype.hasOwnProperty.call(dataSourcesInfo, key),
                `Missing dataSourcesInfo key: ${key}`
            );
        }
    });

    it("matches the live Dataverse CSDL and M3 customapi.xml contract for vn_QualifyLead", () => {
        const api = dataSourcesInfo.vn_QualifyLead.apis.vn_QualifyLead;
        assert.equal(
            api.path,
            "/api/data/v9.2/vn_leads({id})/Microsoft.Dynamics.CRM.vn_QualifyLead"
        );
        assert.equal(api.method, "POST");

        const byName = new Map(api.parameters.map((p) => [p.name, p]));
        assert.equal(api.parameters.length, 6);
        assert.deepEqual(byName.get("id"), {
            name: "id",
            in: "path",
            required: true,
            type: "string",
            format: "guid",
        });
        assert.equal(byName.get("OpportunityName")?.in, "body");
        assert.equal(byName.get("OpportunityName")?.required, true);
        assert.equal(byName.get("ExpectedCloseDate")?.in, "body");
        assert.equal(byName.get("ExpectedCloseDate")?.required, true);
        assert.equal(byName.get("ExpectedCloseDate")?.format, "datetimeoffset");
        assert.equal(byName.get("ExpectedRowVersion")?.in, "body");
        assert.equal(byName.get("ExpectedRowVersion")?.required, false);
        assert.equal(byName.get("ExistingAccountId")?.in, "body");
        assert.equal(byName.get("ExistingAccountId")?.required, false);
        assert.equal(byName.get("ExistingContactId")?.in, "body");
        assert.equal(byName.get("ExistingContactId")?.required, false);
    });
});
