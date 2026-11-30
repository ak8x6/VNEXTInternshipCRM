/*!
 * Bound Dataverse Custom API contract for EXT10 (`vn_QualifyLead`) on `vn_lead`.
 * Generated from live Dataverse CSDL (`$metadata`) & unpacked `solutions/VNEXTInternshipCRM/customapis/vn_QualifyLead/`.
 */

export interface Vn_QualifyLeadRequest {
  /** Bound Lead primary key (`vn_leadid`). */
  id: string;
  /** Target Opportunity display name (required). */
  OpportunityName: string;
  /** Initial Expected Close Date (`>= UTC Today`, ISO-8601 UTC `YYYY-MM-DDT00:00:00Z`, required). */
  ExpectedCloseDate: string;
  /** Optimistic concurrency RowVersion/ETag of the Lead (optional string). */
  ExpectedRowVersion?: string;
  /** Optional existing active Account GUID to reuse. */
  ExistingAccountId?: string;
  /** Optional existing active matching Contact GUID to reuse (requires ExistingAccountId). */
  ExistingContactId?: string;
}

export interface Vn_QualifyLeadResponse {
  /** Resolved or created Account GUID. */
  AccountId: string;
  /** Resolved or created Contact GUID. */
  ContactId: string;
  /** Created or existing originating Opportunity GUID. */
  OpportunityId: string;
  /** True if safe already-qualified readback occurred. */
  WasAlreadyQualified: boolean;
  /** Server execution correlation identifier. */
  CorrelationId: string;
}
