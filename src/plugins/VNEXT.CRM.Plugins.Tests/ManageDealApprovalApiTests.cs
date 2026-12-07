using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Query;
using VNEXT.CRM.Plugins.Apis;
using VNEXT.CRM.Plugins.Core;
using Xunit;

namespace VNEXT.CRM.Plugins.Tests
{
    public class ManageDealApprovalApiTests
    {
        private static readonly Guid CorrelationId = new Guid("f1f1f1f1-1111-1111-1111-111111111111");
        private static readonly Guid BaseCurrencyId = new Guid("11111111-1111-1111-1111-111111111111");
        private static readonly Guid RepA1Id = new Guid("21111111-1111-1111-1111-111111111111");
        private static readonly Guid ManagerAId = new Guid("22222222-2222-2222-2222-222222222222");
        private static readonly Guid ManagerAEntraId = new Guid("2222aaaa-2222-2222-2222-222222222222");
        private static readonly Guid ManagerBId = new Guid("23333333-3333-3333-3333-333333333333");
        private static readonly Guid ManagerBEntraId = new Guid("2333bbbb-3333-3333-3333-333333333333");
        private static readonly Guid SalesAdminId = new Guid("24444444-4444-4444-4444-444444444444");
        private static readonly Guid WriterUserId = new Guid("44444444-4444-4444-4444-444444444444");
        private static readonly Guid WorkerUserId = new Guid("55555555-5555-5555-5555-555555555555");
        private static readonly Guid SalesABuId = new Guid("61111111-1111-1111-1111-111111111111");
        private static readonly Guid SalesBBuId = new Guid("62222222-2222-2222-2222-222222222222");
        private static readonly Guid OppId = new Guid("88888888-8888-8888-8888-888888888888");
        private static readonly Guid OtherOppId = new Guid("89999999-9999-9999-9999-999999999999");
        private static readonly Guid RequestId = new Guid("99999999-9999-9999-9999-999999999999");
        private static readonly Guid OtherRequestId = new Guid("98888888-8888-8888-8888-888888888888");

        private static void AssertCrmError(string expectedCode, Action action)
        {
            var ex = Assert.Throws<InvalidPluginExecutionException>(action);
            Assert.StartsWith("[" + expectedCode + "] ", ex.Message);
            Assert.Contains("(CorrelationId: " + CorrelationId.ToString("D") + ")", ex.Message);
        }

        private static Entity BuildOpportunity(
            int stage = CrmSchema.Opportunity.StageValues.Propose,
            int state = CrmSchema.Opportunity.State.Active,
            int status = CrmSchema.Opportunity.Status.Open,
            decimal total = 60000.00m,
            decimal maxDiscount = 5.00m,
            Guid? ownerId = null,
            Guid? currentApprovalId = null,
            int commandSequence = 4,
            string rowVersion = "4001")
        {
            var opp = new Entity(CrmSchema.Entities.Opportunity, OppId)
            {
                RowVersion = rowVersion
            };
            opp[CrmSchema.Opportunity.Name] = "Enterprise Expansion Deal";
            opp[CrmSchema.Opportunity.StateCode] = new OptionSetValue(state);
            opp[CrmSchema.Opportunity.StatusCode] = new OptionSetValue(status);
            opp[CrmSchema.Opportunity.Stage] = new OptionSetValue(stage);
            opp[CrmSchema.Opportunity.CommandSequence] = commandSequence;
            opp[CrmSchema.Opportunity.Total] = new Money(total);
            opp[CrmSchema.Opportunity.MaxDiscount] = maxDiscount;
            opp[CrmSchema.Opportunity.OwnerId] = new EntityReference(CrmSchema.Entities.SystemUser, ownerId ?? RepA1Id);
            opp[CrmSchema.Opportunity.TransactionCurrencyId] = new EntityReference(CrmSchema.Entities.TransactionCurrency, BaseCurrencyId);

            if (currentApprovalId.HasValue)
            {
                opp[CrmSchema.Opportunity.CurrentApproval] = new EntityReference(CrmSchema.Entities.ApprovalRequest, currentApprovalId.Value);
            }

            return opp;
        }

