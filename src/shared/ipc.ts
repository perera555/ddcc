// Shared IPC contract between the main process (backend) and the UI.
// Every channel the UI may call is listed here; anything else is rejected.
import type { PaymentErrors, PaymentRow, PaymentStatus, RecordPaymentInput } from './payments'
import type { Entitlements, FreeAccessPolicy, SetPermissionsRequest } from './access'
import type { ModuleKey, PlanErrors, PlanInput, PlanRow } from './plans'
import type { UserDetailResult } from './user-detail'
import type { AdminOverview, UserOverview } from './overview'
import type { FixPlan, InstallJob, InstallRequest, RuntimeReport, SetupPlan, SetupRequest, SetupRun, StartInstallResult, StartSetupResult } from './runtimes'
import type { AuditPage, AuditQuery, FindingRow, ProjectScanRow, ScanRunResult, ScanSecretsResult, SecurityReport } from './security'
import type { AddPartsInput, AddProjectInput, AddProjectResult, CloneJob, ApplyFixInput, CloneRequest, CodeCheckView, DataLoadInput, DataLoadResult, DataPreview, DataSourcesView, ProjectDetail, ProjectRow, RescanResult, ScanResult, StartCloneResult, UpdateAppInput, UpdateProjectInput } from './projects'
import type { DatabaseCentreResult } from './databases'
import type { BackupInspect, BackupRunResult, BackupSchedule, BackupSettingsInput, BackupsView, RestoreInput, RestoreResult } from './backups'
import type { ComputerCheck } from './computer'
import type { MariaInstallPlan, MariaStatus } from './mariadb'
import type { AppDeployView, DeployLinkRequest, DeployPrepareResult, DeployServerRow, DeployStartResult, ProjectDeployPlan, ServerAddRequest, ServerAddResult, ServerLinkRequest, ServerPrepareResult, ServerProbeResult, ServerTestResult, UploadPrepareResult } from './deploy'
import type { GitBranchRequest, GitBranchResult, GitCommitRequest, GitCommitResult, GitProjectView, GitRemoteRequest, GitRemoteResult, GitTagRequest, GitTagResult } from './git'
import type { CleanupRequest, CleanupResult, ResourceLimits, ResourcesView, StorageScanState } from './resources'
import type { InstallInput, InstallPlan, ProjectRun, RunningApp, RunningOverview, RunSettingsInput } from './runner'
import type { AutoFillResult, ProjectReadiness, SaveRunSettingsRequest } from './readiness'
import type { AlertCentre, AlertSettings } from './alerts'
import type { ReportRequest, ReportResult } from './reports'
import type { ToolKey, ToolsReport, ToolVerifyResult } from './tools'
import type { ComputersView, PairingResult, SyncNowResult } from './computers'
import type { HostingConnectionRow, HostingProviderKey, HostingResource, HostingResourcesResult, HostingResult } from './hosting'
import type { ProtectionModeKey, RepairPlanResult, WebsiteCheckResult, WebsiteHistoryRow, WebsiteInput, WebsiteResult, WebsiteRow, WebsiteUpdate } from './websites'
import type {
  AddExternalResult,
  CreateDatabaseInput,
  CreateDatabaseResult,
  ExternalDatabaseInput,
  ExternalTestResult,
  ProjectDatabaseRow,
  TestDatabaseResult
} from './project-databases'
import type { AccountInput, FieldErrors, ProfileInput } from './validation'

export interface AppInfo {
  name: string
  version: string
  platform: string
  arch: string
  electron: string
  node: string
  chrome: string
}

export type DbState = 'stopped' | 'initialising' | 'starting' | 'running' | 'stopping' | 'error'

export interface DbStatus {
  state: DbState
  port: number | null
  version: string | null
  /** Only 127.0.0.1 is ever allowed. Reported so the UI can show it. */
  listenAddress: string | null
  /** Name of the newest applied migration (database structure version). */
  schemaVersion: string | null
  error: string | null
}

export interface SetupStatus {
  dbReady: boolean
  /** True until the Owner account exists. */
  needsSetup: boolean
}

export type SetupResult = { ok: true } | { ok: false; error: string; fieldErrors?: FieldErrors }

export type UserRole = 'OWNER' | 'ADMIN' | 'USER'
export type LoginMode = 'admin' | 'user'

export interface CurrentUser {
  id: string
  fullName: string
  username: string
  email: string
  role: UserRole
  accessType: 'FREE' | 'PAID'
  /** Set after an administrator resets the password: the user must choose a new one first. */
  mustChangePassword: boolean
}

export interface LoginRequest {
  mode: LoginMode
  /** Username or email. */
  login: string
  password: string
}

export type LoginResult = { ok: true; user: CurrentUser } | { ok: false; error: string }

export type AccountStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DISABLED'

export interface UserRow {
  id: string
  fullName: string
  email: string
  username: string
  role: UserRole
  accessType: 'FREE' | 'PAID'
  status: AccountStatus
  planId: string | null
  planName: string | null
  accessStartsAt: string | null
  createdAt: string
  lastLoginAt: string | null
  accessExpiresAt: string | null
  /** False when the signed-in administrator is not allowed to change this account. */
  canManage: boolean
}

export interface SetStatusRequest {
  userId: string
  status: Exclude<AccountStatus, 'PENDING'>
}

export interface SetAccessRequest {
  userId: string
  accessType: 'FREE' | 'PAID'
}

export type ActionResult = { ok: true } | { ok: false; error: string }

export interface UpdateUserRequest extends ProfileInput {
  userId: string
}

