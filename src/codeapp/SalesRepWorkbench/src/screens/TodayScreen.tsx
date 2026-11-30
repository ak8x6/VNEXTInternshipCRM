import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { VerifiedPrincipal } from "../auth/principalEvaluation";
import {
    TODAY_PAGE_SIZE,
    validateLeadQuickUpdate,
    type OpportunityQueueScope,
} from "../domain/todayQueries";
import {
    fetchAtRiskClosingOpportunitiesPage,
    fetchDueActivitiesPage,
    fetchDueLeadsPage,
    saveLeadQuickUpdate,
    type TodayActivityItem,
    type TodayLeadItem,
    type TodayOpportunityItem,
} from "../services/todayService";
import { buildModelDrivenRecordUrl } from "../utils/crmLinks";
import { getUtcTodayYmd, type ParsedCrmError } from "../utils/odataUtils";

interface QueueState<T> {
    readonly items: readonly T[];
    readonly loading: boolean;
    readonly loadingMore: boolean;
    readonly nextSkipToken: string | null;
    readonly queryTimestamp: Date;
    readonly error: ParsedCrmError | null;
    readonly initialized: boolean;
}

function initialQueueState<T>(): QueueState<T> {
    return {
        items: [],
        loading: true,
        loadingMore: false,
        nextSkipToken: null,
        queryTimestamp: new Date(),
        error: null,
        initialized: false,
    };
}

function mergeUniqueById<T extends { readonly id: string }>(
    existing: readonly T[],
    incoming: readonly T[]
): readonly T[] {
    const seen = new Set(existing.map((item) => item.id));
    const merged = [...existing];
    for (const item of incoming) {
        if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
        }
    }
    return merged;
}

interface QueueErrorBannerProps {
    readonly error: ParsedCrmError;
    readonly onRetry: () => void;
}

function QueueErrorBanner({ error, onRetry }: QueueErrorBannerProps) {
    const isDenied = error.kind === "access_denied";
    const isValidation = error.kind === "validation" || error.kind === "conflict";
    const title = isDenied
        ? "Access Denied"
        : isValidation
        ? "Request Rejected"
        : "Temporary Failure";
    const modifier = isDenied
        ? "vn-banner--danger"
        : isValidation
        ? "vn-banner--warn"
        : "vn-banner--warn";

    return (
        <div className={`vn-banner ${modifier}`} role="alert">
            <div className="vn-banner-content">
                <strong>{title}:</strong> {error.message}
                {error.correlationId && (
                    <div className="vn-meta-code">CorrelationId: {error.correlationId}</div>
                )}
            </div>
            {!isDenied && (
                <button type="button" className="vn-btn" onClick={onRetry}>
                    Retry
                </button>
            )}
        </div>
    );
}

interface LeadEditorState {
    readonly lead: TodayLeadItem;
    readonly nextStep: string;
    readonly nextFollowUpDate: string;
    readonly saving: boolean;
    readonly validationError: string | null;
    readonly serverError: ParsedCrmError | null;
}

export interface TodayScreenProps {
    readonly principal: VerifiedPrincipal;
    readonly onSelectLeadForQualify: (leadId: string) => void;
}