        private static Entity BuildLine(decimal netAmount, decimal discountPercent)
        {
            var line = new Entity(CrmSchema.Entities.OpportunityLine, Guid.NewGuid());
            line[CrmSchema.OpportunityLine.Opportunity] = new EntityReference(CrmSchema.Entities.Opportunity, OppId);
            line[CrmSchema.OpportunityLine.StateCode] = new OptionSetValue(CrmSchema.OpportunityLine.State.Active);
            line[CrmSchema.OpportunityLine.NetAmount] = new Money(netAmount);
            line[CrmSchema.OpportunityLine.DiscountPercent] = discountPercent;
            return line;
        }

        private static Entity BuildApprovalRequest(
            Guid id,
            int result = CrmSchema.ApprovalRequest.ResultValues.Pending,
            Guid? oppId = null,
            Guid? dealOwnerId = null,
            Guid? approverId = null,
            decimal total = 60000.00m,
            decimal maxDiscount = 5.00m)
        {
            var req = new Entity(CrmSchema.Entities.ApprovalRequest, id);
            req[CrmSchema.ApprovalRequest.Opportunity] = new EntityReference(CrmSchema.Entities.Opportunity, oppId ?? OppId);
            req[CrmSchema.ApprovalRequest.DealOwner] = new EntityReference(CrmSchema.Entities.SystemUser, dealOwnerId ?? RepA1Id);
            req[CrmSchema.ApprovalRequest.Approver] = new EntityReference(CrmSchema.Entities.SystemUser, approverId ?? ManagerAId);
            req[CrmSchema.ApprovalRequest.Total] = new Money(total);
            req[CrmSchema.ApprovalRequest.MaxDiscount] = maxDiscount;
            req[CrmSchema.ApprovalRequest.SubmittedOn] = DateTime.UtcNow.AddMinutes(-15);
            req[CrmSchema.ApprovalRequest.Result] = new OptionSetValue(result);
            req[CrmSchema.ApprovalRequest.OwnerId] = new EntityReference(CrmSchema.Entities.SystemUser, dealOwnerId ?? RepA1Id);
            return req;
        }

        private static FakePluginExecutionContext BuildContext(
            Guid callerId,
            string operation,
            string expectedRowVersion = null,
            Guid? requestId = null,
            string responderEntraId = null,
            string outcome = null,
            string comments = null,
            bool isInTransaction = true)
        {
            var inputs = new ParameterCollection
            {
                { CrmSchema.Apis.Params.Target, new EntityReference(CrmSchema.Entities.Opportunity, OppId) },
                { CrmSchema.Apis.Params.Operation, operation }
            };

            if (expectedRowVersion != null) inputs[CrmSchema.Apis.Params.ExpectedRowVersion] = expectedRowVersion;
            if (requestId.HasValue) inputs[CrmSchema.Apis.Params.RequestId] = requestId.Value;
            if (responderEntraId != null) inputs[CrmSchema.Apis.Params.ResponderEntraId] = responderEntraId;
            if (outcome != null) inputs[CrmSchema.Apis.Params.Outcome] = outcome;
            if (comments != null) inputs[CrmSchema.Apis.Params.Comments] = comments;

            return new FakePluginExecutionContext
            {
                MessageName = CrmSchema.Apis.ManageDealApproval,
                PrimaryEntityName = CrmSchema.Entities.Opportunity,
                PrimaryEntityId = OppId,
                Stage = 30,
                Mode = 0,
                IsInTransaction = isInTransaction,
                CorrelationId = CorrelationId,
                InitiatingUserId = callerId,
                UserId = callerId,
                InputParameters = inputs
            };
        }

        private sealed class HarnessOptions
        {
            public Entity Opportunity { get; set; } = BuildOpportunity();
            public List<Entity> Lines { get; set; } = new List<Entity> { BuildLine(60000.00m, 5.00m) };
            public Dictionary<Guid, Entity> Requests { get; set; } = new Dictionary<Guid, Entity>();
            public bool ConfigureWorkerEnvVar { get; set; } = true;
            public bool WorkerDisabled { get; set; } = false;
            public Guid? DealOwnerManagerId { get; set; } = ManagerAId;
            public bool ManagerDisabled { get; set; } = false;
            public Guid ManagerBuId { get; set; } = SalesABuId;
            public bool ManagerHasRole { get; set; } = true;
            public AccessRights ManagerOppRights { get; set; } = AccessRights.ReadAccess;
            public AccessRights CallerOppRights { get; set; } = AccessRights.ReadAccess | AccessRights.WriteAccess;
            public bool CallerIsSalesAdmin { get; set; } = false;
            public List<string> CallLog { get; set; } = new List<string>();
        }

