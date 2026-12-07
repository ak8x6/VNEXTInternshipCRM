using System;
using System.Collections.Generic;
using System.ServiceModel;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using VNEXT.CRM.Plugins.Core;
using VNEXT.CRM.Plugins.Domain;
using VNEXT.CRM.Plugins.Services;

namespace VNEXT.CRM.Plugins.Apis
{
    public sealed class ManageDealApprovalApiPlugin : IPlugin
    {
        private const string OperationSubmit = "Submit";
        private const string OperationRecordDecision = "RecordDecision";
        private const string OperationCancel = "Cancel";

        private const string OutcomeApprove = "Approve";
        private const string OutcomeReject = "Reject";

        private const int LineQueryPageSize = 5000;
        private const int MaxApprovalNameLength = 200;
        private const int MaxResponseCommentsLength = 2000;

        private static readonly string[] OpportunityColumns =
        {
            CrmSchema.Opportunity.Name,
            CrmSchema.Opportunity.StateCode,
            CrmSchema.Opportunity.StatusCode,
            CrmSchema.Opportunity.Stage,
            CrmSchema.Opportunity.CommandSequence,
            CrmSchema.Opportunity.Total,
            CrmSchema.Opportunity.MaxDiscount,
            CrmSchema.Opportunity.CurrentApproval,
            CrmSchema.Opportunity.OwnerId,
            CrmSchema.Opportunity.TransactionCurrencyId
        };

        private static readonly string[] ApprovalRequestColumns =
        {
            CrmSchema.ApprovalRequest.Opportunity,
            CrmSchema.ApprovalRequest.DealOwner,
            CrmSchema.ApprovalRequest.Approver,
            CrmSchema.ApprovalRequest.Total,
            CrmSchema.ApprovalRequest.MaxDiscount,
            CrmSchema.ApprovalRequest.SubmittedOn,
            CrmSchema.ApprovalRequest.Result,
            CrmSchema.ApprovalRequest.Responder,
            CrmSchema.ApprovalRequest.RespondedOn,
            CrmSchema.ApprovalRequest.ResponseComments,
            CrmSchema.ApprovalRequest.OwnerId
        };

        public void Execute(IServiceProvider serviceProvider)
        {
            if (serviceProvider == null)
            {
                CrmError.Throw(CrmError.CRM008, "Plugin service provider is unavailable.", Guid.Empty);
            }

            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var tracing = (ITracingService)serviceProvider.GetService(typeof(ITracingService));

            if (context == null || factory == null)
            {
                CrmError.Throw(CrmError.CRM008, "Plugin execution context or service factory is unavailable.", Guid.Empty);
            }

            ConcurrencyService.EnsureSynchronousTransaction(context);

            var correlationId = context.CorrelationId;
            if (tracing != null)
            {
                tracing.Trace("EXT13 ManageDealApprovalApiPlugin started. CorrelationId={0:D}", correlationId);
            }

            var targetRef = context.InputParameters != null && context.InputParameters.Contains(CrmSchema.Apis.Params.Target)
                ? context.InputParameters[CrmSchema.Apis.Params.Target] as EntityReference
                : null;

            if (targetRef == null
                || !string.Equals(targetRef.LogicalName, CrmSchema.Entities.Opportunity, StringComparison.OrdinalIgnoreCase)
                || targetRef.Id == Guid.Empty)
            {
                CrmError.Throw(CrmError.CRM013, "A valid Opportunity Target reference is required for vn_ManageDealApproval.", correlationId);
            }

            var oppId = targetRef.Id;
            var rawOperation = GetOptionalStringInput(context, CrmSchema.Apis.Params.Operation);
            var operation = rawOperation != null ? rawOperation.Trim() : string.Empty;
            if (!string.Equals(operation, OperationSubmit, StringComparison.Ordinal)
                && !string.Equals(operation, OperationRecordDecision, StringComparison.Ordinal)
                && !string.Equals(operation, OperationCancel, StringComparison.Ordinal))
            {
                CrmError.Throw(CrmError.CRM013, "Operation must be Submit, RecordDecision, or Cancel.", correlationId);
            }

            var rawRowVersion = GetOptionalStringInput(context, CrmSchema.Apis.Params.ExpectedRowVersion);
            var requestId = GetOptionalGuidInput(context, CrmSchema.Apis.Params.RequestId, CrmError.CRM013, correlationId);
            var responderEntraId = GetOptionalStringInput(context, CrmSchema.Apis.Params.ResponderEntraId);
            var outcome = GetOptionalStringInput(context, CrmSchema.Apis.Params.Outcome);
            var comments = GetOptionalStringInput(context, CrmSchema.Apis.Params.Comments);

            var initiatingUserId = AuthorizationService.RequireInitiatingUserId(context);
            var callerService = AuthorizationService.CreateCallerService(factory, context);
            var config = CrmPolicyConfigLoader.Load(callerService, correlationId);
            var utcNow = UtcClock.EnsureUtc(DateTime.UtcNow);

            // Pre-validate Scoped Internal Writer BEFORE any mutation
            var writerService = AuthorizationService.CreateInternalWriterService(factory, config, correlationId);

            if (string.Equals(operation, OperationSubmit, StringComparison.Ordinal))
            {
                ExecuteSubmit(
                    context,
                    callerService,
                    writerService,
                    oppId,
                    initiatingUserId,
                    rawRowVersion,
                    requestId,
                    responderEntraId,
                    outcome,
                    config,
                    utcNow,
                    correlationId);
            }
            else if (string.Equals(operation, OperationRecordDecision, StringComparison.Ordinal))
            {
                ExecuteRecordDecision(
                    context,
                    callerService,
                    writerService,
                    oppId,
                    initiatingUserId,
                    requestId,
                    responderEntraId,
                    outcome,
                    comments,
                    config,
                    utcNow,
                    correlationId);
            }
            else
            {
                ExecuteCancel(
                    context,
                    callerService,
                    writerService,
                    oppId,
                    initiatingUserId,
                    rawRowVersion,
                    requestId,
                    responderEntraId,
                    outcome,
                    config,
                    correlationId);
            }
        }