export function TodayScreen({ principal, onSelectLeadForQualify }: TodayScreenProps) {
    const [leadsState, setLeadsState] = useState<QueueState<TodayLeadItem>>(initialQueueState);
    const [activitiesState, setActivitiesState] =
        useState<QueueState<TodayActivityItem>>(initialQueueState);
    const [oppsState, setOppsState] =
        useState<QueueState<TodayOpportunityItem>>(initialQueueState);
    const [oppScope, setOppScope] = useState<OpportunityQueueScope>("my");

    const [leadEditor, setLeadEditor] = useState<LeadEditorState | null>(null);
    const [leadSuccessNotice, setLeadSuccessNotice] = useState<string | null>(null);

    const leadsReqRef = useRef(0);
    const actsReqRef = useRef(0);
    const oppsReqRef = useRef(0);

    const loadLeads = useCallback(async (appendSkipToken?: string, snapshotTs?: Date) => {
        const isAppend = Boolean(appendSkipToken);
        const reqId = ++leadsReqRef.current;
        const queryTs = isAppend && snapshotTs ? snapshotTs : new Date();

        setLeadsState((prev) => ({
            ...prev,
            loading: !isAppend,
            loadingMore: isAppend,
            queryTimestamp: queryTs,
            error: isAppend ? prev.error : null,
        }));

        const res = await fetchDueLeadsPage(queryTs, appendSkipToken);
        if (reqId !== leadsReqRef.current) {
            return;
        }
        if (!res.ok) {
            setLeadsState((prev) => ({
                ...prev,
                loading: false,
                loadingMore: false,
                error: res.error,
                initialized: true,
            }));
            return;
        }

        setLeadsState((prev) => ({
            items: isAppend ? mergeUniqueById(prev.items, res.items) : res.items,
            loading: false,
            loadingMore: false,
            nextSkipToken: res.nextSkipToken,
            queryTimestamp: queryTs,
            error: null,
            initialized: true,
        }));
    }, []);

    const loadActivities = useCallback(async (appendSkipToken?: string, snapshotTs?: Date) => {
        const isAppend = Boolean(appendSkipToken);
        const reqId = ++actsReqRef.current;
        const queryTs = isAppend && snapshotTs ? snapshotTs : new Date();

        setActivitiesState((prev) => ({
            ...prev,
            loading: !isAppend,
            loadingMore: isAppend,
            queryTimestamp: queryTs,
            error: isAppend ? prev.error : null,
        }));

        const res = await fetchDueActivitiesPage(queryTs, appendSkipToken);
        if (reqId !== actsReqRef.current) {
            return;
        }
        if (!res.ok) {
            setActivitiesState((prev) => ({
                ...prev,
                loading: false,
                loadingMore: false,
                error: res.error,
                initialized: true,
            }));
            return;
        }

        setActivitiesState((prev) => ({
            items: isAppend ? mergeUniqueById(prev.items, res.items) : res.items,
            loading: false,
            loadingMore: false,
            nextSkipToken: res.nextSkipToken,
            queryTimestamp: queryTs,
            error: null,
            initialized: true,
        }));
    }, []);

    const loadOpportunities = useCallback(
        async (scope: OpportunityQueueScope, appendSkipToken?: string, snapshotTs?: Date) => {
            const isAppend = Boolean(appendSkipToken);
            const reqId = ++oppsReqRef.current;
            const queryTs = isAppend && snapshotTs ? snapshotTs : new Date();

            setOppsState((prev) => ({
                ...prev,
                loading: !isAppend,
                loadingMore: isAppend,
                queryTimestamp: queryTs,
                error: isAppend ? prev.error : null,
            }));

            const res = await fetchAtRiskClosingOpportunitiesPage(
                queryTs,
                scope,
                appendSkipToken
            );
            if (reqId !== oppsReqRef.current) {
                return;
            }
            if (!res.ok) {
                setOppsState((prev) => ({
                    ...prev,
                    loading: false,
                    loadingMore: false,
                    error: res.error,
                    initialized: true,
                }));
                return;
            }

            setOppsState((prev) => ({
                items: isAppend ? mergeUniqueById(prev.items, res.items) : res.items,
                loading: false,
                loadingMore: false,
                nextSkipToken: res.nextSkipToken,
                queryTimestamp: queryTs,
                error: null,
                initialized: true,
            }));
        },
        []
    );

    const refreshAll = useCallback(() => {
        setLeadSuccessNotice(null);
        void loadLeads();
        void loadActivities();
        void loadOpportunities(oppScope);
    }, [loadLeads, loadActivities, loadOpportunities, oppScope]);

    useEffect(() => {
        void loadLeads();
        void loadActivities();
    }, [loadLeads, loadActivities]);

    useEffect(() => {
        void loadOpportunities(oppScope);
    }, [loadOpportunities, oppScope]);

    const openLeadEditor = (lead: TodayLeadItem) => {
        setLeadSuccessNotice(null);
        setLeadEditor({
            lead,
            nextStep: lead.nextStep,
            nextFollowUpDate: lead.nextFollowUpYmd ?? getUtcTodayYmd(),
            saving: false,
            validationError: null,
            serverError: null,
        });
    };

    const handleSaveLeadEdit = async (e: FormEvent) => {
        e.preventDefault();
        if (!leadEditor || leadEditor.saving) {
            return;
        }

        const validation = validateLeadQuickUpdate({
            statusCode: leadEditor.lead.statusCode,
            nextStep: leadEditor.nextStep,
            nextFollowUpDate: leadEditor.nextFollowUpDate,
        });

        if (!validation.ok) {
            setLeadEditor((prev) =>
                prev ? { ...prev, validationError: validation.error, serverError: null } : null
            );
            return;
        }

        setLeadEditor((prev) =>
            prev ? { ...prev, saving: true, validationError: null, serverError: null } : null
        );

        const saveResult = await saveLeadQuickUpdate(leadEditor.lead.id, validation.payload);
        if (!saveResult.ok) {
            setLeadEditor((prev) =>
                prev ? { ...prev, saving: false, serverError: saveResult.error } : null
            );
            return;
        }

        const updatedName = leadEditor.lead.name;
        const updatedDate = validation.payload.vn_nextfollowupdate;
        setLeadEditor(null);
        setLeadSuccessNotice(
            `Saved Next Step and Next Follow-up Date (${updatedDate} UTC) for "${updatedName}".`
        );
        void loadLeads();
    };

    const utcTodayYmd = getUtcTodayYmd();

    return (
        <div className="vn-today-layout">
            <div className="vn-toolbar">
                <div>
                    <h2 className="vn-section-page-title">Today Workbench (CA01)</h2>
                    <p className="vn-muted-note">
                        Business dates evaluated in UTC (Today: <strong>{utcTodayYmd}</strong>) ·
                        Native Tasks &amp; Phone Calls shown in your local timezone · Server-paged
                        up to {TODAY_PAGE_SIZE} records per page.
                    </p>
                </div>
                <button
                    type="button"
                    className="vn-btn"
                    onClick={refreshAll}
                    disabled={leadsState.loading || activitiesState.loading || oppsState.loading}
                >
                    Refresh All Queues
                </button>
            </div>

            {/* 1. DUE OPEN LEADS (V02) */}
            <section className="vn-card" aria-labelledby="vn-leads-heading">
                <div className="vn-card-header">
                    <div>
                        <h3 id="vn-leads-heading" className="vn-card-title">
                            My Leads Due (Open)
                        </h3>
                        <p className="vn-card-subtitle">
                            Signed-in user&apos;s Active Leads with Next Follow-up Date on or before{" "}
                            {utcTodayYmd} (UTC). Inline editing is restricted to Next Step and Next
                            Follow-up Date.
                        </p>
                    </div>
                    <span className="vn-count-pill" aria-live="polite">
                        {leadsState.loading
                            ? "Loading..."
                            : `Loaded ${leadsState.items.length}${leadsState.nextSkipToken ? " · more available" : ""}`}
                    </span>
                </div>

                {leadSuccessNotice && (
                    <div className="vn-banner vn-banner--ok" role="status" aria-live="polite">
                        <span>{leadSuccessNotice}</span>
                        <button
                            type="button"
                            className="vn-btn vn-btn--sm"
                            onClick={() => setLeadSuccessNotice(null)}
                        >
                            Dismiss
                        </button>
                    </div>
                )}

                {leadEditor && (
                    <form
                        className="vn-inline-editor"
                        onSubmit={(e) => void handleSaveLeadEdit(e)}
                        aria-label={`Edit follow-up for ${leadEditor.lead.name}`}
                    >
                        <div className="vn-inline-editor-header">
                            <strong>Quick Follow-up Edit:</strong> {leadEditor.lead.name}{" "}
                            <span className="vn-badge vn-badge--neutral">
                                {leadEditor.lead.statusLabel}
                            </span>
                        </div>

                        {leadEditor.validationError && (
                            <div className="vn-banner vn-banner--warn" role="alert">
                                <span>{leadEditor.validationError}</span>
                            </div>
                        )}

                        {leadEditor.serverError && (
                            <div
                                className={`vn-banner ${
                                    leadEditor.serverError.kind === "access_denied"
                                        ? "vn-banner--danger"
                                        : "vn-banner--warn"
                                }`}
                                role="alert"
                            >
                                <div className="vn-banner-content">
                                    <strong>
                                        {leadEditor.serverError.kind === "access_denied"
                                            ? "Access Denied"
                                            : "Update Rejected"}
                                        :
                                    </strong>{" "}
                                    {leadEditor.serverError.message}
                                    {leadEditor.serverError.correlationId && (
                                        <div className="vn-meta-code">
                                            CorrelationId: {leadEditor.serverError.correlationId}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        <div className="vn-form-grid">
                            <label className="vn-field">
                                <span className="vn-field-label">
                                    Next Step
                                    {leadEditor.lead.statusCode === 100000001 ? " *" : " (optional for New)"}
                                </span>
                                <input
                                    type="text"
                                    className="vn-input"
                                    value={leadEditor.nextStep}
                                    maxLength={500}
                                    disabled={leadEditor.saving}
                                    onChange={(e) =>
                                        setLeadEditor((prev) =>
                                            prev
                                                ? {
                                                      ...prev,
                                                      nextStep: e.target.value,
                                                      validationError: null,
                                                  }
                                                : null
                                        )
                                    }
                                    placeholder="Describe the next concrete action"
                                />
                            </label>

                            <label className="vn-field">
                                <span className="vn-field-label">
                                    Next Follow-up Date (UTC) *
                                </span>
                                <input
                                    type="date"
                                    className="vn-input"
                                    value={leadEditor.nextFollowUpDate}
                                    disabled={leadEditor.saving}
                                    onChange={(e) =>
                                        setLeadEditor((prev) =>
                                            prev
                                                ? {
                                                      ...prev,
                                                      nextFollowUpDate: e.target.value,
                                                      validationError: null,
                                                  }
                                                : null
                                        )
                                    }
                                    required
                                />
                            </label>
                        </div>

                        <div className="vn-actions-row">
                            <button
                                type="submit"
                                className="vn-btn vn-btn--primary"
                                disabled={leadEditor.saving}
                            >
                                {leadEditor.saving ? "Saving..." : "Save Follow-up"}
                            </button>
                            <button
                                type="button"
                                className="vn-btn"
                                disabled={leadEditor.saving}
                                onClick={() => setLeadEditor(null)}
                            >
                                Cancel
                            </button>
                        </div>
                    </form>
                )}

                {leadsState.error && (
                    <QueueErrorBanner error={leadsState.error} onRetry={() => void loadLeads()} />
                )}

                {leadsState.loading ? (
                    <p className="vn-queue-status" role="status" aria-live="polite">
                        Loading due Open Leads...
                    </p>
                ) : !leadsState.error && leadsState.items.length === 0 ? (
                    <p className="vn-queue-empty" role="status">
                        No authorized matching records.
                    </p>
                ) : (
                    leadsState.items.length > 0 && (
                        <div className="vn-table-wrap">
                            <table className="vn-table">
                                <thead>
                                    <tr>
                                        <th scope="col">Lead / Company</th>
                                        <th scope="col">Status &amp; Rating</th>
                                        <th scope="col">Follow-up (UTC)</th>
                                        <th scope="col">Next Step</th>
                                        <th scope="col">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {leadsState.items.map((lead) => {
                                        const crmUrl = buildModelDrivenRecordUrl(
                                            principal.dataverseOrgUrl,
                                            principal.modelDrivenAppId,
                                            "vn_lead",
                                            lead.id
                                        );
                                        return (
                                            <tr key={lead.id}>
                                                <td>
                                                    <div className="vn-primary-cell">
                                                        {lead.name}
                                                    </div>
                                                    {lead.companyName && (
                                                        <div className="vn-secondary-cell">
                                                            {lead.companyName}
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    <span className="vn-badge vn-badge--neutral">
                                                        {lead.statusLabel}
                                                    </span>{" "}
                                                    <span className="vn-badge vn-badge--info">
                                                        {lead.ratingLabel}
                                                    </span>
                                                </td>
                                                <td>
                                                    <div>{lead.nextFollowUpYmd ?? "—"}</div>
                                                    <span
                                                        className={`vn-badge ${
                                                            lead.timing === "Overdue"
                                                                ? "vn-badge--danger"
                                                                : "vn-badge--warn"
                                                        }`}
                                                    >
                                                        {lead.timing}
                                                    </span>
                                                </td>
                                                <td className="vn-nextstep-cell">
                                                    {lead.nextStep || (
                                                        <span className="vn-muted-inline">
                                                            Not set
                                                        </span>
                                                    )}
                                                </td>
                                                <td>
                                                    <div className="vn-row-actions">
                                                        <button
                                                            type="button"
                                                            className="vn-btn vn-btn--sm"
                                                            onClick={() => openLeadEditor(lead)}
                                                        >
                                                            Edit Follow-up
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="vn-btn vn-btn--sm vn-btn--primary"
                                                            onClick={() =>
                                                                onSelectLeadForQualify(lead.id)
                                                            }
                                                        >
                                                            Qualify
                                                        </button>
                                                        {crmUrl && (
                                                            <a
                                                                href={crmUrl}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="vn-link-btn"
                                                            >
                                                                Open in CRM
                                                            </a>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )
                )}

                {leadsState.nextSkipToken && (
                    <div className="vn-load-more-row">
                        <button
                            type="button"
                            className="vn-btn"
                            disabled={leadsState.loadingMore}
                            onClick={() =>
                                void loadLeads(
                                    leadsState.nextSkipToken ?? undefined,
                                    leadsState.queryTimestamp
                                )
                            }
                        >
                            {leadsState.loadingMore ? "Loading more..." : "Load More Leads"}
                        </button>
                    </div>
                )}
            </section>

            {/* 2. DUE & OVERDUE NATIVE TASKS & PHONE CALLS (V10/V11) */}
            <section className="vn-card" aria-labelledby="vn-activities-heading">
                <div className="vn-card-header">
                    <div>
                        <h3 id="vn-activities-heading" className="vn-card-title">
                            My Due &amp; Overdue Activities (Tasks &amp; Phone Calls)
                        </h3>
                        <p className="vn-card-subtitle">
                            Open native Tasks and Phone Calls due today or overdue, displayed in
                            your local timezone.
                        </p>
                    </div>
                    <span className="vn-count-pill" aria-live="polite">
                        {activitiesState.loading
                            ? "Loading..."
                            : `Loaded ${activitiesState.items.length}${activitiesState.nextSkipToken ? " · more available" : ""}`}
                    </span>
                </div>

                {activitiesState.error && (
                    <QueueErrorBanner
                        error={activitiesState.error}
                        onRetry={() => void loadActivities()}
                    />
                )}

                {activitiesState.loading ? (
                    <p className="vn-queue-status" role="status" aria-live="polite">
                        Loading due Tasks and Phone Calls...
                    </p>
                ) : !activitiesState.error && activitiesState.items.length === 0 ? (
                    <p className="vn-queue-empty" role="status">
                        No authorized matching records.
                    </p>
                ) : (
                    activitiesState.items.length > 0 && (
                        <div className="vn-table-wrap">
                            <table className="vn-table">
                                <thead>
                                    <tr>
                                        <th scope="col">Subject</th>
                                        <th scope="col">Type &amp; Priority</th>
                                        <th scope="col">Regarding</th>
                                        <th scope="col">Due (Local Time)</th>
                                        <th scope="col">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {activitiesState.items.map((act) => {
                                        const crmUrl = act.entityLogicalName
                                            ? buildModelDrivenRecordUrl(
                                                  principal.dataverseOrgUrl,
                                                  principal.modelDrivenAppId,
                                                  act.entityLogicalName,
                                                  act.id
                                              )
                                            : null;
                                        return (
                                            <tr key={act.id}>
                                                <td className="vn-primary-cell">{act.subject}</td>
                                                <td>
                                                    <span className="vn-badge vn-badge--info">
                                                        {act.typeLabel}
                                                    </span>{" "}
                                                    <span className="vn-badge vn-badge--neutral">
                                                        {act.priorityLabel}
                                                    </span>
                                                </td>
                                                <td>
                                                    {act.regardingLabel ?? (
                                                        <span className="vn-muted-inline">—</span>
                                                    )}
                                                </td>
                                                <td>
                                                    <div>{act.scheduledEndLocalLabel}</div>
                                                    <span
                                                        className={`vn-badge ${
                                                            act.timing === "Overdue"
                                                                ? "vn-badge--danger"
                                                                : "vn-badge--warn"
                                                        }`}
                                                    >
                                                        {act.timing}
                                                    </span>
                                                </td>
                                                <td>
                                                    {crmUrl ? (
                                                        <a
                                                            href={crmUrl}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="vn-link-btn"
                                                        >
                                                            Open in CRM
                                                        </a>
                                                    ) : (
                                                        <span className="vn-muted-inline">—</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )
                )}

                {activitiesState.nextSkipToken && (
                    <div className="vn-load-more-row">
                        <button
                            type="button"
                            className="vn-btn"
                            disabled={activitiesState.loadingMore}
                            onClick={() =>
                                void loadActivities(
                                    activitiesState.nextSkipToken ?? undefined,
                                    activitiesState.queryTimestamp
                                )
                            }
                        >
                            {activitiesState.loadingMore
                                ? "Loading more..."
                                : "Load More Activities"}
                        </button>
                    </div>
                )}
            </section>

            {/* 3. AT-RISK & CLOSING OPEN OPPORTUNITIES (V08 / BR30) */}
            <section className="vn-card" aria-labelledby="vn-opps-heading">
                <div className="vn-card-header">
                    <div>
                        <h3 id="vn-opps-heading" className="vn-card-title">
                            At-Risk &amp; Closing Open Opportunities (BR30)
                        </h3>
                        <p className="vn-card-subtitle">
                            Open Opportunities flagged At Risk under BR30 (overdue close, &gt;14 UTC
                            days stale, or overdue follow-up) or closing within 7 UTC days.
                        </p>
                    </div>
                    <div className="vn-header-controls">
                        <div className="vn-segmented" role="group" aria-label="Opportunity scope">
                            <button
                                type="button"
                                className={`vn-seg-btn ${oppScope === "my" ? "vn-seg-btn--active" : ""}`}
                                aria-pressed={oppScope === "my"}
                                onClick={() => setOppScope("my")}
                            >
                                My Deals
                            </button>
                            <button
                                type="button"
                                className={`vn-seg-btn ${oppScope === "permitted" ? "vn-seg-btn--active" : ""}`}
                                aria-pressed={oppScope === "permitted"}
                                onClick={() => setOppScope("permitted")}
                            >
                                All Permitted Deals
                            </button>
                        </div>
                        <span className="vn-count-pill" aria-live="polite">
                            {oppsState.loading
                                ? "Loading..."
                                : `Loaded ${oppsState.items.length}${oppsState.nextSkipToken ? " · more available" : ""}`}
                        </span>
                    </div>
                </div>

                {oppsState.error && (
                    <QueueErrorBanner
                        error={oppsState.error}
                        onRetry={() => void loadOpportunities(oppScope)}
                    />
                )}

                {oppsState.loading ? (
                    <p className="vn-queue-status" role="status" aria-live="polite">
                        Loading at-risk and closing Open Opportunities...
                    </p>
                ) : !oppsState.error && oppsState.items.length === 0 ? (
                    <p className="vn-queue-empty" role="status">
                        No authorized matching records.
                    </p>
                ) : (
                    oppsState.items.length > 0 && (
                        <div className="vn-table-wrap">
                            <table className="vn-table">
                                <thead>
                                    <tr>
                                        <th scope="col">Opportunity &amp; Account</th>
                                        <th scope="col">Stage &amp; Total</th>
                                        <th scope="col">Key Dates (UTC)</th>
                                        <th scope="col">BR30 Health &amp; Signals</th>
                                        <th scope="col">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {oppsState.items.map((opp) => {
                                        const crmUrl = buildModelDrivenRecordUrl(
                                            principal.dataverseOrgUrl,
                                            principal.modelDrivenAppId,
                                            "vn_opportunity",
                                            opp.id
                                        );
                                        const statusClass =
                                            opp.risk.status === "At Risk"
                                                ? "vn-badge--danger"
                                                : opp.risk.status === "Closing Soon"
                                                ? "vn-badge--warn"
                                                : opp.risk.status === "Data unavailable"
                                                ? "vn-badge--warn"
                                                : "vn-badge--ok";

                                        return (
                                            <tr key={opp.id}>
                                                <td>
                                                    <div className="vn-primary-cell">
                                                        {opp.name}
                                                    </div>
                                                    <div className="vn-secondary-cell">
                                                        {opp.accountLabel ?? "No Account"}
                                                        {oppScope === "permitted" && opp.ownerLabel
                                                            ? ` · Owner: ${opp.ownerLabel}`
                                                            : ""}
                                                    </div>
                                                </td>
                                                <td>
                                                    <div>
                                                        <span className="vn-badge vn-badge--info">
                                                            {opp.stageLabel}
                                                        </span>
                                                    </div>
                                                    <div className="vn-secondary-cell">
                                                        {opp.totalLabel}
                                                    </div>
                                                </td>
                                                <td className="vn-dates-cell">
                                                    <div>
                                                        Close:{" "}
                                                        <strong>
                                                            {opp.risk.expectedCloseYmd ?? "—"}
                                                        </strong>
                                                    </div>
                                                    <div>
                                                        Follow-up:{" "}
                                                        {opp.risk.nextFollowupYmd ?? "—"}
                                                    </div>
                                                    <div className="vn-secondary-cell">
                                                        Progress:{" "}
                                                        {opp.risk.lastProgressUtcLabel ?? "—"}
                                                    </div>
                                                </td>
                                                <td>
                                                    <span className={`vn-badge ${statusClass}`}>
                                                        {opp.risk.status}
                                                    </span>
                                                    {opp.risk.reasons.length > 0 && (
                                                        <ul className="vn-reason-list">
                                                            {opp.risk.reasons.map((r) => (
                                                                <li key={r.code}>{r.detail}</li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                    {opp.risk.status === "Closing Soon" &&
                                                        opp.risk.closingInDays !== null && (
                                                            <div className="vn-secondary-cell">
                                                                {opp.risk.closingInDays === 0
                                                                    ? "Expected to close UTC Today"
                                                                    : `Closing in ${opp.risk.closingInDays} UTC ${opp.risk.closingInDays === 1 ? "day" : "days"}`}
                                                            </div>
                                                        )}
                                                    {opp.risk.missingFields.length > 0 && (
                                                        <div className="vn-secondary-cell">
                                                            Missing:{" "}
                                                            {opp.risk.missingFields.join(", ")}
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    {crmUrl ? (
                                                        <a
                                                            href={crmUrl}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="vn-link-btn"
                                                        >
                                                            Open in CRM
                                                        </a>
                                                    ) : (
                                                        <span className="vn-muted-inline">—</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )
                )}

                {oppsState.nextSkipToken && (
                    <div className="vn-load-more-row">
                        <button
                            type="button"
                            className="vn-btn"
                            disabled={oppsState.loadingMore}
                            onClick={() =>
                                void loadOpportunities(
                                    oppScope,
                                    oppsState.nextSkipToken ?? undefined,
                                    oppsState.queryTimestamp
                                )
                            }
                        >
                            {oppsState.loadingMore
                                ? "Loading more..."
                                : "Load More Opportunities"}
                        </button>
                    </div>
                )}
            </section>
        </div>
    );
}
