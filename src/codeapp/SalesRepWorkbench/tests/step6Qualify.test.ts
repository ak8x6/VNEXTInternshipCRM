import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
    assessLeadQualificationReadiness,
    buildActiveAccountsQueryOptions,
    buildMatchingContactsQueryOptions,
    buildQualifyActionInput,
    buildQualifyOpenLeadsQueryOptions,
    isValidLeadBudget,
    isValidLeadEmail,
    LEAD_STATE_ACTIVE,
    LEAD_STATUS_CONTACTED,
    LEAD_STATUS_DISQUALIFIED,
    LEAD_STATUS_NEW,
    LEAD_STATUS_QUALIFIED,
    QUALIFY_PAGE_SIZE,
    resolveDefaultExpectedCloseYmd,
} from "../src/domain/qualifyLogic";
import { OWNER_EQUAL_USER_ID_FILTER } from "../src/domain/todayQueries";

const LEAD_ID = "eb7c72d7-cee4-f111-84ea-002248db522e";
const ACCOUNT_ID = "11111111-2222-3333-4444-555555555555";
const CONTACT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("CA02 Qualify server-paged lookup query builders", () => {
    it("enforces maxPageSize <= 50 and zero speculative count across Leads, Accounts, and Contacts", () => {
        assert.equal(QUALIFY_PAGE_SIZE, 50);

        const leads = buildQualifyOpenLeadsQueryOptions("lead-tok");
        assert.equal(leads.maxPageSize, 50);
        assert.equal("count" in leads, false);
        assert.equal(leads.filter, `statecode eq 0 and ${OWNER_EQUAL_USER_ID_FILTER}`);
        assert.deepEqual(leads.orderBy, ["statuscode desc", "vn_nextfollowupdate asc"]);
        assert.equal(leads.skipToken, "lead-tok");

        const accAll = buildActiveAccountsQueryOptions("");
        assert.equal(accAll.filter, "statecode eq 0");
        assert.equal(accAll.maxPageSize, 50);

        const accSearch = buildActiveAccountsQueryOptions("O'Reilly & Co", "acc-tok");
        assert.equal(accSearch.filter, "statecode eq 0 and contains(name,'O''Reilly & Co')");
        assert.equal(accSearch.skipToken, "acc-tok");

        const cons = buildMatchingContactsQueryOptions(`{${ACCOUNT_ID.toUpperCase()}}`, "con-tok");
        assert.ok(cons);
        assert.equal(
            cons.filter,
            `statecode eq 0 and _parentcustomerid_value eq ${ACCOUNT_ID}`
        );
        assert.equal(cons.maxPageSize, 50);
        assert.equal(cons.skipToken, "con-tok");

        assert.equal(buildMatchingContactsQueryOptions("invalid-guid"), null);
    });
});

