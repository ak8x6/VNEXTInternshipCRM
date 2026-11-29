import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    OPPORTUNITY_STATE_ACTIVE,
    OPPORTUNITY_STATE_INACTIVE,
    STALE_DAYS_THRESHOLD,
    DealHealthInput,
    diffCalendarDays,
    evaluateDealHealth,
    extractDateOnlyParts,
    extractLastProgressUtc,
} from "../DealHealthPanel/logic/dealHealth";
import {
    TimerScheduler,
    UTC_REFRESH_INTERVAL_MS,
    UtcClockController,
} from "../DealHealthPanel/logic/utcClockController";

const UTC_NOW = new Date("2026-11-29T12:00:00.000Z");

function makeHealthyInput(overrides: Partial<DealHealthInput> = {}): DealHealthInput {
    return {
        lastProgressOnUtc: new Date("2026-11-24T12:00:00.000Z"), // 5 days ago
        expectedCloseDate: { year: 2026, month: 12, day: 15 },
        nextFollowupDate: { year: 2026, month: 12, day: 1 },
        stage: 100000001, // Develop
        stageFormatted: "Develop",
        stateCode: OPPORTUNITY_STATE_ACTIVE,
        stateCodeFormatted: "Active",
        nextStep: "Confirm technical specifications with plant engineer",
        ...overrides,
    };
}