        private static void ExecuteSubmit(
            IPluginExecutionContext context,
            IOrganizationService callerService,
            IOrganizationService writerService,
            Guid oppId,
            Guid initiatingUserId,
            string rawRowVersion,
            Guid? requestId,
            string responderEntraId,
            string outcome,
            CrmPolicyConfig config,
            DateTime utcNow,
            Guid correlationId)
        {
            if (IsConfiguredAutomationWorker(initiatingUserId, config))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Automation Worker is not permitted to submit deal approval requests.",
                    correlationId);
            }

            if (requestId.HasValue
                || !string.IsNullOrWhiteSpace(responderEntraId)
                || !string.IsNullOrWhiteSpace(outcome))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "RequestId, ResponderEntraId, and Outcome are not permitted for Submit.",
                    correlationId);
            }

            var normalizedRowVersion = ConcurrencyService.NormalizeRowVersion(rawRowVersion, correlationId);

            Entity opp = RetrieveOpportunityAsCaller(callerService, oppId, correlationId);

            AuthorizationService.EnsureAccessRights(
                callerService,
                initiatingUserId,
                new EntityReference(CrmSchema.Entities.Opportunity, oppId),
                AccessRights.ReadAccess | AccessRights.WriteAccess,
                CrmError.CRM013,
                "Caller lacks Write permission on this Opportunity to submit an approval request.",
                correlationId);

            EnsureOpportunityOpenInProposeOrClose(opp, correlationId);

            if (!string.IsNullOrWhiteSpace(opp.RowVersion)
                && !string.Equals(opp.RowVersion, normalizedRowVersion, StringComparison.Ordinal))
            {
                CrmError.Throw(
                    CrmError.CRM021,
                    "Opportunity was modified by another operation. Refresh the record and retry.",
                    correlationId);
            }

            var totals = QueryActiveLines(callerService, oppId, correlationId);
            EnsureStoredTotalsMatchActiveLines(opp, totals, correlationId);

            if (!DomainPricing.RequiresApproval(totals.Total, totals.MaxDiscount, config))
            {
                CrmError.Throw(
                    CrmError.CRM022,
                    "Approval is not required because this Opportunity does not meet the configured amount or discount threshold.",
                    correlationId);
            }

            // Verify existing vn_currentapproval state (One Pending & R-02 unchanged Rejected block)
            var currentApprovalRef = opp.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.CurrentApproval);
            if (currentApprovalRef != null && currentApprovalRef.Id != Guid.Empty)
            {
                var existingReq = RetrieveApprovalRequestAsWriter(writerService, currentApprovalRef.Id, correlationId);
                var existingResult = GetOptionSetInt(existingReq, CrmSchema.ApprovalRequest.Result);
                if (existingResult == CrmSchema.ApprovalRequest.ResultValues.Pending)
                {
                    CrmError.Throw(
                        CrmError.CRM012,
                        "An active Pending approval request already exists for this Opportunity.",
                        correlationId);
                }

                if (existingResult == CrmSchema.ApprovalRequest.ResultValues.Approved)
                {
                    CrmError.Throw(
                        CrmError.CRM012,
                        "This Opportunity already has a current Approved request matching its saved lines.",
                        correlationId);
                }

                if (existingResult == CrmSchema.ApprovalRequest.ResultValues.Rejected)
                {
                    CrmError.Throw(
                        CrmError.CRM012,
                        "The current approval request was Rejected and cannot be resubmitted unchanged. Modify Opportunity lines via vn_EditOpportunityLine first to clear the rejected request pointer.",
                        correlationId);
                }

                CrmError.Throw(
                    CrmError.CRM012,
                    "Opportunity already points to an active approval request record that must be cleared before submitting again.",
                    correlationId);
            }

            // R-01: Server-side native Manager resolution from saved Opportunity.ownerid (systemuser.parentsystemuserid)
            var dealOwnerRef = opp.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.OwnerId);
            if (dealOwnerRef == null
                || dealOwnerRef.Id == Guid.Empty
                || !string.Equals(dealOwnerRef.LogicalName, CrmSchema.Entities.SystemUser, StringComparison.OrdinalIgnoreCase))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Opportunity must be owned by an enabled System User to resolve native Manager approval routing.",
                    correlationId);
            }

            var dealOwnerUser = AuthorizationService.RetrieveEnabledUser(writerService, dealOwnerRef.Id, correlationId);
            var dealOwnerBu = dealOwnerUser.GetAttributeValue<EntityReference>(CrmSchema.Platform.BusinessUnitId);
            var managerRef = dealOwnerUser.GetAttributeValue<EntityReference>(CrmSchema.Platform.ParentSystemUserId);

            if (dealOwnerBu == null || dealOwnerBu.Id == Guid.Empty)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Deal owner business unit could not be verified for approval routing.",
                    correlationId);
            }

            if (managerRef == null || managerRef.Id == Guid.Empty)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Deal owner does not have a configured native Manager (systemuser.parentsystemuserid) for approval routing.",
                    correlationId);
            }

            if (managerRef.Id == dealOwnerRef.Id)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Deal owner cannot be resolved as their own approval Manager.",
                    correlationId);
            }

            ValidateEligibleManagerForOpportunity(
                writerService,
                managerRef.Id,
                dealOwnerRef.Id,
                dealOwnerBu.Id,
                oppId,
                correlationId);

            // EXT02 first synchronous parent coordination latch
            var currentCommandSequence = opp.GetAttributeValue<int?>(CrmSchema.Opportunity.CommandSequence) ?? 0;
            ConcurrencyService.BumpOpportunityCommandSequence(
                callerService,
                oppId,
                normalizedRowVersion,
                currentCommandSequence,
                correlationId);

            // Atomic scoped internal writer mutations: create fresh Pending Request + set owner + link vn_currentapproval
            var newRequestId = Guid.NewGuid();
            var oppName = opp.GetAttributeValue<string>(CrmSchema.Opportunity.Name);
            var requestName = BuildApprovalRequestName(oppName, newRequestId);

            var requestEntity = new Entity(CrmSchema.Entities.ApprovalRequest, newRequestId);
            requestEntity[CrmSchema.ApprovalRequest.Name] = requestName;
            requestEntity[CrmSchema.ApprovalRequest.Opportunity] = new EntityReference(CrmSchema.Entities.Opportunity, oppId);
            requestEntity[CrmSchema.ApprovalRequest.DealOwner] = new EntityReference(CrmSchema.Entities.SystemUser, dealOwnerRef.Id);
            requestEntity[CrmSchema.ApprovalRequest.Approver] = new EntityReference(CrmSchema.Entities.SystemUser, managerRef.Id);
            requestEntity[CrmSchema.ApprovalRequest.Total] = new Money(totals.Total);
            requestEntity[CrmSchema.ApprovalRequest.MaxDiscount] = totals.MaxDiscount;
            requestEntity[CrmSchema.ApprovalRequest.SubmittedOn] = utcNow;
            requestEntity[CrmSchema.ApprovalRequest.Result] = new OptionSetValue(CrmSchema.ApprovalRequest.ResultValues.Pending);
            requestEntity[CrmSchema.ApprovalRequest.TransactionCurrencyId] = new EntityReference(
                CrmSchema.Entities.TransactionCurrency,
                config.BaseCurrencyId);

            var createdRequestId = writerService.Create(requestEntity);

            // Transfer Request ownership to the actual saved deal owner (DM09 & §6.2)
            var ownerPatch = new Entity(CrmSchema.Entities.ApprovalRequest, createdRequestId);
            ownerPatch[CrmSchema.ApprovalRequest.OwnerId] = new EntityReference(CrmSchema.Entities.SystemUser, dealOwnerRef.Id);
            writerService.Update(ownerPatch);

            // Set Opportunity.vn_currentapproval atomically in the same transaction
            var oppPointerPatch = new Entity(CrmSchema.Entities.Opportunity, oppId);
            oppPointerPatch[CrmSchema.Opportunity.CurrentApproval] = new EntityReference(CrmSchema.Entities.ApprovalRequest, createdRequestId);
            writerService.Update(oppPointerPatch);

            SetOutputs(
                context,
                createdRequestId,
                CrmSchema.ApprovalRequest.ResultValues.Pending,
                accepted: true,
                reason: "Approval request submitted and pending manager decision.",
                correlationId: correlationId);
        }

        private static void ExecuteRecordDecision(
            IPluginExecutionContext context,
            IOrganizationService callerService,
            IOrganizationService writerService,
            Guid oppId,
            Guid initiatingUserId,
            Guid? requestId,
            string responderEntraId,
            string outcome,
            string comments,
            CrmPolicyConfig config,
            DateTime utcNow,
            Guid correlationId)
        {
            // Strict SR03 Automation Worker boundary (fail closed if unconfigured, disabled, or mismatched)
            if (!IsConfiguredAutomationWorker(initiatingUserId, config))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "RecordDecision may only be invoked by the configured approved Automation Worker.",
                    correlationId);
            }

            AuthorizationService.RetrieveEnabledUser(writerService, initiatingUserId, correlationId);

            if (!requestId.HasValue || requestId.Value == Guid.Empty)
            {
                CrmError.Throw(CrmError.CRM013, "A valid RequestId is required for RecordDecision.", correlationId);
            }

            var trimmedOutcome = outcome != null ? outcome.Trim() : string.Empty;
            bool isApprove = string.Equals(trimmedOutcome, OutcomeApprove, StringComparison.Ordinal);
            bool isReject = string.Equals(trimmedOutcome, OutcomeReject, StringComparison.Ordinal);
            if (!isApprove && !isReject)
            {
                CrmError.Throw(CrmError.CRM013, "Outcome must be exact 'Approve' or 'Reject'.", correlationId);
            }

            var trimmedComments = comments != null ? comments.Trim() : string.Empty;
            if (isReject && string.IsNullOrWhiteSpace(trimmedComments))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Nonblank comments are required when recording a Reject decision.",
                    correlationId);
            }

            if (trimmedComments.Length > MaxResponseCommentsLength)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    string.Format("Response comments cannot exceed {0} characters.", MaxResponseCommentsLength),
                    correlationId);
            }

            Guid responderAadGuid = Guid.Empty;
            if (string.IsNullOrWhiteSpace(responderEntraId)
                || !Guid.TryParse(responderEntraId.Trim(), out responderAadGuid)
                || responderAadGuid == Guid.Empty)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "A valid ResponderEntraId GUID is required for RecordDecision.",
                    correlationId);
            }

            // Retrieve fresh Opportunity & RowVersion server-side (§7.0 & §7.4)
            Entity opp;
            try
            {
                opp = writerService.Retrieve(CrmSchema.Entities.Opportunity, oppId, new ColumnSet(OpportunityColumns));
            }
            catch (FaultException<OrganizationServiceFault>)
            {
                CrmError.Throw(CrmError.CRM013, "Target Opportunity could not be retrieved for decision recording.", correlationId);
                return;
            }

            if (opp == null)
            {
                CrmError.Throw(CrmError.CRM013, "Target Opportunity was not found.", correlationId);
            }

            EnsureOpportunityOpenInProposeOrClose(opp, correlationId);

            var currentApprovalRef = opp.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.CurrentApproval);
            if (currentApprovalRef == null || currentApprovalRef.Id != requestId.Value)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Supplied RequestId does not match the Opportunity's current approval request.",
                    correlationId);
            }

            var request = RetrieveApprovalRequestAsWriter(writerService, requestId.Value, correlationId);
            var reqOppRef = request.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Opportunity);
            if (reqOppRef == null || reqOppRef.Id != oppId)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Approval Request does not belong to the bound Opportunity.",
                    correlationId);
            }

            var reqResult = GetOptionSetInt(request, CrmSchema.ApprovalRequest.Result);
            if (reqResult != CrmSchema.ApprovalRequest.ResultValues.Pending)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Approval Request is no longer Pending and cannot accept a late or conflicting decision.",
                    correlationId);
            }

            // Verify immutable snapshots match live Opportunity & active Lines
            var totals = QueryActiveLines(callerService, oppId, correlationId);
            EnsureStoredTotalsMatchActiveLines(opp, totals, correlationId);

            if (!DomainPricing.RequiresApproval(totals.Total, totals.MaxDiscount, config))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Opportunity no longer meets approval threshold conditions for this Pending Request.",
                    correlationId);
            }

            var oppOwnerRef = opp.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.OwnerId);
            var reqDealOwnerRef = request.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.DealOwner);
            var reqApproverRef = request.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Approver);
            var reqTotal = request.GetAttributeValue<Money>(CrmSchema.ApprovalRequest.Total);
            var reqMaxDiscount = request.GetAttributeValue<decimal?>(CrmSchema.ApprovalRequest.MaxDiscount);

            if (oppOwnerRef == null
                || oppOwnerRef.Id == Guid.Empty
                || reqDealOwnerRef == null
                || reqDealOwnerRef.Id != oppOwnerRef.Id
                || reqApproverRef == null
                || reqApproverRef.Id == Guid.Empty
                || reqTotal == null
                || reqTotal.Value != totals.Total
                || !reqMaxDiscount.HasValue
                || reqMaxDiscount.Value != totals.MaxDiscount)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Approval Request immutable snapshots do not match the current Opportunity state.",
                    correlationId);
            }

            // Independently resolve ResponderEntraId -> Dataverse SystemUser and validate against immutable vn_approver
            var responderUser = AuthorizationService.RetrieveEnabledUserByEntraId(writerService, responderAadGuid, correlationId);
            if (responderUser.Id != reqApproverRef.Id)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Responding Entra user does not match the server-resolved Approver on this Request.",
                    correlationId);
            }

            if (responderUser.Id == initiatingUserId)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Automation Worker cannot act as the human Manager responder.",
                    correlationId);
            }

            var dealOwnerUser = AuthorizationService.RetrieveEnabledUser(writerService, reqDealOwnerRef.Id, correlationId);
            var dealOwnerBu = dealOwnerUser.GetAttributeValue<EntityReference>(CrmSchema.Platform.BusinessUnitId);
            if (dealOwnerBu == null || dealOwnerBu.Id == Guid.Empty)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Deal owner business unit could not be verified.",
                    correlationId);
            }

            ValidateEligibleManagerForOpportunity(
                writerService,
                responderUser.Id,
                reqDealOwnerRef.Id,
                dealOwnerBu.Id,
                oppId,
                correlationId);

            // EXT02 first synchronous parent coordination latch using server-side fresh RowVersion via writerService
            // (Automation Worker has Opportunity Read only — NO business Opportunity Write)
            var currentCommandSequence = opp.GetAttributeValue<int?>(CrmSchema.Opportunity.CommandSequence) ?? 0;
            ConcurrencyService.BumpOpportunityCommandSequence(
                writerService,
                oppId,
                opp.RowVersion,
                currentCommandSequence,
                correlationId);

            // Persist immutable decision on Approval Request via scoped internal writer;
            // keep Opportunity.vn_currentapproval pointing to this Approved or Rejected Request (R-02).
            var persistedResult = isApprove
                ? CrmSchema.ApprovalRequest.ResultValues.Approved
                : CrmSchema.ApprovalRequest.ResultValues.Rejected;

            var reqPatch = new Entity(CrmSchema.Entities.ApprovalRequest, requestId.Value);
            reqPatch[CrmSchema.ApprovalRequest.Result] = new OptionSetValue(persistedResult);
            reqPatch[CrmSchema.ApprovalRequest.Responder] = new EntityReference(CrmSchema.Entities.SystemUser, responderUser.Id);
            reqPatch[CrmSchema.ApprovalRequest.RespondedOn] = utcNow;
            if (!string.IsNullOrEmpty(trimmedComments))
            {
                reqPatch[CrmSchema.ApprovalRequest.ResponseComments] = trimmedComments;
            }
            writerService.Update(reqPatch);

            SetOutputs(
                context,
                requestId.Value,
                persistedResult,
                accepted: true,
                reason: isApprove
                    ? "Approval decision recorded as Approved."
                    : "Approval decision recorded as Rejected.",
                correlationId: correlationId);
        }

        private static void ExecuteCancel(
            IPluginExecutionContext context,
            IOrganizationService callerService,
            IOrganizationService writerService,
            Guid oppId,
            Guid initiatingUserId,
            string rawRowVersion,
            Guid? requestId,
            string responderEntraId,
            string outcome,
            CrmPolicyConfig config,
            Guid correlationId)
        {
            if (IsConfiguredAutomationWorker(initiatingUserId, config))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Automation Worker is not permitted to cancel approval requests.",
                    correlationId);
            }

            if (!string.IsNullOrWhiteSpace(responderEntraId) || !string.IsNullOrWhiteSpace(outcome))
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "ResponderEntraId and Outcome are not permitted for Cancel.",
                    correlationId);
            }

            // Strict Sales Administrator role verification (§7.4 & §7.5)
            bool isSalesAdmin;
            try
            {
                isSalesAdmin = AuthorizationService.UserHasRole(writerService, initiatingUserId, CrmSchema.Roles.SalesAdministrator);
            }
            catch (FaultException<OrganizationServiceFault>)
            {
                CrmError.Throw(CrmError.CRM013, "Unable to verify Sales Administrator role for approval cancellation.", correlationId);
                return;
            }

            if (!isSalesAdmin)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Only a Sales Administrator may cancel a current Pending approval request.",
                    correlationId);
            }

            var normalizedRowVersion = ConcurrencyService.NormalizeRowVersion(rawRowVersion, correlationId);

            if (!requestId.HasValue || requestId.Value == Guid.Empty)
            {
                CrmError.Throw(CrmError.CRM013, "A valid RequestId is required to cancel a Pending approval request.", correlationId);
            }

            var opp = RetrieveOpportunityAsCaller(callerService, oppId, correlationId);

            AuthorizationService.EnsureAccessRights(
                callerService,
                initiatingUserId,
                new EntityReference(CrmSchema.Entities.Opportunity, oppId),
                AccessRights.ReadAccess,
                CrmError.CRM013,
                "Caller lacks required access to this Opportunity.",
                correlationId);

            var stateCode = GetOptionSetInt(opp, CrmSchema.Opportunity.StateCode) ?? -1;
            var statusCode = GetOptionSetInt(opp, CrmSchema.Opportunity.StatusCode) ?? -1;
            if (stateCode != CrmSchema.Opportunity.State.Active || statusCode != CrmSchema.Opportunity.Status.Open)
            {
                CrmError.Throw(
                    CrmError.CRM006,
                    "Closed Opportunities are immutable and their approval history cannot be modified.",
                    correlationId);
            }

            if (!string.IsNullOrWhiteSpace(opp.RowVersion)
                && !string.Equals(opp.RowVersion, normalizedRowVersion, StringComparison.Ordinal))
            {
                CrmError.Throw(
                    CrmError.CRM021,
                    "Opportunity was modified by another operation. Refresh the record and retry.",
                    correlationId);
            }

            var currentApprovalRef = opp.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.CurrentApproval);
            if (currentApprovalRef == null || currentApprovalRef.Id != requestId.Value)
            {
                CrmError.Throw(
                    CrmError.CRM012,
                    "Supplied RequestId does not match the Opportunity's current approval request.",
                    correlationId);
            }

            var request = RetrieveApprovalRequestAsWriter(writerService, requestId.Value, correlationId);
            var reqOppRef = request.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Opportunity);
            if (reqOppRef == null || reqOppRef.Id != oppId)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Approval Request does not belong to the bound Opportunity.",
                    correlationId);
            }

            var reqResult = GetOptionSetInt(request, CrmSchema.ApprovalRequest.Result);
            if (reqResult != CrmSchema.ApprovalRequest.ResultValues.Pending)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Only a current Pending approval request may be cancelled; Approved, Rejected, Superseded, and Cancelled history is immutable.",
                    correlationId);
            }

            // EXT02 first synchronous parent coordination latch
            var currentCommandSequence = opp.GetAttributeValue<int?>(CrmSchema.Opportunity.CommandSequence) ?? 0;
            ConcurrencyService.BumpOpportunityCommandSequence(
                callerService,
                oppId,
                normalizedRowVersion,
                currentCommandSequence,
                correlationId);

            // Mark Cancelled (100000005) and clear vn_currentapproval atomically
            var reqPatch = new Entity(CrmSchema.Entities.ApprovalRequest, requestId.Value);
            reqPatch[CrmSchema.ApprovalRequest.Result] = new OptionSetValue(CrmSchema.ApprovalRequest.ResultValues.Cancelled);
            writerService.Update(reqPatch);

            var oppPatch = new Entity(CrmSchema.Entities.Opportunity, oppId);
            oppPatch[CrmSchema.Opportunity.CurrentApproval] = null;
            writerService.Update(oppPatch);

            SetOutputs(
                context,
                requestId.Value,
                CrmSchema.ApprovalRequest.ResultValues.Cancelled,
                accepted: true,
                reason: "Pending approval request cancelled by Sales Administrator.",
                correlationId: correlationId);
        }

        private static bool IsConfiguredAutomationWorker(Guid userId, CrmPolicyConfig config)
        {
            return config != null
                && config.AutomationWorkerId.HasValue
                && config.AutomationWorkerId.Value != Guid.Empty
                && userId == config.AutomationWorkerId.Value;
        }

        private static Entity RetrieveOpportunityAsCaller(
            IOrganizationService callerService,
            Guid oppId,
            Guid correlationId)
        {
            try
            {
                var opp = callerService.Retrieve(CrmSchema.Entities.Opportunity, oppId, new ColumnSet(OpportunityColumns));
                if (opp == null)
                {
                    CrmError.Throw(CrmError.CRM013, "Opportunity is inaccessible or does not exist.", correlationId);
                }

                return opp;
            }
            catch (FaultException<OrganizationServiceFault>)
            {
                CrmError.Throw(CrmError.CRM013, "Opportunity is inaccessible or does not exist.", correlationId);
                return null;
            }
        }

        private static Entity RetrieveApprovalRequestAsWriter(
            IOrganizationService writerService,
            Guid requestId,
            Guid correlationId)
        {
            try
            {
                var req = writerService.Retrieve(
                    CrmSchema.Entities.ApprovalRequest,
                    requestId,
                    new ColumnSet(ApprovalRequestColumns));
                if (req == null)
                {
                    CrmError.Throw(CrmError.CRM012, "Approval Request was not found.", correlationId);
                }

                return req;
            }
            catch (FaultException<OrganizationServiceFault>)
            {
                CrmError.Throw(CrmError.CRM012, "Approval Request could not be retrieved.", correlationId);
                return null;
            }
        }

        private static void EnsureOpportunityOpenInProposeOrClose(Entity opp, Guid correlationId)
        {
            var stateCode = GetOptionSetInt(opp, CrmSchema.Opportunity.StateCode) ?? -1;
            var statusCode = GetOptionSetInt(opp, CrmSchema.Opportunity.StatusCode) ?? -1;
            if (stateCode != CrmSchema.Opportunity.State.Active || statusCode != CrmSchema.Opportunity.Status.Open)
            {
                CrmError.Throw(CrmError.CRM006, "Deal approval operations require an Open Opportunity.", correlationId);
            }

            var stage = GetOptionSetInt(opp, CrmSchema.Opportunity.Stage) ?? -1;
            if (stage != CrmSchema.Opportunity.StageValues.Propose && stage != CrmSchema.Opportunity.StageValues.Close)
            {
                CrmError.Throw(
                    CrmError.CRM006,
                    "Deal approval is only permitted when the Open Opportunity is in the Propose or Close stage.",
                    correlationId);
            }
        }

        private static void EnsureStoredTotalsMatchActiveLines(
            Entity opp,
            OpportunityTotalsResult totals,
            Guid correlationId)
        {
            var storedTotalMoney = opp.GetAttributeValue<Money>(CrmSchema.Opportunity.Total);
            var storedTotal = storedTotalMoney != null ? storedTotalMoney.Value : 0m;
            var storedMaxDiscount = opp.GetAttributeValue<decimal?>(CrmSchema.Opportunity.MaxDiscount) ?? 0m;

            if (totals.LineCount < 1 || totals.Total <= 0m)
            {
                CrmError.Throw(
                    CrmError.CRM009,
                    "Opportunity must have at least one positive active Opportunity Line.",
                    correlationId);
            }

            if (storedTotal != totals.Total || storedMaxDiscount != totals.MaxDiscount)
            {
                CrmError.Throw(
                    CrmError.CRM009,
                    "Stored Opportunity totals do not match current active Opportunity Lines.",
                    correlationId);
            }
        }

        private static void ValidateEligibleManagerForOpportunity(
            IOrganizationService writerService,
            Guid managerUserId,
            Guid dealOwnerId,
            Guid dealOwnerBuId,
            Guid oppId,
            Guid correlationId)
        {
            if (managerUserId == Guid.Empty || managerUserId == dealOwnerId)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Approver must be a distinct enabled Sales Manager.",
                    correlationId);
            }

            var managerUser = AuthorizationService.RetrieveEnabledUser(writerService, managerUserId, correlationId);
            var managerBu = managerUser.GetAttributeValue<EntityReference>(CrmSchema.Platform.BusinessUnitId);
            if (managerBu == null || managerBu.Id == Guid.Empty || managerBu.Id != dealOwnerBuId)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Resolved Manager does not belong to the deal owner's sales business unit.",
                    correlationId);
            }

            bool hasManagerRole;
            try
            {
                hasManagerRole = AuthorizationService.UserHasRole(writerService, managerUserId, CrmSchema.Roles.SalesManager);
            }
            catch (FaultException<OrganizationServiceFault>)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Unable to verify Sales Manager role for the resolved approver.",
                    correlationId);
                return;
            }

            if (!hasManagerRole)
            {
                CrmError.Throw(
                    CrmError.CRM013,
                    "Resolved Manager does not hold the required Sales Manager security role.",
                    correlationId);
            }

            AuthorizationService.EnsureAccessRights(
                writerService,
                managerUserId,
                new EntityReference(CrmSchema.Entities.Opportunity, oppId),
                AccessRights.ReadAccess,
                CrmError.CRM013,
                "Resolved Manager lacks Read access to this Opportunity.",
                correlationId);
        }

        private static OpportunityTotalsResult QueryActiveLines(
            IOrganizationService service,
            Guid oppId,
            Guid correlationId)
        {
            var query = new QueryExpression(CrmSchema.Entities.OpportunityLine)
            {
                ColumnSet = new ColumnSet(
                    CrmSchema.OpportunityLine.NetAmount,
                    CrmSchema.OpportunityLine.DiscountPercent),
                PageInfo = new PagingInfo
                {
                    Count = LineQueryPageSize,
                    PageNumber = 1
                }
            };

            query.Criteria.AddCondition(CrmSchema.OpportunityLine.Opportunity, ConditionOperator.Equal, oppId);
            query.Criteria.AddCondition(CrmSchema.OpportunityLine.StateCode, ConditionOperator.Equal, CrmSchema.OpportunityLine.State.Active);

            var items = new List<LineAggregateItem>();

            while (true)
            {
                var page = service.RetrieveMultiple(query);
                if (page != null && page.Entities != null)
                {
                    foreach (var line in page.Entities)
                    {
                        var netMoney = line.GetAttributeValue<Money>(CrmSchema.OpportunityLine.NetAmount);
                        var discount = line.GetAttributeValue<decimal?>(CrmSchema.OpportunityLine.DiscountPercent);
                        if (netMoney == null || !discount.HasValue)
                        {
                            CrmError.Throw(
                                CrmError.CRM009,
                                "An Opportunity Line is missing authoritative server pricing amounts.",
                                correlationId);
                        }

                        items.Add(new LineAggregateItem(netMoney.Value, discount.Value));
                    }
                }

                if (page == null || !page.MoreRecords)
                {
                    break;
                }

                query.PageInfo.PageNumber++;
                query.PageInfo.PagingCookie = page.PagingCookie;
            }

            return DomainPricing.CalculateOpportunityTotals(items, correlationId);
        }

        private static string BuildApprovalRequestName(string oppName, Guid requestId)
        {
            var shortGuid = requestId.ToString("N").Substring(0, 8).ToUpperInvariant();
            var safeOppName = string.IsNullOrWhiteSpace(oppName) ? "Opportunity" : oppName.Trim();
            var suffix = " [" + shortGuid + "]";
            var prefix = "APR - ";
            var maxBaseLen = MaxApprovalNameLength - prefix.Length - suffix.Length;
            if (safeOppName.Length > maxBaseLen)
            {
                safeOppName = safeOppName.Substring(0, maxBaseLen).Trim();
            }

            return prefix + safeOppName + suffix;
        }

        private static void SetOutputs(
            IPluginExecutionContext context,
            Guid requestId,
            int result,
            bool accepted,
            string reason,
            Guid correlationId)
        {
            context.OutputParameters[CrmSchema.Apis.Params.RequestId] = requestId;
            context.OutputParameters[CrmSchema.Apis.Params.Result] = result;
            context.OutputParameters[CrmSchema.Apis.Params.Accepted] = accepted;
            context.OutputParameters[CrmSchema.Apis.Params.Reason] = reason ?? string.Empty;
            context.OutputParameters[CrmSchema.Apis.Params.CorrelationId] = correlationId.ToString("D");
        }

        private static string GetOptionalStringInput(IPluginExecutionContext context, string paramName)
        {
            if (context.InputParameters != null && context.InputParameters.Contains(paramName))
            {
                return context.InputParameters[paramName] as string;
            }

            return null;
        }

        private static Guid? GetOptionalGuidInput(IPluginExecutionContext context, string paramName, string errorCode, Guid correlationId)
        {
            if (context.InputParameters == null || !context.InputParameters.Contains(paramName))
            {
                return null;
            }

            var raw = context.InputParameters[paramName];
            if (raw == null)
            {
                return null;
            }

            if (raw is Guid)
            {
                var g = (Guid)raw;
                return g == Guid.Empty ? (Guid?)null : g;
            }

            var text = raw as string;
            if (text != null)
            {
                if (string.IsNullOrWhiteSpace(text))
                {
                    return null;
                }

                Guid parsed;
                if (Guid.TryParse(text.Trim(), out parsed))
                {
                    return parsed;
                }

                CrmError.Throw(errorCode, string.Format("Parameter '{0}' is not a valid GUID.", paramName), correlationId);
            }

            return null;
        }

        private static int? GetOptionSetInt(Entity entity, string attributeName)
        {
            var opt = entity.GetAttributeValue<OptionSetValue>(attributeName);
            return opt != null ? (int?)opt.Value : null;
        }
    }
}
