import { IInputs, IOutputs } from "./generated/ManifestTypes";
import * as React from "react";
import { DealHealthView } from "./components/DealHealthView";
import {
    DATETIME_BEHAVIOR_TIMEZONE_INDEPENDENT,
    DealHealthInput,
    extractDateOnlyParts,
    extractLastProgressUtc,
} from "./logic/dealHealth";
import { UTC_REFRESH_INTERVAL_MS, UtcClockController } from "./logic/utcClockController";

interface DateMetadataWithBehavior {
    readonly Behavior?: number;
}

let instanceCounter = 0;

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
 * - Strictly read-only: ignores notifyOutputChanged and getOutputs() always returns {}.
 * - Recalculates on bound-value change and via a single <=1/min UTC clock timer.
 * - Releases the timer and all listeners cleanly in destroy().
 * - Performs zero independent Dataverse fetches and uses zero external CDN dependencies.
 */
export class DealHealthPanel implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private readonly clockController: UtcClockController;
    private readonly instanceId: string;

    constructor() {
        instanceCounter += 1;
        this.instanceId = `vn-deal-health-${instanceCounter}`;
        this.clockController = new UtcClockController(UTC_REFRESH_INTERVAL_MS);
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

        return React.createElement(DealHealthView, {
            input,
            clockController: this.clockController,
            instanceId: this.instanceId,
        });
    }

    public getOutputs(): IOutputs {
        // Mandatory §8.5 guarantee: getOutputs must never update a saved field.
        return {};
    }

    public destroy(): void {
        // Mandatory §8.5 guarantee: release timers and listeners cleanly on control teardown.
        this.clockController.dispose();
    }
}
