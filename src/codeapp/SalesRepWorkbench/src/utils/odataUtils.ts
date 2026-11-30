/**
 * Shared OData, RowVersion, UTC/local date, and CRM error parsing utilities
 * for CA01/CA02 Sales Rep Workbench (§1.1, §5.1, §6.3, §7.0–§7.1, §8.5).
 */

export type WorkbenchErrorKind = "access_denied" | "validation" | "conflict" | "transient";

export interface ParsedCrmError {
    readonly kind: WorkbenchErrorKind;
    readonly message: string;
    readonly crmCode: string | null;
    readonly correlationId: string | null;
    readonly httpStatus: number | null;
}

const GUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function cleanGuid(raw: string | null | undefined): string {
    if (!raw) {
        return "";
    }
    return raw.replace(/[{}]/g, "").trim().toLowerCase();
}

export function isValidGuid(raw: string | null | undefined): boolean {
    return GUID_REGEX.test(cleanGuid(raw));
}

/**
 * Normalizes Dataverse SDK RowVersion or Web API weak ETag `W/"123"` to raw string `"123"` (§7.0).
 * Never parses into a numeric business revision.
 */
export function normalizeRowVersion(raw: string | number | null | undefined): string {
    if (raw === null || raw === undefined) {
        return "";
    }
    const text = String(raw).trim();
    if (!text) {
        return "";
    }
    const weakMatch = /^(?:W\/)?["']?([^"']+)["']?$/i.exec(text);
    if (weakMatch && weakMatch[1]) {
        return weakMatch[1].trim();
    }
    return text.replace(/^(?:W\/)?["']+/i, "").replace(/["']+$/, "").trim();
}

function pad2(n: number): string {
    return n < 10 ? `0${n}` : `${n}`;
}

/** Returns current UTC calendar date formatted as `YYYY-MM-DD` (§1.1). */
export function getUtcTodayYmd(utcNow: Date = new Date()): string {
    return `${utcNow.getUTCFullYear()}-${pad2(utcNow.getUTCMonth() + 1)}-${pad2(utcNow.getUTCDate())}`;
}

/** Extracts `YYYY-MM-DD` cleanly from a Dataverse DateOnly string without timezone shift. */
export function extractDateOnlyYmd(raw: string | null | undefined): string | null {
    if (!raw) {
        return null;
    }
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
    return match ? match[1] : null;
}

/** Formats an ISO UTC timestamp as `YYYY-MM-DD HH:mm UTC`. */
export function formatUtcTimestamp(raw: string | Date | null | undefined): string | null {
    if (!raw) {
        return null;
    }
    const dt = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(dt.getTime())) {
        return null;
    }
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())} ${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())} UTC`;
}

/**
 * Formats a native UserLocal activity timestamp (`task.scheduledend` / `phonecall.scheduledend`)
 * meaningfully in the signed-in user's local timezone alongside an explicit timezone indicator (§1.1).
 */
export function formatLocalActivityDateTime(
    raw: string | Date | null | undefined,
    locale?: string,
    timeZone?: string
): string {
    if (!raw) {
        return "No due date";
    }
    const dt = raw instanceof Date ? raw : new Date(raw);
    if (Number.isNaN(dt.getTime())) {
        return "Invalid date";
    }
    try {
        return new Intl.DateTimeFormat(locale, {
            year: "numeric",
            month: "short",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            timeZoneName: "short",
            ...(timeZone ? { timeZone } : {}),
        }).format(dt);
    } catch {
        return dt.toLocaleString();
    }
}

interface ErrorLike {
    message?: unknown;
    status?: unknown;
    statusCode?: unknown;
    httpStatus?: unknown;
    requestId?: unknown;
    response?: { status?: unknown };
    error?: { message?: unknown; code?: unknown };
}

function extractHttpStatus(err: unknown): number | null {
    if (!err || typeof err !== "object") {
        return null;
    }
    const e = err as ErrorLike;
    const candidates = [e.status, e.statusCode, e.httpStatus, e.response?.status];
    for (const c of candidates) {
        if (typeof c === "number" && Number.isFinite(c) && c >= 100 && c <= 599) {
            return c;
        }
    }
    return null;
}

function extractRawErrorMessage(err: unknown): string {
    if (!err) {
        return "An unexpected error occurred.";
    }
    if (typeof err === "string") {
        return err;
    }
    if (typeof err === "object") {
        const e = err as ErrorLike;
        if (typeof e.error?.message === "string" && e.error.message.trim()) {
            return e.error.message;
        }
        if (typeof e.message === "string" && e.message.trim()) {
            return e.message;
        }
    }
    return "An unexpected error occurred.";
}

/**
 * Parses Dataverse / Power Apps SDK errors into distinct UI states:
 * `access_denied`, `validation`, `conflict` (`[CRM021]`), or `transient` (§5.1, §6.3, §8.5).
 * Never exposes stack traces or leaks cross-BU record existence.
 */
export function parseCrmError(err: unknown): ParsedCrmError {
    const rawMsg = extractRawErrorMessage(err);
    const httpStatus = extractHttpStatus(err);

    let unpackedMessage = rawMsg;
    if (rawMsg.trim().startsWith("{")) {
        try {
            const parsed = JSON.parse(rawMsg) as ErrorLike;
            if (typeof parsed.error?.message === "string" && parsed.error.message.trim()) {
                unpackedMessage = parsed.error.message;
            } else if (typeof parsed.message === "string" && parsed.message.trim()) {
                unpackedMessage = parsed.message;
            }
        } catch {
            // Keep rawMsg if not valid JSON
        }
    }

    const codeMatch = /\[(CRM\d{3})\]/i.exec(unpackedMessage);
    const crmCode = codeMatch ? codeMatch[1].toUpperCase() : null;

    const corrMatch = /CorrelationId[=:\s]+([0-9a-fA-F-]{36})/i.exec(unpackedMessage);
    const requestId =
        err && typeof err === "object" && typeof (err as ErrorLike).requestId === "string"
            ? String((err as ErrorLike).requestId).trim()
            : "";
    const correlationId = corrMatch
        ? corrMatch[1].toLowerCase()
        : requestId || null;

    const cleanMessage = unpackedMessage
        .replace(/\s*\(CorrelationId:[^)]+\)/i, "")
        .trim();

    let kind: WorkbenchErrorKind = "transient";
    if (
        httpStatus === 401 ||
        httpStatus === 403 ||
        crmCode === "CRM013" ||
        crmCode === "CRM018" ||
        /\b(unauthorized|forbidden|access denied|prvRead|lacks .*permission|inaccessible)\b/i.test(
            cleanMessage
        )
    ) {
        kind = "access_denied";
    } else if (
        httpStatus === 412 ||
        httpStatus === 409 ||
        crmCode === "CRM021" ||
        /\b(rowversion|concurrency|precondition failed|modified by another)\b/i.test(cleanMessage)
    ) {
        kind = "conflict";
    } else if (
        httpStatus === 400 ||
        (crmCode !== null && crmCode !== "CRM013" && crmCode !== "CRM018" && crmCode !== "CRM021")
    ) {
        kind = "validation";
    } else if (
        httpStatus !== null &&
        httpStatus >= 500
    ) {
        kind = "transient";
    }

    return {
        kind,
        message: cleanMessage || "Request could not be completed.",
        crmCode,
        correlationId,
        httpStatus,
    };
}