        private static void RunApi(
            FakePluginExecutionContext ctx,
            HarnessOptions opt,
            out ApiFakeOrganizationService callerSvc,
            out ApiFakeOrganizationService writerSvc)
        {
            var users = new Dictionary<Guid, Entity>();
            var repUser = new Entity(CrmSchema.Entities.SystemUser, RepA1Id);
            repUser[CrmSchema.Platform.IsDisabled] = false;
            repUser[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, SalesABuId);
            if (opt.DealOwnerManagerId.HasValue)
            {
                repUser[CrmSchema.Platform.ParentSystemUserId] = new EntityReference(CrmSchema.Entities.SystemUser, opt.DealOwnerManagerId.Value);
            }
            users[RepA1Id] = repUser;

            var mgrA = new Entity(CrmSchema.Entities.SystemUser, ManagerAId);
            mgrA[CrmSchema.Platform.IsDisabled] = opt.ManagerDisabled;
            mgrA[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, opt.ManagerBuId);
            mgrA[CrmSchema.Platform.AzureActiveDirectoryObjectId] = ManagerAEntraId;
            users[ManagerAId] = mgrA;

            var mgrB = new Entity(CrmSchema.Entities.SystemUser, ManagerBId);
            mgrB[CrmSchema.Platform.IsDisabled] = false;
            mgrB[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, SalesBBuId);
            mgrB[CrmSchema.Platform.AzureActiveDirectoryObjectId] = ManagerBEntraId;
            users[ManagerBId] = mgrB;

            var adminUser = new Entity(CrmSchema.Entities.SystemUser, SalesAdminId);
            adminUser[CrmSchema.Platform.IsDisabled] = false;
            adminUser[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, SalesABuId);
            users[SalesAdminId] = adminUser;

            var writerUser = new Entity(CrmSchema.Entities.SystemUser, WriterUserId);
            writerUser[CrmSchema.Platform.IsDisabled] = false;
            writerUser[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, SalesABuId);
            users[WriterUserId] = writerUser;

            var workerUser = new Entity(CrmSchema.Entities.SystemUser, WorkerUserId);
            workerUser[CrmSchema.Platform.IsDisabled] = opt.WorkerDisabled;
            workerUser[CrmSchema.Platform.BusinessUnitId] = new EntityReference(CrmSchema.Entities.BusinessUnit, SalesABuId);
            users[WorkerUserId] = workerUser;

            callerSvc = new ApiFakeOrganizationService
            {
                OnRetrieve = (entity, id, cols) =>
                {
                    if (entity == CrmSchema.Entities.Opportunity && id == OppId) return opt.Opportunity;
                    if (entity == CrmSchema.Entities.SystemUser && users.ContainsKey(id)) return users[id];
                    return null;
                },
                OnExecute = req =>
                {
                    if (req is UpdateRequest)
                    {
                        opt.CallLog.Add("Caller:BumpLatch");
                        return new UpdateResponse();
                    }

                    var accessReq = req as RetrievePrincipalAccessRequest;
                    if (accessReq != null)
                    {
                        var resp = new RetrievePrincipalAccessResponse();
                        resp.Results["AccessRights"] = opt.CallerOppRights;
                        return resp;
                    }

                    return new OrganizationResponse();
                },
                OnRetrieveMultiple = q =>
                {
                    var qe = q as QueryExpression;
                    if (qe == null) return new EntityCollection();

                    if (qe.EntityName == CrmSchema.Entities.EnvironmentVariableDefinition)
                    {
                        var defs = new List<Entity>();
                        var writerDef = new Entity(CrmSchema.Entities.EnvironmentVariableDefinition, Guid.NewGuid());
                        writerDef[CrmSchema.Platform.EnvVarSchemaName] = CrmSchema.EnvVars.InternalWriterUserId;
                        writerDef["val." + CrmSchema.Platform.EnvVarValue] = new AliasedValue(
                            CrmSchema.Entities.EnvironmentVariableValue,
                            CrmSchema.Platform.EnvVarValue,
                            WriterUserId.ToString("D"));
                        defs.Add(writerDef);

                        if (opt.ConfigureWorkerEnvVar)
                        {
                            var workerDef = new Entity(CrmSchema.Entities.EnvironmentVariableDefinition, Guid.NewGuid());
                            workerDef[CrmSchema.Platform.EnvVarSchemaName] = CrmSchema.EnvVars.AutomationWorkerId;
                            workerDef["val." + CrmSchema.Platform.EnvVarValue] = new AliasedValue(
                                CrmSchema.Entities.EnvironmentVariableValue,
                                CrmSchema.Platform.EnvVarValue,
                                WorkerUserId.ToString("D"));
                            defs.Add(workerDef);
                        }

                        return new EntityCollection(defs);
                    }

                    if (qe.EntityName == CrmSchema.Entities.Organization)
                    {
                        var org = new Entity(CrmSchema.Entities.Organization, Guid.NewGuid());
                        org[CrmSchema.Platform.OrganizationBaseCurrencyId] = new EntityReference(CrmSchema.Entities.TransactionCurrency, BaseCurrencyId);
                        return new EntityCollection(new[] { org });
                    }

                    if (qe.EntityName == CrmSchema.Entities.OpportunityLine)
                    {
                        return new EntityCollection(opt.Lines);
                    }

                    return new EntityCollection();
                }
            };

            writerSvc = new ApiFakeOrganizationService
            {
                OnRetrieve = (entity, id, cols) =>
                {
                    if (entity == CrmSchema.Entities.Opportunity && id == OppId) return opt.Opportunity;
                    if (entity == CrmSchema.Entities.ApprovalRequest && opt.Requests.ContainsKey(id)) return opt.Requests[id];
                    if (entity == CrmSchema.Entities.SystemUser && users.ContainsKey(id)) return users[id];
                    return null;
                },
                OnCreate = e =>
                {
                    opt.CallLog.Add("Writer:Create:" + e.LogicalName);
                    return e.Id != Guid.Empty ? e.Id : Guid.NewGuid();
                },
                OnUpdate = e =>
                {
                    opt.CallLog.Add("Writer:Update:" + e.LogicalName);
                },
                OnExecute = req =>
                {
                    if (req is UpdateRequest)
                    {
                        opt.CallLog.Add("Writer:BumpLatch");
                        return new UpdateResponse();
                    }

                    var accessReq = req as RetrievePrincipalAccessRequest;
                    if (accessReq != null)
                    {
                        var resp = new RetrievePrincipalAccessResponse();
                        resp.Results["AccessRights"] = accessReq.Principal.Id == ManagerAId
                            ? opt.ManagerOppRights
                            : AccessRights.ReadAccess;
                        return resp;
                    }

                    return new OrganizationResponse();
                },
                OnRetrieveMultiple = q =>
                {
                    var qe = q as QueryExpression;
                    if (qe == null) return new EntityCollection();

                    if (qe.EntityName == CrmSchema.Entities.SystemUser)
                    {
                        var aadCond = qe.Criteria.Conditions.FirstOrDefault(c => c.AttributeName == CrmSchema.Platform.AzureActiveDirectoryObjectId);
                        if (aadCond != null && aadCond.Values.Count == 1 && aadCond.Values[0] is Guid)
                        {
                            var aadId = (Guid)aadCond.Values[0];
                            if (aadId == ManagerAEntraId) return new EntityCollection(new[] { mgrA });
                            if (aadId == ManagerBEntraId) return new EntityCollection(new[] { mgrB });
                        }

                        return new EntityCollection();
                    }

                    if (qe.EntityName == CrmSchema.Entities.Role)
                    {
                        var roleNameCond = qe.Criteria.Conditions.FirstOrDefault(c => c.AttributeName == CrmSchema.Platform.RoleName);
                        var roleName = roleNameCond != null && roleNameCond.Values.Count == 1 ? roleNameCond.Values[0] as string : null;
                        var userLink = qe.LinkEntities.FirstOrDefault(l => l.LinkToEntityName == CrmSchema.Entities.SystemUserRoles);
                        var uidCond = userLink?.LinkCriteria?.Conditions.FirstOrDefault(c => c.AttributeName == CrmSchema.Platform.SystemUserId);
                        var queriedUserId = uidCond != null && uidCond.Values.Count == 1 && uidCond.Values[0] is Guid ? (Guid)uidCond.Values[0] : Guid.Empty;

                        if (roleName == CrmSchema.Roles.SalesManager && queriedUserId == ManagerAId && opt.ManagerHasRole)
                        {
                            return new EntityCollection(new[] { new Entity(CrmSchema.Entities.Role, Guid.NewGuid()) });
                        }

                        if (roleName == CrmSchema.Roles.SalesManager && queriedUserId == ManagerBId)
                        {
                            return new EntityCollection(new[] { new Entity(CrmSchema.Entities.Role, Guid.NewGuid()) });
                        }

                        if (roleName == CrmSchema.Roles.SalesAdministrator && queriedUserId == SalesAdminId && opt.CallerIsSalesAdmin)
                        {
                            return new EntityCollection(new[] { new Entity(CrmSchema.Entities.Role, Guid.NewGuid()) });
                        }

                        return new EntityCollection();
                    }

                    return new EntityCollection();
                }
            };

            var capturedCaller = callerSvc;
            var capturedWriter = writerSvc;
            var factory = new FakeOrganizationServiceFactory(uid =>
                uid == WriterUserId ? capturedWriter :
                uid == ctx.InitiatingUserId ? capturedCaller : null);

            new ManageDealApprovalApiPlugin().Execute(new FakeServiceProvider(ctx, factory));
        }