export interface DeleteUserRequest {
  userId: string
  /** Must equal the user's username: a typed confirmation. */
  confirmUsername: string
}

export type FormResult = { ok: true } | { ok: false; error: string; fieldErrors?: FieldErrors }

/** The temporary password is shown once to the administrator and never stored in plain text. */
export type ResetPasswordResult = { ok: true; temporaryPassword: string } | { ok: false; error: string }

export type PlanSaveResult = { ok: true; id: string } | { ok: false; error: string; fieldErrors?: PlanErrors }

export interface AssignPlanRequest {
  userId: string
  /** null = no plan. */
  planId: string | null
  /** ISO dates (yyyy-mm-dd) or null. */
  startsAt: string | null
  expiresAt: string | null
}

export type RecordPaymentResult = { ok: true; id: string } | { ok: false; error: string; fieldErrors?: PaymentErrors }

export interface ReviewPaymentRequest {
  paymentId: string
  decision: 'APPROVE' | 'REJECT'
  note: string
}

export interface RefundPaymentRequest {
  paymentId: string
  amount: string
  note: string
}

/** Images come back as a data: URL to show in the app; PDFs are opened in the default viewer. */
export type EvidenceResult = { ok: true; kind: 'image'; dataUrl: string } | { ok: true; kind: 'opened' } | { ok: false; error: string }

export interface ChangePasswordRequest {
  currentPassword: string
  newPassword: string
}

export interface MyProject {
  id: string
  name: string
  slug: string
  createdAt: string
}

/**
 * Who may call a channel. Checked in the backend on every request.
 * { module } = signed in AND the user's plan / FREE access (plus exceptions) includes that module.
 */
export type Access = 'public' | 'signedIn' | 'admin' | { module: ModuleKey }