describe("CA02 BR03 Read-Only Lead Readiness Assessment (DomainValidators parity)", () => {
    const readyLead = {
        stateCode: LEAD_STATE_ACTIVE,
        statusCode: LEAD_STATUS_CONTACTED,
        companyName: "Cedar Telemetry",
        lastName: "Haddad",
        email: "ops@cedartelemetry.example",
        phone: "+1-555-0100",
        need: "Fleet analytics platform",
        nextStep: "Deliver scope walkthrough",
        nextFollowUpDate: "2026-12-01",
        budget: 75000.5,
    };

    it("marks a fully populated Active Contacted Lead as BR03 ready", () => {
        const res = assessLeadQualificationReadiness(readyLead);
        assert.equal(res.isReady, true);
        assert.equal(res.isAlreadyQualified, false);
        assert.equal(res.isDisqualified, false);
        assert.deepEqual(res.missingLabels, []);
    });

    it("highlights every missing BR03 field clearly (New status, missing Company/Need/NextStep/FollowUp)", () => {
        const res = assessLeadQualificationReadiness({
            stateCode: LEAD_STATE_ACTIVE,
            statusCode: LEAD_STATUS_NEW,
            companyName: "",
            lastName: "",
            email: "",
            phone: "",
            need: "",
            nextStep: "",
            nextFollowUpDate: null,
            budget: null,
        });
        assert.equal(res.isReady, false);
        assert.deepEqual(res.missingLabels, [
            "Active & Contacted",
            "Company Name",
            "Last Name",
            "Email or Phone",
            "Business Need",
            "Next Step",
            "Next Follow-up Date",
        ]);
    });

    it("validates email format and optional budget bounds identically to DomainValidators.cs", () => {
        assert.equal(isValidLeadEmail("user@domain.com"), true);
        assert.equal(isValidLeadEmail("bad email@domain.com"), false);
        assert.equal(isValidLeadEmail("missing-dot@localhost"), false);
        assert.equal(isValidLeadEmail("two@@domain.com"), false);

        assert.equal(isValidLeadBudget(null), true);
        assert.equal(isValidLeadBudget(0), true);
        assert.equal(isValidLeadBudget(12345.67), true);
        assert.equal(isValidLeadBudget(-1), false);
        assert.equal(isValidLeadBudget(1_000_000_001), false);
        assert.equal(isValidLeadBudget(10.123), false);

        const badEmailAndBudget = assessLeadQualificationReadiness({
            ...readyLead,
            email: "not-valid-email",
            budget: -50,
        });
        assert.equal(badEmailAndBudget.isReady, false);
        assert.ok(badEmailAndBudget.missingLabels.includes("Email or Phone"));
        assert.ok(badEmailAndBudget.missingLabels.includes("Optional Budget Validity"));
    });

    it("identifies already-qualified and disqualified Leads cleanly", () => {
        const qualified = assessLeadQualificationReadiness({
            ...readyLead,
            stateCode: 1,
            statusCode: LEAD_STATUS_QUALIFIED,
        });
        assert.equal(qualified.isAlreadyQualified, true);
        assert.equal(qualified.isDisqualified, false);
        assert.equal(qualified.isReady, false);

        const disqualified = assessLeadQualificationReadiness({
            ...readyLead,
            stateCode: 1,
            statusCode: LEAD_STATUS_DISQUALIFIED,
        });
        assert.equal(disqualified.isAlreadyQualified, false);
        assert.equal(disqualified.isDisqualified, true);
        assert.equal(disqualified.isReady, false);
    });
});