describe("PCF01 DealHealthPanel — BR30 deterministic risk engine", () => {
    it("returns Healthy when an Open deal has all required facts and no BR30 trigger", () => {
        const result = evaluateDealHealth(makeHealthyInput(), UTC_NOW);
        assert.equal(result.status, "Healthy");
        assert.equal(result.reasons.length, 0);
        assert.equal(result.missingFields.length, 0);
        assert.equal(result.utcToday, "2026-11-29");
        assert.equal(result.evaluatedAtUtc, "2026-11-29 12:00 UTC");
        assert.equal(result.staleDaysThreshold, STALE_DAYS_THRESHOLD);
        assert.equal(result.sourceFacts.expectedCloseDate, "2026-12-15");
        assert.equal(result.sourceFacts.lastProgressOnUtc, "2026-11-24 12:00 UTC");
        assert.equal(result.sourceFacts.daysSinceLastProgress, 5);
        assert.equal(result.sourceFacts.nextFollowupDate, "2026-12-01");
        assert.equal(result.sourceFacts.stageLabel, "Develop");
        assert.equal(result.sourceFacts.stateLabel, "Open");
    });

    it("treats exact UTC Today for Expected Close and Next Follow-up and exact 14.000d Last Progress as Healthy (boundary)", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                expectedCloseDate: { year: 2026, month: 11, day: 29 },
                nextFollowupDate: { year: 2026, month: 11, day: 29 },
                lastProgressOnUtc: new Date("2026-11-15T12:00:00.000Z"),
            }),
            UTC_NOW
        );
        assert.equal(result.status, "Healthy");
        assert.equal(result.reasons.length, 0);
        assert.equal(result.sourceFacts.daysSinceLastProgress, 14);
    });

    it("flags At Risk when Expected Close Date is 1 day before UTC Today", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                expectedCloseDate: { year: 2026, month: 11, day: 28 },
            }),
            UTC_NOW
        );
        assert.equal(result.status, "At Risk");
        assert.equal(result.reasons.length, 1);
        assert.equal(result.reasons[0].code, "EXPECTED_CLOSE_OVERDUE");
        assert.equal(result.reasons[0].sourceField, "vn_expectedclosedate");
        assert.equal(result.reasons[0].sourceValue, "2026-11-28");
        assert.match(result.reasons[0].detail, /1 day overdue/);
    });

    it("flags At Risk when Last Progress On is strictly more than 14 days before UTC as-of instant (14d + 1s)", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                lastProgressOnUtc: new Date("2026-11-15T11:59:59.000Z"),
            }),
            UTC_NOW
        );
        assert.equal(result.status, "At Risk");
        assert.equal(result.reasons.length, 1);
        assert.equal(result.reasons[0].code, "STALE_PROGRESS");
        assert.equal(result.reasons[0].sourceField, "vn_lastprogresson");
        assert.equal(result.reasons[0].sourceValue, "2026-11-15 11:59 UTC");
        assert.match(result.reasons[0].detail, /more than 14 days/);
    });

    it("flags At Risk when Last Progress On is 20 days old and displays exact elapsed day count", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                lastProgressOnUtc: new Date("2026-11-09T12:00:00.000Z"),
            }),
            UTC_NOW
        );
        assert.equal(result.status, "At Risk");
        assert.equal(result.reasons.length, 1);
        assert.equal(result.reasons[0].code, "STALE_PROGRESS");
        assert.equal(result.sourceFacts.daysSinceLastProgress, 20);
        assert.match(result.reasons[0].detail, /20 days since last progress/);
    });

    it("flags At Risk when Next Follow-up Date is before UTC Today", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                nextFollowupDate: { year: 2026, month: 11, day: 22 },
            }),
            UTC_NOW
        );
        assert.equal(result.status, "At Risk");
        assert.equal(result.reasons.length, 1);
        assert.equal(result.reasons[0].code, "FOLLOWUP_OVERDUE");
        assert.equal(result.reasons[0].sourceField, "vn_nextfollowupdate");
        assert.equal(result.reasons[0].sourceValue, "2026-11-22");
        assert.match(result.reasons[0].detail, /7 days overdue/);
    });

    it("surfaces ALL 3 applicable BR30 risk reasons simultaneously with source values", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                expectedCloseDate: { year: 2026, month: 11, day: 20 },
                lastProgressOnUtc: new Date("2026-11-01T08:30:00.000Z"),
                nextFollowupDate: { year: 2026, month: 11, day: 18 },
            }),
            UTC_NOW
        );
        assert.equal(result.status, "At Risk");
        assert.deepEqual(
            result.reasons.map((r) => r.code),
            ["EXPECTED_CLOSE_OVERDUE", "STALE_PROGRESS", "FOLLOWUP_OVERDUE"]
        );
        assert.match(result.summary, /3 active BR30 risk factors/);
    });

    it("returns Closed with ZERO active risk flags on Inactive/Closed deals even when dates are past or null", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                stateCode: OPPORTUNITY_STATE_INACTIVE,
                stateCodeFormatted: "Inactive",
                expectedCloseDate: { year: 2025, month: 1, day: 1 },
                lastProgressOnUtc: new Date("2025-01-01T00:00:00.000Z"),
                nextFollowupDate: null,
            }),
            UTC_NOW
        );
        assert.equal(result.status, "Closed");
        assert.equal(result.reasons.length, 0);
        assert.equal(result.missingFields.length, 0);
        assert.equal(result.sourceFacts.stateLabel, "Closed");
    });

    it("returns Data unavailable (NEVER Healthy) when Expected Close Date is missing on an Open deal", () => {
        const result = evaluateDealHealth(makeHealthyInput({ expectedCloseDate: null }), UTC_NOW);
        assert.equal(result.status, "Data unavailable");
        assert.deepEqual(result.missingFields, ["Expected Close Date"]);
    });

    it("returns Data unavailable (NEVER Healthy) when Last Progress On is missing on an Open deal", () => {
        const result = evaluateDealHealth(makeHealthyInput({ lastProgressOnUtc: null }), UTC_NOW);
        assert.equal(result.status, "Data unavailable");
        assert.deepEqual(result.missingFields, ["Last Progress On"]);
    });

    it("returns Data unavailable (NEVER Healthy) when Next Follow-up Date is missing on an Open deal", () => {
        const result = evaluateDealHealth(makeHealthyInput({ nextFollowupDate: null }), UTC_NOW);
        assert.equal(result.status, "Data unavailable");
        assert.deepEqual(result.missingFields, ["Next Follow-up Date"]);
    });

    it("returns Data unavailable when Opportunity stateCode is null or unrecognized", () => {
        const nullState = evaluateDealHealth(makeHealthyInput({ stateCode: null }), UTC_NOW);
        assert.equal(nullState.status, "Data unavailable");
        assert.deepEqual(nullState.missingFields, ["Opportunity State (statecode)"]);

        const invalidState = evaluateDealHealth(makeHealthyInput({ stateCode: 99 }), UTC_NOW);
        assert.equal(invalidState.status, "Data unavailable");
    });

    it("preserves detected risk signals while still reporting Data unavailable when another required date is missing", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                expectedCloseDate: { year: 2026, month: 11, day: 10 },
                lastProgressOnUtc: null,
            }),
            UTC_NOW
        );
        assert.equal(result.status, "Data unavailable");
        assert.deepEqual(result.missingFields, ["Last Progress On"]);
        assert.equal(result.reasons.length, 1);
        assert.equal(result.reasons[0].code, "EXPECTED_CLOSE_OVERDUE");
    });

    it("handles blank nextStep and missing stage fallback cleanly without breaking Healthy status", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                stage: 100000002,
                stageFormatted: null,
                nextStep: "   ",
            }),
            UTC_NOW
        );
        assert.equal(result.status, "Healthy");
        assert.equal(result.sourceFacts.stageLabel, "Propose");
        assert.equal(result.sourceFacts.nextStep, null);
    });

    it("clamps slight future clock skew on lastProgressOnUtc safely to 0 elapsed days", () => {
        const result = evaluateDealHealth(
            makeHealthyInput({
                lastProgressOnUtc: new Date("2026-11-29T12:05:00.000Z"),
            }),
            UTC_NOW
        );
        assert.equal(result.status, "Healthy");
        assert.equal(result.sourceFacts.daysSinceLastProgress, 0);
    });

    it("handles year-boundary UTC calendar day differences accurately", () => {
        assert.equal(
            diffCalendarDays({ year: 2026, month: 12, day: 31 }, { year: 2027, month: 1, day: 1 }),
            -1
        );
        assert.equal(
            diffCalendarDays({ year: 2028, month: 3, day: 1 }, { year: 2028, month: 2, day: 28 }),
            2
        );
    });

    it("extracts DateOnly parts from both UCI UTC-midnight ISO Dates and local-midnight Dates without timezone shift", () => {
        const utcMidnight = new Date("2026-12-24T00:00:00.000Z");
        assert.deepEqual(extractDateOnlyParts(utcMidnight), { year: 2026, month: 12, day: 24 });

        const localMidnight = new Date(2026, 10, 29, 0, 0, 0);
        assert.deepEqual(extractDateOnlyParts(localMidnight), { year: 2026, month: 11, day: 29 });

        assert.equal(extractDateOnlyParts(null), null);
        assert.equal(extractDateOnlyParts(new Date(Number.NaN)), null);
    });

    it("preserves exact Dataverse UTC instant for vn_lastprogresson without adding local browser timezone offset", () => {
        // Live UCI delivers stored TimeZoneIndependent 2026-11-24T13:58:23Z with UTC epoch 13:58:23Z
        const uciRaw = new Date("2026-11-24T13:58:23.000Z");
        const extracted = extractLastProgressUtc(uciRaw);
        assert.equal(extracted?.toISOString(), "2026-11-24T13:58:23.000Z");

        const evalResult = evaluateDealHealth(
            makeHealthyInput({ lastProgressOnUtc: extracted }),
            new Date("2026-11-29T15:27:00.000Z")
        );
        assert.equal(evalResult.sourceFacts.lastProgressOnUtc, "2026-11-24 13:58 UTC");
        assert.equal(evalResult.sourceFacts.daysSinceLastProgress, 5);

        assert.equal(extractLastProgressUtc(null), null);
    });
});