export interface IpcContract {
  'app:getInfo': { request: void; response: AppInfo }
  'db:status': { request: void; response: DbStatus }
  'db:start': { request: void; response: DbStatus }
  'db:stop': { request: void; response: DbStatus }
  'setup:status': { request: void; response: SetupStatus }
  'setup:createOwner': { request: AccountInput; response: SetupResult }
  'auth:me': { request: void; response: CurrentUser | null }
  'auth:login': { request: LoginRequest; response: LoginResult }
  'auth:logout': { request: void; response: true }
  'auth:register': { request: AccountInput; response: SetupResult }
  'users:list': { request: void; response: UserRow[] }
  'users:setStatus': { request: SetStatusRequest; response: ActionResult }
  'users:setAccess': { request: SetAccessRequest; response: ActionResult }
  'users:update': { request: UpdateUserRequest; response: FormResult }
  'users:resetPassword': { request: { userId: string }; response: ResetPasswordResult }
  'users:delete': { request: DeleteUserRequest; response: ActionResult }
  'users:setRole': { request: { userId: string; role: 'ADMIN' | 'USER'; confirm: boolean }; response: ActionResult }
  'users:createAdmin': { request: { fullName: string; email: string; username: string }; response: { ok: true; temporaryPassword: string } | { ok: false; error: string; fieldErrors?: Record<string, string> } }
  'auth:changePassword': { request: ChangePasswordRequest; response: FormResult }
  'plans:list': { request: void; response: PlanRow[] }
  'plans:save': { request: PlanInput; response: PlanSaveResult }
  'plans:delete': { request: { id: string }; response: ActionResult }
  'users:assignPlan': { request: AssignPlanRequest; response: ActionResult }
  'payments:list': { request: { status: PaymentStatus | 'ALL' }; response: PaymentRow[] }
  'payments:record': { request: RecordPaymentInput; response: RecordPaymentResult }
  'payments:review': { request: ReviewPaymentRequest; response: ActionResult }
  'payments:refund': { request: RefundPaymentRequest; response: ActionResult }
  'payments:evidence': { request: { paymentId: string }; response: EvidenceResult }
  'access:getFree': { request: void; response: FreeAccessPolicy }
  'access:saveFree': { request: FreeAccessPolicy; response: ActionResult }
  'users:entitlements': { request: { userId: string }; response: Entitlements | null }
  'users:setPermissions': { request: SetPermissionsRequest; response: ActionResult }
  'me:entitlements': { request: void; response: Entitlements | null }
  'projects:mine': { request: void; response: MyProject[] }
  'users:detail': { request: { userId: string }; response: UserDetailResult }
  'overview:admin': { request: void; response: AdminOverview }
  'overview:markRead': { request: void; response: ActionResult }
  'me:overview': { request: void; response: UserOverview }
  'me:markRead': { request: void; response: ActionResult }
  'system:runtimes': { request: void; response: RuntimeReport }
  'system:computer': { request: void; response: ComputerCheck }
  'mariadb:status': { request: void; response: MariaStatus }
  'mariadb:plan': { request: void; response: { ok: true; plan: MariaInstallPlan } | { ok: false; error: string } }
  'mariadb:install': { request: { confirmToken: string }; response: ActionResult }
  'mariadb:startStop': { request: { start: boolean }; response: { ok: true; status: MariaStatus } | { ok: false; error: string } }
  'computerSetup:plan': { request: void; response: SetupPlan }
  'computerSetup:start': { request: SetupRequest; response: StartSetupResult }
  'computerSetup:status': { request: void; response: SetupRun | null }
  'projects:pickFolder': { request: void; response: string | null }
  'projects:pickZip': { request: void; response: string | null }
  'projects:extractZip': { request: { zipPath: string; destParent: string; folderName: string }; response: { ok: true; path: string; files: number; bytes: number } | { ok: false; error: string } }
  'products:list': { request: void; response: import('./products').ProductRow[] | null }
  'products:save': { request: import('./products').ProductInput; response: { ok: true; id: string } | { ok: false; error: string } }
  'products:review': { request: { id: string }; response: { ok: true; review: import('./products').ProductReview } | { ok: false; error: string } }
  'products:lastReview': { request: { id: string }; response: import('./products').ProductReview | null }
  'products:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'products:detail': { request: { id: string }; response: import('./products').ProductDetail | null }
  'products:saveBranding': { request: { id: string; branding: Partial<import('./products').ProductBranding>; settings: import('./products').ProductSetting[] }; response: ActionResult }
  'products:pickLogo': { request: void; response: string | null }
  'products:setLogo': { request: { id: string; customerId?: string; path: string | null }; response: ActionResult }
  'products:logo': { request: { id: string; file: string }; response: string | null }
  'products:saveCustomer': { request: { productId: string; id?: string; name: string; email?: string; branding: Partial<import('./products').ProductBranding>; values: Record<string, string>; notes?: string }; response: { ok: true; id: string } | { ok: false; error: string } }
  'products:removeCustomer': { request: { id: string; confirm: boolean }; response: ActionResult }
  'products:preparePackage': { request: { id: string; customerId?: string; acceptReview?: boolean }; response: import('./products').PackagePlan | { error: string } }
  'products:startPackage': { request: { token: string; confirm: boolean; releaseNotes?: string; licenceText?: string }; response: { ok: true; file: string; bytes: number; sha256: string } | { ok: false; error: string } }
  'products:packages': { request: { id: string }; response: import('./products').PackageRow[] | null }
  'products:showPackage': { request: { id: string; file: string }; response: ActionResult }
  'licences:list': { request: { productId?: string }; response: import('./licences').LicenceRow[] | null }
  'licences:issue': { request: import('./licences').IssueLicenceInput; response: { ok: true; id: string; key: string } | { ok: false; error: string } }
  'licences:activate': { request: { licenceId: string; deviceId: string; deviceName?: string }; response: { ok: true; token: string } | { ok: false; error: string } }
  'licences:deactivate': { request: { id: string; confirm: boolean }; response: ActionResult }
  'licences:revoke': { request: { id: string; reason: string; confirm: boolean }; response: ActionResult }
  'licences:revocationList': { request: { productId: string }; response: { ok: true; list: string; count: number } | { ok: false; error: string } }
  'licences:check': { request: { key: string }; response: import('./licences').LicenceCheck | null }
  'licences:publicKey': { request: void; response: { ok: true; pem: string } | { ok: false; error: string } }
  'traffic:sources': { request: void; response: import('./marketing').TrafficSourceRow[] }
  'traffic:pickLog': { request: void; response: string | null }
  'traffic:add': { request: import('./marketing').AddTrafficSourceInput; response: import('./marketing').TrafficSourceResult }
  'traffic:test': { request: { id: string }; response: import('./marketing').TrafficSourceResult }
  'traffic:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'traffic:report': { request: { id: string; days: number }; response: import('./marketing').TrafficResult }
  'social:apps': { request: void; response: import('./social').SocialAppRow[] }
  'social:saveApp': { request: { platform: import('./social').SocialPlatform; clientId: string; clientSecret?: string }; response: ActionResult }
  'social:removeApp': { request: { platform: import('./social').SocialPlatform; confirm: boolean }; response: ActionResult }
  'social:accounts': { request: void; response: import('./social').SocialAccountRow[] }
  'social:addToken': { request: { platform: import('./social').SocialPlatform; token: string; label?: string; extraRef?: string }; response: import('./social').SocialAccountResult }
  'social:signIn': { request: { platform: import('./social').SocialPlatform; label?: string }; response: { ok: true; jobId: string } | { ok: false; error: string } }
  'social:signInStatus': { request: { jobId: string }; response: import('./social').SignInStatus | null }
  'social:test': { request: { id: string }; response: import('./social').SocialAccountResult }
  'social:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'posts:list': { request: void; response: import('./posts').PostRow[] }
  'posts:save': { request: import('./posts').SavePostInput; response: import('./posts').PostResult }
  'posts:approve': { request: { id: string; confirm: boolean }; response: import('./posts').PostResult }
  'posts:publish': { request: { id: string; confirm: boolean }; response: import('./posts').PostResult }
  'posts:retry': { request: { id: string; confirm: boolean }; response: import('./posts').PostResult }
  'posts:cancel': { request: { id: string }; response: import('./posts').PostResult }
  'posts:delete': { request: { id: string; confirm: boolean }; response: ActionResult }
  'posts:markPosted': { request: { targetId: string }; response: import('./posts').PostResult }
  'posts:fbPages': { request: { accountId: string }; response: Array<{ id: string; name: string }> | { error: string } }
  'posts:pinBoards': { request: { accountId: string }; response: Array<{ id: string; name: string }> | { error: string } }
  'campaigns:list': { request: void; response: import('./campaigns').CampaignRow[] }
  'campaigns:save': { request: import('./campaigns').SaveCampaignInput; response: import('./campaigns').CampaignResult }
  'campaigns:setStatus': { request: { id: string; status: string }; response: import('./campaigns').CampaignResult }
  'campaigns:delete': { request: { id: string; confirm: boolean }; response: ActionResult }
  'campaigns:checklist': { request: { id: string }; response: import('./campaigns').LaunchChecklistResult }
  'promo:settings': { request: void; response: import('./campaigns').PromotionSettings }
  'promo:saveSettings': { request: { maxFreeCustomers: number }; response: ActionResult }
  'promo:grants': { request: void; response: import('./campaigns').PromotionGrantRow[] }
  'promo:grant': { request: { userId: string; perMonth: number; note?: string }; response: ActionResult }
  'promo:end': { request: { userId: string }; response: ActionResult }
  'promo:requests': { request: void; response: import('./campaigns').PromotionRequestRow[] }
  'promo:decide': { request: { id: string; approve: boolean; reason?: string; confirm: boolean }; response: ActionResult & { postId?: string } }
  'boosts:list': { request: void; response: import('./campaigns').BoostRow[] }
  'boosts:save': { request: import('./campaigns').SaveBoostInput; response: import('./campaigns').BoostResult }
  'boosts:approve': { request: { id: string; confirm: boolean }; response: import('./campaigns').BoostResult }
  'boosts:setStatus': { request: { id: string; status: string; spent?: string; results?: string }; response: import('./campaigns').BoostResult }
  'me:promotion': { request: void; response: import('./campaigns').MyPromotion }
  'me:requestPromotion': { request: { url: string; text: string }; response: ActionResult }
  'mreports:report': { request: { days: number; sourceId?: string }; response: import('./marketing-reports').MarketingReportResult }
  'mreports:refresh': { request: { days: number }; response: { ok: true; updated: number; failed: number; errors: string[] } | { ok: false; error: string } }
  'mreports:export': { request: { days: number }; response: { ok: true; path: string; rows: number } | { ok: false; error: string; cancelled?: boolean } }
  'seo:check': { request: { websiteId: string }; response: import('./seo').SeoCheckResult }
  'seo:history': { request: { websiteId: string }; response: import('./seo').SeoCheckRow[] }
  'graphics:render': { request: import('./graphics').GraphicInput; response: import('./graphics').GraphicResult }
  'graphics:save': { request: import('./graphics').GraphicInput; response: import('./graphics').GraphicSaveResult }
  'graphics:pickImage': { request: void; response: string | null }
  'market:summary': { request: void; response: import('./marketplace').MarketSummary | null }
  'market:orders': { request: { productId?: string; status?: string }; response: import('./marketplace').OrderRow[] | null }
  'market:createOrder': { request: import('./marketplace').OrderInput; response: { ok: true; id: string; number: string } | { ok: false; error: string } }
  'market:pickEvidence': { request: void; response: string | null }
  'market:approvePayment': { request: { id: string; reference?: string; evidencePath?: string; issueLicence?: boolean; confirm: boolean }; response: { ok: true; licenceKey: string | null } | { ok: false; error: string } }
  'market:cancelOrder': { request: { id: string; confirm: boolean }; response: ActionResult }
  'market:refund': { request: { id: string; amount: string; reason: string; revokeLicence?: boolean; confirm: boolean }; response: ActionResult }
  'market:deliver': { request: { id: string; packageFile: string; destFolder: string }; response: { ok: true; path: string } | { ok: false; error: string } }
  'market:tickets': { request: { status?: string }; response: import('./marketplace').TicketRow[] | null }
  'market:createTicket': { request: { productId: string; customerId?: string; orderId?: string; subject: string; text: string }; response: { ok: true; id: string } | { ok: false; error: string } }
  'market:ticketMessage': { request: { id: string; from?: 'customer' | 'you'; text?: string; status?: 'open' | 'answered' | 'closed' }; response: ActionResult }
  'market:releases': { request: { productId: string }; response: { releases: import('./marketplace').ReleaseRow[]; docs: string } | null }
  'market:addRelease': { request: { productId: string; version: string; notes?: string }; response: ActionResult }
  'market:saveDocs': { request: { productId: string; docs: string }; response: ActionResult }
  'products:preview': { request: { id: string; customerId?: string }; response: import('./products').ProductConfigPreview | null }
  'projects:relations': { request: { projectId: string }; response: import('./relations').ProjectRelations | null }
  'projects:addApps': { request: { projectId: string; path: string; role?: string }; response: { ok: true; apps: string[] } | { ok: false; error: string } }
  'projects:scan': { request: { path: string }; response: ScanResult }
  'projects:add': { request: AddProjectInput; response: AddProjectResult }
  'projects:addParts': { request: AddPartsInput; response: AddProjectResult }
  'projects:list': { request: void; response: ProjectRow[] }
  'projects:clone': { request: CloneRequest; response: StartCloneResult }
  'projects:cloneJobs': { request: void; response: CloneJob[] }
  'projects:detail': { request: { id: string }; response: ProjectDetail | null }
  'projects:update': { request: UpdateProjectInput; response: ActionResult }
  'projects:updateApp': { request: UpdateAppInput; response: ActionResult }
  'projects:rescan': { request: { id: string }; response: RescanResult }
  'projects:approveCommands': { request: { id: string; approve: boolean }; response: ActionResult }
  'projects:dataSources': { request: { projectId: string }; response: DataSourcesView | null }
  'projects:dataPreview': { request: { projectId: string; sourceId: string; databaseId: string | null }; response: DataPreview }
  'projects:dataLoad': { request: DataLoadInput; response: DataLoadResult }
  'projects:codeCheck': { request: { projectId: string }; response: CodeCheckView | null }
  'projects:applyFix': { request: ApplyFixInput; response: ActionResult }
  'projects:undoFix': { request: { id: string }; response: ActionResult }
  'backups:view': { request: void; response: BackupsView | null }
  'backups:settings': { request: BackupSettingsInput; response: ActionResult }
  'backups:pickFolder': { request: void; response: string | null }
  'backups:run': { request: void; response: BackupRunResult }
  'backups:runProject': { request: { databaseId: string }; response: BackupRunResult }
  'backups:runFiles': { request: { projectId: string }; response: BackupRunResult }
  'backups:inspect': { request: { name: string; folder: 'backups' | 'safety'; password?: string }; response: BackupInspect }
  'backups:restore': { request: RestoreInput; response: RestoreResult }
  'backups:schedule': { request: BackupSchedule; response: ActionResult }
  'runner:start': { request: { appId: string }; response: ActionResult }
  'runner:stop': { request: { appId: string }; response: ActionResult }
  'runner:status': { request: { appIds?: string[] }; response: RunningApp[] | null }
  'runner:output': { request: { appId: string; after?: number }; response: { lines: string[]; lineCount: number } | null }
  'runner:open': { request: { appId: string }; response: ActionResult }
  'runner:installPlan': { request: { appId: string }; response: InstallPlan }
  'runner:install': { request: InstallInput; response: ActionResult }
  'runner:settings': { request: RunSettingsInput; response: ActionResult }
  'runner:startProject': { request: { projectId: string; roles?: string[]; restart?: boolean }; response: ActionResult }
  'runner:stopProject': { request: { projectId: string }; response: ActionResult }
  'runner:projectStatus': { request: { projectId: string }; response: ProjectRun | null }
  'runner:overview': { request: void; response: RunningOverview | null }
  'resources:view': { request: void; response: ResourcesView | null }
  'resources:saveLimits': { request: ResourceLimits; response: ActionResult }
  'storage:scan': { request: { projectId: string }; response: ActionResult }
  'storage:state': { request: { projectId: string }; response: StorageScanState | null }
  'git:project': { request: { projectId: string }; response: GitProjectView | null }
  'projects:readiness': { request: { projectId: string }; response: ProjectReadiness | null }
  'projects:saveRunEnv': { request: SaveRunSettingsRequest; response: ActionResult }
  'projects:autoFill': { request: { projectId: string }; response: { ok: true; result: AutoFillResult } | { ok: false; error: string } }
  'git:commit': { request: GitCommitRequest; response: GitCommitResult }
  'git:branch': { request: GitBranchRequest; response: GitBranchResult }
  'git:remote': { request: GitRemoteRequest; response: GitRemoteResult }
  'git:tag': { request: GitTagRequest; response: GitTagResult }
  'deploy:plan': { request: { projectId: string }; response: ProjectDeployPlan | null }
  'deploy:resources': { request: { connectionId: string; target: string }; response: { ok: true; resources: HostingResource[] } | { ok: false; error: string } }
  'deploy:link': { request: DeployLinkRequest; response: ActionResult }
  'deploy:view': { request: { projectId: string }; response: AppDeployView[] | null }
  'deploy:prepare': { request: { appId: string }; response: DeployPrepareResult }
  'deploy:start': { request: { token: string; githubConnectionId?: string; acceptTerms: boolean }; response: DeployStartResult }
  'deploy:uploadPrepare': { request: { appId: string; production: boolean }; response: UploadPrepareResult }
  'deploy:uploadStart': { request: { token: string; acceptTerms: boolean }; response: DeployStartResult }
  'server:list': { request: void; response: DeployServerRow[] | null }
  'build:plan': { request: { projectId: string }; response: import('./build').ProjectBuildPlan | null }
  'build:start': { request: { appId: string }; response: ActionResult }
  'build:history': { request: { projectId: string }; response: import('./build').BuildRow[] | null }
  'build:open': { request: { id: string }; response: ActionResult }
  'build:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'build:startAll': { request: { projectId: string }; response: { ok: true; queued: string[]; skipped: { name: string; why: string }[] } | { ok: false; error: string } }
  'backups:runProjectAll': { request: { projectId: string }; response: { ok: true; results: { what: string; ok: boolean; path?: string; error?: string }[] } | { ok: false; error: string } }
  'build:removeOlder': { request: { projectId: string; keep: number; confirm: boolean }; response: { ok: true; builds: number; bytes: number; removed: boolean } | { ok: false; error: string } }
  'server:probe': { request: { host: string; port?: number }; response: ServerProbeResult }
  'server:add': { request: ServerAddRequest; response: ServerAddResult }
  'server:test': { request: { id: string }; response: ServerTestResult }
  'server:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'server:link': { request: ServerLinkRequest; response: ActionResult }
  'server:prepare': { request: { appId: string }; response: ServerPrepareResult }
  'server:start': { request: { token: string; acceptTerms: boolean }; response: DeployStartResult }
  'storage:cleanup': { request: CleanupRequest; response: CleanupResult }
  'storage:export': { request: { projectId: string; format: 'csv' | 'html' }; response: ActionResult & { path?: string; cancelled?: boolean } }
  'runner:stopAll': { request: void; response: ActionResult & { stopped?: number } }
  'backups:verify': { request: { name: string; folder: 'backups' | 'safety'; password?: string }; response: ActionResult & { tables?: number; rows?: number } }
  'security:report': { request: void; response: SecurityReport }
  'security:audit': { request: AuditQuery; response: AuditPage }
  'security:endSession': { request: { sessionId: string }; response: ActionResult }
  'security:unlock': { request: { login: string }; response: ActionResult }
  'security:projectScans': { request: void; response: ProjectScanRow[] }
  'security:scanSecrets': { request: { projectId: string }; response: ScanSecretsResult }
  'security:scanPackages': { request: { projectId: string }; response: ScanRunResult }
  'security:findings': { request: { scanId: string }; response: FindingRow[] }
  'websites:list': { request: { archived?: boolean }; response: WebsiteRow[] }
  'websites:published': { request: void; response: import('./websites').PublishedSite[] }
  'websites:add': { request: WebsiteInput; response: WebsiteResult }
  'websites:update': { request: WebsiteUpdate; response: WebsiteResult }
  'websites:archive': { request: { id: string; archived: boolean }; response: ActionResult }
  'websites:open': { request: { id: string }; response: ActionResult }
  'websites:check': { request: { id: string }; response: WebsiteCheckResult }
  'websites:checkAll': { request: void; response: { ok: true; checked: number; up: number; warning: number; down: number; errors: string[] } }
  'websites:history': { request: { id: string }; response: WebsiteHistoryRow[] }
  'websites:setMode': { request: { id: string; mode: ProtectionModeKey }; response: ActionResult }
  'websites:repairPlan': { request: { id: string }; response: RepairPlanResult }
  'websites:zapScan': { request: { id: string }; response: WebsiteCheckResult }
  'security:scanTool': { request: { projectId: string; kind: 'config' | 'malware' }; response: ScanRunResult }
  'security:scanIntegrity': { request: { projectId: string }; response: ScanRunResult }
  'security:acceptBaseline': { request: { projectId: string }; response: ActionResult }
  'security:backupLocation': { request: { projectId: string; folder: string | null; maxAgeHours?: number }; response: ActionResult }
  'security:scanBackups': { request: { projectId: string }; response: ScanRunResult }
  'tools:list': { request: void; response: ToolsReport }
  'hosting:list': { request: void; response: HostingConnectionRow[] }
  'computers:list': { request: void; response: ComputersView }
  'computers:rename': { request: { id: string; name: string }; response: ActionResult }
  'computers:setMain': { request: { id: string }; response: ActionResult }
  'computers:openPairing': { request: void; response: PairingResult }
  'computers:closePairing': { request: void; response: ActionResult }
  'computers:approve': { request: { id: string }; response: ActionResult }
  'computers:reject': { request: { id: string }; response: ActionResult }
  'computers:join': { request: { address: string; code: string }; response: ActionResult }
  'computers:cancelJoin': { request: void; response: ActionResult }
  'computers:syncNow': { request: void; response: SyncNowResult }
  'computers:syncPause': { request: { paused: boolean }; response: ActionResult }
  'computers:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'computers:resolveConflict': { request: { id: string; use: 'kept' | 'other' }; response: ActionResult }
  'hosting:add': { request: { provider: HostingProviderKey; token: string; label?: string }; response: HostingResult }
  'hosting:test': { request: { id: string }; response: HostingResult }
  'hosting:remove': { request: { id: string; confirm: boolean }; response: ActionResult }
  'hosting:resources': { request: { id: string }; response: HostingResourcesResult }
  'websites:linkHosting': { request: { id: string; connectionId: string | null; resourceId?: string }; response: ActionResult }
  'tools:verify': { request: { key: ToolKey }; response: ToolVerifyResult }
  'tools:set': { request: { key: ToolKey; enabled?: boolean; path?: string | null }; response: ActionResult }
  'alerts:centre': { request: void; response: AlertCentre }
  'alerts:saveSettings': { request: Partial<AlertSettings>; response: ActionResult }
  'alerts:markRead': { request: { ids?: string[] }; response: ActionResult }
  'reports:export': { request: ReportRequest; response: ReportResult }
  'reports:show': { request: { path: string }; response: ActionResult }
  'runtimes:fixPlan': { request: { key: string }; response: { ok: true; plan: FixPlan } | { ok: false; error: string } }
  'runtimes:install': { request: InstallRequest; response: StartInstallResult }
  'runtimes:jobs': { request: void; response: InstallJob[] }
  'runtimes:openDownload': { request: { key: string }; response: { ok: true; url: string } | { ok: false; error: string } }
  'runtimes:installPolicy': { request: void; response: { usersMayInstall: boolean } }
  'runtimes:setInstallPolicy': { request: { allow: boolean }; response: { ok: true; usersMayInstall: boolean } | { ok: false; error: string } }
  'db:centre': { request: void; response: DatabaseCentreResult }
  'dbs:list': { request: void; response: ProjectDatabaseRow[] }
  'dbs:create': { request: CreateDatabaseInput; response: CreateDatabaseResult }
  'dbs:test': { request: { id: string }; response: TestDatabaseResult }
  'projects:brief': { request: void; response: Array<{ id: string; name: string }> }
  'dbs:testExternal': { request: ExternalDatabaseInput; response: ExternalTestResult }
  'dbs:addExternal': { request: ExternalDatabaseInput; response: AddExternalResult }
}