describe("CA02 Strict 3-Path EXT10 (vn_QualifyLead) Payload Builder (§7.1)", () => {
    const utcNow = new Date("2026-11-30T15:00:00Z");

    it("builds exact Path 1 payload (ExistingAccountId + ExistingContactId) with normalized RowVersion", () => {
        const res = buildQualifyActionInput(
            {
                leadId: `{${LEAD_ID.toUpperCase()}}`,
                expectedRowVersion: 'W/"2819326"',
                opportunityName: "  Cedar Telemetry Expansion  ",
                expectedCloseDateYmd: "2026-11-30", // exact UTC Today allowed
                path: "reuse_account_and_contact",
                existingAccountId: ACCOUNT_ID,
                existingContactId: CONTACT_ID,
                confirmCreateContact: false,
                confirmCreateBoth: false,
            },
            utcNow
        );
        assert.equal(res.ok, true);
        if (res.ok) {
            assert.deepEqual(res.request, {
                id: LEAD_ID,
                OpportunityName: "Cedar Telemetry Expansion",
                ExpectedCloseDate: "2026-11-30T00:00:00Z",
                ExpectedRowVersion: "2819326",
                ExistingAccountId: ACCOUNT_ID,
                ExistingContactId: CONTACT_ID,
            });
        }
    });

    it("builds exact Path 2 payload (ExistingAccountId ONLY) and requires explicit creation confirmation", () => {
        const missingConfirm = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "2819326",
                opportunityName: "Deal 2",
                expectedCloseDateYmd: "2026-12-15",
                path: "reuse_account_create_contact",
                existingAccountId: ACCOUNT_ID,
                existingContactId: CONTACT_ID, // must be IGNORED in Path 2
                confirmCreateContact: false,
                confirmCreateBoth: false,
            },
            utcNow
        );
        assert.equal(missingConfirm.ok, false);

        const confirmed = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "2819326",
                opportunityName: "Deal 2",
                expectedCloseDateYmd: "2026-12-15",
                path: "reuse_account_create_contact",
                existingAccountId: ACCOUNT_ID,
                existingContactId: CONTACT_ID,
                confirmCreateContact: true,
                confirmCreateBoth: false,
            },
            utcNow
        );
        assert.equal(confirmed.ok, true);
        if (confirmed.ok) {
            assert.equal(confirmed.request.ExistingAccountId, ACCOUNT_ID);
            assert.equal("ExistingContactId" in confirmed.request, false);
        }
    });

    it("builds exact Path 3 payload (neither ID) and requires explicit creation confirmation", () => {
        const missingConfirm = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "2819326",
                opportunityName: "Deal 3",
                expectedCloseDateYmd: "2026-12-20",
                path: "create_account_and_contact",
                existingAccountId: ACCOUNT_ID, // must be IGNORED in Path 3
                existingContactId: CONTACT_ID,
                confirmCreateContact: false,
                confirmCreateBoth: false,
            },
            utcNow
        );
        assert.equal(missingConfirm.ok, false);

        const confirmed = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "2819326",
                opportunityName: "Deal 3",
                expectedCloseDateYmd: "2026-12-20",
                path: "create_account_and_contact",
                existingAccountId: ACCOUNT_ID,
                existingContactId: CONTACT_ID,
                confirmCreateContact: false,
                confirmCreateBoth: true,
            },
            utcNow
        );
        assert.equal(confirmed.ok, true);
        if (confirmed.ok) {
            assert.equal("ExistingAccountId" in confirmed.request, false);
            assert.equal("ExistingContactId" in confirmed.request, false);
        }
    });

    it("rejects Contact-without-Account, past Expected Close Dates (< UTC Today), and blank Opportunity Name", () => {
        const noAccount = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "1",
                opportunityName: "Deal",
                expectedCloseDateYmd: "2026-12-01",
                path: "reuse_account_and_contact",
                existingAccountId: "",
                existingContactId: CONTACT_ID,
                confirmCreateContact: false,
                confirmCreateBoth: false,
            },
            utcNow
        );
        assert.equal(noAccount.ok, false);

        const pastClose = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "1",
                opportunityName: "Deal",
                expectedCloseDateYmd: "2026-11-29",
                path: "create_account_and_contact",
                confirmCreateContact: false,
                confirmCreateBoth: true,
            },
            utcNow
        );
        assert.equal(pastClose.ok, false);

        const blankOpp = buildQualifyActionInput(
            {
                leadId: LEAD_ID,
                expectedRowVersion: "1",
                opportunityName: "   ",
                expectedCloseDateYmd: "2026-12-01",
                path: "create_account_and_contact",
                confirmCreateContact: false,
                confirmCreateBoth: true,
            },
            utcNow
        );
        assert.equal(blankOpp.ok, false);
    });

    it("resolves default Expected Close Date safely against UTC Today", () => {
        assert.equal(resolveDefaultExpectedCloseYmd("2026-12-15", utcNow), "2026-12-15");
        assert.equal(resolveDefaultExpectedCloseYmd("2026-11-10", utcNow), "2026-11-30");
        assert.equal(resolveDefaultExpectedCloseYmd(null, utcNow), "2026-11-30");
    });
});

describe("CA02 Single-Authority Architecture Guard (§7.1 & §8.5)", () => {
    it("forbids direct browser Account/Contact/Opportunity create calls or raw fetch() in CA02 code", () => {
        const projectRoot = path.resolve(__dirname, "..", "..", "..");
        const qualifyServiceSrc = fs.readFileSync(
            path.join(projectRoot, "src", "services", "qualifyService.ts"),
            "utf8"
        );
        const qualifyScreenSrc = fs.readFileSync(
            path.join(projectRoot, "src", "screens", "QualifyScreen.tsx"),
            "utf8"
        );

        for (const [name, src] of [
            ["qualifyService.ts", qualifyServiceSrc],
            ["QualifyScreen.tsx", qualifyScreenSrc],
        ]) {
            assert.equal(
                /AccountsService\.create\b|ContactsService\.create\b|Vn_opportunitiesService\.create\b|Vn_leadsService\.create\b/i.test(
                    src
                ),
                false,
                `${name} must NEVER perform direct browser conversion creates`
            );
            assert.equal(
                /\bfetch\s*\(|XMLHttpRequest/i.test(src),
                false,
                `${name} must NEVER bypass generated Power Apps SDK services with raw fetch()`
            );
        }

        assert.ok(
            qualifyServiceSrc.includes("Vn_QualifyLeadService.vn_QualifyLead"),
            "qualifyService.ts must invoke generated Vn_QualifyLeadService.vn_QualifyLead"
        );
    });
});
