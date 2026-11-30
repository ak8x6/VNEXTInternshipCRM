import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    CLOSING_SOON_DAYS,
    evaluateOpportunityTodayRisk,
    STALE_DAYS_THRESHOLD,
} from "../src/domain/dealRisk";
import {
    ACTIVITY_TODAY_SELECT,
    buildAtRiskClosingOpportunitiesQueryOptions,
    buildDueActivitiesQueryOptions,
    buildDueLeadsQueryOptions,
    classifyActivityTiming,
    classifyLeadTiming,
    getActivityEntityLogicalName,
    LEAD_STATUS_CONTACTED,
    LEAD_STATUS_NEW,
    LEAD_TODAY_SELECT,
    OPPORTUNITY_TODAY_SELECT,
    OWNER_EQUAL_USER_ID_FILTER,
    TODAY_PAGE_SIZE,
    validateLeadQuickUpdate,
} from "../src/domain/todayQueries";

describe("CA01 Today server-filtered, selected-column, 50-row paged query builders", () => {
    const fixedUtcNow = new Date("2026-11-30T14:00:00Z");

    it("enforces maxPageSize <= 50 and no speculative count flag across all 3 queues", () => {
        assert.equal(TODAY_PAGE_SIZE, 50);

        const leads = buildDueLeadsQueryOptions(fixedUtcNow);
        const acts = buildDueActivitiesQueryOptions(fixedUtcNow);
        const oppsMy = buildAtRiskClosingOpportunitiesQueryOptions(fixedUtcNow, "my");
        const oppsPermitted = buildAtRiskClosingOpportunitiesQueryOptions(fixedUtcNow, "permitted");

        for (const q of [leads, acts, oppsMy, oppsPermitted]) {
            assert.equal(q.maxPageSize, 50);
            assert.ok(Array.isArray(q.select) && q.select.length > 0);
            assert.equal("count" in q, false);
        }
    });

    it("builds V02-aligned Due Open Leads query with EqualUserId, UTC Today filter, orderBy, and skipToken", () => {
        const q = buildDueLeadsQueryOptions(fixedUtcNow, "cookie-page-2");
        assert.deepEqual(q.select, [...LEAD_TODAY_SELECT]);
        assert.equal(
            q.filter,
            `statecode eq 0 and ${OWNER_EQUAL_USER_ID_FILTER} and vn_nextfollowupdate le 2026-11-30`
        );
        assert.deepEqual(q.orderBy, ["vn_nextfollowupdate asc", "vn_rating asc"]);
        assert.equal(q.skipToken, "cookie-page-2");
    });

    it("builds V10/V11-aligned native Task & PhoneCall query with string activitytypecode values", () => {
        const q = buildDueActivitiesQueryOptions(fixedUtcNow);
        assert.deepEqual(q.select, [...ACTIVITY_TODAY_SELECT]);
        assert.ok(q.filter?.includes("statecode eq 0"));
        assert.ok(q.filter?.includes(OWNER_EQUAL_USER_ID_FILTER));
        assert.ok(q.filter?.includes("(activitytypecode eq 'task' or activitytypecode eq 'phonecall')"));
        assert.ok(q.filter?.includes("scheduledend le "));
        assert.deepEqual(q.orderBy, ["scheduledend asc", "prioritycode desc"]);
        assert.equal(q.skipToken, undefined);
    });

    it("builds V08/BR30-aligned Open Opportunities query for both 'my' and 'permitted' scopes", () => {
        const my = buildAtRiskClosingOpportunitiesQueryOptions(fixedUtcNow, "my", "opp-tok");
        assert.deepEqual(my.select, [...OPPORTUNITY_TODAY_SELECT]);
        assert.ok(my.filter?.includes("statecode eq 0 and statuscode eq 100000000"));
        assert.ok(my.filter?.includes(OWNER_EQUAL_USER_ID_FILTER));
        assert.ok(my.filter?.includes("vn_expectedclosedate le 2026-12-07"));
        assert.ok(my.filter?.includes("vn_nextfollowupdate lt 2026-11-30"));
        assert.ok(my.filter?.includes("vn_lastprogresson lt 2026-11-16T14:00:00Z"));
        assert.ok(my.filter?.includes("vn_lastprogresson eq null"));
        assert.equal(my.skipToken, "opp-tok");

        const permitted = buildAtRiskClosingOpportunitiesQueryOptions(fixedUtcNow, "permitted");
        assert.equal(permitted.filter?.includes(OWNER_EQUAL_USER_ID_FILTER), false);
        assert.ok(permitted.filter?.includes("statecode eq 0 and statuscode eq 100000000"));
    });
});

