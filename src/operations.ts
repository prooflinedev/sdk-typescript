// Generated from the public operationIds. Regenerate with pnpm generate.
import type { components, paths } from "./schema.js";
import type { Invoke, RevisionResponse } from "./transport.js";

export type GetAgentSessionParameters = paths["/api/v1/organizations/{org_id}/agent-sessions/{session_id}"]["get"]["parameters"];
export type GetFindingParameters = paths["/api/v1/organizations/{org_id}/findings/{finding_id}"]["get"]["parameters"];
export type GetAgentSessionPromptParameters = paths["/api/v1/organizations/{org_id}/findings/{finding_id}/agent-session-prompt"]["get"]["parameters"];
export type StartAgentSessionParameters = paths["/api/v1/organizations/{org_id}/findings/{finding_id}/agent-sessions"]["post"]["parameters"];
export type StartAgentSessionBody = NonNullable<paths["/api/v1/organizations/{org_id}/findings/{finding_id}/agent-sessions"]["post"]["requestBody"]>["content"]["application/json"];
export type GetFindingFixPromptParameters = paths["/api/v1/organizations/{org_id}/findings/{finding_id}/fix-prompt"]["get"]["parameters"];
export type ResolveSourceRepositoryParameters = paths["/api/v1/organizations/{org_id}/repositories/source"]["get"]["parameters"];
export type RequestCommitReviewParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/commit-reviews"]["post"]["parameters"];
export type RequestCommitReviewBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/commit-reviews"]["post"]["requestBody"]>["content"]["application/json"];
export type GetCommitDeployVerificationsParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/commits/{commit_sha}/deploy-verifications"]["get"]["parameters"];
export type UploadCoverageReportsParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/coverage-reports"]["post"]["parameters"];
export type UploadCoverageReportsBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/coverage-reports"]["post"]["requestBody"]>["content"]["application/json"];
export type RequestFileReviewParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/file-reviews"]["post"]["parameters"];
export type RequestFileReviewBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/file-reviews"]["post"]["requestBody"]>["content"]["application/json"];
export type RequestPatchReviewParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/patch-reviews"]["post"]["parameters"];
export type RequestPatchReviewBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/patch-reviews"]["post"]["requestBody"]>["content"]["application/json"];
export type RequestReviewParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/pull-requests/{number}/review"]["post"]["parameters"];
export type RequestReviewBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/pull-requests/{number}/review"]["post"]["requestBody"]>["content"]["application/json"];
export type GetReviewGuidanceParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/review-guidance"]["get"]["parameters"];
export type RequestScanParameters = paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/scans"]["post"]["parameters"];
export type RequestScanBody = NonNullable<paths["/api/v1/organizations/{org_id}/repositories/{repo_id}/scans"]["post"]["requestBody"]>["content"]["application/json"];
export type ListRepositoriesParameters = paths["/api/v1/organizations/{org_id}/repository-names"]["get"]["parameters"];
export type ListReviewsParameters = paths["/api/v1/organizations/{org_id}/reviews"]["get"]["parameters"];
export type GetDeploymentReviewParameters = paths["/api/v1/organizations/{org_id}/reviews/deployments/{public_key}"]["get"]["parameters"];
export type ListPullRequestReviewsParameters = paths["/api/v1/organizations/{org_id}/reviews/pr/{repository}/{pull_request_number}"]["get"]["parameters"];
export type GetPullRequestReviewParameters = paths["/api/v1/organizations/{org_id}/reviews/pr/{repository}/{pull_request_number}/runs/{run_number}"]["get"]["parameters"];
export type GetReviewParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}"]["get"]["parameters"];
export type GetAssessmentParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}/assessments/{assessment_id}"]["get"]["parameters"];
export type RerunReviewParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}/rerun"]["post"]["parameters"];
export type GetReviewRoutingParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}/routing"]["get"]["parameters"];
export type GetReviewRulesAppliedParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}/rules-applied"]["get"]["parameters"];
export type StopReviewParameters = paths["/api/v1/organizations/{org_id}/reviews/{review_id}/stop"]["post"]["parameters"];
export type PlanEnterpriseConfigurationParameters = paths["/api/v2/enterprises/{enterprise_id}/config:plan"]["post"]["parameters"];
export type PlanEnterpriseConfigurationBody = NonNullable<paths["/api/v2/enterprises/{enterprise_id}/config:plan"]["post"]["requestBody"]>["content"]["application/json"];
export type ListEnterpriseOrganizationsParameters = paths["/api/v2/enterprises/{enterprise_id}/organizations"]["get"]["parameters"];
export type PutOrganizationSecretParameters = paths["/api/v2/organizations/{org_id}/secrets/{name}"]["put"]["parameters"];
export type PutOrganizationSecretBody = NonNullable<paths["/api/v2/organizations/{org_id}/secrets/{name}"]["put"]["requestBody"]>["content"]["application/json"];
export type ReadEnterpriseApprovalParameters = paths["/v2/enterprises/{enterprise}/approvals/{approval_id}"]["get"]["parameters"];
export type ReadEnterpriseConfigParameters = paths["/v2/enterprises/{enterprise}/config"]["get"]["parameters"];
export type GetEnterpriseConfigurationSchemaParameters = paths["/v2/enterprises/{enterprise}/config/schema"]["get"]["parameters"];
export type InviteEnterpriseOrganizationParameters = paths["/v2/enterprises/{enterprise}/organizations"]["post"]["parameters"];
export type InviteEnterpriseOrganizationBody = NonNullable<paths["/v2/enterprises/{enterprise}/organizations"]["post"]["requestBody"]>["content"]["application/json"];
export type UnlinkEnterpriseOrganizationParameters = paths["/v2/enterprises/{enterprise}/organizations/{organization_id}"]["delete"]["parameters"];
export type CreateEnterprisePolicyTemplateParameters = paths["/v2/enterprises/{enterprise}/policy-templates"]["post"]["parameters"];
export type CreateEnterprisePolicyTemplateBody = NonNullable<paths["/v2/enterprises/{enterprise}/policy-templates"]["post"]["requestBody"]>["content"]["application/json"];
export type CreateEnterprisePolicyTemplateVersionParameters = paths["/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions"]["post"]["parameters"];
export type CreateEnterprisePolicyTemplateVersionBody = NonNullable<paths["/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions"]["post"]["requestBody"]>["content"]["application/json"];
export type ApplyEnterprisePolicyTemplateParameters = paths["/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions/{version}/applications"]["post"]["parameters"];
export type ApplyEnterprisePolicyTemplateBody = NonNullable<paths["/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions/{version}/applications"]["post"]["requestBody"]>["content"]["application/json"];
export type ListEnterpriseRulesParameters = paths["/v2/enterprises/{enterprise}/rules"]["get"]["parameters"];
export type ReadEnterpriseRuleParameters = paths["/v2/enterprises/{enterprise}/rules/{name}"]["get"]["parameters"];
export type GetPersonalNotificationsParameters = paths["/v2/me/notifications"]["get"]["parameters"];
export type UpdatePersonalNotificationsParameters = paths["/v2/me/notifications"]["patch"]["parameters"];
export type UpdatePersonalNotificationsBody = NonNullable<paths["/v2/me/notifications"]["patch"]["requestBody"]>["content"]["application/json"];
export type DeleteMyNotificationGoogleLinkParameters = paths["/v2/me/orgs/{org_id}/notification-google-link"]["delete"]["parameters"];
export type StartMyNotificationGoogleLinkParameters = paths["/v2/me/orgs/{org_id}/notification-google-link"]["post"]["parameters"];
export type GetPersonalOrganizationNotificationsParameters = paths["/v2/me/orgs/{org_id}/notifications"]["get"]["parameters"];
export type UpdatePersonalOrganizationNotificationsParameters = paths["/v2/me/orgs/{org_id}/notifications"]["patch"]["parameters"];
export type UpdatePersonalOrganizationNotificationsBody = NonNullable<paths["/v2/me/orgs/{org_id}/notifications"]["patch"]["requestBody"]>["content"]["application/json"];
export type ListMySubscriptionsParameters = paths["/v2/me/orgs/{org_id}/subscriptions"]["get"]["parameters"];
export type DeleteMySubscriptionParameters = paths["/v2/me/orgs/{org_id}/subscriptions/{subject}"]["delete"]["parameters"];
export type PutMySubscriptionParameters = paths["/v2/me/orgs/{org_id}/subscriptions/{subject}"]["put"]["parameters"];
export type PutMySubscriptionBody = NonNullable<paths["/v2/me/orgs/{org_id}/subscriptions/{subject}"]["put"]["requestBody"]>["content"]["application/json"];
export type GetPersonalServiceNoticesParameters = paths["/v2/me/service-notices"]["get"]["parameters"];
export type UpdatePersonalServiceNoticesParameters = paths["/v2/me/service-notices"]["patch"]["parameters"];
export type UpdatePersonalServiceNoticesBody = NonNullable<paths["/v2/me/service-notices"]["patch"]["requestBody"]>["content"]["application/json"];
export type ListOrganizationsParameters = { path?: Record<string, never> };
export type GetOrganizationParameters = paths["/v2/orgs/{org_id}"]["get"]["parameters"];
export type ListAgentIdentitiesParameters = paths["/v2/orgs/{org_id}/agent-identities"]["get"]["parameters"];
export type DeclareAgentIdentityParameters = paths["/v2/orgs/{org_id}/agent-identities"]["post"]["parameters"];
export type DeclareAgentIdentityBody = NonNullable<paths["/v2/orgs/{org_id}/agent-identities"]["post"]["requestBody"]>["content"]["application/json"];
export type ListAgentVendorConnectionsParameters = paths["/v2/orgs/{org_id}/agent-vendor-connections"]["get"]["parameters"];
export type ListOrganizationApiKeysParameters = paths["/v2/orgs/{org_id}/api-keys"]["get"]["parameters"];
export type CreateOrganizationApiKeyParameters = paths["/v2/orgs/{org_id}/api-keys"]["post"]["parameters"];
export type CreateOrganizationApiKeyBody = NonNullable<paths["/v2/orgs/{org_id}/api-keys"]["post"]["requestBody"]>["content"]["application/json"];
export type RevokeOrganizationInventoryApiKeyParameters = paths["/v2/orgs/{org_id}/api-keys/inventory/{key_id}"]["delete"]["parameters"];
export type RevokeOrganizationApiKeyParameters = paths["/v2/orgs/{org_id}/api-keys/{key_id}"]["delete"]["parameters"];
export type GetConfigurationApprovalParameters = paths["/v2/orgs/{org_id}/approvals/{approval_id}"]["get"]["parameters"];
export type CreateAuditCadenceParameters = paths["/v2/orgs/{org_id}/audit-cadences"]["post"]["parameters"];
export type CreateAuditCadenceBody = NonNullable<paths["/v2/orgs/{org_id}/audit-cadences"]["post"]["requestBody"]>["content"]["application/json"];
export type DeleteAuditCadenceParameters = paths["/v2/orgs/{org_id}/audit-cadences/{cadence_id}"]["delete"]["parameters"];
export type UpdateAuditCadenceParameters = paths["/v2/orgs/{org_id}/audit-cadences/{cadence_id}"]["patch"]["parameters"];
export type UpdateAuditCadenceBody = NonNullable<paths["/v2/orgs/{org_id}/audit-cadences/{cadence_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type CreateAzureConnectionParameters = paths["/v2/orgs/{org_id}/azure-connections"]["post"]["parameters"];
export type CreateAzureConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/azure-connections"]["post"]["requestBody"]>["content"]["application/json"];
export type RevokeAzureConnectionParameters = paths["/v2/orgs/{org_id}/azure-connections/{connection_id}"]["delete"]["parameters"];
export type GetOrganizationBillingParameters = paths["/v2/orgs/{org_id}/billing"]["get"]["parameters"];
export type UpdateSpendLimitParameters = paths["/v2/orgs/{org_id}/billing/spend-limits"]["put"]["parameters"];
export type UpdateSpendLimitBody = NonNullable<paths["/v2/orgs/{org_id}/billing/spend-limits"]["put"]["requestBody"]>["content"]["application/json"];
export type AskCodebaseParameters = paths["/v2/orgs/{org_id}/codebase-questions"]["post"]["parameters"];
export type AskCodebaseBody = NonNullable<paths["/v2/orgs/{org_id}/codebase-questions"]["post"]["requestBody"]>["content"]["application/json"];
export type GetConfigParameters = paths["/v2/orgs/{org_id}/config"]["get"]["parameters"];
export type PatchConfigParameters = paths["/v2/orgs/{org_id}/config"]["patch"]["parameters"];
export type PatchConfigBody = NonNullable<paths["/v2/orgs/{org_id}/config"]["patch"]["requestBody"]>["content"]["application/json"];
export type ReplaceConfigParameters = paths["/v2/orgs/{org_id}/config"]["put"]["parameters"];
export type ReplaceConfigBody = NonNullable<paths["/v2/orgs/{org_id}/config"]["put"]["requestBody"]>["content"]["application/json"];
export type GetEffectiveConfigurationParameters = paths["/v2/orgs/{org_id}/config/effective"]["get"]["parameters"];
export type ListConfigurationOperationsParameters = paths["/v2/orgs/{org_id}/config/operations"]["get"]["parameters"];
export type DescribeConfigurationOperationParameters = paths["/v2/orgs/{org_id}/config/operations/{operation}"]["get"]["parameters"];
export type ListRepositoryConfigurationOverridesParameters = paths["/v2/orgs/{org_id}/config/overrides"]["get"]["parameters"];
export type PlanConfigurationParameters = paths["/v2/orgs/{org_id}/config/plan"]["post"]["parameters"];
export type PlanConfigurationBody = NonNullable<paths["/v2/orgs/{org_id}/config/plan"]["post"]["requestBody"]>["content"]["application/json"];
export type ProposeConfigurationChangeParameters = paths["/v2/orgs/{org_id}/config/proposals"]["post"]["parameters"];
export type ProposeConfigurationChangeBody = NonNullable<paths["/v2/orgs/{org_id}/config/proposals"]["post"]["requestBody"]>["content"]["application/json"];
export type GetConfigurationSchemaParameters = paths["/v2/orgs/{org_id}/config/schema"]["get"]["parameters"];
export type PlanOrganizationConfigurationParameters = paths["/v2/orgs/{org_id}/config:plan"]["post"]["parameters"];
export type PlanOrganizationConfigurationBody = NonNullable<paths["/v2/orgs/{org_id}/config:plan"]["post"]["requestBody"]>["content"]["application/json"];
export type ListOrganizationConnectionsParameters = paths["/v2/orgs/{org_id}/connections"]["get"]["parameters"];
export type CreateAwsConnectionParameters = paths["/v2/orgs/{org_id}/connections/aws"]["post"]["parameters"];
export type CreateAwsConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections/aws"]["post"]["requestBody"]>["content"]["application/json"];
export type DiscardAwsConnectionParameters = paths["/v2/orgs/{org_id}/connections/aws/{conn_id}"]["delete"]["parameters"];
export type SetAwsInstallerParameters = paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/installer"]["put"]["parameters"];
export type SetAwsInstallerBody = NonNullable<paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/installer"]["put"]["requestBody"]>["content"]["application/json"];
export type SetAwsReadsParameters = paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/reads"]["put"]["parameters"];
export type SetAwsReadsBody = NonNullable<paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/reads"]["put"]["requestBody"]>["content"]["application/json"];
export type SetAwsVersioningBucketsParameters = paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/versioning-buckets"]["put"]["parameters"];
export type SetAwsVersioningBucketsBody = NonNullable<paths["/v2/orgs/{org_id}/connections/aws/{conn_id}/versioning-buckets"]["put"]["requestBody"]>["content"]["application/json"];
export type CreateGcpConnectionParameters = paths["/v2/orgs/{org_id}/connections/gcp"]["post"]["parameters"];
export type CreateGcpConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections/gcp"]["post"]["requestBody"]>["content"]["application/json"];
export type CreateGcpEvidenceConnectionParameters = paths["/v2/orgs/{org_id}/connections/gcp/evidence"]["post"]["parameters"];
export type CreateGcpEvidenceConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections/gcp/evidence"]["post"]["requestBody"]>["content"]["application/json"];
export type RevokeGcpConnectionParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}"]["delete"]["parameters"];
export type SetGcpConnectionCredentialPathParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/credential-path"]["put"]["parameters"];
export type SetGcpConnectionCredentialPathBody = NonNullable<paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/credential-path"]["put"]["requestBody"]>["content"]["application/json"];
export type CreateCloudMonitoringIntakeParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/monitoring-intakes"]["post"]["parameters"];
export type RevokeCloudMonitoringIntakeParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/monitoring-intakes/{intake_id}"]["delete"]["parameters"];
export type WithdrawGcpEvidenceConnectionUnusedParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/unused"]["delete"]["parameters"];
export type DeclareGcpEvidenceConnectionUnusedParameters = paths["/v2/orgs/{org_id}/connections/gcp/{conn_id}/unused"]["post"]["parameters"];
export type DisconnectSlackParameters = paths["/v2/orgs/{org_id}/connections/slack"]["delete"]["parameters"];
export type ConnectSlackParameters = paths["/v2/orgs/{org_id}/connections/slack"]["put"]["parameters"];
export type ConnectSlackBody = NonNullable<paths["/v2/orgs/{org_id}/connections/slack"]["put"]["requestBody"]>["content"]["application/json"];
export type BeginCustomerSlackInstallationParameters = paths["/v2/orgs/{org_id}/connections/slack/installations"]["post"]["parameters"];
export type BeginCustomerSlackInstallationBody = NonNullable<paths["/v2/orgs/{org_id}/connections/slack/installations"]["post"]["requestBody"]>["content"]["application/json"];
export type CancelSlackInstallationParameters = paths["/v2/orgs/{org_id}/connections/slack/installations/{installation_id}"]["delete"]["parameters"];
export type SupplySlackCredentialsParameters = paths["/v2/orgs/{org_id}/connections/slack/installations/{installation_id}/credentials"]["post"]["parameters"];
export type SupplySlackCredentialsBody = NonNullable<paths["/v2/orgs/{org_id}/connections/slack/installations/{installation_id}/credentials"]["post"]["requestBody"]>["content"]["application/json"];
export type BeginSharedSlackInstallationParameters = paths["/v2/orgs/{org_id}/connections/slack/shared-installations"]["post"]["parameters"];
export type BeginSharedSlackInstallationBody = NonNullable<paths["/v2/orgs/{org_id}/connections/slack/shared-installations"]["post"]["requestBody"]>["content"]["application/json"];
export type DisconnectConnectionParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}"]["delete"]["parameters"];
export type DisconnectConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections/{connection_id}"]["delete"]["requestBody"]>["content"]["application/json"];
export type RenameAwsConnectionParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}"]["patch"]["parameters"];
export type RenameAwsConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections/{connection_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type ListAzureMonitorIntakesParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes"]["get"]["parameters"];
export type CreateAzureMonitorIntakeParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes"]["post"]["parameters"];
export type RevokeAzureMonitorIntakeParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes/{intake_id}"]["delete"]["parameters"];
export type ListCloudMonitoringIntakesParameters = paths["/v2/orgs/{org_id}/connections/{connection_id}/cloud-monitoring-intakes"]["get"]["parameters"];
export type VerifyConnectionParameters = paths["/v2/orgs/{org_id}/connections:verify"]["post"]["parameters"];
export type VerifyConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/connections:verify"]["post"]["requestBody"]>["content"]["application/json"];
export type ConnectCustomProviderParameters = paths["/v2/orgs/{org_id}/custom-provider"]["put"]["parameters"];
export type ConnectCustomProviderBody = NonNullable<paths["/v2/orgs/{org_id}/custom-provider"]["put"]["requestBody"]>["content"]["application/json"];
export type ListCustomerMcpServersParameters = paths["/v2/orgs/{org_id}/customer-mcp-servers"]["get"]["parameters"];
export type DisconnectCustomerMcpServerParameters = paths["/v2/orgs/{org_id}/customer-mcp-servers/{server_id}"]["delete"]["parameters"];
export type RevokeCustomerMcpToolParameters = paths["/v2/orgs/{org_id}/customer-mcp-servers/{server_id}/tools/{tool_id}/approval"]["delete"]["parameters"];
export type ConfirmDiscoveryParameters = paths["/v2/orgs/{org_id}/discovery/confirm"]["post"]["parameters"];
export type ConfirmDiscoveryBody = NonNullable<paths["/v2/orgs/{org_id}/discovery/confirm"]["post"]["requestBody"]>["content"]["application/json"];
export type UnlinkOrganizationEnterpriseParameters = paths["/v2/orgs/{org_id}/enterprise-link"]["delete"]["parameters"];
export type AcceptEnterpriseLinkParameters = paths["/v2/orgs/{org_id}/enterprise-link/accept"]["post"]["parameters"];
export type AcceptEnterpriseLinkBody = NonNullable<paths["/v2/orgs/{org_id}/enterprise-link/accept"]["post"]["requestBody"]>["content"]["application/json"];
export type ListInheritedEnterpriseRulesParameters = paths["/v2/orgs/{org_id}/enterprise-rules"]["get"]["parameters"];
export type ListEnvironmentsParameters = paths["/v2/orgs/{org_id}/environments"]["get"]["parameters"];
export type UpdateEnvironmentParameters = paths["/v2/orgs/{org_id}/environments/{env_id}"]["patch"]["parameters"];
export type UpdateEnvironmentBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type ClearAlarmWatchParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/alarm-watch"]["delete"]["parameters"];
export type ClearAlarmWatchBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/alarm-watch"]["delete"]["requestBody"]>["content"]["application/json"];
export type ReplaceAlarmWatchParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/alarm-watch"]["put"]["parameters"];
export type ReplaceAlarmWatchBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/alarm-watch"]["put"]["requestBody"]>["content"]["application/json"];
export type CreateCloudBuildBindingParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/cloud-build-bindings"]["post"]["parameters"];
export type CreateCloudBuildBindingBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/cloud-build-bindings"]["post"]["requestBody"]>["content"]["application/json"];
export type RetireCloudBuildBindingParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/cloud-build-bindings/{binding_id}"]["delete"]["parameters"];
export type GetEnvironmentDeliveryConfigurationParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-configuration"]["get"]["parameters"];
export type PutEnvironmentDeliveryConfigurationParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-configuration"]["put"]["parameters"];
export type PutEnvironmentDeliveryConfigurationBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-configuration"]["put"]["requestBody"]>["content"]["application/json"];
export type ClearEnvironmentDeliveryStallThresholdParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-stall-threshold"]["delete"]["parameters"];
export type SetEnvironmentDeliveryStallThresholdParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-stall-threshold"]["put"]["parameters"];
export type SetEnvironmentDeliveryStallThresholdBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-stall-threshold"]["put"]["requestBody"]>["content"]["application/json"];
export type SetDeliveryTargetGateRequirementPolicyParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirement-policies/{kind}"]["put"]["parameters"];
export type SetDeliveryTargetGateRequirementPolicyBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirement-policies/{kind}"]["put"]["requestBody"]>["content"]["application/json"];
export type AddDeliveryTargetGateRequirementParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements"]["post"]["parameters"];
export type AddDeliveryTargetGateRequirementBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements"]["post"]["requestBody"]>["content"]["application/json"];
export type GrantDeliveryTargetGateRequirementExceptionParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions"]["post"]["parameters"];
export type GrantDeliveryTargetGateRequirementExceptionBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions"]["post"]["requestBody"]>["content"]["application/json"];
export type EndDeliveryTargetGateRequirementExceptionParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions/{exception_id}/end"]["post"]["parameters"];
export type EndDeliveryTargetGateRequirementExceptionBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions/{exception_id}/end"]["post"]["requestBody"]>["content"]["application/json"];
export type WithdrawDeliveryTargetGateRequirementParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/withdraw"]["post"]["parameters"];
export type ReplaceDeployVerificationSignalsParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/deploy-verification/signals"]["put"]["parameters"];
export type ReplaceDeployVerificationSignalsBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/deploy-verification/signals"]["put"]["requestBody"]>["content"]["application/json"];
export type ClearInvestigationsChannelParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/investigations-channel"]["delete"]["parameters"];
export type SetInvestigationsChannelParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/investigations-channel"]["put"]["parameters"];
export type SetInvestigationsChannelBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/investigations-channel"]["put"]["requestBody"]>["content"]["application/json"];
export type ListPostgresCatalogBindingsParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings"]["get"]["parameters"];
export type CreatePostgresCatalogBindingParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings"]["post"]["parameters"];
export type CreatePostgresCatalogBindingBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings"]["post"]["requestBody"]>["content"]["application/json"];
export type DisablePostgresCatalogBindingParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings/{binding_id}"]["delete"]["parameters"];
export type UpdatePostgresCatalogBindingParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings/{binding_id}"]["patch"]["parameters"];
export type UpdatePostgresCatalogBindingBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings/{binding_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type UpdateEnvironmentReviewFocusParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/review-focus"]["put"]["parameters"];
export type UpdateEnvironmentReviewFocusBody = NonNullable<paths["/v2/orgs/{org_id}/environments/{env_id}/review-focus"]["put"]["requestBody"]>["content"]["application/json"];
export type GetEnvironmentSyncStatusParameters = paths["/v2/orgs/{org_id}/environments/{env_id}/sync-status"]["get"]["parameters"];
export type ClearExistingProblemChannelParameters = paths["/v2/orgs/{org_id}/existing-problems/channel"]["delete"]["parameters"];
export type SetExistingProblemChannelParameters = paths["/v2/orgs/{org_id}/existing-problems/channel"]["put"]["parameters"];
export type SetExistingProblemChannelBody = NonNullable<paths["/v2/orgs/{org_id}/existing-problems/channel"]["put"]["requestBody"]>["content"]["application/json"];
export type ListReviewCandidatesParameters = paths["/v2/orgs/{org_id}/first-review-candidates"]["get"]["parameters"];
export type ListAutomaticFixRulesParameters = paths["/v2/orgs/{org_id}/fix-rules"]["get"]["parameters"];
export type UpdateAutomaticFixRuleParameters = paths["/v2/orgs/{org_id}/fix-rules"]["put"]["parameters"];
export type UpdateAutomaticFixRuleBody = NonNullable<paths["/v2/orgs/{org_id}/fix-rules"]["put"]["requestBody"]>["content"]["application/json"];
export type RevokeAutomaticFixRuleParameters = paths["/v2/orgs/{org_id}/fix-rules/{rule_id}"]["delete"]["parameters"];
export type RevokeCloudflareWorkersConnectionParameters = paths["/v2/orgs/{org_id}/integrations/cloudflare-workers/{connection_id}"]["delete"]["parameters"];
export type StartExternalConnectionParameters = paths["/v2/orgs/{org_id}/integrations/external-connections"]["post"]["parameters"];
export type StartExternalConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/integrations/external-connections"]["post"]["requestBody"]>["content"]["application/json"];
export type DisconnectExternalConnectionParameters = paths["/v2/orgs/{org_id}/integrations/external-connections/{connection_id}"]["delete"]["parameters"];
export type SaveGithubIssuesParameters = paths["/v2/orgs/{org_id}/integrations/github-issues"]["put"]["parameters"];
export type SaveGithubIssuesBody = NonNullable<paths["/v2/orgs/{org_id}/integrations/github-issues"]["put"]["requestBody"]>["content"]["application/json"];
export type DisconnectVercelInstallationParameters = paths["/v2/orgs/{org_id}/integrations/vercel/installations/{installation_id}"]["delete"]["parameters"];
export type RevokeVercelConnectionParameters = paths["/v2/orgs/{org_id}/integrations/vercel/{connection_id}"]["delete"]["parameters"];
export type DeleteLatentRiskScheduleParameters = paths["/v2/orgs/{org_id}/latent-risk-schedules/{schedule_id}"]["delete"]["parameters"];
export type ListLearningsParameters = paths["/v2/orgs/{org_id}/learnings"]["get"]["parameters"];
export type RequestLearningDecisionHandoffParameters = paths["/v2/orgs/{org_id}/learnings/{learning_id}/decision-handoff"]["post"]["parameters"];
export type RequestLearningDecisionHandoffBody = NonNullable<paths["/v2/orgs/{org_id}/learnings/{learning_id}/decision-handoff"]["post"]["requestBody"]>["content"]["application/json"];
export type GetLearningReviewMdMoveParameters = paths["/v2/orgs/{org_id}/learnings/{learning_id}/moves/{move_id}"]["get"]["parameters"];
export type ListOrganizationMembersParameters = paths["/v2/orgs/{org_id}/members"]["get"]["parameters"];
export type GetOrganizationMemoryFileParameters = paths["/v2/orgs/{org_id}/memory/file"]["get"]["parameters"];
export type ListOrganizationMemoryParameters = paths["/v2/orgs/{org_id}/memory/tree"]["get"]["parameters"];
export type DeleteModelKeyParameters = paths["/v2/orgs/{org_id}/model-keys/{provider}"]["delete"]["parameters"];
export type PutModelKeyParameters = paths["/v2/orgs/{org_id}/model-keys/{provider}"]["put"]["parameters"];
export type PutModelKeyBody = NonNullable<paths["/v2/orgs/{org_id}/model-keys/{provider}"]["put"]["requestBody"]>["content"]["application/json"];
export type GetNotificationDefaultsParameters = paths["/v2/orgs/{org_id}/notification-defaults"]["get"]["parameters"];
export type PatchNotificationDefaultsParameters = paths["/v2/orgs/{org_id}/notification-defaults"]["patch"]["parameters"];
export type PatchNotificationDefaultsBody = NonNullable<paths["/v2/orgs/{org_id}/notification-defaults"]["patch"]["requestBody"]>["content"]["application/json"];
export type ListNotificationEmailDomainsParameters = paths["/v2/orgs/{org_id}/notification-email-domains"]["get"]["parameters"];
export type GetNotificationGoogleLinkParameters = paths["/v2/orgs/{org_id}/notification-google-link"]["get"]["parameters"];
export type PutOrganizationPremergeCheckParameters = paths["/v2/orgs/{org_id}/premerge-checks/{slug}"]["put"]["parameters"];
export type PutOrganizationPremergeCheckBody = NonNullable<paths["/v2/orgs/{org_id}/premerge-checks/{slug}"]["put"]["requestBody"]>["content"]["application/json"];
export type ListRechecksParameters = paths["/v2/orgs/{org_id}/rechecks"]["get"]["parameters"];
export type RequestRecheckParameters = paths["/v2/orgs/{org_id}/rechecks"]["post"]["parameters"];
export type RequestRecheckBody = NonNullable<paths["/v2/orgs/{org_id}/rechecks"]["post"]["requestBody"]>["content"]["application/json"];
export type RemoveOrganizationResourceParameters = paths["/v2/orgs/{org_id}/removals/{kind}/{resource_id}"]["post"]["parameters"];
export type RemoveOrganizationResourceBody = NonNullable<paths["/v2/orgs/{org_id}/removals/{kind}/{resource_id}"]["post"]["requestBody"]>["content"]["application/json"];
export type ListOrganizationConfigurationRepositoriesParameters = paths["/v2/orgs/{org_id}/repos"]["get"]["parameters"];
export type GetRepoConfigByNameParameters = paths["/v2/orgs/{org_id}/repos/config"]["get"]["parameters"];
export type ValidateNamedRepoConfigParameters = paths["/v2/orgs/{org_id}/repos/config:validate"]["post"]["parameters"];
export type ValidateNamedRepoConfigBody = NonNullable<paths["/v2/orgs/{org_id}/repos/config:validate"]["post"]["requestBody"]>["content"]["application/json"];
export type GetRepoConfigParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/config"]["get"]["parameters"];
export type PatchRepoConfigParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/config"]["patch"]["parameters"];
export type PatchRepoConfigBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/config"]["patch"]["requestBody"]>["content"]["application/json"];
export type ReplaceRepoConfigParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/config"]["put"]["parameters"];
export type ReplaceRepoConfigBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/config"]["put"]["requestBody"]>["content"]["application/json"];
export type PlanRepositoryConfigurationParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/config:plan"]["post"]["parameters"];
export type PlanRepositoryConfigurationBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/config:plan"]["post"]["requestBody"]>["content"]["application/json"];
export type ValidateRepoConfigParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/config:validate"]["post"]["parameters"];
export type ValidateRepoConfigBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/config:validate"]["post"]["requestBody"]>["content"]["application/json"];
export type UpdateRepositoryHistoryContextParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/history-context"]["put"]["parameters"];
export type UpdateRepositoryHistoryContextBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/history-context"]["put"]["requestBody"]>["content"]["application/json"];
export type PutRepositoryPremergeCheckParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/premerge-checks/{slug}"]["put"]["parameters"];
export type PutRepositoryPremergeCheckBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/premerge-checks/{slug}"]["put"]["requestBody"]>["content"]["application/json"];
export type RequestPullReviewParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/pulls/{number}/reviews"]["post"]["parameters"];
export type RequestPullReviewBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/pulls/{number}/reviews"]["post"]["requestBody"]>["content"]["application/json"];
export type DecideRepositoryReviewPreferenceParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/review-preferences/{proposal_id}/decision"]["post"]["parameters"];
export type DecideRepositoryReviewPreferenceBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/review-preferences/{proposal_id}/decision"]["post"]["requestBody"]>["content"]["application/json"];
export type FindRepositoryReviewsParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/reviews"]["get"]["parameters"];
export type RevokeScanTicketAuthorizationParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/scan-ticket-authorization"]["delete"]["parameters"];
export type GetScanTicketAuthorizationParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/scan-ticket-authorization"]["get"]["parameters"];
export type UpdateRepositoryScorecardPreferencesParameters = paths["/v2/orgs/{org_id}/repos/{repo_id}/scorecard-preferences"]["put"]["parameters"];
export type UpdateRepositoryScorecardPreferencesBody = NonNullable<paths["/v2/orgs/{org_id}/repos/{repo_id}/scorecard-preferences"]["put"]["requestBody"]>["content"]["application/json"];
export type ListRepositoryClustersParameters = paths["/v2/orgs/{org_id}/repository-clusters"]["get"]["parameters"];
export type CreateRepositoryClusterParameters = paths["/v2/orgs/{org_id}/repository-clusters"]["post"]["parameters"];
export type CreateRepositoryClusterBody = NonNullable<paths["/v2/orgs/{org_id}/repository-clusters"]["post"]["requestBody"]>["content"]["application/json"];
export type UpdateRepositoryClusterParameters = paths["/v2/orgs/{org_id}/repository-clusters/{cluster_id}"]["put"]["parameters"];
export type UpdateRepositoryClusterBody = NonNullable<paths["/v2/orgs/{org_id}/repository-clusters/{cluster_id}"]["put"]["requestBody"]>["content"]["application/json"];
export type ArchiveRepositoryClusterParameters = paths["/v2/orgs/{org_id}/repository-clusters/{cluster_id}/archive"]["post"]["parameters"];
export type ArchiveRepositoryClusterBody = NonNullable<paths["/v2/orgs/{org_id}/repository-clusters/{cluster_id}/archive"]["post"]["requestBody"]>["content"]["application/json"];
export type CreateReviewRuleParameters = paths["/v2/orgs/{org_id}/review-rules"]["post"]["parameters"];
export type CreateReviewRuleBody = NonNullable<paths["/v2/orgs/{org_id}/review-rules"]["post"]["requestBody"]>["content"]["application/json"];
export type DeleteReviewRuleParameters = paths["/v2/orgs/{org_id}/review-rules/{rule_id}"]["delete"]["parameters"];
export type DeleteReviewRuleBody = NonNullable<paths["/v2/orgs/{org_id}/review-rules/{rule_id}"]["delete"]["requestBody"]>["content"]["application/json"];
export type UpdateReviewRuleParameters = paths["/v2/orgs/{org_id}/review-rules/{rule_id}"]["patch"]["parameters"];
export type UpdateReviewRuleBody = NonNullable<paths["/v2/orgs/{org_id}/review-rules/{rule_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type ListOrganizationRolesParameters = paths["/v2/orgs/{org_id}/roles"]["get"]["parameters"];
export type CreateOrganizationRoleParameters = paths["/v2/orgs/{org_id}/roles"]["post"]["parameters"];
export type CreateOrganizationRoleBody = NonNullable<paths["/v2/orgs/{org_id}/roles"]["post"]["requestBody"]>["content"]["application/json"];
export type UpdateOrganizationRoleParameters = paths["/v2/orgs/{org_id}/roles/{role_id}"]["patch"]["parameters"];
export type UpdateOrganizationRoleBody = NonNullable<paths["/v2/orgs/{org_id}/roles/{role_id}"]["patch"]["requestBody"]>["content"]["application/json"];
export type GrantOrganizationRoleParameters = paths["/v2/orgs/{org_id}/roles/{role_id}/grants"]["post"]["parameters"];
export type GrantOrganizationRoleBody = NonNullable<paths["/v2/orgs/{org_id}/roles/{role_id}/grants"]["post"]["requestBody"]>["content"]["application/json"];
export type RevokeOrganizationRoleGrantParameters = paths["/v2/orgs/{org_id}/roles/{role_id}/grants/{grant_id}"]["delete"]["parameters"];
export type RevokeOrganizationRoleGrantBody = NonNullable<paths["/v2/orgs/{org_id}/roles/{role_id}/grants/{grant_id}"]["delete"]["requestBody"]>["content"]["application/json"];
export type ListOrganizationRulesParameters = paths["/v2/orgs/{org_id}/rules"]["get"]["parameters"];
export type ReadOrganizationRuleParameters = paths["/v2/orgs/{org_id}/rules/{name}"]["get"]["parameters"];
export type DeleteScanScheduleParameters = paths["/v2/orgs/{org_id}/scan-schedules/{schedule_id}"]["delete"]["parameters"];
export type ListScanTicketDestinationsParameters = paths["/v2/orgs/{org_id}/scan-ticket-destinations"]["get"]["parameters"];
export type CreateScanTicketDestinationParameters = paths["/v2/orgs/{org_id}/scan-ticket-destinations"]["post"]["parameters"];
export type CreateScanTicketDestinationBody = NonNullable<paths["/v2/orgs/{org_id}/scan-ticket-destinations"]["post"]["requestBody"]>["content"]["application/json"];
export type DeleteScanTicketDestinationParameters = paths["/v2/orgs/{org_id}/scan-ticket-destinations/{destination_id}"]["delete"]["parameters"];
export type UpdateScanTicketDestinationParameters = paths["/v2/orgs/{org_id}/scan-ticket-destinations/{destination_id}"]["put"]["parameters"];
export type UpdateScanTicketDestinationBody = NonNullable<paths["/v2/orgs/{org_id}/scan-ticket-destinations/{destination_id}"]["put"]["requestBody"]>["content"]["application/json"];
export type DismissScheduledReviewConfirmationParameters = paths["/v2/orgs/{org_id}/scheduled-reviews/needs-confirmation/{id}"]["delete"]["parameters"];
export type ListScimTokensParameters = paths["/v2/orgs/{org_id}/scim/tokens"]["get"]["parameters"];
export type CreateScimTokenParameters = paths["/v2/orgs/{org_id}/scim/tokens"]["post"]["parameters"];
export type RevokeScimTokenParameters = paths["/v2/orgs/{org_id}/scim/tokens/{token_id}"]["delete"]["parameters"];
export type UpdateSeatSettingsParameters = paths["/v2/orgs/{org_id}/seats"]["patch"]["parameters"];
export type UpdateSeatSettingsBody = NonNullable<paths["/v2/orgs/{org_id}/seats"]["patch"]["requestBody"]>["content"]["application/json"];
export type SetOrganizationSecretParameters = paths["/v2/orgs/{org_id}/secrets/{name}"]["put"]["parameters"];
export type SetOrganizationSecretBody = NonNullable<paths["/v2/orgs/{org_id}/secrets/{name}"]["put"]["requestBody"]>["content"]["application/json"];
export type GetActiveSecurityPolicyRevisionParameters = paths["/v2/orgs/{org_id}/security-policy"]["get"]["parameters"];
export type ListServiceAccountsParameters = paths["/v2/orgs/{org_id}/service-accounts"]["get"]["parameters"];
export type CreateServiceAccountParameters = paths["/v2/orgs/{org_id}/service-accounts"]["post"]["parameters"];
export type CreateServiceAccountBody = NonNullable<paths["/v2/orgs/{org_id}/service-accounts"]["post"]["requestBody"]>["content"]["application/json"];
export type DisableServiceAccountParameters = paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}"]["delete"]["parameters"];
export type CreateServiceAccountKeyParameters = paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}/keys"]["post"]["parameters"];
export type CreateServiceAccountKeyBody = NonNullable<paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}/keys"]["post"]["requestBody"]>["content"]["application/json"];
export type GrantServiceAccountRepositoryParameters = paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}/repository-grants"]["post"]["parameters"];
export type GrantServiceAccountRepositoryBody = NonNullable<paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}/repository-grants"]["post"]["requestBody"]>["content"]["application/json"];
export type RevokeServiceAccountGrantParameters = paths["/v2/orgs/{org_id}/service-accounts/{service_account_id}/repository-grants/{grant_id}"]["delete"]["parameters"];
export type ListSetupCandidatesParameters = paths["/v2/orgs/{org_id}/setup/candidates"]["get"]["parameters"];
export type GetSetupConversationParameters = paths["/v2/orgs/{org_id}/setup/conversation"]["get"]["parameters"];
export type SendSetupMessageParameters = paths["/v2/orgs/{org_id}/setup/messages"]["post"]["parameters"];
export type SendSetupMessageBody = NonNullable<paths["/v2/orgs/{org_id}/setup/messages"]["post"]["requestBody"]>["content"]["application/json"];
export type GetSetupStatusParameters = paths["/v2/orgs/{org_id}/setup/status"]["get"]["parameters"];
export type GetOrganizationSsoStatusParameters = paths["/v2/orgs/{org_id}/sso"]["get"]["parameters"];
export type ConfigureOrganizationSsoParameters = paths["/v2/orgs/{org_id}/sso"]["put"]["parameters"];
export type ConfigureOrganizationSsoBody = NonNullable<paths["/v2/orgs/{org_id}/sso"]["put"]["requestBody"]>["content"]["application/json"];
export type DisableOrganizationSsoEnforcementParameters = paths["/v2/orgs/{org_id}/sso/enforcement"]["delete"]["parameters"];
export type EnableOrganizationSsoEnforcementParameters = paths["/v2/orgs/{org_id}/sso/enforcement"]["put"]["parameters"];
export type EnableOrganizationSsoEnforcementBody = NonNullable<paths["/v2/orgs/{org_id}/sso/enforcement"]["put"]["requestBody"]>["content"]["application/json"];
export type CreateOrganizationEnterpriseSsoConnectionParameters = paths["/v2/orgs/{org_id}/sso/enterprise-connection"]["post"]["parameters"];
export type CreateOrganizationEnterpriseSsoConnectionBody = NonNullable<paths["/v2/orgs/{org_id}/sso/enterprise-connection"]["post"]["requestBody"]>["content"]["application/json"];
export type IssueSsoDomainChallengeParameters = paths["/v2/orgs/{org_id}/sso/enterprise-connection/domain-challenges"]["post"]["parameters"];
export type IssueSsoDomainChallengeBody = NonNullable<paths["/v2/orgs/{org_id}/sso/enterprise-connection/domain-challenges"]["post"]["requestBody"]>["content"]["application/json"];
export type ReadOrganizationStatusParameters = paths["/v2/orgs/{org_id}/status"]["get"]["parameters"];
export type ConnectTelemetryParameters = paths["/v2/orgs/{org_id}/telemetry-connections"]["post"]["parameters"];
export type ConnectTelemetryBody = NonNullable<paths["/v2/orgs/{org_id}/telemetry-connections"]["post"]["requestBody"]>["content"]["application/json"];
export type DisconnectTelemetryParameters = paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}"]["delete"]["parameters"];
export type ReplaceTelemetryCredentialsParameters = paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}/credentials"]["put"]["parameters"];
export type ReplaceTelemetryCredentialsBody = NonNullable<paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}/credentials"]["put"]["requestBody"]>["content"]["application/json"];
export type LinkTelemetryEnvironmentParameters = paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}/environments"]["post"]["parameters"];
export type LinkTelemetryEnvironmentBody = NonNullable<paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}/environments"]["post"]["requestBody"]>["content"]["application/json"];
export type UnlinkTelemetryEnvironmentParameters = paths["/v2/orgs/{org_id}/telemetry-connections/{connection_id}/environments/{environment_id}"]["delete"]["parameters"];

