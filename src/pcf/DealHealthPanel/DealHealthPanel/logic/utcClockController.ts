/**
 * Controlled UTC clock refresh coordinator for PCF01 (DealHealthPanel).
 *
 * Specification alignment (§8.5 PCF01):
 * - Recalculate on bound-value change and UTC clock at most once per minute (60,000 ms).
 * - Release timers and listeners cleanly in destroy().
 */

export const UTC_REFRESH_INTERVAL_MS = 60_000;

export type ClockListener = (utcNow: Date) => void;

export interface TimerScheduler {
    readonly setInterval: (handler: () => void, intervalMs: number) => unknown;
    readonly clearInterval: (handle: unknown) => void;
    readonly now: () => Date;
}

const defaultScheduler: TimerScheduler = {
    setInterval: (handler, intervalMs) => globalThis.setInterval(handler, intervalMs),
    clearInterval: (handle) => {
        globalThis.clearInterval(handle as ReturnType<typeof setInterval>);
    },
    now: () => new Date(),
};

export class UtcClockController {
    private readonly intervalMs: number;
    private readonly scheduler: TimerScheduler;
    private readonly listeners = new Set<ClockListener>();
    private timerHandle: unknown = null;
    private disposed = false;

    constructor(
        intervalMs: number = UTC_REFRESH_INTERVAL_MS,
        scheduler: TimerScheduler = defaultScheduler
    ) {
        if (intervalMs < UTC_REFRESH_INTERVAL_MS) {
            throw new Error(
                `UTC refresh interval (${intervalMs} ms) cannot be faster than once per minute (${UTC_REFRESH_INTERVAL_MS} ms).`
            );
        }
        this.intervalMs = intervalMs;
        this.scheduler = scheduler;
    }

    public getIntervalMs(): number {
        return this.intervalMs;
    }

    public isTimerRunning(): boolean {
        return this.timerHandle !== null;
    }

    public isDisposed(): boolean {
        return this.disposed;
    }

    public getCurrentUtcNow(): Date {
        return this.scheduler.now();
    }

    /**
     * Subscribes a UI listener and starts the single <=1/min timer on demand.
     * Returns an unsubscribe cleanup callback.
     */
    public subscribe(listener: ClockListener): () => void {
        if (this.disposed) {
            return () => undefined;
        }

        this.listeners.add(listener);
        this.ensureTimerStarted();

        return () => {
            this.listeners.delete(listener);
            if (this.listeners.size === 0) {
                this.stopTimer();
            }
        };
    }

    /**
     * Releases the active interval timer and clears all listeners.
     * Invoked from PCF DealHealthPanel.destroy().
     */
    public dispose(): void {
        this.disposed = true;
        this.stopTimer();
        this.listeners.clear();
    }

    private ensureTimerStarted(): void {
        if (this.timerHandle !== null || this.disposed) {
            return;
        }

        this.timerHandle = this.scheduler.setInterval(() => {
            if (this.disposed) {
                return;
            }
            const tickNow = this.scheduler.now();
            this.listeners.forEach((listener) => {
                listener(tickNow);
            });
        }, this.intervalMs);
    }

    private stopTimer(): void {
        if (this.timerHandle !== null) {
            this.scheduler.clearInterval(this.timerHandle);
            this.timerHandle = null;
        }
    }
}