describe("CA01 BR30 Opportunity Risk & Closing-Soon evaluation (PCF01 parity)", () => {
    const utcNow = new Date("2026-11-30T14:00:00Z");

    it("flags all 3 BR30 risk reasons with exact source dates when all 3 fail", () => {
        const res = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                statusCode: 100000000,
                expectedCloseDate: "2026-11-24",
                nextFollowupDate: "2026-11-29",
                lastProgressOn: "2026-11-10T10:00:00Z",
            },
            utcNow
        );
        assert.equal(res.status, "At Risk");
        assert.equal(res.reasons.length, 3);
        assert.deepEqual(
            res.reasons.map((r) => r.code),
            ["EXPECTED_CLOSE_OVERDUE", "STALE_PROGRESS", "FOLLOWUP_OVERDUE"]
        );
        assert.equal(res.expectedCloseYmd, "2026-11-24");
        assert.equal(res.nextFollowupYmd, "2026-11-29");
        assert.equal(res.lastProgressUtcLabel, "2026-11-10 10:00 UTC");
    });

    it("respects exact BR30 boundaries (UTC Today and exact 14.000 days are NOT At Risk)", () => {
        const exact14DaysAgo = new Date(
            utcNow.getTime() - STALE_DAYS_THRESHOLD * 24 * 60 * 60 * 1000
        ).toISOString();

        const res = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                statusCode: 100000000,
                expectedCloseDate: "2026-11-30", // exact UTC Today -> Closing Soon (0 days), NOT overdue
                nextFollowupDate: "2026-11-30", // exact UTC Today -> NOT overdue
                lastProgressOn: exact14DaysAgo, // exact 14d -> NOT stale (> 14d required)
            },
            utcNow
        );
        assert.equal(res.status, "Closing Soon");
        assert.equal(res.reasons.length, 0);
        assert.equal(res.closingInDays, 0);
    });

    it("flags stale strictly past 14 UTC days (14d + 1ms)", () => {
        const justOver14Days = new Date(
            utcNow.getTime() - STALE_DAYS_THRESHOLD * 24 * 60 * 60 * 1000 - 1
        ).toISOString();

        const res = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                expectedCloseDate: "2026-12-20",
                nextFollowupDate: "2026-12-05",
                lastProgressOn: justOver14Days,
            },
            utcNow
        );
        assert.equal(res.status, "At Risk");
        assert.deepEqual(
            res.reasons.map((r) => r.code),
            ["STALE_PROGRESS"]
        );
    });

    it("classifies Closing Soon within 7 UTC days and Healthy past 7 UTC days", () => {
        assert.equal(CLOSING_SOON_DAYS, 7);
        const closing = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                expectedCloseDate: "2026-12-07",
                nextFollowupDate: "2026-12-02",
                lastProgressOn: "2026-11-28T12:00:00Z",
            },
            utcNow
        );
        assert.equal(closing.status, "Closing Soon");
        assert.equal(closing.closingInDays, 7);

        const healthy = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                expectedCloseDate: "2026-12-08",
                nextFollowupDate: "2026-12-02",
                lastProgressOn: "2026-11-28T12:00:00Z",
            },
            utcNow
        );
        assert.equal(healthy.status, "Healthy");
        assert.equal(healthy.closingInDays, null);
    });

    it("never mislabels missing required BR30 source dates as Healthy", () => {
        const res = evaluateOpportunityTodayRisk(
            {
                stateCode: 0,
                expectedCloseDate: "2026-12-20",
                nextFollowupDate: null,
                lastProgressOn: null,
            },
            utcNow
        );
        assert.equal(res.status, "Data unavailable");
        assert.deepEqual(res.missingFields, ["Last Progress On", "Next Follow-up Date"]);
    });
});

describe("CA01 narrow Lead quick-update validation and timing helpers", () => {
    it("produces a strict 2-field patch payload (vn_nextstep, vn_nextfollowupdate only)", () => {
        const res = validateLeadQuickUpdate({
            statusCode: LEAD_STATUS_CONTACTED,
            nextStep: "  Send architecture deck  ",
            nextFollowUpDate: "2026-12-02",
        });
        assert.equal(res.ok, true);
        if (res.ok) {
            assert.deepEqual(Object.keys(res.payload).sort(), [
                "vn_nextfollowupdate",
                "vn_nextstep",
            ]);
            assert.equal(res.payload.vn_nextstep, "Send architecture deck");
            assert.equal(res.payload.vn_nextfollowupdate, "2026-12-02");
        }
    });

    it("rejects blank Next Step on Contacted Leads (matches PL01) but allows blank on New Leads", () => {
        const contactedBlank = validateLeadQuickUpdate({
            statusCode: LEAD_STATUS_CONTACTED,
            nextStep: "   ",
            nextFollowUpDate: "2026-12-02",
        });
        assert.equal(contactedBlank.ok, false);

        const newBlank = validateLeadQuickUpdate({
            statusCode: LEAD_STATUS_NEW,
            nextStep: "   ",
            nextFollowUpDate: "2026-12-02",
        });
        assert.equal(newBlank.ok, true);
    });

    it("rejects missing or invalid calendar Next Follow-up Dates", () => {
        assert.equal(
            validateLeadQuickUpdate({
                statusCode: LEAD_STATUS_NEW,
                nextStep: "Call prospect",
                nextFollowUpDate: "",
            }).ok,
            false
        );
        assert.equal(
            validateLeadQuickUpdate({
                statusCode: LEAD_STATUS_NEW,
                nextStep: "Call prospect",
                nextFollowUpDate: "2026-02-30",
            }).ok,
            false
        );
    });

    it("classifies Lead UTC timing, Activity instant timing, and Activity entity names accurately", () => {
        assert.equal(classifyLeadTiming("2026-11-29", "2026-11-30"), "Overdue");
        assert.equal(classifyLeadTiming("2026-11-30", "2026-11-30"), "Due Today");
        assert.equal(classifyLeadTiming("2026-12-01", "2026-11-30"), "Upcoming");

        const now = new Date("2026-11-30T14:00:00Z");
        assert.equal(classifyActivityTiming("2026-11-30T13:59:59Z", now), "Overdue");
        assert.equal(classifyActivityTiming("2026-11-30T14:00:00Z", now), "Due Today");

        assert.equal(getActivityEntityLogicalName("task"), "task");
        assert.equal(getActivityEntityLogicalName(4212), "task");
        assert.equal(getActivityEntityLogicalName("phonecall"), "phonecall");
        assert.equal(getActivityEntityLogicalName(4210), "phonecall");
        assert.equal(getActivityEntityLogicalName("email"), null);
    });
});
