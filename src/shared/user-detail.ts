// One user's full picture for administrators: account, access, activity, payments, devices, sign-ins.
import type { Entitlements } from './access'
import type { UserRow } from './ipc'
import type { PaymentRow } from './payments'

export interface ActivityRow {
  id: string
  at: string
  action: string
  /** Who did it: the user themselves, an administrator, or null for the system. */
  by: string | null
}

export interface DeviceRow {
  id: string
  name: string
  firstSeenAt: string
  lastSeenAt: string
  revoked: boolean
}

export interface SignInRow {
  id: string
  at: string
  expiresAt: string
  endedAt: string | null
  active: boolean
}

export interface UserDetail {
  user: UserRow
  entitlements: Entitlements | null
  activity: ActivityRow[]
  payments: PaymentRow[]
  devices: DeviceRow[]
  signIns: SignInRow[]
}

export type UserDetailResult = { ok: true; detail: UserDetail } | { ok: false; error: string }

/** Plain-language names for audit actions. Unknown actions are shown as they are. */
export const ACTION_LABELS: Record<string, string> = {
  'setup.ownerCreated': 'Owner account created',
  'project.added': 'Added a project',
  'project.updated': 'Changed project details',
  'project.appUpdated': 'Changed an app of a project',
  'project.rescanned': 'Read a project again',
  'project.dataLoaded': 'Loaded data into a project database',
  'project.fixApplied': 'Applied a code fix (backup kept)',
  'project.fixUndone': 'Undid a code fix',
  'backup.made': 'Made a backup of DDCC data (checked)',
  'backup.projectDb': 'Made a backup of a project database (checked)',
  'backup.projectFiles': 'Made a backup of project files (checked)',
  'backup.restored': 'Restored from a backup (safety backup first)',
  'backup.restoredDdcc': "Restored DDCC's own data from a backup",
  'backup.schedule': 'Changed the backup schedule',
  'backup.scheduledRun': 'Scheduled backups ran',
  'backup.pruned': 'Removed old scheduled backups (keep-N rule)',
  'app.started': 'Started an app on this computer',
  'app.stopped': 'Stopped an app',
  'app.crashed': 'An app stopped by itself',
  'app.installStarted': "Started installing an app's packages",
  'app.installed': "An app's packages were installed",
  'app.installFailed': "Installing an app's packages failed",
  'app.installStopped': "Stopped installing an app's packages",
  'app.restarted': 'An app was started again after it stopped by itself',
  'app.restartGaveUp': 'An app kept stopping; no more automatic restarts',
  'app.unhealthy': "An app's health check is failing",
  'app.runSettings': 'Changed health check / restart settings of an app',
  'project.startAll': 'Started a whole project',
  'user.madeAdmin': 'Made a user an administrator',
  'user.adminRemoved': 'Changed an administrator to a normal user',
  'user.adminCreated': 'Created an administrator account',
  'project.restartAll': 'Restarted a whole project',
  'project.runSettings': 'Changed the settings a project gets when it runs',
  'project.started': 'All apps of a project started',
  'project.startFailed': 'Some apps of a project did not start',
  'project.stopped': 'Stopped a whole project',
  'app.stoppedAll': 'Stopped all running apps',
  'resources.limits': 'Changed resource alert limits',
  'storage.scanned': 'Made a storage report of a project',
  'storage.exported': 'Saved a storage report',
  'storage.cleaned': 'Moved project items to the Recycle Bin',
  'git.commit': 'Committed project changes to Git',
  'git.branchCreated': 'Created a Git branch',
  'git.switched': 'Switched Git branch',
  'git.pulled': 'Pulled commits',
  'git.pushed': 'Pushed commits',
  'git.tagged': 'Made a release tag',
  'git.tagPushed': 'Sent a release tag',
  'deploy.linked': 'Linked an app to a hosting project',
  'deploy.unlinked': 'Removed an app\u2019s hosting link',
  'deploy.started': 'Started a deployment',
  'deploy.uploaded': 'Uploaded a site to a host',
  'deploy.finished': 'Deployment finished',
  'deploy.serverLinked': 'Linked an app to a folder on a server',
  'deploy.serverUnlinked': 'Removed an app\u2019s server link',
  'server.added': 'Added a server (identity confirmed)',
  'server.removed': 'Removed a server',
  'build.started': 'Started a build',
  'product.created': 'Created a product (Product Studio)',
  'product.updated': 'Changed a product',
  'product.reviewed': 'Reviewed a product for sale',
  'product.removed': 'Removed a product record',
  'product.branded': 'Changed product branding / settings',
  'product.logo': 'Changed a product logo',
  'product.customerAdded': 'Added a product customer',
  'product.customerUpdated': 'Changed a product customer',
  'product.customerRemoved': 'Removed a product customer',
  'product.packaged': 'Made a customer package (approved)',
  'licence.issued': 'Issued a product licence',
  'marketing.sourceAdded': 'Connected a visitor-tracking source',
  'marketing.sourceTested': 'Checked a visitor-tracking source',
  'marketing.sourceRemoved': 'Removed a visitor-tracking source',
  'licence.activated': 'Activated a device for a licence',
  'licence.deactivated': 'Deactivated a licence device',
  'licence.revoked': 'Revoked a product licence',
  'order.created': 'Created an order',
  'order.paid': 'Approved an order payment',
  'order.cancelled': 'Cancelled an order',
  'order.refunded': 'Recorded a refund',
  'order.delivered': 'Delivered a package to a customer',
  'support.opened': 'Opened a support request',
  'support.updated': 'Updated a support request',
  'release.recorded': 'Recorded a product release',
  'product.docs': 'Edited a product user guide',
  'build.allStarted': 'Built all apps of a project',
  'backup.projectAll': 'Backed up a whole project',
  'project.zipUnpacked': 'Unpacked a ZIP archive into a new folder',
  'project.appsAdded': 'Added apps from another folder to a project',
  'build.removed': 'Removed a build\u2019s kept outputs',
  'app.built': 'App built',
  'app.buildFailed': 'Build failed',
  'app.buildStopped': 'Build stopped',
  'backup.restoreFailed': 'A restore failed (nothing was changed)',
  'backup.failed': 'A backup failed',
  'backup.verified': 'Checked a backup file',
  'backup.settings': 'Changed backup settings',
  'backup.beforeUpdate': 'Safety backup before a database update',
  'project.dataLoadFailed': 'Loading data into a project database failed (nothing changed)',
  'project.commandsApproved': 'Approved an app\'s scripts',
  'project.commandsRevoked': 'Withdrew approval of an app\'s scripts',
  'project.cloneStarted': 'Started downloading a repository',
  'project.cloned': 'Repository download finished',
  'security.sessionEnded': "Ended someone's session",
  'security.signInUnlocked': 'Lifted a sign-in lock',
  'security.secretScan': 'Scanned a project for secrets',
  'security.packageScan': 'Checked project packages for vulnerabilities',
  'website.added': 'Added a website',
  'website.updated': 'Changed a website',
  'website.archived': 'Archived a website',
  'website.restored': 'Restored a website',
  'website.checked': 'Checked a website',
  'website.modeChanged': 'Changed a website\'s protection mode',
  'security.alertSettings': 'Changed alert and schedule settings',
  'security.reportExported': 'Saved a security report',
  'security.configScan': 'Checked project config files (Trivy)',
  'security.malwareScan': 'Scanned a project for malware (ClamAV)',
  'security.toolVerified': 'Verified a security tool',
  'security.integrityCheck': 'Checked project file integrity',
  'security.integrityAccepted': 'Accepted current project files as the integrity baseline',
  'security.backupLocation': 'Set a project backup folder',
  'security.backupCheck': 'Checked project backups',
  'security.toolChanged': 'Changed a security tool setting',
  'website.zapScan': 'Ran a ZAP baseline scan',
  'website.hostingLinked': 'Linked a website to a hosting account',
  'hosting.connected': 'Connected a hosting account',
  'computer.registered': 'Recorded this computer',
  'computer.renamed': 'Renamed a computer',
  'computer.mainChanged': 'Chose the main computer',
  'computer.pairingOpened': 'Allowed a computer to join',
  'computer.pairingClosed': 'Closed pairing',
  'computer.joinRequested': 'A computer asked to join',
  'computer.approved': 'Approved a computer',
  'computer.rejected': 'Rejected a computer',
  'computer.joinSent': 'Asked another computer to join it',
  'computer.joined': 'Was approved by another computer',
  'computer.joinRefused': 'Join request refused',
  'computer.joinCancelled': 'Cancelled a join request',
  'computer.removed': 'Removed a computer',
  'sync.manual': 'Synced now',
  'sync.paused': 'Paused sync',
  'sync.resumed': 'Resumed sync',
  'sync.conflictResolved': 'Resolved a sync conflict',
  'auth.deviceLimit': 'Sign-in refused: device limit',
  'hosting.tested': 'Tested a hosting connection',
  'hosting.removed': 'Removed a hosting connection',
  'database.created': 'Created a project database',
  'database.externalAdded': 'Connected an external database',
  'runtime.installStarted': 'Started installing a tool',
  'runtime.installFinished': 'Tool installation finished',
  'runtime.setupStarted': 'Started the one-click setup',
  'runtime.setupFinished': 'One-click setup finished',
  'mariadb.installed': 'Installed the MariaDB (MySQL) server',
  'mariadb.installFailed': 'MariaDB (MySQL) server install failed',
  'mariadb.started': 'Started the MariaDB (MySQL) server',
  'mariadb.stopped': 'Stopped the MariaDB (MySQL) server',
  'auth.login': 'Signed in',
  'auth.loginFailed': 'Failed sign-in attempt',
  'auth.registered': 'Registered',
  'auth.passwordChanged': 'Changed password',
  'user.approved': 'Account approved',
  'user.statusChanged': 'Account status changed',
  'user.setPaid': 'Set as PAID',
  'user.setFree': 'Set as FREE',
  'user.edited': 'Account details edited',
  'user.passwordReset': 'Password reset by an administrator',
  'user.deleted': 'Account deleted',
  'user.planAssigned': 'Plan assigned',
  'user.permissionsChanged': 'Module exceptions changed',
  'payment.recorded': 'Payment recorded',
  'payment.approved': 'Payment approved',
  'payment.rejected': 'Payment rejected',
  'payment.refunded': 'Payment refunded',
  'plan.created': 'Plan created',
  'plan.updated': 'Plan changed',
  'plan.deleted': 'Plan deleted',
  'access.freePolicyUpdated': 'FREE access changed'
}