export class Operations {
  constructor(private readonly invoke: Invoke) {}

  getAgentSession(parameters: GetAgentSessionParameters): Promise<components["schemas"]["AgentSession"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/agent-sessions/{session_id}", parameters);
  }

  getFinding(parameters: GetFindingParameters): Promise<components["schemas"]["CustomerFinding"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/findings/{finding_id}", parameters);
  }

  getAgentSessionPrompt(parameters: GetAgentSessionPromptParameters): Promise<components["schemas"]["AgentSessionPrompt"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/findings/{finding_id}/agent-session-prompt", parameters);
  }

  startAgentSession(parameters: StartAgentSessionParameters, body: StartAgentSessionBody): Promise<components["schemas"]["AgentSession"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/findings/{finding_id}/agent-sessions", parameters, body);
  }

  getFindingFixPrompt(parameters: GetFindingFixPromptParameters): Promise<components["schemas"]["FindingFixPrompt"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/findings/{finding_id}/fix-prompt", parameters);
  }

  resolveSourceRepository(parameters: ResolveSourceRepositoryParameters): Promise<components["schemas"]["RepositoryAddress"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/repositories/source", parameters);
  }

  requestCommitReview(parameters: RequestCommitReviewParameters, body: RequestCommitReviewBody): Promise<components["schemas"]["CommitReviewResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/commit-reviews", parameters, body);
  }

  getCommitDeployVerifications(parameters: GetCommitDeployVerificationsParameters): Promise<components["schemas"]["CommitDeployVerifications"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/repositories/{repo_id}/commits/{commit_sha}/deploy-verifications", parameters);
  }

  uploadCoverageReports(parameters: UploadCoverageReportsParameters, body: UploadCoverageReportsBody): Promise<components["schemas"]["CoverageUploadResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/coverage-reports", parameters, body);
  }

  requestFileReview(parameters: RequestFileReviewParameters, body: RequestFileReviewBody): Promise<components["schemas"]["FileReviewResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/file-reviews", parameters, body);
  }

  requestPatchReview(parameters: RequestPatchReviewParameters, body: RequestPatchReviewBody): Promise<components["schemas"]["PatchReviewResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/patch-reviews", parameters, body);
  }

  requestReview(parameters: RequestReviewParameters, body?: RequestReviewBody): Promise<components["schemas"]["RunNowResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/pull-requests/{number}/review", parameters, body);
  }

  getReviewGuidance(parameters: GetReviewGuidanceParameters): Promise<components["schemas"]["RepositoryGuidance"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/repositories/{repo_id}/review-guidance", parameters);
  }

  requestScan(parameters: RequestScanParameters, body: RequestScanBody): Promise<components["schemas"]["ScanResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/repositories/{repo_id}/scans", parameters, body);
  }

  listRepositories(parameters: ListRepositoriesParameters): Promise<components["schemas"]["RepositoryNames"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/repository-names", parameters);
  }

  listReviews(parameters: ListReviewsParameters): Promise<components["schemas"]["ReviewPage"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews", parameters);
  }

  getDeploymentReview(parameters: GetDeploymentReviewParameters): Promise<components["schemas"]["CustomerReviewDetail"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/deployments/{public_key}", parameters);
  }

  listPullRequestReviews(parameters: ListPullRequestReviewsParameters): Promise<components["schemas"]["ReviewPage"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/pr/{repository}/{pull_request_number}", parameters);
  }

  getPullRequestReview(parameters: GetPullRequestReviewParameters): Promise<components["schemas"]["CustomerReviewDetail"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/pr/{repository}/{pull_request_number}/runs/{run_number}", parameters);
  }

  getReview(parameters: GetReviewParameters): Promise<components["schemas"]["CustomerReviewDetail"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/{review_id}", parameters);
  }

  getAssessment(parameters: GetAssessmentParameters): Promise<components["schemas"]["CustomerAssessmentDetail"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/{review_id}/assessments/{assessment_id}", parameters);
  }

  rerunReview(parameters: RerunReviewParameters): Promise<components["schemas"]["RerunResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/reviews/{review_id}/rerun", parameters);
  }

  getReviewRouting(parameters: GetReviewRoutingParameters): Promise<components["schemas"]["ReviewRoutingView"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/{review_id}/routing", parameters);
  }

  getReviewRulesApplied(parameters: GetReviewRulesAppliedParameters): Promise<components["schemas"]["ReviewRulesApplied"]> {
    return this.invoke("GET", "/api/v1/organizations/{org_id}/reviews/{review_id}/rules-applied", parameters);
  }

  stopReview(parameters: StopReviewParameters): Promise<components["schemas"]["StopResponse"]> {
    return this.invoke("POST", "/api/v1/organizations/{org_id}/reviews/{review_id}/stop", parameters);
  }

  planEnterpriseConfiguration(parameters: PlanEnterpriseConfigurationParameters, body: PlanEnterpriseConfigurationBody): Promise<components["schemas"]["EnterpriseConfigurationPlan"]> {
    return this.invoke("POST", "/api/v2/enterprises/{enterprise_id}/config:plan", parameters, body);
  }

  listEnterpriseOrganizations(parameters: ListEnterpriseOrganizationsParameters): Promise<components["schemas"]["EnterpriseOrganizationPage"]> {
    return this.invoke("GET", "/api/v2/enterprises/{enterprise_id}/organizations", parameters);
  }

  putOrganizationSecret(parameters: PutOrganizationSecretParameters, body: PutOrganizationSecretBody): Promise<components["schemas"]["StoredSecret"]> {
    return this.invoke("PUT", "/api/v2/organizations/{org_id}/secrets/{name}", parameters, body);
  }

  readEnterpriseApproval(parameters: ReadEnterpriseApprovalParameters): Promise<components["schemas"]["EnterpriseConfigurationApproval"]> {
    return this.invoke("GET", "/v2/enterprises/{enterprise}/approvals/{approval_id}", parameters);
  }

  readEnterpriseConfig(parameters: ReadEnterpriseConfigParameters): Promise<RevisionResponse<components["schemas"]["EnterpriseConfiguration"]>> {
    return this.invoke("GET", "/v2/enterprises/{enterprise}/config", parameters, undefined, { etag: true });
  }

  getEnterpriseConfigurationSchema(parameters: GetEnterpriseConfigurationSchemaParameters): Promise<components["schemas"]["ConfigurationSchema"]> {
    return this.invoke("GET", "/v2/enterprises/{enterprise}/config/schema", parameters);
  }

  inviteEnterpriseOrganization(parameters: InviteEnterpriseOrganizationParameters, body: InviteEnterpriseOrganizationBody): Promise<components["schemas"]["InvitationView"]> {
    return this.invoke("POST", "/v2/enterprises/{enterprise}/organizations", parameters, body);
  }

  unlinkEnterpriseOrganization(parameters: UnlinkEnterpriseOrganizationParameters): Promise<components["schemas"]["EnterpriseLinkEnded"]> {
    return this.invoke("DELETE", "/v2/enterprises/{enterprise}/organizations/{organization_id}", parameters);
  }

  createEnterprisePolicyTemplate(parameters: CreateEnterprisePolicyTemplateParameters, body: CreateEnterprisePolicyTemplateBody): Promise<components["schemas"]["PolicyTemplateView"]> {
    return this.invoke("POST", "/v2/enterprises/{enterprise}/policy-templates", parameters, body);
  }

  createEnterprisePolicyTemplateVersion(parameters: CreateEnterprisePolicyTemplateVersionParameters, body: CreateEnterprisePolicyTemplateVersionBody): Promise<components["schemas"]["PolicyTemplateView"]> {
    return this.invoke("POST", "/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions", parameters, body);
  }

  applyEnterprisePolicyTemplate(parameters: ApplyEnterprisePolicyTemplateParameters, body: ApplyEnterprisePolicyTemplateBody): Promise<components["schemas"]["PolicyApplicationsView"]> {
    return this.invoke("POST", "/v2/enterprises/{enterprise}/policy-templates/{template_id}/versions/{version}/applications", parameters, body);
  }

  listEnterpriseRules(parameters: ListEnterpriseRulesParameters): Promise<components["schemas"]["EnterpriseRulePage"]> {
    return this.invoke("GET", "/v2/enterprises/{enterprise}/rules", parameters);
  }

  readEnterpriseRule(parameters: ReadEnterpriseRuleParameters): Promise<RevisionResponse<components["schemas"]["EnterpriseRule"]>> {
    return this.invoke("GET", "/v2/enterprises/{enterprise}/rules/{name}", parameters, undefined, { etag: true });
  }

  getPersonalNotifications(parameters: GetPersonalNotificationsParameters): Promise<RevisionResponse<components["schemas"]["PersonalNotifications"]>> {
    return this.invoke("GET", "/v2/me/notifications", parameters, undefined, { etag: true });
  }

  updatePersonalNotifications(parameters: UpdatePersonalNotificationsParameters, body: UpdatePersonalNotificationsBody): Promise<RevisionResponse<components["schemas"]["PersonalNotifications"]>> {
    return this.invoke("PATCH", "/v2/me/notifications", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] }, etag: true });
  }

  deleteMyNotificationGoogleLink(parameters: DeleteMyNotificationGoogleLinkParameters): Promise<components["schemas"]["NotificationGoogleStatus"]> {
    return this.invoke("DELETE", "/v2/me/orgs/{org_id}/notification-google-link", parameters);
  }

  startMyNotificationGoogleLink(parameters: StartMyNotificationGoogleLinkParameters): Promise<components["schemas"]["NotificationGoogleConsent"]> {
    return this.invoke("POST", "/v2/me/orgs/{org_id}/notification-google-link", parameters);
  }

  getPersonalOrganizationNotifications(parameters: GetPersonalOrganizationNotificationsParameters): Promise<RevisionResponse<components["schemas"]["PersonalNotificationSettings"]>> {
    return this.invoke("GET", "/v2/me/orgs/{org_id}/notifications", parameters, undefined, { etag: true });
  }

  updatePersonalOrganizationNotifications(parameters: UpdatePersonalOrganizationNotificationsParameters, body: UpdatePersonalOrganizationNotificationsBody): Promise<RevisionResponse<components["schemas"]["PersonalNotificationRevision"]>> {
    return this.invoke("PATCH", "/v2/me/orgs/{org_id}/notifications", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  listMySubscriptions(parameters: ListMySubscriptionsParameters): Promise<components["schemas"]["PersonalSubscriptionPage"]> {
    return this.invoke("GET", "/v2/me/orgs/{org_id}/subscriptions", parameters);
  }

  deleteMySubscription(parameters: DeleteMySubscriptionParameters): Promise<components["schemas"]["DeletedPersonalSubscription"]> {
    return this.invoke("DELETE", "/v2/me/orgs/{org_id}/subscriptions/{subject}", parameters, undefined, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  putMySubscription(parameters: PutMySubscriptionParameters, body: PutMySubscriptionBody): Promise<RevisionResponse<components["schemas"]["PersonalSubscription"]>> {
    return this.invoke("PUT", "/v2/me/orgs/{org_id}/subscriptions/{subject}", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "If-None-Match": parameters.header?.["If-None-Match"] }, etag: true });
  }

  getPersonalServiceNotices(parameters: GetPersonalServiceNoticesParameters): Promise<RevisionResponse<components["schemas"]["PersonalServiceNotices"]>> {
    return this.invoke("GET", "/v2/me/service-notices", parameters, undefined, { etag: true });
  }

  updatePersonalServiceNotices(parameters: UpdatePersonalServiceNoticesParameters, body: UpdatePersonalServiceNoticesBody): Promise<RevisionResponse<components["schemas"]["PersonalServiceNotices"]>> {
    return this.invoke("PATCH", "/v2/me/service-notices", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] }, etag: true });
  }

  listOrganizations(parameters: ListOrganizationsParameters = {}): Promise<components["schemas"]["ApprovedOrganizations"]> {
    return this.invoke("GET", "/v2/orgs", parameters);
  }

  getOrganization(parameters: GetOrganizationParameters): Promise<components["schemas"]["OrganizationSummary"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}", parameters);
  }

  listAgentIdentities(parameters: ListAgentIdentitiesParameters): Promise<components["schemas"]["AgentIdentities"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/agent-identities", parameters);
  }

  declareAgentIdentity(parameters: DeclareAgentIdentityParameters, body: DeclareAgentIdentityBody): Promise<components["schemas"]["AgentIdentities"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/agent-identities", parameters, body);
  }

  listAgentVendorConnections(parameters: ListAgentVendorConnectionsParameters): Promise<components["schemas"]["AgentVendorConnectionPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/agent-vendor-connections", parameters);
  }

  listOrganizationApiKeys(parameters: ListOrganizationApiKeysParameters): Promise<components["schemas"]["OrganizationApiKeyPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/api-keys", parameters);
  }

  createOrganizationApiKey(parameters: CreateOrganizationApiKeyParameters, body: CreateOrganizationApiKeyBody): Promise<components["schemas"]["OrganizationApiKeyReceipt"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/api-keys", parameters, body, { headers: { "Idempotency-Key": parameters.header?.["Idempotency-Key"] } });
  }

  revokeOrganizationInventoryApiKey(parameters: RevokeOrganizationInventoryApiKeyParameters): Promise<components["schemas"]["OrganizationApiKeyRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/api-keys/inventory/{key_id}", parameters);
  }

  revokeOrganizationApiKey(parameters: RevokeOrganizationApiKeyParameters): Promise<components["schemas"]["OrganizationApiKeyRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/api-keys/{key_id}", parameters);
  }

  getConfigurationApproval(parameters: GetConfigurationApprovalParameters): Promise<components["schemas"]["ConfigurationApproval"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/approvals/{approval_id}", parameters);
  }

  createAuditCadence(parameters: CreateAuditCadenceParameters, body: CreateAuditCadenceBody): Promise<components["schemas"]["AuditCadenceMutationView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/audit-cadences", parameters, body);
  }

  deleteAuditCadence(parameters: DeleteAuditCadenceParameters): Promise<components["schemas"]["AuditCadenceDeleted"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/audit-cadences/{cadence_id}", parameters);
  }

  updateAuditCadence(parameters: UpdateAuditCadenceParameters, body: UpdateAuditCadenceBody): Promise<components["schemas"]["AuditCadenceMutationView"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/audit-cadences/{cadence_id}", parameters, body);
  }

  createAzureConnection(parameters: CreateAzureConnectionParameters, body: CreateAzureConnectionBody): Promise<components["schemas"]["AzureConnection"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/azure-connections", parameters, body);
  }

  revokeAzureConnection(parameters: RevokeAzureConnectionParameters): Promise<components["schemas"]["AzureRevocation"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/azure-connections/{connection_id}", parameters);
  }

  getOrganizationBilling(parameters: GetOrganizationBillingParameters): Promise<components["schemas"]["OrganizationBilling"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/billing", parameters);
  }

  updateSpendLimit(parameters: UpdateSpendLimitParameters, body: UpdateSpendLimitBody): Promise<components["schemas"]["SpendLimitsView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/billing/spend-limits", parameters, body);
  }

  askCodebase(parameters: AskCodebaseParameters, body: AskCodebaseBody): Promise<components["schemas"]["CodebaseQuestionResponse"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/codebase-questions", parameters, body);
  }

  getConfig(parameters: GetConfigParameters): Promise<components["schemas"]["Configuration"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config", parameters);
  }

  getConfigWithRevision(parameters: GetConfigParameters): Promise<RevisionResponse<components["schemas"]["Configuration"]>> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config", parameters, undefined, { etag: true });
  }

  patchConfig(parameters: PatchConfigParameters, body: PatchConfigBody): Promise<RevisionResponse<components["schemas"]["ConfigurationApplyReceipt"]>> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/config", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  replaceConfig(parameters: ReplaceConfigParameters, body: ReplaceConfigBody): Promise<RevisionResponse<components["schemas"]["ConfigurationApplyReceipt"]>> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/config", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  getEffectiveConfiguration(parameters: GetEffectiveConfigurationParameters): Promise<components["schemas"]["EffectiveConfiguration"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config/effective", parameters);
  }

  listConfigurationOperations(parameters: ListConfigurationOperationsParameters): Promise<components["schemas"]["ConfigurationOperationList"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config/operations", parameters);
  }

  describeConfigurationOperation(parameters: DescribeConfigurationOperationParameters): Promise<components["schemas"]["ConfigurationOperationDescription"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config/operations/{operation}", parameters);
  }

  listRepositoryConfigurationOverrides(parameters: ListRepositoryConfigurationOverridesParameters): Promise<components["schemas"]["RepositoryConfigurationOverrides"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config/overrides", parameters);
  }

  planConfiguration(parameters: PlanConfigurationParameters, body: PlanConfigurationBody): Promise<components["schemas"]["ConfigurationPlan"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/config/plan", parameters, body);
  }

  proposeConfigurationChange(parameters: ProposeConfigurationChangeParameters, body: ProposeConfigurationChangeBody): Promise<components["schemas"]["ConfigurationChangeProposal"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/config/proposals", parameters, body);
  }

  getConfigurationSchema(parameters: GetConfigurationSchemaParameters): Promise<components["schemas"]["ConfigurationSchema"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/config/schema", parameters);
  }

  planOrganizationConfiguration(parameters: PlanOrganizationConfigurationParameters, body: PlanOrganizationConfigurationBody): Promise<components["schemas"]["ConfigurationPlan"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/config:plan", parameters, body);
  }

  listOrganizationConnections(parameters: ListOrganizationConnectionsParameters): Promise<components["schemas"]["OrganizationConnections"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/connections", parameters);
  }

  createAwsConnection(parameters: CreateAwsConnectionParameters, body?: CreateAwsConnectionBody): Promise<components["schemas"]["AwsConnectionView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/aws", parameters, body);
  }

  discardAwsConnection(parameters: DiscardAwsConnectionParameters): Promise<components["schemas"]["DiscardAwsConnectionReceipt"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/aws/{conn_id}", parameters, undefined, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  setAwsInstaller(parameters: SetAwsInstallerParameters, body: SetAwsInstallerBody): Promise<components["schemas"]["AwsConnectionView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/connections/aws/{conn_id}/installer", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  setAwsReads(parameters: SetAwsReadsParameters, body: SetAwsReadsBody): Promise<components["schemas"]["AwsConnectionView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/connections/aws/{conn_id}/reads", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  setAwsVersioningBuckets(parameters: SetAwsVersioningBucketsParameters, body: SetAwsVersioningBucketsBody): Promise<components["schemas"]["AwsConnectionView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/connections/aws/{conn_id}/versioning-buckets", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  createGcpConnection(parameters: CreateGcpConnectionParameters, body: CreateGcpConnectionBody): Promise<components["schemas"]["GcpConnection"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/gcp", parameters, body);
  }

  createGcpEvidenceConnection(parameters: CreateGcpEvidenceConnectionParameters, body: CreateGcpEvidenceConnectionBody): Promise<components["schemas"]["GcpEvidenceConnection"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/gcp/evidence", parameters, body);
  }

  revokeGcpConnection(parameters: RevokeGcpConnectionParameters): Promise<components["schemas"]["GcpConnectionChanged"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/gcp/{conn_id}", parameters);
  }

  setGcpConnectionCredentialPath(parameters: SetGcpConnectionCredentialPathParameters, body: SetGcpConnectionCredentialPathBody): Promise<components["schemas"]["GcpConnectionChanged"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/connections/gcp/{conn_id}/credential-path", parameters, body);
  }

  createCloudMonitoringIntake(parameters: CreateCloudMonitoringIntakeParameters): Promise<components["schemas"]["CloudMonitoringIntakeIssued"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/gcp/{conn_id}/monitoring-intakes", parameters);
  }

  revokeCloudMonitoringIntake(parameters: RevokeCloudMonitoringIntakeParameters): Promise<components["schemas"]["CloudMonitoringIntakeRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/gcp/{conn_id}/monitoring-intakes/{intake_id}", parameters);
  }

  withdrawGcpEvidenceConnectionUnused(parameters: WithdrawGcpEvidenceConnectionUnusedParameters): Promise<components["schemas"]["GcpConnectionChanged"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/gcp/{conn_id}/unused", parameters);
  }

  declareGcpEvidenceConnectionUnused(parameters: DeclareGcpEvidenceConnectionUnusedParameters): Promise<components["schemas"]["GcpConnectionChanged"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/gcp/{conn_id}/unused", parameters);
  }

  disconnectSlack(parameters: DisconnectSlackParameters): Promise<components["schemas"]["SlackIntegrationView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/slack", parameters);
  }

  connectSlack(parameters: ConnectSlackParameters, body: ConnectSlackBody): Promise<components["schemas"]["SlackIntegrationView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/connections/slack", parameters, body);
  }

  beginCustomerSlackInstallation(parameters: BeginCustomerSlackInstallationParameters, body: BeginCustomerSlackInstallationBody): Promise<components["schemas"]["SlackInstallation"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/slack/installations", parameters, body);
  }

  cancelSlackInstallation(parameters: CancelSlackInstallationParameters): Promise<components["schemas"]["SlackInstallationCancelled"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/slack/installations/{installation_id}", parameters);
  }

  supplySlackCredentials(parameters: SupplySlackCredentialsParameters, body: SupplySlackCredentialsBody): Promise<components["schemas"]["SlackCredentialsAccepted"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/slack/installations/{installation_id}/credentials", parameters, body);
  }

  beginSharedSlackInstallation(parameters: BeginSharedSlackInstallationParameters, body: BeginSharedSlackInstallationBody): Promise<components["schemas"]["SlackInstallation"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/slack/shared-installations", parameters, body);
  }

  disconnectConnection(parameters: DisconnectConnectionParameters, body: DisconnectConnectionBody): Promise<components["schemas"]["DisconnectReceipt"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/{connection_id}", parameters, body, { headers: { "Idempotency-Key": parameters.header?.["Idempotency-Key"] } });
  }

  renameAwsConnection(parameters: RenameAwsConnectionParameters, body: RenameAwsConnectionBody): Promise<RevisionResponse<components["schemas"]["AwsConnectionRenameReceipt"]>> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/connections/{connection_id}", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  listAzureMonitorIntakes(parameters: ListAzureMonitorIntakesParameters): Promise<components["schemas"]["AzureMonitorIntakePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes", parameters);
  }

  createAzureMonitorIntake(parameters: CreateAzureMonitorIntakeParameters): Promise<components["schemas"]["AzureMonitorIntakeIssued"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes", parameters);
  }

  revokeAzureMonitorIntake(parameters: RevokeAzureMonitorIntakeParameters): Promise<components["schemas"]["AzureRevocation"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/connections/{connection_id}/azure-monitor-intakes/{intake_id}", parameters);
  }

  listCloudMonitoringIntakes(parameters: ListCloudMonitoringIntakesParameters): Promise<components["schemas"]["CloudMonitoringIntakePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/connections/{connection_id}/cloud-monitoring-intakes", parameters);
  }

  verifyConnection(parameters: VerifyConnectionParameters, body: VerifyConnectionBody): Promise<components["schemas"]["ApprovedVerification"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/connections:verify", parameters, body, { headers: { "Idempotency-Key": parameters.header?.["Idempotency-Key"] } });
  }

  connectCustomProvider(parameters: ConnectCustomProviderParameters, body: ConnectCustomProviderBody): Promise<components["schemas"]["CustomProviderConnection"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/custom-provider", parameters, body);
  }

  listCustomerMcpServers(parameters: ListCustomerMcpServersParameters): Promise<components["schemas"]["CustomerMcpServerPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/customer-mcp-servers", parameters);
  }

  disconnectCustomerMcpServer(parameters: DisconnectCustomerMcpServerParameters): Promise<components["schemas"]["IntegrationDisconnected"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/customer-mcp-servers/{server_id}", parameters);
  }

  revokeCustomerMcpTool(parameters: RevokeCustomerMcpToolParameters): Promise<components["schemas"]["IntegrationRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/customer-mcp-servers/{server_id}/tools/{tool_id}/approval", parameters);
  }

  confirmDiscovery(parameters: ConfirmDiscoveryParameters, body: ConfirmDiscoveryBody): Promise<components["schemas"]["ConfirmResponse"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/discovery/confirm", parameters, body);
  }

  unlinkOrganizationEnterprise(parameters: UnlinkOrganizationEnterpriseParameters): Promise<components["schemas"]["EnterpriseLinkEnded"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/enterprise-link", parameters);
  }

  acceptEnterpriseLink(parameters: AcceptEnterpriseLinkParameters, body: AcceptEnterpriseLinkBody): Promise<components["schemas"]["AcceptedEnterpriseLink"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/enterprise-link/accept", parameters, body);
  }

  listInheritedEnterpriseRules(parameters: ListInheritedEnterpriseRulesParameters): Promise<components["schemas"]["InheritedRulePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/enterprise-rules", parameters);
  }

  listEnvironments(parameters: ListEnvironmentsParameters): Promise<components["schemas"]["EnvironmentListResponse"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/environments", parameters);
  }

  updateEnvironment(parameters: UpdateEnvironmentParameters, body: UpdateEnvironmentBody): Promise<components["schemas"]["EnvironmentDetail"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/environments/{env_id}", parameters, body);
  }

  clearAlarmWatch(parameters: ClearAlarmWatchParameters, body: ClearAlarmWatchBody): Promise<components["schemas"]["AlarmWatchView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/environments/{env_id}/alarm-watch", parameters, body);
  }

  replaceAlarmWatch(parameters: ReplaceAlarmWatchParameters, body: ReplaceAlarmWatchBody): Promise<components["schemas"]["AlarmWatchView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/alarm-watch", parameters, body);
  }

  createCloudBuildBinding(parameters: CreateCloudBuildBindingParameters, body: CreateCloudBuildBindingBody): Promise<components["schemas"]["CreatedBinding"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/cloud-build-bindings", parameters, body);
  }

  retireCloudBuildBinding(parameters: RetireCloudBuildBindingParameters): Promise<components["schemas"]["CloudBuildBindingRetired"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/environments/{env_id}/cloud-build-bindings/{binding_id}", parameters);
  }

  getEnvironmentDeliveryConfiguration(parameters: GetEnvironmentDeliveryConfigurationParameters): Promise<components["schemas"]["DeliveryConfigurationV2"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/environments/{env_id}/delivery-configuration", parameters);
  }

  putEnvironmentDeliveryConfiguration(parameters: PutEnvironmentDeliveryConfigurationParameters, body: PutEnvironmentDeliveryConfigurationBody): Promise<components["schemas"]["DeliveryConfigurationV2"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/delivery-configuration", parameters, body);
  }

  clearEnvironmentDeliveryStallThreshold(parameters: ClearEnvironmentDeliveryStallThresholdParameters): Promise<components["schemas"]["DeliveryStallThreshold"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/environments/{env_id}/delivery-stall-threshold", parameters);
  }

  setEnvironmentDeliveryStallThreshold(parameters: SetEnvironmentDeliveryStallThresholdParameters, body: SetEnvironmentDeliveryStallThresholdBody): Promise<components["schemas"]["DeliveryStallThreshold"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/delivery-stall-threshold", parameters, body);
  }

  setDeliveryTargetGateRequirementPolicy(parameters: SetDeliveryTargetGateRequirementPolicyParameters, body: SetDeliveryTargetGateRequirementPolicyBody): Promise<components["schemas"]["GateRequirementPolicy"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirement-policies/{kind}", parameters, body);
  }

  addDeliveryTargetGateRequirement(parameters: AddDeliveryTargetGateRequirementParameters, body: AddDeliveryTargetGateRequirementBody): Promise<components["schemas"]["GateRequirementEntry"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements", parameters, body);
  }

  grantDeliveryTargetGateRequirementException(parameters: GrantDeliveryTargetGateRequirementExceptionParameters, body: GrantDeliveryTargetGateRequirementExceptionBody): Promise<components["schemas"]["GateRequirementException"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions", parameters, body);
  }

  endDeliveryTargetGateRequirementException(parameters: EndDeliveryTargetGateRequirementExceptionParameters, body: EndDeliveryTargetGateRequirementExceptionBody): Promise<components["schemas"]["GateRequirementException"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/exceptions/{exception_id}/end", parameters, body);
  }

  withdrawDeliveryTargetGateRequirement(parameters: WithdrawDeliveryTargetGateRequirementParameters): Promise<components["schemas"]["GateRequirementEntry"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/delivery-targets/{target_id}/gate-requirements/{entry_id}/withdraw", parameters);
  }

  replaceDeployVerificationSignals(parameters: ReplaceDeployVerificationSignalsParameters, body: ReplaceDeployVerificationSignalsBody): Promise<components["schemas"]["DeploySignalsResponse"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/deploy-verification/signals", parameters, body);
  }

  clearInvestigationsChannel(parameters: ClearInvestigationsChannelParameters): Promise<components["schemas"]["InvestigationsChannelView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/environments/{env_id}/investigations-channel", parameters);
  }

  setInvestigationsChannel(parameters: SetInvestigationsChannelParameters, body: SetInvestigationsChannelBody): Promise<components["schemas"]["InvestigationsChannelView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/investigations-channel", parameters, body);
  }

  listPostgresCatalogBindings(parameters: ListPostgresCatalogBindingsParameters): Promise<components["schemas"]["PostgresCatalogBindingPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings", parameters);
  }

  createPostgresCatalogBinding(parameters: CreatePostgresCatalogBindingParameters, body: CreatePostgresCatalogBindingBody): Promise<components["schemas"]["RevisionedPostgresCatalogBinding"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings", parameters, body, { headers: { "Idempotency-Key": parameters.header?.["Idempotency-Key"] } });
  }

  disablePostgresCatalogBinding(parameters: DisablePostgresCatalogBindingParameters): Promise<components["schemas"]["PostgresCatalogBindingDisabled"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings/{binding_id}", parameters, undefined, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  updatePostgresCatalogBinding(parameters: UpdatePostgresCatalogBindingParameters, body: UpdatePostgresCatalogBindingBody): Promise<components["schemas"]["RevisionedPostgresCatalogBinding"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/environments/{env_id}/postgres-catalog-bindings/{binding_id}", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"] } });
  }

  updateEnvironmentReviewFocus(parameters: UpdateEnvironmentReviewFocusParameters, body: UpdateEnvironmentReviewFocusBody): Promise<components["schemas"]["ReviewFocus"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/environments/{env_id}/review-focus", parameters, body);
  }

  getEnvironmentSyncStatus(parameters: GetEnvironmentSyncStatusParameters): Promise<components["schemas"]["EnvironmentSyncStatusResponse"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/environments/{env_id}/sync-status", parameters);
  }

  clearExistingProblemChannel(parameters: ClearExistingProblemChannelParameters): Promise<components["schemas"]["ExistingProblemChannelView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/existing-problems/channel", parameters);
  }

  setExistingProblemChannel(parameters: SetExistingProblemChannelParameters, body: SetExistingProblemChannelBody): Promise<components["schemas"]["ExistingProblemChannelView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/existing-problems/channel", parameters, body);
  }

  listReviewCandidates(parameters: ListReviewCandidatesParameters): Promise<components["schemas"]["ReviewCandidates"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/first-review-candidates", parameters);
  }

  listAutomaticFixRules(parameters: ListAutomaticFixRulesParameters): Promise<components["schemas"]["AutomaticFixRulePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/fix-rules", parameters);
  }

  updateAutomaticFixRule(parameters: UpdateAutomaticFixRuleParameters, body: UpdateAutomaticFixRuleBody): Promise<components["schemas"]["FixRule"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/fix-rules", parameters, body);
  }

  revokeAutomaticFixRule(parameters: RevokeAutomaticFixRuleParameters): Promise<components["schemas"]["RevokedAutomaticFixRule"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/fix-rules/{rule_id}", parameters);
  }

  revokeCloudflareWorkersConnection(parameters: RevokeCloudflareWorkersConnectionParameters): Promise<components["schemas"]["IntegrationRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/integrations/cloudflare-workers/{connection_id}", parameters);
  }

  startExternalConnection(parameters: StartExternalConnectionParameters, body: StartExternalConnectionBody): Promise<components["schemas"]["Started"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/integrations/external-connections", parameters, body);
  }

  disconnectExternalConnection(parameters: DisconnectExternalConnectionParameters): Promise<components["schemas"]["IntegrationDisconnected"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/integrations/external-connections/{connection_id}", parameters);
  }

  saveGithubIssues(parameters: SaveGithubIssuesParameters, body: SaveGithubIssuesBody): Promise<components["schemas"]["GithubIssuesView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/integrations/github-issues", parameters, body);
  }

  disconnectVercelInstallation(parameters: DisconnectVercelInstallationParameters): Promise<components["schemas"]["IntegrationDisconnected"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/integrations/vercel/installations/{installation_id}", parameters);
  }

  revokeVercelConnection(parameters: RevokeVercelConnectionParameters): Promise<components["schemas"]["IntegrationRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/integrations/vercel/{connection_id}", parameters);
  }

  deleteLatentRiskSchedule(parameters: DeleteLatentRiskScheduleParameters): Promise<components["schemas"]["LatentRiskScheduleDeleted"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/latent-risk-schedules/{schedule_id}", parameters);
  }

  listLearnings(parameters: ListLearningsParameters): Promise<components["schemas"]["LearningPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/learnings", parameters);
  }

  requestLearningDecisionHandoff(parameters: RequestLearningDecisionHandoffParameters, body: RequestLearningDecisionHandoffBody): Promise<components["schemas"]["LearningDecisionHandoff"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/learnings/{learning_id}/decision-handoff", parameters, body);
  }

  getLearningReviewMdMove(parameters: GetLearningReviewMdMoveParameters): Promise<components["schemas"]["LearningReviewMdMove"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/learnings/{learning_id}/moves/{move_id}", parameters);
  }

  listOrganizationMembers(parameters: ListOrganizationMembersParameters): Promise<components["schemas"]["OrganizationMemberPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/members", parameters);
  }

  getOrganizationMemoryFile(parameters: GetOrganizationMemoryFileParameters): Promise<components["schemas"]["MemoryFileView"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/memory/file", parameters);
  }

  listOrganizationMemory(parameters: ListOrganizationMemoryParameters): Promise<components["schemas"]["MemoryTree"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/memory/tree", parameters);
  }

  deleteModelKey(parameters: DeleteModelKeyParameters): Promise<components["schemas"]["DeletedModelKey"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/model-keys/{provider}", parameters);
  }

  putModelKey(parameters: PutModelKeyParameters, body: PutModelKeyBody): Promise<components["schemas"]["CredentialSummary"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/model-keys/{provider}", parameters, body);
  }

  getNotificationDefaults(parameters: GetNotificationDefaultsParameters): Promise<RevisionResponse<components["schemas"]["NotificationDefaults"]>> {
    return this.invoke("GET", "/v2/orgs/{org_id}/notification-defaults", parameters, undefined, { etag: true });
  }

  patchNotificationDefaults(parameters: PatchNotificationDefaultsParameters, body: PatchNotificationDefaultsBody): Promise<RevisionResponse<components["schemas"]["NotificationDefaults"]>> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/notification-defaults", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  listNotificationEmailDomains(parameters: ListNotificationEmailDomainsParameters): Promise<components["schemas"]["NotificationEmailDomainPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/notification-email-domains", parameters);
  }

  getNotificationGoogleLink(parameters: GetNotificationGoogleLinkParameters): Promise<components["schemas"]["NotificationGoogleLinkAvailability"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/notification-google-link", parameters);
  }

  putOrganizationPremergeCheck(parameters: PutOrganizationPremergeCheckParameters, body: PutOrganizationPremergeCheckBody): Promise<components["schemas"]["PremergeCheck"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/premerge-checks/{slug}", parameters, body);
  }

  listRechecks(parameters: ListRechecksParameters): Promise<components["schemas"]["RecheckList"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/rechecks", parameters);
  }

  requestRecheck(parameters: RequestRecheckParameters, body: RequestRecheckBody): Promise<components["schemas"]["RecheckResult"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/rechecks", parameters, body);
  }

  removeOrganizationResource(parameters: RemoveOrganizationResourceParameters, body: RemoveOrganizationResourceBody): Promise<components["schemas"]["ResourceRemoved"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/removals/{kind}/{resource_id}", parameters, body);
  }

  listOrganizationConfigurationRepositories(parameters: ListOrganizationConfigurationRepositoriesParameters): Promise<components["schemas"]["RepositoryListPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos", parameters);
  }

  getRepoConfigByName(parameters: GetRepoConfigByNameParameters): Promise<RevisionResponse<components["schemas"]["Configuration"]>> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos/config", parameters, undefined, { etag: true });
  }

  validateNamedRepoConfig(parameters: ValidateNamedRepoConfigParameters, body: ValidateNamedRepoConfigBody): Promise<components["schemas"]["RepositoryFileValidation"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repos/config:validate", parameters, body);
  }

  getRepoConfig(parameters: GetRepoConfigParameters): Promise<components["schemas"]["Configuration"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos/{repo_id}/config", parameters);
  }

  getRepoConfigWithRevision(parameters: GetRepoConfigParameters): Promise<RevisionResponse<components["schemas"]["Configuration"]>> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos/{repo_id}/config", parameters, undefined, { etag: true });
  }

  patchRepoConfig(parameters: PatchRepoConfigParameters, body: PatchRepoConfigBody): Promise<RevisionResponse<components["schemas"]["ConfigurationApplyReceipt"]>> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/repos/{repo_id}/config", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  replaceRepoConfig(parameters: ReplaceRepoConfigParameters, body: ReplaceRepoConfigBody): Promise<RevisionResponse<components["schemas"]["ConfigurationApplyReceipt"]>> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/repos/{repo_id}/config", parameters, body, { headers: { "If-Match": parameters.header?.["If-Match"], "Idempotency-Key": parameters.header?.["Idempotency-Key"] }, etag: true });
  }

  planRepositoryConfiguration(parameters: PlanRepositoryConfigurationParameters, body: PlanRepositoryConfigurationBody): Promise<components["schemas"]["ConfigurationPlan"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repos/{repo_id}/config:plan", parameters, body);
  }

  validateRepoConfig(parameters: ValidateRepoConfigParameters, body: ValidateRepoConfigBody): Promise<components["schemas"]["RepositoryFileValidation"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repos/{repo_id}/config:validate", parameters, body);
  }

  updateRepositoryHistoryContext(parameters: UpdateRepositoryHistoryContextParameters, body: UpdateRepositoryHistoryContextBody): Promise<components["schemas"]["HistoryContextView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/repos/{repo_id}/history-context", parameters, body);
  }

  putRepositoryPremergeCheck(parameters: PutRepositoryPremergeCheckParameters, body: PutRepositoryPremergeCheckBody): Promise<components["schemas"]["PremergeCheck"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/repos/{repo_id}/premerge-checks/{slug}", parameters, body);
  }

  requestPullReview(parameters: RequestPullReviewParameters, body?: RequestPullReviewBody): Promise<components["schemas"]["RunNowResponse"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repos/{repo_id}/pulls/{number}/reviews", parameters, body);
  }

  decideRepositoryReviewPreference(parameters: DecideRepositoryReviewPreferenceParameters, body: DecideRepositoryReviewPreferenceBody): Promise<components["schemas"]["ReviewPreferenceDecisionResponse"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repos/{repo_id}/review-preferences/{proposal_id}/decision", parameters, body);
  }

  findRepositoryReviews(parameters: FindRepositoryReviewsParameters): Promise<components["schemas"]["FoundReviews"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos/{repo_id}/reviews", parameters);
  }

  revokeScanTicketAuthorization(parameters: RevokeScanTicketAuthorizationParameters): Promise<components["schemas"]["RevokedScanTicketAuthorization"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/repos/{repo_id}/scan-ticket-authorization", parameters);
  }

  getScanTicketAuthorization(parameters: GetScanTicketAuthorizationParameters): Promise<components["schemas"]["RepositoryScanTicketAuthorization"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repos/{repo_id}/scan-ticket-authorization", parameters);
  }

  updateRepositoryScorecardPreferences(parameters: UpdateRepositoryScorecardPreferencesParameters, body: UpdateRepositoryScorecardPreferencesBody): Promise<components["schemas"]["ScorecardPreferences"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/repos/{repo_id}/scorecard-preferences", parameters, body);
  }

  listRepositoryClusters(parameters: ListRepositoryClustersParameters): Promise<components["schemas"]["RepositoryClusterPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/repository-clusters", parameters);
  }

  createRepositoryCluster(parameters: CreateRepositoryClusterParameters, body: CreateRepositoryClusterBody): Promise<components["schemas"]["ClusterRevisionRef"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repository-clusters", parameters, body);
  }

  updateRepositoryCluster(parameters: UpdateRepositoryClusterParameters, body: UpdateRepositoryClusterBody): Promise<components["schemas"]["ClusterRevisionRef"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/repository-clusters/{cluster_id}", parameters, body);
  }

  archiveRepositoryCluster(parameters: ArchiveRepositoryClusterParameters, body: ArchiveRepositoryClusterBody): Promise<components["schemas"]["ClusterRevisionRef"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/repository-clusters/{cluster_id}/archive", parameters, body);
  }

  createReviewRule(parameters: CreateReviewRuleParameters, body: CreateReviewRuleBody): Promise<components["schemas"]["RuleDefinitionView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/review-rules", parameters, body);
  }

  deleteReviewRule(parameters: DeleteReviewRuleParameters, body: DeleteReviewRuleBody): Promise<components["schemas"]["ReviewRuleDeleted"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/review-rules/{rule_id}", parameters, body);
  }

  updateReviewRule(parameters: UpdateReviewRuleParameters, body: UpdateReviewRuleBody): Promise<components["schemas"]["RuleDefinitionView"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/review-rules/{rule_id}", parameters, body);
  }

  listOrganizationRoles(parameters: ListOrganizationRolesParameters): Promise<components["schemas"]["CustomOrganizationRolePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/roles", parameters);
  }

  createOrganizationRole(parameters: CreateOrganizationRoleParameters, body: CreateOrganizationRoleBody): Promise<components["schemas"]["RoleMutationView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/roles", parameters, body);
  }

  updateOrganizationRole(parameters: UpdateOrganizationRoleParameters, body: UpdateOrganizationRoleBody): Promise<components["schemas"]["RoleMutationView"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/roles/{role_id}", parameters, body);
  }

  grantOrganizationRole(parameters: GrantOrganizationRoleParameters, body: GrantOrganizationRoleBody): Promise<components["schemas"]["RoleMutationView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/roles/{role_id}/grants", parameters, body);
  }

  revokeOrganizationRoleGrant(parameters: RevokeOrganizationRoleGrantParameters, body: RevokeOrganizationRoleGrantBody): Promise<components["schemas"]["RoleMutationView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/roles/{role_id}/grants/{grant_id}", parameters, body);
  }

  listOrganizationRules(parameters: ListOrganizationRulesParameters): Promise<components["schemas"]["OrganizationRulePage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/rules", parameters);
  }

  readOrganizationRule(parameters: ReadOrganizationRuleParameters): Promise<RevisionResponse<components["schemas"]["OrganizationRule"]>> {
    return this.invoke("GET", "/v2/orgs/{org_id}/rules/{name}", parameters, undefined, { etag: true });
  }

  deleteScanSchedule(parameters: DeleteScanScheduleParameters): Promise<components["schemas"]["ScanScheduleDeleted"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/scan-schedules/{schedule_id}", parameters);
  }

  listScanTicketDestinations(parameters: ListScanTicketDestinationsParameters): Promise<components["schemas"]["ScanTicketDestinationPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/scan-ticket-destinations", parameters);
  }

  createScanTicketDestination(parameters: CreateScanTicketDestinationParameters, body: CreateScanTicketDestinationBody): Promise<components["schemas"]["TicketDestination"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/scan-ticket-destinations", parameters, body);
  }

  deleteScanTicketDestination(parameters: DeleteScanTicketDestinationParameters): Promise<components["schemas"]["DeletedScanTicketDestination"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/scan-ticket-destinations/{destination_id}", parameters);
  }

  updateScanTicketDestination(parameters: UpdateScanTicketDestinationParameters, body: UpdateScanTicketDestinationBody): Promise<components["schemas"]["TicketDestination"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/scan-ticket-destinations/{destination_id}", parameters, body);
  }

  dismissScheduledReviewConfirmation(parameters: DismissScheduledReviewConfirmationParameters): Promise<components["schemas"]["DismissedScheduleConfirmation"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/scheduled-reviews/needs-confirmation/{id}", parameters);
  }

  listScimTokens(parameters: ListScimTokensParameters): Promise<components["schemas"]["ScimTokenPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/scim/tokens", parameters);
  }

  createScimToken(parameters: CreateScimTokenParameters): Promise<components["schemas"]["CreatedScimToken"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/scim/tokens", parameters);
  }

  revokeScimToken(parameters: RevokeScimTokenParameters): Promise<components["schemas"]["ScimTokenRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/scim/tokens/{token_id}", parameters);
  }

  updateSeatSettings(parameters: UpdateSeatSettingsParameters, body: UpdateSeatSettingsBody): Promise<components["schemas"]["SeatSettingsView"]> {
    return this.invoke("PATCH", "/v2/orgs/{org_id}/seats", parameters, body);
  }

  setOrganizationSecret(parameters: SetOrganizationSecretParameters, body: SetOrganizationSecretBody): Promise<components["schemas"]["StoredSecret"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/secrets/{name}", parameters, body);
  }

  getActiveSecurityPolicyRevision(parameters: GetActiveSecurityPolicyRevisionParameters): Promise<components["schemas"]["ActiveSecurityPolicy"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/security-policy", parameters);
  }

  listServiceAccounts(parameters: ListServiceAccountsParameters): Promise<components["schemas"]["ServiceAccountInventoryPage"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/service-accounts", parameters);
  }

  createServiceAccount(parameters: CreateServiceAccountParameters, body: CreateServiceAccountBody): Promise<components["schemas"]["ServiceAccountView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/service-accounts", parameters, body);
  }

  disableServiceAccount(parameters: DisableServiceAccountParameters): Promise<components["schemas"]["ServiceAccountDisabled"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/service-accounts/{service_account_id}", parameters);
  }

  createServiceAccountKey(parameters: CreateServiceAccountKeyParameters, body: CreateServiceAccountKeyBody): Promise<components["schemas"]["CreatedApiToken"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/service-accounts/{service_account_id}/keys", parameters, body);
  }

  grantServiceAccountRepository(parameters: GrantServiceAccountRepositoryParameters, body: GrantServiceAccountRepositoryBody): Promise<components["schemas"]["RepositoryGrantView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/service-accounts/{service_account_id}/repository-grants", parameters, body);
  }

  revokeServiceAccountGrant(parameters: RevokeServiceAccountGrantParameters): Promise<components["schemas"]["ServiceAccountGrantRevoked"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/service-accounts/{service_account_id}/repository-grants/{grant_id}", parameters);
  }

  listSetupCandidates(parameters: ListSetupCandidatesParameters): Promise<components["schemas"]["SetupCandidates"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/setup/candidates", parameters);
  }

  getSetupConversation(parameters: GetSetupConversationParameters): Promise<components["schemas"]["SetupConversation"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/setup/conversation", parameters);
  }

  sendSetupMessage(parameters: SendSetupMessageParameters, body: SendSetupMessageBody): Promise<components["schemas"]["SetupConversation"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/setup/messages", parameters, body);
  }

  getSetupStatus(parameters: GetSetupStatusParameters): Promise<components["schemas"]["DelegatedSetupStatus"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/setup/status", parameters);
  }

  getOrganizationSsoStatus(parameters: GetOrganizationSsoStatusParameters): Promise<components["schemas"]["OrganizationSsoStatus"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/sso", parameters);
  }

  configureOrganizationSso(parameters: ConfigureOrganizationSsoParameters, body: ConfigureOrganizationSsoBody): Promise<components["schemas"]["SsoConnectionView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/sso", parameters, body);
  }

  disableOrganizationSsoEnforcement(parameters: DisableOrganizationSsoEnforcementParameters): Promise<components["schemas"]["SsoEnforcementDisabled"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/sso/enforcement", parameters);
  }

  enableOrganizationSsoEnforcement(parameters: EnableOrganizationSsoEnforcementParameters, body: EnableOrganizationSsoEnforcementBody): Promise<components["schemas"]["SsoConnectionView"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/sso/enforcement", parameters, body);
  }

  createOrganizationEnterpriseSsoConnection(parameters: CreateOrganizationEnterpriseSsoConnectionParameters, body: CreateOrganizationEnterpriseSsoConnectionBody): Promise<components["schemas"]["ClerkEnterpriseConnectionView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/sso/enterprise-connection", parameters, body);
  }

  issueSsoDomainChallenge(parameters: IssueSsoDomainChallengeParameters, body: IssueSsoDomainChallengeBody): Promise<components["schemas"]["SsoDomainChallenge"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/sso/enterprise-connection/domain-challenges", parameters, body);
  }

  readOrganizationStatus(parameters: ReadOrganizationStatusParameters): Promise<components["schemas"]["OrganizationSetupStatus"]> {
    return this.invoke("GET", "/v2/orgs/{org_id}/status", parameters);
  }

  connectTelemetry(parameters: ConnectTelemetryParameters, body: ConnectTelemetryBody): Promise<components["schemas"]["TelemetryConnectionView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/telemetry-connections", parameters, body);
  }

  disconnectTelemetry(parameters: DisconnectTelemetryParameters): Promise<components["schemas"]["TelemetryDisconnected"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/telemetry-connections/{connection_id}", parameters);
  }

  replaceTelemetryCredentials(parameters: ReplaceTelemetryCredentialsParameters, body: ReplaceTelemetryCredentialsBody): Promise<components["schemas"]["TelemetryCredentialsStored"]> {
    return this.invoke("PUT", "/v2/orgs/{org_id}/telemetry-connections/{connection_id}/credentials", parameters, body);
  }

  linkTelemetryEnvironment(parameters: LinkTelemetryEnvironmentParameters, body: LinkTelemetryEnvironmentBody): Promise<components["schemas"]["TelemetryConnectionView"]> {
    return this.invoke("POST", "/v2/orgs/{org_id}/telemetry-connections/{connection_id}/environments", parameters, body);
  }

  unlinkTelemetryEnvironment(parameters: UnlinkTelemetryEnvironmentParameters): Promise<components["schemas"]["TelemetryConnectionView"]> {
    return this.invoke("DELETE", "/v2/orgs/{org_id}/telemetry-connections/{connection_id}/environments/{environment_id}", parameters);
  }
}