describe("PCF01 DealHealthPanel — UTC timer lifecycle & cleanup (§8.5)", () => {
    function createFakeScheduler(initialIso: string) {
        let currentNow = new Date(initialIso);
        let nextHandleId = 1;
        let activeHandler: (() => void) | null = null;
        let activeHandleId: number | null = null;
        let createdCount = 0;
        let clearedCount = 0;
        let lastIntervalMs = 0;

        const scheduler: TimerScheduler = {
            setInterval: (handler, intervalMs) => {
                createdCount += 1;
                lastIntervalMs = intervalMs;
                activeHandler = handler;
                activeHandleId = nextHandleId++;
                return activeHandleId;
            },
            clearInterval: (handle) => {
                if (handle === activeHandleId) {
                    clearedCount += 1;
                    activeHandler = null;
                    activeHandleId = null;
                }
            },
            now: () => new Date(currentNow.getTime()),
        };

        return {
            scheduler,
            advanceTo: (iso: string) => {
                currentNow = new Date(iso);
            },
            fireTick: () => {
                if (activeHandler) {
                    activeHandler();
                }
            },
            stats: () => ({
                createdCount,
                clearedCount,
                lastIntervalMs,
                hasActiveTimer: activeHandler !== null,
            }),
        };
    }

    it("rejects refresh intervals faster than once per minute (< 60,000 ms)", () => {
        assert.equal(UTC_REFRESH_INTERVAL_MS, 60_000);
        assert.throws(() => new UtcClockController(10_000), /cannot be faster than once per minute/);
    });

    it("starts a single 60s timer on subscribe, delivers UTC ticks, and stops when all listeners unsubscribe", () => {
        const fake = createFakeScheduler("2026-11-29T12:00:00.000Z");
        const controller = new UtcClockController(UTC_REFRESH_INTERVAL_MS, fake.scheduler);

        const received: string[] = [];
        const unsub1 = controller.subscribe((d) => received.push(`L1:${d.toISOString()}`));
        const unsub2 = controller.subscribe((d) => received.push(`L2:${d.toISOString()}`));

        assert.equal(controller.isTimerRunning(), true);
        assert.equal(fake.stats().createdCount, 1);
        assert.equal(fake.stats().lastIntervalMs, 60_000);

        fake.advanceTo("2026-11-29T12:01:00.000Z");
        fake.fireTick();
        assert.deepEqual(received, [
            "L1:2026-11-29T12:01:00.000Z",
            "L2:2026-11-29T12:01:00.000Z",
        ]);

        unsub1();
        assert.equal(controller.isTimerRunning(), true);
        unsub2();
        assert.equal(controller.isTimerRunning(), false);
        assert.equal(fake.stats().clearedCount, 1);
    });

    it("releases active timer immediately on dispose() (PCF destroy) and ignores post-dispose subscriptions", () => {
        const fake = createFakeScheduler("2026-11-29T23:59:30.000Z");
        const controller = new UtcClockController(UTC_REFRESH_INTERVAL_MS, fake.scheduler);

        let ticks = 0;
        controller.subscribe(() => {
            ticks += 1;
        });

        assert.equal(controller.isTimerRunning(), true);
        controller.dispose();

        assert.equal(controller.isDisposed(), true);
        assert.equal(controller.isTimerRunning(), false);
        assert.equal(fake.stats().clearedCount, 1);
        assert.equal(fake.stats().hasActiveTimer, false);

        // Late subscribe after destroy must never restart a timer
        controller.subscribe(() => {
            ticks += 1;
        });
        assert.equal(controller.isTimerRunning(), false);
        assert.equal(fake.stats().createdCount, 1);
        assert.equal(ticks, 0);
    });

    it("crosses UTC midnight cleanly on a 60s tick to flip Expected Close Date from Healthy to At Risk", () => {
        const fake = createFakeScheduler("2026-11-29T23:59:30.000Z");
        const controller = new UtcClockController(UTC_REFRESH_INTERVAL_MS, fake.scheduler);
        const input = makeHealthyInput({
            expectedCloseDate: { year: 2026, month: 11, day: 29 },
        });

        const beforeMidnight = evaluateDealHealth(input, controller.getCurrentUtcNow());
        assert.equal(beforeMidnight.status, "Healthy");

        let afterMidnightStatus = "";
        controller.subscribe((tickNow) => {
            afterMidnightStatus = evaluateDealHealth(input, tickNow).status;
        });

        fake.advanceTo("2026-11-30T00:00:30.000Z");
        fake.fireTick();
        assert.equal(afterMidnightStatus, "At Risk");

        controller.dispose();
        assert.equal(controller.isTimerRunning(), false);
    });
});