/** Channels still allowed while a user must change their password. */
export const ALLOWED_DURING_PASSWORD_CHANGE: readonly IpcChannel[] = [
  'auth:me',
  'auth:logout',
  'auth:changePassword'
]

export type IpcChannel = keyof IpcContract

/** Every channel and who may call it. A channel missing here cannot be called at all. */
export const IPC_ACCESS: Readonly<Record<IpcChannel, Access>> = {
  'app:getInfo': 'public',
  'db:status': 'public',
  'db:start': 'admin',
  'db:stop': 'admin',
  'setup:status': 'public',
  'setup:createOwner': 'public', // only works while no Owner exists (checked in the backend)
  'auth:me': 'public',
  'auth:login': 'public',
  'auth:logout': 'public',
  'auth:register': 'public',
  'users:list': 'admin',
  'users:setStatus': 'admin',
  'users:setAccess': 'admin',
  'users:update': 'admin',
  'users:resetPassword': 'admin',
  'users:delete': 'admin',
  'users:setRole': 'admin',
  'users:createAdmin': 'admin',
  'auth:changePassword': 'signedIn',
  'plans:list': 'admin',
  'plans:save': 'admin',
  'plans:delete': 'admin',
  'users:assignPlan': 'admin',
  'payments:list': 'admin',
  'payments:record': 'admin',
  'payments:review': 'admin',
  'payments:refund': 'admin',
  'payments:evidence': 'admin',
  'access:getFree': 'admin',
  'access:saveFree': 'admin',
  'users:entitlements': 'admin',
  'users:setPermissions': 'admin',
  'me:entitlements': 'signedIn',
  'projects:mine': { module: 'projects' },
  'users:detail': 'admin',
  'overview:admin': 'admin',
  'overview:markRead': 'admin',
  'me:overview': 'signedIn',
  'me:markRead': 'signedIn',
  // Installs: administrators always; users only when the Owner allowed it (checked in the handler).
  'system:runtimes': 'signedIn',
  'system:computer': 'admin',
  'mariadb:status': 'admin',
  'mariadb:plan': 'admin',
  'mariadb:install': 'admin',
  'mariadb:startStop': 'admin',
  'computerSetup:plan': 'signedIn',
  'computerSetup:start': 'signedIn',
  'computerSetup:status': 'signedIn',
  'projects:pickFolder': { module: 'projects' },
  'projects:pickZip': 'admin',
  'projects:extractZip': 'admin',
  'projects:addApps': { module: 'projects' },
  'projects:relations': { module: 'projects' },
  'products:list': 'admin',
  'products:save': 'admin',
  'products:review': 'admin',
  'products:lastReview': 'admin',
  'products:remove': 'admin',
  'products:detail': 'admin',
  'products:saveBranding': 'admin',
  'products:pickLogo': 'admin',
  'products:setLogo': 'admin',
  'products:logo': 'admin',
  'products:saveCustomer': 'admin',
  'products:removeCustomer': 'admin',
  'products:preparePackage': 'admin',
  'products:startPackage': 'admin',
  'products:packages': 'admin',
  'products:showPackage': 'admin',
  'licences:list': 'admin',
  'licences:issue': 'admin',
  'licences:activate': 'admin',
  'licences:deactivate': 'admin',
  'licences:revoke': 'admin',
  'licences:revocationList': 'admin',
  'licences:check': 'admin',
  'licences:publicKey': 'admin',
  'traffic:sources': 'admin',
  'traffic:pickLog': 'admin',
  'traffic:add': 'admin',
  'traffic:test': 'admin',
  'traffic:remove': 'admin',
  'traffic:report': 'admin',
  'social:apps': 'admin',
  'social:saveApp': 'admin',
  'social:removeApp': 'admin',
  'social:accounts': 'admin',
  'social:addToken': 'admin',
  'social:signIn': 'admin',
  'social:signInStatus': 'admin',
  'social:test': 'admin',
  'social:remove': 'admin',
  'posts:list': 'admin',
  'posts:save': 'admin',
  'posts:approve': 'admin',
  'posts:publish': 'admin',
  'posts:retry': 'admin',
  'posts:cancel': 'admin',
  'posts:delete': 'admin',
  'posts:markPosted': 'admin',
  'posts:fbPages': 'admin',
  'posts:pinBoards': 'admin',
  'campaigns:list': 'admin',
  'campaigns:save': 'admin',
  'campaigns:setStatus': 'admin',
  'campaigns:delete': 'admin',
  'campaigns:checklist': 'admin',
  'promo:settings': 'admin',
  'promo:saveSettings': 'admin',
  'promo:grants': 'admin',
  'promo:grant': 'admin',
  'promo:end': 'admin',
  'promo:requests': 'admin',
  'promo:decide': 'admin',
  'boosts:list': 'admin',
  'boosts:save': 'admin',
  'boosts:approve': 'admin',
  'boosts:setStatus': 'admin',
  'me:promotion': 'signedIn',
  'me:requestPromotion': 'signedIn',
  'mreports:report': 'admin',
  'mreports:refresh': 'admin',
  'mreports:export': 'admin',
  'seo:check': 'admin',
  'seo:history': 'admin',
  'graphics:render': 'admin',
  'graphics:save': 'admin',
  'graphics:pickImage': 'admin',
  'market:summary': 'admin',
  'market:orders': 'admin',
  'market:createOrder': 'admin',
  'market:pickEvidence': 'admin',
  'market:approvePayment': 'admin',
  'market:cancelOrder': 'admin',
  'market:refund': 'admin',
  'market:deliver': 'admin',
  'market:tickets': 'admin',
  'market:createTicket': 'admin',
  'market:ticketMessage': 'admin',
  'market:releases': 'admin',
  'market:addRelease': 'admin',
  'market:saveDocs': 'admin',
  'products:preview': 'admin',
  'projects:scan': { module: 'projects' },
  'projects:add': { module: 'projects' },
  'projects:addParts': { module: 'projects' },
  'projects:list': { module: 'projects' },
  'projects:clone': { module: 'projects' },
  'projects:cloneJobs': { module: 'projects' },
  'projects:detail': { module: 'projects' },
  'projects:update': { module: 'projects' },
  'projects:updateApp': { module: 'projects' },
  'projects:rescan': { module: 'projects' },
  'projects:approveCommands': 'admin',
  'projects:dataSources': { module: 'projects' },
  'projects:dataPreview': { module: 'projects' },
  'projects:dataLoad': 'admin',
  'projects:codeCheck': { module: 'projects' },
  'projects:applyFix': 'admin',
  'projects:undoFix': 'admin',
  'backups:view': 'admin',
  'backups:settings': 'admin',
  'backups:pickFolder': 'admin',
  'backups:run': 'admin',
  'backups:runProject': 'admin',
  'backups:runFiles': 'admin',
  'backups:runProjectAll': 'admin',
  'build:startAll': 'admin',
  'backups:inspect': 'admin',
  'backups:restore': 'admin',
  'backups:schedule': 'admin',
  'backups:verify': 'admin',
  'runner:start': 'admin',
  'runner:stop': 'admin',
  'runner:status': 'admin',
  'runner:output': 'admin',
  'runner:open': 'admin',
  'runner:installPlan': 'admin',
  'runner:install': 'admin',
  'runner:settings': 'admin',
  'runner:startProject': 'admin',
  'runner:stopProject': 'admin',
  'runner:projectStatus': 'admin',
  'runner:overview': 'admin',
  'resources:view': 'admin',
  'resources:saveLimits': 'admin',
  'storage:scan': 'admin',
  'storage:state': 'admin',
  'storage:export': 'admin',
  'storage:cleanup': 'admin',
  'git:project': 'admin',
  'projects:readiness': 'admin',
  'projects:saveRunEnv': 'admin',
  'projects:autoFill': 'admin',
  'git:commit': 'admin',
  'git:branch': 'admin',
  'git:remote': 'admin',
  'git:tag': 'admin',
  'deploy:plan': 'admin',
  'deploy:resources': 'admin',
  'deploy:link': 'admin',
  'deploy:view': 'admin',
  'deploy:prepare': 'admin',
  'deploy:start': 'admin',
  'deploy:uploadPrepare': 'admin',
  'deploy:uploadStart': 'admin',
  'server:list': 'admin',
  'build:plan': 'admin',
  'build:start': 'admin',
  'build:history': 'admin',
  'build:open': 'admin',
  'build:remove': 'admin',
  'build:removeOlder': 'admin',
  'server:probe': 'admin',
  'server:add': 'admin',
  'server:test': 'admin',
  'server:remove': 'admin',
  'server:link': 'admin',
  'server:prepare': 'admin',
  'server:start': 'admin',
  'runner:stopAll': 'admin',
  'security:report': 'admin',
  'security:audit': 'admin',
  'security:endSession': 'admin',
  'security:unlock': 'admin',
  'security:projectScans': 'admin',
  'security:scanSecrets': 'admin',
  'security:scanPackages': 'admin',
  'security:findings': 'admin',
  'websites:list': 'admin',
  'websites:published': 'admin',
  'websites:add': 'admin',
  'websites:update': 'admin',
  'websites:archive': 'admin',
  'websites:open': 'admin',
  'websites:check': 'admin',
  'websites:checkAll': 'admin',
  'websites:history': 'admin',
  'websites:setMode': 'admin',
  'websites:repairPlan': 'admin',
  'websites:zapScan': 'admin',
  'security:scanTool': 'admin',
  'security:scanIntegrity': 'admin',
  'security:acceptBaseline': 'admin',
  'security:backupLocation': 'admin',
  'security:scanBackups': 'admin',
  'tools:list': 'admin',
  'hosting:list': 'admin',
  'computers:list': 'admin',
  'computers:rename': 'admin',
  'computers:setMain': 'admin',
  'computers:openPairing': 'admin',
  'computers:closePairing': 'admin',
  'computers:approve': 'admin',
  'computers:reject': 'admin',
  'computers:join': 'admin',
  'computers:cancelJoin': 'admin',
  'computers:syncNow': 'admin',
  'computers:syncPause': 'admin',
  'computers:remove': 'admin',
  'computers:resolveConflict': 'admin',
  'hosting:add': 'admin',
  'hosting:test': 'admin',
  'hosting:remove': 'admin',
  'hosting:resources': 'admin',
  'websites:linkHosting': 'admin',
  'tools:verify': 'admin',
  'tools:set': 'admin',
  'alerts:centre': 'admin',
  'alerts:saveSettings': 'admin',
  'alerts:markRead': 'admin',
  'reports:export': 'admin',
  'reports:show': 'admin',
  'runtimes:fixPlan': 'signedIn',
  'runtimes:install': 'signedIn',
  'runtimes:jobs': 'signedIn',
  'runtimes:openDownload': 'signedIn',
  'runtimes:installPolicy': 'signedIn',
  'runtimes:setInstallPolicy': 'admin',
  'db:centre': 'admin',
  'dbs:list': 'admin',
  'dbs:create': 'admin',
  'dbs:test': 'admin',
  'projects:brief': 'admin',
  'dbs:testExternal': 'admin',
  'dbs:addExternal': 'admin'
}

export const IPC_CHANNELS = Object.keys(IPC_ACCESS) as IpcChannel[]

/** Result envelope: errors are returned as data, never thrown across the bridge. */
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export interface DdccApi {
  invoke<C extends IpcChannel>(
    channel: C,
    request?: IpcContract[C]['request']
  ): Promise<IpcResult<IpcContract[C]['response']>>
}