        [Fact]
        public void Submit_ValidAmountAndDiscountTriggers_CreatesPendingRequestAndLinksPointerAtomically()
        {
            // 1. Amount threshold (>= 50,000) in Propose
            var opt = new HarnessOptions();
            var ctx = BuildContext(RepA1Id, "Submit", expectedRowVersion: "W/\"4001\"");

            RunApi(ctx, opt, out var callerSvc, out var writerSvc);

            Assert.Equal("Caller:BumpLatch", opt.CallLog[0]);
            Assert.Equal("Writer:Create:vn_approvalrequest", opt.CallLog[1]);
            Assert.Equal("Writer:Update:vn_approvalrequest", opt.CallLog[2]);
            Assert.Equal("Writer:Update:vn_opportunity", opt.CallLog[3]);

            Assert.Single(writerSvc.CreatedEntities);
            var created = writerSvc.CreatedEntities[0];
            Assert.Equal(CrmSchema.Entities.ApprovalRequest, created.LogicalName);
            Assert.Equal(OppId, created.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Opportunity).Id);
            Assert.Equal(RepA1Id, created.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.DealOwner).Id);
            Assert.Equal(ManagerAId, created.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Approver).Id);
            Assert.Equal(60000.00m, created.GetAttributeValue<Money>(CrmSchema.ApprovalRequest.Total).Value);
            Assert.Equal(5.00m, created.GetAttributeValue<decimal>(CrmSchema.ApprovalRequest.MaxDiscount));
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Pending, created.GetAttributeValue<OptionSetValue>(CrmSchema.ApprovalRequest.Result).Value);

            var ownerTransfer = writerSvc.UpdatedEntities[0];
            Assert.Equal(RepA1Id, ownerTransfer.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.OwnerId).Id);

            var oppPointerPatch = writerSvc.UpdatedEntities[1];
            Assert.Equal(created.Id, oppPointerPatch.GetAttributeValue<EntityReference>(CrmSchema.Opportunity.CurrentApproval).Id);

            Assert.Equal(created.Id, ctx.OutputParameters[CrmSchema.Apis.Params.RequestId]);
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Pending, ctx.OutputParameters[CrmSchema.Apis.Params.Result]);
            Assert.Equal(true, ctx.OutputParameters[CrmSchema.Apis.Params.Accepted]);
            Assert.Equal(CorrelationId.ToString("D"), ctx.OutputParameters[CrmSchema.Apis.Params.CorrelationId]);

            // 2. Discount threshold (> 10%) with Total < 50,000 in Close
            var discOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(stage: CrmSchema.Opportunity.StageValues.Close, total: 10000.00m, maxDiscount: 12.50m),
                Lines = new List<Entity> { BuildLine(10000.00m, 12.50m) }
            };
            var discCtx = BuildContext(RepA1Id, "Submit", expectedRowVersion: "4001");
            RunApi(discCtx, discOpt, out _, out _);
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Pending, discCtx.OutputParameters[CrmSchema.Apis.Params.Result]);
        }

        [Fact]
        public void Submit_EnforcesThresholdCrm022_R01Routing_R02RejectedBlock_ConcurrencyAndSecurity()
        {
            // Below threshold (49,999.99 and 10.00%) -> CRM022
            var belowOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(total: 49999.99m, maxDiscount: 10.00m),
                Lines = new List<Entity> { BuildLine(49999.99m, 10.00m) }
            };
            AssertCrmError(CrmError.CRM022, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), belowOpt, out _, out _));

            // Wrong stage (Develop) or Closed -> CRM006
            var devOpt = new HarnessOptions { Opportunity = BuildOpportunity(stage: CrmSchema.Opportunity.StageValues.Develop) };
            AssertCrmError(CrmError.CRM006, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), devOpt, out _, out _));

            var closedOpt = new HarnessOptions { Opportunity = BuildOpportunity(state: CrmSchema.Opportunity.State.Inactive, status: CrmSchema.Opportunity.Status.Lost) };
            AssertCrmError(CrmError.CRM006, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), closedOpt, out _, out _));

            // Stale RowVersion -> CRM021
            AssertCrmError(CrmError.CRM021, () => RunApi(BuildContext(RepA1Id, "Submit", "9999"), new HarnessOptions(), out _, out _));

            // Duplicate Pending -> CRM012
            var pendingOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };
            AssertCrmError(CrmError.CRM012, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), pendingOpt, out _, out _));

            // Duplicate Approved -> CRM012
            var approvedOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Approved) } }
            };
            AssertCrmError(CrmError.CRM012, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), approvedOpt, out _, out _));

            // R-02: Unchanged Rejected pointer blocks Submit even with fresh RowVersion -> CRM012
            var rejectedOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Rejected) } }
            };
            AssertCrmError(CrmError.CRM012, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), rejectedOpt, out _, out _));

            // R-01: Missing native Manager (blank parentsystemuserid / Manager-owned deal) -> CRM013
            var noMgrOpt = new HarnessOptions { DealOwnerManagerId = null };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), noMgrOpt, out _, out _));

            // R-01: Self-Manager -> CRM013
            var selfMgrOpt = new HarnessOptions { DealOwnerManagerId = RepA1Id };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), selfMgrOpt, out _, out _));

            // R-01: Disabled Manager -> CRM013
            var disabledMgrOpt = new HarnessOptions { ManagerDisabled = true };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), disabledMgrOpt, out _, out _));

            // R-01: Wrong-BU Manager -> CRM013
            var wrongBuMgrOpt = new HarnessOptions { ManagerBuId = SalesBBuId };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), wrongBuMgrOpt, out _, out _));

            // R-01: Manager without Sales Manager role -> CRM013
            var noRoleMgrOpt = new HarnessOptions { ManagerHasRole = false };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), noRoleMgrOpt, out _, out _));

            // R-01: Manager without Read access on Opportunity -> CRM013
            var noReadMgrOpt = new HarnessOptions { ManagerOppRights = AccessRights.None };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), noReadMgrOpt, out _, out _));

            // Automation Worker calling Submit -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(WorkerUserId, "Submit", "4001"), new HarnessOptions(), out _, out _));

            // Caller lacking Opportunity Write -> CRM013
            var readOnlyCallerOpt = new HarnessOptions { CallerOppRights = AccessRights.ReadAccess };
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001"), readOnlyCallerOpt, out _, out _));

            // Forbidden RequestId on Submit -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(RepA1Id, "Submit", "4001", requestId: RequestId), new HarnessOptions(), out _, out _));
        }

        [Fact]
        public void RecordDecision_ApproveAndReject_VerifyWorkerIdentityEntraMappingAndR02PointerRetention()
        {
            // 1. Valid Approve (optional comments omitted)
            var approveOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };
            var approveCtx = BuildContext(
                WorkerUserId,
                "RecordDecision",
                requestId: RequestId,
                responderEntraId: ManagerAEntraId.ToString("D"),
                outcome: "Approve");

            RunApi(approveCtx, approveOpt, out _, out var writerApproveSvc);

            Assert.Equal("Writer:BumpLatch", approveOpt.CallLog[0]);
            Assert.Equal("Writer:Update:vn_approvalrequest", approveOpt.CallLog[1]);
            Assert.Equal(2, approveOpt.CallLog.Count); // Pointer NOT cleared on Approve

            var apprPatch = writerApproveSvc.UpdatedEntities[0];
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Approved, apprPatch.GetAttributeValue<OptionSetValue>(CrmSchema.ApprovalRequest.Result).Value);
            Assert.Equal(ManagerAId, apprPatch.GetAttributeValue<EntityReference>(CrmSchema.ApprovalRequest.Responder).Id);
            Assert.NotNull(apprPatch.GetAttributeValue<DateTime?>(CrmSchema.ApprovalRequest.RespondedOn));
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Approved, approveCtx.OutputParameters[CrmSchema.Apis.Params.Result]);
            Assert.Equal(true, approveCtx.OutputParameters[CrmSchema.Apis.Params.Accepted]);

            // 2. Valid Reject with required nonblank comments (keeps vn_currentapproval pointing to Rejected per R-02)
            var rejectOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };
            var rejectCtx = BuildContext(
                WorkerUserId,
                "RecordDecision",
                requestId: RequestId,
                responderEntraId: ManagerAEntraId.ToString("D"),
                outcome: "Reject",
                comments: "  Discount exceeds Q4 margin guideline; reduce to 8%.  ");

            RunApi(rejectCtx, rejectOpt, out _, out var writerRejectSvc);

            Assert.Equal(2, rejectOpt.CallLog.Count); // Pointer kept on Rejected (R-02)
            var rejPatch = writerRejectSvc.UpdatedEntities[0];
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Rejected, rejPatch.GetAttributeValue<OptionSetValue>(CrmSchema.ApprovalRequest.Result).Value);
            Assert.Equal("Discount exceeds Q4 margin guideline; reduce to 8%.", rejPatch.GetAttributeValue<string>(CrmSchema.ApprovalRequest.ResponseComments));
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Rejected, rejectCtx.OutputParameters[CrmSchema.Apis.Params.Result]);
        }

        [Fact]
        public void RecordDecision_BlocksNonWorker_WrongBuManager_StaleRequest_BlankRejectComments_AndSnapshotDrift()
        {
            Func<HarnessOptions> pendingHarness = () => new HarnessOptions
            {
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };

            // Non-Worker callers (Rep, Manager, Sales Admin) -> CRM013
            foreach (var badCaller in new[] { RepA1Id, ManagerAId, SalesAdminId })
            {
                AssertCrmError(CrmError.CRM013, () => RunApi(
                    BuildContext(badCaller, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                    pendingHarness(), out _, out _));
            }

            // Unconfigured vn_AutomationWorkerId -> fail closed CRM013
            var unconfOpt = pendingHarness();
            unconfOpt.ConfigureWorkerEnvVar = false;
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                unconfOpt, out _, out _));

            // Disabled Worker -> CRM013
            var disabledWorkerOpt = pendingHarness();
            disabledWorkerOpt.WorkerDisabled = true;
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                disabledWorkerOpt, out _, out _));

            // Reject with blank comments -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Reject", comments: "   "),
                pendingHarness(), out _, out _));

            // Invalid outcome -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approved"),
                pendingHarness(), out _, out _));

            // Wrong-BU Manager Entra ID (Manager B trying to approve Sales A deal) -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerBEntraId.ToString("D"), outcome: "Approve"),
                pendingHarness(), out _, out _));

            // Unknown Entra ID -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: Guid.NewGuid().ToString("D"), outcome: "Approve"),
                pendingHarness(), out _, out _));

            // Stale / mismatched RequestId (not current pointer) -> CRM013
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: OtherRequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                pendingHarness(), out _, out _));

            // Already Superseded / Cancelled / Approved / Rejected Request -> CRM013
            foreach (var terminalState in new[]
            {
                CrmSchema.ApprovalRequest.ResultValues.Approved,
                CrmSchema.ApprovalRequest.ResultValues.Rejected,
                CrmSchema.ApprovalRequest.ResultValues.Superseded,
                CrmSchema.ApprovalRequest.ResultValues.Cancelled
            })
            {
                var nonPendingOpt = new HarnessOptions
                {
                    Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                    Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, terminalState) } }
                };
                AssertCrmError(CrmError.CRM013, () => RunApi(
                    BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                    nonPendingOpt, out _, out _));
            }

            // Snapshot drift (Request Total != live Lines Total) -> CRM013
            var driftOpt = new HarnessOptions
            {
                Opportunity = BuildOpportunity(total: 60000.00m, currentApprovalId: RequestId),
                Lines = new List<Entity> { BuildLine(60000.00m, 5.00m) },
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending, total: 55000.00m) } }
            };
            AssertCrmError(CrmError.CRM013, () => RunApi(
                BuildContext(WorkerUserId, "RecordDecision", requestId: RequestId, responderEntraId: ManagerAEntraId.ToString("D"), outcome: "Approve"),
                driftOpt, out _, out _));
        }

        [Fact]
        public void Cancel_AllowsSalesAdminOnPendingOnly_AndBlocksNonAdminAndTerminalStates()
        {
            // 1. Valid Sales Administrator Cancel on current Pending Request
            var opt = new HarnessOptions
            {
                CallerIsSalesAdmin = true,
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };
            var ctx = BuildContext(SalesAdminId, "Cancel", expectedRowVersion: "4001", requestId: RequestId);

            RunApi(ctx, opt, out _, out var writerSvc);

            Assert.Equal("Caller:BumpLatch", opt.CallLog[0]);
            Assert.Equal("Writer:Update:vn_approvalrequest", opt.CallLog[1]);
            Assert.Equal("Writer:Update:vn_opportunity", opt.CallLog[2]);

            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Cancelled, writerSvc.UpdatedEntities[0].GetAttributeValue<OptionSetValue>(CrmSchema.ApprovalRequest.Result).Value);
            Assert.Null(writerSvc.UpdatedEntities[1][CrmSchema.Opportunity.CurrentApproval]);
            Assert.Equal(CrmSchema.ApprovalRequest.ResultValues.Cancelled, ctx.OutputParameters[CrmSchema.Apis.Params.Result]);
            Assert.Equal(true, ctx.OutputParameters[CrmSchema.Apis.Params.Accepted]);

            // 2. Non-Admin (Rep, Manager, Worker) -> CRM013
            foreach (var badCaller in new[] { RepA1Id, ManagerAId, WorkerUserId })
            {
                var nonAdminOpt = new HarnessOptions
                {
                    CallerIsSalesAdmin = false,
                    Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                    Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
                };
                AssertCrmError(CrmError.CRM013, () => RunApi(
                    BuildContext(badCaller, "Cancel", expectedRowVersion: "4001", requestId: RequestId),
                    nonAdminOpt, out _, out _));
            }

            // 3. Cannot cancel Approved, Rejected (R-02), Superseded, or Cancelled -> CRM013
            foreach (var badResult in new[]
            {
                CrmSchema.ApprovalRequest.ResultValues.Approved,
                CrmSchema.ApprovalRequest.ResultValues.Rejected,
                CrmSchema.ApprovalRequest.ResultValues.Superseded,
                CrmSchema.ApprovalRequest.ResultValues.Cancelled
            })
            {
                var terminalOpt = new HarnessOptions
                {
                    CallerIsSalesAdmin = true,
                    Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                    Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, badResult) } }
                };
                AssertCrmError(CrmError.CRM013, () => RunApi(
                    BuildContext(SalesAdminId, "Cancel", expectedRowVersion: "4001", requestId: RequestId),
                    terminalOpt, out _, out _));
            }

            // 4. Stale RowVersion on Cancel -> CRM021
            var staleOpt = new HarnessOptions
            {
                CallerIsSalesAdmin = true,
                Opportunity = BuildOpportunity(currentApprovalId: RequestId),
                Requests = new Dictionary<Guid, Entity> { { RequestId, BuildApprovalRequest(RequestId, CrmSchema.ApprovalRequest.ResultValues.Pending) } }
            };
            AssertCrmError(CrmError.CRM021, () => RunApi(
                BuildContext(SalesAdminId, "Cancel", expectedRowVersion: "1111", requestId: RequestId),
                staleOpt, out _, out _));

            // 5. Wrong Operation name or non-transactional context -> CRM013 / CRM006
            AssertCrmError(CrmError.CRM013, () => RunApi(BuildContext(SalesAdminId, "Supersede", "4001", RequestId), opt, out _, out _));
            AssertCrmError(CrmError.CRM006, () => RunApi(BuildContext(SalesAdminId, "Cancel", "4001", RequestId, isInTransaction: false), opt, out _, out _));
        }
    }
}
