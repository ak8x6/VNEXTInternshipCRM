/*!
 * Bound Dataverse Custom API service for EXT10 (`vn_QualifyLead`) on `vn_lead`.
 * Invokes `Microsoft.Dynamics.CRM.vn_QualifyLead` through `@microsoft/power-apps/data` (`action: 'customapi'`)
 * under the actual signed-in Dataverse user connection.
 */

import { dataSourcesInfo } from '../../../.power/schemas/appschemas/dataSourcesInfo';
import type { IOperationResult } from '@microsoft/power-apps/data';
import { getClient } from '@microsoft/power-apps/data';
import type {
  Vn_QualifyLeadRequest,
  Vn_QualifyLeadResponse,
} from '../models/Vn_QualifyLeadModel';

export class Vn_QualifyLeadService {
  private static readonly dataSourceName = 'vn_QualifyLead';

  private static readonly client = getClient(dataSourcesInfo);

  /**
   * Executes bound Custom API `EXT10` (`vn_QualifyLead`) on `vn_leads({id})`.
   *
   * @param id type: `Guid`
   * @param OpportunityName type: `String`
   * @param ExpectedCloseDate type: `DateTimeOffset`
   * @param ExpectedRowVersion type: `String`
   * @param ExistingAccountId type: `Guid`
   * @param ExistingContactId type: `Guid`
   */
  public static async vn_QualifyLead(
    id: string,
    OpportunityName: string,
    ExpectedCloseDate: string,
    ExpectedRowVersion?: string,
    ExistingAccountId?: string,
    ExistingContactId?: string
  ): Promise<IOperationResult<Vn_QualifyLeadResponse>> {
    const params: Vn_QualifyLeadRequest = {
      id,
      OpportunityName,
      ExpectedCloseDate,
    };
    if (ExpectedRowVersion !== undefined && ExpectedRowVersion !== '') {
      params.ExpectedRowVersion = ExpectedRowVersion;
    }
    if (ExistingAccountId !== undefined && ExistingAccountId !== '') {
      params.ExistingAccountId = ExistingAccountId;
    }
    if (ExistingContactId !== undefined && ExistingContactId !== '') {
      params.ExistingContactId = ExistingContactId;
    }

    const result = await Vn_QualifyLeadService.client.executeAsync<
      Vn_QualifyLeadRequest,
      Vn_QualifyLeadResponse
    >({
      dataverseRequest: {
        action: 'customapi',
        parameters: {
          operationName: 'vn_QualifyLead',
          tableName: Vn_QualifyLeadService.dataSourceName,
          body: params,
        },
      },
    });
    return result;
  }
}
