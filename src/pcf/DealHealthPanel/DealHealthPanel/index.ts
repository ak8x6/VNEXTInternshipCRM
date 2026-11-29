import { IInputs, IOutputs } from "./generated/ManifestTypes";
import * as React from "react";
import {
    DATETIME_BEHAVIOR_TIMEZONE_INDEPENDENT,
    DealHealthEvaluation,
    DealHealthInput,
    evaluateDealHealth,
    extractDateOnlyParts,
    extractLastProgressUtc,
} from "./logic/dealHealth";

interface DateMetadataWithBehavior {
    readonly Behavior?: number;
}

/**
 * Extracts the six exact PCF01 manifest inputs (§8.5) into pure BR30 evaluation inputs.
 */
function buildDealHealthInput(context: ComponentFramework.Context<IInputs>): DealHealthInput {
    const lastProgressMeta = context.parameters.lastProgressOn
        .attributes as unknown as DateMetadataWithBehavior | undefined;
    const lastProgressBehavior = lastProgressMeta?.Behavior ?? DATETIME_BEHAVIOR_TIMEZONE_INDEPENDENT;

    return {
        lastProgressOnUtc: extractLastProgressUtc(
            context.parameters.lastProgressOn.raw,
            lastProgressBehavior
        ),
        expectedCloseDate: extractDateOnlyParts(context.parameters.expectedCloseDate.raw),
        nextFollowupDate: extractDateOnlyParts(context.parameters.nextFollowupDate.raw),
        stage: context.parameters.stage.raw ?? null,
        stageFormatted: context.parameters.stage.formatted ?? null,
        stateCode: context.parameters.stateCode.raw ?? null,
        stateCodeFormatted: context.parameters.stateCode.formatted ?? null,
        nextStep: context.parameters.nextStep.raw ?? null,
    };
}

/**
 * PCF01 — DealHealthPanel (read-only virtual React control).
 * Strictly read-only: never invokes notifyOutputChanged and getOutputs() always returns {}.
 * Full accessible Fluent UI card and <=1/min UTC timer are added in M4 Step 2.
 */
export class DealHealthPanel implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    constructor() {
        // Strictly read-only control; no outbound field-write callback retained.
    }

    public init(
        _context: ComponentFramework.Context<IInputs>,
        _notifyOutputChanged: () => void,
        _state: ComponentFramework.Dictionary
    ): void {
        // Intentionally ignore notifyOutputChanged: PCF01 has zero business outputs (§8.5).
    }

    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        const input = buildDealHealthInput(context);
        const evaluation: DealHealthEvaluation = evaluateDealHealth(input, new Date());

        return React.createElement(
            "section",
            {
                role: "region",
                "aria-label": `Deal Health: ${evaluation.status}`,
            },
            React.createElement("strong", null, evaluation.status),
            React.createElement("p", null, evaluation.summary)
        );
    }

    public getOutputs(): IOutputs {
        // Mandatory §8.5 guarantee: getOutputs must never update a saved field.
        return {};
    }

    public destroy(): void {
        // Cleanup hook ready for Step 2 UTC timer teardown.
    }
}
