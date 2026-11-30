import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { VerifiedPrincipal } from "../auth/principalEvaluation";
import {
    buildQualifyActionInput,
    QUALIFY_PAGE_SIZE,
    resolveDefaultExpectedCloseYmd,
    type CustomerSelectionPath,
} from "../domain/qualifyLogic";
import type { Vn_QualifyLeadResponse } from "../generated/models/Vn_QualifyLeadModel";
import {
    executeQualifyLead,
    fetchActiveAccountsPage,
    fetchLeadQualificationDetail,
    fetchMatchingContactsPage,
    fetchQualifiableLeadsPage,
    type ActiveAccountOption,
    type ActiveContactOption,
    type QualifyLeadDetail,
    type QualifyLeadPickerItem,
} from "../services/qualifyService";
import { buildModelDrivenRecordUrl } from "../utils/crmLinks";
import { getUtcTodayYmd, type ParsedCrmError } from "../utils/odataUtils";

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

export interface QualifyScreenProps {
    readonly principal: VerifiedPrincipal;
    readonly selectedLeadId: string | null;
    readonly onSelectLeadId: (leadId: string | null) => void;
    readonly onBackToToday: () => void;
}

export function QualifyScreen({
    principal,
    selectedLeadId,
    onSelectLeadId,
    onBackToToday,
}: QualifyScreenProps) {
    // 1. Open Leads picker state (server-paged <= 50)
    const [openLeads, setOpenLeads] = useState<readonly QualifyLeadPickerItem[]>([]);
    const [leadsLoading, setLeadsLoading] = useState(true);
    const [leadsLoadingMore, setLeadsLoadingMore] = useState(false);
    const [leadsNextToken, setLeadsNextToken] = useState<string | null>(null);
    const [leadsError, setLeadsError] = useState<ParsedCrmError | null>(null);

    // 2. Selected Lead detail + BR03 read-only assessment
    const [leadDetail, setLeadDetail] = useState<QualifyLeadDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState<ParsedCrmError | null>(null);

    // 3. Active Accounts lookup state (server-filtered + paged <= 50)
    const [accountSearchInput, setAccountSearchInput] = useState("");
    const [activeAccountSearch, setActiveAccountSearch] = useState("");
    const [accounts, setAccounts] = useState<readonly ActiveAccountOption[]>([]);
    const [accountsLoading, setAccountsLoading] = useState(true);
    const [accountsLoadingMore, setAccountsLoadingMore] = useState(false);
    const [accountsNextToken, setAccountsNextToken] = useState<string | null>(null);
    const [accountsError, setAccountsError] = useState<ParsedCrmError | null>(null);

    // 4. Matching Active Contacts lookup state (scoped to chosen Account, paged <= 50)
    const [contacts, setContacts] = useState<readonly ActiveContactOption[]>([]);
    const [contactsLoading, setContactsLoading] = useState(false);
    const [contactsLoadingMore, setContactsLoadingMore] = useState(false);
    const [contactsNextToken, setContactsNextToken] = useState<string | null>(null);
    const [contactsError, setContactsError] = useState<ParsedCrmError | null>(null);

    // 5. Qualify form inputs (explicitly retained across validation/conflict errors)
    const [opportunityName, setOpportunityName] = useState("");
    const [expectedCloseDateYmd, setExpectedCloseDateYmd] = useState(() => getUtcTodayYmd());
    const [customerPath, setCustomerPath] = useState<CustomerSelectionPath>(
        "reuse_account_and_contact"
    );
    const [selectedAccountId, setSelectedAccountId] = useState("");
    const [selectedContactId, setSelectedContactId] = useState("");
    const [confirmCreateContact, setConfirmCreateContact] = useState(false);
    const [confirmCreateBoth, setConfirmCreateBoth] = useState(false);

    // 6. Execution / error / result state
    const [submitting, setSubmitting] = useState(false);
    const [clientError, setClientError] = useState<string | null>(null);
    const [serverError, setServerError] = useState<ParsedCrmError | null>(null);
    const [qualifyResult, setQualifyResult] = useState<Vn_QualifyLeadResponse | null>(null);

    // Request sequence guards & synchronous double-submit lock
    const leadsReqRef = useRef(0);
    const detailReqRef = useRef(0);
    const accountsReqRef = useRef(0);
    const contactsReqRef = useRef(0);
    const submitLockRef = useRef(false);

    const loadOpenLeads = useCallback(async (appendSkipToken?: string) => {
        const isAppend = Boolean(appendSkipToken);
        const reqId = ++leadsReqRef.current;

        setLeadsLoading(!isAppend);
        setLeadsLoadingMore(isAppend);
        if (!isAppend) {
            setLeadsError(null);
        }

        const res = await fetchQualifiableLeadsPage(appendSkipToken);
        if (reqId !== leadsReqRef.current) {
            return;
        }
        if (!res.ok) {
            setLeadsLoading(false);
            setLeadsLoadingMore(false);
            setLeadsError(res.error);
            return;
        }

        setOpenLeads((prev) => (isAppend ? mergeUniqueById(prev, res.items) : res.items));
        setLeadsNextToken(res.nextSkipToken);
        setLeadsLoading(false);
        setLeadsLoadingMore(false);
        setLeadsError(null);
    }, []);

    const loadLeadDetail = useCallback(
        async (leadId: string, preserveFormInputs: boolean) => {
            const reqId = ++detailReqRef.current;
            setDetailLoading(true);
            setDetailError(null);

            const res = await fetchLeadQualificationDetail(leadId);
            if (reqId !== detailReqRef.current) {
                return;
            }
            if (!res.ok) {
                setDetailLoading(false);
                setDetailError(res.error);
                if (!preserveFormInputs) {
                    setLeadDetail(null);
                }
                return;
            }

            setLeadDetail(res.data);
            setDetailLoading(false);
            setDetailError(null);

            if (!preserveFormInputs) {
                setOpportunityName(res.data.name);
                setExpectedCloseDateYmd(
                    resolveDefaultExpectedCloseYmd(res.data.buyingTargetDateYmd)
                );
                setConfirmCreateContact(false);
                setConfirmCreateBoth(false);
                setClientError(null);
                setServerError(null);
                setQualifyResult(null);
            }
        },
        []
    );

    const loadAccounts = useCallback(async (searchTerm: string, appendSkipToken?: string) => {
        const isAppend = Boolean(appendSkipToken);
        const reqId = ++accountsReqRef.current;

        setAccountsLoading(!isAppend);
        setAccountsLoadingMore(isAppend);
        if (!isAppend) {
            setAccountsError(null);
        }

        const res = await fetchActiveAccountsPage(searchTerm, appendSkipToken);
        if (reqId !== accountsReqRef.current) {
            return;
        }
        if (!res.ok) {
            setAccountsLoading(false);
            setAccountsLoadingMore(false);
            setAccountsError(res.error);
            return;
        }

        setAccounts((prev) => (isAppend ? mergeUniqueById(prev, res.items) : res.items));
        setAccountsNextToken(res.nextSkipToken);
        setAccountsLoading(false);
        setAccountsLoadingMore(false);
        setAccountsError(null);
    }, []);

    const loadContactsForAccount = useCallback(
        async (accountId: string, appendSkipToken?: string) => {
            const reqId = ++contactsReqRef.current;
            if (!accountId) {
                setContacts([]);
                setContactsNextToken(null);
                setContactsLoading(false);
                setContactsLoadingMore(false);
                setContactsError(null);
                return;
            }

            const isAppend = Boolean(appendSkipToken);
            setContactsLoading(!isAppend);
            setContactsLoadingMore(isAppend);
            if (!isAppend) {
                setContactsError(null);
            }

            const res = await fetchMatchingContactsPage(accountId, appendSkipToken);
            if (reqId !== contactsReqRef.current) {
                return;
            }
            if (!res.ok) {
                setContactsLoading(false);
                setContactsLoadingMore(false);
                setContactsError(res.error);
                return;
            }

            setContacts((prev) => (isAppend ? mergeUniqueById(prev, res.items) : res.items));
            setContactsNextToken(res.nextSkipToken);
            setContactsLoading(false);
            setContactsLoadingMore(false);
            setContactsError(null);
        },
        []
    );

    // Initial load of Open Leads and Active Accounts
    useEffect(() => {
        void loadOpenLeads();
        void loadAccounts("");
    }, [loadOpenLeads, loadAccounts]);

    // Load Lead detail whenever selectedLeadId changes
    useEffect(() => {
        if (!selectedLeadId) {
            setLeadDetail(null);
            setDetailError(null);
            setQualifyResult(null);
            return;
        }
        void loadLeadDetail(selectedLeadId, false);
    }, [selectedLeadId, loadLeadDetail]);

    // Load Matching Contacts ONLY when Path 1 is active and an Account is selected
    useEffect(() => {
        setSelectedContactId("");
        if (customerPath !== "reuse_account_and_contact" || !selectedAccountId) {
            setContacts([]);
            setContactsNextToken(null);
            setContactsError(null);
            setContactsLoading(false);
            return;
        }
        void loadContactsForAccount(selectedAccountId);
    }, [customerPath, selectedAccountId, loadContactsForAccount]);

    const handleAccountSearchSubmit = (e: FormEvent) => {
        e.preventDefault();
        const term = accountSearchInput.trim();
        setActiveAccountSearch(term);
        setSelectedAccountId("");
        setSelectedContactId("");
        void loadAccounts(term);
    };

    const handleClearAccountSearch = () => {
        setAccountSearchInput("");
        setActiveAccountSearch("");
        setSelectedAccountId("");
        setSelectedContactId("");
        void loadAccounts("");
    };

    const handleRefreshLeadVersion = () => {
        if (!selectedLeadId) {
            return;
        }
        setClientError(null);
        setServerError(null);
        void loadLeadDetail(selectedLeadId, true);
    };

    const handleSubmitQualify = async (e: FormEvent) => {
        e.preventDefault();
        if (submitLockRef.current || submitting || !leadDetail) {
            return;
        }
        if (leadDetail.readiness.isAlreadyQualified || leadDetail.readiness.isDisqualified) {
            return;
        }

        setClientError(null);
        setServerError(null);

        const validated = buildQualifyActionInput(
            {
                leadId: leadDetail.id,
                expectedRowVersion: leadDetail.rowVersion,
                opportunityName,
                expectedCloseDateYmd,
                path: customerPath,
                existingAccountId: selectedAccountId,
                existingContactId: selectedContactId,
                confirmCreateContact,
                confirmCreateBoth,
            },
            new Date()
        );

        if (!validated.ok) {
            setClientError(validated.error);
            return;
        }

        submitLockRef.current = true;
        setSubmitting(true);

        try {
            const execResult = await executeQualifyLead(validated.request);
            if (!execResult.ok) {
                // Retain all user inputs on rejection or [CRM021] conflict (§8.5)
                setServerError(execResult.error);
                return;
            }

            setQualifyResult(execResult.response);
            // Refresh lead detail (now Qualified) and open leads picker
            void loadLeadDetail(leadDetail.id, true);
            void loadOpenLeads();
        } finally {
            submitLockRef.current = false;
            setSubmitting(false);
        }
    };

    const utcTodayYmd = getUtcTodayYmd();
    const isClosedOrCompleted =
        Boolean(qualifyResult) ||
        Boolean(leadDetail?.readiness.isAlreadyQualified) ||
        Boolean(leadDetail?.readiness.isDisqualified);

    const leadCrmUrl = leadDetail
        ? buildModelDrivenRecordUrl(
              principal.dataverseOrgUrl,
              principal.modelDrivenAppId,
              "vn_lead",
              leadDetail.id
          )
        : null;

    const resultAccountId =
        qualifyResult?.AccountId || leadDetail?.existingQualifiedAccountId || "";
    const resultContactId =
        qualifyResult?.ContactId || leadDetail?.existingQualifiedContactId || "";
    const resultOpportunityId =
        qualifyResult?.OpportunityId || leadDetail?.existingQualifiedOpportunityId || "";

    const resultAccountUrl = resultAccountId
        ? buildModelDrivenRecordUrl(
              principal.dataverseOrgUrl,
              principal.modelDrivenAppId,
              "account",
              resultAccountId
          )
        : null;
    const resultContactUrl = resultContactId
        ? buildModelDrivenRecordUrl(
              principal.dataverseOrgUrl,
              principal.modelDrivenAppId,
              "contact",
              resultContactId
          )
        : null;
    const resultOpportunityUrl = resultOpportunityId
        ? buildModelDrivenRecordUrl(
              principal.dataverseOrgUrl,
              principal.modelDrivenAppId,
              "vn_opportunity",
              resultOpportunityId
          )
        : null;

    return (
        <div className="vn-today-layout">
            <div className="vn-toolbar">
                <div>
                    <h2 className="vn-section-page-title">Qualify Lead (CA02 · EXT10)</h2>
                    <p className="vn-muted-note">
                        Read-only Lead readiness check (BR03) and atomic server-side qualification
                        via bound Custom API <strong>vn_QualifyLead</strong> — zero direct browser
                        conversion writes.
                    </p>
                </div>
                <button type="button" className="vn-btn" onClick={onBackToToday}>
                    Back to Today (CA01)
                </button>
            </div>

            {/* 1. OPEN LEAD PICKER */}
            <section className="vn-card" aria-labelledby="vn-qualify-picker-heading">
                <div className="vn-card-header">
                    <div>
                        <h3 id="vn-qualify-picker-heading" className="vn-card-title">
                            1. Select Lead to Qualify
                        </h3>
                        <p className="vn-card-subtitle">
                            Signed-in user&apos;s Active Leads (server-paged up to{" "}
                            {QUALIFY_PAGE_SIZE} records; Contacted Leads listed first).
                        </p>
                    </div>
                    <button
                        type="button"
                        className="vn-btn vn-btn--sm"
                        disabled={leadsLoading}
                        onClick={() => void loadOpenLeads()}
                    >
                        Refresh Leads
                    </button>
                </div>

                {leadsError && (
                    <div
                        className={`vn-banner ${
                            leadsError.kind === "access_denied"
                                ? "vn-banner--danger"
                                : "vn-banner--warn"
                        }`}
                        role="alert"
                    >
                        <div className="vn-banner-content">
                            <strong>
                                {leadsError.kind === "access_denied"
                                    ? "Access Denied"
                                    : "Unable to Load Leads"}
                                :
                            </strong>{" "}
                            {leadsError.message}
                            {leadsError.correlationId && (
                                <div className="vn-meta-code">
                                    CorrelationId: {leadsError.correlationId}
                                </div>
                            )}
                        </div>
                        {leadsError.kind !== "access_denied" && (
                            <button
                                type="button"
                                className="vn-btn vn-btn--sm"
                                onClick={() => void loadOpenLeads()}
                            >
                                Retry
                            </button>
                        )}
                    </div>
                )}

                {leadsLoading ? (
                    <p className="vn-queue-status" role="status" aria-live="polite">
                        Loading your Open Leads...
                    </p>
                ) : !leadsError && openLeads.length === 0 && !selectedLeadId ? (
                    <p className="vn-queue-empty" role="status">
                        No authorized matching records.
                    </p>
                ) : (
                    <div className="vn-picker-row">
                        <label className="vn-field vn-picker-field">
                            <span className="vn-field-label">Active Lead</span>
                            <select
                                className="vn-input"
                                value={selectedLeadId ?? ""}
                                disabled={submitting}
                                onChange={(e) => {
                                    const nextId = e.target.value || null;
                                    onSelectLeadId(nextId);
                                }}
                            >
                                <option value="">-- Choose an Open Lead --</option>
                                {leadDetail &&
                                    !openLeads.some((l) => l.id === leadDetail.id) && (
                                        <option value={leadDetail.id}>
                                            {leadDetail.name}
                                            {leadDetail.companyName
                                                ? ` — ${leadDetail.companyName}`
                                                : ""}{" "}
                                            [{leadDetail.statusLabel}]
                                        </option>
                                    )}
                                {openLeads.map((l) => (
                                    <option key={l.id} value={l.id}>
                                        {l.name}
                                        {l.companyName ? ` — ${l.companyName}` : ""} [{l.statusLabel}
                                        ]
                                        {l.nextFollowUpYmd
                                            ? ` (Follow-up ${l.nextFollowUpYmd} UTC)`
                                            : ""}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {leadsNextToken && (
                            <button
                                type="button"
                                className="vn-btn"
                                disabled={leadsLoadingMore}
                                onClick={() => void loadOpenLeads(leadsNextToken)}
                            >
                                {leadsLoadingMore ? "Loading..." : "Load More Leads"}
                            </button>
                        )}
                    </div>
                )}
            </section>

            {/* 2. READ-ONLY LEAD ASSESSMENT & BR03 CHECKLIST */}
            {selectedLeadId && (
                <section className="vn-card" aria-labelledby="vn-qualify-assess-heading">
                    <div className="vn-card-header">
                        <div>
                            <h3 id="vn-qualify-assess-heading" className="vn-card-title">
                                2. Read-Only Lead Assessment (BR03)
                            </h3>
                            <p className="vn-card-subtitle">
                                Review current Lead readiness and RowVersion before invoking{" "}
                                <code>vn_QualifyLead</code>.
                            </p>
                        </div>
                        <div className="vn-row-actions">
                            <button
                                type="button"
                                className="vn-btn vn-btn--sm"
                                disabled={detailLoading || submitting}
                                onClick={handleRefreshLeadVersion}
                            >
                                {detailLoading ? "Refreshing..." : "Refresh Lead & Version"}
                            </button>
                            {leadCrmUrl && (
                                <a
                                    href={leadCrmUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="vn-link-btn"
                                >
                                    Open Lead in CRM
                                </a>
                            )}
                        </div>
                    </div>

                    {detailError && (
                        <div
                            className={`vn-banner ${
                                detailError.kind === "access_denied"
                                    ? "vn-banner--danger"
                                    : "vn-banner--warn"
                            }`}
                            role="alert"
                        >
                            <div className="vn-banner-content">
                                <strong>
                                    {detailError.kind === "access_denied"
                                        ? "Access Denied"
                                        : "Unable to Load Lead"}
                                    :
                                </strong>{" "}
                                {detailError.message}
                                {detailError.correlationId && (
                                    <div className="vn-meta-code">
                                        CorrelationId: {detailError.correlationId}
                                    </div>
                                )}
                            </div>
                            {detailError.kind !== "access_denied" && (
                                <button
                                    type="button"
                                    className="vn-btn vn-btn--sm"
                                    onClick={handleRefreshLeadVersion}
                                >
                                    Retry
                                </button>
                            )}
                        </div>
                    )}

                    {detailLoading && !leadDetail ? (
                        <p className="vn-queue-status" role="status" aria-live="polite">
                            Loading Lead details and concurrency RowVersion...
                        </p>
                    ) : (
                        leadDetail && (
                            <>
                                <div className="vn-kv-grid">
                                    <div>
                                        <span className="vn-kv-label">Lead Topic</span>
                                        <div className="vn-kv-value">{leadDetail.name}</div>
                                    </div>
                                    <div>
                                        <span className="vn-kv-label">Status</span>
                                        <div className="vn-kv-value">
                                            <span
                                                className={`vn-badge ${
                                                    leadDetail.readiness.isReady
                                                        ? "vn-badge--ok"
                                                        : leadDetail.readiness.isAlreadyQualified
                                                        ? "vn-badge--info"
                                                        : "vn-badge--warn"
                                                }`}
                                            >
                                                {leadDetail.statusLabel}
                                            </span>
                                        </div>
                                    </div>
                                    <div>
                                        <span className="vn-kv-label">Company</span>
                                        <div className="vn-kv-value">
                                            {leadDetail.companyName ?? "—"}
                                        </div>
                                    </div>
                                    <div>
                                        <span className="vn-kv-label">Contact Person</span>
                                        <div className="vn-kv-value">
                                            {[leadDetail.firstName, leadDetail.lastName]
                                                .filter(Boolean)
                                                .join(" ") || "—"}
                                        </div>
                                    </div>
                                    <div>
                                        <span className="vn-kv-label">Email / Phone</span>
                                        <div className="vn-kv-value">
                                            {[leadDetail.email, leadDetail.phone]
                                                .filter(Boolean)
                                                .join(" · ") || "—"}
                                        </div>
                                    </div>
                                    <div>
                                        <span className="vn-kv-label">
                                            RowVersion (Concurrency)
                                        </span>
                                        <div className="vn-kv-value vn-meta-code">
                                            {leadDetail.rowVersion || "Unavailable"}
                                        </div>
                                    </div>
                                </div>

                                {leadDetail.readiness.isAlreadyQualified && !qualifyResult && (
                                    <div className="vn-banner vn-banner--ok" role="status">
                                        <div className="vn-banner-content">
                                            <strong>
                                                This Lead is already Qualified (read-only conversion
                                                record):
                                            </strong>
                                            <div className="vn-meta-code">
                                                AccountId: {resultAccountId || "N/A"} · ContactId:{" "}
                                                {resultContactId || "N/A"} · OpportunityId:{" "}
                                                {resultOpportunityId || "N/A"}
                                                {leadDetail.qualifiedOnUtcLabel
                                                    ? ` · Qualified On: ${leadDetail.qualifiedOnUtcLabel}`
                                                    : ""}
                                            </div>
                                            <div className="vn-row-actions vn-mt-sm">
                                                {resultOpportunityUrl && (
                                                    <a
                                                        href={resultOpportunityUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="vn-link-btn"
                                                    >
                                                        Open Opportunity in CRM
                                                    </a>
                                                )}
                                                {resultAccountUrl && (
                                                    <a
                                                        href={resultAccountUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="vn-link-btn"
                                                    >
                                                        Open Account in CRM
                                                    </a>
                                                )}
                                                {resultContactUrl && (
                                                    <a
                                                        href={resultContactUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="vn-link-btn"
                                                    >
                                                        Open Contact in CRM
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {leadDetail.readiness.isDisqualified && (
                                    <div className="vn-banner vn-banner--danger" role="alert">
                                        <div className="vn-banner-content">
                                            <strong>Disqualified Lead:</strong> Closed/Disqualified
                                            Leads are read-only and cannot be qualified.
                                        </div>
                                    </div>
                                )}

                                {!leadDetail.readiness.isAlreadyQualified &&
                                    !leadDetail.readiness.isDisqualified && (
                                        <>
                                            <div
                                                className={`vn-banner ${
                                                    leadDetail.readiness.isReady
                                                        ? "vn-banner--ok"
                                                        : "vn-banner--warn"
                                                }`}
                                                role="status"
                                            >
                                                <div className="vn-banner-content">
                                                    {leadDetail.readiness.isReady ? (
                                                        <>
                                                            <strong>BR03 Ready:</strong> All
                                                            required Lead readiness fields are
                                                            present. Choose your Opportunity details
                                                            and Customer Selection Path below.
                                                        </>
                                                    ) : (
                                                        <>
                                                            <strong>
                                                                Missing BR03 Readiness Fields (
                                                                {
                                                                    leadDetail.readiness
                                                                        .missingLabels.length
                                                                }
                                                                ):
                                                            </strong>{" "}
                                                            {leadDetail.readiness.missingLabels.join(
                                                                ", "
                                                            )}
                                                            . Update these in the Lead CRM form (or
                                                            submit to verify server EXT10{" "}
                                                            <code>[CRM002]</code> rejection).
                                                        </>
                                                    )}
                                                </div>
                                            </div>

                                            <ul
                                                className="vn-readiness-grid"
                                                aria-label="BR03 readiness checklist"
                                            >
                                                {leadDetail.readiness.checks.map((chk) => (
                                                    <li
                                                        key={chk.key}
                                                        className={`vn-readiness-item ${
                                                            chk.ok
                                                                ? "vn-readiness-item--ok"
                                                                : "vn-readiness-item--miss"
                                                        }`}
                                                    >
                                                        <span className="vn-readiness-flag">
                                                            {chk.ok ? "[OK]" : "[Missing]"}
                                                        </span>
                                                        <div>
                                                            <strong>{chk.label}:</strong>{" "}
                                                            <span>{chk.detail}</span>
                                                        </div>
                                                    </li>
                                                ))}
                                            </ul>
                                        </>
                                    )}
                            </>
                        )
                    )}
                </section>
            )}

            {/* 3. EXT10 RESULT BANNER */}
            {qualifyResult && (
                <section className="vn-card vn-result-card" role="status" aria-live="polite">
                    <h3 className="vn-card-title">
                        {qualifyResult.WasAlreadyQualified
                            ? "Lead Was Already Qualified (Safe Idempotent Readback)"
                            : "Lead Qualified Successfully via EXT10 (vn_QualifyLead)"}
                    </h3>
                    <div className="vn-kv-grid vn-mt-sm">
                        <div>
                            <span className="vn-kv-label">AccountId</span>
                            <div className="vn-kv-value vn-meta-code">
                                {qualifyResult.AccountId || "—"}
                            </div>
                        </div>
                        <div>
                            <span className="vn-kv-label">ContactId</span>
                            <div className="vn-kv-value vn-meta-code">
                                {qualifyResult.ContactId || "—"}
                            </div>
                        </div>
                        <div>
                            <span className="vn-kv-label">OpportunityId</span>
                            <div className="vn-kv-value vn-meta-code">
                                {qualifyResult.OpportunityId || "—"}
                            </div>
                        </div>
                        <div>
                            <span className="vn-kv-label">WasAlreadyQualified</span>
                            <div className="vn-kv-value vn-meta-code">
                                {String(qualifyResult.WasAlreadyQualified)}
                            </div>
                        </div>
                        <div>
                            <span className="vn-kv-label">CorrelationId</span>
                            <div className="vn-kv-value vn-meta-code">
                                {qualifyResult.CorrelationId || "—"}
                            </div>
                        </div>
                    </div>
                    <div className="vn-row-actions vn-mt-md">
                        {resultOpportunityUrl && (
                            <a
                                href={resultOpportunityUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="vn-btn vn-btn--primary vn-link-plain"
                            >
                                Open Opportunity in CRM
                            </a>
                        )}
                        {resultAccountUrl && (
                            <a
                                href={resultAccountUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="vn-link-btn"
                            >
                                Open Account in CRM
                            </a>
                        )}
                        {resultContactUrl && (
                            <a
                                href={resultContactUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="vn-link-btn"
                            >
                                Open Contact in CRM
                            </a>
                        )}
                        <button type="button" className="vn-btn" onClick={onBackToToday}>
                            Return to Today (CA01)
                        </button>
                    </div>
                </section>
            )}

            {/* 4. OPPORTUNITY DETAILS & 3 EXPLICIT CUSTOMER PATHS */}
            {leadDetail && !isClosedOrCompleted && (
                <section className="vn-card" aria-labelledby="vn-qualify-form-heading">
                    <h3 id="vn-qualify-form-heading" className="vn-card-title">
                        3. Opportunity Details &amp; Customer Selection Path (§7.1)
                    </h3>
                    <p className="vn-card-subtitle">
                        Choose one of the 3 explicit customer paths. Contact-without-Account is
                        disallowed and enforced on both client and server.
                    </p>

                    {clientError && (
                        <div className="vn-banner vn-banner--warn vn-mt-sm" role="alert">
                            <div className="vn-banner-content">
                                <strong>Check Input:</strong> {clientError}
                            </div>
                        </div>
                    )}

                    {serverError && (
                        <div
                            className={`vn-banner vn-mt-sm ${
                                serverError.kind === "access_denied"
                                    ? "vn-banner--danger"
                                    : "vn-banner--warn"
                            }`}
                            role="alert"
                        >
                            <div className="vn-banner-content">
                                <strong>
                                    {serverError.kind === "access_denied"
                                        ? "Access Denied"
                                        : serverError.kind === "conflict"
                                        ? "Concurrency Conflict (RowVersion Mismatch)"
                                        : serverError.kind === "validation"
                                        ? "Qualification Rejected"
                                        : "Temporary Failure"}
                                    :
                                </strong>{" "}
                                {serverError.message}
                                {serverError.correlationId && (
                                    <div className="vn-meta-code">
                                        CorrelationId: {serverError.correlationId}
                                    </div>
                                )}
                                <div className="vn-secondary-cell">
                                    Your typed inputs have been preserved.
                                </div>
                            </div>
                            {serverError.kind === "conflict" && (
                                <button
                                    type="button"
                                    className="vn-btn vn-btn--sm"
                                    onClick={handleRefreshLeadVersion}
                                >
                                    Refresh Lead &amp; Version
                                </button>
                            )}
                        </div>
                    )}

                    {/* Server-filtered Account search (outside main qualify form to prevent Enter key conflict) */}
                    {(customerPath === "reuse_account_and_contact" ||
                        customerPath === "reuse_account_create_contact") && (
                        <form
                            className="vn-search-bar vn-mt-md"
                            onSubmit={handleAccountSearchSubmit}
                            aria-label="Filter active Accounts"
                        >
                            <input
                                type="text"
                                className="vn-input"
                                value={accountSearchInput}
                                disabled={submitting}
                                onChange={(e) => setAccountSearchInput(e.target.value)}
                                placeholder="Search Active Accounts by name (server-filtered)..."
                                aria-label="Search Active Accounts by name"
                            />
                            <button
                                type="submit"
                                className="vn-btn vn-btn--sm"
                                disabled={accountsLoading || submitting}
                            >
                                Search
                            </button>
                            {activeAccountSearch && (
                                <button
                                    type="button"
                                    className="vn-btn vn-btn--sm"
                                    disabled={accountsLoading || submitting}
                                    onClick={handleClearAccountSearch}
                                >
                                    Clear
                                </button>
                            )}
                        </form>
                    )}

                    <form
                        className="vn-qualify-form vn-mt-md"
                        onSubmit={(e) => void handleSubmitQualify(e)}
                    >
                        <div className="vn-form-grid">
                            <label className="vn-field">
                                <span className="vn-field-label">Opportunity Name *</span>
                                <input
                                    type="text"
                                    className="vn-input"
                                    value={opportunityName}
                                    maxLength={200}
                                    disabled={submitting}
                                    onChange={(e) => {
                                        setOpportunityName(e.target.value);
                                        setClientError(null);
                                    }}
                                    placeholder="e.g., Enterprise Telemetry Expansion"
                                    required
                                />
                            </label>

                            <label className="vn-field">
                                <span className="vn-field-label">
                                    Expected Close Date (UTC Date Only, &gt;= {utcTodayYmd}) *
                                </span>
                                <input
                                    type="date"
                                    className="vn-input"
                                    value={expectedCloseDateYmd}
                                    min={utcTodayYmd}
                                    disabled={submitting}
                                    onChange={(e) => {
                                        setExpectedCloseDateYmd(e.target.value);
                                        setClientError(null);
                                    }}
                                    required
                                />
                            </label>
                        </div>

                        <fieldset className="vn-path-fieldset" disabled={submitting}>
                            <legend className="vn-field-label">Customer Selection Path *</legend>

                            {/* PATH 1 */}
                            <div
                                className={`vn-path-card ${
                                    customerPath === "reuse_account_and_contact"
                                        ? "vn-path-card--selected"
                                        : ""
                                }`}
                            >
                                <label className="vn-radio-label">
                                    <input
                                        type="radio"
                                        name="customerPath"
                                        checked={customerPath === "reuse_account_and_contact"}
                                        onChange={() => {
                                            setCustomerPath("reuse_account_and_contact");
                                            setClientError(null);
                                        }}
                                    />
                                    <span>
                                        <strong>
                                            Path 1: Reuse existing active Account + matching active
                                            Contact
                                        </strong>
                                        <span className="vn-path-desc">
                                            Sends ExistingAccountId and ExistingContactId without
                                            modifying either record.
                                        </span>
                                    </span>
                                </label>

                                {customerPath === "reuse_account_and_contact" && (
                                    <div className="vn-path-body">
                                        {accountsError && (
                                            <div className="vn-banner vn-banner--warn" role="alert">
                                                <div className="vn-banner-content">
                                                    {accountsError.message}
                                                </div>
                                                <button
                                                    type="button"
                                                    className="vn-btn vn-btn--sm"
                                                    onClick={() =>
                                                        void loadAccounts(activeAccountSearch)
                                                    }
                                                >
                                                    Retry
                                                </button>
                                            </div>
                                        )}

                                        <div className="vn-picker-row">
                                            <label className="vn-field vn-picker-field">
                                                <span className="vn-field-label">
                                                    Existing Active Account *
                                                </span>
                                                <select
                                                    className="vn-input"
                                                    value={selectedAccountId}
                                                    disabled={accountsLoading}
                                                    onChange={(e) => {
                                                        setSelectedAccountId(e.target.value);
                                                        setClientError(null);
                                                    }}
                                                >
                                                    <option value="">
                                                        {accountsLoading
                                                            ? "-- Loading Active Accounts... --"
                                                            : accounts.length === 0
                                                            ? "No authorized matching records"
                                                            : "-- Select Active Account --"}
                                                    </option>
                                                    {accounts.map((acc) => (
                                                        <option key={acc.id} value={acc.id}>
                                                            {acc.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {accountsNextToken && (
                                                <button
                                                    type="button"
                                                    className="vn-btn vn-btn--sm"
                                                    disabled={accountsLoadingMore}
                                                    onClick={() =>
                                                        void loadAccounts(
                                                            activeAccountSearch,
                                                            accountsNextToken
                                                        )
                                                    }
                                                >
                                                    {accountsLoadingMore
                                                        ? "Loading..."
                                                        : "Load More Accounts"}
                                                </button>
                                            )}
                                        </div>

                                        {contactsError && (
                                            <div className="vn-banner vn-banner--warn" role="alert">
                                                <div className="vn-banner-content">
                                                    {contactsError.message}
                                                </div>
                                                <button
                                                    type="button"
                                                    className="vn-btn vn-btn--sm"
                                                    onClick={() =>
                                                        void loadContactsForAccount(
                                                            selectedAccountId
                                                        )
                                                    }
                                                >
                                                    Retry
                                                </button>
                                            </div>
                                        )}

                                        <div className="vn-picker-row">
                                            <label className="vn-field vn-picker-field">
                                                <span className="vn-field-label">
                                                    Matching Active Contact (under selected Account)
                                                    *
                                                </span>
                                                <select
                                                    className="vn-input"
                                                    value={selectedContactId}
                                                    disabled={
                                                        !selectedAccountId ||
                                                        contactsLoading ||
                                                        contacts.length === 0
                                                    }
                                                    onChange={(e) => {
                                                        setSelectedContactId(e.target.value);
                                                        setClientError(null);
                                                    }}
                                                >
                                                    <option value="">
                                                        {!selectedAccountId
                                                            ? "-- Select an Account first --"
                                                            : contactsLoading
                                                            ? "-- Loading matching Contacts... --"
                                                            : contacts.length === 0
                                                            ? "No authorized matching records"
                                                            : "-- Select Matching Active Contact --"}
                                                    </option>
                                                    {contacts.map((con) => (
                                                        <option key={con.id} value={con.id}>
                                                            {con.fullName}
                                                            {con.email
                                                                ? ` (${con.email})`
                                                                : con.phone
                                                                ? ` (${con.phone})`
                                                                : ""}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {contactsNextToken && (
                                                <button
                                                    type="button"
                                                    className="vn-btn vn-btn--sm"
                                                    disabled={contactsLoadingMore}
                                                    onClick={() =>
                                                        void loadContactsForAccount(
                                                            selectedAccountId,
                                                            contactsNextToken
                                                        )
                                                    }
                                                >
                                                    {contactsLoadingMore
                                                        ? "Loading..."
                                                        : "Load More Contacts"}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* PATH 2 */}
                            <div
                                className={`vn-path-card ${
                                    customerPath === "reuse_account_create_contact"
                                        ? "vn-path-card--selected"
                                        : ""
                                }`}
                            >
                                <label className="vn-radio-label">
                                    <input
                                        type="radio"
                                        name="customerPath"
                                        checked={customerPath === "reuse_account_create_contact"}
                                        onChange={() => {
                                            setCustomerPath("reuse_account_create_contact");
                                            setClientError(null);
                                        }}
                                    />
                                    <span>
                                        <strong>
                                            Path 2: Reuse existing active Account + create new
                                            Contact
                                        </strong>
                                        <span className="vn-path-desc">
                                            Sends ExistingAccountId only; EXT10 creates one new
                                            Contact under that Account atomically.
                                        </span>
                                    </span>
                                </label>

                                {customerPath === "reuse_account_create_contact" && (
                                    <div className="vn-path-body">
                                        <div className="vn-picker-row">
                                            <label className="vn-field vn-picker-field">
                                                <span className="vn-field-label">
                                                    Existing Active Account *
                                                </span>
                                                <select
                                                    className="vn-input"
                                                    value={selectedAccountId}
                                                    disabled={accountsLoading}
                                                    onChange={(e) => {
                                                        setSelectedAccountId(e.target.value);
                                                        setClientError(null);
                                                    }}
                                                >
                                                    <option value="">
                                                        {accountsLoading
                                                            ? "-- Loading Active Accounts... --"
                                                            : accounts.length === 0
                                                            ? "No authorized matching records"
                                                            : "-- Select Active Account --"}
                                                    </option>
                                                    {accounts.map((acc) => (
                                                        <option key={acc.id} value={acc.id}>
                                                            {acc.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </label>
                                            {accountsNextToken && (
                                                <button
                                                    type="button"
                                                    className="vn-btn vn-btn--sm"
                                                    disabled={accountsLoadingMore}
                                                    onClick={() =>
                                                        void loadAccounts(
                                                            activeAccountSearch,
                                                            accountsNextToken
                                                        )
                                                    }
                                                >
                                                    {accountsLoadingMore
                                                        ? "Loading..."
                                                        : "Load More Accounts"}
                                                </button>
                                            )}
                                        </div>

                                        <label className="vn-checkbox-label">
                                            <input
                                                type="checkbox"
                                                checked={confirmCreateContact}
                                                onChange={(e) => {
                                                    setConfirmCreateContact(e.target.checked);
                                                    setClientError(null);
                                                }}
                                            />
                                            <span>
                                                Confirm creating a new Contact under the selected
                                                Account from this Lead&apos;s details.
                                            </span>
                                        </label>
                                    </div>
                                )}
                            </div>

                            {/* PATH 3 */}
                            <div
                                className={`vn-path-card ${
                                    customerPath === "create_account_and_contact"
                                        ? "vn-path-card--selected"
                                        : ""
                                }`}
                            >
                                <label className="vn-radio-label">
                                    <input
                                        type="radio"
                                        name="customerPath"
                                        checked={customerPath === "create_account_and_contact"}
                                        onChange={() => {
                                            setCustomerPath("create_account_and_contact");
                                            setClientError(null);
                                        }}
                                    />
                                    <span>
                                        <strong>
                                            Path 3: Create both new Account and new Contact from
                                            Lead
                                        </strong>
                                        <span className="vn-path-desc">
                                            Omits ExistingAccountId and ExistingContactId; EXT10
                                            creates both customer records atomically.
                                        </span>
                                    </span>
                                </label>

                                {customerPath === "create_account_and_contact" && (
                                    <div className="vn-path-body">
                                        <label className="vn-checkbox-label">
                                            <input
                                                type="checkbox"
                                                checked={confirmCreateBoth}
                                                onChange={(e) => {
                                                    setConfirmCreateBoth(e.target.checked);
                                                    setClientError(null);
                                                }}
                                            />
                                            <span>
                                                Confirm creating a new Account (
                                                <strong>
                                                    {leadDetail.companyName ?? "from Lead"}
                                                </strong>
                                                ) and new Contact atomically from this Lead.
                                            </span>
                                        </label>
                                    </div>
                                )}
                            </div>
                        </fieldset>

                        <div className="vn-actions-row">
                            <button
                                type="submit"
                                className="vn-btn vn-btn--primary"
                                disabled={submitting}
                            >
                                {submitting
                                    ? "Qualifying via EXT10..."
                                    : "Qualify Lead (EXT10)"}
                            </button>
                            <button
                                type="button"
                                className="vn-btn"
                                disabled={submitting}
                                onClick={onBackToToday}
                            >
                                Cancel
                            </button>
                        </div>
                    </form>
                </section>
            )}
        </div>
    );
}
