import { app, BrowserWindow, session, shell, type IpcMainInvokeEvent } from 'electron'
import { dirname, join } from 'node:path'
import { handle, registerIpcRouter } from './core/ipc-router'
import { ensureDataFolders } from './core/paths'
import { getDbStatus, startDatabase, stopDatabase } from './database/postgres-manager'
import { createOwner, getSetupStatus } from './auth/setup'
import { changePassword, forgetWindow, login, logout, register } from './auth/auth-service'
import {
  deleteUser,
  setUserRole,
  createAdmin,
  listUsers,
  resetPassword,
  setUserAccess,
  setUserStatus,
  updateUser,
  whyNotAllowed
} from './users/user-admin'
import { assignPlan, deletePlan, listPlans, savePlan } from './users/plans'
import { listPayments, openEvidence, recordPayment, refundPayment, reviewPayment } from './users/payments'
import { getEntitlements, getFreePolicy, myProjects, saveFreePolicy, setPermissions } from './users/entitlements'
import { getUserDetail } from './users/user-detail'
import { adminOverview, markNotificationsRead, userOverview } from './users/overview'
import { auditLog, endSession, recordWindowPreferences, securityReport, unlockSignIn } from './security/security'
import { acceptIntegrityBaseline, projectScans, scanFindings, scanProjectBackups, scanProjectIntegrity, scanProjectPackages, scanProjectSecrets, scanProjectWithTool, setBackupLocation } from './security/scans'
import { setTool, toolsReport, verifyTool } from './security/tools'
import { exportReport, showReport } from './security/reports'
import { addConnection, connectionResources, linkWebsite, listConnections, removeConnection, testConnection } from './hosting/hosting'
import { listComputers, renameComputer, setMainComputer } from './computers/computers'
import { approveComputer, cancelJoin, closePairing, joinComputer, openPairing, rejectComputer, stopPairing } from './computers/pairing'
import { removeComputer, resolveConflict, setSyncPaused, stopSync, syncNow } from './computers/sync'
import { alertCentre, markAlertsRead, saveAlertSettings, startScheduler, stopScheduler } from './security/alerts'
import { addWebsite, checkAllWebsites, checkWebsite, listWebsites, openWebsite, publishedSites, setWebsiteArchived, setWebsiteMode, updateWebsite, websiteHistory, websiteRepairPlan, zapScanWebsite } from './websites/websites'
import { addProject, addProjectFromParts, listCloneJobs, listProjects, pickFolder, pickZip, scanProject, startClone } from './projects/projects'
import { addAppsToProject, extractZip } from './projects/more-sources'
import { approveCommands, projectDetail, rescanProject, updateApp, updateProject } from './projects/project-details'
import { dataLoad, dataPreview, dataSources } from './projects/project-data'
import { applyFix, codeCheck, undoFix } from './projects/code-fixes'
import { backupsView, pickBackupFolder, inspectBackup, restoreBackup, runBackupNow, saveSchedule, startBackupScheduler, stopBackupScheduler, runProjectBackup, runProjectFilesBackup, runProjectAllBackup, saveBackupSettings, verifyBackup } from './backup/ddcc-backup'
import { resourcesView, startResourceMonitor, stopResourceMonitor } from './resources/monitor'
import { saveResourceLimits } from './resources/resource-alerts'
import { cleanupItems, exportStorageReport, startStorageScan, storageState } from './resources/storage'
import { branchAction, commitFiles, projectGit, remoteAction, tagAction } from './git/git'
import { projectDeployPlan } from './deploy/planner'
import { deployResources, deployView, linkDeploy, prepareDeploy, startDeploy } from './deploy/git-deploy'
import { prepareUpload, startUpload } from './deploy/upload-deploy'
import { projectBuildPlan } from './build/compat'
import { projectRelations } from './projects/relations'
import { configPreview, logoData, pickLogo, productDetail, removeCustomer, saveBranding, saveCustomer, setLogo } from './products/branding'
import { activateLicence, checkLicence, deactivateDevice, issueLicence, licencePublicKey, listLicences, revocationList, revokeLicence } from './products/licences'
import { addSocialToken, listSocialAccounts, listSocialApps, removeSocialAccount, removeSocialApp, saveSocialApp, socialSignInStatus, startSocialSignIn, testSocialAccount } from './marketing/social'
import { exportResultsCsv, marketingReport, refreshResults } from './marketing/insights'
import { marketingCheck, marketingCheckHistory } from './marketing/seo-check'
import { pickGraphicImage, renderGraphic, saveGraphic } from './marketing/graphics'
import { approveBoost, campaignChecklist, decidePromotion, deleteCampaign, endPromotion, grantPromotion, listBoosts, listCampaigns, listGrants, listPromotionRequests, myPromotion, promotionSettings, requestPromotion, saveBoost, saveCampaign, savePromotionSettings, setBoostStatus, setCampaignStatus } from './marketing/campaigns'
import { approvePost, cancelPost, deletePost, facebookPages, listPosts, markPostedByYou, pinterestBoards, publishPostNow, recoverInterruptedPosts, retryPost, savePost, startPostScheduler } from './marketing/posts'
import { addTrafficSource, listTrafficSources, pickTrafficLog, removeTrafficSource, testTrafficSource, trafficReport } from './marketing/traffic'
import { addRelease, addTicketMessage, approvePayment, cancelOrder, createOrder, createTicket, deliverOrder, listOrders, listReleases, listTickets, marketSummary, pickEvidence, refundOrder, saveDocs } from './products/marketplace'
import { listPackages, preparePackage, showPackage, startPackage } from './products/packaging'
import { listProducts, productReview, removeProduct, reviewProduct, saveProduct } from './products/products'
import { buildAll, buildHistory, openBuild, removeBuild, removeOlderBuilds, startBuild } from './build/builds'
import { addServer, linkServer, listServers, prepareServerDeploy, probeServer, removeServer, startServerDeploy, testServer } from './deploy/server-deploy'
import { checkComputer } from './system/computer-check'
import { mariaInstallPlan, mariaStartStop, mariaStatus, startMaria, startMariaInstall, stopMaria } from './database/mariadb-manager'
import { autoFillRunSettings, projectReadiness, saveProjectRunSettings } from './projects/readiness'
import { appOutput, appStatus, installApp, installPlan, openApp, projectRunStatus, runningOverview, saveRunSettings, startApp, startProject, stopAllApps, stopApp, stopEverything, stopProject } from './runner/app-runner'
import { assertMayInstall, detectRuntimes, getFixPlan, listInstallJobs, openDownloadPage, setUserInstallPolicy, setupPlan, setupStatus, startInstall, startSetup, userInstallPolicy } from './system/runtimes'
import { inspectDatabases } from './database/inspector'
import {
  addExternalDatabase,
  createLocalDatabase,
  listProjectDatabases,
  listProjectsBrief,
  testExternalDetails,
  testProjectDatabase
} from './database/project-databases'

let mainWindow: BrowserWindow | null = null

const devServerUrl = process.env['ELECTRON_RENDERER_URL']

function isTrustedUrl(url: string): boolean {
  if (devServerUrl && url.startsWith(devServerUrl)) return true
  return url.startsWith('file://')
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  return event.senderFrame !== null && isTrustedUrl(event.senderFrame.url)
}

function createWindow(): void {
  const webPreferences = {
    preload: join(__dirname, '../preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true
  }
  recordWindowPreferences(webPreferences)
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'DDCC',
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences
  })

  // Test windows open in the background without taking focus, so they are not clicked by accident while you work.
  mainWindow.once('ready-to-show', () => (process.env['DDCC_SMOKE_TEST'] === '1' ? mainWindow?.showInactive() : mainWindow?.show()))

  if (process.env['DDCC_SMOKE_TEST'] === '1') runSmokeTest(mainWindow)

  // Never navigate the app window away from DDCC; open external links in the browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })

  if (devServerUrl) void mainWindow.loadURL(devServerUrl)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))

  const windowId = mainWindow.webContents.id
  mainWindow.on('closed', () => {
    forgetWindow(windowId) // closing the window signs out
    mainWindow = null
  })
}

/** Smoke tests: removes a temporary test folder; retries while Windows (antivirus, indexer) holds a file, never crashes the run. */
function rmTemp(fs: typeof import('node:fs'), p: string): void {
  try {
    fs.rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (e) {
    console.log(`[smoke] could not remove ${p}: ${(e as Error).message}`)
  }
}

/** First-run setup checks, driven through the real UI bridge. */
async function smokeTestSetup(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)

  const s1 = await call('setup:status')
  if (!s1.ok || s1.data.needsSetup !== true) failures.push(`fresh install should need setup: ${JSON.stringify(s1)}`)

  // The UI shows the wizard on a fresh install.
  let wizardShown = false
  for (let i = 0; i < 360 && !wizardShown; i++) {
    wizardShown = await win.webContents.executeJavaScript('!!document.querySelector("[data-testid=setup-wizard]")')
    if (!wizardShown) await new Promise((r) => setTimeout(r, 250))
  }
  if (!wizardShown) failures.push('setup wizard not shown')

  const good = { fullName: 'Test Owner', email: 'Owner@Example.com', username: 'owner', password: 'Str0ng-Passw0rd!' }
  const weak = await call('setup:createOwner', { ...good, password: 'short' })
  if (!weak.ok || weak.data.ok !== false || !weak.data.fieldErrors?.password) failures.push('weak password accepted')

  const created = await call('setup:createOwner', good)
  if (!created.ok || created.data.ok !== true) failures.push(`owner not created: ${JSON.stringify(created)}`)

  const again = await call('setup:createOwner', { ...good, username: 'owner2', email: 'other@example.com' })
  if (!again.ok || again.data.ok !== false) failures.push('a second owner was allowed')

  const s2 = await call('setup:status')
  if (!s2.ok || s2.data.needsSetup !== false) failures.push('setup still needed after owner created')

  const { getPrisma } = await import('./database/client')
  const owner = await getPrisma().user.findUnique({ where: { username: 'owner' } })
  if (!owner) failures.push('owner row missing')
  else {
    if (!owner.passwordHash.startsWith('$argon2id$')) failures.push('password not hashed with Argon2id')
    if (owner.passwordHash.includes(good.password)) failures.push('plain password stored')
    if (owner.email !== 'owner@example.com') failures.push('email not normalised')
    if (owner.role !== 'OWNER' || owner.status !== 'ACTIVE') failures.push('owner role/status wrong')
    const { verifyPassword } = await import('./auth/password')
    if (!(await verifyPassword(good.password, owner.passwordHash))) failures.push('correct password not verified')
    if (await verifyPassword('Wrong-Passw0rd!', owner.passwordHash)) failures.push('wrong password verified')

    // Database rule: the Owner can never get an expiry date.
    const blocked = await getPrisma()
      .user.update({ where: { id: owner.id }, data: { accessExpiresAt: new Date() } })
      .then(
        () => false,
        () => true
      )
    if (!blocked) failures.push('database allowed an expiry date on the Owner')
  }
  console.log(`SMOKE_SETUP ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Login, registration and backend permission checks, driven through the real UI bridge. */
async function smokeTestAuth(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const ownerPw = 'Str0ng-Passw0rd!'

  // Not signed in: admin-only channels are refused by the backend.
  const denied = await call('db:stop')
  expect(!denied.ok && /sign in/i.test(denied.error), `db:stop allowed without login: ${JSON.stringify(denied)}`)
  expect((await call('auth:me')).data === null, 'auth:me not null before login')

  // Registration always creates a pending FREE USER, even if the request asks for more.
  const reg = await call('auth:register', {
    fullName: 'Normal Person', email: 'person@example.com', username: 'person', password: 'Us3r-Passw0rd!',
    role: 'OWNER', status: 'ACTIVE', accessType: 'PAID'
  })
  expect(reg.ok && reg.data.ok === true, `registration failed: ${JSON.stringify(reg)}`)
  const dup = await call('auth:register', {
    fullName: 'Copy', email: 'other@example.com', username: 'person', password: 'Us3r-Passw0rd!'
  })
  expect(dup.ok && dup.data.ok === false && !!dup.data.fieldErrors?.username, 'duplicate username accepted')
  const { getPrisma } = await import('./database/client')
  const person = await getPrisma().user.findUnique({ where: { username: 'person' } })
  expect(person?.role === 'USER' && person.status === 'PENDING' && person.accessType === 'FREE',
    `registered user has wrong role/status/access: ${person?.role}/${person?.status}/${person?.accessType}`)

  // Pending users cannot sign in.
  const pending = await call('auth:login', { mode: 'user', login: 'person', password: 'Us3r-Passw0rd!' })
  expect(pending.ok && pending.data.ok === false && /approval/i.test(pending.data.error), 'pending user signed in')

  // Wrong login button / wrong password.
  const wrongMode = await call('auth:login', { mode: 'user', login: 'owner', password: ownerPw })
  expect(wrongMode.data?.ok === false && /ADMINISTRATOR LOGIN/.test(wrongMode.data.error), 'owner signed in via USER LOGIN')
  const wrongPw = await call('auth:login', { mode: 'admin', login: 'owner', password: 'Wrong-Passw0rd!' })
  expect(wrongPw.data?.ok === false && /Incorrect/.test(wrongPw.data.error), 'wrong password accepted')
  const noUser = await call('auth:login', { mode: 'admin', login: 'nobody', password: 'Wrong-Passw0rd!' })
  expect(noUser.data?.error === wrongPw.data?.error, 'unknown user gives a different error (reveals accounts)')

  // Approve the user (directly, until the user management screen exists) and sign in as a USER.
  await getPrisma().user.update({ where: { username: 'person' }, data: { status: 'ACTIVE' } })
  const asUser = await call('auth:login', { mode: 'user', login: 'person', password: 'Us3r-Passw0rd!' })
  expect(asUser.data?.ok === true, `approved user could not sign in: ${JSON.stringify(asUser)}`)
  const userDenied = await call('db:stop')
  expect(!userDenied.ok && /Administrator/.test(userDenied.error), 'normal user allowed to stop the database')

  // Suspending a signed-in user ends their session on the very next request.
  await getPrisma().user.update({ where: { username: 'person' }, data: { status: 'SUSPENDED' } })
  expect((await call('auth:me')).data === null, 'suspended user still signed in')
  await call('auth:logout')

  // Owner signs in with email, case-insensitive.
  const asOwner = await call('auth:login', { mode: 'admin', login: 'OWNER@example.com', password: ownerPw })
  expect(asOwner.data?.ok === true, `owner could not sign in: ${JSON.stringify(asOwner)}`)
  const me = await call('auth:me')
  expect(me.data?.role === 'OWNER' && !('passwordHash' in (me.data ?? {})) && !('sessionId' in (me.data ?? {})),
    `auth:me wrong or leaks data: ${JSON.stringify(me)}`)

  await call('auth:logout')
  expect((await call('auth:me')).data === null, 'still signed in after logout')
  const afterLogout = await call('db:stop')
  expect(!afterLogout.ok, 'admin channel allowed after logout')

  // Lockout after 5 wrong passwords, even if the 6th is correct.
  for (let i = 0; i < 5; i++) await call('auth:login', { mode: 'user', login: 'person', password: 'Bad-Passw0rd!' + i })
  const locked = await call('auth:login', { mode: 'user', login: 'person', password: 'Us3r-Passw0rd!' })
  expect(locked.data?.ok === false && /Too many/.test(locked.data.error), `no lockout: ${JSON.stringify(locked)}`)

  // The UI shows the login screen with the three buttons.
  await win.webContents.reload()
  let buttons = ''
  for (let i = 0; i < 60 && !buttons.includes('REGISTER'); i++) {
    await new Promise((r) => setTimeout(r, 250))
    buttons = await win.webContents.executeJavaScript(
      'document.querySelector("[data-testid=login-screen]")?.innerText ?? ""'
    )
  }
  for (const label of ['ADMINISTRATOR LOGIN', 'USER LOGIN', 'REGISTER NEW ACCOUNT']) {
    expect(buttons.includes(label), `login screen missing "${label}"`)
  }

  console.log(`SMOKE_AUTH ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** User management checks: who may change whom, FREE/PAID, approval, audit log, UI. */
async function smokeTestUsers(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { hashPassword } = await import('./auth/password')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id

  expect(!(await call('users:list')).ok, 'users:list allowed while signed out')

  await call('auth:register', { fullName: 'Second User', email: 'second@example.com', username: 'second', password: 'Us3r-Passw0rd!' })
  const helperHash = await hashPassword('Adm1n-Passw0rd!')
  await prisma.user.createMany({
    data: [
      { fullName: 'Helper One', email: 'h1@example.com', username: 'helper1', passwordHash: helperHash, role: 'ADMIN', status: 'ACTIVE' },
      { fullName: 'Helper Two', email: 'h2@example.com', username: 'helper2', passwordHash: helperHash, role: 'ADMIN', status: 'ACTIVE' }
    ]
  })

  // Owner manages users.
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const list = await call('users:list')
  const rows: any[] = list.data ?? []
  expect(list.ok && rows.length === 5, `users:list should return 5 users: ${JSON.stringify(list).slice(0, 200)}`)
  expect(rows.find((r) => r.username === 'owner')?.canManage === false, 'owner row should not be manageable')
  expect(rows.every((r) => !('passwordHash' in r)), 'users:list leaks password hashes')

  const ownerChange = await call('users:setStatus', { userId: await id('owner'), status: 'DISABLED' })
  expect(ownerChange.data?.ok === false, 'owner account could be disabled')
  const ownerPaid = await call('users:setAccess', { userId: await id('owner'), accessType: 'PAID' })
  expect(ownerPaid.data?.ok === false, 'owner account could be set to PAID')

  const approve = await call('users:setStatus', { userId: await id('second'), status: 'ACTIVE' })
  expect(approve.data?.ok === true, `approve failed: ${JSON.stringify(approve)}`)
  const paid = await call('users:setAccess', { userId: await id('second'), accessType: 'PAID' })
  expect(paid.data?.ok === true, `set PAID failed: ${JSON.stringify(paid)}`)
  let second = await prisma.user.findUniqueOrThrow({ where: { username: 'second' } })
  expect(second.status === 'ACTIVE' && second.accessType === 'PAID', `second is ${second.status}/${second.accessType}`)
  await call('users:setAccess', { userId: second.id, accessType: 'FREE' })
  second = await prisma.user.findUniqueOrThrow({ where: { username: 'second' } })
  expect(second.accessType === 'FREE', 'set FREE failed')

  const bad1 = await call('users:setStatus', { userId: second.id, status: 'OWNER' })
  const bad2 = await call('users:setAccess', { userId: second.id, accessType: 'GOLD' })
  expect(bad1.data?.ok === false && bad2.data?.ok === false, 'invalid status/access accepted')

  const actions = (await prisma.auditLog.findMany({ where: { targetId: second.id } })).map((a) => a.action)
  for (const a of ['user.approved', 'user.setPaid', 'user.setFree']) expect(actions.includes(a), `audit log missing ${a}`)

  // Owner can manage administrators.
  const ownerOnAdmin = await call('users:setStatus', { userId: await id('helper1'), status: 'SUSPENDED' })
  expect(ownerOnAdmin.data?.ok === true, 'owner could not suspend an administrator')
  await call('users:setStatus', { userId: await id('helper1'), status: 'ACTIVE' })
  await call('auth:logout')

  // A non-owner administrator cannot change other administrators or themselves, but can manage users.
  const asHelper = await call('auth:login', { mode: 'admin', login: 'helper2', password: 'Adm1n-Passw0rd!' })
  expect(asHelper.data?.ok === true, `helper2 could not sign in: ${JSON.stringify(asHelper)}`)
  const onAdmin = await call('users:setStatus', { userId: await id('helper1'), status: 'SUSPENDED' })
  expect(onAdmin.data?.ok === false && /Only the Owner/.test(onAdmin.data.error), 'admin changed another admin')
  const onSelf = await call('users:setAccess', { userId: await id('helper2'), accessType: 'PAID' })
  expect(onSelf.data?.ok === false && /own account/.test(onSelf.data.error), 'admin changed own account')
  const onUser = await call('users:setStatus', { userId: second.id, status: 'SUSPENDED' })
  expect(onUser.data?.ok === true, 'admin could not suspend a normal user')
  await call('users:setStatus', { userId: second.id, status: 'ACTIVE' })
  await call('auth:logout')

  // A normal user cannot use user management at all.
  await call('auth:login', { mode: 'user', login: 'second', password: 'Us3r-Passw0rd!' })
  const asUser = await call('users:setAccess', { userId: second.id, accessType: 'PAID' })
  expect(!asUser.ok && /Administrator/.test(asUser.error), 'normal user changed their own access level')
  expect(!(await call('users:list')).ok, 'normal user could list users')
  await call('auth:logout')

  // UI: the owner sees the user management table.
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  await win.webContents.reload()
  let rowShown = false
  for (let i = 0; i < 360 && !rowShown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    rowShown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Users');
      if (tab && !document.querySelector('[data-testid=users-panel]')) tab.click();
      return !!document.querySelector('[data-testid=user-row-second]');
    })()`)
  }
  expect(rowShown, 'user management table not shown to the owner')
  await call('auth:logout')

  console.log(`SMOKE_USERS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Edit user, reset password (forced change), delete with safeguards. */
async function smokeTestUserEdits(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const ownerLogin = { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' }

  await call('auth:login', ownerLogin)

  // Edit
  const secondId = await id('second')
  const edit = await call('users:update', { userId: secondId, fullName: 'Second Renamed', email: 'Second2@Example.com', username: 'second2' })
  expect(edit.data?.ok === true, `edit failed: ${JSON.stringify(edit)}`)
  const edited = await prisma.user.findUniqueOrThrow({ where: { id: secondId } })
  expect(edited.username === 'second2' && edited.email === 'second2@example.com', 'edit not saved/normalised')
  const clash = await call('users:update', { userId: secondId, fullName: 'X Y', email: 'x@example.com', username: 'owner' })
  expect(clash.data?.ok === false && !!clash.data.fieldErrors?.username, 'duplicate username allowed on edit')
  const badEmail = await call('users:update', { userId: secondId, fullName: 'X Y', email: 'not-an-email', username: 'second2' })
  expect(badEmail.data?.ok === false && !!badEmail.data.fieldErrors?.email, 'invalid email allowed on edit')
  const editOwner = await call('users:update', { userId: await id('owner'), fullName: 'Hacked', email: 'o@example.com', username: 'owner' })
  expect(editOwner.data?.ok === false, 'owner account could be edited')
  expect((await prisma.auditLog.count({ where: { action: 'user.edited', targetId: secondId } })) === 1, 'edit not audit-logged')

  // Reset password of an administrator, then they must change it before doing anything else.
  const helperId = await id('helper1')
  const reset = await call('users:resetPassword', { userId: helperId })
  const temp: string = reset.data?.temporaryPassword ?? ''
  expect(reset.data?.ok === true && /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(temp), `reset failed: ${JSON.stringify(reset)}`)
  const helper = await prisma.user.findUniqueOrThrow({ where: { id: helperId } })
  expect(helper.mustChangePassword && !helper.passwordHash.includes(temp), 'reset did not set mustChangePassword or stored plain text')
  await call('auth:logout')

  const oldPw = await call('auth:login', { mode: 'admin', login: 'helper1', password: 'Adm1n-Passw0rd!' })
  expect(oldPw.data?.ok === false, 'old password still works after reset')
  const tempLogin = await call('auth:login', { mode: 'admin', login: 'helper1', password: temp })
  expect(tempLogin.data?.ok === true && tempLogin.data.user.mustChangePassword === true, `temp login failed: ${JSON.stringify(tempLogin)}`)
  const blocked = await call('users:list')
  expect(!blocked.ok && /change your password/.test(blocked.error), 'admin used DDCC before changing a reset password')
  const wrongCurrent = await call('auth:changePassword', { currentPassword: 'nope', newPassword: 'N3w-Adm1n-Pass!' })
  expect(wrongCurrent.data?.ok === false, 'password changed with a wrong current password')
  const sameAgain = await call('auth:changePassword', { currentPassword: temp, newPassword: temp })
  expect(sameAgain.data?.ok === false, 'new password equal to the temporary one accepted')
  const changed = await call('auth:changePassword', { currentPassword: temp, newPassword: 'N3w-Adm1n-Pass!' })
  expect(changed.data?.ok === true, `password change failed: ${JSON.stringify(changed)}`)
  expect((await call('users:list')).ok, 'still blocked after changing password')
  await call('auth:logout')
  const tempAgain = await call('auth:login', { mode: 'admin', login: 'helper1', password: temp })
  expect(tempAgain.data?.ok === false, 'temporary password still works after change')

  // Delete: refused while the user owns a project; needs the typed username; never the Owner or yourself.
  await call('auth:login', ownerLogin)
  const helper2Id = await id('helper2')
  await prisma.project.create({ data: { name: 'Kept project', slug: 'kept-project', ownerId: helper2Id } })
  const withProject = await call('users:delete', { userId: helper2Id, confirmUsername: 'helper2' })
  expect(withProject.data?.ok === false && /project/.test(withProject.data.error), 'user with a project was deleted')
  expect((await prisma.project.count({ where: { slug: 'kept-project' } })) === 1, 'project lost')
  const wrongTyped = await call('users:delete', { userId: secondId, confirmUsername: 'second' })
  expect(wrongTyped.data?.ok === false, 'delete without correct typed confirmation')
  const del = await call('users:delete', { userId: secondId, confirmUsername: 'second2' })
  expect(del.data?.ok === true, `delete failed: ${JSON.stringify(del)}`)
  expect((await prisma.user.count({ where: { id: secondId } })) === 0, 'user not deleted')
  const audit = await prisma.auditLog.findFirst({ where: { action: 'user.deleted', targetId: secondId } })
  expect(audit?.actorId === (await id('owner')), 'delete not audit-logged with the actor')
  const delOwner = await call('users:delete', { userId: await id('owner'), confirmUsername: 'owner' })
  expect(delOwner.data?.ok === false, 'owner could be deleted')
  await call('auth:logout')

  console.log(`SMOKE_EDITS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Plans: create, validate, edit, assign with dates, expiry enforcement, delete/deactivate rules, UI. */
async function smokeTestPlans(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { hashPassword } = await import('./auth/password')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const noLimits = { maxProjects: null, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null }
  const base = { tier: 'STARTER', description: '', currency: 'LKR', billingPeriod: 'MONTHLY', modules: ['projects'], limits: noLimits, isActive: true }

  expect(!(await call('plans:list')).ok, 'plans:list allowed while signed out')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const starter = await call('plans:save', {
    ...base, name: 'Starter', price: '2500', modules: ['projects', 'builds', 'not-a-module'], limits: { ...noLimits, maxProjects: 3 }
  })
  expect(starter.data?.ok === true, `create plan failed: ${JSON.stringify(starter)}`)
  const free = await call('plans:save', { ...base, name: 'Free', tier: 'FREE', price: '0', billingPeriod: 'NONE' })
  expect(free.data?.ok === true, 'create free plan failed')
  const starterId: string = starter.data?.id
  const saved = await prisma.plan.findUniqueOrThrow({ where: { id: starterId } })
  expect(saved.price.toFixed(2) === '2500.00' && saved.maxProjects === 3, 'plan price/limits not saved')
  expect(saved.modules.join() === 'projects,builds', `unknown module not dropped: ${saved.modules.join()}`)

  const bad = async (patch: object, field: string, msg: string): Promise<void> => {
    const r = await call('plans:save', { ...base, name: 'Bad plan', price: '100', ...patch })
    expect(r.data?.ok === false && !!r.data.fieldErrors?.[field], msg)
  }
  await bad({ price: 'abc' }, 'price', 'non-numeric price accepted')
  await bad({ price: '10.555' }, 'price', 'price with 3 decimals accepted')
  await bad({ billingPeriod: 'NONE' }, 'billingPeriod', 'paid plan without billing period accepted')
  await bad({ currency: 'rupees' }, 'currency', 'invalid currency accepted')
  await bad({ limits: { ...noLimits, maxDevices: -1 } }, 'limits', 'negative limit accepted')
  await bad({ name: 'starter' }, 'name', 'duplicate plan name (different case) accepted')

  const edit = await call('plans:save', { ...base, id: starterId, name: 'Starter', price: '3000.50' })
  expect(edit.data?.ok === true, 'edit plan failed')
  const list = await call('plans:list')
  expect(list.data?.find((p: any) => p.id === starterId)?.price === '3000.50', 'edited price not listed exactly')

  // Assign with dates.
  const personId = await id('person')
  const assign = await call('users:assignPlan', { userId: personId, planId: starterId, startsAt: '2026-01-01', expiresAt: '2027-01-31' })
  expect(assign.data?.ok === true, `assign plan failed: ${JSON.stringify(assign)}`)
  const person = await prisma.user.findUniqueOrThrow({ where: { id: personId } })
  expect(person.planId === starterId && person.accessExpiresAt?.getDate() === 31 && person.accessExpiresAt.getHours() === 23,
    `plan/expiry not saved as end of day: ${person.accessExpiresAt?.toString()}`)
  const backwards = await call('users:assignPlan', { userId: personId, planId: starterId, startsAt: '2027-01-01', expiresAt: '2026-01-01' })
  expect(backwards.data?.ok === false, 'expiry before start accepted')
  const toOwner = await call('users:assignPlan', { userId: await id('owner'), planId: starterId, startsAt: null, expiresAt: null })
  expect(toOwner.data?.ok === false, 'plan assigned to the Owner')

  // Plans in use cannot be deleted; inactive plans cannot be newly assigned.
  const delUsed = await call('plans:delete', { id: starterId })
  expect(delUsed.data?.ok === false && /Deactivate/.test(delUsed.data.error), 'plan in use was deleted')
  await call('plans:save', { ...base, id: starterId, name: 'Starter', price: '3000.50', isActive: false })
  const inactive = await call('users:assignPlan', { userId: await id('helper2'), planId: starterId, startsAt: null, expiresAt: null })
  expect(inactive.data?.ok === false && /not active/.test(inactive.data.error), 'inactive plan assigned')
  const delFree = await call('plans:delete', { id: free.data?.id })
  expect(delFree.data?.ok === true && (await prisma.plan.count({ where: { name: 'Free' } })) === 0, 'unused plan not deleted')

  // Expired access blocks sign-in.
  await prisma.user.create({
    data: { fullName: 'Expiring User', email: 'exp@example.com', username: 'expiring', passwordHash: await hashPassword('Us3r-Passw0rd!'), status: 'ACTIVE' }
  })
  const y = new Date(Date.now() - 86_400_000)
  const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
  await call('users:assignPlan', { userId: await id('expiring'), planId: null, startsAt: null, expiresAt: yesterday })

  const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map((a) => a.action)
  for (const a of ['plan.created', 'plan.updated', 'plan.deleted', 'user.planAssigned']) expect(actions.includes(a), `audit log missing ${a}`)

  // UI: Plans tab lists the plan.
  await win.webContents.reload()
  let shown = false
  for (let i = 0; i < 240 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Plans');
      if (tab) tab.click();
      return !!document.querySelector('[data-testid="plan-row-Starter"]');
    })()`)
  }
  expect(shown, 'Plans tab does not show the plan')
  await call('auth:logout')

  const expired = await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(expired.data?.ok === false && /expired/.test(expired.data.error), `expired user signed in: ${JSON.stringify(expired)}`)

  console.log(`SMOKE_PLANS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Payments: record with evidence, validation, approve (PAID + expiry), never shorten, reject, refund, self-approval. */
async function smokeTestPayments(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { paths } = await import('./core/paths')
  const { existsSync } = await import('node:fs')
  const { localDay, periodEndFor } = await import('../shared/payments')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  // A valid 1×1 PNG.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const today = localDay(new Date())
  const end = periodEndFor(today, 'MONTHLY')

  expect(!(await call('payments:list', { status: 'ALL' })).ok, 'payments:list allowed while signed out')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const pro = await call('plans:save', {
    name: 'Pro', tier: 'PROFESSIONAL', description: '', price: '5000', currency: 'LKR', billingPeriod: 'MONTHLY',
    modules: ['projects'], limits: { maxProjects: null, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null }, isActive: true
  })
  const proId: string = pro.data?.id
  const expiringId = await id('expiring')
  const base = {
    userId: expiringId, planId: proId, amount: '5000', currency: 'LKR', method: 'BANK_TRANSFER',
    reference: 'BANK-001', notes: '', periodStart: today, periodEnd: end, evidence: { fileName: 'slip.png', dataBase64: png }
  }

  const bad = async (patch: object, field: string, msg: string): Promise<void> => {
    const r = await call('payments:record', { ...base, ...patch })
    expect(r.data?.ok === false && !!r.data.fieldErrors?.[field], msg)
  }
  await bad({ amount: '0' }, 'amount', 'zero amount accepted')
  await bad({ reference: '' }, 'reference', 'bank transfer without reference accepted')
  await bad({ periodEnd: '2000-01-01' }, 'period', 'period ending before it starts accepted')
  await bad({ evidence: { fileName: 'slip.png', dataBase64: Buffer.from('not really an image').toString('base64') } }, 'evidence', 'fake evidence file accepted')
  const toOwner = await call('payments:record', { ...base, userId: await id('owner') })
  expect(toOwner.data?.ok === false, 'payment recorded for the Owner')

  const rec = await call('payments:record', base)
  expect(rec.data?.ok === true, `record payment failed: ${JSON.stringify(rec)}`)
  const pay1: string = rec.data?.id
  const stored = await prisma.payment.findUniqueOrThrow({ where: { id: pay1 } })
  expect(stored.status === 'PENDING' && stored.evidencePath === `${pay1}.png`, 'payment not pending or evidence name not generated')
  expect(existsSync(join(paths.paymentEvidence, `${pay1}.png`)), 'evidence file not saved')
  const ev = await call('payments:evidence', { paymentId: pay1 })
  expect(ev.data?.ok === true && ev.data.kind === 'image' && ev.data.dataUrl.startsWith('data:image/png;base64,'), 'evidence not viewable')

  // Before approval the expired user still cannot sign in; approval fixes that.
  const approve = await call('payments:review', { paymentId: pay1, decision: 'APPROVE', note: 'checked bank statement' })
  expect(approve.data?.ok === true, `approve failed: ${JSON.stringify(approve)}`)
  let u = await prisma.user.findUniqueOrThrow({ where: { id: expiringId } })
  expect(u.accessType === 'PAID' && u.planId === proId, `approval did not set PAID/plan: ${u.accessType}/${u.planId}`)
  expect(localDay(u.accessExpiresAt!) === end && u.accessExpiresAt!.getHours() === 23, `expiry not extended to ${end}: ${u.accessExpiresAt}`)
  const twice = await call('payments:review', { paymentId: pay1, decision: 'APPROVE', note: '' })
  expect(twice.data?.ok === false, 'payment approved twice')

  // A shorter period never cuts existing access.
  const short = await call('payments:record', { ...base, reference: 'BANK-002', periodEnd: today, evidence: null })
  await call('payments:review', { paymentId: short.data?.id, decision: 'APPROVE', note: '' })
  u = await prisma.user.findUniqueOrThrow({ where: { id: expiringId } })
  expect(localDay(u.accessExpiresAt!) === end, 'a shorter payment shortened access')

  // Reject leaves the user unchanged.
  const third = await call('payments:record', { ...base, reference: 'BANK-003', evidence: null })
  const before = await prisma.user.findUniqueOrThrow({ where: { id: expiringId } })
  await call('payments:review', { paymentId: third.data?.id, decision: 'REJECT', note: 'no money received' })
  const after = await prisma.user.findUniqueOrThrow({ where: { id: expiringId } })
  expect((await prisma.payment.findUniqueOrThrow({ where: { id: third.data?.id } })).status === 'REJECTED', 'payment not rejected')
  expect(before.accessExpiresAt?.getTime() === after.accessExpiresAt?.getTime() && after.accessType === 'PAID', 'reject changed the user')

  // Access lengths: 1 week, 1 / 3 / 6 months, 1 year (last day inclusive, month ends never overshot).
  const dates: Array<[string, string, string]> = [
    ['2027-01-04', 'WEEKLY', '2027-01-10'],
    ['2027-01-31', 'MONTHLY', '2027-02-28'],
    ['2027-03-15', 'MONTHLY', '2027-04-14'],
    ['2027-01-01', 'QUARTERLY', '2027-03-31'],
    ['2027-01-15', 'HALF_YEARLY', '2027-07-14'],
    ['2027-01-01', 'YEARLY', '2027-12-31']
  ]
  for (const [start, period, want] of dates) {
    expect(periodEndFor(start, period) === want, `${period} from ${start} should end ${want}, got ${periodEndFor(start, period)}`)
  }
  const planOf = (name: string, billingPeriod: string): Promise<any> =>
    call('plans:save', {
      name, tier: 'STARTER', description: '', price: '1500', currency: 'LKR', billingPeriod,
      modules: ['projects'], limits: { maxProjects: null, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null }, isActive: true
    })
  const weekly = await planOf('Weekly', 'WEEKLY')
  const halfYear = await planOf('Half year', 'HALF_YEARLY')
  expect(weekly.data?.ok === true && halfYear.data?.ok === true, `weekly / 6-month plan not saved: ${JSON.stringify([weekly, halfYear])}`)
  // A 1-week payment continues from the current expiry.
  const nextDay = new Date(`${end}T00:00:00`)
  nextDay.setDate(nextDay.getDate() + 1)
  const wStart = localDay(nextDay)
  const wEnd = periodEndFor(wStart, 'WEEKLY')
  const week = await call('payments:record', {
    ...base, planId: weekly.data?.id, amount: '1500', reference: 'BANK-WEEK', periodStart: wStart, periodEnd: wEnd, evidence: null
  })
  await call('payments:review', { paymentId: week.data?.id, decision: 'APPROVE', note: '' })
  u = await prisma.user.findUniqueOrThrow({ where: { id: expiringId } })
  expect(localDay(u.accessExpiresAt!) === wEnd && u.planId === weekly.data?.id, `1-week payment did not extend access to ${wEnd}: ${u.accessExpiresAt}`)

  // Refunds.
  const tooMuch = await call('payments:refund', { paymentId: pay1, amount: '6000', note: '' })
  expect(tooMuch.data?.ok === false, 'refund larger than the payment accepted')
  const onRejected = await call('payments:refund', { paymentId: third.data?.id, amount: '10', note: '' })
  expect(onRejected.data?.ok === false, 'refund on a rejected payment accepted')
  const refund = await call('payments:refund', { paymentId: pay1, amount: '1000', note: 'partial' })
  const refunded = await prisma.payment.findUniqueOrThrow({ where: { id: pay1 } })
  expect(refund.data?.ok === true && refunded.status === 'REFUNDED' && refunded.refundAmount?.toFixed(2) === '1000.00', 'refund not recorded')

  // An administrator cannot approve a payment for their own account.
  const own = await call('payments:record', { ...base, userId: await id('helper1'), reference: 'HELPER-1', evidence: null })
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'helper1', password: 'N3w-Adm1n-Pass!' })
  const selfApprove = await call('payments:review', { paymentId: own.data?.id, decision: 'APPROVE', note: '' })
  expect(selfApprove.data?.ok === false && /own account/.test(selfApprove.data.error), 'administrator approved own payment')
  await call('auth:logout')

  // The once-expired user can sign in now.
  const signIn = await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(signIn.data?.ok === true, `user could not sign in after payment approval: ${JSON.stringify(signIn)}`)
  await call('auth:logout')

  const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map((a) => a.action)
  for (const a of ['payment.recorded', 'payment.approved', 'payment.rejected', 'payment.refunded']) {
    expect(actions.includes(a), `audit log missing ${a}`)
  }

  // UI: the Payments tab lists the pending payment.
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  await win.webContents.reload()
  let shown = false
  for (let i = 0; i < 240 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Payments');
      if (tab) tab.click();
      return !!document.querySelector('[data-testid="payment-row-HELPER-1"]');
    })()`)
  }
  expect(shown, 'Payments tab does not show the pending payment')
  await call('auth:logout')

  console.log(`SMOKE_PAYMENTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 8 step 5: modules and limits from plans / FREE policy, enforced in the backend. */
async function smokeTestAccess(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { limitDenied } = await import('./users/entitlements')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const asOwner = (): Promise<any> => call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const asFree = (): Promise<any> => call('auth:login', { mode: 'user', login: 'freebie', password: 'Fr33-Us3r-Pass!' })
  const limits = (maxProjects: number | null) => ({ maxProjects, maxStorageMb: null, maxDevices: null, maxBuildsPerMonth: null })

  for (const ch of ['me:entitlements', 'projects:mine', 'access:getFree']) {
    expect(!(await call(ch)).ok, `${ch} allowed while signed out`)
  }

  await call('auth:register', { fullName: 'Free User', email: 'free@example.com', username: 'freebie', password: 'Fr33-Us3r-Pass!' })
  await asOwner()
  const freeId = await id('freebie')
  await call('users:setStatus', { userId: freeId, status: 'ACTIVE' })
  const initial = await call('access:getFree')
  expect(initial.ok && initial.data.modules.length === 0 && initial.data.limits.maxProjects === 0, `FREE default is not "nothing": ${JSON.stringify(initial)}`)
  const badPolicy = await call('access:saveFree', { modules: ['projects'], limits: limits(-1) })
  expect(badPolicy.data?.ok === false, 'negative FREE limit accepted')
  const ownerEnt = await call('me:entitlements')
  expect(ownerEnt.data?.source === 'administrator' && ownerEnt.data.modules.length === 10 && ownerEnt.data.limits.maxProjects === null,
    'Owner does not have every module without limits')
  await call('auth:logout')

  // FREE user with the default policy: no modules, enforced by the backend.
  await asFree()
  const denied = await call('projects:mine')
  expect(!denied.ok && /does not include Projects/.test(denied.error), `FREE user used Projects without access: ${JSON.stringify(denied)}`)
  const mine = await call('me:entitlements')
  expect(mine.data?.source === 'free' && mine.data.modules.length === 0, 'FREE user entitlements wrong')
  expect(!(await call('access:saveFree', { modules: ['projects'], limits: limits(null) })).ok, 'normal user changed the FREE policy')
  expect(!(await call('users:setPermissions', { userId: freeId, overrides: { projects: 'allow' } })).ok, 'normal user gave themselves a module')
  await call('auth:logout')

  // Administrator allows Projects (max 1) for FREE users.
  await asOwner()
  const saved = await call('access:saveFree', { modules: ['projects', 'nonsense'], limits: limits(1) })
  expect(saved.data?.ok === true, `save FREE policy failed: ${JSON.stringify(saved)}`)
  await call('auth:logout')
  await asFree()
  const allowed = await call('projects:mine')
  expect(allowed.ok && Array.isArray(allowed.data) && allowed.data.length === 0, `FREE user refused after policy change: ${JSON.stringify(allowed)}`)
  expect(JSON.stringify((await call('me:entitlements')).data?.modules) === '["projects"]', 'unknown module kept in FREE policy')
  expect((await limitDenied(freeId, 'maxProjects', 0)) === null, 'first project refused under a limit of 1')
  await prisma.project.create({ data: { name: 'Free project', slug: 'free-project', ownerId: freeId } })
  expect(/Limit reached/.test((await limitDenied(freeId, 'maxProjects', 1)) ?? ''), 'second project allowed under a limit of 1')
  await call('auth:logout')

  // Per-user exceptions: deny Projects, allow Builds.
  await asOwner()
  const bad = await call('users:setPermissions', { userId: freeId, overrides: { projects: 'maybe' } })
  expect(bad.data?.ok === false, 'invalid permission value accepted')
  const onOwner = await call('users:setPermissions', { userId: await id('owner'), overrides: { projects: 'deny' } })
  expect(onOwner.data?.ok === false, 'module denied to the Owner')
  const onAdmin = await call('users:setPermissions', { userId: await id('helper1'), overrides: { projects: 'deny' } })
  expect(onAdmin.data?.ok === false, 'module denied to an administrator')
  const ex = await call('users:setPermissions', { userId: freeId, overrides: { projects: 'deny', builds: 'allow', git: 'default' } })
  expect(ex.data?.ok === true, `set exceptions failed: ${JSON.stringify(ex)}`)
  const adminView = await call('users:entitlements', { userId: freeId })
  expect(JSON.stringify(adminView.data?.modules) === '["builds"]' && adminView.data.overrides.projects === 'deny',
    `exceptions not applied: ${JSON.stringify(adminView.data)}`)
  expect(adminView.data?.usage.projects === 1, 'project usage not counted')

  // PAID user on a plan gets the plan; switching to FREE applies the FREE policy (projects kept).
  const paidId = await id('expiring')
  const paid = await call('users:entitlements', { userId: paidId })
  expect(paid.data?.source === 'plan' && paid.data.planName === 'Weekly' && paid.data.limits.maxProjects === null,
    `PAID user not on plan access: ${JSON.stringify(paid.data)}`)
  await call('users:setAccess', { userId: paidId, accessType: 'FREE' })
  const nowFree = await call('users:entitlements', { userId: paidId })
  expect(nowFree.data?.source === 'free' && nowFree.data.limits.maxProjects === 1 && !!nowFree.data.note, 'PAID→FREE did not switch to FREE access')
  await call('users:setAccess', { userId: paidId, accessType: 'PAID' })

  const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map((a) => a.action)
  for (const a of ['access.freePolicyUpdated', 'user.permissionsChanged']) expect(actions.includes(a), `audit log missing ${a}`)

  // UI: the Plans tab shows the FREE access card.
  await win.webContents.reload()
  let card = false
  for (let i = 0; i < 240 && !card; i++) {
    await new Promise((r) => setTimeout(r, 250))
    card = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Plans');
      if (tab) tab.click();
      return !!document.querySelector('[data-testid="free-access"] input[type=checkbox]');
    })()`)
  }
  expect(card, 'Plans tab does not show the FREE access card')
  await call('auth:logout')

  // UI: the user's dashboard lists what they can use.
  const freeLogin = await asFree()
  expect(freeLogin.data?.ok === true, `free user could not sign in: ${JSON.stringify(freeLogin)}`)
  const meBefore = await call('auth:me')
  await win.webContents.reload()
  let listed = false
  for (let i = 0; i < 240 && !listed; i++) {
    await new Promise((r) => setTimeout(r, 250))
    listed = await win.webContents.executeJavaScript(
      `(document.querySelector('[data-testid="my-access"]')?.textContent ?? '').includes('Build centre')`
    )
  }
  if (!listed) await screenshot(win, 'access-dashboard-missing')
  if (!listed) {
    const fs2 = await prisma.session.findMany({ where: { user: { username: 'freebie' } }, orderBy: { createdAt: 'desc' }, take: 2, include: { user: { select: { status: true, accessExpiresAt: true } } } })
    failures.push(`debug: meBefore=${JSON.stringify(meBefore.data?.username ?? meBefore)} meAfter=${JSON.stringify((await call('auth:me')).data?.username ?? null)} sessions=${JSON.stringify(fs2.map((x) => ({ revoked: x.revokedAt, exp: x.expiresAt, st: x.user.status, acc: x.user.accessExpiresAt })))}`)
  }
  expect(listed, `user dashboard does not list the allowed modules: ${await win.webContents.executeJavaScript(`(document.querySelector('[data-testid="my-access"]')?.textContent ?? document.body.innerText).slice(0, 300)`)}`)
  await call('auth:logout')

  console.log(`SMOKE_ACCESS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 8 step 6: administrator view of one user's activity, payments, devices and sign-ins. */
async function smokeTestUserDetail(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { hostname } = await import('node:os')
  const prisma = getPrisma()
  const id = async (username: string): Promise<string> =>
    (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const userId = await id('expiring')

  expect(!(await call('users:detail', { userId })).ok, 'users:detail allowed while signed out')
  // A failed attempt and two real sign-ins from this computer.
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'wrong-password' })
  for (let i = 0; i < 2; i++) {
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('users:detail', { userId })).ok, 'normal user opened user details')
    await call('auth:logout')
  }

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const res = await call('users:detail', { userId })
  const d = res.data?.detail
  expect(res.data?.ok === true && !!d, `users:detail failed: ${JSON.stringify(res).slice(0, 300)}`)
  if (d) {
    const raw = JSON.stringify(d)
    expect(!/fingerprint|passwordHash|tokenHash|"details"/.test(raw), 'user details leak a fingerprint, hash or audit details')
    expect(d.user.username === 'expiring' && d.entitlements?.source === 'plan', 'detail summary wrong')
    expect(d.payments.length === 4 && d.payments.every((p: any) => p.userId === userId), `expected this user's 4 payments, got ${d.payments.length}`)
    const actions: string[] = d.activity.map((a: any) => a.action)
    for (const a of ['auth.login', 'payment.recorded', 'payment.approved', 'payment.rejected', 'user.setFree', 'user.planAssigned']) {
      expect(actions.includes(a), `activity missing ${a}`)
    }
    expect(d.activity.find((a: any) => a.action === 'auth.loginFailed')?.by === null, 'failed sign-in attributed to the user')
    expect(d.activity.find((a: any) => a.action === 'payment.approved')?.by === 'owner', 'approval not attributed to the Owner')
    expect(d.devices.length === 1 && d.devices[0].name === hostname(), `expected one device named ${hostname()}: ${JSON.stringify(d.devices)}`)
    expect(d.signIns.length >= 2 && d.signIns.every((s: any) => !s.active), 'sign-ins not listed or still active after sign-out')
  }
  const unknown = await call('users:detail', { userId: 'nope' })
  expect(unknown.data?.ok === false, 'details for an unknown user')

  // UI: Details button opens the overview.
  await win.webContents.reload()
  let shown = false
  for (let i = 0; i < 240 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Users');
      if (tab && !document.querySelector('[data-testid="user-row-expiring"]')) tab.click();
      const btn = [...document.querySelectorAll('[data-testid="user-row-expiring"] button')].find(b => b.textContent === 'Details');
      if (btn && !document.querySelector('[data-testid="user-detail"]')) btn.click();
      return (document.querySelector('[data-testid="detail-activity"]')?.textContent ?? '').includes('Payment approved');
    })()`)
  }
  expect(shown, 'Details dialog does not show the activity')
  await call('auth:logout')

  // A non-Owner administrator may view normal users and themselves, not the Owner.
  await call('auth:login', { mode: 'admin', login: 'helper1', password: 'N3w-Adm1n-Pass!' })
  const ownerView = await call('users:detail', { userId: await id('owner') })
  expect(ownerView.data?.ok === false, 'administrator opened the Owner details')
  expect((await call('users:detail', { userId })).data?.ok === true, 'administrator could not view a normal user')
  expect((await call('users:detail', { userId: await id('helper1') })).data?.ok === true, 'administrator could not view themselves')
  await call('auth:logout')

  console.log(`SMOKE_DETAIL ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Smoke test only: saves a picture of the window when DDCC_SCREENSHOT_DIR is set, to check layout by eye. */
async function screenshot(win: BrowserWindow, name: string): Promise<void> {
  const dir = process.env['DDCC_SCREENSHOT_DIR']
  if (!dir) return
  const { mkdirSync, writeFileSync } = await import('node:fs')
  // A covered window is not repainted, so a capture could show an old frame: force a fresh paint.
  win.webContents.invalidate()
  await new Promise((r) => setTimeout(r, 800))
  // Capturing can hang while the window is covered or minimised: give up after 5 s, never block the test.
  const image = await Promise.race([
    win.webContents.capturePage().catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), 5000))
  ])
  if (image) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${name}.png`), image.toPNG())
  }
  else console.log(`[smoke] screenshot ${name} skipped (window could not be captured)`)
}

/** Overview pages: admin numbers, coverage, problems with fixes, data coverage; the user's own dashboard. */
async function smokeTestOverview(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { paths } = await import('./core/paths')
  const { renameSync } = await import('node:fs')
  const prisma = getPrisma()
  const asOwner = (): Promise<any> => call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const issueIds = (o: any): string[] => (o?.issues ?? []).map((i: any) => i.id)
  const waitFor = async (script: string): Promise<boolean> => {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 250))
      if (await win.webContents.executeJavaScript(script)) return true
    }
    return false
  }

  expect(!(await call('overview:admin')).ok && !(await call('me:overview')).ok, 'overview allowed while signed out')

  // The user's own dashboard.
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('overview:admin')).ok, 'normal user opened the admin overview')
  const me = (await call('me:overview')).data
  expect(me?.accessType === 'PAID' && me.planName === 'Weekly' && typeof me.daysLeft === 'number', `user overview summary wrong: ${JSON.stringify(me)?.slice(0, 200)}`)
  expect(me?.payments.length === 4 && me.payments.every((p: any) => !('reference' in p) && !('notes' in p)), 'user overview payments wrong or leak admin notes')
  expect(me?.notifications.some((n: any) => !n.read), 'user has no unread notifications (approval messages expected)')
  await call('me:markRead')
  expect((await call('me:overview')).data?.notifications.every((n: any) => n.read), 'user notifications not marked read')
  await win.webContents.reload()
  expect(await waitFor(`(document.querySelector('[data-testid="user-overview"]')?.textContent ?? '').includes('Weekly')`), 'user dashboard not shown')
  await screenshot(win, 'user-overview')
  await call('auth:logout')

  // Problems to fix.
  await call('auth:register', { fullName: 'Waiting One', email: 'wait1@example.com', username: 'waiting1', password: 'Wa1ting-Pass!' })
  const yesterday = new Date(Date.now() - 86_400_000)
  // Real password hashes, so the security centre's password-storage check sees only proper hashes.
  const sampleHash = await (await import('./auth/password')).hashPassword('Sampl3-Passw0rd!')
  const lapsed = await prisma.user.create({
    data: { fullName: 'Lapsed User', email: 'lapsed@example.com', username: 'lapsed', passwordHash: sampleHash, status: 'ACTIVE', accessExpiresAt: yesterday }
  })
  const noPlan = await prisma.user.create({
    data: { fullName: 'No Plan', email: 'noplan@example.com', username: 'noplan', passwordHash: sampleHash, status: 'ACTIVE', accessType: 'PAID' }
  })
  const waitingId = (await prisma.user.findUniqueOrThrow({ where: { username: 'waiting1' } })).id

  await asOwner()
  let o = (await call('overview:admin')).data
  const customers = await prisma.user.count({ where: { role: 'USER' } })
  expect(o?.users.total === (await prisma.user.count()) && o.users.customers === customers && o.users.free + o.users.paid === customers,
    `user counts wrong: ${JSON.stringify(o?.users)}`)
  expect(o?.users.pending === (await prisma.user.count({ where: { role: 'USER', status: 'PENDING' } })), 'pending count wrong')
  const lkr = await prisma.payment.aggregate({ where: { status: 'APPROVED', currency: 'LKR' }, _sum: { amount: true } })
  expect(o?.payments.approvedThisMonth.find((a: any) => a.currency === 'LKR')?.total === lkr._sum.amount?.toFixed(2), 'approved-this-month total wrong')
  const ids = issueIds(o)
  const pendingIssue = o?.issues.find((i: any) => i.id === `pending-${waitingId}`)
  expect(pendingIssue?.fix?.kind === 'approveUser', 'pending registration not listed with an Approve fix')
  expect(o?.issues.find((i: any) => i.id === `expired-${lapsed.id}`)?.level === 'error', 'ended access not listed as an error')
  expect(o?.issues.find((i: any) => i.id === `expired-${lapsed.id}`)?.fix?.search === 'lapsed', 'ended access fix does not open the user')
  expect(ids.includes(`noplan-${noPlan.id}`), 'PAID without plan not listed')
  expect(ids.includes('payments-pending'), 'pending payments not listed')
  expect(!ids.includes('free-policy'), 'FREE policy reported missing although it was saved')
  expect(ids.some((i) => i.startsWith('failed-')), 'repeated failed sign-ins not listed')
  expect(o?.issues[0]?.level === 'error', 'problems not sorted with errors first')
  // Apply the fix: approve.
  await call('users:setStatus', { userId: pendingIssue?.fix?.userId, status: 'ACTIVE' })
  o = (await call('overview:admin')).data
  expect(!issueIds(o).includes(`pending-${waitingId}`), 'approved user still listed as waiting')

  // Data coverage.
  const d = o?.data
  expect(d?.databaseBytes > 0 && d.diskFreeBytes > 0 && d.diskTotalBytes >= d.diskFreeBytes, `database or disk size missing: ${JSON.stringify(d)?.slice(0, 200)}`)
  expect(d?.evidenceFiles === 1 && d.evidence.withSlip === 1 && d.evidence.missingFile === 0 && d.evidence.total === (await prisma.payment.count()),
    `bank slip coverage wrong: ${JSON.stringify(d?.evidence)} files=${d?.evidenceFiles}`)
  expect(d?.records.find((r: any) => r.label === 'Users')?.count === (await prisma.user.count()), 'record counts wrong')
  const slip = (await prisma.payment.findFirstOrThrow({ where: { evidencePath: { not: null } } })).evidencePath!
  renameSync(join(paths.paymentEvidence, slip), join(paths.paymentEvidence, `${slip}.moved`))
  o = (await call('overview:admin')).data
  expect(o?.data.evidence.missingFile === 1 && issueIds(o).includes('evidence-missing'), 'missing bank slip file not reported')
  renameSync(join(paths.paymentEvidence, `${slip}.moved`), join(paths.paymentEvidence, slip))

  // Administrator notifications.
  expect(o?.notifications.some((n: any) => !n.read && n.title === 'New registration'), 'registration notification missing')
  await call('overview:markRead')
  expect((await call('overview:admin')).data?.notifications.every((n: any) => n.read), 'admin notifications not marked read')

  // UI: Overview is the first tab; a Fix button opens the right place.
  await win.webContents.reload()
  expect(await waitFor(`!!document.querySelector('[data-testid="admin-overview"] [data-testid="coverage"]') && !!document.querySelector('[data-testid="data-coverage"]')`),
    'admin overview (coverage / data) not shown')
  await screenshot(win, 'admin-overview')
  if (process.env['DDCC_SCREENSHOT_DIR']) {
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="data-coverage"]')?.scrollIntoView()`)
    await screenshot(win, 'admin-overview-data')
  }
  expect(await waitFor(`(() => {
    const btn = document.querySelector('[data-testid="issue-expired-${lapsed.id}"] button');
    if (btn) btn.click();
    return !!document.querySelector('[data-testid="user-row-lapsed"]') && !document.querySelector('[data-testid="user-row-noplan"]');
  })()`), 'Fix button did not open the Users tab filtered to the user')
  await call('auth:logout')

  console.log(`SMOKE_OVERVIEW ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 3 step 1: read-only runtime detection through the command allowlist. */
async function smokeTestRuntimes(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { runAllowed } = await import('./core/safe-exec')
  const { parseVersion } = await import('./system/runtimes')

  // The allowlist refuses anything not on it, and parses versions as expected.
  const refused = await runAllowed('cmd /c del *' as never)
  expect(!refused.ok && refused.error === 'Command not allowed.' && refused.path === null, 'command outside the allowlist was run')
  expect(parseVersion('git version 2.47.1.windows.1') === '2.47.1', 'git version not parsed')
  expect(parseVersion('openjdk version "21.0.2" 2024-01-16') === '21.0.2', 'java version not parsed')
  expect(parseVersion('Python 3.12') === '3.12', 'short version not parsed')
  const { explain } = await import('./system/runtimes')
  expect(/runtime is installed, not the SDK/.test(explain('The command could not be loaded, possibly because:\n * You intended to execute a .NET application:') ?? ''),
    '.NET runtime-only not explained')

  expect(!(await call('system:runtimes')).ok, 'system:runtimes allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('system:runtimes')).ok, 'normal user ran the runtime check')
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const started = Date.now()
  const res = await call('system:runtimes')
  const seconds = (Date.now() - started) / 1000
  const rt = res.data
  expect(res.ok && rt.runtimes.length === 10, `runtime report wrong: ${JSON.stringify(res).slice(0, 200)}`)
  expect(seconds < 30, `runtime check too slow: ${seconds.toFixed(1)} s`)
  const byKey = (k: string): any => rt?.runtimes.find((r: any) => r.key === k)
  // The test itself is started by Node.js with npm and Git available on this PC.
  for (const k of ['node', 'npm', 'git']) {
    expect(byKey(k)?.found === true && /^\d+\.\d+(\.\d+)?$/.test(byKey(k)?.version ?? ''), `${k} not detected: ${JSON.stringify(byKey(k))}`)
  }
  expect(rt?.runtimes.every((r: any) => r.found || !!r.note), 'a missing runtime has no explanation')
  expect(rt?.bundled[0]?.version === process.versions.node && rt?.bundled[1]?.version === '18.7', 'bundled runtimes wrong')

  await win.webContents.reload()
  let shown = false
  let nodeRow = ''
  for (let i = 0; i < 360 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    nodeRow = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'System');
      if (tab && !document.querySelector('[data-testid=system-panel]')) tab.click();
      return document.querySelector('[data-testid="runtime-node"]')?.textContent ?? '';
    })()`)
    shown = nodeRow.includes('Installed')
  }
  const sysText = shown ? '' : await win.webContents.executeJavaScript(`(document.querySelector('[data-testid=system-panel]')?.textContent ?? 'NO PANEL: ' + document.body.innerText).slice(0, 600)`)
  expect(shown, `System tab does not show Node.js as installed: ${JSON.stringify(nodeRow)} | screen: ${JSON.stringify(sysText)}`)
  await screenshot(win, 'system-runtimes')
  await call('auth:logout')

  // ── Step 5: health and guided fixes. Nothing is really installed and no browser opens (test doubles). ──
  const { compareVersions, setRuntimeTestHooks } = await import('./system/runtimes')
  const { findOnPath } = await import('./core/safe-exec')
  const prisma = (await import('./database/client')).getPrisma()
  expect(compareVersions('20.11.1', '22.0') < 0 && compareVersions('2.49.0', '2.40') > 0 && compareVersions('3.10', '3.10.0') === 0, 'version comparison wrong')
  expect(rt?.runtimes.every((r: any) => ['ok', 'old', 'broken', 'missing'].includes(r.status) && r.fixable === (r.status !== 'ok')), 'runtime status or fixable flag wrong')
  expect(['node', 'npm', 'git'].every((k) => byKey(k)?.required === true) && byKey('docker')?.required === false, 'required flags wrong')
  // winget.exe is an app execution alias (stat() refuses it); it must still be found.
  const wingetPath = findOnPath('winget')
  expect(typeof rt?.winget?.available === 'boolean' && !!rt.winget.note && (!wingetPath || rt.winget.available), `winget not detected: ${JSON.stringify(rt?.winget)} path=${wingetPath}`)

  const opened: string[] = []
  type FakeResult = { ok: boolean; exitCode: number | null; outputTail: string; error: string | null }
  let nextResult: FakeResult = { ok: true, exitCode: 0, outputTail: 'Successfully installed', error: null }
  const installsRun: string[] = []
  let fakeSeconds = 4 // long enough to try a second install while the first runs
  setRuntimeTestHooks({
    runInstall: async (id) => {
      installsRun.push(id)
      await new Promise((r) => setTimeout(r, fakeSeconds * 1000))
      return nextResult
    },
    openUrl: async (url) => {
      opened.push(url)
    }
  })

  expect(!(await call('runtimes:fixPlan', { key: 'node' })).ok, 'fix plan allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('runtimes:fixPlan', { key: 'node' })).ok && !(await call('runtimes:install', { key: 'pnpm', confirmToken: 'x', acceptLicence: true })).ok,
    'normal user can plan or start an install')
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('runtimes:fixPlan', { key: 'cmd' })).data?.ok === false, 'unknown runtime accepted')
  const nodePlan = (await call('runtimes:fixPlan', { key: 'node' })).data
  expect(nodePlan?.ok && nodePlan.plan.status === 'ok' && nodePlan.plan.install === null && /installed and working/.test(nodePlan.plan.problem), `plan for a working tool wrong: ${JSON.stringify(nodePlan)}`)

  const target = rt?.runtimes.find((r: any) => r.status !== 'ok' && ['pnpm', 'docker', 'dotnet', 'java', 'python', 'git'].includes(r.key))
  const plan = target ? (await call('runtimes:fixPlan', { key: target.key })).data?.plan : null
  const canInstall = !!plan?.install?.confirmToken
  if (!target || !plan?.install || plan.install.unavailableReason) {
    console.log(`[smoke] guided install not exercised: ${target ? plan?.install?.unavailableReason ?? 'no install offered' : 'every tool is installed'}`)
  }
  if (plan) {
    expect(plan.steps.length > 0 && plan.downloadUrl.startsWith('https://') && plan.problem.length > 10, `fix plan incomplete: ${JSON.stringify(plan)}`)
  }
  if (canInstall) {
    const token = plan.install.confirmToken
    expect(/^winget install --id \S+ --exact --source winget /.test(plan.install.command), `install command wrong: ${plan.install.command}`)
    expect(!(await call('runtimes:install', { key: target.key, confirmToken: 'made-up', acceptLicence: true })).data?.ok, 'install ran with a made-up confirmation')
    expect(!(await call('runtimes:install', { key: target.key, confirmToken: token, acceptLicence: false })).data?.ok, 'install ran without licence acceptance')
    expect(!(await call('runtimes:install', { key: 'node', confirmToken: token, acceptLicence: true })).data?.ok, 'confirmation for one tool installed another')
    expect(installsRun.length === 0, 'something was run before a valid confirmation')
    const started = (await call('runtimes:install', { key: target.key, confirmToken: token, acceptLicence: true })).data
    expect(started?.ok === true && started.job.state === 'running' && started.job.packageId === plan.install.packageId, `install did not start: ${JSON.stringify(started)}`)
    expect(!(await call('runtimes:install', { key: target.key, confirmToken: token, acceptLicence: true })).data?.ok, 'confirmation used twice')
    const second = (await call('runtimes:fixPlan', { key: target.key })).data?.plan
    expect(/Another installation/.test((await call('runtimes:install', { key: target.key, confirmToken: second?.install?.confirmToken, acceptLicence: true })).data?.error ?? ''),
      'two installs allowed at once')
    let job: any = null
    for (let i = 0; i < 100 && job?.state !== 'succeeded'; i++) {
      await new Promise((r) => setTimeout(r, 100))
      job = (await call('runtimes:jobs')).data?.[0]
    }
    expect(job?.state === 'succeeded' && /close and reopen DDCC/.test(job.message), `install job did not finish: ${JSON.stringify(job)}`)
    expect(installsRun.length === 1 && installsRun[0] === `install.${target.key}`, `wrong installs run: ${installsRun.join()}`)
    expect((await prisma.auditLog.count({ where: { action: 'runtime.installStarted', targetId: target.key } })) === 1 &&
      (await prisma.auditLog.count({ where: { action: 'runtime.installFinished', targetId: target.key } })) === 1, 'install not audit-logged')

    fakeSeconds = 0.2
    const runOnce = async (result: FakeResult): Promise<any> => {
      nextResult = result
      const p = (await call('runtimes:fixPlan', { key: target.key })).data?.plan
      await call('runtimes:install', { key: target.key, confirmToken: p?.install?.confirmToken, acceptLicence: true })
      let j: any = null
      for (let i = 0; i < 40 && (!j || j.state === 'running'); i++) {
        await new Promise((r) => setTimeout(r, 100))
        j = (await call('runtimes:jobs')).data?.[0]
      }
      return j
    }
    const already = await runOnce({ ok: false, exitCode: 0x8a15002b, outputTail: 'No available upgrade found.', error: 'winget finished with code 2316632107.' })
    expect(already?.state === 'succeeded' && /already installed/.test(already.message), `"already installed" not recognised: ${JSON.stringify(already)}`)
    const failed = await runOnce({ ok: false, exitCode: 1, outputTail: 'Installer failed', error: 'winget finished with code 1.' })
    expect(failed?.state === 'failed' && /did not finish/.test(failed.message) && failed.outputTail === 'Installer failed', `failed install not reported: ${JSON.stringify(failed)}`)
    nextResult = { ok: true, exitCode: 0, outputTail: 'Successfully installed', error: null }
  }

  expect((await call('runtimes:openDownload', { key: '../etc' })).data?.ok === false, 'download page opened for an unknown key')
  const page = (await call('runtimes:openDownload', { key: 'git' })).data
  expect(page?.ok && page.url === 'https://git-scm.com/downloads/win' && opened.at(-1) === page.url, 'official download page not opened')

  if (target) {
    await win.webContents.reload()
    let dialog: any = null
    for (let i = 0; i < 360 && !dialog?.command; i++) {
      await new Promise((r) => setTimeout(r, 250))
      dialog = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'System');
        if (tab && !document.querySelector('[data-testid=system-panel]')) tab.click();
        // Detection runs again on this screen; a borderline tool can come out differently, so fall back to another tool with a fix button.
        const keys = ${JSON.stringify([target.key, 'pnpm', 'docker', 'dotnet', 'java', 'python', 'git'])};
        if (!document.querySelector('[data-testid=fix-dialog]')) {
          const btn = keys.map(k => document.querySelector('[data-testid="fix-' + k + '"]')).find(Boolean);
          if (btn) { window.__fixKey = btn.getAttribute('data-testid').slice(4); btn.click(); }
        }
        const d = document.querySelector('[data-testid=fix-dialog]');
        if (!d) window.__screen = (document.querySelector('[data-testid=system-panel]')?.textContent ?? 'NO PANEL: ' + document.body.innerText).slice(0, 500);
        return d ? { key: window.__fixKey, problem: document.querySelector('[data-testid=fix-problem]')?.textContent ?? '',
          command: document.querySelector('[data-testid=fix-command]')?.textContent ?? (document.querySelector('[data-testid=fix-problem]') ? 'n/a' : ''),
          runDisabled: document.querySelector('[data-testid=fix-run]')?.disabled ?? null,
          jobs: !!document.querySelector('[data-testid=install-jobs]') } : null;
      })()`)
    }
    const fixScreen = dialog?.problem ? '' : await win.webContents.executeJavaScript('window.__screen ?? ""')
    expect(!!dialog?.problem, `How to fix dialog did not open: ${JSON.stringify(dialog)} | screen: ${JSON.stringify(fixScreen)}`)
    if (dialog?.key && dialog.key !== target.key) console.log(`[smoke] ${target.key} looked different on the System tab; used ${dialog.key} for the How to fix check`)
    if (canInstall && dialog?.key === target.key) {
      expect(/winget install --id/.test(dialog?.command ?? '') && dialog.runDisabled === true, 'install command not shown, or Install enabled before the licence box is ticked')
      expect(dialog?.jobs === true, 'install results not listed on the System tab')
    }
    await screenshot(win, 'runtime-fix')
  }
  await call('auth:logout')
  setRuntimeTestHooks({})

  console.log(`SMOKE_RUNTIMES ${failures.length ? 'issues' : 'ok'} (${seconds.toFixed(1)} s)`)
  return failures
}

/** Phase 3 step 2: database centre (read-only inspection of the bundled PostgreSQL). */
async function smokeTestDatabaseCentre(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { migrationNames } = await import('./database/migrator')
  const { connectionConfig } = await import('./database/postgres-manager')

  expect(!(await call('db:centre')).ok, 'db:centre allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('db:centre')).ok, 'normal user opened the database centre')
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const res = await call('db:centre')
  const c = res.data?.centre
  expect(res.data?.ok === true && !!c, `db:centre failed: ${JSON.stringify(res).slice(0, 300)}`)
  if (c) {
    const raw = JSON.stringify(c)
    const secret = String(connectionConfig().password ?? '')
    expect(secret.length > 0 && !raw.includes(secret), 'database password exposed by the database centre')
    expect(!/passwordHash|tokenHash/.test(raw.replace(/"name":"[^"]*"/g, '')), 'hashes exposed')
    expect(c.server.listen === '127.0.0.1' && c.server.version.startsWith('18.') && c.server.port > 0, `server info wrong: ${JSON.stringify(c.server)}`)
    const ddcc = c.databases.find((d: any) => d.name === 'ddcc')
    expect(ddcc?.system === true && ddcc.sizeBytes > 0 && ddcc.connections >= 1, `ddcc database row wrong: ${JSON.stringify(ddcc)}`)
    expect(c.databases.find((d: any) => d.name === 'postgres')?.system === true, 'postgres database not marked system')
    const check = (k: string): string | undefined => c.health.find((h: any) => h.key === k)?.state
    for (const k of ['responds', 'local-only', 'passwords', 'schema']) expect(check(k) === 'pass', `health check ${k} is ${check(k)}`)
    expect(c.health.length === 8 && c.health.every((h: any) => h.detail), 'health checks incomplete')
    expect(JSON.stringify(c.migrations.map((m: any) => m.name)) === JSON.stringify(migrationNames()) && c.pendingMigrations.length === 0,
      'migration list does not match the shipped files')
    const tables = c.tables.map((t: any) => t.name)
    for (const t of ['User', 'Payment', 'AuditLog', '_ddcc_migrations']) expect(tables.includes(t), `table ${t} not listed`)
  }

  await win.webContents.reload()
  let shown = false
  for (let i = 0; i < 360 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Databases');
      if (tab && !document.querySelector('[data-testid=database-panel]')) tab.click();
      return !!document.querySelector('[data-testid="db-row-ddcc"]') &&
        (document.querySelector('[data-testid="db-check-local-only"]')?.textContent ?? '').includes('OK');
    })()`)
  }
  expect(shown, 'Databases tab does not show the ddcc database and health')
  await screenshot(win, 'database-centre')
  await call('auth:logout')

  console.log(`SMOKE_DBCENTRE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 4 step 1: add an existing project folder (read-only scan, details and database filled in automatically). */
async function smokeTestProjects(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()

  // Sample projects on disk.
  const base = join(tmpdir(), `ddcc-fixtures-${process.pid}`)
  const put = (rel: string, content: string): void => {
    const p = join(base, ...rel.split('/'))
    fs.mkdirSync(join(p, '..'), { recursive: true })
    fs.writeFileSync(p, content)
  }
  const json = (o: unknown): string => JSON.stringify(o, null, 2)
  put('shop/package.json', json({ name: 'acme-shop', version: '2.3.0', description: 'Online shop with admin panel and API', license: 'MIT', author: 'Acme Ltd <dev@acme.test>', private: true, workspaces: ['apps/*'], devDependencies: { turbo: '2.0.0' } }))
  put('shop/pnpm-lock.yaml', 'lockfileVersion: 9\n')
  put('shop/README.md', '# Acme shop\n\nThe readme text.\n')
  put('shop/.env', 'DATABASE_URL=postgres://u:supersecret123@localhost/x\nJWT_SECRET=supersecret123\n')
  put('shop/.env.example', 'DATABASE_URL=postgres://user:pass@localhost/shop\nJWT_SECRET=\n# comment\n')
  put('shop/Dockerfile', 'FROM node:22\n')
  put('shop/.git/HEAD', 'ref: refs/heads/main\n')
  put('shop/.git/config', '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://dev:ghp_tok3nvalue@github.com/acme/shop.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n')
  put('shop/apps/web/package.json', json({ name: '@acme/web', scripts: { dev: 'next dev -p 3001', build: 'next build', start: 'next start' }, dependencies: { next: '15.0.0', react: '19.0.0' }, devDependencies: { typescript: '5.6.0' } }))
  put('shop/apps/admin/package.json', json({ name: 'admin', scripts: { dev: 'vite --port 5174', build: 'vite build' }, dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }))
  put('shop/apps/api/package.json', json({ name: 'api', scripts: { dev: 'node src/index.js', postinstall: 'prisma generate' }, dependencies: { express: '5.0.0', pg: '8.0.0', '@prisma/client': '6.0.0' } }))
  put('shop/apps/api/prisma/schema.prisma', 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n')
  put('shop/apps/api/prisma/migrations/001_init/migration.sql', 'CREATE TABLE a (id int);\n')
  put('shop/apps/api/prisma/seed.ts', 'console.log("seed")\n')
  put('shop/db/dump.sql', 'INSERT INTO a VALUES (1);\n')
  put('shop/node_modules/evil/package.json', json({ name: 'evil', dependencies: { next: '1' } }))
  put('laravel/composer.json', json({ name: 'acme/blog', description: 'Blog', require: { 'laravel/framework': '^11.0' } }))
  put('laravel/artisan', '#!/usr/bin/env php\n')
  put('laravel/package.json', json({ devDependencies: { vite: '6.0.0' } }))
  put('django/manage.py', 'print(1)\n')
  put('django/requirements.txt', 'Django==5.0\npsycopg[binary]==3.2\n')
  put('mongo/package.json', json({ name: 'mongo-api', dependencies: { express: '5.0.0', mongoose: '8.0.0' } }))
  put('plain/notes.txt', 'hello\n')

  // Fingerprint of every file (including .git, node_modules and .env) to prove the scan changes nothing.
  const fingerprint = (dir: string): string => {
    const out: string[] = []
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name)
        if (e.isDirectory()) walk(p)
        else {
          const s = fs.statSync(p)
          out.push(`${p}|${s.size}|${s.mtimeMs}`)
        }
      }
    }
    walk(dir)
    return out.sort().join('\n')
  }
  const before = fingerprint(base)

  expect(!(await call('projects:scan', { path: join(base, 'shop') })).ok, 'scan allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'freebie', password: 'Fr33-Us3r-Pass!' })
  const freeScan = await call('projects:scan', { path: join(base, 'shop') })
  expect(!freeScan.ok && /does not include Projects/.test(freeScan.error ?? ''), `user without Projects could scan: ${JSON.stringify(freeScan).slice(0, 200)}`)
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  for (const bad of ['relative\\folder', join(base, 'missing'), join(base, 'plain', 'notes.txt'), 'C:\\', process.env['SystemRoot'] ?? 'C:\\Windows', app.getPath('userData')]) {
    const r = (await call('projects:scan', { path: bad })).data
    expect(r?.ok === false && typeof r.error === 'string', `unsafe or invalid folder accepted: ${bad}`)
  }

  const shopRes = (await call('projects:scan', { path: join(base, 'shop') })).data
  const a = shopRes?.analysis
  expect(shopRes?.ok === true, `scan failed: ${JSON.stringify(shopRes).slice(0, 300)}`)
  const raw = JSON.stringify(shopRes)
  expect(!raw.includes('supersecret123') && !raw.includes('ghp_tok3nvalue'), 'a secret from .env or the Git address leaked into the scan')
  const app_ = (rel: string): any => a?.apps.find((x: any) => x.relPath === rel)
  expect(JSON.stringify(a?.apps.map((x: any) => x.relPath).sort()) === '["apps/admin","apps/api","apps/web"]', `apps wrong: ${JSON.stringify(a?.apps.map((x: any) => x.relPath))}`)
  expect(app_('apps/web')?.frameworkKey === 'nextjs' && app_('apps/web').language === 'TypeScript' && app_('apps/web').packageManager === 'pnpm' && app_('apps/web').port === 3001 &&
    app_('apps/web').startScript === 'dev' && app_('apps/web').name === 'web' && app_('apps/web').role === 'USER', `web app wrong: ${JSON.stringify(app_('apps/web'))}`)
  expect(app_('apps/admin')?.frameworkKey === 'vite-react' && app_('apps/admin').role === 'ADMIN' && app_('apps/admin').port === 5174, `admin app wrong: ${JSON.stringify(app_('apps/admin'))}`)
  const api = app_('apps/api')
  expect(api?.frameworkKey === 'express' && api.role === 'API' && api.databases.includes('Prisma (postgresql)') && api.databases.includes('PostgreSQL (pg)') &&
    api.installScripts.some((s: any) => s.name === 'postinstall'), `api app wrong: ${JSON.stringify(api)}`)
  expect(a?.details.name === 'acme-shop' && a.details.version === '2.3.0' && a.details.license === 'MIT' && a.details.author === 'Acme Ltd' &&
    a.details.description === 'Online shop with admin panel and API' && a.details.repository === 'https://github.com/acme/shop.git', `details not filled: ${JSON.stringify(a?.details)}`)
  expect(a?.suggestedName === 'Acme Shop' && a.git?.branch === 'main' && a.git.remote === 'https://github.com/acme/shop.git', `name or git wrong: ${a?.suggestedName} ${JSON.stringify(a?.git)}`)
  expect(JSON.stringify(a?.envFiles) === '[".env"]' && JSON.stringify(a?.envExampleKeys) === '["DATABASE_URL","JWT_SECRET"]' && a.hasDocker === true, 'env names or Docker wrong')
  expect(a?.databasePlan.engine === 'postgresql' && a.databasePlan.canCreate === true && a.databasePlan.suggestedName === 'acme_shop', `database plan wrong: ${JSON.stringify(a?.databasePlan)}`)
  expect(a?.dataFiles.includes('db/dump.sql') && a.dataFiles.includes('apps/api/prisma/seed.ts') && !a.dataFiles.some((f: string) => f.includes('migrations')), `data files wrong: ${JSON.stringify(a?.dataFiles)}`)
  expect(a?.warnings.some((w: string) => /\.env/.test(w) && /did not open/.test(w)) && a.warnings.some((w: string) => /postinstall/.test(w)), 'warnings missing')
  expect(!a?.apps.some((x: any) => x.relPath.includes('node_modules')) && a.fileCount < 20, 'node_modules was scanned')

  const lara = (await call('projects:scan', { path: join(base, 'laravel') })).data?.analysis
  expect(lara?.apps.length === 1 && lara.apps[0].frameworkKey === 'laravel' && lara.apps[0].packageManager === 'composer' && lara.details.description === 'Blog' && lara.apps[0].role === 'USER' && lara.apps[0].name === 'blog', `laravel wrong: ${JSON.stringify(lara?.apps)}`)
  const dj = (await call('projects:scan', { path: join(base, 'django') })).data?.analysis
  expect(dj?.apps[0]?.frameworkKey === 'django' && dj.databasePlan.engine === 'postgresql', `django wrong: ${JSON.stringify(dj?.apps)}`)
  const mongo = (await call('projects:scan', { path: join(base, 'mongo') })).data?.analysis
  expect(mongo?.databasePlan.engine === 'mongodb' && !mongo.databasePlan.canCreate && mongo.apps[0].notes.some((n: string) => /MongoDB/.test(n)), 'MongoDB not explained')
  const plain = (await call('projects:scan', { path: join(base, 'plain') })).data?.analysis
  expect(plain?.apps.length === 0 && plain.warnings.some((w: string) => /No known project type/.test(w)), 'plain folder not explained')
  expect(fingerprint(base) === before, 'the scan changed files in the project folder')

  // Add: details stored, apps created, scripts not approved, database created and linked automatically.
  expect((await call('projects:add', { path: join(base, 'shop'), name: 'x' })).data?.ok === false, 'one-letter project name accepted')
  const added = (await call('projects:add', { path: join(base, 'shop'), name: 'Acme Shop', description: '', createDatabase: true })).data
  expect(added?.ok === true && added.apps === 3 && added.database === 'acme_shop' && added.databaseNote === null, `add failed: ${JSON.stringify(added)}`)
  const proj = await prisma.project.findUnique({ where: { id: added?.id ?? '' }, include: { apps: true, databases: true } })
  expect(proj?.description === 'Online shop with admin panel and API' && proj.rootPath === join(base, 'shop') && !!proj.lastAnalyzedAt, 'project details not saved')
  expect(proj?.apps.length === 3 && proj.apps.every((x) => !x.commandsApproved && x.sourceType === 'LOCAL'), 'apps not saved or scripts approved automatically')
  const webApp = proj?.apps.find((x) => x.name === 'web')
  expect(webApp?.startCommand === 'pnpm run dev' && webApp.buildCommand === 'pnpm run build' && webApp.port === 3001 && webApp.path === join(base, 'shop', 'apps', 'web') &&
    webApp.branch === 'main' && webApp.repoUrl === 'https://github.com/acme/shop.git', `web app row wrong: ${JSON.stringify(webApp)}`)
  expect(proj?.databases.length === 1 && proj.databases[0]!.database === 'acme_shop' && proj.databases[0]!.username === 'acme_shop_user', 'database not created and linked')
  expect(!JSON.stringify(proj).includes('supersecret123') && !JSON.stringify(proj).includes('ghp_tok3nvalue'), 'secret stored with the project')
  expect((await prisma.auditLog.count({ where: { action: 'project.added', targetId: added?.id } })) === 1, 'project add not audit-logged')
  const again = await call('projects:add', { path: join(base, 'shop') + '\\', name: 'Again' })
  expect(/already the project/.test(again.data?.error ?? ''), `same folder added twice: ${JSON.stringify(again)}`)
  const mongoAdd = (await call('projects:add', { path: join(base, 'mongo'), name: 'Mongo API', createDatabase: true })).data
  expect(mongoAdd?.ok === true && mongoAdd.database === null && /MongoDB/.test(mongoAdd.databaseNote ?? ''), `MongoDB project database note wrong: ${JSON.stringify(mongoAdd)}`)
  expect(fingerprint(base) === before, 'adding a project changed files in the project folder')

  // A user with the Projects module: own projects only, no database creation.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  const userAdd = (await call('projects:add', { path: join(base, 'django'), name: 'Django Site', createDatabase: true })).data
  expect(userAdd?.ok === true && userAdd.database === null && /Only administrators/.test(userAdd.databaseNote ?? ''), `user add wrong: ${JSON.stringify(userAdd)}`)
  const userList = (await call('projects:list')).data
  expect(userList?.length === 1 && userList[0].name === 'Django Site', `user sees other people's projects: ${JSON.stringify(userList?.map((p: any) => p.name))}`)
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const list = (await call('projects:list')).data
  const shopRow = list?.find((p: any) => p.slug === 'acme-shop')
  expect(list?.some((p: any) => p.name === 'Django Site') && shopRow?.folderFound === true && shopRow.apps.length === 3 && shopRow.databases === 1 &&
    shopRow.details?.version === '2.3.0' && shopRow.dataFiles.length >= 2, `admin list wrong: ${JSON.stringify(shopRow)}`)
  fs.renameSync(join(base, 'mongo'), join(base, 'mongo-moved'))
  expect((await call('projects:list')).data?.find((p: any) => p.name === 'Mongo API')?.folderFound === false, 'moved folder not reported')

  // UI: Projects tab lists the project; the Add dialog reads a typed folder and fills in the details.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.filled; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const listed = (document.querySelector('[data-testid="project-row-acme-shop"]')?.textContent ?? '').includes('pnpm run dev');
      if (listed && !document.querySelector('[data-testid=add-project-dialog]')) document.querySelector('[data-testid=add-project]')?.click();
      const input = document.querySelector('[data-testid=project-path]');
      if (input && !input.value) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(join(base, 'laravel'))});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (input && !document.querySelector('[data-testid=project-analysis]') && !window.__scanClicked) {
        window.__scanClicked = true;
        document.querySelector('[data-testid=project-scan]')?.click();
      }
      const nameInput = document.querySelector('#f-project-name');
      return { listed, filled: !!document.querySelector('[data-testid="scan-app-root"]') && nameInput?.value === 'Blog' };
    })()`)
  }
  expect(ui?.listed === true, 'Projects tab does not list the added project')
  expect(ui?.filled === true, `Add dialog did not fill in the details: ${JSON.stringify(ui)}`)
  await screenshot(win, 'project-add')
  await call('auth:logout')

  // ── Step 2: import from GitHub. A local repository stands in for github.com (test-only Git setting). ──
  const { execFileSync } = await import('node:child_process')
  const { pathToFileURL } = await import('node:url')
  const { setGitTestConfig, findOnPath } = await import('./core/safe-exec')
  const { parseRepoUrl } = await import('../shared/projects')
  const git = findOnPath('git')
  for (const bad of ['ssh://github.com/a/b', 'git@github.com:a/b.git', 'ext::sh -c touch% /tmp/x', 'file:///C:/x', 'http://github.com/a/b', 'https://evil.example/a/b',
    'https://user:tok@github.com/a/b', 'https://github.com/onlyowner', 'https://github.com/a/b?x=1', 'https://github.com/a/b/tree/--upload-pack=x']) {
    expect('error' in parseRepoUrl(bad), `unsafe repository address accepted: ${bad}`)
  }
  const okRef: any = parseRepoUrl('github.com/Acme/demo-site.git')
  const treeRef: any = parseRepoUrl('https://github.com/acme/demo-site/tree/feature/x')
  expect(okRef.url === 'https://github.com/Acme/demo-site.git' && treeRef.branch === 'feature/x' && treeRef.url === 'https://github.com/acme/demo-site.git', 'repository address not normalised')

  if (!git) {
    console.log('[smoke] Git not installed: clone not exercised')
  } else {
    const run = (cwd: string, ...args: string[]): void => {
      execFileSync(git, ['-c', 'user.name=DDCC Test', '-c', 'user.email=test@ddcc.invalid', ...args], { cwd, stdio: 'ignore' })
    }
    put('work/package.json', json({ name: 'demo-site', version: '1.0.0', description: 'Demo site from GitHub', scripts: { dev: 'next dev' }, dependencies: { next: '15.0.0', react: '19.0.0' } }))
    put('work/package-lock.json', '{}')
    const work = join(base, 'work')
    run(work, 'init', '-q', '-b', 'main')
    run(work, 'add', '-A')
    run(work, 'commit', '-q', '-m', 'first')
    run(work, 'checkout', '-q', '-b', 'dev')
    put('work/README.md', '# dev\n')
    run(work, 'add', '-A')
    run(work, 'commit', '-q', '-m', 'dev')
    fs.mkdirSync(join(base, 'remotes'))
    run(base, 'clone', '-q', '--bare', work, join(base, 'remotes', 'demo-site.git'))
    run(join(base, 'remotes', 'demo-site.git'), 'symbolic-ref', 'HEAD', 'refs/heads/main')
    setGitTestConfig([`url.${pathToFileURL(join(base, 'remotes')).href}/.insteadOf=https://github.com/ddcc-test/`, 'protocol.file.allow=always'])
    fs.mkdirSync(join(base, 'downloads'))
    fs.mkdirSync(join(base, 'downloads', 'taken'))
    const req = (o: object): object => ({ url: 'https://github.com/ddcc-test/demo-site', branch: '', parentFolder: join(base, 'downloads'), folderName: 'demo-site', ...o })

    expect(!(await call('projects:clone', req({}))).ok, 'clone allowed while signed out')
    await call('auth:login', { mode: 'user', login: 'freebie', password: 'Fr33-Us3r-Pass!' })
    expect(/does not include Projects/.test((await call('projects:clone', req({}))).error ?? ''), 'user without Projects could clone')
    await call('auth:logout')

    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    for (const [o, why] of [
      [{ url: 'git@github.com:a/b.git' }, 'ssh address'],
      [{ branch: '--upload-pack=calc' }, 'option-like branch'],
      [{ folderName: 'CON' }, 'reserved folder name'],
      [{ folderName: '..\\escape' }, 'folder name with a path'],
      [{ parentFolder: join(base, 'nowhere') }, 'missing parent folder'],
      [{ folderName: 'taken' }, 'existing folder']
    ] as Array<[object, string]>) {
      const r = (await call('projects:clone', req(o))).data
      expect(r?.ok === false && typeof r.error === 'string', `clone accepted: ${why}`)
    }
    expect(fs.readdirSync(join(base, 'downloads')).join() === 'taken', 'a refused clone created something')

    const waitJob = async (id: string): Promise<any> => {
      let j: any = null
      for (let i = 0; i < 150 && (!j || j.state === 'running'); i++) {
        await new Promise((r) => setTimeout(r, 200))
        j = (await call('projects:cloneJobs')).data?.find((x: any) => x.id === id)
      }
      return j
    }
    const started = (await call('projects:clone', req({}))).data
    expect(started?.ok === true && started.job.state === 'running' && started.job.path === join(base, 'downloads', 'demo-site'), `clone did not start: ${JSON.stringify(started)}`)
    expect((await call('projects:clone', req({ folderName: 'second' }))).data?.ok === false, 'two downloads at once')
    const done = await waitJob(started?.job?.id)
    const da = done?.analysis
    expect(done?.state === 'done' && done.percent === 100 && da?.apps[0]?.frameworkKey === 'nextjs' && da.details.name === 'demo-site' && da.details.description === 'Demo site from GitHub' &&
      da.git?.branch === 'main' && da.git.remote === 'https://github.com/ddcc-test/demo-site.git' && da.databasePlan.engine === null, `download or analysis wrong: ${JSON.stringify(done).slice(0, 400)}`)
    expect(!fs.existsSync(join(base, 'downloads', 'demo-site', 'README.md')), 'wrong branch downloaded')

    const devJob = (await call('projects:clone', req({ url: 'https://github.com/ddcc-test/demo-site/tree/dev', folderName: 'demo-dev' }))).data
    const devDone = await waitJob(devJob?.job?.id)
    expect(devDone?.state === 'done' && devDone.analysis?.git?.branch === 'dev' && fs.existsSync(join(base, 'downloads', 'demo-dev', 'README.md')), `branch download wrong: ${JSON.stringify(devDone).slice(0, 300)}`)

    const missingJob = (await call('projects:clone', req({ url: 'https://github.com/ddcc-test/missing', folderName: 'missing' }))).data
    const missingDone = await waitJob(missingJob?.job?.id)
    expect(missingDone?.state === 'failed' && !!missingDone.message && !fs.existsSync(join(base, 'downloads', 'missing')), `missing repository not reported: ${JSON.stringify(missingDone)}`)

    const ghAdd = (await call('projects:add', { path: join(base, 'downloads', 'demo-site'), name: 'Demo Site' })).data
    const ghProj = await prisma.project.findUnique({ where: { id: ghAdd?.id ?? '' }, include: { apps: true } })
    expect(ghAdd?.ok === true && ghProj?.apps[0]?.sourceType === 'GITHUB' && ghProj.apps[0].repoUrl === 'https://github.com/ddcc-test/demo-site.git' && ghProj.apps[0].startCommand === 'npm run dev',
      `downloaded project not saved as GitHub: ${JSON.stringify(ghProj?.apps[0])}`)
    expect((await call('projects:list')).data?.find((p: any) => p.name === 'Demo Site')?.source === 'GITHUB', 'list does not show the GitHub source')
    expect((await prisma.auditLog.count({ where: { action: 'project.cloneStarted' } })) === 3 && (await prisma.auditLog.count({ where: { action: 'project.cloned' } })) === 3, 'downloads not audit-logged')
    await call('auth:logout')

    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect((await call('projects:cloneJobs')).data?.length === 0, "a user sees another person's downloads")
    await call('auth:logout')

    // UI: the Import from GitHub dialog previews where the repository goes.
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    await win.webContents.reload()
    let preview = ''
    for (let i = 0; i < 360 && !preview; i++) {
      await new Promise((r) => setTimeout(r, 250))
      preview = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        if (document.querySelector('[data-testid=projects-panel]') && !document.querySelector('[data-testid=github-dialog]')) document.querySelector('[data-testid=import-github]')?.click();
        const set = (id, v) => { const el = document.querySelector('[data-testid=' + id + ']'); if (el && el.value !== v) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); } };
        set('github-url', 'https://github.com/acme/shop');
        set('github-parent', ${JSON.stringify(join(base, 'downloads'))});
        return document.querySelector('[data-testid=github-preview]')?.textContent ?? '';
      })()`)
    }
    expect(preview.includes('acme/shop') && preview.includes(join(base, 'downloads', 'shop')), `GitHub dialog preview wrong: ${preview}`)
    await screenshot(win, 'github-import')
    await call('auth:logout')
    setGitTestConfig([])
  }
  // Git marks its object files read-only, which blocks deleting on Windows: clear that first.
  const makeWritable = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) makeWritable(p)
      else fs.chmodSync(p, 0o666)
    }
  }
  try {
    makeWritable(base)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  } catch (e) {
    console.log(`[smoke] could not remove test folder ${base}: ${String(e)}`)
  }

  console.log(`SMOKE_PROJECTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 1: security centre (checks, sessions, sign-in locks, audit log). */
async function smokeTestSecurity(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const prisma = (await import('./database/client')).getPrisma()
  const { createHash, randomBytes } = await import('node:crypto')
  const idOf = async (username: string): Promise<string> => (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const fakeSession = async (username: string): Promise<string> =>
    (await prisma.session.create({ data: { userId: await idOf(username), tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'), expiresAt: new Date(Date.now() + 3600000) } })).id

  expect(!(await call('security:report')).ok && !(await call('security:audit', {})).ok, 'security centre open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('security:report')).ok && !(await call('security:audit', {})).ok && !(await call('security:unlock', { login: 'x' })).ok, 'normal user opened the security centre')
  await call('auth:logout')

  // Five wrong passwords lock a sign-in name.
  for (let i = 0; i < 5; i++) await call('auth:login', { mode: 'admin', login: 'lockme', password: 'wrong-password' })
  const helperSession = await fakeSession('helper1')
  const otherOwnerSession = await fakeSession('owner')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const rep = (await call('security:report')).data
  const check = (k: string): any => rep?.checks.find((c: any) => c.key === k)
  for (const k of ['passwords', 'database', 'secrets', 'window', 'commands', 'project-scripts', 'env-files', 'roles', 'sessions']) {
    expect(check(k)?.status === 'ok', `security check ${k} not OK: ${JSON.stringify(check(k))}`)
  }
  for (const k of ['secret-scan', 'dependencies']) expect(check(k)?.status === 'info', `${k} should be marked as coming later`)
  expect(check('backups')?.status === 'warning' && /not set up/.test(check('backups').detail), `missing backups not reported: ${JSON.stringify(check('backups'))}`)
  expect(check('sign-in')?.status === 'warning' && /lockme/.test(check('sign-in').detail) && rep.failedLast24h >= 5, `sign-in lock not reported: ${JSON.stringify(check('sign-in'))}`)
  expect(rep?.locked.some((l: any) => l.login === 'lockme' && l.minutesLeft > 0), 'locked sign-in name not listed')
  const mine = rep?.sessions.find((s: any) => s.current)
  expect(mine?.username === 'owner' && mine.canEnd === false, 'own current session can be ended from the list')
  expect(rep?.sessions.find((s: any) => s.id === helperSession)?.canEnd === true && rep.sessions.find((s: any) => s.id === otherOwnerSession)?.canEnd === true,
    'Owner cannot end other sessions')
  expect(!JSON.stringify(rep).includes('tokenHash') && !JSON.stringify(rep).includes('$argon2'), 'session codes or password hashes sent to the screen')

  expect((await call('security:endSession', { sessionId: mine?.id })).data?.ok === false, 'own session ended from the list')
  expect((await call('security:endSession', { sessionId: helperSession })).data?.ok === true, 'could not end a session')
  expect(!!(await prisma.session.findUniqueOrThrow({ where: { id: helperSession } })).revokedAt, 'ended session still active')
  expect((await call('security:endSession', { sessionId: helperSession })).data?.ok === false, 'ended session ended twice')
  expect((await call('security:unlock', { login: 'LockMe' })).data?.ok === true, 'could not unlock a sign-in name')
  expect((await call('security:unlock', { login: 'lockme' })).data?.ok === false, 'unlocked a name that was not locked')
  expect(!(await call('security:report')).data?.locked.some((l: any) => l.login === 'lockme'), 'still locked after unlocking')
  for (const a of ['security.sessionEnded', 'security.signInUnlocked']) expect((await prisma.auditLog.count({ where: { action: a } })) === 1, `${a} not audit-logged`)

  // Audit log: search by plain name and person, date filter, paging, secrets hidden.
  await prisma.auditLog.create({ data: { action: 'test.redaction', details: { password: 'hunter2', nested: { apiToken: 'tok-123', note: 'visible' } } } })
  const signedIn = (await call('security:audit', { search: 'Signed in' })).data
  expect(signedIn?.rows.length > 0 && signedIn.rows.every((r: any) => r.action === 'auth.login'), 'search by plain name wrong')
  const byPerson = (await call('security:audit', { search: 'Helper' })).data
  expect(byPerson?.rows.length > 0 && byPerson.rows.every((r: any) => /Helper/i.test(r.actorName ?? '') || /helper/i.test(r.targetId ?? '') || /helper/i.test(r.action)), 'search by person wrong')
  const red = (await call('security:audit', { search: 'test.redaction' })).data?.rows[0]
  expect(red?.details?.password === '[hidden]' && red.details.nested.apiToken === '[hidden]' && red.details.nested.note === 'visible' && !JSON.stringify(red).includes('hunter2'),
    `secret-looking details not hidden: ${JSON.stringify(red)}`)
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  expect((await call('security:audit', { from: tomorrow })).data?.rows.length === 0, 'date filter wrong')
  const total = await prisma.auditLog.count()
  const p1 = (await call('security:audit', {})).data
  expect(p1?.rows.length === Math.min(100, total) && (total > 100) === !!p1.nextCursor, `first page wrong (total ${total})`)
  if (p1?.nextCursor) {
    const p2 = (await call('security:audit', { before: p1.nextCursor })).data
    const ids = new Set(p1.rows.map((r: any) => r.id))
    expect(p2?.rows.length === Math.min(100, total - 100) && p2.rows.every((r: any) => !ids.has(r.id) && r.at <= p1.rows.at(-1).at), 'second page wrong')
  }
  await call('auth:logout')

  // A non-Owner administrator cannot end the Owner's session.
  const helperLogin = await call('auth:login', { mode: 'admin', login: 'helper1', password: 'N3w-Adm1n-Pass!' })
  expect(helperLogin.data?.ok === true, `helper1 could not sign in: ${JSON.stringify(helperLogin)}`)
  const helperView = (await call('security:report')).data
  expect(helperView?.sessions.find((s: any) => s.id === otherOwnerSession)?.canEnd === false, "administrator offered to end the Owner's session")
  expect((await call('security:endSession', { sessionId: otherOwnerSession })).data?.ok === false, "administrator ended the Owner's session")
  await call('auth:logout')

  // UI: the Security tab shows the checks and the audit log.
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.checks && shown.audit); i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      return { checks: (document.querySelector('[data-testid="sec-check-passwords"]')?.textContent ?? '').includes('Argon2id'),
        audit: document.querySelectorAll('[data-testid=audit-row]').length > 0 };
    })()`)
  }
  expect(shown?.checks === true && shown.audit === true, `Security tab incomplete: ${JSON.stringify(shown)}`)
  await screenshot(win, 'security-centre')
  await call('auth:logout')
  await prisma.session.updateMany({ where: { id: otherOwnerSession }, data: { revokedAt: new Date() } })

  console.log(`SMOKE_SECURITY ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 2: secrets in project files and .env protection. Read-only, values masked. */
async function smokeTestSecretScan(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { randomBytes } = await import('node:crypto')
  const { execFileSync } = await import('node:child_process')
  const prisma = (await import('./database/client')).getPrisma()

  // Fake keys are made at run time, so no key-shaped text is stored in this repository.
  const rand = (n: number, chars: string): string => [...randomBytes(n)].map((b) => chars[b % chars.length]).join('')
  const UP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const MIX = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const gh = 'gh' + 'p_' + rand(36, MIX)
  const aws = 'AK' + 'IA' + rand(16, UP)
  const stripe = 'sk' + '_live_' + rand(24, MIX)
  const dbPw = rand(16, MIX)
  const generic = rand(24, MIX)
  const generic2 = rand(24, MIX)
  const generic3 = rand(24, MIX)
  const envSecret = 'gh' + 'p_' + rand(36, MIX)
  const secrets = [gh, aws, stripe, dbPw, generic, generic2, generic3, envSecret]

  const base = fs.mkdtempSync(join(tmpdir(), 'ddcc-secrets-'))
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(join(base, rel, '..'), { recursive: true })
    fs.writeFileSync(join(base, rel), text)
  }
  const config = (withStripe: boolean): string =>
    [
      `const token = "${gh}"`,
      `const aws = '${aws}'`,
      withStripe ? `const pay = '${stripe}'` : `const pay = process.env.STRIPE_KEY`,
      `const db = "postgres://app:${dbPw}@db.internal:5432/app"`,
      `const apiKey = "${generic}"`,
      // Placeholders and safe forms: never reported.
      `const password = "changeme"`,
      `const settings = { apiKey: "your-api-key-here", secret: process.env.SECRET }`,
      `const local = "postgres://user:password@localhost/db"`,
      `const docs = "AKIAIOSFODNN7EXAMPLE"`,
      `const pwd = "aaaaaaaaaaaa"`
    ].join('\n')
  write('src/config.js', config(true))
  write('keys/server.pem', ['-----BEGIN ' + 'RSA PRIVATE KEY-----', rand(64, MIX), '-----END ' + 'RSA PRIVATE KEY-----'].join('\n'))
  write('tests/api.test.js', `const apiKey = "${generic2}"`)
  write('node_modules/lib/index.js', `const token = "${gh}x"`)
  write('.env', `GITHUB_TOKEN=${envSecret}\n`)
  write('.env.local', `API_KEY=${envSecret}\n`)
  write('.env.example', 'API_KEY=your-key-here\n')
  write('.gitignore', 'node_modules\n')
  try {
    execFileSync('git', ['init', '-q'], { cwd: base })
    execFileSync('git', ['add', '.env'], { cwd: base })
  } catch (e) {
    failures.push(`could not prepare the test Git repository: ${String(e)}`)
  }
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'Secrets test', slug: `secrets-test-${Date.now()}`, ownerId: owner.id, rootPath: base } })
  const gone = await prisma.project.create({ data: { name: 'Moved away', slug: `moved-away-${Date.now()}`, ownerId: owner.id, rootPath: join(base, 'no-such-folder') } })

  // Only administrators can scan.
  expect(!(await call('security:scanSecrets', { projectId: project.id })).ok && !(await call('security:projectScans')).ok, 'secret scan allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('security:scanSecrets', { projectId: project.id })).ok && !(await call('security:findings', { scanId: 'x' })).ok, 'normal user ran a secret scan')
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const before = (await call('security:report')).data?.checks.find((c: any) => c.key === 'secret-scan')
  expect(before?.status === 'info' && /not been scanned|None of the/.test(before.detail), `secret-scan check before scanning wrong: ${JSON.stringify(before)}`)
  expect((await call('security:scanSecrets', { projectId: gone.id })).data?.ok === false, 'scanned a missing folder')
  expect((await call('security:scanSecrets', { projectId: 'nope' })).data?.ok === false, 'scanned an unknown project')

  const first = (await call('security:scanSecrets', { projectId: project.id })).data
  const found = (rule: string, file: string): any => first?.findings?.find((f: any) => f.rule === rule && f.file === file)
  expect(first?.ok === true, `scan failed: ${JSON.stringify(first)}`)
  if (first?.ok) {
    const c = first.summary.counts
    expect(c.CRITICAL === 5 && c.HIGH === 2 && c.MEDIUM === 1 && c.LOW === 1 && c.INFO === 0,
      `wrong counts ${JSON.stringify(c)}: ${first.findings.map((f: any) => `${f.severity} ${f.rule} ${f.file}:${f.line}`).join('; ')}`)
    expect(found('github-token', 'src/config.js')?.line === 1 && found('aws-access-key', 'src/config.js')?.line === 2 && found('stripe-live', 'src/config.js')?.line === 3, 'keys in code not found on the right lines')
    expect(found('connection-string', 'src/config.js')?.severity === 'HIGH' && found('generic-secret', 'src/config.js')?.line === 5, 'database password or generic key not found')
    expect(found('private-key', 'keys/server.pem')?.severity === 'CRITICAL', 'private key not found')
    expect(found('generic-secret', 'tests/api.test.js')?.severity === 'LOW', 'secret in a test file not lowered')
    expect(found('env-committed', '.env')?.severity === 'CRITICAL', '.env committed to Git not reported')
    expect(found('env-not-ignored', '.env.local')?.severity === 'HIGH', '.env.local without .gitignore rule not reported')
    expect(!first.findings.some((f: any) => /node_modules/.test(f.file ?? '') || ((f.line ?? 0) >= 6 && f.file === 'src/config.js')), 'placeholder or node_modules reported')
    expect(!first.findings.some((f: any) => /^\.env/.test(f.file ?? '') && !/^env-/.test(f.rule)), '.env file contents were read')
    expect(first.summary.envFiles.includes('.env') && first.summary.envFiles.includes('.env.local') && !first.summary.envFiles.includes('.env.example'), `env files listed wrong: ${first.summary.envFiles}`)
    expect(first.findings[0]?.severity === 'CRITICAL' && first.findings.every((f: any) => f.isNew), 'findings not sorted or not marked new')
    expect(/…/.test(found('github-token', 'src/config.js')?.evidence ?? '') && /36|40/.test(found('github-token', 'src/config.js').evidence), 'evidence not masked')
  }

  // A second scan after a fix: one fixed, one new.
  write('src/config.js', config(false))
  write('src/more.js', `export const clientSecret = "${generic3}"`)
  const second = (await call('security:scanSecrets', { projectId: project.id })).data
  expect(second?.ok === true && second.summary.resolvedCount === 1 && second.summary.newCount === 1, `rescan new/fixed wrong: ${JSON.stringify(second?.summary)}`)
  expect(second?.findings?.filter((f: any) => f.isNew).map((f: any) => f.file).join() === 'src/more.js', 'wrong finding marked new')
  const listed = (await call('security:projectScans')).data?.find((p: any) => p.projectId === project.id)
  expect(listed?.last?.secrets?.id === second?.scanId && !listed.last.packages && listed.folderFound === true, 'project list does not show the latest scan')
  expect((await call('security:projectScans')).data?.find((p: any) => p.projectId === gone.id)?.folderFound === false, 'missing folder not shown')
  const old = (await call('security:findings', { scanId: first?.scanId })).data
  expect(old?.length === 9 && old.every((f: any) => f.isNew), 'first scan history wrong')
  const after = (await call('security:report')).data?.checks.find((c: any) => c.key === 'secret-scan')
  expect(after?.status === 'problem' && /critical/.test(after.detail), `secret-scan check after scanning wrong: ${JSON.stringify(after)}`)

  // No secret value anywhere: screen data, saved findings, audit log. Files unchanged.
  const savedFindings = JSON.stringify(await prisma.securityFinding.findMany({ where: { scan: { projectId: project.id } } }))
  const savedScans = JSON.stringify(await prisma.securityScan.findMany({ where: { projectId: project.id } }))
  const audits = await prisma.auditLog.findMany({ where: { action: 'security.secretScan', targetId: project.id } })
  const everything = JSON.stringify([first, second, old, listed]) + savedFindings + savedScans + JSON.stringify(audits)
  const leaked = secrets.filter((s) => everything.includes(s))
  expect(leaked.length === 0, `${leaked.length} secret value(s) leaked into results or the database`)
  expect(audits.length === 2, 'secret scans not audit-logged')
  expect(fs.readFileSync(join(base, '.env'), 'utf8') === `GITHUB_TOKEN=${envSecret}\n` && fs.readFileSync(join(base, '.gitignore'), 'utf8') === 'node_modules\n', 'project files were changed')

  // UI: the Security tab lists the project and shows findings.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.rows > 0); i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      const card = document.querySelector('[data-testid="scan-project-${project.id}"]');
      const btn = card?.querySelector('[data-testid=scan-show]');
      if (btn && !card.querySelector('[data-testid=scan-findings]')) btn.click();
      return { card: card?.textContent ?? '', rows: card?.querySelectorAll('[data-testid=finding-row]').length ?? 0 };
    })()`)
  }
  expect(shown?.rows === 9 && /4 Critical/.test(shown.card) && /1 new, 1 fixed/.test(shown.card), `scan results not shown: ${JSON.stringify(shown).slice(0, 300)}`)
  expect(!secrets.some((s) => shown?.card.includes(s)), 'secret value shown on screen')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid="scan-project-${project.id}"]')?.scrollIntoView()`)
  await screenshot(win, 'secret-scan')
  await call('auth:logout')

  await prisma.project.deleteMany({ where: { id: { in: [project.id, gone.id] } } })
  try {
    const clear = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) clear(join(d, e.name))
        else fs.chmodSync(join(d, e.name), 0o666)
      }
    }
    clear(base)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 3 })
  } catch (e) {
    console.log(`[smoke] could not remove test folder ${base}: ${String(e)}`)
  }

  console.log(`SMOKE_SECRETS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 3: package vulnerabilities from lock files, checked against OSV.dev (a local stand-in here). */
async function smokeTestPackageScan(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { tmpdir } = await import('node:os')
  const pkgScan = await import('./security/package-scan')
  const prisma = (await import('./database/client')).getPrisma()

  // Pure parts first: CVSS scores (published values) and version order.
  expect(pkgScan.cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H') === 9.8, 'CVSS 9.8 wrong')
  expect(pkgScan.cvss3Score('CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H') === 7.4, 'CVSS 7.4 wrong')
  expect(pkgScan.cvss3Score('CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N') === 6.1, 'CVSS 6.1 (scope changed) wrong')
  expect(pkgScan.cvss3Score('CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:N/I:N/A:N') === 0, 'CVSS 0 wrong')
  expect(pkgScan.cvss3Score('CVSS:2.0/AV:N') === null && pkgScan.cvss3Score('nonsense') === null, 'bad CVSS vector accepted')
  expect(pkgScan.compareVersions('1.2.10', '1.2.9') > 0 && pkgScan.compareVersions('1.0.0-beta.2', '1.0.0') < 0 && pkgScan.compareVersions('v2.0', '2.0.0') === 0 && pkgScan.compareVersions('3.2.0rc1', '3.2.0') < 0,
    'version order wrong')

  // A stand-in for OSV.dev that records what DDCC sends.
  const ADV: Record<string, any> = {
    'GHSA-test-0001': { id: 'GHSA-test-0001', summary: 'Prototype pollution in lodash', aliases: ['CVE-2020-0001'], database_specific: { severity: 'CRITICAL' },
      affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.12' }] }, { type: 'SEMVER', events: [{ introduced: '4.17.13' }, { fixed: '4.17.21' }] }] }] },
    'GHSA-test-0002': { id: 'GHSA-test-0002', summary: 'Command injection in lodash', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H' }],
      affected: [{ package: { ecosystem: 'npm', name: 'lodash' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.21' }] }] }] },
    'GHSA-test-0003': { id: 'GHSA-test-0003', summary: 'Prototype pollution in minimist', database_specific: { severity: 'MODERATE' },
      affected: [{ package: { ecosystem: 'npm', name: 'minimist' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '1.2.6' }] }] }] },
    'GHSA-test-0004': { id: 'GHSA-test-0004', summary: 'SSRF in axios', database_specific: { severity: 'LOW' },
      affected: [{ package: { ecosystem: 'npm', name: 'axios' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '0.21.2' }] }] }] },
    'GHSA-test-0005': { id: 'GHSA-test-0005', summary: 'ReDoS in trim',
      affected: [{ package: { ecosystem: 'npm', name: 'trim' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }] }] }] },
    'GHSA-test-0006': { id: 'GHSA-test-0006', summary: 'Cookie leak in guzzle', database_specific: { severity: 'HIGH' },
      affected: [{ package: { ecosystem: 'Packagist', name: 'guzzlehttp/guzzle' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '7.0.0' }, { fixed: '7.4.5' }] }] }] },
    'PYSEC-test-0007': { id: 'PYSEC-test-0007', summary: 'SQL injection in Django', aliases: ['CVE-2022-0007'], severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }],
      affected: [{ package: { ecosystem: 'PyPI', name: 'Django' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '3.2' }, { fixed: '3.2.14' }] }] }] },
    'PYSEC-test-0008': { id: 'PYSEC-test-0008', summary: 'Withdrawn report', withdrawn: '2024-01-01T00:00:00Z', database_specific: { severity: 'CRITICAL' },
      affected: [{ package: { ecosystem: 'PyPI', name: 'django' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '9.9' }] }] }] },
    'GHSA-test-0009': { id: 'GHSA-test-0009', summary: 'Header injection in requests', database_specific: { severity: 'LOW' },
      affected: [{ package: { ecosystem: 'PyPI', name: 'requests' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '2.31.0' }] }] }] }
  }
  const VULNERABLE: Record<string, string[]> = {
    'npm|lodash|4.17.15': ['GHSA-test-0001', 'GHSA-test-0002'],
    'npm|minimist|1.2.0': ['GHSA-test-0003'],
    'npm|axios|0.21.0': ['GHSA-test-0004'],
    'npm|trim|0.0.1': ['GHSA-test-0005'],
    'Packagist|guzzlehttp/guzzle|7.4.0': ['GHSA-test-0006'],
    'PyPI|django|3.2.0': ['PYSEC-test-0007', 'PYSEC-test-0008'],
    'PyPI|requests|2.25.0': ['GHSA-test-0009']
  }
  const bodies: string[] = []
  let detailRequests = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      res.setHeader('content-type', 'application/json')
      if (req.method === 'POST' && req.url === '/v1/querybatch') {
        bodies.push(body)
        const q = JSON.parse(body).queries as any[]
        res.end(JSON.stringify({ results: q.map((x) => {
          const ids = VULNERABLE[`${x.package.ecosystem}|${x.package.name}|${x.version}`]
          return ids ? { vulns: ids.map((id) => ({ id, modified: '2026-01-01T00:00:00Z' })) } : {}
        }) }))
      } else if (req.method === 'GET' && req.url?.startsWith('/v1/vulns/')) {
        detailRequests++
        const v = ADV[decodeURIComponent(req.url.slice(10))]
        res.statusCode = v ? 200 : 404
        res.end(JSON.stringify(v ?? { message: 'not found' }))
      } else {
        res.statusCode = 404
        res.end('{}')
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  pkgScan.setOsvTestServer(`http://127.0.0.1:${port}`)

  // Test project: npm (lock v3 with a nested copy and a dev package), pnpm and yarn in sub-apps, composer, pip, poetry.
  const base = fs.mkdtempSync(join(tmpdir(), 'ddcc-packages-'))
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(join(base, rel, '..'), { recursive: true })
    fs.writeFileSync(join(base, rel), text)
  }
  write('package.json', JSON.stringify({ name: 'shop', dependencies: { lodash: '^4.17.15', mkdirp: '0.5.1' }, devDependencies: { jest: '1.0.0' } }))
  write('package-lock.json', JSON.stringify({ name: 'shop', lockfileVersion: 3, packages: {
    '': { name: 'shop' },
    'node_modules/lodash': { version: '4.17.15' },
    'node_modules/mkdirp': { version: '0.5.1' },
    'node_modules/mkdirp/node_modules/minimist': { version: '1.2.0' },
    'node_modules/jest': { version: '1.0.0', dev: true },
    'node_modules/local-lib': { version: 'file:../lib' },
    'node_modules/linked': { link: true, resolved: '../x' }
  } }))
  write('apps/web/package.json', JSON.stringify({ name: 'web', dependencies: { axios: '0.21.0', react: '19.0.0' } }))
  write('apps/web/pnpm-lock.yaml', [
    "lockfileVersion: '9.0'", '', 'importers:', '  .:', '    dependencies:', '      axios:', '        specifier: 0.21.0', '        version: 0.21.0', '',
    'packages:', '', '  axios@0.21.0:', '    resolution: {integrity: sha512-x}', '', "  '@babel/core@7.24.0':", '    resolution: {integrity: sha512-y}', '',
    '  react@19.0.0:', '    resolution: {integrity: sha512-z}', '', 'snapshots:', '', '  axios@0.21.0: {}'
  ].join('\n'))
  write('apps/tool/package.json', JSON.stringify({ name: 'tool', dependencies: { trim: '0.0.1' } }))
  write('apps/tool/yarn.lock', ['# yarn lockfile v1', '', '"trim@^0.0.1", trim@0.0.1:', '  version "0.0.1"', '  resolved "https://registry.yarnpkg.com/trim/-/trim-0.0.1.tgz"', '',
    '"@types/node@^20":', '  version "20.1.0"', ''].join('\n'))
  write('apps/api/composer.json', JSON.stringify({ require: { 'guzzlehttp/guzzle': '^7.4' } }))
  write('apps/api/composer.lock', JSON.stringify({ packages: [{ name: 'guzzlehttp/guzzle', version: '7.4.0' }, { name: 'monolog/monolog', version: 'v3.0.0' }], 'packages-dev': [{ name: 'phpunit/phpunit', version: '10.0.0' }] }))
  write('ml/requirements.txt', ['Django==3.2.0', 'numpy>=1.20', 'flask', '# comment', '-r other.txt', 'pandas[excel]==2.0.0  # pinned'].join('\n'))
  write('ml2/poetry.lock', ['[[package]]', 'name = "requests"', 'version = "2.25.0"', 'description = "HTTP"', '', '[[package]]', 'name = "certifi"', 'version = "2024.2.2"'].join('\n'))
  write('scripts/package.json', JSON.stringify({ name: 'scripts', dependencies: { chalk: '5.0.0' } }))
  write('node_modules/evil/package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/lodash': { version: '1.0.0' } } }))
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'Packages test', slug: `packages-test-${Date.now()}`, ownerId: owner.id, rootPath: base } })
  const emptyBase = fs.mkdtempSync(join(tmpdir(), 'ddcc-nolock-'))
  fs.writeFileSync(join(emptyBase, 'package.json'), '{"name":"x"}')
  const noLock = await prisma.project.create({ data: { name: 'No lock file', slug: `no-lock-${Date.now()}`, ownerId: owner.id, rootPath: emptyBase } })

  // Only administrators.
  expect(!(await call('security:scanPackages', { projectId: project.id })).ok, 'package check allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('security:scanPackages', { projectId: project.id })).ok, 'normal user ran a package check')
  await call('auth:logout')
  expect(bodies.length === 0, 'OSV contacted before permission was checked')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const pre = (await call('security:report')).data?.checks.find((c: any) => c.key === 'dependencies')
  expect(pre?.status === 'info' && /OSV\.dev/.test(pre.detail), `dependencies check before checking wrong: ${JSON.stringify(pre)}`)
  const none = (await call('security:scanPackages', { projectId: noLock.id })).data
  expect(none?.ok === false && /No lock file/.test(none.error) && /package\.json has no lock file/.test(none.error), `project without lock file: ${JSON.stringify(none)}`)

  const r = (await call('security:scanPackages', { projectId: project.id })).data
  const f = (rule: string): any => r?.findings?.find((x: any) => x.rule === rule)
  expect(r?.ok === true, `package check failed: ${JSON.stringify(r)}`)
  if (r?.ok) {
    const s = r.summary
    expect(s.counts.CRITICAL === 2 && s.counts.HIGH === 2 && s.counts.MEDIUM === 2 && s.counts.LOW === 2 && s.counts.INFO === 0,
      `wrong counts ${JSON.stringify(s.counts)}: ${r.findings.map((x: any) => `${x.severity} ${x.rule}`).join('; ')}`)
    expect(s.lockFiles.join() === 'apps/api/composer.lock,apps/tool/yarn.lock,apps/web/pnpm-lock.yaml,ml/requirements.txt,ml2/poetry.lock,package-lock.json' && s.filesChecked === 6,
      `lock files wrong: ${s.lockFiles}`)
    // npm 4 (lodash, mkdirp, minimist, jest) + pnpm 3 + yarn 2 + composer 3 + pip 2 + poetry 2
    expect(s.packages === 16, `package count ${s.packages}, expected 16`)
    expect(s.notes.some((n: string) => /ml\/requirements\.txt: 2 package/.test(n)) && s.notes.some((n: string) => /scripts\/package\.json has no lock file/.test(n)),
      `notes wrong: ${JSON.stringify(s.notes)}`)
    expect(!s.notes.some((n: string) => /apps\/web\/package\.json|apps\/tool/.test(n)), 'folder with a lock file reported as unlocked')
    expect(f('GHSA-test-0001')?.severity === 'CRITICAL' && /4\.17\.21/.test(f('GHSA-test-0001').recommendation) && /npm install lodash@4\.17\.21/.test(f('GHSA-test-0001').recommendation),
      `lodash advice wrong: ${JSON.stringify(f('GHSA-test-0001'))}`)
    expect(/used directly/.test(f('GHSA-test-0001')?.evidence) && /CVE-2020-0001/.test(f('GHSA-test-0001').evidence), 'lodash evidence wrong')
    expect(f('GHSA-test-0002')?.severity === 'HIGH' && /CVSS 7\.4/.test(f('GHSA-test-0002').evidence), 'CVSS-only advisory not rated High')
    expect(f('GHSA-test-0003')?.severity === 'MEDIUM' && /pulled in by another package/.test(f('GHSA-test-0003').evidence) && /npm audit fix/.test(f('GHSA-test-0003').recommendation),
      'transitive minimist wrong')
    expect(f('GHSA-test-0004')?.file === 'apps/web/pnpm-lock.yaml' && f('GHSA-test-0004').severity === 'LOW', 'pnpm package wrong')
    expect(f('GHSA-test-0005')?.severity === 'MEDIUM' && /no severity published/.test(f('GHSA-test-0005').evidence) && /No fixed version/.test(f('GHSA-test-0005').recommendation),
      'unrated advisory with no fix wrong')
    expect(f('GHSA-test-0006')?.file === 'apps/api/composer.lock' && /composer require guzzlehttp\/guzzle:\^7\.4\.5/.test(f('GHSA-test-0006').recommendation), 'composer advice wrong')
    expect(f('PYSEC-test-0007')?.severity === 'CRITICAL' && /pip install "django>=3\.2\.14"/.test(f('PYSEC-test-0007').recommendation), 'pip advice wrong')
    expect(!f('PYSEC-test-0008'), 'withdrawn advisory reported')
    expect(f('GHSA-test-0009')?.file === 'ml2/poetry.lock', 'poetry package wrong')
    expect(r.findings.every((x: any) => x.line === null && /osv\.dev\/vulnerability\//.test(x.recommendation)), 'line or details link wrong')
  }
  // Only names, versions and ecosystems left the computer.
  const sent = bodies.join('\n')
  expect(bodies.length === 1 && !sent.includes(base.replace(/\\/g, '\\\\')) && !sent.includes('Packages test') && !/lock|\.json|\.txt/.test(sent), `too much sent to OSV: ${sent.slice(0, 200)}`)
  const sentKeys = JSON.parse(bodies[0] ?? '{"queries":[]}').queries.map((q: any) => Object.keys(q).sort().join() + '|' + Object.keys(q.package).sort().join())
  expect(sentKeys.every((k: string) => k === 'package,version|ecosystem,name'), 'unexpected fields sent to OSV')
  expect(!sent.includes('"lodash","ecosystem":"npm"},"version":"1.0.0"') && !sent.includes('local-lib') && !sent.includes('linked'), 'node_modules, file: or linked packages sent')
  const detailsBefore = detailRequests

  // Second check after updating lodash: two fixed, nothing new; advisory details come from memory.
  const lock = JSON.parse(fs.readFileSync(join(base, 'package-lock.json'), 'utf8'))
  lock.packages['node_modules/lodash'].version = '4.17.21'
  fs.writeFileSync(join(base, 'package-lock.json'), JSON.stringify(lock))
  const r2 = (await call('security:scanPackages', { projectId: project.id })).data
  expect(r2?.ok === true && r2.summary.resolvedCount === 2 && r2.summary.newCount === 0 && r2.summary.counts.CRITICAL === 1, `recheck wrong: ${JSON.stringify(r2?.summary)}`)
  expect(detailRequests === detailsBefore, 'advisory details downloaded again')
  const row = (await call('security:projectScans')).data?.find((p: any) => p.projectId === project.id)
  expect(row?.last?.packages?.id === r2?.scanId && !row.last.secrets, 'project list does not show the package check')
  const rep = (await call('security:report')).data?.checks.find((c: any) => c.key === 'dependencies')
  expect(rep?.status === 'problem' && /1 critical/.test(rep.detail), `dependencies check after checking wrong: ${JSON.stringify(rep)}`)
  expect((await prisma.auditLog.count({ where: { action: 'security.packageScan', targetId: project.id } })) === 2, 'package checks not audit-logged')

  // OSV unreachable: clear message, nothing saved.
  server.closeAllConnections()
  await new Promise<void>((res) => server.close(() => res()))
  const scansBefore = await prisma.securityScan.count({ where: { projectId: project.id } })
  const offline = (await call('security:scanPackages', { projectId: project.id })).data
  expect(offline?.ok === false && /OSV\.dev/.test(offline.error) && /Nothing was saved/.test(offline.error), `offline result wrong: ${JSON.stringify(offline)}`)
  expect((await prisma.securityScan.count({ where: { projectId: project.id } })) === scansBefore, 'failed check saved')
  expect(fs.readFileSync(join(base, 'package-lock.json'), 'utf8') === JSON.stringify(lock), 'lock file changed')

  // UI: the project card shows both rows; package findings open.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.rows > 0); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      const row = document.querySelector('[data-testid="scan-project-${project.id}"] [data-testid=scan-packages]');
      const btn = row?.querySelector('[data-testid=scan-show]');
      if (btn && !row.querySelector('[data-testid=scan-findings]')) btn.click();
      return { text: row?.textContent ?? '', rows: row?.querySelectorAll('[data-testid=finding-row]').length ?? 0,
        secretsRow: !!document.querySelector('[data-testid="scan-project-${project.id}"] [data-testid=scan-secrets]') };
    })()`)
  }
  expect(shown?.rows === 6 && shown.secretsRow && /16 packages in 6 lock file/.test(shown.text) && /0 new, 2 fixed/.test(shown.text) && /no lock file/.test(shown.text),
    `package results not shown: ${JSON.stringify(shown).slice(0, 400)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid="scan-project-${project.id}"]')?.scrollIntoView()`)
  await screenshot(win, 'package-scan')
  await call('auth:logout')

  // Optional live check against the real OSV.dev (manual runs: DDCC_OSV_LIVE_DIR=<a project folder>).
  pkgScan.setOsvTestServer(null)
  const liveDir = process.env['DDCC_OSV_LIVE_DIR']
  if (liveDir) {
    const list = await pkgScan.collectPackages(liveDir)
    const t0 = Date.now()
    try {
      const live = await pkgScan.checkWithOsv(list.pkgs)
      const c: Record<string, number> = {}
      for (const h of live.hits) c[h.severity] = (c[h.severity] ?? 0) + 1
      console.log(`SMOKE_OSVLIVE ${list.pkgs.length} packages in ${list.locks.length} lock file(s), ${live.advisories} advisories, findings ${JSON.stringify(c)}, ${((Date.now() - t0) / 1000).toFixed(1)} s`)
      for (const h of live.hits.slice(0, 5)) console.log(`SMOKE_OSVLIVE ${h.severity} ${h.rule} ${h.title.slice(0, 80)} | ${h.recommendation.slice(0, 90)}`)
    } catch (e) {
      console.log(`SMOKE_OSVLIVE could not reach OSV.dev: ${String(e)}`)
    }
  }

  await prisma.project.deleteMany({ where: { id: { in: [project.id, noLock.id] } } })
  for (const d of [base, emptyBase]) {
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 })
    } catch (e) {
      console.log(`[smoke] could not remove test folder ${d}: ${String(e)}`)
    }
  }
  console.log(`SMOKE_PACKAGES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 4: websites registry and dashboard. */
async function smokeTestWebsites(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const prisma = (await import('./database/client')).getPrisma()
  const { normaliseSiteUrl, suggestSiteName } = await import('../shared/websites')

  // Address rules.
  const n = (u: string): string => {
    const r = normaliseSiteUrl(u)
    return r.ok ? r.url : `ERR ${r.error}`
  }
  expect(n('HTTPS://Shop.Example.COM/') === 'https://shop.example.com', `normalise 1: ${n('HTTPS://Shop.Example.COM/')}`)
  expect(n('example.com/blog/?utm=1#top') === 'https://example.com/blog', `normalise 2: ${n('example.com/blog/?utm=1#top')}`)
  expect(n('http://localhost:3000') === 'http://localhost:3000' && n('http://192.168.1.10:8080/') === 'http://192.168.1.10:8080', 'local addresses refused')
  expect(n('https://bücher.example').startsWith('https://xn--'), 'international domain not converted')
  for (const bad of ['', 'ftp://example.com', 'javascript:alert(1)', 'file:///C:/x', 'https://user:pass@example.com', 'https://intranet', 'https://exa mple.com', 'https://' + 'a'.repeat(2050) + '.com']) {
    expect(n(bad).startsWith('ERR'), `bad address accepted: ${bad.slice(0, 40)}`)
  }
  expect(suggestSiteName('www.shop.example.com') === 'Shop' && suggestSiteName('example.com') === 'Example', 'name suggestion wrong')

  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const project = await prisma.project.create({
    data: { name: 'Shop app', slug: `shop-app-${Date.now()}`, ownerId: owner.id,
      analysis: { details: { name: 'shop', description: null, version: null, license: null, author: null, homepage: 'https://shop.example.org/', repository: null }, dataFiles: [] } }
  })
  // A real (saved) package check result for the linked project, so the card has findings to show.
  await prisma.securityScan.create({ data: { kind: 'packages', projectId: project.id, ok: true,
    summary: { counts: { CRITICAL: 1, HIGH: 2, MEDIUM: 0, LOW: 1, INFO: 0 }, filesChecked: 1, truncated: false, newCount: 4, resolvedCount: 0 } } })

  // Permissions.
  expect(!(await call('websites:list', {})).ok && !(await call('websites:add', { url: 'https://a.example.com', ownershipConfirmed: true })).ok, 'websites open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('websites:list', {})).ok && !(await call('websites:add', { url: 'https://a.example.com', ownershipConfirmed: true })).ok, 'normal user managed websites')
  await call('auth:logout')
  expect((await prisma.website.count()) === 0, 'website created without permission')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const noOwner = (await call('websites:add', { url: 'https://shop.example.org' })).data
  expect(noOwner?.ok === false && noOwner.field === 'ownershipConfirmed', 'site added without ownership confirmation')
  const badUrl = (await call('websites:add', { url: 'ftp://shop.example.org', ownershipConfirmed: true })).data
  expect(badUrl?.ok === false && badUrl.field === 'url', 'ftp address added')
  const badProject = (await call('websites:add', { url: 'https://x.example.org', ownershipConfirmed: true, projectId: 'nope' })).data
  expect(badProject?.ok === false && badProject.field === 'projectId', 'unknown project accepted')
  const badEnv = (await call('websites:add', { url: 'https://x.example.org', ownershipConfirmed: true, environment: 'LIVE' })).data
  expect(badEnv?.ok === false && badEnv.field === 'environment', 'unknown environment accepted')

  const a = (await call('websites:add', { url: 'HTTPS://Shop.Example.org/', ownershipConfirmed: true, hosting: 'Vercel', projectId: project.id })).data
  expect(a?.ok === true && a.website.url === 'https://shop.example.org' && a.website.name === 'Shop' && a.website.environment === 'PRODUCTION' && a.website.projectName === 'Shop app',
    `first site wrong: ${JSON.stringify(a)}`)
  expect(a?.website?.projectFindings?.counts?.CRITICAL === 1 && a.website.projectFindings.counts.HIGH === 2 && a.website.projectFindings.kinds.join() === 'packages',
    `project findings not shown: ${JSON.stringify(a?.website?.projectFindings)}`)
  const dup = (await call('websites:add', { url: 'https://shop.example.org/', ownershipConfirmed: true })).data
  expect(dup?.ok === false && dup.field === 'url' && /already in the list/.test(dup.error), 'duplicate site added')
  const b = (await call('websites:add', { url: 'staging.example.org', name: 'Shop staging', environment: 'STAGING', ownershipConfirmed: true })).data
  const c = (await call('websites:add', { url: 'http://localhost:5173', name: 'Local dev', environment: 'DEVELOPMENT', hosting: 'This computer (DDCC)', ownershipConfirmed: true })).data
  expect(b?.ok && c?.ok && b.website.url === 'https://staging.example.org' && c.website.projectFindings === null, 'other sites wrong')

  const up = (await call('websites:update', { id: b?.website?.id, name: 'Staging shop', hosting: 'Netlify', notes: 'Preview builds' })).data
  expect(up?.ok === true && up.website.name === 'Staging shop' && up.website.hosting === 'Netlify' && up.website.url === 'https://staging.example.org', 'update failed')
  expect((await call('websites:update', { id: b?.website?.id, url: 'https://evil.example.com' })).data?.website?.url === 'https://staging.example.org', 'address changed by update')
  expect((await call('websites:update', { id: 'nope', name: 'x' })).data?.ok === false, 'unknown site updated')

  expect((await call('websites:archive', { id: c?.website?.id, archived: true })).data?.ok === true, 'archive failed')
  expect((await call('websites:archive', { id: c?.website?.id, archived: true })).data?.ok === false, 'archived twice')
  const listed = (await call('websites:list', {})).data
  const all = (await call('websites:list', { archived: true })).data
  expect(listed?.length === 2 && all?.length === 3 && all.find((s: any) => s.id === c?.website?.id)?.archived === true, 'archived site handling wrong')
  expect((await prisma.website.count()) === 3, 'archiving deleted a site')
  expect((await call('websites:open', { id: a?.website?.id })).data?.ok === true && (await call('websites:open', { id: 'nope' })).data?.ok === false, 'open site wrong')
  const sameAgain = (await call('websites:add', { url: 'http://localhost:5173', ownershipConfirmed: true })).data
  expect(sameAgain?.ok === false && /archived/.test(sameAgain.error), 'archived duplicate not explained')

  // Deleting the project keeps the website, just unlinked.
  for (const k of ['website.added', 'website.updated', 'website.archived']) expect((await prisma.auditLog.count({ where: { action: k } })) >= 1, `${k} not audit-logged`)
  expect((await prisma.auditLog.count({ where: { action: 'website.added' } })) === 3, 'website.added count wrong')

  // UI: dashboard tiles, cards, search, list view, add dialog filled in automatically.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.cards === 2); i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      const t = (k) => document.querySelector('[data-testid="website-tile-' + k + '"]')?.textContent ?? '';
      return { cards: document.querySelectorAll('[data-testid^=website-card-]').length, sites: t('sites'), production: t('production'), linked: t('linked'), issues: t('issues'),
        shop: document.querySelector('[data-testid="website-card-shop.example.org"]')?.textContent ?? '' };
    })()`)
  }
  expect(shown?.cards === 2 && /^2/.test(shown.sites) && /^1/.test(shown.production) && /^1/.test(shown.linked) && /^3/.test(shown.issues), `dashboard tiles/cards wrong: ${JSON.stringify(shown)}`)
  expect(/Shop app/.test(shown?.shop) && /1 Critical/.test(shown.shop) && /2 High/.test(shown.shop) && /Vercel/.test(shown.shop) && /Not checked yet/.test(shown.shop), `shop card wrong: ${shown?.shop}`)
  await screenshot(win, 'websites')
  const ui = await win.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    const setValue = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
    setValue(document.querySelector('[data-testid=website-search]'), 'staging'); await wait(300);
    const searched = document.querySelectorAll('[data-testid^=website-card-]').length;
    setValue(document.querySelector('[data-testid=website-search]'), ''); await wait(200);
    document.querySelector('[data-testid=website-view-list]').click(); await wait(300);
    const rows = document.querySelectorAll('[data-testid=website-row]').length;
    document.querySelector('[data-testid=website-view-grid]').click(); await wait(200);
    document.querySelector('[data-testid=website-add]').click(); await wait(300);
    setValue(document.querySelector('[data-testid=website-url]'), 'HTTPS://Blog.Example.NET/?x=1'); await wait(200);
    const hint = document.querySelector('[data-testid=website-url-hint]')?.textContent ?? '';
    const name = document.querySelector('[data-testid=website-name]').value;
    const saveDisabled = document.querySelector('[data-testid=website-save]').disabled;
    document.querySelector('[data-testid=website-owner]').click(); await wait(200);
    const saveEnabled = !document.querySelector('[data-testid=website-save]').disabled;
    document.querySelector('[data-testid=website-save]').click();
    for (let i = 0; i < 40 && document.querySelector('[data-testid=website-dialog]'); i++) await wait(100);
    await wait(300);
    return { searched, rows, hint, name, saveDisabled, saveEnabled, closed: !document.querySelector('[data-testid=website-dialog]'),
      cards: document.querySelectorAll('[data-testid^=website-card-]').length, message: document.querySelector('[data-testid=websites-message]')?.textContent ?? '' };
  })()`)
  expect(ui.searched === 1 && ui.rows === 2, `search or list view wrong: ${JSON.stringify(ui)}`)
  expect(ui.hint === 'Will be saved as https://blog.example.net' && ui.name === 'Blog' && ui.saveDisabled === true && ui.saveEnabled === true, `add dialog not filled in: ${JSON.stringify(ui)}`)
  expect(ui.closed && ui.cards === 3 && /Blog added/.test(ui.message), `adding from the dialog failed: ${JSON.stringify(ui)}`)
  // Picking a project fills in its homepage address.
  const pick = await win.webContents.executeJavaScript(`(async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    document.querySelector('[data-testid=website-add]').click(); await wait(300);
    const sel = document.querySelector('[data-testid=website-project]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(project.id)});
    sel.dispatchEvent(new Event('change', { bubbles: true })); await wait(300);
    const url = document.querySelector('[data-testid=website-url]').value;
    const name = document.querySelector('[data-testid=website-name]').value;
    [...document.querySelectorAll('[data-testid=website-dialog] button')].find(b => b.textContent === 'Cancel').click();
    return { url, name };
  })()`)
  expect(pick.url === 'https://shop.example.org' && pick.name === 'Shop', `project homepage not filled in: ${JSON.stringify(pick)}`)
  await call('auth:logout')

  await prisma.project.delete({ where: { id: project.id } })
  const kept = await prisma.website.findUnique({ where: { url: 'https://shop.example.org' } })
  expect(!!kept && kept.projectId === null, 'deleting a project removed or kept the link to its website')
  await prisma.website.deleteMany({})

  console.log(`SMOKE_WEBSITES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** A DNS stand-in with a healthy set of records (SPF, DMARC, CAA, name servers); the A records can change between calls. */
function goodDnsFake(a: () => string[]): any {
  return {
    resolve4: async () => a(),
    resolve6: async () => [],
    resolveCname: async () => [],
    resolveMx: async () => [],
    resolveNs: async () => ['ns1.example.net', 'ns2.example.net'],
    resolveTxt: async (name: string) => (name.startsWith('_dmarc.') ? [['v=DMARC1; p=reject']] : [['v=spf1 -all']]),
    resolveCaa: async () => [{ critical: 0, issue: 'letsencrypt.org' }]
  }
}

/** Phase 12 step 6: SSL certificate, DNS (with change detection) and domain expiry (RDAP). */
async function smokeTestSslDns(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const sd = await import('./websites/ssl-dns')
  const sc = await import('./websites/site-check')
  const day = 86400000
  const rulesOf = (hits: Array<{ severity: string; rule: string }>): string => hits.map((h) => `${h.severity}:${h.rule}`).sort().join(',')

  // Certificates.
  const cert = (o: Partial<import('./websites/ssl-dns').CertInfo> & { days?: number }): import('./websites/ssl-dns').CertInfo => ({
    authorized: true, authError: null, identityError: null, subject: 'shop.example.com', issuer: 'R11', validFrom: new Date(Date.now() - 30 * day).toISOString(),
    validTo: new Date(Date.now() + (o.days ?? 80) * day + 3600000).toISOString(), altNames: ['shop.example.com'], protocol: 'TLSv1.3', ...o
  })
  const c = (o: Parameters<typeof cert>[0]): string => rulesOf(sd.analyseCert(cert(o), 'shop.example.com').hits)
  expect(c({}) === '' && sd.analyseCert(cert({}), 'x').ssl.valid && sd.analyseCert(cert({ days: 80 }), 'x').ssl.daysLeft === 80, `valid certificate flagged: ${c({})}`)
  expect(c({ authorized: false, authError: 'CERT_HAS_EXPIRED', days: -3 }) === 'CRITICAL:ssl-cert_has_expired', `expired: ${c({ authorized: false, authError: 'CERT_HAS_EXPIRED', days: -3 })}`)
  expect(c({ days: 5 }) === 'HIGH:ssl-expiring' && c({ days: 10 }) === 'MEDIUM:ssl-expiring' && c({ days: 20 }) === 'LOW:ssl-expiring' && c({ days: 25 }) === '', 'expiry levels wrong')
  expect(c({ authorized: false, authError: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) === 'HIGH:ssl-depth_zero_self_signed_cert', 'self-signed wrong')
  expect(c({ authorized: false, authError: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }) === 'MEDIUM:ssl-unable_to_verify_leaf_signature', 'incomplete chain wrong')
  expect(c({ authorized: false, authError: 'ERR_TLS_CERT_ALTNAME_INVALID' }) === 'HIGH:ssl-name-mismatch' && c({ identityError: "Host: x. is not in the cert's altnames" }) === 'HIGH:ssl-name-mismatch', 'name mismatch wrong')
  expect(c({ protocol: 'TLSv1.1' }) === 'HIGH:tls-old' && c({ authorized: false, authError: 'SOMETHING_ELSE' }) === 'HIGH:ssl-invalid', 'old protocol or unknown error wrong')

  // DNS.
  const recs = (o: Partial<Record<import('../shared/websites').DnsRecordType, string[]>>): Record<import('../shared/websites').DnsRecordType, string[]> =>
    ({ A: ['192.0.2.1'], AAAA: [], CNAME: [], MX: [], NS: ['ns1.x.net'], TXT: ['v=spf1 -all'], CAA: ['issue letsencrypt.org'], ...o })
  const d = (r: ReturnType<typeof recs>, dmarc: string | null = 'v=DMARC1; p=reject', prev: any = null): string => rulesOf(sd.analyseDns({ domain: 'example.com', records: r, dmarc }, prev).hits)
  expect(d(recs({})) === '', `healthy DNS flagged: ${d(recs({}))}`)
  expect(d(recs({ A: [] })) === 'HIGH:dns-no-address', 'missing address not found')
  expect(d(recs({ MX: ['10 mx.example.com'], TXT: [], CAA: [] }), null) === 'INFO:caa-missing,LOW:dmarc-missing,LOW:spf-missing', `mail domain without SPF/DMARC: ${d(recs({ MX: ['10 mx.example.com'], TXT: [], CAA: [] }), null)}`)
  expect(d(recs({ TXT: [] }), null) === 'INFO:dmarc-missing,INFO:spf-missing', 'non-mail domain levels wrong')
  expect(d(recs({ TXT: ['v=spf1 +all'] })) === 'HIGH:spf-plus-all' && d(recs({ TXT: ['v=spf1 ?all'] })) === 'LOW:spf-neutral' && d(recs({}), 'v=DMARC1; p=none') === 'INFO:dmarc-none', 'SPF/DMARC rules wrong')
  const prev = sd.analyseDns({ domain: 'example.com', records: recs({}), dmarc: 'v=DMARC1; p=reject' }, null).dns
  const changed = sd.analyseDns({ domain: 'example.com', records: recs({ A: ['203.0.113.9'], TXT: ['v=spf1 -all', 'google-site-verification=abc'] }), dmarc: 'v=DMARC1; p=reject' }, prev)
  expect(rulesOf(changed.hits) === 'LOW:dns-changed-txt,MEDIUM:dns-changed-a' && /added 203\.0\.113\.9; removed 192\.0\.2\.1/.test(changed.hits.find((h) => h.rule === 'dns-changed-a')!.evidence),
    `DNS change detection wrong: ${rulesOf(changed.hits)}`)
  expect(rulesOf(sd.analyseDns({ domain: 'example.com', records: recs({ A: ['203.0.113.9'] }), dmarc: 'v=DMARC1; p=reject' }, { ...prev, error: 'failed' }).hits) === '', 'change reported against a failed lookup')
  expect(sd.registrableDomain('shop.example.co.uk') === 'example.co.uk' && sd.registrableDomain('www.abc.lk') === 'abc.lk' && sd.registrableDomain('a.b.shop.com.lk') === 'shop.com.lk' && sd.registrableDomain('Example.COM.') === 'example.com',
    'registrable domain rule wrong')

  // Domain registration (RDAP).
  const rdap = (days: number | null, status = ['client transfer prohibited']): any => ({
    events: [{ eventAction: 'registration', eventDate: '2015-01-01T00:00:00Z' }, ...(days === null ? [] : [{ eventAction: 'expiration', eventDate: new Date(Date.now() + days * day + 3600000).toISOString() }])],
    status, entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar Ltd']]] }]
  })
  const r = (days: number | null, status?: string[]): string => rulesOf(sd.analyseRdap('example.com', rdap(days, status)).hits)
  expect(r(200) === '' && sd.analyseRdap('example.com', rdap(200)).domain.registrar === 'Example Registrar Ltd' && sd.analyseRdap('example.com', rdap(200)).domain.daysLeft === 200, 'healthy domain wrong')
  expect(r(45) === 'LOW:domain-expiring' && r(20) === 'MEDIUM:domain-expiring' && r(10) === 'HIGH:domain-expiring' && r(-2) === 'CRITICAL:domain-expired', 'domain expiry levels wrong')
  expect(r(200, ['active']) === 'LOW:domain-unlocked' && r(200, ['redemption period']).startsWith('CRITICAL:domain-redemption'), 'lock or redemption wrong')
  expect(sd.analyseRdap('example.com', rdap(null)).domain.note !== null && r(null) === '', 'missing expiry date not explained')

  // Local registry stand-ins: IANA list + an RDAP server for ".test".
  let rdapCalls = 0
  let shopExpiry = 20
  const rdapServer = http.createServer((req, res) => {
    rdapCalls++
    res.setHeader('content-type', 'application/rdap+json')
    if (req.url === '/dns.json') return res.end(JSON.stringify({ services: [[['test'], [`http://127.0.0.1:${(rdapServer.address() as { port: number }).port}/rdap/`]]] }))
    if (req.url === '/rdap/domain/shop.test') return res.end(JSON.stringify(rdap(shopExpiry, ['active'])))
    if (req.url === '/rdap/domain/ok.test') return res.end(JSON.stringify(rdap(300)))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((ok) => rdapServer.listen(0, '127.0.0.1', () => ok()))
  const rdapPort = (rdapServer.address() as { port: number }).port
  let aRecords = ['192.0.2.1']
  let tlsDays = 10
  sd.setNetworkTestFakes({
    tls: async (host) => cert({ days: tlsDays, subject: host, altNames: [host] }),
    dns: goodDnsFake(() => aRecords),
    rdapBootstrap: `http://127.0.0.1:${rdapPort}/dns.json`
  })
  const ok = await sd.checkDomain('www.ok.test')
  expect(ok.domain.available && ok.domain.domain === 'ok.test' && ok.domain.daysLeft === 300 && ok.hits.length === 0, `RDAP lookup wrong: ${JSON.stringify(ok.domain)}`)
  const before = rdapCalls
  await sd.checkDomain('ok.test')
  expect(rdapCalls === before, 'RDAP answer not cached')
  const missing = await sd.checkDomain('missing.test')
  expect(!missing.domain.available && /not found/.test(missing.domain.note ?? ''), 'unknown domain not explained')
  const noRdap = await sd.checkDomain('site.zz')
  expect(!noRdap.domain.available && /no public RDAP/.test(noRdap.domain.note ?? '') && noRdap.hits.length === 0, 'TLD without RDAP not explained')

  // Through the app: a site with a certificate and domain close to expiry, then a DNS change.
  const shop = http.createServer((_req, res) => {
    res.writeHead(200, { 'strict-transport-security': 'max-age=31536000', 'content-security-policy': "default-src 'self'; frame-ancestors 'self'", 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()' })
    res.end('shop')
  })
  const shopHttp = http.createServer((req, res) => {
    res.writeHead(301, { location: `https://shop.test${req.url}` })
    res.end()
  })
  await Promise.all([shop, shopHttp].map((s) => new Promise<void>((ok2) => s.listen(0, '127.0.0.1', () => ok2()))))
  const portOf = (s: import('node:http').Server): number => (s.address() as { port: number }).port
  sc.setSiteCheckTestRoutes({ 'https://shop.test': `http://127.0.0.1:${portOf(shop)}`, 'http://shop.test': `http://127.0.0.1:${portOf(shopHttp)}` })
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const site = await prisma.website.create({ data: { name: 'Shop', url: 'https://shop.test', domain: 'shop.test', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const first = (await call('websites:check', { id: site.id })).data
  const s1 = first?.website?.lastCheck?.site
  expect(first?.ok && rulesOf(first.findings) === 'LOW:domain-unlocked,MEDIUM:domain-expiring,MEDIUM:ssl-expiring', `first check findings: ${first?.ok ? rulesOf(first.findings) : JSON.stringify(first)}`)
  expect(s1?.ssl?.valid && s1.ssl.daysLeft === 10 && s1.ssl.protocol === 'TLSv1.3' && s1.domain?.registrar === 'Example Registrar Ltd' && s1.domain.daysLeft === 20 && s1.dns?.records.A.join() === '192.0.2.1' && s1.dns.changes.length === 0,
    `first check details: ${JSON.stringify({ ssl: s1?.ssl, domain: s1?.domain, dns: s1?.dns })}`)
  aRecords = ['203.0.113.50']
  const second = (await call('websites:check', { id: site.id })).data
  const changeHit = second?.findings?.find((f: any) => f.rule === 'dns-changed-a')
  expect(second?.ok && changeHit?.severity === 'MEDIUM' && changeHit.isNew && second.website.lastCheck.newCount === 1 && second.website.lastCheck.site.dns.changes[0].type === 'A',
    `DNS change not detected: ${JSON.stringify(second?.website?.lastCheck?.site?.dns?.changes)} ${second?.ok ? rulesOf(second.findings) : ''}`)
  // Renewed certificate and domain, DNS settled: those findings are fixed.
  tlsDays = 89
  shopExpiry = 380
  sd.setNetworkTestFakes({ tls: async (host) => cert({ days: tlsDays, subject: host, altNames: [host] }), dns: goodDnsFake(() => aRecords), rdapBootstrap: `http://127.0.0.1:${rdapPort}/dns.json` })
  const third = (await call('websites:check', { id: site.id })).data
  expect(third?.ok && rulesOf(third.findings) === 'LOW:domain-unlocked' && third.website.lastCheck.resolvedCount === 3 && third.website.lastCheck.site.ssl.daysLeft === 89,
    `after renewal: ${third?.ok ? rulesOf(third.findings) : JSON.stringify(third)} resolved=${third?.website?.lastCheck?.resolvedCount}`)

  // UI: card expiry line, tile and the three detail sections. Show the second check (with the DNS change) by checking again with a new address.
  aRecords = ['203.0.113.77']
  tlsDays = 10
  shopExpiry = 20
  sd.setNetworkTestFakes({ tls: async (host) => cert({ days: tlsDays, subject: host, altNames: [host] }), dns: goodDnsFake(() => aRecords), rdapBootstrap: `http://127.0.0.1:${rdapPort}/dns.json` })
  await call('websites:check', { id: site.id })
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.ssl && shown.dns); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      const card = document.querySelector('[data-testid="website-card-shop.test"]');
      const expiry = card?.querySelector('[data-testid=website-expiry]')?.textContent ?? '';
      if (card && !document.querySelector('[data-testid=website-details]')) card.querySelector('[data-testid=website-details-open]')?.click();
      const q = (id) => document.querySelector('[data-testid=' + id + ']')?.textContent ?? '';
      return { expiry, tile: q('website-tile-expiring'), ssl: q('website-ssl'), domain: q('website-domain'), dns: q('website-dns'), changes: q('website-dns-changes') };
    })()`)
  }
  expect(/SSL: 10 days left/.test(shown?.expiry) && /Domain: 20 days left/.test(shown.expiry) && /^1/.test(shown.tile), `card expiry or tile wrong: ${JSON.stringify(shown)}`)
  expect(/Valid/.test(shown?.ssl) && /TLSv1\.3/.test(shown.ssl) && /Example Registrar Ltd/.test(shown.domain) && /Off or unknown/.test(shown.domain) && /203\.0\.113\.77/.test(shown.dns) && /A/.test(shown.changes),
    `details sections wrong: ${JSON.stringify(shown)}`)
  await screenshot(win, 'website-ssl-dns')
  await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-testid=website-details] button')].find(b => b.textContent === 'Close')?.click()`)
  await call('auth:logout')

  sc.setSiteCheckTestRoutes(null)
  sd.setNetworkTestFakes(null)
  for (const s of [shop, shopHttp, rdapServer]) await new Promise<void>((done) => { s.closeAllConnections(); s.close(() => done()) })
  await prisma.website.deleteMany({})
  console.log(`SMOKE_SSLDNS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 4 step 5: code problems with suggested fixes – preview, approve, apply with backup, undo. */
async function smokeTestCodeFixes(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { createHash } = await import('node:crypto')
  const prisma = (await import('./database/client')).getPrisma()
  const { paths } = await import('./core/paths')
  const base = join(tmpdir(), `ddcc-fix-${process.pid}`)
  const root = join(base, 'fixme')
  const f = (rel: string): string => join(root, ...rel.split('/'))
  const put = (rel: string, content: string): void => {
    fs.mkdirSync(join(f(rel), '..'), { recursive: true })
    fs.writeFileSync(f(rel), content)
  }
  const get = (rel: string): string => fs.readFileSync(f(rel), 'utf8')
  const apiPkg = JSON.stringify({ name: 'fix-api', scripts: { start: 'node server.js', dev: 'nodemon --watch src index.js' }, dependencies: { express: '5.0.0', dotenv: '16.0.0', pg: '8.0.0' }, devDependencies: { dotenv: '16.4.0', nodemon: '3.0.0' } }, null, 2) + '\n'
  put('api/package.json', apiPkg)
  put('api/index.js', 'console.log(1)\n')
  put('api/.env', 'PORT=4000\n')
  put('api/node_modules/express/package.json', '{"name":"express"}')
  const schema = 'generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "postgresql"\n  url      = "postgresql://shop:Sup3r-S3cret-pw@localhost:5432/shop"\n}\n'
  put('api/prisma/schema.prisma', schema)
  put('web/package.json', JSON.stringify({ name: 'fix-web', scripts: { dev: 'vite --port 5190', build: 'vite build' }, dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }, null, 2) + '\n')
  put('web/src/App.tsx', 'export function App() {\n<<<<<<< HEAD\n  return <h1>Hello</h1>\n=======\n  return <h1>Hi</h1>\n>>>>>>> feature\n}\n')
  put('web/app.json', '{ "name": "web", }\n')
  put('.gitignore', 'dist/\n')
  fs.mkdirSync(f('.git'), { recursive: true })
  const snapshot = (): string => {
    const h = createHash('sha256')
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = join(d, e.name)
        if (e.isDirectory()) walk(full)
        else h.update(full).update(fs.readFileSync(full))
      }
    }
    walk(root)
    return h.digest('hex')
  }

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Fix Me' })).data
  const projectId = added?.id as string
  const apps = await prisma.appUnit.findMany({ where: { projectId } })
  const api = apps.find((a) => a.name === 'fix-api')
  const web = apps.find((a) => a.name === 'fix-web')
  expect(added?.ok && !!api && !!web, `project not added: ${JSON.stringify(added)} ${apps.map((a) => a.name)}`)
  await prisma.appUnit.update({ where: { id: api!.id }, data: { port: 5190 } })

  const before = snapshot()
  const check = async (): Promise<any> => (await call('projects:codeCheck', { projectId })).data
  let v = await check()
  const find = (c: string, app?: string): any => v?.problems?.find((x: any) => x.check === c && (!app || x.appName === app))
  expect(snapshot() === before, 'checking changed files')
  const checks = (v?.problems ?? []).map((x: any) => x.check).sort().join()
  expect(checks === 'dependency-twice,gitignore,json-syntax,merge-conflict,missing-script-file,no-lockfile,no-lockfile,port-clash,prisma-url-in-code', `problems wrong: ${checks}`)
  expect(find('merge-conflict')?.file === 'src/App.tsx' && find('merge-conflict').line === 2 && find('merge-conflict').severity === 'error' && !find('merge-conflict').fix, `merge conflict wrong: ${JSON.stringify(find('merge-conflict'))}`)
  expect(find('json-syntax')?.file === 'app.json' && find('json-syntax').line === 1, `json problem wrong: ${JSON.stringify(find('json-syntax'))}`)
  expect(/server\.js/.test(find('missing-script-file')?.detail ?? '') && !v.problems.some((x: any) => x.check === 'missing-script-file' && /index\.js/.test(x.detail)), 'missing script file wrong')
  const pz = find('prisma-url-in-code')
  expect(pz?.severity === 'error' && pz.line === 7 && pz.fix?.hunks?.[0]?.lines.some((l: any) => l.kind === '+' && /env\("DATABASE_URL"\)/.test(l.text)) && pz.fix.hunks[0].lines.some((l: any) => l.kind === '-' && /Sup3r/.test(l.text)), `prisma problem wrong: ${JSON.stringify(pz)}`)
  const gi = find('gitignore')
  expect(gi?.severity === 'warning' && gi.fix?.file === '../.gitignore' && /\.env/.test(gi.detail) && /node_modules/.test(gi.detail) && !gi.fix.creates, `gitignore problem wrong: ${JSON.stringify(gi)}`)
  expect(find('port-clash')?.appName === 'fix-web' || find('port-clash')?.appName === 'fix-api', 'port clash not found')

  // Who may do what.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect((await call('projects:codeCheck', { projectId })).data === null && !(await call('projects:applyFix', { projectId, fixId: pz?.fix?.id, beforeSha: pz?.fix?.beforeSha, afterSha: pz?.fix?.afterSha, confirm: true })).ok && !(await call('projects:undoFix', { id: 'x' })).ok,
    "a user reached another person's code fixes")
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const apply = async (fix: any, change: Record<string, unknown> = {}): Promise<any> => (await call('projects:applyFix', { projectId, fixId: fix?.id, beforeSha: fix?.beforeSha, afterSha: fix?.afterSha, confirm: true, ...change })).data
  expect((await apply(pz?.fix, { confirm: false }))?.ok === false && (await apply(pz?.fix, { afterSha: 'f'.repeat(64) }))?.ok === false && get('api/prisma/schema.prisma') === schema, 'fix applied without approval or with another change')
  const a1 = await apply(pz?.fix)
  const row = await prisma.codeFix.findFirst({ where: { projectId, check: 'prisma-url-in-code' } })
  expect(a1?.ok && /url      = env\("DATABASE_URL"\)/.test(get('api/prisma/schema.prisma')) && !get('api/prisma/schema.prisma').includes('Sup3r') && !!row?.backupPath && fs.readFileSync(row.backupPath, 'utf8') === schema &&
    (await prisma.auditLog.count({ where: { action: 'project.fixApplied', targetId: projectId } })) === 1, `prisma fix not applied right: ${JSON.stringify(a1)}`)
  expect(!fs.readdirSync(f('api/prisma')).some((n) => n.endsWith('.tmp')), 'temporary file left behind')
  expect((await apply(pz?.fix))?.ok === false, 'the same fix applied twice')

  // The file changed after the preview: refused, then applied after checking again.
  v = await check()
  const dep = find('dependency-twice')
  put('api/package.json', apiPkg.replace('"dev":', '"lint": "eslint .",\n    "dev":'))
  expect(/changed since the preview/.test((await apply(dep?.fix))?.error ?? ''), 'fix applied to a file changed after the preview')
  v = await check()
  const a2 = await apply(find('dependency-twice')?.fix)
  const pkg = JSON.parse(get('api/package.json'))
  expect(a2?.ok && pkg.dependencies.dotenv === '16.0.0' && !('dotenv' in pkg.devDependencies) && pkg.devDependencies.nodemon === '3.0.0' && pkg.scripts.lint === 'eslint .' && get('api/package.json').endsWith('}\n') && get('api/package.json').includes('\n  "name"'),
    `dependency fix wrong: ${get('api/package.json')}`)
  const a3 = await apply(find('gitignore')?.fix)
  expect(a3?.ok && /^dist\/\n\n# Added by DDCC.*\n\.env\n\.env\.\*\n!\.env\.example\nnode_modules\/\n$/.test(get('.gitignore')), `gitignore fix wrong: ${JSON.stringify(get('.gitignore'))}`)
  v = await check()
  expect(!find('gitignore') && !find('prisma-url-in-code') && !find('dependency-twice') && v.applied.length === 3 && v.applied.every((x: any) => x.canUndo), `problems not gone after fixes: ${JSON.stringify(v?.problems?.map((x: any) => x.check))}`)

  // Undo: restores the old version; refused once the file was edited after the fix.
  const prismaFix = v.applied.find((x: any) => /DATABASE_URL/.test(x.summary))
  expect((await call('projects:undoFix', { id: prismaFix?.id })).data?.ok && get('api/prisma/schema.prisma') === schema && (await prisma.auditLog.count({ where: { action: 'project.fixUndone', targetId: projectId } })) === 1, 'undo did not restore the file')
  expect((await call('projects:undoFix', { id: prismaFix?.id })).data?.ok === false, 'undone twice')
  fs.appendFileSync(f('.gitignore'), 'coverage/\n')
  const giFix = (await check()).applied.find((x: any) => /gitignore/.test(x.summary))
  const u2 = (await call('projects:undoFix', { id: giFix?.id })).data
  expect(giFix?.canUndo === false && u2?.ok === false && /changed after the fix/.test(u2.error) && get('.gitignore').includes('coverage/'), `undo over later edits allowed: ${JSON.stringify(u2)}`)

  // A fix that creates a file: undo moves it out of the project (kept in backups), never deletes it.
  fs.rmSync(f('.gitignore'))
  v = await check()
  const created = find('gitignore')
  expect(created?.fix?.creates && created.fix.hunks[0]?.lines.every((l: any) => l.kind === '+'), `create fix wrong: ${JSON.stringify(created?.fix)}`)
  expect((await apply(created?.fix))?.ok && fs.existsSync(f('.gitignore')), 'create fix not applied')
  const createdRow = (await check()).applied[0]
  expect((await call('projects:undoFix', { id: createdRow?.id })).data?.ok && !fs.existsSync(f('.gitignore')) && fs.existsSync(join(paths.root, 'fix-backups', `undo-${createdRow?.id}`, '.gitignore')), 'undo of a created file wrong')

  // UI: Code problems in the Details window, with the change shown before applying.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.diff; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-fix-me]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const sec = document.querySelector('[data-testid=code-section]');
      if (!sec) return null;
      if (!sec.querySelector('[data-testid=code-summary]')) { const b = sec.querySelector('[data-testid=code-check]'); if (b && !b.disabled) b.click(); return { step: 'check' }; }
      const diff = sec.querySelector('[data-testid=code-diff]');
      if (!diff) { [...sec.querySelectorAll('[data-testid=code-problem]')].find(p => /schema.prisma/.test(p.textContent))?.querySelector('[data-testid=code-fix-preview]')?.click(); return { step: 'open' }; }
      return { diff: diff.textContent, problems: sec.querySelectorAll('[data-testid=code-problem]').length, applied: sec.querySelectorAll('[data-testid=code-applied-item]').length, apply: !!sec.querySelector('[data-testid=code-fix-apply]') };
    })()`)
  }
  expect(/\+ {3}url {6}= env\("DATABASE_URL"\)/.test(ui?.diff ?? '') && ui.problems >= 6 && ui.applied === 4 && ui.apply, `code UI wrong: ${JSON.stringify(ui).slice(0, 400)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=code-diff]')?.scrollIntoView({ block: 'center' })`)
  await screenshot(win, 'project-code')
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_CODE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 1: backups of DDCC's own data (encrypted, checked, safety backup before updates). */
async function smokeTestBackup(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const { paths } = await import('./core/paths')
  const bk = await import('./backup/ddcc-backup')
  const bf = await import('./backup/backup-file')
  const pm = await import('./database/postgres-manager')
  const { migrationsDir } = await import('./database/migrator')
  const folder = join(tmpdir(), `ddcc-backups-${process.pid}`)
  fs.rmSync(folder, { recursive: true, force: true })
  const PW = 'Backup-Passw0rd-2026'

  // Who may do what.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:view')).ok && !(await call('backups:run')).ok && !(await call('backups:settings', { folder, mode: 'windows' })).ok, 'a user reached backups')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Settings are checked before anything is saved.
  expect((await call('backups:run')).data?.ok === false, 'backup ran without a folder')
  const set = async (req: Record<string, unknown>): Promise<any> => (await call('backups:settings', req)).data
  expect(/outside DDCC/.test((await set({ folder: join(paths.root, 'bk'), mode: 'windows' }))?.error ?? ''), 'backup folder inside DDCC data accepted')
  expect(/at least 12/.test((await set({ folder, mode: 'password', password: 'short', confirmPassword: 'short' }))?.error ?? ''), 'short backup password accepted')
  expect(/not the same/.test((await set({ folder, mode: 'password', password: PW, confirmPassword: PW + 'x' }))?.error ?? ''), 'different passwords accepted')
  expect((await set({ folder, mode: 'password', password: PW, confirmPassword: PW }))?.ok === true, 'backup settings not saved')
  const pwFile = fs.readFileSync(join(paths.config, 'backup-password.bin'))
  expect(!pwFile.includes(Buffer.from(PW)), 'backup password stored readable')

  // Make one: complete, encrypted, checked.
  const r = (await call('backups:run')).data
  expect(r?.ok && fs.existsSync(r.path) && r.rows > 0, `backup not made: ${JSON.stringify(r)}`)
  const files = fs.readdirSync(folder)
  expect(files.length === 1 && files[0].endsWith('.ddccbak'), `backup folder content wrong: ${files}`)
  const path = join(folder, files[0] ?? 'x')
  const raw = fs.readFileSync(path)
  expect(!raw.includes(Buffer.from('Test Owner')) && !raw.includes(Buffer.from('payment')), 'backup content readable without the password')
  const rec = await prisma.dataBackup.findFirst({ where: { path } })
  expect(!!rec?.ok && rec.verifyOk === true && rec.sha256 === (await bf.fileSha256(path)) && (await prisma.auditLog.count({ where: { action: 'backup.made', targetId: rec.id } })) === 1, 'backup history or audit wrong')
  const h = bf.readHeader(path)
  const key = h ? await bf.keyFor(h.header, { password: PW }) : null
  const users: any[] = []
  const tables: string[] = []
  let cur = ''
  const end = key ? await bf.readRecords(path, key, (x) => {
    if (x['t'] === 'table') tables.push((cur = String(x['name'])))
    else if (x['t'] === 'row' && cur === 'User') users.push(x['d'])
  }) : null
  expect(h?.header.encryption.mode === 'password' && h.header.reason === 'manual' && h.header.migrations.length > 10 && h.header.schemaVersion === h.header.migrations.at(-1), `backup header wrong: ${JSON.stringify(h?.header).slice(0, 300)}`)
  expect(users.length === (await prisma.user.count()) && users.some((u) => u.username === 'owner' && typeof u.passwordHash === 'string') && end?.tables['User'] === users.length, `users in backup wrong: ${users.length}`)
  expect(tables.includes('AuditLog') && tables.includes('Payment') && tables.includes('Setting') && !tables.includes('Session') && !tables.includes('_ddcc_migrations'), `tables in backup wrong: ${tables}`)

  // Wrong password, changed or cut-off files are recognised.
  expect(!(await bk.verifyFile(path, { password: 'Wrong-Password-123' })).ok && /password does not open/.test(((await bk.verifyFile(path, { password: 'Wrong-Password-123' })) as any).error), 'wrong password not reported')
  const tmp = join(tmpdir(), `ddcc-bk-tamper-${process.pid}.ddccbak`)
  const body = Buffer.from(raw)
  body[body.length - 40] ^= 1
  fs.writeFileSync(tmp, body)
  const t1 = await bk.verifyFile(tmp, { password: PW })
  fs.writeFileSync(tmp, Buffer.from(raw.toString('latin1').replace(`"computer":"`, `"computer":"X`), 'latin1'))
  const t2 = await bk.verifyFile(tmp, { password: PW })
  fs.writeFileSync(tmp, raw.subarray(0, raw.length - 500))
  const t3 = await bk.verifyFile(tmp, { password: PW })
  fs.rmSync(tmp, { force: true })
  expect(!t1.ok && /changed or damaged/.test((t1 as any).error) && !t2.ok && !t3.ok, `damaged backups not found: ${JSON.stringify([t1, t2, t3].map((x: any) => x.error))}`)
  const v = (await call('backups:verify', { name: files[0], folder: 'backups' })).data
  expect(v?.ok && v.rows === r?.rows && !(await call('backups:verify', { name: '..\\x.ddccbak', folder: 'backups' })).data?.ok, `check through the app wrong: ${JSON.stringify(v)}`)

  // Safety backup before a database update, on a separate test database: made first; when it fails, nothing is updated.
  const probeDb = `ddcc_backup_probe_${process.pid}`
  const admin = new (await import('pg')).default.Client(pm.connectionConfig('postgres'))
  await admin.connect()
  const baseDir = join(tmpdir(), `ddcc-mig-${process.pid}`)
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${probeDb}`)
    await admin.query(`CREATE DATABASE ${probeDb}`)
    const cfg = pm.connectionConfig(probeDb)
    const names = fs.readdirSync(migrationsDir()).filter((n) => fs.existsSync(join(migrationsDir(), n, 'migration.sql'))).sort()
    fs.rmSync(baseDir, { recursive: true, force: true })
    for (const n of names.slice(0, -1)) fs.cpSync(join(migrationsDir(), n), join(baseDir, n), { recursive: true })
    const first = await pm.migrateWithSafetyBackup(cfg, baseDir)
    expect(first.safetyBackup === null && first.applied.length === names.length - 1, 'a new empty database got a safety backup')
    // Updates waiting but no backup possible: the update must not run.
    fs.cpSync(join(migrationsDir(), names.at(-1)!), join(baseDir, names.at(-1)!), { recursive: true })
    const sf = bk.safetyFolder()
    const moved = fs.existsSync(sf) ? `${sf}-moved-${process.pid}` : null
    if (moved) fs.renameSync(sf, moved)
    fs.mkdirSync(join(sf, '..'), { recursive: true })
    fs.writeFileSync(sf, 'not a folder')
    let refused = ''
    try {
      await pm.migrateWithSafetyBackup(cfg, baseDir)
    } catch (err) {
      refused = (err as Error).message
    }
    fs.rmSync(sf, { force: true })
    if (moved) fs.renameSync(moved, sf)
    const c = new (await import('pg')).default.Client(cfg)
    await c.connect()
    const appliedCount = async (): Promise<number> => Number((await c.query('SELECT count(*)::int AS n FROM "_ddcc_migrations"')).rows[0].n)
    expect(/did not update its database because the safety backup/.test(refused) && (await appliedCount()) === names.length - 1, `update ran without a safety backup: ${refused}`)
    const second = await pm.migrateWithSafetyBackup(cfg, baseDir)
    expect(!!second.safetyBackup && second.applied.length === 1 && (await appliedCount()) === names.length, `safety backup or update wrong: ${JSON.stringify(second)}`)
    await c.end()
    const sv = second.safetyBackup ? await bk.verifyFile(second.safetyBackup, {}) : null
    expect(!!sv?.ok && sv.header.reason === 'before-update' && sv.header.encryption.mode === 'windows' && sv.header.migrations.length === names.length - 1, `safety backup not readable: ${JSON.stringify(sv)?.slice(0, 300)}`)
    await bk.recordSafetyBackups()
    expect((await prisma.dataBackup.count({ where: { reason: 'before-update', path: second.safetyBackup ?? '' } })) === 1 && (await prisma.auditLog.count({ where: { action: 'backup.beforeUpdate' } })) >= 1, 'safety backup not in the history')
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS ${probeDb} WITH (FORCE)`).catch(() => undefined)
    await admin.end()
    fs.rmSync(baseDir, { recursive: true, force: true })
  }

  // UI: the Backups tab lists the files and checks one.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.msg; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const p = document.querySelector('[data-testid=backups-panel]');
      if (!p) return null;
      const rows = p.querySelectorAll('[data-testid=backups-file]');
      const m = p.querySelector('[data-testid=backups-msg]');
      if (!m) { const b = rows[rows.length - 1]?.querySelector('[data-testid=backups-verify]'); if (b && !b.disabled) b.click(); return { step: 'verify' }; }
      if (/Making|^$/.test(m.textContent)) return { step: 'wait' };
      return { msg: m.textContent, rows: rows.length, folder: p.querySelector('[data-testid=backups-folder]')?.textContent, mode: p.querySelector('[data-testid=backups-mode]')?.textContent };
    })()`)
  }
  expect(/complete and readable/.test(ui?.msg ?? '') && ui.rows >= 2 && ui.folder === folder && /Backup password/.test(ui.mode), `backups UI wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'backups')
  await call('auth:logout')
  fs.rmSync(folder, { recursive: true, force: true })
  console.log(`SMOKE_BACKUP ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 2: backups of project databases (DDCC's own reader), restored to prove they are complete. */
async function smokeTestProjectBackup(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const pgm = (await import('pg')).default
  const prisma = (await import('./database/client')).getPrisma()
  const bk = await import('./backup/ddcc-backup')
  const bf = await import('./backup/backup-file')
  const pm = await import('./database/postgres-manager')
  const folder = join(tmpdir(), `ddcc-dbbackups-${process.pid}`)
  fs.rmSync(folder, { recursive: true, force: true })
  const PW = 'Backup-Passw0rd-2026'

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:settings', { folder, mode: 'password', password: PW, confirmPassword: PW })).data?.ok === true, 'backup settings not saved')
  const created = (await call('dbs:create', { label: 'Backup shop', name: 'pbk_shop', projectId: null })).data
  expect(created?.ok === true, `project database not created: ${JSON.stringify(created)}`)
  const dbId = created?.id as string

  // A database with the things real projects use.
  const src = new pgm.Client(pm.connectionConfig('pbk_shop'))
  await src.connect()
  await src.query(`
    CREATE SCHEMA billing;
    CREATE TYPE "Role" AS ENUM ('USER', 'ADMIN', 'it''s');
    CREATE SEQUENCE order_no START 1000 INCREMENT 5;
    CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW."updatedAt" := now(); RETURN NEW; END $$;
    CREATE TABLE "User" (id serial PRIMARY KEY, email text NOT NULL UNIQUE, role "Role" NOT NULL DEFAULT 'USER', name text, meta jsonb, avatar bytea,
      balance numeric(30,10), score float8, tags text[], "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "updatedAt" timestamptz, CHECK (balance >= -1000));
    CREATE TABLE billing."Order" (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, no int DEFAULT nextval('order_no'), "userId" int REFERENCES "User"(id) ON DELETE CASCADE, total numeric);
    CREATE INDEX user_admin_email ON "User" (lower(email)) WHERE role = 'ADMIN';
    CREATE VIEW big_orders AS SELECT o.*, u.email FROM billing."Order" o JOIN "User" u ON u.id = o."userId" WHERE o.total > 100;
    CREATE TRIGGER user_touch BEFORE UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION touch();
    INSERT INTO "User" (email, role, name, meta, avatar, balance, score, tags) VALUES
      ('a@x.com', 'ADMIN', E'Marker-Ann-7731 "Q" \\\\ ✓ 漢字', '{"big":12345678901234567890,"z":null}', '\\xDEADBEEF', 12345678901234567890.0123456789, 'NaN', '{a,"b c",NULL}'),
      ('b@x.com', 'it''s', NULL, 'null', '\\x', -5, '-Infinity', '{}');
    INSERT INTO billing."Order" ("userId", total) SELECT 1 + (g % 2), g FROM generate_series(1, 2500) g;
    SELECT nextval('order_no');
  `)
  const finger = async (c: any): Promise<string> => {
    const q = async (s: string): Promise<unknown> => (await c.query(s)).rows
    return JSON.stringify([
      await q(`SELECT table_schema, table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity FROM information_schema.columns WHERE table_schema IN ('public','billing') ORDER BY 1,2,ordinal_position`),
      await q(`SELECT conrelid::regclass::text t, conname, pg_get_constraintdef(oid) d FROM pg_constraint WHERE connamespace IN ('public'::regnamespace,'billing'::regnamespace) AND contype <> 'n' ORDER BY 1,2`),
      await q(`SELECT indexdef FROM pg_indexes WHERE schemaname IN ('public','billing') ORDER BY 1`),
      await q(`SELECT relname, pg_get_viewdef(oid) FROM pg_class WHERE relkind = 'v' AND relnamespace = 'public'::regnamespace`),
      await q(`SELECT pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal`),
      await q(`SELECT enumlabel FROM pg_enum ORDER BY enumsortorder`),
      await q(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) FROM "User" x`),
      await q(`SELECT md5(string_agg(x::text, '|' ORDER BY x::text)), count(*) FROM billing."Order" x`),
      await q(`SELECT nextval('order_no') n`),
      await q(`INSERT INTO "User"(email) VALUES ('new@x') RETURNING id`),
      await q(`INSERT INTO billing."Order"(total) VALUES (1) RETURNING id`)
    ])
  }

  // Who may do what.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:runProject', { databaseId: dbId })).ok, 'a user backed up a project database')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:runProject', { databaseId: 'nope' })).data?.ok === false, 'unknown database accepted')
  const ext = await prisma.projectDatabase.findFirst({ where: { kind: 'EXTERNAL' } })
  if (ext) expect(/own server only/.test((await call('backups:runProject', { databaseId: ext.id })).data?.error ?? ''), 'external database backed up')

  // Back up: checked, encrypted, everything inside.
  const r = (await call('backups:runProject', { databaseId: dbId })).data
  expect(r?.ok && r.rows === 2502 && fs.existsSync(r.path) && /project-pbk_shop-.*\.ddccbak$/.test(r.path) && !r.notCovered?.length, `project backup wrong: ${JSON.stringify(r)}`)
  const raw = r?.path ? fs.readFileSync(r.path) : Buffer.alloc(0)
  expect(!raw.includes(Buffer.from('Marker-Ann-7731')) && !raw.includes(Buffer.from('a@x.com')), 'project backup readable without the password')
  const h = r?.path ? bf.readHeader(r.path) : null
  expect(h?.header.kind === 'project-db' && h.header.database?.name === 'pbk_shop' && h.header.database.label === 'Backup shop' && /^18/.test(h.header.database.serverVersion), `project backup header wrong: ${JSON.stringify(h?.header.database)}`)
  const rec = await prisma.dataBackup.findFirst({ where: { path: r?.path ?? '' } })
  expect(rec?.kind === 'project-db' && rec.verifyOk === true && (await prisma.auditLog.count({ where: { action: 'backup.projectDb', targetId: dbId } })) === 1, 'project backup history or audit wrong')

  // Restore into an empty database: identical structure, rows, sequence positions.
  const before = await finger(src)
  const admin = new pgm.Client(pm.connectionConfig('postgres'))
  await admin.connect()
  await admin.query('DROP DATABASE IF EXISTS pbk_restored')
  await admin.query('CREATE DATABASE pbk_restored')
  let restored: any = null
  try {
    restored = await bk.restoreProjectBackupInto(r.path, { password: PW }, 'pbk_restored')
  } catch (err) {
    restored = { error: (err as Error).message }
  }
  const dst = new pgm.Client(pm.connectionConfig('pbk_restored'))
  await dst.connect()
  const after = await finger(dst)
  // `before` advanced the sequences once; compare the restore with the state at backup time by running finger on src again
  expect(restored?.tables === 2 && restored.rows === 2502, `restore wrong: ${JSON.stringify(restored)}`)
  const srcAgain = before
  expect(after === srcAgain, `restored database differs:\n${after.slice(0, 500)}\n${srcAgain.slice(0, 500)}`)
  const ann = (await dst.query(`SELECT name, meta, meta IS NULL AS sqlnull, encode(avatar, 'hex') AS av, balance::text, score::text FROM "User" ORDER BY email`)).rows
  expect(ann[0]?.name?.startsWith('Marker-Ann-7731') && ann[0].av === 'deadbeef' && ann[0].balance === '12345678901234567890.0123456789' && ann[0].score === 'NaN' && ann[1]?.meta === null && ann[1].sqlnull === false, `restored values wrong: ${JSON.stringify(ann)}`)
  let refused = ''
  try {
    await bk.restoreProjectBackupInto(r.path, { password: PW }, 'pbk_restored')
  } catch (err) {
    refused = (err as Error).message
  }
  expect(/not empty/.test(refused), `restore into a used database not refused: ${refused}`)
  await dst.end()
  await admin.query('DROP DATABASE IF EXISTS pbk_restored WITH (FORCE)').catch(() => undefined)
  await admin.end()

  // What DDCC cannot rebuild is named, never silently left out.
  await src.query(`ALTER TABLE "User" ENABLE ROW LEVEL SECURITY; CREATE POLICY own ON "User" USING (true)`)
  const r2 = (await call('backups:runProject', { databaseId: dbId })).data
  expect(r2?.ok && r2.notCovered?.some((x: string) => /row-level security/.test(x)), `missing policies not reported: ${JSON.stringify(r2)}`)
  await src.end()

  // UI: Backups tab lists the database with its last backup and what was not included.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.row; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const row = document.querySelector('[data-testid=backups-project-row][data-db=pbk_shop]');
      if (!row) return null;
      return { row: row.textContent, files: [...document.querySelectorAll('[data-testid=backups-file-what]')].map(x => x.textContent), button: !!row.querySelector('[data-testid=backups-project-run]') };
    })()`)
  }
  expect(/Backup shop/.test(ui?.row ?? '') && /Not included: 1 row-level security policies/.test(ui.row) && ui.button && ui.files.filter((x: string) => x === 'Database pbk_shop').length === 2, `project backups UI wrong: ${JSON.stringify(ui)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=backups-projects]')?.scrollIntoView({ block: 'center' })`)
  await screenshot(win, 'backups-projects')
  await call('auth:logout')
  fs.rmSync(folder, { recursive: true, force: true })
  console.log(`SMOKE_BACKUPDB ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 3: backups of project files (encrypted, checked, restorable into a new folder only). */
async function smokeTestFileBackup(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { randomBytes } = await import('node:crypto')
  const prisma = (await import('./database/client')).getPrisma()
  const bk = await import('./backup/ddcc-backup')
  const base = join(tmpdir(), `ddcc-filebk-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'filebk-shop')
  const folder = join(base, 'backups')
  const put = (rel: string, c: string | Buffer): void => {
    fs.mkdirSync(join(root, rel, '..'), { recursive: true })
    fs.writeFileSync(join(root, rel), c)
  }
  put('package.json', JSON.stringify({ name: 'filebk-shop', scripts: { dev: 'vite' } }))
  put('.env', 'DATABASE_URL=postgres://u:Marker-Pw-8812@localhost/x\n')
  put('src/main.ts', 'console.log("hi")\n')
  put('assets/logo.bin', randomBytes(2 * 1024 * 1024 + 3))
  put('.git/HEAD', 'ref: refs/heads/main\n')
  put('node_modules/vite/index.js', 'x')
  put('dist/app.js', 'x')
  const PW = 'Backup-Passw0rd-2026'

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Filebk Shop' })).data
  const projectId = added?.id as string
  expect(added?.ok === true, `project not added: ${JSON.stringify(added)}`)

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:runFiles', { projectId })).ok, 'a user backed up project files')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:runFiles', { projectId: 'nope' })).data?.ok === false, 'unknown project accepted')

  // A backup folder inside the project is refused (it would back itself up).
  fs.mkdirSync(join(root, 'bk'), { recursive: true })
  expect((await call('backups:settings', { folder: join(root, 'bk'), mode: 'password', password: PW, confirmPassword: PW })).data?.ok === true, 'settings not saved')
  expect(/inside this project/.test((await call('backups:runFiles', { projectId })).data?.error ?? ''), 'backup folder inside the project accepted')
  fs.rmSync(join(root, 'bk'), { recursive: true, force: true })
  expect((await call('backups:settings', { folder, mode: 'password' })).data?.ok === true, 'settings (keeping the password) not saved')

  const before = new Map(['package.json', '.env', 'src/main.ts', 'assets/logo.bin', '.git/HEAD'].map((f) => [f, fs.readFileSync(join(root, f))]))
  const r = (await call('backups:runFiles', { projectId })).data
  expect(r?.ok && r.files === 5 && r.bytes === [...before.values()].reduce((a, b) => a + b.length, 0) && /files-.*\.ddccbak$/.test(r.path) && r.skippedDirs?.includes('node_modules') && r.skippedDirs?.includes('dist') && !r.unreadable?.length,
    `files backup wrong: ${JSON.stringify(r)}`)
  const raw = r?.path ? fs.readFileSync(r.path) : Buffer.alloc(0)
  expect(raw.length > 0 && !raw.includes(Buffer.from('Marker-Pw-8812')) && !raw.includes(Buffer.from('console.log')), 'files backup readable without the password')
  expect([...before].every(([f, b]) => fs.readFileSync(join(root, f)).equals(b)), 'backing up changed project files')
  const rec = await prisma.dataBackup.findFirst({ where: { path: r?.path ?? '' } })
  expect(rec?.kind === 'project-files' && rec.verifyOk === true && (await prisma.auditLog.count({ where: { action: 'backup.projectFiles', targetId: projectId } })) === 1, 'files backup history or audit wrong')

  // Restore into a new folder: the same files with the same contents; never over existing files.
  const target = join(base, 'restored')
  let restored: any = null
  try {
    restored = await bk.restoreProjectFilesInto(r.path, { password: PW }, target)
  } catch (err) {
    restored = { error: (err as Error).message }
  }
  expect(restored?.files === 5 && [...before].every(([f, b]) => fs.existsSync(join(target, f)) && fs.readFileSync(join(target, f)).equals(b)) && !fs.existsSync(join(target, 'node_modules')), `files restore wrong: ${JSON.stringify(restored)}`)
  let refused = ''
  try {
    await bk.restoreProjectFilesInto(r.path, { password: PW }, target)
  } catch (err) {
    refused = (err as Error).message
  }
  expect(/never restores files over existing/.test(refused), `restore over existing files not refused: ${refused}`)

  // Check through the app; a changed byte is found.
  const name = r?.path ? r.path.split(/[\\/]/).pop() : ''
  expect((await call('backups:verify', { name, folder: 'backups' })).data?.ok === true, 'files backup check failed')
  const copy = join(folder, `tampered-${name}`)
  const bad = Buffer.from(raw)
  bad[Math.floor(bad.length / 2)] ^= 1
  fs.writeFileSync(copy, bad)
  const v = (await call('backups:verify', { name: `tampered-${name}`, folder: 'backups' })).data
  expect(v?.ok === false && /changed or damaged/.test(v.error), `tampered files backup not found: ${JSON.stringify(v)}`)
  fs.rmSync(copy, { force: true })

  // UI: Project files section lists the project with its last backup.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.row; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const row = document.querySelector('[data-testid=backups-files-row][data-project="Filebk Shop"]');
      if (!row) return null;
      return { row: row.textContent, button: !!row.querySelector('[data-testid=backups-files-run]:not([disabled])'), what: [...document.querySelectorAll('[data-testid=backups-file-what]')].map(x => x.textContent) };
    })()`)
  }
  expect(/5 files/.test(ui?.row ?? '') && ui.button && ui.what.includes('Files of Filebk Shop'), `files backup UI wrong: ${JSON.stringify(ui)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=backups-files-section]')?.scrollIntoView({ block: 'center' })`)
  await screenshot(win, 'backups-files')
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_BACKUPFILES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 4a: restoring project databases (safety backup, old one kept) and project files (new folder only). */
async function smokeTestRestore(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const pgm = (await import('pg')).default
  const prisma = (await import('./database/client')).getPrisma()
  const bk = await import('./backup/ddcc-backup')
  const bf = await import('./backup/backup-file')
  const pm = await import('./database/postgres-manager')
  const base = join(tmpdir(), `ddcc-restore-${process.pid}`)
  rmTemp(fs, base)
  const folder = join(base, 'backups')
  const PW = 'Backup-Passw0rd-2026'
  const PW2 = 'Another-Passw0rd-2027'
  const q = async (db: string, sql: string): Promise<any[]> => {
    const c = new pgm.Client(pm.connectionConfig(db))
    await c.connect()
    try {
      return (await c.query(sql)).rows
    } finally {
      await c.end()
    }
  }

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:settings', { folder, mode: 'password', password: PW, confirmPassword: PW })).data?.ok === true, 'settings not saved')
  const created = (await call('dbs:create', { label: 'Restore shop', name: 'rst_shop', projectId: null })).data
  const dbId = created?.id as string
  await q('rst_shop', `CREATE TYPE "Status" AS ENUM ('NEW', 'PAID');
    CREATE TABLE "Order" (id serial PRIMARY KEY, status "Status" NOT NULL DEFAULT 'NEW', total numeric(12,2), note text);
    CREATE VIEW paid AS SELECT * FROM "Order" WHERE status = 'PAID';
    INSERT INTO "Order" (status, total, note) SELECT CASE WHEN g % 3 = 0 THEN 'PAID'::"Status" ELSE 'NEW' END, g * 1.5, 'order ' || g FROM generate_series(1, 300) g;`)
  const b1 = (await call('backups:runProject', { databaseId: dbId })).data
  const fileName = b1?.path ? b1.path.split(/[\\/]/).pop() : ''
  expect(b1?.ok && b1.rows === 300, `backup for restore not made: ${JSON.stringify(b1)}`)
  // Something goes wrong after the backup.
  await q('rst_shop', `DELETE FROM "Order" WHERE id > 10; CREATE TABLE junk (x int); INSERT INTO junk VALUES (1);`)

  // Who may do what.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:inspect', { name: fileName, folder: 'backups' })).ok && !(await call('backups:restore', { name: fileName, folder: 'backups', target: { kind: 'replace', databaseId: dbId, confirmName: 'rst_shop' } })).ok, 'a user reached restore')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Inspect: fully checked, with what it holds.
  const info = (await call('backups:inspect', { name: fileName, folder: 'backups' })).data
  expect(info?.ok && info.kind === 'project-db' && info.rows === 300 && info.tables === 1 && info.database?.name === 'rst_shop' && info.database.existsHere && info.sameComputer, `inspect wrong: ${JSON.stringify(info)}`)
  expect((await call('backups:inspect', { name: '..\\x.ddccbak', folder: 'backups' })).data?.ok === false, 'inspect accepted a path')

  // Replace: refused without the exact name; then a safety backup, the old database kept, the backup's contents back.
  const restore = async (target: unknown, password?: string): Promise<any> => (await call('backups:restore', { name: fileName, folder: 'backups', password, target })).data
  const wrong = await restore({ kind: 'replace', databaseId: dbId, confirmName: 'rst_sho' })
  expect(wrong?.ok === false && /Type the database name/.test(wrong.error) && Number((await q('rst_shop', 'SELECT count(*)::int n FROM "Order"'))[0].n) === 10, 'replace without the exact name ran')
  const holder = new pgm.Client(pm.connectionConfig('rst_shop'))
  await holder.connect()
  holder.on('error', () => undefined)
  const r1 = await restore({ kind: 'replace', databaseId: dbId, confirmName: 'rst_shop' })
  await holder.end().catch(() => undefined)
  expect(r1?.ok && r1.rows === 300 && /^rst_shop_before_\d{8}\d{6}$/.test(r1.keptAs ?? '') && !!r1.safetyBackup && fs.existsSync(r1.safetyBackup), `replace restore wrong: ${JSON.stringify(r1)}`)
  const now = await q('rst_shop', `SELECT (SELECT count(*)::int FROM "Order") n, (SELECT count(*)::int FROM paid) p, to_regclass('junk') IS NULL nojunk, (SELECT string_agg(DISTINCT tableowner, ',') FROM pg_tables WHERE schemaname = 'public') owner`)
  expect(now[0]?.n === 300 && now[0].p === 100 && now[0].nojunk && now[0].owner === 'rst_shop_user', `restored contents wrong: ${JSON.stringify(now)}`)
  const ins = await q('rst_shop', `INSERT INTO "Order" (total) VALUES (1) RETURNING id`)
  expect(ins[0]?.id === 301, `sequence not continued after restore: ${JSON.stringify(ins)}`)
  if (r1?.keptAs) {
    const old = await q(r1.keptAs, `SELECT (SELECT count(*)::int FROM "Order") n, to_regclass('junk') IS NOT NULL junk, has_database_privilege('rst_shop_user', current_database(), 'CONNECT') canconnect`)
    expect(old[0]?.n === 10 && old[0].junk && old[0].canconnect === false, `previous database not kept as it was: ${JSON.stringify(old)}`)
  }
  const sh = r1?.safetyBackup ? bf.readHeader(r1.safetyBackup) : null
  expect(sh?.header.kind === 'project-db' && sh.header.reason === 'before-restore' && sh.header.encryption.mode === 'windows', 'safety backup before restore wrong')
  expect((await call('dbs:test', { id: dbId })).data?.ok === true, 'project login does not work after restore')

  // Into a new database (own login); a taken name is refused.
  const r2 = await restore({ kind: 'newDatabase', name: 'rst_copy', label: 'Restore copy' })
  const copy = await q('rst_copy', `SELECT (SELECT count(*)::int FROM "Order") n, (SELECT string_agg(DISTINCT tableowner, ',') FROM pg_tables WHERE schemaname = 'public') owner`).catch(() => [])
  expect(r2?.ok && copy[0]?.n === 300 && copy[0].owner === 'rst_copy_user', `restore into a new database wrong: ${JSON.stringify(r2)} ${JSON.stringify(copy)}`)
  expect((await restore({ kind: 'newDatabase', name: 'rst_copy', label: 'Again' }))?.ok === false, 'taken database name accepted')

  // A backup made with an earlier password asks for it.
  expect((await call('backups:settings', { folder, mode: 'password', password: PW2, confirmPassword: PW2 })).data?.ok === true, 'password change not saved')
  const locked = (await call('backups:inspect', { name: fileName, folder: 'backups' })).data
  const opened = (await call('backups:inspect', { name: fileName, folder: 'backups', password: PW })).data
  expect(locked?.ok === false && locked.needsPassword && opened?.ok === true, `old-password backup handling wrong: ${JSON.stringify([locked, opened])}`)
  const r3 = await restore({ kind: 'newDatabase', name: 'rst_copy2', label: 'Restore copy 2' }, PW)
  expect(r3?.ok && r3.rows === 300, `restore with the earlier password failed: ${JSON.stringify(r3)}`)

  // Files: only into a new or empty folder.
  const proj = join(base, 'rst-files')
  fs.mkdirSync(join(proj, 'src'), { recursive: true })
  fs.writeFileSync(join(proj, 'package.json'), '{"name":"rst-files"}')
  fs.writeFileSync(join(proj, 'src', 'a.ts'), 'export const a = 1\n')
  const added = (await call('projects:add', { path: proj, name: 'Rst Files' })).data
  const fb = (await call('backups:runFiles', { projectId: added?.id })).data
  const fname = fb?.path ? fb.path.split(/[\\/]/).pop() : ''
  const busyDir = join(base, 'busy')
  fs.mkdirSync(busyDir, { recursive: true })
  fs.writeFileSync(join(busyDir, 'keep.txt'), 'mine')
  const f1 = (await call('backups:restore', { name: fname, folder: 'backups', target: { kind: 'folder', path: busyDir } })).data
  expect(f1?.ok === false && /not empty/.test(f1.error) && fs.readdirSync(busyDir).join() === 'keep.txt', 'files restored into a used folder')
  const out = join(base, 'files-out')
  const f2 = (await call('backups:restore', { name: fname, folder: 'backups', target: { kind: 'folder', path: out } })).data
  expect(f2?.ok && f2.files === 2 && fs.readFileSync(join(out, 'src', 'a.ts'), 'utf8') === 'export const a = 1\n', `files restore wrong: ${JSON.stringify(f2)}`)

  // DDCC's own data needs its own confirmation (step 4b).
  const dd = (await call('backups:run')).data
  const ddName = dd?.path ? dd.path.split(/[\\/]/).pop() : ''
  expect(/Type RESTORE DDCC/.test((await call('backups:restore', { name: ddName, folder: 'backups', target: { kind: 'folder', path: join(base, 'x') } })).data?.error ?? ''), 'DDCC data restore ran without its confirmation')
  // Refusals (wrong name, used folder, taken name) are stopped before anything starts, so they are not failed restores.
  const audits = [await prisma.auditLog.count({ where: { action: 'backup.restored' } }), await prisma.auditLog.count({ where: { action: 'backup.restoreFailed' } })]
  expect(audits[0] === 4 && audits[1] === 0, `restore audit wrong: restored ${audits[0]}, failed ${audits[1]}`)

  // UI: the Restore window shows the checked summary and restores into a new database.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 480 && !ui?.result; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const set = (el, v) => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; s.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const d = document.querySelector('[data-testid=restore-dialog]');
      if (!d) {
        const row = [...document.querySelectorAll('[data-testid=backups-file]')].find(r => r.querySelector('td')?.title === ${JSON.stringify(fileName)});
        row?.querySelector('[data-testid=backups-restore]')?.click();
        return { step: 'open' };
      }
      const pw = d.querySelector('[data-testid=restore-password]');
      if (pw && !d.dataset.pw) { set(pw, ${JSON.stringify(PW)}); d.dataset.pw = '1'; return { step: 'pw' }; }
      if (pw) { d.querySelector('[data-testid=restore-open]')?.click(); return { step: 'opening' }; }
      const sum = d.querySelector('[data-testid=restore-summary]');
      if (!sum) return { step: 'reading' };
      const res = d.querySelector('[data-testid=restore-result]');
      if (res && !/Restoring/.test(res.textContent)) return { result: res.textContent, summary: sum.textContent, replace: !!d.querySelector('[data-testid=restore-mode-replace]') };
      if (res) return { step: 'restoring' };
      const nm = d.querySelector('[data-testid=restore-new-name]');
      if (!nm) { d.querySelector('[data-testid=restore-mode-new]')?.click(); return { step: 'mode' }; }
      if (nm.value !== 'rst_ui') { set(nm, 'rst_ui'); return { step: 'name' }; }
      const go = d.querySelector('[data-testid=restore-go]');
      if (go && !go.disabled) go.click();
      return { step: 'go' };
    })()`)
  }
  expect(/rst_ui/.test(ui?.result ?? '') && /300 rows/.test(ui.result) && /Database rst_shop/.test(ui.summary) && /300 rows/.test(ui.summary) && ui.replace, `restore UI wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'restore')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=restore-close]')?.click()`)
  await call('auth:logout')
  for (const d of ['rst_copy', 'rst_copy2', 'rst_ui']) expect(!!(await q(d, 'SELECT 1').catch(() => null)), `${d} missing`)
  rmTemp(fs, base)
  void bk
  console.log(`SMOKE_RESTORE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 4b: restoring DDCC's own data (safety backup, previous data kept, everyone signed out, interrupted switch undone). */
async function smokeTestRestoreDdcc(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const pgm = (await import('pg')).default
  const client = await import('./database/client')
  const bf = await import('./backup/backup-file')
  const pm = await import('./database/postgres-manager')
  const { migrationNames } = await import('./database/migrator')
  const { paths } = await import('./core/paths')
  const base = join(tmpdir(), `ddcc-restoreddcc-${process.pid}`)
  rmTemp(fs, base)
  const folder = join(base, 'backups')
  const PW = 'Backup-Passw0rd-2026'
  const q = async (db: string, sql: string, params: unknown[] = []): Promise<any[]> => {
    const c = new pgm.Client(pm.connectionConfig(db))
    await c.connect()
    try {
      return (await c.query(sql, params)).rows
    } finally {
      await c.end()
    }
  }
  const seqNow = async (): Promise<bigint> => BigInt((await q('ddcc', `SELECT COALESCE(last_value, 0)::text AS v FROM pg_sequences WHERE sequencename = 'ddcc_sync_seq'`))[0]?.v ?? '0')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:settings', { folder, mode: 'password', password: PW, confirmPassword: PW })).data?.ok === true, 'settings not saved')
  const b = (await call('backups:run')).data
  const name = b?.path ? b.path.split(/[\\/]/).pop() : ''
  expect(b?.ok === true, `DDCC backup not made: ${JSON.stringify(b)}`)
  const counts = async (db: string): Promise<string> => JSON.stringify(await q(db, `SELECT (SELECT count(*) FROM "User") u, (SELECT count(*) FROM "Plan") p, (SELECT count(*) FROM "Payment") pay, (SELECT count(*) FROM "Project") pr, (SELECT count(*) FROM "Website") w`))
  const atBackup = await counts('ddcc')

  // Changes after the backup: a setting, a renamed plan, a sync number used, a bank slip lost.
  await client.getPrisma().setting.upsert({ where: { key: 'smoke.afterBackup' }, create: { key: 'smoke.afterBackup', value: true }, update: { value: true } })
  await q('ddcc', `UPDATE "Plan" SET name = name || ' (changed)' WHERE id = (SELECT id FROM "Plan" ORDER BY "createdAt" LIMIT 1)`)
  const seqBefore = await seqNow()
  const slips: string[] = []
  const walk = (d: string): void => {
    if (!fs.existsSync(d)) return
    for (const e of fs.readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? walk : (p: string) => slips.push(p))(join(d, e.name))
  }
  walk(paths.paymentEvidence)
  const lost = slips[0]
  const lostBytes = lost ? fs.readFileSync(lost) : null
  if (lost) fs.renameSync(lost, join(tmpdir(), `ddcc-lost-slip-${process.pid}`))

  // Who may do what; inspect; confirmation; a backup from a newer version.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:restore', { name, folder: 'backups', target: { kind: 'ddcc', confirm: 'RESTORE DDCC' } })).ok, 'a user restored DDCC data')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const info = (await call('backups:inspect', { name, folder: 'backups' })).data
  expect(info?.ok && info.kind === 'ddcc' && info.ddcc?.admins >= 1 && !info.ddcc.fromNewerVersion && info.ddcc.updatesToApply === 0 && info.ddcc.readable, `DDCC inspect wrong: ${JSON.stringify(info?.ddcc ?? info)}`)
  expect(/Type RESTORE DDCC/.test((await call('backups:restore', { name, folder: 'backups', target: { kind: 'ddcc', confirm: 'restore ddcc' } })).data?.error ?? ''), 'restore ran without the exact confirmation')
  const { key, encryption } = await bf.newKey('password', { password: PW })
  const future = bf.openWriter(join(folder, 'ddcc-backup-future.ddccbak'), { format: 'ddcc-backup', version: 1, kind: 'ddcc', createdAt: new Date().toISOString(), app: '9.9.9', computer: 'X', reason: 'manual', schemaVersion: '29990101000000_future', migrations: [...migrationNames(), '29990101000000_future'], encryption }, key)
  await future.finish({ tables: {}, files: 0 })
  const fi = (await call('backups:inspect', { name: 'ddcc-backup-future.ddccbak', folder: 'backups' })).data
  const fr = (await call('backups:restore', { name: 'ddcc-backup-future.ddccbak', folder: 'backups', target: { kind: 'ddcc', confirm: 'RESTORE DDCC' } })).data
  expect(fi?.ddcc?.fromNewerVersion === true && /newer version/.test(fr?.error ?? ''), `backup from a newer version not refused: ${JSON.stringify([fi?.ddcc, fr])}`)
  expect((await client.getPrisma().setting.findUnique({ where: { key: 'smoke.afterBackup' } }))?.value === true, 'refused restores changed data')

  // Restore.
  const r = (await call('backups:restore', { name, folder: 'backups', target: { kind: 'ddcc', confirm: 'RESTORE DDCC' } })).data
  expect(r?.ok && /^ddcc_before_\d{14}$/.test(r.keptAs ?? '') && !!r.safetyBackup && fs.existsSync(r.safetyBackup) && /signed out/.test(r.message), `DDCC restore wrong: ${JSON.stringify(r)}`)
  expect(!fs.existsSync(pm.restoreMarkerFile()), 'restore marker left behind')
  const after = await counts('ddcc')
  expect(after === atBackup, `restored counts differ: ${after} vs ${atBackup}`)
  const p = client.getPrisma()
  expect(!(await p.setting.findUnique({ where: { key: 'smoke.afterBackup' } })) && !(await p.plan.findFirst({ where: { name: { endsWith: ' (changed)' } } })), 'changes after the backup still there')
  expect((await seqNow()) >= seqBefore, 'sync numbers went back')
  expect((await p.auditLog.count({ where: { action: 'backup.restoredDdcc' } })) === 1 && (await p.dataBackup.count({ where: { reason: 'before-restore', kind: 'ddcc' } })) === 1, 'restore not recorded in the restored data')
  if (r?.keptAs) {
    const old = await q(r.keptAs, `SELECT value FROM "Setting" WHERE key = 'smoke.afterBackup'`)
    expect(old.length === 1, 'previous data not kept')
  }
  if (lost && lostBytes) expect(fs.existsSync(lost) && fs.readFileSync(lost).equals(lostBytes), 'missing bank slip not put back')
  const sh = r?.safetyBackup ? bf.readHeader(r.safetyBackup) : null
  expect(sh?.header.kind === 'ddcc' && sh.header.reason === 'before-restore', 'safety backup before DDCC restore wrong')
  // Everyone signed out; the backup's accounts work.
  const me = (await call('auth:me')).data
  expect(!me, `still signed in after restore: ${JSON.stringify(me)}`)
  const login = (await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })).data
  expect(login?.ok !== false && !!(await call('auth:me')).data, `cannot sign in after restore: ${JSON.stringify(login)}`)

  // A switch interrupted half-way (DDCC stopped) is undone at the next start.
  await client.disconnectPrisma()
  const fake = 'ddcc_before_29991231235959'
  await q('postgres', `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'ddcc' AND pid <> pg_backend_pid()`)
  await q('postgres', `ALTER DATABASE ddcc RENAME TO ${fake}`)
  fs.writeFileSync(pm.restoreMarkerFile(), JSON.stringify({ keptAs: fake, temp: 'ddcc_rsxxxxxx' }))
  const note = await pm.recoverInterruptedRestore()
  const back = await q('postgres', `SELECT datname FROM pg_database WHERE datname IN ('ddcc', '${fake}')`)
  expect(/undone/.test(note ?? '') && back.length === 1 && back[0].datname === 'ddcc' && !fs.existsSync(pm.restoreMarkerFile()) && (await client.getPrisma().user.count()) > 0, `interrupted restore not undone: ${note} ${JSON.stringify(back)}`)

  // UI: the Restore window explains what happens and needs the typed confirmation.
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 480 && !ui?.text; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const d = document.querySelector('[data-testid=restore-dialog]');
      if (!d) { [...document.querySelectorAll('[data-testid=backups-file]')].find(r => r.querySelector('td')?.title === ${JSON.stringify(name)})?.querySelector('[data-testid=backups-restore]')?.click(); return null; }
      const box = d.querySelector('[data-testid=restore-ddcc]');
      if (!box) return null;
      return { text: box.textContent, confirm: !!d.querySelector('[data-testid=restore-ddcc-confirm]'), goDisabled: d.querySelector('[data-testid=restore-go]')?.disabled };
    })()`)
  }
  expect(/Everyone will be signed out/.test(ui?.text ?? '') && ui.confirm && ui.goDisabled === true, `DDCC restore UI wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'restore-ddcc')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=restore-close]')?.click()`)
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_RESTOREDDCC ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 16 step 5: scheduled backups, keep-N, failure alerts, Security-centre check. */
async function smokeTestBackupSchedule(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const bk = await import('./backup/ddcc-backup')
  const fb = await import('./backup/file-backup')
  const base = join(tmpdir(), `ddcc-schedule-${process.pid}`)
  rmTemp(fs, base)
  const folder = join(base, 'backups')
  const PW = 'Backup-Passw0rd-2026'
  const at = (days: number, h: number, m: number): Date => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    d.setHours(h, m, 0, 0)
    return d
  }
  const ddccFiles = (): string[] => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((n) => /^ddcc-backup-.*\.ddccbak$/.test(n)) : [])
  const sec = async (): Promise<any> => (await call('security:report')).data?.checks.find((c: any) => c.key === 'backups')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('backups:settings', { folder, mode: 'password', password: PW, confirmPassword: PW })).data?.ok === true, 'settings not saved')
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('backups:schedule', { frequency: 'daily', hour: 0, projectDbs: false, projectFiles: false, keep: 0 })).ok, 'a user changed the backup schedule')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const save = async (v: Record<string, unknown>): Promise<any> => (await call('backups:schedule', { frequency: 'daily', hour: 0, projectDbs: false, projectFiles: false, keep: 0, ...v })).data
  for (const bad of [{ frequency: 'hourly' }, { hour: 24 }, { hour: 1.5 }, { keep: -1 }, { keep: 366 }]) expect((await save(bad))?.ok === false, `bad schedule accepted: ${JSON.stringify(bad)}`)

  // The schedule logic itself (local time).
  const daily = { frequency: 'daily', hour: 2, projectDbs: false, projectFiles: false, keep: 0 } as const
  const weekly = { ...daily, frequency: 'weekly' } as const
  expect(!bk.isDue(daily, at(0, 2, 5), at(0, 9, 0)) && bk.isDue(daily, at(-1, 23, 0), at(0, 2, 1)) && !bk.isDue(daily, at(-1, 23, 0), at(0, 1, 59)) && bk.isDue(daily, null, at(0, 3, 0)), 'daily due logic wrong')
  expect(!bk.isDue(weekly, at(-6, 2, 0), at(0, 9, 0)) && bk.isDue(weekly, at(-7, 2, 0), at(0, 2, 30)) && !bk.isDue({ ...daily, frequency: 'off' }, null, at(0, 9, 0)), 'weekly/off due logic wrong')
  expect(bk.nextRun(daily, at(0, 2, 5), at(0, 9, 0))?.getTime() === at(1, 2, 0).getTime(), 'next run time wrong')

  // A manual backup (never removed by keep-N).
  const manual = (await call('backups:run')).data
  // First scheduled run, with project databases and project files.
  expect((await save({ projectDbs: true, projectFiles: true }))?.ok === true, 'schedule not saved')
  const dbs = await prisma.projectDatabase.count({ where: { kind: 'LOCAL', host: null } })
  const projects = (await prisma.project.findMany({ include: { apps: { select: { name: true, role: true, path: true } } } })).filter((p) => fb.projectRoots(p.rootPath, p.apps).length).length
  const r1 = await bk.runDueBackups(at(0, 0, 30))
  const alertsNow = (await prisma.notification.findMany({ where: { source: 'backups' } })).map((n) => n.message)
  expect(r1.ran && r1.made === 1 + dbs + projects && r1.failed === 0, `first scheduled run wrong: ${JSON.stringify(r1)} expected ${1 + dbs + projects} ${JSON.stringify(alertsNow)}`)
  expect((await prisma.dataBackup.count({ where: { reason: 'scheduled', ok: true, kind: 'project-db' } })) === dbs && (await prisma.dataBackup.count({ where: { reason: 'scheduled', ok: true, kind: 'project-files' } })) === projects, 'scheduled project backups not recorded')
  expect(!(await bk.runDueBackups(at(0, 0, 40))).ran, 'scheduled backup ran twice in one day')

  // Keep the newest 2 (DDCC data only from here on).
  expect((await save({ keep: 2 }))?.ok === true, 'keep not saved')
  for (const d of [1, 2, 3]) expect((await bk.runDueBackups(at(d, 0, 10))).ran, `day +${d} scheduled backup did not run`)
  const left = ddccFiles()
  const manualName = manual?.path ? manual.path.split(/[\\/]/).pop() : ''
  expect(left.length === 3 && left.includes(manualName), `keep-2 wrong (2 scheduled + 1 manual expected): ${left}`)
  expect((await prisma.auditLog.count({ where: { action: 'backup.pruned' } })) >= 1 && fs.readdirSync(folder).filter((n) => n.startsWith('project-')).length === dbs, 'pruning touched other backups or was not logged')

  // A failed scheduled backup: alert once, Security centre shows a problem, no retry storm.
  const away = join(base, 'moved-away')
  fs.renameSync(folder, away)
  const f1 = await bk.runDueBackups(at(4, 0, 10))
  const f2 = await bk.runDueBackups(at(4, 0, 20))
  const alerts = await prisma.notification.findMany({ where: { source: 'backups', title: 'Backup failed: DDCC data' } })
  // (The test's clock jumps ahead of the real one, so the second call runs again; the alert must still come only once a day.)
  expect(f1.ran && f1.failed === 1 && f2.failed === 1 && alerts.length === 1 && /cannot be found/.test(alerts[0]?.message ?? ''), `failure handling wrong: ${JSON.stringify([f1, f2, alerts.map((a) => a.message)])}`)
  const bad = await sec()
  expect(bad?.status === 'problem' && /failed/.test(bad.detail), `security check after failure wrong: ${JSON.stringify(bad)}`)
  fs.renameSync(away, folder)
  expect((await bk.runDueBackups(at(5, 0, 10))).made === 1, 'scheduled backup after the folder came back failed')
  const good = await sec()
  expect(good?.status === 'ok' && /backup password/.test(good.detail) && /Scheduled daily from 00:00, keeping the newest 2/.test(good.detail), `security check after success wrong: ${JSON.stringify(good)}`)

  // UI: the schedule card shows the schedule and can turn it off.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.done; i++) {
    await new Promise((res) => setTimeout(res, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Backups');
      if (tab && !document.querySelector('[data-testid=backups-panel]')) tab.click();
      const card = document.querySelector('[data-testid=backups-schedule]');
      if (!card) return null;
      const freq = card.querySelector('[data-testid=backups-frequency]');
      const msg = card.querySelector('[data-testid=backups-schedule-msg]');
      if (msg) return { done: true, msg: msg.textContent, next: card.querySelector('[data-testid=backups-next]')?.textContent, keep: card.querySelector('[data-testid=backups-keep]')?.value };
      if (!window.__seen) { window.__seen = { freq: freq.value, keep: card.querySelector('[data-testid=backups-keep]').value, next: card.querySelector('[data-testid=backups-next]').textContent }; }
      if (freq.value !== 'off') { const s = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; s.call(freq, 'off'); freq.dispatchEvent(new Event('change', { bubbles: true })); return { step: 'off' }; }
      const b = card.querySelector('[data-testid=backups-schedule-save]'); if (b && !b.disabled) b.click();
      return { step: 'save' };
    })()`)
  }
  const seen = await win.webContents.executeJavaScript('window.__seen')
  expect(seen?.freq === 'daily' && seen.keep === '2' && /Next:/.test(seen.next) && /saved/.test(ui?.msg ?? '') && /Off/.test(ui.next), `schedule UI wrong: ${JSON.stringify([seen, ui])}`)
  expect((await bk.getSchedule()).frequency === 'off', 'schedule not turned off from the screen')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=backups-schedule]')?.scrollIntoView({ block: 'center' })`)
  await screenshot(win, 'backups-schedule')
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_BACKUPSCHEDULE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 6 step 1: running an app locally – approved start script only, 127.0.0.1, output, stop, crash. */
async function smokeTestRunApp(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const http = await import('node:http')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-runapp-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'run-api')
  fs.mkdirSync(root, { recursive: true })
  const pkg = (start: string): string => JSON.stringify({ name: 'run-api', scripts: { start, crash: 'node crash.js' } }, null, 2)
  fs.writeFileSync(join(root, 'package.json'), pkg('node server.js'))
  fs.writeFileSync(join(root, 'server.js'), "const http = require('http')\nconst port = Number(process.env.PORT)\nhttp.createServer((q, s) => s.end('hello from run-api')).listen(port, process.env.HOST, () => console.log('listening on ' + process.env.HOST + ':' + port + ' postgres://app:s3cret@db/x'))\n")
  fs.writeFileSync(join(root, 'crash.js'), "console.error('about to fail')\nprocess.exit(3)\n")
  const freePort = (): Promise<number> =>
    new Promise((resolve) => {
      const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
  const port = await freePort()
  const get = (): Promise<string | null> =>
    new Promise((resolve) => {
      const r = http.get({ host: '127.0.0.1', port, path: '/', timeout: 3000 }, (res) => {
        let b = ''
        res.on('data', (c) => (b += c))
        res.on('end', () => resolve(b))
      })
      r.on('error', () => resolve(null))
      r.on('timeout', () => r.destroy())
    })
  const status = async (appId: string): Promise<any> => (await call('runner:status', { appIds: [appId] })).data?.[0]
  const waitFor = async (appId: string, want: string[], ms = 60000): Promise<any> => {
    let st: any = null
    for (let i = 0; i < ms / 250; i++) {
      st = await status(appId)
      if (want.includes(st?.status)) return st
      await new Promise((r) => setTimeout(r, 250))
    }
    return st
  }

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Run Test' })).data
  expect(added?.ok && added.apps === 1, `project not added: ${JSON.stringify(added)}`)
  const id = added?.id as string
  let d = (await call('projects:detail', { id })).data
  const a = d?.apps?.[0]
  const edit = (change: Record<string, unknown>): Promise<any> =>
    call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [], ...change }).then((r) => r.data)
  expect((await edit({}))?.ok, 'app edit failed')

  // Not approved yet: refused. Users: refused.
  const r0 = (await call('runner:start', { appId: a.id })).data
  expect(r0?.ok === false && /not approved/.test(r0.error), `unapproved app started: ${JSON.stringify(r0)}`)
  expect((await call('projects:approveCommands', { id: a.id, approve: true })).data?.ok, 'approve failed')
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('runner:start', { appId: a.id })).ok && !(await call('runner:status', {})).ok && !(await call('runner:output', { appId: a.id })).ok, 'a user reached the app runner')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Port already taken by something else: refused.
  const blocker = net.createServer().listen(port, '127.0.0.1')
  await new Promise((r) => blocker.once('listening', r))
  const rb = (await call('runner:start', { appId: a.id })).data
  expect(rb?.ok === false && /already in use/.test(rb.error), `taken port not refused: ${JSON.stringify(rb)}`)
  await new Promise((r) => blocker.close(r))

  // Script changed on disk after approval: refused (no re-read needed).
  fs.writeFileSync(join(root, 'package.json'), pkg('node server.js && curl example.com'))
  const rc = (await call('runner:start', { appId: a.id })).data
  expect(rc?.ok === false && /changed since it was approved/.test(rc.error), `changed script ran: ${JSON.stringify(rc)}`)
  fs.writeFileSync(join(root, 'package.json'), pkg('node server.js'))

  // Start: running on 127.0.0.1, answers, output with the password hidden.
  const rs = (await call('runner:start', { appId: a.id })).data
  expect(rs?.ok === true, `start failed: ${JSON.stringify(rs)}`)
  expect((await call('runner:start', { appId: a.id })).data?.ok === false, 'started twice')
  const st = await waitFor(a.id, ['running', 'crashed'])
  expect(st?.status === 'running' && st.url === `http://127.0.0.1:${port}` && st.exposure === 'local' && st.command === 'npm run start', `not running locally: ${JSON.stringify(st)}`)
  expect((await get()) === 'hello from run-api', 'app does not answer')
  const out = (await call('runner:output', { appId: a.id, after: 0 })).data
  const text = (out?.lines ?? []).join('\n')
  expect(/listening on 127\.0\.0\.1/.test(text) && /postgres:\/\/app:\*\*\*\*@db/.test(text) && !/s3cret/.test(text) && /Ready on http:\/\/127\.0\.0\.1/.test(text), `output wrong: ${text.slice(0, 500)}`)
  const later = (await call('runner:output', { appId: a.id, after: out?.lineCount })).data
  expect(later?.lines.length === 0, 'output after a line number repeated lines')
  expect((await call('runner:open', { appId: a.id })).data?.ok === true, 'open refused')

  // Stop: the whole process tree ends; the port is free.
  const rstop = (await call('runner:stop', { appId: a.id })).data
  const st2 = await status(a.id)
  expect(rstop?.ok && st2?.status === 'stopped' && (await get()) === null, `stop failed: ${JSON.stringify([rstop, st2])}`)
  expect((await call('runner:stop', { appId: a.id })).data?.ok === false, 'stopped a stopped app')

  // A script that fails: "stopped by itself" with its exit code.
  expect((await edit({ startScript: 'crash' }))?.ok && (await call('projects:approveCommands', { id: a.id, approve: true })).data?.ok, 'crash script not approved')
  expect((await call('runner:start', { appId: a.id })).data?.ok, 'crash script did not start')
  const st3 = await waitFor(a.id, ['crashed', 'stopped'])
  const out3 = ((await call('runner:output', { appId: a.id, after: 0 })).data?.lines ?? []).join('\n')
  expect(st3?.status === 'crashed' && st3.exitCode !== 0 && st3.exitCode !== null && /about to fail/.test(out3) && /stopped by itself/.test(out3), `crash not reported: ${JSON.stringify(st3)} ${out3.slice(-300)}`)
  expect((await edit({}))?.ok && (await call('projects:approveCommands', { id: a.id, approve: true })).data?.ok, 'start script not approved again')

  // UI: Run and Stop in the project's Details.
  const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-${slug}]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const b = document.querySelector('[data-testid=project-details] [data-testid=app-run-start]:not([disabled])');
      if (!b) return null;
      b.click();
      return true;
    })()`)
  }
  let shown: any = null
  for (let i = 0; ui && i < 240 && shown?.status !== 'running'; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const s = document.querySelector('[data-testid=project-details] [data-testid=app-run-status]');
      const o = document.querySelector('[data-testid=project-details] [data-testid=app-run-output]');
      const u = document.querySelector('[data-testid=project-details] [data-testid=app-run-url]');
      return s ? { status: s.dataset.status, output: o ? o.textContent : '', url: u ? u.textContent : null } : null;
    })()`)
  }
  expect(shown?.status === 'running' && /listening on/.test(shown.output) && shown.url === `http://127.0.0.1:${port}`, `Run button did not work: ${JSON.stringify(shown).slice(0, 400)}`)
  await screenshot(win, 'app-running')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=app-stop]')?.click()`)
  let stoppedShown = false
  for (let i = 0; i < 120 && !stoppedShown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    stoppedShown = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=app-run-status]')?.dataset.status === 'stopped'`)
  }
  expect(stoppedShown && (await get()) === null, 'Stop button did not work')

  const audits = await Promise.all(['app.started', 'app.stopped', 'app.crashed'].map((action) => prisma.auditLog.count({ where: { action, targetId: a.id } })))
  expect(audits[0] === 3 && audits[1] === 2 && audits[2] === 1, `audit wrong: ${audits.join()}`)
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_RUNAPP ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 6 step 2: installing an app's packages – plan first, confirmation, install scripts off unless approved. */
async function smokeTestInstall(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-install-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'inst-app')
  // The local package lives next to the project, not inside it (inside, it would be found as a second app).
  fs.mkdirSync(join(base, 'dep'), { recursive: true })
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(base, 'dep', 'package.json'), JSON.stringify({ name: 'dep', version: '1.0.0', main: 'index.js' }))
  fs.writeFileSync(join(base, 'dep', 'index.js'), 'module.exports = 42\n')
  const pkg = (extra: Record<string, unknown> = {}, post = 'node mark.js'): string =>
    JSON.stringify({ name: 'inst-app', version: '1.0.0', scripts: { start: 'node keep.js', postinstall: post }, dependencies: { dep: 'file:../dep', ...extra } }, null, 2)
  fs.writeFileSync(join(root, 'package.json'), pkg())
  fs.writeFileSync(join(root, 'mark.js'), "require('fs').writeFileSync('marker.txt', 'ran')\n")
  fs.writeFileSync(join(root, 'keep.js'), "require('dep')\nsetInterval(() => {}, 1000)\n")
  const marker = join(root, 'marker.txt')
  const lockPath = join(root, 'package-lock.json')
  const status = async (appId: string): Promise<any> => (await call('runner:status', { appIds: [appId] })).data?.[0]
  const finished = async (appId: string): Promise<any> => {
    let st: any = null
    for (let i = 0; i < 480; i++) {
      st = await status(appId)
      if (st?.status === 'stopped' || st?.status === 'crashed') return st
      await new Promise((r) => setTimeout(r, 250))
    }
    return st
  }
  const output = async (appId: string): Promise<string> => ((await call('runner:output', { appId, after: 0 })).data?.lines ?? []).join('\n')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Install Test' })).data
  expect(added?.ok && added.apps === 1, `project not added: ${JSON.stringify(added)}`)
  const id = added?.id as string
  const a = (await call('projects:detail', { id })).data?.apps?.[0]
  if (!a) {
    console.log('SMOKE_INSTALL issues')
    return [...failures, `no app to install: ${JSON.stringify(added)}`]
  }
  const install = async (allowScripts: boolean, confirm = true): Promise<any> => (await call('runner:install', { appId: a.id, allowScripts, confirm })).data

  // Users: refused.
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('runner:installPlan', { appId: a.id })).ok && !(await call('runner:install', { appId: a.id, allowScripts: false, confirm: true })).ok, 'a user reached installing')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // The plan: what will run, no lock file yet, the app's own install script shown and not approved.
  const p1 = (await call('runner:installPlan', { appId: a.id })).data
  expect(p1?.ok && p1.manager === 'npm' && p1.lockFile === null && p1.command === 'npm install --no-audit --no-fund --ignore-scripts' && p1.commandWithScripts === 'npm install --no-audit --no-fund' &&
    p1.ownScripts.join() === 'postinstall: node mark.js' && !p1.ownScriptsApproved && p1.managerFound && p1.notes.some((n: string) => /no lock file/.test(n)), `plan wrong: ${JSON.stringify(p1)}`)
  expect((await install(false, false))?.ok === false, 'install ran without confirmation')
  const r1 = await install(true)
  expect(r1?.ok === false && /not approved/.test(r1.error) && !fs.existsSync(join(root, 'node_modules')), `unapproved install scripts allowed: ${JSON.stringify(r1)}`)

  // Without scripts: packages installed, the app's postinstall did not run, a new lock file was created.
  expect((await install(false))?.ok === true, 'install did not start')
  expect((await install(false))?.ok === false, 'two installs at once')
  const s1 = await finished(a.id)
  const o1 = await output(a.id)
  expect(s1?.task === 'install' && s1.status === 'stopped' && s1.exitCode === 0 && fs.existsSync(join(root, 'node_modules', 'dep', 'index.js')) && !fs.existsSync(marker) && fs.existsSync(lockPath) && /Packages of .* installed/.test(o1),
    `install without scripts wrong: ${JSON.stringify(s1)} marker=${fs.existsSync(marker)} ${o1.slice(-400)}`)

  // Approved scripts: npm ci follows the lock file (unchanged), the postinstall runs.
  const ed = await call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port: null, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })
  expect(ed.data?.ok && (await call('projects:approveCommands', { id: a.id, approve: true })).data?.ok, 'approve failed')
  const p2 = (await call('runner:installPlan', { appId: a.id })).data
  expect(p2?.lockFile === 'package-lock.json' && p2.ownScriptsApproved && p2.commandWithScripts === 'npm ci --no-audit --no-fund' && p2.notes.some((n: string) => /removes the current node_modules/.test(n)), `plan with lock wrong: ${JSON.stringify(p2)}`)
  const lockBefore = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : 'none'
  expect((await install(true))?.ok === true, 'install with scripts did not start')
  const s2 = await finished(a.id)
  expect(s2?.status === 'stopped' && s2.exitCode === 0 && fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === 'ran' && fs.existsSync(lockPath) && fs.readFileSync(lockPath, 'utf8') === lockBefore, `install with scripts wrong: ${JSON.stringify(s2)} ${(await output(a.id)).slice(-400)}`)

  // A changed install script on disk is no longer the approved one.
  fs.writeFileSync(join(root, 'package.json'), pkg({}, 'node mark.js && curl example.com'))
  const r3 = await install(true)
  expect(r3?.ok === false && /not approved/.test(r3.error), `changed install script allowed: ${JSON.stringify(r3)}`)
  fs.writeFileSync(join(root, 'package.json'), pkg())

  // A failing install: package.json and lock file out of step.
  fs.writeFileSync(join(root, 'package.json'), pkg({ dep2: 'file:../dep' }))
  expect((await install(false))?.ok === true, 'failing install did not start')
  const s4 = await finished(a.id)
  expect(s4?.status === 'crashed' && s4.exitCode !== 0 && /Install failed/.test(await output(a.id)), `failed install not reported: ${JSON.stringify(s4)}`)
  fs.writeFileSync(join(root, 'package.json'), pkg())

  // While the app runs: no install. pnpm with a pnpmfile: needs scripts allowed.
  expect((await call('runner:start', { appId: a.id })).data?.ok, 'app did not start')
  const r5 = await install(false)
  expect(r5?.ok === false && /Stop the app/.test(r5.error ?? ''), `install while running: ${JSON.stringify(r5)}`)
  expect((await call('runner:stop', { appId: a.id })).data?.ok, 'app did not stop')
  await prisma.appUnit.update({ where: { id: a.id }, data: { packageManager: 'pnpm' } })
  fs.writeFileSync(join(root, '.pnpmfile.cjs'), 'module.exports = {}\n')
  const p6 = (await call('runner:installPlan', { appId: a.id })).data
  const r6 = await install(false)
  expect(p6?.projectCode.length === 1 && /--ignore-pnpmfile/.test(p6.command) && r6?.ok === false && /run code from the project/.test(r6.error), `pnpmfile not caught: ${JSON.stringify([p6, r6])}`)
  await prisma.appUnit.update({ where: { id: a.id }, data: { packageManager: 'npm' } })
  fs.rmSync(join(root, '.pnpmfile.cjs'))

  // UI: Install packages → confirmation with the command → Install → "Packages installed".
  const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-${slug}]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const confirm = document.querySelector('[data-testid=project-details] [data-testid=app-install-confirm]');
      if (confirm) return { command: confirm.querySelector('[data-testid=app-install-command]').textContent, text: confirm.textContent };
      document.querySelector('[data-testid=project-details] [data-testid=app-install]:not([disabled])')?.click();
      return null;
    })()`)
  }
  expect(ui?.command === 'npm ci --no-audit --no-fund --ignore-scripts' && /followed exactly/.test(ui.text) && /postinstall: node mark\.js/.test(ui.text), `install confirmation wrong: ${JSON.stringify(ui).slice(0, 400)}`)
  await screenshot(win, 'app-install-confirm')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=app-install-go]')?.click()`)
  let chip = ''
  for (let i = 0; i < 480 && chip !== 'installed' && chip !== 'install-failed'; i++) {
    await new Promise((r) => setTimeout(r, 250))
    chip = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=app-run-status]')?.dataset.chip ?? ''`)
  }
  expect(chip === 'installed', `UI install ended as ${chip}`)

  const audits = await Promise.all(['app.installStarted', 'app.installed', 'app.installFailed'].map((action) => prisma.auditLog.count({ where: { action, targetId: a.id } })))
  expect(audits[0] === 4 && audits[1] === 3 && audits[2] === 1, `install audit wrong: ${audits.join()}`)
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_INSTALL ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 6 step 3: whole project in order, health checks, restart after a crash. */
async function smokeTestProjectRun(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const http = await import('node:http')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const runner = await import('./runner/app-runner')
  const base = join(tmpdir(), `ddcc-projectrun-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'shop')
  const server = [
    "const http = require('http'), fs = require('fs'), started = Date.now()",
    'http.createServer((q, s) => {',
    "  if (q.url === '/health') { const sick = Date.now() - started < 2000 || fs.existsSync(__dirname + '/sick'); s.statusCode = sick ? 503 : 200; return s.end(sick ? 'no' : 'ok') }",
    "  if (q.url === '/crash') { s.end('bye'); setTimeout(() => process.exit(5), 50); return }",
    "  s.end('hi from ' + process.env.npm_package_name)",
    "}).listen(Number(process.env.PORT), process.env.HOST, () => console.log('listening'))"
  ].join('\n')
  for (const n of ['api', 'web', 'worker', 'extra']) {
    fs.mkdirSync(join(root, n), { recursive: true })
    fs.writeFileSync(join(root, n, 'package.json'), JSON.stringify({ name: `shop-${n}`, version: '1.0.0', scripts: { start: 'node server.js' } }, null, 2))
    fs.writeFileSync(join(root, n, 'server.js'), server)
  }
  const freePort = (): Promise<number> =>
    new Promise((resolve) => {
      const sv = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (sv.address() as { port: number }).port
        sv.close(() => resolve(p))
      })
    })
  const [pApi, pWeb, pExtra] = [await freePort(), await freePort(), await freePort()]
  const get = (port: number, path = '/'): Promise<string | null> =>
    new Promise((resolve) => {
      const r = http.get({ host: '127.0.0.1', port, path, timeout: 3000 }, (res) => {
        let b = ''
        res.on('data', (c) => (b += c))
        res.on('end', () => resolve(b))
      })
      r.on('error', () => resolve(null))
      r.on('timeout', () => r.destroy())
    })
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const projectState = async (id: string, not: string, ms = 150000): Promise<any> => {
    let pr: any = null
    for (let i = 0; i < ms / 300; i++) {
      pr = (await call('runner:projectStatus', { projectId: id })).data
      if (pr && pr.state !== not) return pr
      await sleep(300)
    }
    return pr
  }
  const status = async (appId: string): Promise<any> => (await call('runner:status', { appIds: [appId] })).data?.[0]

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Shop Run' })).data
  expect(added?.ok && added.apps === 4, `project not added: ${JSON.stringify(added)}`)
  const id = added?.id as string
  const apps = (await call('projects:detail', { id })).data?.apps ?? []
  const app = (n: string): any => apps.find((a: any) => a.name === `shop-${n}`)
  const [api, web, worker, extra] = ['api', 'web', 'worker', 'extra'].map(app)
  const edit = (a: any, port: number | null, needs: string[]): Promise<any> =>
    call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs }).then((r) => r.data)
  expect((await edit(api, pApi, []))?.ok && (await edit(web, pWeb, [api.id]))?.ok && (await edit(worker, null, []))?.ok && (await edit(extra, pExtra, [worker.id]))?.ok, 'app edits failed')
  for (const a of [api, web, extra]) await call('projects:approveCommands', { id: a.id, approve: true })

  // Settings: only a path on the app itself; a health path needs a port.
  for (const bad of ['http://evil.example/x', '//evil.example', 'health', '/a b']) expect((await call('runner:settings', { appId: api.id, healthPath: bad, restartOnCrash: false })).data?.ok === false, `bad health path accepted: ${bad}`)
  expect((await call('runner:settings', { appId: worker.id, healthPath: '/health', restartOnCrash: false })).data?.ok === false, 'health path without a port accepted')
  expect((await call('runner:settings', { appId: api.id, healthPath: '/health', restartOnCrash: false })).data?.ok && (await call('runner:settings', { appId: web.id, healthPath: '', restartOnCrash: true })).data?.ok, 'settings not saved')
  const sv = await status(api.id)
  expect(sv?.healthPath === '/health' && !sv.restartOnCrash && (await status(web.id))?.restartOnCrash === true, `settings not shown: ${JSON.stringify(sv)}`)

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('runner:startProject', { projectId: id })).ok && !(await call('runner:settings', { appId: api.id, healthPath: '', restartOnCrash: false })).ok, 'a user reached project start')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Start in order: api (waits for /health, which says 503 for its first 2 s), then web; worker not approved, extra needs worker.
  expect((await call('runner:startProject', { projectId: id })).data?.ok, 'project start refused')
  expect((await call('runner:startProject', { projectId: id })).data?.ok === false, 'project started twice at once')
  const pr = await projectState(id, 'starting')
  const steps = (pr?.steps ?? []).map((x: any) => `${x.name}:${x.state}`).join(',')
  expect(pr?.state === 'started' && steps === 'shop-api:running,shop-web:running,shop-worker:skipped,shop-extra:skipped' && /healthy/.test(pr.steps[0].note) && /not approved/.test(pr.steps[2].note) && /needs shop-worker/.test(pr.steps[3].note) && /2 of 4 running/.test(pr.message),
    `project start wrong: ${JSON.stringify(pr)}`)
  expect((await get(pApi)) === 'hi from shop-api' && (await get(pWeb)) === 'hi from shop-web' && (await get(pExtra)) === null, 'apps do not answer as expected')
  const apiStart = (await status(api.id))?.startedAt
  const webStart = (await status(web.id))?.startedAt
  expect(!!apiStart && !!webStart && apiStart < webStart, 'web started before api')

  // Health checks: three failures in a row → failing; then passing again.
  await runner.runHealthChecks()
  expect((await status(api.id))?.health === 'ok' && (await status(web.id))?.health === 'ok', 'health not ok')
  fs.writeFileSync(join(root, 'api', 'sick'), '1')
  for (let i = 0; i < 3; i++) await runner.runHealthChecks()
  const sick = await status(api.id)
  expect(sick?.health === 'failing' && /answered 503/.test(sick.healthNote) && (await prisma.auditLog.count({ where: { action: 'app.unhealthy', targetId: api.id } })) === 1, `failing health not reported: ${JSON.stringify(sick)}`)
  fs.rmSync(join(root, 'api', 'sick'))
  await runner.runHealthChecks()
  expect((await status(api.id))?.health === 'ok', 'health did not recover')

  // Restart after a crash: up to 3 times, then DDCC gives up.
  const waitUp = async (appId: string, restarts = 0): Promise<any> => {
    let st: any = null
    for (let i = 0; i < 200; i++) {
      st = await status(appId)
      // The restarted run (not the old one that has not noticed its crash yet on a busy computer).
      if (st?.status === 'running' && st.ready && (st.restarts ?? 0) >= restarts) return st
      await sleep(250)
    }
    return st
  }
  for (let n = 1; n <= 3; n++) {
    await get(pWeb, '/crash')
    await sleep(800)
    const st = await waitUp(web.id, n)
    expect(st?.status === 'running' && st.restarts === n && (await get(pWeb)) === 'hi from shop-web', `restart ${n} failed: ${JSON.stringify(st)}`)
  }
  await get(pWeb, '/crash')
  await sleep(2500)
  const gaveUp = await status(web.id)
  const out = ((await call('runner:output', { appId: web.id, after: 0 })).data?.lines ?? []).join('\n')
  expect(gaveUp?.status === 'crashed' && gaveUp.exitCode !== 0 && /Not starting shop-web again/.test(out) && /started again/.test(out) &&
    (await prisma.auditLog.count({ where: { action: 'app.restarted', targetId: web.id } })) === 3 && (await prisma.auditLog.count({ where: { action: 'app.restartGaveUp', targetId: web.id } })) === 1,
    `restart limit wrong: ${JSON.stringify(gaveUp)} ${out.slice(-300)}`)

  // Stop the whole project.
  expect((await call('runner:stopProject', { projectId: id })).data?.ok, 'project stop failed')
  const stopped = (await call('runner:projectStatus', { projectId: id })).data
  expect(stopped?.state === 'stopped' && (await get(pApi)) === null && (await status(api.id))?.status === 'stopped', `project not stopped: ${JSON.stringify(stopped)}`)

  // UI: Start whole project → steps shown → Stop whole project.
  const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
  await win.webContents.reload()
  let clicked: any = null
  for (let i = 0; i < 360 && !clicked; i++) {
    await sleep(250)
    clicked = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-${slug}]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const b = document.querySelector('[data-testid=project-details] [data-testid=project-start]:not([disabled])');
      if (!b) return null;
      b.click();
      return true;
    })()`)
  }
  let ui: any = null
  for (let i = 0; clicked && i < 600 && ui?.state !== 'started' && ui?.state !== 'failed'; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const bar = document.querySelector('[data-testid=project-details] [data-testid=project-run]');
      return bar ? { state: bar.dataset.state, text: bar.textContent, health: document.querySelector('[data-testid=project-details] [data-testid=app-run-settings]') !== null } : null;
    })()`)
  }
  expect(ui?.state === 'started' && /shop-api – Running/.test(ui.text) && /shop-worker – Skipped/.test(ui.text) && ui.health, `project bar wrong: ${JSON.stringify(ui).slice(0, 500)}`)
  await screenshot(win, 'project-run')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=project-stop]')?.click()`)
  let uiStopped = false
  for (let i = 0; i < 160 && !uiStopped; i++) {
    await sleep(250)
    uiStopped = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=project-details] [data-testid=project-run]')?.dataset.state === 'stopped'`)
  }
  expect(uiStopped && (await get(pApi)) === null && (await get(pWeb)) === null, 'Stop whole project button did not work')

  const audits = await Promise.all(['project.startAll', 'project.started', 'project.stopped'].map((action) => prisma.auditLog.count({ where: { action, targetId: id } })))
  expect(audits.join() === '2,2,2', `project audit wrong: ${audits.join()}`)
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_PROJECTRUN ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 6 step 4: "Running apps" – memory and CPU of what DDCC started, Stop all. */
async function smokeTestRunningApps(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-running-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'busy-app')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'busy-app', version: '1.0.0', scripts: { start: 'node server.js' } }))
  // Some CPU work all the time, so the CPU column has something to show.
  fs.writeFileSync(join(root, 'server.js'), "require('http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), process.env.HOST)\nsetInterval(() => { const t = Date.now(); while (Date.now() - t < 40) {} }, 100)\n")
  const port: number = await new Promise((resolve) => {
    const sv = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (sv.address() as { port: number }).port
      sv.close(() => resolve(p))
    })
  })

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('runner:overview')).ok && !(await call('runner:stopAll')).ok, 'a user reached Running apps')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const before = (await call('runner:overview')).data
  expect(before?.totals.running === 0, `apps left running by earlier tests: ${JSON.stringify(before?.totals)}`)

  const added = (await call('projects:add', { path: root, name: 'Busy Test' })).data
  const id = added?.id as string
  const a = (await call('projects:detail', { id })).data?.apps?.[0]
  await call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })
  await call('projects:approveCommands', { id: a.id, approve: true })
  expect((await call('runner:start', { appId: a.id })).data?.ok, 'busy app did not start')
  let row: any = null
  for (let i = 0; i < 120 && row?.status !== 'running'; i++) {
    await sleep(500)
    row = (await call('runner:overview')).data?.rows.find((r: any) => r.appId === a.id)
  }
  expect(row?.status === 'running' && row.projectName === 'Busy Test' && row.appName === 'busy-app' && row.memory > 5 * 1024 * 1024 && row.processes >= 2 && row.uptimeSeconds >= 0 && row.url === `http://127.0.0.1:${port}`,
    `overview row wrong: ${JSON.stringify(row)}`)
  await sleep(5000)
  const o2 = (await call('runner:overview')).data
  const row2 = o2?.rows.find((r: any) => r.appId === a.id)
  expect(row2?.cpu !== null && row2.cpu > 0 && row2.cpu <= 100 && o2.totals.running === 1 && o2.totals.memory >= row2.memory && !o2.sampleError, `CPU not measured: ${JSON.stringify([row2, o2?.totals, o2?.sampleError])}`)

  // UI: the tab shows the row with its use; Stop all asks first, then stops it.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Running apps');
      if (tab && !document.querySelector('[data-testid=running-panel]')) tab.click();
      const r = document.querySelector('[data-testid=running-row-${a.id}]');
      if (!r || r.dataset.status !== 'running') return null;
      return { memory: r.querySelector('[data-testid=running-row-memory]').textContent, count: document.querySelector('[data-testid=running-count]').textContent, text: r.textContent };
    })()`)
  }
  expect(!!ui && /\d/.test(ui.memory) && /Running1/.test(ui.count) && /Busy Test/.test(ui.text), `Running apps tab wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'running-apps')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=running-stopall]')?.click()`)
  await sleep(300)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=running-stopall-yes]')?.click()`)
  let msg = ''
  for (let i = 0; i < 120 && !/Stopped/.test(msg); i++) {
    await sleep(250)
    msg = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=running-msg]')?.textContent ?? ''`)
  }
  const after = (await call('runner:status', { appIds: [a.id] })).data?.[0]
  expect(/Stopped 1 app/.test(msg) && after?.status === 'stopped' && (await prisma.auditLog.count({ where: { action: 'app.stoppedAll' } })) === 1, `Stop all failed: ${msg} ${JSON.stringify(after)}`)
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_RUNNING ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 11 step 1: Resources – CPU, memory, network, drives, databases, programs (read-only). */
async function smokeTestResources(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const os = await import('node:os')
  const mon = await import('./resources/monitor')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('resources:view')).ok, 'a user reached Resources')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const net = await mon.readNetwork()
  expect(!!net && net.rx > 0, `network counters not read: ${JSON.stringify(net)}`)
  await mon.sampleSystem()
  await sleep(1500)
  const p2 = await mon.sampleSystem()
  expect(p2.cpu !== null && p2.cpu >= 0 && p2.cpu <= 100 && p2.memoryUsed > 0 && p2.memoryUsed < os.totalmem() && p2.netIn !== null && p2.netIn >= 0, `reading wrong: ${JSON.stringify(p2)}`)
  await sleep(4500)
  const v = (await call('resources:view')).data
  expect(v?.memoryTotal === os.totalmem() && v.processors === os.cpus().length && v.history.length >= 2, `view wrong: ${JSON.stringify(v && { ...v, history: v.history.length, processes: v.processes.length })}`)
  expect(v?.drives.some((d: any) => d.drive === 'C:' && d.total > 0 && d.free >= 0 && d.free <= d.total) && v.drives.filter((d: any) => d.ddccData).length === 1, `drives wrong: ${JSON.stringify(v?.drives)}`)
  expect(v?.databases.some((d: any) => d.name === 'ddcc' && d.system && d.sizeBytes > 0) && !v.databasesError, `databases wrong: ${JSON.stringify(v?.databases)}`)
  // Projects' own databases show their project.
  expect(v?.databases.some((d: any) => !d.system && d.project), `no database linked to a project: ${JSON.stringify(v?.databases)}`)
  expect(v?.processes.length > 0 && !v.processesError && v.processes.every((p: any) => p.count >= 1 && p.memory >= 0), `processes wrong: ${JSON.stringify(v?.processes?.slice(0, 3))} ${v?.processesError}`)
  // CPU per program needs two different readings (one reading is reused for 4 s).
  await sleep(4500)
  await call('resources:view')
  const v2 = (await call('resources:view')).data
  expect(v2?.processes.some((p: any) => p.cpu !== null), 'process CPU never measured')

  // UI
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Resources');
      if (tab && !document.querySelector('[data-testid=resources-panel]')) tab.click();
      const p = document.querySelector('[data-testid=resources-panel]');
      if (!p || !p.querySelector('[data-testid=chart-cpu] path') || !p.querySelector('[data-testid=res-drive-C]')) return null;
      return { memory: p.querySelector('[data-testid=res-memory]').textContent, cpu: p.querySelector('[data-testid=res-cpu]').textContent, dbs: p.querySelector('[data-testid=res-databases]').textContent, procs: p.querySelectorAll('[data-testid=res-processes] tbody tr').length };
    })()`)
  }
  expect(!!ui && /\d+(\.\d)?%/.test(ui.memory) && /\d+(\.\d)?%/.test(ui.cpu) && /DDCC itself/.test(ui.dbs) && ui.procs > 0, `Resources tab wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'resources')
  await call('auth:logout')
  console.log(`SMOKE_RESOURCES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 11 step 2: resource alerts – CPU/memory high for a while, low disk space, limits. */
async function smokeTestResourceAlerts(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const ra = await import('./resources/resource-alerts')
  const { paths: dataPaths } = await import('./core/paths')
  const prisma = (await import('./database/client')).getPrisma()
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const limits = { cpuPercent: 80, memoryPercent: 85, minutes: 2, diskFreePercent: 10, diskFreeGB: 5 }

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('resources:saveLimits', limits)).ok, 'a user changed alert limits')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  for (const bad of [{ cpuPercent: 101 }, { minutes: 0 }, { diskFreeGB: 1.5 }, { memoryPercent: 'x' }]) expect((await call('resources:saveLimits', { ...limits, ...bad })).data?.ok === false, `bad limits accepted: ${JSON.stringify(bad)}`)
  expect((await call('resources:saveLimits', limits)).data?.ok, 'limits not saved')
  expect(JSON.stringify((await call('resources:view')).data?.limits) === JSON.stringify(limits), 'limits not shown')

  // CPU/memory: readings every 10 s (memory total 1000 bytes in these made-up readings).
  const t0 = Date.parse('2026-12-20T10:00:00Z')
  const pts = (n: number, cpu: (i: number) => number, mem: (i: number) => number, start = 0): any[] =>
    Array.from({ length: n }, (_, i) => ({ at: new Date(t0 + (start + i) * 10000).toISOString(), cpu: cpu(i), memoryUsed: mem(i), netIn: 0, netOut: 0 }))
  ra.resetResourceAlertState()
  expect((await ra.evaluateResources(pts(5, () => 95, () => 500), limits, 1000)).length === 0, 'alert before the whole time was covered')
  const peak = pts(13, (i) => (i === 6 ? 40 : 95), () => 500)
  expect((await ra.evaluateResources(peak, limits, 1000)).length === 0, 'a dip inside the window still alerted')
  const high = pts(13, () => 95, () => 900)
  const r1 = await ra.evaluateResources(high, limits, 1000)
  expect(r1.join() === 'cpu-high,memory-high', `sustained high not alerted: ${r1.join()}`)
  expect((await ra.evaluateResources([...high, ...pts(1, () => 96, () => 900, 13)], limits, 1000)).length === 0, 'alerted twice for one period')
  const r2 = await ra.evaluateResources([...high, ...pts(1, () => 70, () => 820, 13)], limits, 1000)
  expect(r2.join() === 'cpu-normal', `back to normal wrong: ${r2.join()}`)
  const cpuAlerts = await prisma.notification.findMany({ where: { source: 'resources:cpu' }, orderBy: { createdAt: 'asc' } })
  expect(cpuAlerts.length === 2 && cpuAlerts[0]!.level === 'WARNING' && /CPU above 80% for 2 minutes/.test(cpuAlerts[0]!.title) && cpuAlerts[1]!.level === 'INFO', `cpu alerts wrong: ${JSON.stringify(cpuAlerts.map((a) => [a.level, a.title]))}`)
  // Switched off in Security → Alerts: nothing.
  await call('alerts:saveSettings', { rules: { resourceHigh: false } })
  ra.resetResourceAlertState()
  expect((await ra.evaluateResources(pts(13, () => 99, () => 100, 100), limits, 1000)).length === 0, 'alert raised while switched off')
  await call('alerts:saveSettings', { rules: { resourceHigh: true } })

  // Disk: the drive of DDCC's data is watched; with a limit above its free space: one alert a day.
  const drives = await ra.watchedDrives()
  const dataDrive = dataPaths.root.slice(0, 2).toUpperCase()
  expect(drives.includes(dataDrive), `data drive not watched: ${drives.join()}`)
  const d1 = await ra.checkDiskSpace({ ...limits, diskFreeGB: 1000, diskFreePercent: 50 }, '2026-12-20')
  const d2 = await ra.checkDiskSpace({ ...limits, diskFreeGB: 1000, diskFreePercent: 50 }, '2026-12-20')
  const d3 = await ra.checkDiskSpace({ ...limits, diskFreeGB: 1, diskFreePercent: 1 }, '2026-12-21')
  const diskAlert = await prisma.notification.findFirst({ where: { source: `resources:disk:${dataDrive}` } })
  expect(d1.includes(dataDrive) && d2.length === 0 && !d3.includes(dataDrive) && /Low disk space on/.test(diskAlert?.title ?? '') && /its own data/.test(diskAlert?.message ?? ''), `disk alerts wrong: ${JSON.stringify([d1, d2, d3, diskAlert?.title])}`)

  // UI: limits card and watched drives.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Resources');
      if (tab && !document.querySelector('[data-testid=resources-panel]')) tab.click();
      const c = document.querySelector('[data-testid=res-limits]');
      const d = document.querySelector('[data-testid=res-drive-${dataDrive[0]}]');
      if (!c || !d) return null;
      return { cpu: c.querySelector('[data-testid=limit-cpuPercent]').value, minutes: c.querySelector('[data-testid=limit-minutes]').value, drive: d.textContent };
    })()`)
  }
  expect(ui?.cpu === '80' && ui.minutes === '2' && /watched/.test(ui.drive), `limits UI wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'resource-alerts')
  expect((await call('resources:saveLimits', { cpuPercent: 90, memoryPercent: 90, minutes: 5, diskFreePercent: 10, diskFreeGB: 5 })).data?.ok, 'limits not reset')
  ra.resetResourceAlertState()
  await call('auth:logout')
  console.log(`SMOKE_RESALERTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 11 step 3: project storage report – kinds, largest, duplicates, made-again items, export. */
async function smokeTestStorage(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { randomBytes } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const storage = await import('./resources/storage')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-storage-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'store-app')
  const put = (rel: string, data: string | Buffer): void => {
    fs.mkdirSync(dirname(join(root, rel)), { recursive: true })
    fs.writeFileSync(join(root, rel), data)
  }
  const same = randomBytes(100 * 1024)
  put('package.json', JSON.stringify({ name: 'store-app', version: '1.0.0', scripts: { build: 'echo build' } }))
  put('.gitignore', 'node_modules\n/dist\ncoverage/\n# build is NOT ignored\n')
  put('src/a.js', 'export const a = 1\n')
  put('src/big.bin', randomBytes(6 * 1024 * 1024))
  put('src/copy1.dat', same)
  put('src/sub/copy2.dat', same)
  put('src/notdup.dat', randomBytes(100 * 1024))
  put('.env', same)
  put('build/keep.js', 'real source in a folder called build\n')
  put('node_modules/pkg/index.js', 'module.exports = 1\n')
  put('node_modules/.cache/x', 'cache')
  put('dist/bundle.js', 'bundle')
  put('.next/cache/x', 'next cache')
  put('coverage/lcov.info', 'coverage')
  put('.git/HEAD', 'ref: refs/heads/main\n')
  put('npm-debug.log', 'debug')
  put('Thumbs.db', 'thumbs')
  put('=cmd.tmp', 'formula-looking name')
  fs.mkdirSync(join(base, 'outside'), { recursive: true })
  fs.writeFileSync(join(base, 'outside', 'secret.txt'), 'outside the project')
  fs.symlinkSync(join(base, 'outside'), join(root, 'link-out'), 'junction')
  const listAll = (): string[] => {
    const out: string[] = []
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = join(d, e.name)
        if (e.isSymbolicLink()) out.push(`link:${f}`)
        else if (e.isDirectory()) walk(f)
        else out.push(`${f}:${fs.statSync(f).size}:${fs.statSync(f).mtimeMs}`)
      }
    }
    walk(root)
    return out.sort()
  }
  const before = listAll()

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Storage Test' })).data
  const id = added?.id as string
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('storage:scan', { projectId: id })).ok && !(await call('storage:state', { projectId: id })).ok, 'a user reached storage reports')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  expect((await call('storage:export', { projectId: id, format: 'csv' })).data?.error === 'Scan the project first.', 'export before a scan')
  expect((await call('storage:scan', { projectId: id })).data?.ok, 'scan did not start')
  let st: any = null
  for (let i = 0; i < 240 && st?.state !== 'done' && st?.state !== 'failed'; i++) {
    await sleep(250)
    st = (await call('storage:state', { projectId: id })).data
  }
  const r = st?.report
  const k = r?.byKind ?? {}
  expect(st?.state === 'done' && k.dependencies.files === 1 && k.build.files === 2 && k.cache.files === 2 && k.temp.files === 3 && k.git.files === 1 && k.source.files === 9,
    `kinds wrong: ${JSON.stringify(k)} ${st?.error ?? ''}`)
  expect(r?.largest[0]?.relative === join('src', 'big.bin') && r.largest.length === 1, `largest wrong: ${JSON.stringify(r?.largest)}`)
  expect(r?.duplicates.length === 1 && r.duplicates[0].paths.slice().sort().join() === [join('src', 'copy1.dat'), join('src', 'sub', 'copy2.dat')].sort().join() && r.duplicateWaste === 100 * 1024, `duplicates wrong: ${JSON.stringify(r?.duplicates)}`)
  const items = (r?.cleanup ?? []).map((c: any) => c.relative).sort()
  const want = ['.next', '=cmd.tmp', 'Thumbs.db', 'coverage', 'dist', 'node_modules', join('node_modules', '.cache'), 'npm-debug.log'].sort()
  expect(items.join('|') === want.join('|') && r.cleanup.find((c: any) => c.relative === 'node_modules')?.needsReinstall === true && !items.includes('build'), `cleanup list wrong: ${items.join('|')}`)
  expect(r?.skippedLinks >= 1 && !JSON.stringify(r).includes('secret.txt'), 'the link outside the project was followed')
  expect(JSON.stringify(listAll()) === JSON.stringify(before), 'the scan changed files')

  // Export: CSV (formula-safe) and HTML; never into the project folder.
  const out = join(base, 'reports')
  fs.mkdirSync(out, { recursive: true })
  storage.setStorageTestDir(root)
  expect((await call('storage:export', { projectId: id, format: 'html' })).data?.error === 'Save the report outside the project folder.', 'report saved inside the project')
  storage.setStorageTestDir(out)
  const csv = (await call('storage:export', { projectId: id, format: 'csv' })).data
  const html = (await call('storage:export', { projectId: id, format: 'html' })).data
  const csvText = csv?.path ? fs.readFileSync(csv.path, 'utf8') : ''
  const htmlText = html?.path ? fs.readFileSync(html.path, 'utf8') : ''
  expect(csv?.ok && /can be made again/.test(csvText) && csvText.includes("'=cmd.tmp") && !/,=cmd/.test(csvText), `CSV wrong: ${csvText.slice(0, 300)}`)
  expect(html?.ok && /Storage report: Storage Test/.test(htmlText) && /Nothing was removed/.test(htmlText), 'HTML wrong')
  storage.setStorageTestDir(null)
  const audits = await Promise.all(['storage.scanned', 'storage.exported'].map((action) => prisma.auditLog.count({ where: { action, targetId: id } })))
  expect(audits.join() === '1,2', `storage audit wrong: ${audits.join()}`)

  // UI: choose the project, Scan again, the report shows.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Resources');
      if (tab && !document.querySelector('[data-testid=resources-panel]')) tab.click();
      const sel = document.querySelector('[data-testid=storage-project]');
      if (!sel || ![...sel.options].some(o => o.value === ${JSON.stringify(id)})) return null;
      if (sel.value !== ${JSON.stringify(id)}) {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(id)});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return null;
      }
      const rep = document.querySelector('[data-testid=storage-report]');
      if (!rep) return null;
      return { total: document.querySelector('[data-testid=storage-total]').textContent, build: !!document.querySelector('[data-testid=storage-kind-build]'), cleanup: document.querySelectorAll('[data-testid=storage-cleanup] tr').length };
    })()`)
  }
  expect(!!ui && /MB/.test(ui.total) && ui.build && ui.cleanup === 8, `storage UI wrong: ${JSON.stringify(ui)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=storage-scan]')?.click()`)
  await sleep(1500)
  await screenshot(win, 'storage')
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_STORAGE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 11 step 4: safe cleanup – chosen made-again items to the Recycle Bin, after confirmation. */
async function smokeTestCleanup(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const storage = await import('./resources/storage')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-cleanup-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'clean-app')
  const bin = join(base, 'recycle-bin')
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(root, rel)), { recursive: true })
    fs.writeFileSync(join(root, rel), data)
  }
  put('package.json', JSON.stringify({ name: 'clean-app', version: '1.0.0', scripts: { start: 'node server.js' } }))
  put('server.js', 'setInterval(() => {}, 1000)\n')
  put('.gitignore', 'node_modules\ndist\ncoverage\n')
  put('src/a.js', 'export const a = 1\n')
  put('build/keep.js', 'source\n')
  put('node_modules/pkg/index.js', 'module.exports = 1\n')
  put('node_modules/.cache/x', 'cache')
  put('dist/bundle.js', 'bundle')
  put('.next/cache/x', 'next cache')
  put('coverage/lcov.info', 'coverage')
  put('.git/HEAD', 'ref: refs/heads/main\n')
  put('npm-debug.log', 'debug')
  put('Thumbs.db', 'thumbs')
  storage.setCleanupTestBin(bin)
  const P = (rel: string): string => join(root, rel)
  const scanned = async (id: string): Promise<any> => {
    await call('storage:scan', { projectId: id })
    let st: any = null
    for (let i = 0; i < 240 && st?.state !== 'done' && st?.state !== 'failed'; i++) {
      await sleep(200)
      st = (await call('storage:state', { projectId: id })).data
    }
    return st?.report
  }

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Cleanup Test' })).data
  const id = added?.id as string
  const app = (await call('projects:detail', { id })).data?.apps?.[0]
  const clean = async (paths: string[], confirm = true): Promise<any> => (await call('storage:cleanup', { projectId: id, paths, confirm })).data
  expect((await clean([P('dist')]))?.error === 'Scan the project first.', 'cleanup before a scan')
  await scanned(id)

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('storage:cleanup', { projectId: id, paths: [P('dist')], confirm: true })).ok && fs.existsSync(P('dist')), 'a user cleaned up')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Refusals: no confirmation, nothing chosen, not in the report (also via ..), nothing moved.
  expect(/Confirm first/.test((await clean([P('dist')], false))?.error ?? ''), 'cleanup without confirmation')
  expect(/at least one/.test((await clean([]))?.error ?? ''), 'empty cleanup accepted')
  for (const bad of [P('src'), P('src/a.js'), P('dist\\..\\src'), P('build'), root, P('.git')]) expect(/Not in the latest report/.test((await clean([bad]))?.error ?? ''), `not-listed item accepted: ${bad}`)
  expect(fs.existsSync(P('src/a.js')) && fs.existsSync(P('build/keep.js')) && fs.existsSync(P('dist/bundle.js')) && !fs.existsSync(bin), 'something moved during refusals')

  // Packages of a running app: refused. Changed since the scan: refused.
  await call('projects:updateApp', { id: app.id, name: app.name, role: app.role, port: null, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })
  await call('projects:approveCommands', { id: app.id, approve: true })
  expect((await call('runner:start', { appId: app.id })).data?.ok, 'app did not start')
  await sleep(1500)
  const r1 = await clean([P('node_modules')])
  expect(r1?.moved.length === 0 && /running/.test(r1?.failed[0]?.error ?? '') && fs.existsSync(P('node_modules/pkg/index.js')), `running app's packages moved: ${JSON.stringify(r1)}`)
  await call('runner:stop', { appId: app.id })
  put('.gitignore', 'node_modules\ndist\n')
  const r2 = await clean([P('coverage')])
  expect(r2?.moved.length === 0 && /no longer looks like/.test(r2?.failed[0]?.error ?? '') && fs.existsSync(P('coverage/lcov.info')), `changed item moved: ${JSON.stringify(r2)}`)

  // Chosen items: moved to the (test) Recycle Bin; nothing else touched.
  const r3 = await clean([P('dist'), P('.next'), P('npm-debug.log'), P('node_modules/.cache'), P('Thumbs.db')])
  const binned = fs.existsSync(bin) ? fs.readdirSync(bin).map((n) => n.replace(/^\d+-[a-z0-9]+-/, '')).sort() : []
  expect(r3?.ok && r3.moved.length === 5 && r3.bytes > 0 && binned.join() === ['.cache', '.next', 'Thumbs.db', 'dist', 'npm-debug.log'].sort().join(), `cleanup wrong: ${JSON.stringify(r3)} bin=${binned.join()}`)
  expect(!fs.existsSync(P('dist')) && !fs.existsSync(P('.next')) && fs.existsSync(P('src/a.js')) && fs.existsSync(P('build/keep.js')) && fs.existsSync(P('.git/HEAD')) && fs.existsSync(P('node_modules/pkg/index.js')) && fs.existsSync(P('coverage/lcov.info')),
    'cleanup touched other files')
  const left = ((await call('storage:state', { projectId: id })).data?.report?.cleanup ?? []).map((c: any) => c.relative).sort()
  expect(!left.includes('dist') && left.includes('node_modules'), `report not updated: ${left.join()}`)
  expect((await clean([P('dist')]))?.error?.startsWith('Not in the latest report'), 'moved item offered again')
  const audit = await prisma.auditLog.findMany({ where: { action: 'storage.cleaned', targetId: id } })
  expect(audit.length === 3 && audit.some((a: any) => a.details?.moved?.length === 5), `cleanup audit wrong: ${audit.length}`)

  // UI: tick node_modules, confirm (with the reinstall warning), moved.
  const slugId = JSON.stringify(id)
  await win.webContents.reload()
  let step: any = null
  for (let i = 0; i < 400 && step !== 'done'; i++) {
    await sleep(250)
    step = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Resources');
      if (tab && !document.querySelector('[data-testid=resources-panel]')) { tab.click(); return 'tab'; }
      const sel = document.querySelector('[data-testid=storage-project]');
      if (!sel || ![...sel.options].some(o => o.value === ${slugId})) return 'wait';
      if (sel.value !== ${slugId}) {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${slugId});
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return 'select';
      }
      const box = [...document.querySelectorAll('[data-testid=storage-pick]')].find(b => b.dataset.path === 'node_modules');
      if (!box) return 'report';
      if (!box.checked) { box.click(); return 'ticked'; }
      const confirm = document.querySelector('[data-testid=storage-clean-confirm]');
      if (!confirm) { document.querySelector('[data-testid=storage-clean]')?.click(); return 'ask'; }
      if (!/Install packages/.test(confirm.textContent)) return 'no-warning';
      document.querySelector('[data-testid=storage-clean-yes]')?.click();
      return 'done';
    })()`)
  }
  let gone = false
  for (let i = 0; i < 40 && !gone; i++) {
    await sleep(250)
    gone = !fs.existsSync(P('node_modules'))
  }
  expect(step === 'done' && gone && fs.existsSync(P('src/a.js')), `UI cleanup failed at "${step}"`)
  await screenshot(win, 'storage-cleanup')

  // Once, by hand: DDCC_SMOKE_REAL_TRASH=1 sends one tiny file to the real Windows Recycle Bin.
  if (process.env['DDCC_SMOKE_REAL_TRASH'] === '1') {
    storage.setCleanupTestBin(null)
    put('ddcc-real-trash-check.tmp', 'DDCC test: safe to empty from the Recycle Bin')
    await scanned(id)
    const rt = await clean([P('ddcc-real-trash-check.tmp')])
    expect(rt?.ok && rt.moved.length === 1 && !fs.existsSync(P('ddcc-real-trash-check.tmp')), `real Recycle Bin failed: ${JSON.stringify(rt)}`)
    console.log(`SMOKE_REALTRASH ${rt?.ok ? 'ok' : 'issues'}`)
  }
  storage.setCleanupTestBin(null)
  await call('auth:logout')
  // Windows may hold the stopped app's folder for a moment.
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
  console.log(`SMOKE_CLEANUP ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 9 step 1: Git view – branch, changes, history, remotes; repositories whose settings run programs are refused. */
async function smokeTestGitView(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const G = await import('./git/git')
  const { findOnPath } = await import('./core/safe-exec')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = findOnPath('git')
  if (!git) {
    console.log('SMOKE_GITVIEW issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-gitview-${process.pid}`)
  rmTemp(fs, base)
  const repo = join(base, 'git-app')
  const remote = join(base, 'remote.git')
  fs.mkdirSync(repo, { recursive: true })
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=Test Dev', '-c', 'user.email=dev@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', '-c', 'core.hooksPath=NUL', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(repo, rel)), { recursive: true })
    fs.writeFileSync(join(repo, rel), data)
  }
  g(base, 'init', '--bare', remote)
  g(repo, 'init')
  put('package.json', JSON.stringify({ name: 'git-app', version: '1.0.0' }))
  put('a.js', 'export const a = 1\n')
  g(repo, 'add', '-A')
  g(repo, 'commit', '-m', 'First commit')
  g(repo, 'remote', 'add', 'origin', remote)
  g(repo, 'push', '-u', 'origin', 'main')
  put('b.js', 'export const b = 2\n')
  g(repo, 'add', 'b.js')
  g(repo, 'commit', '-m', 'Second: add b')
  g(repo, 'remote', 'set-url', 'origin', 'https://someone:SECRET-TOKEN-123@github.com/acme/git-app.git')
  put('a.js', 'export const a = 42\n')
  put('staged.js', 'staged\n')
  g(repo, 'add', 'staged.js')
  put('new file.txt', 'untracked\n')

  // A repository whose own settings would run a program during "git status".
  const evil = join(base, 'evil-app')
  const marker = join(base, 'EVIL-RAN.txt')
  fs.mkdirSync(evil, { recursive: true })
  g(evil, 'init')
  fs.writeFileSync(join(evil, 'package.json'), JSON.stringify({ name: 'evil-app' }))
  fs.writeFileSync(join(evil, '.gitattributes'), '* filter=evil\n')
  fs.appendFileSync(join(evil, '.git', 'config'), `[filter "evil"]\n\tclean = node -e "require('fs').writeFileSync(${JSON.stringify(marker.replace(/\\/g, '/'))}, 'ran')"\n[core]\n\thooksPath = .husky\n`)

  expect(G.configKeys('[includeIf "gitdir:C:/x/"]\n\tpath = evil.cfg\n[diff "pdf"]\n  textconv = run.exe\n[core]\n  hooksPath = .husky\n').join() === 'includeif.gitdir:C:/x/.path,diff.pdf.textconv,core.hookspath', 'config keys wrong')
  expect(G.cleanRemote('https://u:tok@github.com/a/b.git') === 'https://github.com/a/b.git' && G.cleanRemote('https://github.com/a/b.git') === 'https://github.com/a/b.git', 'remote cleaning wrong')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const id = (await call('projects:add', { path: repo, name: 'Git View' })).data?.id
  const evilId = (await call('projects:add', { path: evil, name: 'Evil Git' })).data?.id
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('git:project', { projectId: id })).ok, 'a user read Git details')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const v = (await call('git:project', { projectId: id })).data
  const r = v?.repos?.[0]
  const ch = (r?.changes ?? []).map((c: any) => `${c.state}:${c.path}:${c.staged}`).sort().join('|')
  expect(v?.gitFound && /git version/.test(v.gitVersion) && v.repos.length === 1 && r.branch === 'main' && r.upstream === 'origin/main' && r.ahead === 1 && r.behind === 0 && r.blocked.length === 0 && !r.error,
    `repo view wrong: ${JSON.stringify(r && { ...r, changes: undefined, commits: r.commits.length })}`)
  expect(ch === ['added:staged.js:true', 'modified:a.js:false', 'untracked:new file.txt:false'].sort().join('|') && r.changesTotal === 3, `changes wrong: ${ch}`)
  expect(r?.commits.map((c: any) => c.subject).join('|') === 'Second: add b|First commit' && r.commits[0].author === 'Test Dev' && /^[0-9a-f]{7,}$/.test(r.commits[0].short), `history wrong: ${JSON.stringify(r?.commits)}`)
  expect(r?.remotes.length === 1 && r.remotes[0].url === 'https://github.com/acme/git-app.git' && !JSON.stringify(v).includes('SECRET-TOKEN-123'), `remote wrong or token shown: ${JSON.stringify(r?.remotes)}`)

  const ev = (await call('git:project', { projectId: evilId })).data?.repos?.[0]
  expect(ev?.blocked.join() === 'filter.evil.clean' && ev.branch === null, `risky repository not refused: ${JSON.stringify(ev)}`)
  await sleep(500)
  expect(!fs.existsSync(marker), 'the repository filter ran')

  // UI: the Git section in Details.
  const prisma = (await import('./database/client')).getPrisma()
  const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-${slug}]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const g = document.querySelector('[data-testid=project-details] [data-testid=git-repo]');
      if (!g || !g.querySelector('[data-testid=git-history]')) return null;
      return { branch: g.querySelector('[data-testid=git-branch]').textContent, sync: g.querySelector('[data-testid=git-sync]')?.textContent, changes: g.querySelector('[data-testid=git-changes-count]').textContent, text: g.textContent };
    })()`)
  }
  expect(/main/.test(ui?.branch ?? '') && /1 to push, 0 to pull/.test(ui?.sync ?? '') && /3 change/.test(ui?.changes ?? '') && /Second: add b/.test(ui?.text ?? '') && !/SECRET/.test(ui?.text ?? ''), `Git UI wrong: ${JSON.stringify(ui)?.slice(0, 400)}`)
  await screenshot(win, 'git-view')
  await call('auth:logout')
  // Git object files are read-only on Windows; clear the flag before removing the test folder.
  const unlock = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, e.name)
      if (e.isDirectory()) unlock(f)
      else fs.chmodSync(f, 0o666)
    }
  }
  try {
    unlock(base)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch (e) {
    console.log(`git view: test folder not removed: ${(e as Error).message}`)
  }
  console.log(`SMOKE_GITVIEW ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 9 step 2: committing chosen files – only those files, hooks never run, warnings before secrets. */
async function smokeTestGitCommit(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { randomBytes } = await import('node:crypto')
  const { findOnPath } = await import('./core/safe-exec')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = findOnPath('git')
  if (!git) {
    console.log('SMOKE_GITCOMMIT issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-gitcommit-${process.pid}`)
  const repo = join(base, 'commit-app')
  const marker = join(base, 'HOOK-RAN.txt')
  fs.mkdirSync(repo, { recursive: true })
  // No personal Git settings during the test: DDCC must ask who is committing.
  const emptyGlobal = join(base, 'empty-gitconfig')
  fs.writeFileSync(emptyGlobal, '')
  const savedEnv = { g: process.env['GIT_CONFIG_GLOBAL'], s: process.env['GIT_CONFIG_NOSYSTEM'] }
  process.env['GIT_CONFIG_GLOBAL'] = emptyGlobal
  process.env['GIT_CONFIG_NOSYSTEM'] = '1'
  const g = (...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=Setup', '-c', 'user.email=setup@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=NUL', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true })
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(repo, rel)), { recursive: true })
    fs.writeFileSync(join(repo, rel), data)
  }
  try {
    g('init')
    put('package.json', JSON.stringify({ name: 'commit-app', version: '1.0.0' }))
    for (const f of ['a.js', 'd.js', 'r1.js', 'x.js', 'staged.js']) put(f, `// ${f}\nexport const v = 1\n`)
    put('.gitignore', 'node_modules\n')
    g('add', '-A')
    g('commit', '-m', 'Start')
    put('a.js', 'export const v = 2\n')
    put('b.js', 'export const b = 1\n')
    fs.rmSync(join(repo, 'd.js'))
    g('mv', 'r1.js', 'r2.js')
    put('x.js', 'export const v = 3\n')
    put('[x].js', 'export const literal = true\n')
    put('staged.js', 'export const staged = 2\n')
    g('add', 'staged.js')
    const secretValue = randomBytes(12).toString('hex')
    put('config.js', `export const settings = { password: "${secretValue}" }\n`)
    put('.env', `DB_PASSWORD=${secretValue}\n`)
    // Hooks of every kind must never run.
    const hook = `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`
    put('.git/hooks/pre-commit', hook)
    put('.git/hooks/commit-msg', hook)
    put('.husky/pre-commit', hook)
    g('config', 'core.hooksPath', '.husky')

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: repo, name: 'Git Commit' })).data?.id
    const head = (): string => g('rev-parse', 'HEAD').trim()
    const commit = async (files: string[], message: string, extra: Record<string, unknown> = {}): Promise<any> => (await call('git:commit', { projectId: id, repo, files, message, ...extra })).data
    const who = { identity: { name: 'Test Committer', email: 'committer@example.invalid' } }

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('git:commit', { projectId: id, repo, files: ['a.js'], message: 'x', ...who })).ok, 'a user committed')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    const v = (await call('git:project', { projectId: id })).data?.repos?.[0]
    const ren = v?.changes.find((c: any) => c.path === 'r2.js')
    expect(v?.identity === null && ren?.state === 'renamed' && ren.from === 'r1.js', `view before commit wrong: ${JSON.stringify(v && { identity: v.identity, ren })}`)

    const start = head()
    expect(!(await commit([], 'msg')).ok, 'commit with no files accepted')
    expect(!(await commit(['a.js'], '   ', who)).ok, 'empty message accepted')
    const noWho = await commit(['a.js'], 'msg')
    expect(!noWho.ok && noWho.needIdentity === true, `missing identity not asked: ${JSON.stringify(noWho)}`)
    expect(!(await commit(['a.js'], 'msg', { identity: { name: 'X', email: 'not-an-email' } })).ok, 'bad email accepted')
    const gone = await commit(['a.js', 'nope.js'], 'msg', who)
    expect(!gone.ok && /nope\.js/.test(gone.error), `unchanged file accepted: ${JSON.stringify(gone)}`)
    const outside = (await call('git:commit', { projectId: id, repo: base, files: ['a.js'], message: 'm', ...who })).data
    expect(!outside.ok, 'a folder outside the project was accepted')
    expect(head() === start, 'a refused commit still committed')

    const ok1 = await commit(['a.js', 'b.js', 'r2.js', 'd.js', '[x].js'], 'Second\n\nBody line', who)
    expect(ok1?.ok && ok1.short.length === 7 && head() !== start, `commit failed: ${JSON.stringify(ok1)}`)
    const names = g('show', '--name-status', '--format=%an|%ae|%s', 'HEAD').trim().split('\n').filter(Boolean)
    const files = names.slice(1).map((l) => l.replace(/\t/g, ' ')).sort().join(',')
    expect(names[0] === 'Test Committer|committer@example.invalid|Second', `author or message wrong: ${names[0]}`)
    expect(files === 'A [x].js,A b.js,D d.js,M a.js,R100 r1.js r2.js', `committed files wrong: ${files}`)
    const left = g('status', '--porcelain').split('\n').map((l) => l.trim()).filter(Boolean).sort().join(',')
    expect(/M\s+staged\.js/.test(left) && /M\s+x\.js/.test(left) && /\?\? config\.js/.test(left) && /\?\? \.env/.test(left), `other work touched: ${left}`)

    const warn = await commit(['config.js', '.env'], 'Add settings', who)
    expect(!warn.ok && warn.warnings?.some((w: any) => w.file === '.env') && warn.warnings?.some((w: any) => w.file === 'config.js' && w.line === 1), `no warnings: ${JSON.stringify(warn)}`)
    expect(!JSON.stringify(warn).includes(secretValue), 'a warning showed the secret')
    const before = head()
    expect(before === ok1?.hash, 'commit happened despite warnings')
    const ok2 = await commit(['config.js'], 'Add settings', { ...who, acceptWarnings: true })
    expect(ok2?.ok && head() !== before, `commit after accepting warnings failed: ${JSON.stringify(ok2)}`)
    expect(!fs.existsSync(marker), 'a Git hook ran')
    const audit = await (await import('./database/client')).getPrisma().auditLog.findMany({ where: { action: 'git.commit', targetId: id } })
    expect(audit.length === 2 && (audit.some((a: any) => a.details?.warningsAccepted === 1)), `audit wrong: ${audit.length}`)

    // UI: tick x.js, write a message, commit (identity entered on screen).
    const prisma = (await import('./database/client')).getPrisma()
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=project-details] [data-testid=git-file][data-path="x.js"]');
      })()`)
    }
    await win.webContents.executeJavaScript(`(() => {
      const set = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      document.querySelector('[data-testid=git-file][data-path="x.js"]').click();
      set(document.querySelector('[data-testid=git-message]'), 'Change x from the screen');
      set(document.querySelector('[data-testid=git-name]'), 'Screen User');
      set(document.querySelector('[data-testid=git-email]'), 'screen@example.invalid');
    })()`)
    await sleep(300)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-commit-button]').click()`)
    let shown = ''
    for (let i = 0; i < 80 && !/Committed/.test(shown); i++) {
      await sleep(250)
      shown = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-commit-message]')?.textContent ?? ''`)
    }
    const last = g('log', '-1', '--format=%an|%s', '--name-only').trim().split('\n').filter(Boolean).join('|')
    expect(/Committed [0-9a-f]{7}/.test(shown) && last === 'Screen User|Change x from the screen|x.js', `UI commit wrong: "${shown}" / ${last}`)
    await screenshot(win, 'git-commit')
    await call('auth:logout')
  } finally {
    if (savedEnv.g === undefined) delete process.env['GIT_CONFIG_GLOBAL']
    else process.env['GIT_CONFIG_GLOBAL'] = savedEnv.g
    if (savedEnv.s === undefined) delete process.env['GIT_CONFIG_NOSYSTEM']
    else process.env['GIT_CONFIG_NOSYSTEM'] = savedEnv.s
    const unlock = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) unlock(f)
        else fs.chmodSync(f, 0o666)
      }
    }
    try {
      unlock(base)
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    } catch (e) {
      console.log(`git commit: test folder not removed: ${(e as Error).message}`)
    }
  }
  console.log(`SMOKE_GITCOMMIT ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Setup assistant step 1: this computer against DDCC's minimum and recommended requirements. */
async function smokeTestComputer(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const C = await import('./system/computer-check')
  const { totalmem } = await import('node:os')

  const good: import('./system/computer-check').ComputerFacts = {
    windowsBuild: 26200, arch: 'x64', memoryGB: 16, logicalCpus: 8, cpuModel: 'Test CPU', dataDrive: 'C:', freeGB: 100, winget: true,
    tools: [{ label: 'Node.js', status: 'ok', version: '24.1.0' }, { label: 'Git', status: 'ok', version: '2.49.0' }]
  }
  const j = (f: Partial<typeof good>): string => C.judgeComputer({ ...good, ...f }).overall
  expect(j({}) === 'ready', 'good computer not ready')
  expect(j({ memoryGB: 6 }) === 'limited' && j({ logicalCpus: 2 }) === 'limited' && j({ freeGB: 12 }) === 'limited' && j({ winget: false }) === 'limited' && j({ windowsBuild: 19041 }) === 'limited', 'below-recommendation not "limited"')
  expect(j({ tools: [{ label: 'Git', status: 'missing', version: null }] }) === 'setup', 'missing tool not "setup"')
  expect(j({ memoryGB: 2 }) === 'notReady' && j({ freeGB: 3 }) === 'notReady' && j({ windowsBuild: 17134 }) === 'notReady' && j({ arch: 'ia32' }) === 'notReady' && j({ logicalCpus: 1 }) === 'notReady', 'below-minimum not "notReady"')
  expect(j({ memoryGB: 2, tools: [{ label: 'Git', status: 'missing', version: null }] }) === 'notReady', 'minimum failure must win over setup')

  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('system:computer')).ok, 'a user read the computer check')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const real = (await call('system:computer')).data
  const keys = (real?.items ?? []).map((i: any) => i.key).join(',')
  // Windows lists its version and winget; Mac and Linux name their system and have no winget row.
  const expectedStart = process.platform === 'win32' ? /^windows,arch,memory,cpu,disk,winget,tool-/ : /^os,arch,memory,cpu,disk,tool-/
  expect(expectedStart.test(keys) && /tool-git/.test(keys) && /tool-nodejs/.test(keys), `items wrong: ${keys}`)
  const mem = real?.items.find((i: any) => i.key === 'memory')
  expect(mem && Math.abs(parseFloat(mem.value) - totalmem() / 1024 ** 3) < 1, `memory wrong: ${mem?.value}`)
  expect(['ready', 'limited', 'setup', 'notReady'].includes(real?.overall) && !!real?.computerName, `overall wrong: ${real?.overall}`)

  C.setComputerTestFacts({ memoryGB: 2 })
  const low = (await call('system:computer')).data
  expect(low?.overall === 'notReady' && low.items.find((i: any) => i.key === 'memory')?.status === 'fail', `low memory not refused: ${low?.overall}`)

  // UI: the System tab shows the verdict and the failing line.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 240 && !ui; i++) {
    await sleep(250)
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'System');
      if (tab && !document.querySelector('[data-testid=system-panel]')) tab.click();
      const c = document.querySelector('[data-testid=computer-check]');
      if (!c) return null;
      return { overall: c.dataset.overall, text: c.querySelector('[data-testid=computer-overall]').textContent, mem: c.querySelector('[data-testid=computer-item-memory]')?.dataset.status };
    })()`)
  }
  expect(ui?.overall === 'notReady' && /below DDCC/.test(ui.text) && ui.mem === 'fail', `UI wrong: ${JSON.stringify(ui)}`)
  await screenshot(win, 'computer-check')
  C.setComputerTestFacts(null)
  await call('auth:logout')
  console.log(`SMOKE_COMPUTER ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Setup assistant step 2: one confirmation installs the chosen programs one after another (installs simulated). */
async function smokeTestOneClick(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const R = await import('./system/runtimes')
  const { delimiter } = await import('node:path')
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const savedPath = process.env[pathKey] ?? ''
  const order: string[] = []
  let active = 0
  let maxActive = 0
  const status: Record<string, any> = {}
  const setup = (): void => {
    Object.assign(status, { node: 'missing', npm: 'missing', git: 'old', python: 'missing', php: 'missing', pnpm: 'ok', yarn: 'ok', java: 'ok', dotnet: 'ok', docker: 'ok' })
    R.setRuntimeTestHooks({
      status,
      winget: true,
      nvm: false,
      savedPath: () => ({ machine: `${savedPath.split(delimiter)[0]}\\;C:\\ddcc-test-machine;%SystemRoot%\\ddcc-test-x`, user: 'C:\\DDCC-TEST-MACHINE\\;C:\\ddcc-test-user' }),
      runInstall: async (id) => {
        order.push(id)
        active++
        maxActive = Math.max(maxActive, active)
        await sleep(400)
        active--
        if (id === 'install.git') return { ok: false, exitCode: 1, outputTail: 'simulated failure', error: 'winget ended with code 1.' }
        if (id === 'install.node') Object.assign(status, { node: 'ok', npm: 'ok' })
        if (id === 'install.python') status['python'] = 'ok'
        return { ok: true, exitCode: 0, outputTail: 'simulated', error: null }
      }
    })
  }
  try {
    const merged = R.mergePath('C:\\a;C:\\b\\', 'c:\\A\\;C:\\new;%SystemRoot%\\y', 'C:\\B;C:\\user')
    expect(merged === `C:\\a;C:\\b\\;C:\\new;${process.env['SystemRoot']}\\y;C:\\user`, `mergePath wrong: ${merged}`)

    R.resetSetupForTest()
    setup()
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('computerSetup:plan')).ok && !(await call('computerSetup:start', { confirmToken: 'x', keys: ['node'], acceptLicence: true })).ok, 'a user reached the setup')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    R.setRuntimeTestHooks({ status, winget: false, nvm: false })
    const noWinget = (await call('computerSetup:plan')).data
    expect(noWinget?.items.length === 0 && noWinget.confirmToken === null && noWinget.manual.map((m: any) => m.key).join() === 'node,npm,git', `plan without winget wrong: ${JSON.stringify(noWinget)}`)
    setup()

    const plan = (await call('computerSetup:plan')).data
    const items = (plan?.items ?? []).map((i: any) => `${i.key}:${i.required}`).join(',')
    expect(items === 'node:true,git:true,python:false,php:false' && /npm/.test(plan.items[0].label) && plan.manual.length === 0 && !!plan.confirmToken, `plan wrong: ${items} ${JSON.stringify(plan?.manual)}`)
    expect(/winget install --id OpenJS\.NodeJS\.LTS --exact --source winget/.test(plan?.commands?.node ?? ''), 'command not shown')
    const start = async (req: any): Promise<any> => (await call('computerSetup:start', req)).data
    expect(!(await start({ confirmToken: 'wrong', keys: ['node'], acceptLicence: true })).ok, 'wrong code accepted')
    expect(!(await start({ confirmToken: plan.confirmToken, keys: ['node', 'docker'], acceptLicence: true })).ok, 'a program outside the plan accepted')
    expect(!(await start({ confirmToken: plan.confirmToken, keys: ['node'], acceptLicence: false })).ok, 'started without licence acceptance')
    expect(!(await start({ confirmToken: plan.confirmToken, keys: [], acceptLicence: true })).ok, 'started with nothing ticked')
    const go = await start({ confirmToken: plan.confirmToken, keys: ['python', 'git', 'node'], acceptLicence: true })
    expect(go?.ok && go.run.steps.map((x: any) => x.key).join() === 'node,git,python', `start wrong: ${JSON.stringify(go)}`)
    expect(!(await start({ confirmToken: plan.confirmToken, keys: ['node'], acceptLicence: true })).ok, 'the confirmation code worked twice')
    const plan2 = (await call('computerSetup:plan')).data
    expect(!(await start({ confirmToken: plan2.confirmToken, keys: ['node'], acceptLicence: true })).ok, 'a second setup started while one was running')
    let run: any = null
    for (let i = 0; i < 60 && run?.state !== 'finished'; i++) {
      await sleep(250)
      run = (await call('computerSetup:status')).data
    }
    const steps = (run?.steps ?? []).map((x: any) => `${x.key}:${x.state}`).join(',')
    expect(run?.state === 'finished' && steps === 'node:succeeded,git:failed,python:succeeded' && /2 of 3 installed/.test(run.message), `run wrong: ${steps} / ${run?.message}`)
    expect(/ready to use/.test(run?.steps?.[0]?.message ?? ''), `node message wrong: ${run?.steps?.[0]?.message}`)
    expect(order.join() === 'install.node,install.git,install.python' && maxActive === 1, `install order wrong: ${order.join()} max ${maxActive}`)
    const now = (process.env[pathKey] ?? '').split(delimiter)
    expect(now.slice(0, savedPath.split(delimiter).filter(Boolean).length).join(delimiter) === savedPath.split(delimiter).filter(Boolean).join(delimiter), 'existing PATH changed')
    expect(now.includes('C:\\ddcc-test-machine') && now.includes('C:\\ddcc-test-user') && now.includes(`${process.env['SystemRoot']}\\ddcc-test-x`) && !now.includes('C:\\DDCC-TEST-MACHINE\\'), `PATH not refreshed: ${now.slice(-4).join(';')}`)
    const prisma = (await import('./database/client')).getPrisma()
    const audits = await prisma.auditLog.findMany({ where: { action: { in: ['runtime.setupStarted', 'runtime.setupFinished'] } } })
    expect(audits.length >= 2, 'setup not in the audit log')

    // UI: the System tab offers the setup; tick, accept, install.
    process.env[pathKey] = savedPath
    R.resetSetupForTest()
    order.length = 0
    setup()
    await win.webContents.reload()
    let shown: any = null
    for (let i = 0; i < 240 && !shown; i++) {
      await sleep(250)
      shown = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'System');
        if (tab && !document.querySelector('[data-testid=system-panel]')) tab.click();
        const open = document.querySelector('[data-testid=setup-open]');
        if (open && !document.querySelector('[data-testid=setup-plan]')) { open.click(); return null; }
        const n = document.querySelector('[data-testid=setup-item-node]');
        if (!n) return null;
        return { node: n.checked, python: document.querySelector('[data-testid=setup-item-python]')?.checked };
      })()`)
    }
    expect(shown?.node === true && shown.python === false, `setup ticks wrong: ${JSON.stringify(shown)}`)
    await sleep(400)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=setup-accept]').click()`)
    await sleep(200)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=setup-start]').click()`)
    let state = ''
    for (let i = 0; i < 80 && state !== 'finished'; i++) {
      await sleep(250)
      state = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=setup-run]')?.dataset.state ?? ''`)
    }
    const uiSteps = await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-testid^=setup-step-]')].map(e => e.dataset.testid.slice(11) + ':' + e.dataset.state).join(',')`)
    expect(state === 'finished' && uiSteps === 'node:succeeded,git:failed' && order.join() === 'install.node,install.git', `UI setup wrong: ${state} ${uiSteps} ${order.join()}`)
    await screenshot(win, 'one-click-setup')
  } finally {
    process.env[pathKey] = savedPath
    R.setRuntimeTestHooks({})
    R.resetSetupForTest()
    await call('auth:logout')
  }
  console.log(`SMOKE_ONECLICK ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Setup assistant step 3: project readiness, settings filled in automatically and given to the app (values hidden). */
async function smokeTestReadiness(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const { tmpdir } = await import('node:os')
  const pgMod = (await import('pg')).default
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const R = await import('./projects/readiness')
  const RT = await import('./system/runtimes')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-ready-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'ready-shop')
  fs.mkdirSync(join(root, 'prisma'), { recursive: true })
  fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'ready-shop', scripts: { start: 'node server.js' }, dependencies: {}, prisma: {} }, null, 2))
  fs.writeFileSync(join(root, 'prisma', 'schema.prisma'), 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n')
  fs.writeFileSync(join(root, '.env.example'), 'DATABASE_URL=\nJWT_SECRET=\nAPP_KEY=\nSTRIPE_KEY=\nPORT=3000\n')
  const gotFile = join(base, 'got.json')
  fs.writeFileSync(
    join(root, 'server.js'),
    `const fs = require('fs'); const http = require('http'); const e = process.env;
fs.writeFileSync(${JSON.stringify(gotFile)}, JSON.stringify({ DATABASE_URL: e.DATABASE_URL, PGPASSWORD: e.PGPASSWORD, JWT_SECRET: e.JWT_SECRET, APP_KEY: e.APP_KEY, STRIPE_KEY: e.STRIPE_KEY, PORT: e.PORT, DB_HOST: e.DB_HOST }));
console.log('pw=' + e.PGPASSWORD + ' jwt=' + e.JWT_SECRET + ' stripe=' + e.STRIPE_KEY);
http.createServer((q, s) => s.end('ok')).listen(Number(e.PORT), e.HOST, () => console.log('READY'));\n`
  )
  const port: number = await new Promise((resolve) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (srv.address() as { port: number }).port
      srv.close(() => resolve(p))
    })
  })
  let appId = ''
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const added = (await call('projects:add', { path: root, name: 'Ready Shop', createDatabase: true })).data
    expect(added?.ok && !!added.database, `project or database not created: ${JSON.stringify(added)}`)
    const id = added?.id as string
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('projects:readiness', { projectId: id })).ok && !(await call('projects:saveRunEnv', { projectId: id, values: { STRIPE_KEY: 'x' } })).ok && !(await call('projects:autoFill', { projectId: id })).ok, 'a user reached project settings')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    const ready = async (): Promise<any> => (await call('projects:readiness', { projectId: id })).data
    const src = (r: any): string => (r?.settings ?? []).map((x: any) => `${x.key}:${x.source}`).join(',')
    let r = await ready()
    // Filled in automatically at import: database settings and random secret keys.
    expect(src(r) === 'DATABASE_URL:database,JWT_SECRET:generated,APP_KEY:generated,STRIPE_KEY:missing,PORT:ddcc', `settings after import wrong: ${src(r)}`)
    const st = (k: string): string => r?.checks?.find((c: any) => c.key === k)?.status
    expect(st('runtime-node') === 'ok' && st('runtime-npm') === 'ok' && st('database') === 'ok' && st('settings') === 'todo' && r.ready === false && r.useDatabase === true, `checks wrong: ${JSON.stringify(r?.checks)}`)
    const appCheck = r?.checks?.find((c: any) => c.key.startsWith('app-'))
    expect(appCheck?.status === 'todo' && /not approved/.test(appCheck.detail), `app check wrong: ${JSON.stringify(appCheck)}`)
    expect(!JSON.stringify(r).match(/base64:|postgresql:\/\//), 'readiness showed a value')

    // Wrong requests refused.
    const save = async (body: any): Promise<any> => (await call('projects:saveRunEnv', { projectId: id, ...body })).data
    expect(!(await save({ values: { PATH: 'C:\\evil' } })).ok && !(await save({ values: { NODE_OPTIONS: '--require x' } })).ok && !(await save({ values: { PORT: '1' } })).ok && !(await save({ values: { 'bad-name': 'x' } })).ok, 'a forbidden setting was accepted')
    expect(!(await save({ generate: ['STRIPE_KEY'] })).ok, 'a random value was made for a non-secret key')
    const stripe = 'sk_test_Value_' + Date.now()
    expect((await save({ values: { STRIPE_KEY: stripe } })).ok, 'saving a value failed')
    r = await ready()
    expect(src(r).includes('STRIPE_KEY:entered') && r.checks.find((c: any) => c.key === 'settings')?.status === 'ok', `entered value not counted: ${src(r)}`)
    const audit = await prisma.auditLog.findMany({ where: { action: 'project.runSettings', targetId: id } })
    expect(audit.length >= 2 && !JSON.stringify(audit).includes(stripe), 'audit missing or shows a value')
    const stored = await prisma.secret.findMany({ where: { scope: `project-env:${id}` } })
    expect(stored.length === 3 && !stored.some((x) => Buffer.from(x.encryptedValue).toString('utf8').includes(stripe)), 'values not stored encrypted')

    // The app receives the settings; its output hides them.
    const env = await R.projectRunEnv(id)
    const d = (await call('projects:detail', { id })).data
    const a = d.apps[0]
    appId = a.id
    expect((await call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })).data?.ok, 'app edit failed')
    expect((await call('projects:approveCommands', { id: a.id, approve: true })).data?.ok, 'approve failed')
    r = await ready()
    expect(r?.ready === true, `not ready after approving: ${JSON.stringify(r?.checks?.filter((c: any) => c.status === 'todo'))}`)
    expect((await call('runner:start', { appId: a.id })).data?.ok, 'start failed')
    let lines = ''
    for (let i = 0; i < 120 && !/READY/.test(lines); i++) {
      await sleep(250)
      lines = ((await call('runner:output', { appId: a.id, after: 0 })).data?.lines ?? []).join('\n')
    }
    const got = fs.existsSync(gotFile) ? JSON.parse(fs.readFileSync(gotFile, 'utf8')) : {}
    expect(got.DATABASE_URL === env.env['DATABASE_URL'] && /^postgresql:\/\/[^:]+:[^@]+@127\.0\.0\.1:\d+\//.test(got.DATABASE_URL ?? '') && got.DB_HOST === '127.0.0.1', `app did not get the database settings: ${Object.keys(got).join(',')}`)
    expect(got.JWT_SECRET?.length === 43 && /^base64:/.test(got.APP_KEY ?? '') && got.STRIPE_KEY === stripe && got.PORT === String(port), 'app did not get the other settings')
    expect(/Settings given to the app: DATABASE_URL/.test(lines) && /pw=\*\*\*\* jwt=\*\*\*\* stripe=\*\*\*\*/.test(lines), `output not masked or settings line missing: ${lines.slice(0, 600)}`)
    expect(!lines.includes(got.PGPASSWORD ?? '!!') && !lines.includes(got.JWT_SECRET ?? '!!') && !lines.includes(stripe), 'a value appeared in the output')
    // The database settings really open the project's database, with its own login.
    const client = new pgMod.Client({ connectionString: got.DATABASE_URL })
    try {
      await client.connect()
      const q = await client.query<{ db: string }>('SELECT current_database() AS db')
      expect(q.rows[0]?.db === added?.database, `wrong database: ${q.rows[0]?.db}`)
    } catch (e) {
      failures.push(`DATABASE_URL does not connect: ${(e as Error).message}`)
    } finally {
      await client.end().catch(() => undefined)
    }
    await call('runner:stop', { appId: a.id })

    // Switched off: no database settings any more.
    expect((await save({ useDatabase: false })).ok, 'switching off failed')
    r = await ready()
    const off = await R.projectRunEnv(id)
    expect(!('DATABASE_URL' in off.env) && off.env['STRIPE_KEY'] === stripe && src(r).startsWith('DATABASE_URL:missing') && r.useDatabase === false, `switch-off wrong: ${src(r)}`)
    // Fill in automatically keeps the administrator's choice.
    const af = (await call('projects:autoFill', { projectId: id })).data
    expect(af?.ok && af.result.useDatabase === false && af.result.generated.length === 0, `auto-fill wrong: ${JSON.stringify(af)}`)
    expect((await save({ useDatabase: true })).ok, 'switching on failed')

    // A missing program is offered for install.
    RT.setRuntimeTestHooks({ status: { node: 'missing' } })
    r = await ready()
    const node = r?.checks?.find((c: any) => c.key === 'runtime-node')
    expect(node?.status === 'todo' && node.action?.kind === 'installRuntime' && node.action.runtimeKey === 'node', `missing program not offered: ${JSON.stringify(node)}`)
    RT.setRuntimeTestHooks({})

    // UI: the Ready section in Details.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ui: any = null
    for (let i = 0; i < 360 && !ui; i++) {
      await sleep(250)
      ui = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        const r = document.querySelector('[data-testid=readiness]');
        if (!r || !r.querySelector('[data-testid=setting-STRIPE_KEY]')) return null;
        r.scrollIntoView();
        return { ready: r.dataset.ready, stripe: r.querySelector('[data-testid=setting-STRIPE_KEY]').dataset.source, db: r.querySelector('[data-testid=setting-DATABASE_URL]').dataset.source, useDb: r.querySelector('[data-testid=readiness-use-db]')?.checked, text: r.textContent };
      })()`)
    }
    expect(ui?.ready === 'true' && ui.stripe === 'entered' && ui.db === 'database' && ui.useDb === true && !ui.text.includes(stripe), `readiness UI wrong: ${JSON.stringify(ui)?.slice(0, 300)}`)
    await screenshot(win, 'project-readiness')
  } finally {
    RT.setRuntimeTestHooks({})
    if (appId) await call('runner:stop', { appId }).catch(() => undefined)
    await call('auth:logout')
    await sleep(500)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
  }
  console.log(`SMOKE_READY ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Setup assistant step 4a: the MariaDB server – confirmed download, fingerprint check, local only, password set. */
async function smokeTestMariaDb(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const M = await import('./database/mariadb-manager')
  const mysql = (await import('mysql2/promise')).default
  const { listeningAddresses } = await import('./runner/app-runner')
  const zip = process.env['DDCC_MARIADB_ZIP']
  await call('auth:logout')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('mariadb:status')).ok && !(await call('mariadb:plan')).ok && !(await call('mariadb:install', { confirmToken: 'x' })).ok, 'a user reached the MariaDB controls')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const status = async (): Promise<any> => (await call('mariadb:status')).data
  const waitDone = async (ms: number): Promise<any> => {
    let st: any = null
    for (let i = 0; i < ms / 500; i++) {
      st = await status()
      if (!['downloading', 'installing', 'starting', 'stopping'].includes(st?.state)) return st
      await sleep(500)
    }
    return st
  }
  try {
    expect((await status())?.state === 'notInstalled', 'MariaDB shown as installed before installing')
    if (!zip || !fs.existsSync(zip)) {
      console.log('SMOKE_MARIADB skipped (set DDCC_MARIADB_ZIP to the official zip to test the install)')
      return failures
    }
    // A file that is not the official one is refused and deleted.
    const fake = join(tmpdir(), `ddcc-fake-mariadb-${process.pid}.zip`)
    fs.writeFileSync(fake, 'not mariadb')
    M.setMariaTestSource(fake)
    expect(!(await call('mariadb:install', { confirmToken: 'made-up' })).data?.ok, 'install without a confirmation started')
    let plan = (await call('mariadb:plan')).data
    expect(plan?.ok && plan.plan.version === '11.8.10' && /^https:\/\/archive\.mariadb\.org\//.test(plan.plan.url) && plan.plan.sha256.length === 64, `plan wrong: ${JSON.stringify(plan)}`)
    expect((await call('mariadb:install', { confirmToken: plan.plan.confirmToken })).data?.ok, 'install (fake file) did not start')
    expect(!(await call('mariadb:install', { confirmToken: plan.plan.confirmToken })).data?.ok, 'a confirmation worked twice')
    let st = await waitDone(30000)
    expect(st?.state === 'error' && /fingerprint/.test(st.error ?? '') && !st.installed, `fake file not refused: ${JSON.stringify(st)}`)
    expect(!fs.readdirSync(join(process.env['DDCC_DATA_DIR'] ?? '', 'mariadb')).some((n) => /server-|\.part$/.test(n)), 'pieces of the fake file were left behind')
    fs.rmSync(fake, { force: true })

    // The official file: installed, running on 127.0.0.1 only, root password set.
    M.setMariaTestSource(zip)
    plan = (await call('mariadb:plan')).data
    expect((await call('mariadb:install', { confirmToken: plan.plan.confirmToken })).data?.ok, 'install did not start')
    st = await waitDone(300000)
    expect(st?.state === 'running' && st.installed && st.listenAddress === '127.0.0.1' && !!st.port, `not running after install: ${JSON.stringify(st)}`)
    const addrs = st?.port ? await listeningAddresses(st.port) : []
    expect(addrs.length > 0 && addrs.every((a) => a === '127.0.0.1'), `listens beyond this computer: ${addrs.join(',')}`)
    let noPw = false
    try {
      const c = await mysql.createConnection({ host: '127.0.0.1', port: st.port, user: 'root', password: '' })
      await c.end()
      noPw = true
    } catch {
      noPw = false
    }
    expect(!noPw, 'root works without a password')
    const c = await M.mariaAdmin()
    const [[v]] = (await c.query('SELECT VERSION() AS v')) as any
    const [users] = (await c.query("SELECT User, Host FROM mysql.user WHERE User = 'root'")) as any
    const [dbs] = (await c.query('SHOW DATABASES')) as any
    await c.end()
    expect(/^11\.8\.10-MariaDB/.test(v?.v ?? ''), `version wrong: ${v?.v}`)
    expect(users.map((u: any) => u.Host).sort().join() === '127.0.0.1,::1,localhost', `root accounts wrong: ${users.map((u: any) => u.Host).join()}`)
    expect(!dbs.some((d: any) => d.Database === 'test'), 'sample "test" database left')
    expect(!(await call('mariadb:plan')).data?.ok, 'install offered again although installed')

    // Stop and start.
    const stop = (await call('mariadb:startStop', { start: false })).data
    expect(stop?.ok && stop.status.state === 'stopped', `stop wrong: ${JSON.stringify(stop)}`)
    const start = (await call('mariadb:startStop', { start: true })).data
    expect(start?.ok && start.status.state === 'running', `start wrong: ${JSON.stringify(start)}`)
    const prisma = (await import('./database/client')).getPrisma()
    expect((await prisma.auditLog.count({ where: { action: { in: ['mariadb.installed', 'mariadb.installFailed', 'mariadb.started', 'mariadb.stopped'] } } })) >= 4, 'MariaDB actions not in the audit log')

    // UI: Databases tab.
    await win.webContents.reload()
    let ui: any = null
    for (let i = 0; i < 240 && !ui; i++) {
      await sleep(250)
      ui = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Databases');
        if (tab && !document.querySelector('[data-testid=database-panel]')) tab.click();
        const c = document.querySelector('[data-testid=mariadb-card]');
        if (!c) return null;
        c.scrollIntoView();
        return { state: c.dataset.state, text: c.querySelector('[data-testid=mariadb-state]').textContent };
      })()`)
    }
    expect(ui?.state === 'running' && /127\.0\.0\.1/.test(ui.text), `MariaDB card wrong: ${JSON.stringify(ui)}`)
    await screenshot(win, 'mariadb')
  } finally {
    M.setMariaTestSource(null)
    await call('auth:logout')
  }
  console.log(`SMOKE_MARIADB ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Setup assistant step 4b: a MySQL project gets its own MariaDB database and login, and its settings. */
async function smokeTestMysqlProject(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const M = await import('./database/mariadb-manager')
  const R = await import('./projects/readiness')
  const mysql = (await import('mysql2/promise')).default
  const prisma = (await import('./database/client')).getPrisma()
  const zip = process.env['DDCC_MARIADB_ZIP']
  if (!zip || !fs.existsSync(zip)) {
    console.log('SMOKE_MYSQLPROJECT skipped (set DDCC_MARIADB_ZIP)')
    return failures
  }
  M.setMariaTestSource(zip)
  const base = join(tmpdir(), `ddcc-mysqlproj-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'my-shop')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'my-shop', scripts: { start: 'node server.js' }, dependencies: { mysql2: '^3.0.0' } }, null, 2))
  fs.writeFileSync(join(root, 'server.js'), "console.log('hi')\n")
  fs.writeFileSync(join(root, '.env.example'), 'DATABASE_URL=\nDB_HOST=\nDB_PASSWORD=\nMYSQL_DATABASE=\nAPP_KEY=\n')
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const wasInstalled = (await call('mariadb:status')).data?.installed === true
    // When MariaDB is installed (e.g. by the MariaDB test), stop it, so the "start" path is used.
    if (wasInstalled) await call('mariadb:startStop', { start: false })
    const added = (await call('projects:add', { path: root, name: 'My Shop', createDatabase: true })).data
    expect(added?.ok && added.database === null && /MariaDB/.test(added.databaseNote ?? ''), `import with MariaDB not running wrong: ${JSON.stringify(added)}`)
    const id = added?.id as string
    const ready = async (): Promise<any> => (await call('projects:readiness', { projectId: id })).data
    let r = await ready()
    const dbCheck = r?.checks?.find((c: any) => c.key === 'database')
    expect(dbCheck?.status === 'todo' && dbCheck.action?.kind === (wasInstalled ? 'startMaria' : 'installMaria'), `database check before wrong: ${JSON.stringify(dbCheck)}`)

    // The user's path: Details › Ready to run › Install / Start MariaDB → the project's database is created.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let clicked = false
    for (let i = 0; i < 360 && !clicked; i++) {
      await sleep(250)
      clicked = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        const confirm = document.querySelector('[data-testid=readiness-maria-confirm]');
        if (confirm) { confirm.click(); return true; }
        const start = document.querySelector('[data-testid=readiness-start-maria]');
        if (start) { start.click(); return true; }
        document.querySelector('[data-testid=readiness-install-maria]')?.click();
        return false;
      })()`)
    }
    expect(clicked, 'MariaDB button not found in Ready to run')
    let dbStatus = ''
    for (let i = 0; i < 600 && dbStatus !== 'ok'; i++) {
      await sleep(500)
      dbStatus = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=readiness-database]')?.dataset.status ?? ''`)
    }
    expect(dbStatus === 'ok', `database not ready after the button: ${dbStatus} / ${await win.webContents.executeJavaScript(`document.querySelector('[data-testid=readiness]')?.textContent?.slice(0, 400)`)}`)
    await screenshot(win, 'mysql-project')

    r = await ready()
    const src = (r?.settings ?? []).map((x: any) => `${x.key}:${x.source}`).join(',')
    expect(src === 'DATABASE_URL:database,DB_HOST:database,DB_PASSWORD:database,MYSQL_DATABASE:database,APP_KEY:generated', `settings wrong: ${src}`)
    expect(r?.database?.engine === 'mariadb' && r.databaseKeys.includes('MYSQL_PASSWORD') && !r.databaseKeys.includes('PGPASSWORD'), `database info wrong: ${JSON.stringify(r?.database)}`)
    const env = (await R.projectRunEnv(id)).env
    expect(/^mysql:\/\/[^:]+:[^@]+@127\.0\.0\.1:\d+\/\w+$/.test(env['DATABASE_URL'] ?? '') && env['DB_CONNECTION'] === 'mysql' && env['MYSQL_DATABASE'] === r?.database?.name && !('PGPASSWORD' in env), `app settings wrong: ${Object.keys(env).join(',')}`)

    // The project's login: its own database only.
    if (!env['DATABASE_URL']) throw new Error(`no DATABASE_URL for the app (earlier findings: ${failures.join(' | ')})`)
    const c = await mysql.createConnection({ uri: env['DATABASE_URL'] })
    try {
      const [[cur]] = (await c.query('SELECT DATABASE() AS db')) as any
      const [dbs] = (await c.query('SHOW DATABASES')) as any
      await c.query('CREATE TABLE t (id INT PRIMARY KEY)')
      await c.query('INSERT INTO t VALUES (1)')
      expect(cur?.db === r?.database?.name, `connected to the wrong database: ${cur?.db}`)
      expect(dbs.map((d: any) => d.Database).sort().join() === ['information_schema', r?.database?.name].sort().join(), `login sees other databases: ${dbs.map((d: any) => d.Database).join()}`)
      let blocked = false
      try {
        await c.query('SELECT * FROM mysql.user')
      } catch {
        blocked = true
      }
      expect(blocked, 'the project login can read MariaDB\'s own tables')
    } finally {
      await c.end()
    }
    const dbId = r?.database?.id
    const t = (await call('dbs:test', { id: dbId })).data
    expect(t?.ok && /cannot see other databases/.test(t.message), `database test wrong: ${JSON.stringify(t)}`)
    const list = (await call('dbs:list')).data
    const row = list?.find((x: any) => x.id === dbId)
    expect(row?.engine === 'mariadb' && /MariaDB/.test(row.server) && typeof row.sizeBytes === 'number', `list row wrong: ${JSON.stringify(row)}`)
    const bk = (await call('backups:runProject', { databaseId: dbId })).data
    expect(bk && !bk.ok && /not backed up by DDCC yet/.test(bk.error ?? ''), `MariaDB backup not refused clearly: ${JSON.stringify(bk)}`)
    // Name clash: refused, nothing created.
    const again = (await call('dbs:create', { label: 'Copy test', name: r?.database?.name, projectId: id, engine: 'mariadb' })).data
    expect(!again?.ok && /already exists/.test(again?.fieldErrors?.name ?? ''), `duplicate name not refused: ${JSON.stringify(again)}`)
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('dbs:create', { label: 'x', name: 'user_try', projectId: null, engine: 'mariadb' })).ok, 'a user created a MariaDB database')
  } finally {
    M.setMariaTestSource(null)
    await call('auth:logout')
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
  console.log(`SMOKE_MYSQLPROJECT ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 9 step 3: branches – create, switch (refused with uncommitted work or a running app), remote branches. */
async function smokeTestGitBranch(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { findOnPath } = await import('./core/safe-exec')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = findOnPath('git')
  if (!git) {
    console.log('SMOKE_GITBRANCH issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-gitbranch-${process.pid}`)
  rmTemp(fs, base)
  const repo = join(base, 'branch-app')
  const remote = join(base, 'remote.git')
  const other = join(base, 'other')
  const marker = join(base, 'HOOK-RAN.txt')
  fs.mkdirSync(repo, { recursive: true })
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=NUL', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  const put = (rel: string, data: string): void => fs.writeFileSync(join(repo, rel), data)
  const port: number = await new Promise((resolve) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (srv.address() as { port: number }).port
      srv.close(() => resolve(p))
    })
  })
  let appId = ''
  try {
    g(base, 'init', '--bare', remote)
    g(repo, 'init')
    put('package.json', JSON.stringify({ name: 'branch-app', scripts: { start: 'node server.js' } }))
    put('server.js', "require('http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), process.env.HOST)\n")
    put('a.txt', 'main version\n')
    g(repo, 'add', '-A')
    g(repo, 'commit', '-m', 'Start')
    g(repo, 'remote', 'add', 'origin', remote)
    g(repo, 'push', '-u', 'origin', 'main')
    // Someone else pushed a feature branch.
    g(base, 'clone', remote, other)
    g(other, 'switch', '-c', 'feature-x')
    fs.writeFileSync(join(other, 'feature.txt'), 'from the feature\n')
    g(other, 'add', '-A')
    g(other, 'commit', '-m', 'Feature')
    g(other, 'push', '-u', 'origin', 'feature-x')
    g(repo, 'fetch', 'origin')
    fs.writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\necho ran > "${marker.replace(/\\/g, '/')}"\n`)

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: repo, name: 'Branch App' })).data?.id
    const view = async (): Promise<any> => (await call('git:project', { projectId: id })).data?.repos?.[0]
    const branch = async (body: any): Promise<any> => (await call('git:branch', { projectId: id, repo, ...body })).data
    const current = (): string => g(repo, 'branch', '--show-current').trim()

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('git:branch', { projectId: id, repo, action: 'create', name: 'x1' })).ok, 'a user created a branch')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    let v = await view()
    expect(v?.branches.map((b: any) => `${b.name}:${b.current}:${b.upstream}`).join() === 'main:true:origin/main' && v.remoteBranches.sort().join() === 'origin/feature-x,origin/main', `branch list wrong: ${JSON.stringify(v && { b: v.branches, r: v.remoteBranches })}`)

    for (const bad of ['-x', 'a..b', 'with space', '', 'x.lock', 'a//b', 'end/']) expect(!(await branch({ action: 'create', name: bad })).ok, `bad name accepted: "${bad}"`)
    const c1 = await branch({ action: 'create', name: 'dev', switchTo: false })
    expect(c1?.ok && current() === 'main' && g(repo, 'branch', '--list', 'dev').trim() !== '', `create without switch wrong: ${JSON.stringify(c1)}`)
    expect(!(await branch({ action: 'create', name: 'dev' })).ok, 'a second "dev" was created')
    const s1 = await branch({ action: 'switch', name: 'dev' })
    expect(s1?.ok && current() === 'dev', `switch wrong: ${JSON.stringify(s1)}`)
    expect(!(await branch({ action: 'switch', name: 'nope' })).ok, 'switched to a branch that does not exist')

    // Uncommitted work: refused, file untouched (modified, then staged).
    put('a.txt', 'my unsaved work\n')
    const r1 = await branch({ action: 'switch', name: 'main' })
    expect(!r1?.ok && /uncommitted work/.test(r1?.error ?? '') && /a\.txt/.test(r1.error) && current() === 'dev' && fs.readFileSync(join(repo, 'a.txt'), 'utf8') === 'my unsaved work\n', `switch with changes not refused: ${JSON.stringify(r1)}`)
    g(repo, 'add', 'a.txt')
    const r2 = await branch({ action: 'create', name: 'other-try', switchTo: true })
    expect(!r2?.ok && current() === 'dev' && g(repo, 'branch', '--list', 'other-try').trim() === '', `create+switch with staged work not refused: ${JSON.stringify(r2)}`)
    g(repo, 'reset', '-q', 'HEAD', 'a.txt')
    g(repo, 'checkout', '--', 'a.txt')

    // A remote branch: a local branch follows it.
    const s2 = await branch({ action: 'switch', name: 'origin/feature-x' })
    expect(s2?.ok && current() === 'feature-x' && fs.existsSync(join(repo, 'feature.txt')) && g(repo, 'rev-parse', '--abbrev-ref', '@{u}').trim() === 'origin/feature-x', `remote branch switch wrong: ${JSON.stringify(s2)}`)
    expect(!fs.existsSync(marker), 'the post-checkout hook ran')

    // A running app of the project: switching refused.
    const d = (await call('projects:detail', { id })).data
    const a = d.apps[0]
    appId = a.id
    await call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })
    await call('projects:approveCommands', { id: a.id, approve: true })
    expect((await call('runner:start', { appId: a.id })).data?.ok, 'app did not start')
    await sleep(1500)
    const r3 = await branch({ action: 'switch', name: 'main' })
    expect(!r3?.ok && /running/.test(r3?.error ?? '') && current() === 'feature-x', `switch with a running app not refused: ${JSON.stringify(r3)}`)
    await call('runner:stop', { appId: a.id })
    await sleep(1000)

    const prisma = (await import('./database/client')).getPrisma()
    const audits = await prisma.auditLog.findMany({ where: { action: { in: ['git.branchCreated', 'git.switched'] }, targetId: id } })
    expect(audits.length === 3, `audit wrong: ${audits.length}`)

    // UI: choose main and switch.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=git-branch-select] option[value="main"]');
      })()`)
    }
    await win.webContents.executeJavaScript(`(() => {
      const sel = document.querySelector('[data-testid=git-branch-select]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'main');
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await sleep(300)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-switch]').click()`)
    let shown = ''
    for (let i = 0; i < 80 && !/main/.test(shown); i++) {
      await sleep(250)
      shown = await win.webContents.executeJavaScript(`(document.querySelector('[data-testid=git-branch-message]')?.textContent ?? '') + ' | ' + (document.querySelector('[data-testid=git-branch]')?.textContent ?? '')`)
    }
    expect(/Switched to main/.test(shown) && current() === 'main', `UI switch wrong: ${shown}`)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-branches]')?.scrollIntoView()`)
    await screenshot(win, 'git-branches')
  } finally {
    if (appId) await call('runner:stop', { appId }).catch(() => undefined)
    await call('auth:logout')
    const unlock = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) unlock(f)
        else fs.chmodSync(f, 0o666)
      }
    }
    try {
      await sleep(500)
      unlock(base)
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    } catch (e) {
      console.log(`git branch: test folder not removed: ${(e as Error).message}`)
    }
  }
  console.log(`SMOKE_GITBRANCH ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 9 step 4: fetch / pull (fast-forward only, never overwrites work) / push (never forced); GitHub sign-in only to GitHub. */
async function smokeTestGitSync(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { pathToFileURL } = await import('node:url')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const safeExec = await import('./core/safe-exec')
  const gitMod = await import('./git/git')
  const { setGitHubTestBase } = await import('./git/github-auth')
  const { setHostingTestRoutes } = await import('./hosting/hosting-api')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = safeExec.findOnPath('git')
  if (!git) {
    console.log('SMOKE_GITSYNC issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-gitsync-${process.pid}`)
  rmTemp(fs, base)
  const remotes = join(base, 'remotes')
  const remote = join(remotes, 'sync.git')
  const repo = join(base, 'sync-app')
  const other = join(base, 'other')
  const authRepo = join(base, 'auth-app')
  const marker = join(base, 'HOOK-RAN.txt')
  fs.mkdirSync(remotes, { recursive: true })
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=NUL', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  const commitIn = (dir: string, file: string, text: string, msg: string): void => {
    fs.writeFileSync(join(dir, file), text)
    g(dir, 'add', '-A')
    g(dir, 'commit', '-q', '-m', msg)
  }
  // Stand-in for github.com (A) and for another host (B): they record the Authorization header of every request.
  const seen: Array<{ server: string; url: string; auth: string }> = []
  const TOKEN = 'ghp_' + 'Sync7Test'.repeat(4) + 'abcd'
  const listen = (name: string): Promise<{ srv: import('node:http').Server; url: string }> =>
    new Promise((resolve) => {
      const srv = http.createServer((q, s) => {
        seen.push({ server: name, url: q.url ?? '', auth: String(q.headers.authorization ?? '') })
        if (name === 'A' && q.url === '/user') {
          s.writeHead(200, { 'Content-Type': 'application/json' })
          return s.end(JSON.stringify({ login: 'sync-tester' }))
        }
        s.writeHead(404)
        s.end('not found')
      })
      srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` }))
    })
  const A = await listen('A')
  const B = await listen('B')
  let connectionId = ''
  try {
    g(base, 'init', '-q', '--bare', remote)
    g(base, 'clone', '-q', remote, other)
    commitIn(other, 'a.txt', 'one\n', 'Start')
    g(other, 'push', '-q', '-u', 'origin', 'main')
    g(base, 'clone', '-q', remote, repo)
    g(repo, 'remote', 'set-url', 'origin', 'https://github.com/ddcc-sync/sync.git')
    for (const h of ['pre-push', 'post-merge', 'reference-transaction']) fs.writeFileSync(join(repo, '.git', 'hooks', h), `#!/bin/sh\necho ${h} >> "${marker.replace(/\\/g, '/')}"\n`)
    gitMod.setGitTestConfig([`url.${pathToFileURL(remotes).href}/.insteadOf=https://github.com/ddcc-sync/`, 'protocol.file.allow=always', 'protocol.http.allow=always'])

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: repo, name: 'Sync App' })).data?.id
    const sync = async (action: string, extra: any = {}): Promise<any> => (await call('git:remote', { projectId: id, repo, action, ...extra })).data
    const head = (dir: string, ref = 'HEAD'): string => g(dir, 'rev-parse', ref).trim()

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('git:remote', { projectId: id, repo, action: 'fetch' })).ok, 'a user could fetch')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    const f0 = await sync('fetch')
    expect(f0?.ok && /up to date/.test(f0.message), `fetch when up to date: ${JSON.stringify(f0)}`)
    expect(!(await sync('merge')).ok, 'unknown action accepted')

    // New commit on the remote: fetch counts it, pull brings it in.
    commitIn(other, 'b.txt', 'from other\n', 'B')
    g(other, 'push', '-q')
    const f1 = await sync('fetch')
    expect(f1?.ok && /1 commit to pull/.test(f1.message) && !fs.existsSync(join(repo, 'b.txt')), `fetch did not see the commit or changed files: ${JSON.stringify(f1)}`)
    const p1 = await sync('pull')
    expect(p1?.ok && /Pulled 1 commit/.test(p1.message) && fs.existsSync(join(repo, 'b.txt')) && head(repo) === head(other), `pull wrong: ${JSON.stringify(p1)}`)
    const p1b = await sync('pull')
    expect(p1b?.ok && /Already up to date/.test(p1b.message), `second pull: ${JSON.stringify(p1b)}`)

    // Local uncommitted edit in a file the new commit changes: refused, nothing changed.
    commitIn(other, 'a.txt', 'two from other\n', 'A2')
    g(other, 'push', '-q')
    fs.writeFileSync(join(repo, 'a.txt'), 'my unsaved work\n')
    const before = head(repo)
    const p2 = await sync('pull')
    expect(!p2?.ok && /uncommitted work/.test(p2?.error ?? '') && /a\.txt/.test(p2.error) && head(repo) === before && fs.readFileSync(join(repo, 'a.txt'), 'utf8') === 'my unsaved work\n', `pull over local edit not refused: ${JSON.stringify(p2)}`)
    g(repo, 'checkout', '--', 'a.txt')
    // A new local file where the commit adds one: refused, the local file kept.
    commitIn(other, 'new.txt', 'theirs\n', 'N')
    g(other, 'push', '-q')
    fs.writeFileSync(join(repo, 'new.txt'), 'mine\n')
    const p3 = await sync('pull')
    expect(!p3?.ok && /new\.txt/.test(p3?.error ?? '') && head(repo) === before && fs.readFileSync(join(repo, 'new.txt'), 'utf8') === 'mine\n', `pull over a new local file not refused: ${JSON.stringify(p3)}`)
    fs.rmSync(join(repo, 'new.txt'))
    const p4 = await sync('pull')
    expect(p4?.ok && /Pulled 2 commits/.test(p4.message) && head(repo) === head(other), `pull after clearing: ${JSON.stringify(p4)}`)

    // Push a local commit.
    commitIn(repo, 'c.txt', 'mine\n', 'C')
    const u1 = await sync('push')
    expect(u1?.ok && /Pushed 1 commit to origin\/main/.test(u1.message) && head(remote, 'main') === head(repo), `push wrong: ${JSON.stringify(u1)}`)
    const u1b = await sync('push')
    expect(u1b?.ok && /Nothing to push/.test(u1b.message), `second push: ${JSON.stringify(u1b)}`)

    // Both sides moved: no merge, no push (never forced).
    g(other, 'pull', '-q')
    commitIn(other, 'd.txt', 'theirs\n', 'D')
    g(other, 'push', '-q')
    commitIn(repo, 'e.txt', 'mine\n', 'E')
    const mine = head(repo)
    const theirs = head(remote, 'main')
    const p5 = await sync('pull')
    expect(!p5?.ok && /Both sides/.test(p5?.error ?? '') && head(repo) === mine, `diverged pull not refused: ${JSON.stringify(p5)}`)
    const u2 = await sync('push')
    expect(!u2?.ok && /Pull first/.test(u2?.error ?? '') && head(remote, 'main') === theirs, `diverged push not refused: ${JSON.stringify(u2)}`)
    g(repo, 'reset', '-q', '--hard', 'origin/main')

    // A new branch: pushed and followed.
    expect((await call('git:branch', { projectId: id, repo, action: 'create', name: 'feat', switchTo: true })).data?.ok, 'branch not created')
    commitIn(repo, 'f.txt', 'feature\n', 'F')
    const u3 = await sync('push')
    expect(u3?.ok && /new there/.test(u3.message) && head(remote, 'feat') === head(repo) && g(repo, 'rev-parse', '--abbrev-ref', '@{u}').trim() === 'origin/feat', `new branch push wrong: ${JSON.stringify(u3)}`)
    expect(!fs.existsSync(marker), `a hook ran: ${fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : ''}`)

    const prisma = (await import('./database/client')).getPrisma()
    expect((await prisma.auditLog.count({ where: { action: 'git.pulled', targetId: id } })) === 2 && (await prisma.auditLog.count({ where: { action: 'git.pushed', targetId: id } })) === 2, 'pull/push audit wrong')

    // GitHub sign-in: the token goes only to the GitHub address, as a header, never into the repository.
    setHostingTestRoutes({ GITHUB: A.url })
    setGitHubTestBase(A.url)
    const added = (await call('hosting:add', { provider: 'GITHUB', token: TOKEN, label: 'Sync test GitHub' })).data
    connectionId = added?.connection?.id ?? ''
    expect(!!connectionId, `connection not added: ${JSON.stringify(added)}`)
    const pv = (await call('git:project', { projectId: id })).data
    expect(pv?.githubAccounts?.some((x: any) => x.id === connectionId) && !JSON.stringify(pv).includes(TOKEN), 'GitHub account not offered (or token shown)')
    fs.mkdirSync(authRepo)
    g(authRepo, 'init', '-q')
    commitIn(authRepo, 'x.txt', 'x\n', 'X')
    g(authRepo, 'remote', 'add', 'origin', `${A.url}/ddcc-auth/x.git`)
    const authId = (await call('projects:add', { path: authRepo, name: 'Auth App' })).data?.id
    const basic = 'basic ' + Buffer.from(`x-access-token:${TOKEN}`).toString('base64')
    seen.length = 0
    const a1 = (await call('git:remote', { projectId: authId, repo: authRepo, action: 'push', connectionId })).data
    const toA = seen.filter((x) => x.server === 'A' && x.url.startsWith('/ddcc-auth/'))
    expect(!a1?.ok && /not found/.test(a1?.error ?? '') && !a1.error.includes(TOKEN), `signed-in push to the stand-in: ${JSON.stringify(a1)}`)
    expect(toA.length > 0 && toA.every((x) => x.auth.toLowerCase() === basic.toLowerCase()), `token not sent as a header to GitHub: ${JSON.stringify(toA)}`)
    expect(!fs.readFileSync(join(authRepo, '.git', 'config'), 'utf8').includes('extraheader') && !fs.readFileSync(join(authRepo, '.git', 'config'), 'utf8').includes(TOKEN.slice(4)), 'token written into the repository settings')
    seen.length = 0
    await call('git:remote', { projectId: authId, repo: authRepo, action: 'fetch' })
    expect(seen.length > 0 && seen.every((x) => !x.auth), 'a header was sent without choosing a connection')
    g(authRepo, 'remote', 'set-url', 'origin', `${B.url}/elsewhere/x.git`)
    seen.length = 0
    await call('git:remote', { projectId: authId, repo: authRepo, action: 'fetch', connectionId })
    expect(seen.some((x) => x.server === 'B') && seen.every((x) => !x.auth), `token sent to another host: ${JSON.stringify(seen)}`)
    expect(!(await call('git:remote', { projectId: authId, repo: authRepo, action: 'fetch', connectionId: 'nope' })).data?.ok, 'unknown connection accepted')

    // Private repository download with the connection.
    safeExec.setGitTestConfig([`url.${A.url}/ddcc-auth/.insteadOf=https://github.com/ddcc-auth/`, 'protocol.http.allow=always'])
    fs.mkdirSync(join(base, 'downloads'))
    seen.length = 0
    const job = (await call('projects:clone', { url: 'https://github.com/ddcc-auth/private-one', branch: '', parentFolder: join(base, 'downloads'), folderName: 'private-one', connectionId })).data
    expect(job?.ok, `signed-in download not started: ${JSON.stringify(job)}`)
    let j: any = job?.job
    for (let i = 0; i < 120 && j?.state === 'running'; i++) {
      await sleep(250)
      j = (await call('projects:cloneJobs')).data?.find((x: any) => x.id === job.job.id)
    }
    const cloneReq = seen.filter((x) => x.server === 'A' && x.url.startsWith('/ddcc-auth/private-one'))
    expect(j?.state === 'failed' && /chosen GitHub connection/.test(j.message) && !j.message.includes(TOKEN), `signed-in download result: ${JSON.stringify(j)}`)
    expect(cloneReq.length > 0 && cloneReq.every((x) => x.auth.toLowerCase() === basic.toLowerCase()), `download did not sign in: ${JSON.stringify(cloneReq)}`)
    expect(!(await call('projects:clone', { url: 'https://gitlab.com/a/b', branch: '', parentFolder: join(base, 'downloads'), folderName: 'gl', connectionId })).data?.ok, 'GitHub token offered to GitLab')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    const uj = (await call('projects:clone', { url: 'https://github.com/ddcc-auth/x', branch: '', parentFolder: join(base, 'downloads'), folderName: 'ux', connectionId })).data
    expect(uj?.ok === false && /administrators/.test(uj.error ?? ''), `a user downloaded with the admin's connection: ${JSON.stringify(uj)}`)
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    // UI: Check for new commits, then Pull.
    expect((await call('git:branch', { projectId: id, repo, action: 'switch', name: 'main' })).data?.ok, 'switch back to main')
    commitIn(other, 'g.txt', 'later\n', 'G')
    g(other, 'push', '-q')
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=git-fetch]');
      })()`)
    }
    const uiMsg = async (re: RegExp): Promise<string> => {
      let t = ''
      for (let i = 0; i < 80 && !re.test(t); i++) {
        await sleep(250)
        t = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-remote-message]')?.textContent ?? ''`)
      }
      return t
    }
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-fetch]').click()`)
    const m1 = await uiMsg(/Checked/)
    expect(/1 commit to pull/.test(m1), `UI check: ${m1}`)
    let pullLabel = ''
    for (let i = 0; i < 40 && pullLabel !== 'Pull 1'; i++) {
      await sleep(250)
      pullLabel = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-pull]')?.textContent ?? ''`)
    }
    expect(pullLabel === 'Pull 1', `pull button label: ${pullLabel}`)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-pull]').click()`)
    const m2 = await uiMsg(/Pulled/)
    expect(/Pulled 1 commit/.test(m2) && fs.existsSync(join(repo, 'g.txt')), `UI pull: ${m2}`)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-remote-box]')?.scrollIntoView()`)
    await screenshot(win, 'git-sync')
  } finally {
    gitMod.setGitTestConfig([])
    safeExec.setGitTestConfig([])
    setGitHubTestBase(null)
    setHostingTestRoutes(null)
    if (connectionId) await call('hosting:remove', { id: connectionId, confirm: true }).catch(() => undefined)
    await call('auth:logout')
    A.srv.close()
    B.srv.close()
    const unlock = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) unlock(f)
        else fs.chmodSync(f, 0o666)
      }
    }
    try {
      await sleep(500)
      unlock(base)
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    } catch (e) {
      console.log(`git sync: test folder not removed: ${(e as Error).message}`)
    }
  }
  console.log(`SMOKE_GITSYNC ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 9 step 5: release tags – annotated, never moved or replaced, sent to the remote without force. */
async function smokeTestGitTag(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { pathToFileURL } = await import('node:url')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { findOnPath } = await import('./core/safe-exec')
  const gitMod = await import('./git/git')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = findOnPath('git')
  if (!git) {
    console.log('SMOKE_GITTAG issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-gittag-${process.pid}`)
  rmTemp(fs, base)
  const remotes = join(base, 'remotes')
  const remote = join(remotes, 'tag.git')
  const repo = join(base, 'tag-app')
  const other = join(base, 'other')
  const marker = join(base, 'HOOK-RAN.txt')
  fs.mkdirSync(remotes, { recursive: true })
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=NUL', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  const commitIn = (dir: string, file: string, text: string, msg: string): void => {
    fs.writeFileSync(join(dir, file), text)
    g(dir, 'add', '-A')
    g(dir, 'commit', '-q', '-m', msg)
  }
  try {
    g(base, 'init', '-q', '--bare', remote)
    g(base, 'clone', '-q', remote, repo)
    g(repo, 'config', 'user.name', 'Tag Tester')
    g(repo, 'config', 'user.email', 'tag@example.invalid')
    commitIn(repo, 'a.txt', 'one\n', 'First')
    g(repo, 'push', '-q', '-u', 'origin', 'main')
    g(repo, 'remote', 'set-url', 'origin', 'https://github.com/ddcc-tag/tag.git')
    for (const h of ['reference-transaction', 'pre-push', 'post-update']) fs.writeFileSync(join(repo, '.git', 'hooks', h), `#!/bin/sh\necho ${h} >> "${marker.replace(/\\/g, '/')}"\n`)
    gitMod.setGitTestConfig([`url.${pathToFileURL(remotes).href}/.insteadOf=https://github.com/ddcc-tag/`, 'protocol.file.allow=always'])

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: repo, name: 'Tag App' })).data?.id
    const tag = async (body: any): Promise<any> => (await call('git:tag', { projectId: id, repo, ...body })).data
    const rp = (dir: string, ref: string): string => {
      try {
        return g(dir, 'rev-parse', '--verify', '--quiet', ref).trim()
      } catch {
        return ''
      }
    }

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('git:tag', { projectId: id, repo, action: 'create', name: 'v9.9.9', message: 'x' })).ok, 'a user made a tag')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    for (const bad of ['-v1', 'a..b', 'with space', '', 'x.lock', 'v1^2', 'v1~1', 'v1:2']) expect(!(await tag({ action: 'create', name: bad, message: 'note' })).ok, `bad tag name accepted: "${bad}"`)
    expect(!(await tag({ action: 'create', name: 'v1.0.0', message: '  ' })).ok, 'tag without a note accepted')
    const first = rp(repo, 'HEAD')
    const t1 = await tag({ action: 'create', name: 'v1.0.0', message: 'First release', push: false })
    expect(t1?.ok && /Tagged .* as v1\.0\.0\.$/.test(t1.message) && g(repo, 'cat-file', '-t', 'v1.0.0').trim() === 'tag' && rp(repo, 'v1.0.0^{commit}') === first && !rp(remote, 'refs/tags/v1.0.0'), `tag wrong: ${JSON.stringify(t1)}`)
    let v = (await call('git:project', { projectId: id })).data?.repos?.[0]
    expect(v?.tags?.[0]?.name === 'v1.0.0' && v.tags[0].message === 'First release' && v.tags[0].atHead === true, `tag list wrong: ${JSON.stringify(v?.tags)}`)
    commitIn(repo, 'b.txt', 'two\n', 'Second')
    const dup = await tag({ action: 'create', name: 'v1.0.0', message: 'again' })
    expect(!dup?.ok && /never moves/.test(dup?.error ?? '') && rp(repo, 'v1.0.0^{commit}') === first, `existing tag moved or accepted: ${JSON.stringify(dup)}`)

    // Send an existing tag; make and send in one go (the branch commit is not pushed with it).
    const s1 = await tag({ action: 'push', name: 'v1.0.0' })
    expect(s1?.ok && /Sent v1\.0\.0 to origin/.test(s1.message) && rp(remote, 'refs/tags/v1.0.0^{commit}') === first, `send wrong: ${JSON.stringify(s1)}`)
    expect(!(await tag({ action: 'push', name: 'v7.7.7' })).ok, 'sent a tag that does not exist')
    fs.writeFileSync(join(repo, 'a.txt'), 'unsaved\n')
    const t2 = await tag({ action: 'create', name: 'v1.1.0', message: 'Second release', push: true })
    expect(t2?.ok && /Uncommitted changes are not part of it/.test(t2.message) && /Sent v1\.1\.0/.test(t2.message) && rp(remote, 'refs/tags/v1.1.0^{commit}') === rp(repo, 'HEAD'), `create+send wrong: ${JSON.stringify(t2)}`)
    g(repo, 'checkout', '--', 'a.txt')

    // The remote already has v2.0.0 on another commit: never replaced.
    g(base, 'clone', '-q', remote, other)
    commitIn(other, 'c.txt', 'theirs\n', 'Theirs')
    g(other, 'tag', '-a', '-m', 'their v2', 'v2.0.0')
    g(other, 'push', '-q', 'origin', 'v2.0.0')
    const theirs = rp(remote, 'refs/tags/v2.0.0')
    const t3 = await tag({ action: 'create', name: 'v2.0.0', message: 'Mine', push: true })
    expect(t3?.ok && /Not sent: origin already has a tag called v2\.0\.0/.test(t3.message) && rp(remote, 'refs/tags/v2.0.0') === theirs && !!rp(repo, 'refs/tags/v2.0.0'), `remote tag replaced or wrong message: ${JSON.stringify(t3)}`)
    const s2 = await tag({ action: 'push', name: 'v2.0.0' })
    expect(!s2?.ok && /does not replace/.test(s2?.error ?? '') && rp(remote, 'refs/tags/v2.0.0') === theirs, `second send replaced: ${JSON.stringify(s2)}`)
    expect(!fs.existsSync(marker), `a hook ran: ${fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8') : ''}`)

    const prisma = (await import('./database/client')).getPrisma()
    const made = await prisma.auditLog.count({ where: { action: 'git.tagged', targetId: id } })
    const sent = await prisma.auditLog.count({ where: { action: 'git.tagPushed', targetId: id } })
    expect(made === 3 && sent === 2, `tag audit wrong: ${made} made, ${sent} sent`)

    // UI: "next patch" button, release note, Tag this version (sent to origin).
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=git-tag-list] [data-tag="v2.0.0"]');
      })()`)
    }
    const patchLabel: string = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-tag-patch]')?.textContent ?? ''`)
    expect(patchLabel === 'v2.0.1', `next patch suggestion: ${patchLabel}`)
    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-testid=git-tag-patch]').click();
      const n = document.querySelector('[data-testid=git-tag-note]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(n, 'Small fixes');
      n.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await sleep(300)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-tag-create]').click()`)
    let shown = ''
    for (let i = 0; i < 80 && !/Sent|Not sent|already|Git/.test(shown); i++) {
      await sleep(250)
      shown = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-tag-message]')?.textContent ?? ''`)
    }
    expect(/Tagged .* as v2\.0\.1\. Sent v2\.0\.1 to origin/.test(shown) && !!rp(remote, 'refs/tags/v2.0.1'), `UI tag wrong: ${shown}`)
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=git-tags]')?.scrollIntoView()`)
    await screenshot(win, 'git-tags')
  } finally {
    gitMod.setGitTestConfig([])
    await call('auth:logout')
    const unlock = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) unlock(f)
        else fs.chmodSync(f, 0o666)
      }
    }
    try {
      await sleep(500)
      unlock(base)
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    } catch (e) {
      console.log(`git tag: test folder not removed: ${(e as Error).message}`)
    }
  }
  console.log(`SMOKE_GITTAG ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 13 step 1: deployment planner – kinds, suitable hosts, provider facts before anything is deployed. */
async function smokeTestDeployPlan(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { DEPLOY_TARGETS } = await import('../shared/deploy')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-deployplan-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  const pkg = (name: string, deps: Record<string, string>, scripts: Record<string, string> = { build: 'x', start: 'x' }): string => JSON.stringify({ name, scripts, dependencies: deps })
  const prisma = (await import('./database/client')).getPrisma()
  let dbId = ''
  let secretId = ''
  try {
    // Provider facts: every field filled, links where a provider has them, and no prices anywhere.
    for (const t of DEPLOY_TARGETS) {
      for (const f of ['label', 'method', 'costs', 'freeTier', 'limits', 'commercialUse', 'credentials', 'cannot', 'checked'] as const) expect(String(t[f]).trim().length > 10 || f === 'label', `${t.key}: ${f} empty`)
      if (t.key !== 'VPS') expect(/^https:\/\//.test(t.pricingUrl) && /^https:\/\//.test(t.termsUrl), `${t.key}: links missing`)
      expect(!/[$€£¥₹]\s?\d|\d\s?(USD|EUR|GBP|LKR|dollars?|euros?)\b|\b(USD|EUR|GBP|LKR|Rs\.?)\s?\d/i.test(JSON.stringify(t)), `${t.key}: looks like a price`)
      expect(!/unlimited/i.test(JSON.stringify(t)), `${t.key}: says unlimited`)
    }
    put('site/index.html', '<h1>hi</h1>')
    put('web/package.json', pkg('web', { vite: '5', react: '18' }))
    put('docs-next/package.json', pkg('docs-next', { next: '15', react: '19' }))
    put('docs-next/next.config.mjs', "export default { output: 'export' }\n")
    put('api/package.json', pkg('api', { express: '4' }))
    put('shop/composer.json', JSON.stringify({ name: 'me/shop', require: { php: '>=8' } }))
    put('shop/index.php', '<?php echo 1;')
    put('desk/package.json', pkg('desk', { electron: '30' }))

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: base, name: 'Deploy Plan' })).data?.id
    expect(!!id, 'project not added')
    const secret = await prisma.secret.create({ data: { scope: 'smoke', name: `deployplan-${process.pid}`, encryptedValue: new Uint8Array([1]) } })
    secretId = secret.id
    dbId = (await prisma.projectDatabase.create({ data: { projectId: id, label: 'Plan DB', database: `deployplan_${process.pid}`, username: 'u', secretId } })).id

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('deploy:plan', { projectId: id })).ok, 'a user read the deployment plan')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    const plan = (await call('deploy:plan', { projectId: id })).data
    const byName = (n: string): any => plan?.apps?.find((a: any) => a.name === n || a.name.startsWith(n))
    const want: Array<[string, string]> = [
      ['site', 'static'],
      ['web', 'static-build'],
      ['docs-next', 'static-build'],
      ['api', 'node-server'],
      ['shop', 'other-server'],
      ['desk', 'not-web']
    ]
    for (const [n, k] of want) expect(byName(n)?.kind === k, `${n}: kind ${byName(n)?.kind} (apps: ${plan?.apps?.map((a: any) => `${a.name}=${a.framework}/${a.kind}`).join(', ')})`)
    const fit = (n: string, key: string): string => byName(n)?.targets?.find((t: any) => t.key === key)?.fit
    expect(fit('web', 'CLOUDFLARE_PAGES') === 'good' && fit('web', 'GITHUB_PAGES') === 'good' && fit('web', 'VERCEL') === 'good', 'static build fits wrong')
    expect(fit('api', 'GITHUB_PAGES') === 'no' && fit('api', 'VERCEL') === 'changes' && fit('api', 'VPS') === 'good', 'node server fits wrong')
    expect(fit('shop', 'VERCEL') === 'no' && fit('shop', 'NETLIFY') === 'no' && fit('shop', 'VPS') === 'good', 'php fits wrong')
    expect(byName('desk')?.targets?.every((t: any) => t.fit === 'no'), 'desktop app offered a web host')
    expect(byName('docs-next')?.outputDir === 'out' && byName('web')?.outputDir === 'dist', 'output folders wrong')
    expect(plan?.localDatabases?.length === 1 && byName('api')?.notes?.some((n: string) => /cannot reach it/.test(n)) && !byName('web')?.notes?.some((n: string) => /cannot reach it/.test(n)), `database note wrong: ${JSON.stringify(plan?.localDatabases)}`)

    // UI: the section, a target, and the facts shown before anything is deployed.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await win.webContents.executeJavaScript(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=deploy-app][data-kind=node-server]');
      })()`)
    }
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=deploy-app][data-kind=static-build] [data-target=VERCEL]').click()`)
    await sleep(400)
    const facts: string = await win.webContents.executeJavaScript(`document.querySelector('[data-testid=deploy-facts]')?.textContent ?? ''`)
    for (const label of ['Deployment method', 'Costs', 'Free tier', 'Storage and bandwidth', 'Commercial use', 'Credentials needed', 'non-commercial', 'vercel.com/pricing']) expect(facts.includes(label), `facts missing "${label}"`)
    expect((await win.webContents.executeJavaScript(`document.querySelectorAll('[data-testid=deploy-app][data-kind=not-web] [data-testid=deploy-target]').length`)) === 0, 'desktop app shows hosts in the UI')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=deploy-facts]')?.scrollIntoView({ block: 'center' })`)
    await screenshot(win, 'deploy-plan')
  } finally {
    if (dbId) await prisma.projectDatabase.delete({ where: { id: dbId } }).catch(() => undefined)
    if (secretId) await prisma.secret.delete({ where: { id: secretId } }).catch(() => undefined)
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_DEPLOYPLAN ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** The owner's three parts as main tabs (Web manager, Setup, Marketing); Details in tabs; apps grouped Admin / User / Backend. */
async function smokeTestLayout(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const js = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-layout-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  try {
    put('admin/package.json', JSON.stringify({ name: 'admin', scripts: { build: 'x' }, dependencies: { vite: '5', react: '18' } }))
    put('frontend/package.json', JSON.stringify({ name: 'frontend', scripts: { build: 'x' }, dependencies: { vite: '5', react: '18' } }))
    put('backend/package.json', JSON.stringify({ name: 'backend', scripts: { start: 'x' }, dependencies: { express: '4' } }))
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: base, name: 'Layout Shop' })).data?.id
    const d = (await call('projects:detail', { id })).data
    for (const a of d?.apps ?? []) {
      const role = a.name.startsWith('admin') ? 'ADMIN' : a.name.startsWith('front') ? 'USER' : 'BACKEND'
      if (a.role !== role) await call('projects:updateApp', { id: a.id, name: a.name, role, port: a.port, startOrder: a.startOrder, startScript: a.startScript, buildScript: a.buildScript, ownsMigrations: false, needs: [] })
    }
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 240 && !ready; i++) {
      await sleep(250)
      ready = await js(`!!document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-web]')`)
    }
    expect((await js(`[...document.querySelectorAll('[data-testid=part-tabs] button')].map(b => b.textContent).join('|')`)) === 'Setup|Web manager|Marketing', 'the three part tabs are not there in the order Setup, Web manager, Marketing')
    const visibleTabs = async (): Promise<string> => js(`[...document.querySelectorAll('[data-testid=admin-tab-group]:not(.hidden) button')].map(b => b.textContent).join('|')`)
    expect((await visibleTabs()) === 'Overview|Projects|Running apps|Databases|Websites|Security|Products|Marketplace', `web manager pages: ${await visibleTabs()}`)
    await js(`document.querySelector('[data-testid=part-tab-setup]').click()`)
    await sleep(500)
    expect((await visibleTabs()) === 'System|Computers|Resources|Backups|Users|Plans|Payments', `setup pages: ${await visibleTabs()}`)
    expect(await js(`!!document.querySelector('[data-testid=system-panel], [data-testid=computer-check]')`), 'setup did not open the System page')
    await js(`document.querySelector('[data-testid=part-tab-marketing]').click()`)
    await sleep(500)
    const mk: string = await js(`document.querySelector('[data-testid=marketing-status]')?.textContent ?? ''`)
    expect(/Steps 1 to 5 are ready/.test(mk) && /not built yet/.test(mk) && (await js(`!!document.querySelector('[data-testid=traffic-panel]')`)), `marketing page wrong: ${mk}`)
    await screenshot(win, 'parts-marketing')
    // Going back to Setup returns to the page last open there; a hidden page button still opens its part.
    await js(`[...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Payments').click()`)
    await sleep(400)
    expect(await js(`document.querySelector('[data-testid=part-tab-setup]').className.includes('border-sky-500')`), 'opening Payments did not switch to Setup')
    await js(`document.querySelector('[data-testid=part-tab-web]').click()`)
    await sleep(300)
    await js(`document.querySelector('[data-testid=part-tab-setup]').click()`)
    await sleep(300)
    expect(await js(`[...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Payments').className.includes('border-sky-500')`), 'Setup did not come back to Payments')

    // Project details: tabs, and apps under Admin panel / User app / Backend.
    const prisma = (await import('./database/client')).getPrisma()
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id } })).slug
    ready = false
    for (let i = 0; i < 240 && !ready; i++) {
      await sleep(250)
      ready = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return document.querySelectorAll('[data-testid=deploy-role-group]').length === 3;
      })()`)
    }
    expect((await js(`[...document.querySelectorAll('[data-testid=detail-tabs] button')].map(b => b.textContent).join('|')`)) === 'Overview & ready to run|Apps|Data & code|Version control|Build|Publish online', `details tabs wrong: ${await js(`[...document.querySelectorAll('[data-testid=detail-tabs] button')].map(b => b.textContent).join('|')`)}`)
    expect((await js(`[...document.querySelectorAll('[data-testid=apps-role-group]')].map(g => g.dataset.role).join()`)) === 'ADMIN,USER,BACKEND', 'apps not grouped Admin/User/Backend')
    expect((await js(`[...document.querySelectorAll('[data-testid=deploy-role-group]')].map(g => g.dataset.role).join()`)) === 'ADMIN,USER,BACKEND', 'publish list not grouped')
    expect(await js(`document.querySelector('[data-testid=detail-panel-apps]').classList.contains('hidden') && !document.querySelector('[data-testid=detail-panel-overview]').classList.contains('hidden')`), 'details does not open on Overview')
    await js(`document.querySelector('[data-testid=detail-tab-apps]').click()`)
    await sleep(400)
    expect(await js(`!document.querySelector('[data-testid=detail-panel-apps]').classList.contains('hidden') && document.querySelector('[data-testid=detail-panel-overview]').classList.contains('hidden')`), 'Apps tab did not show')
    await screenshot(win, 'details-apps-tab')
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_LAYOUT ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 6 fix: nothing an app started keeps running after Stop – also when its first program ended (orphaned workers). */
async function smokeTestOrphans(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  if (process.platform !== 'win32') {
    console.log('SMOKE_ORPHANS ok')
    return []
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const tag = `ddccorph${process.pid}`
  const base = join(tmpdir(), `ddcc-orphans-${process.pid}`)
  rmTemp(fs, base)
  const ps = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  /** Processes whose command line contains the tag (only this test's programs). */
  const alive = (): number[] =>
    execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${tag}*' -and $_.Name -eq 'node.exe' } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8', windowsHide: true })
      .split(/\s+/)
      .filter(Boolean)
      .map(Number)
  const freePort = (): Promise<number> =>
    new Promise((resolve) => {
      const srv = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (srv.address() as { port: number }).port
        srv.close(() => resolve(p))
      })
    })
  const appIds: string[] = []
  try {
    // A: launcher starts a worker that serves the port, then ends after 30 s (the worker is left without its parent).
    const a = join(base, 'leaves-worker')
    fs.mkdirSync(a, { recursive: true })
    fs.writeFileSync(join(a, 'package.json'), JSON.stringify({ name: 'leaves-worker', scripts: { start: `node launcher-${tag}.js` } }))
    fs.writeFileSync(join(a, `launcher-${tag}.js`), `const { spawn } = require('child_process')\nspawn(process.execPath, [__dirname + '/worker-${tag}.js'], { stdio: 'ignore', env: process.env, detached: true }).unref()\nsetTimeout(() => process.exit(0), 30000)\n`)
    fs.writeFileSync(join(a, `worker-${tag}.js`), "require('http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')\n")
    // B: a worker tree that stays; stopped right after starting (the moment a starting program could slip through).
    const b = join(base, 'quick-stop')
    fs.mkdirSync(b, { recursive: true })
    fs.writeFileSync(join(b, 'package.json'), JSON.stringify({ name: 'quick-stop', scripts: { start: `node main-${tag}.js` } }))
    fs.writeFileSync(join(b, `main-${tag}.js`), `const { spawn } = require('child_process')\nspawn(process.execPath, [__dirname + '/sub-${tag}.js'], { stdio: 'ignore', detached: true }).unref()\nrequire('http').createServer((q, s) => s.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')\n`)
    fs.writeFileSync(join(b, `sub-${tag}.js`), 'setInterval(() => {}, 1000)\n')

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const prep = async (path: string, name: string): Promise<string> => {
      const pid = (await call('projects:add', { path, name })).data?.id
      const app = (await call('projects:detail', { id: pid })).data.apps[0]
      await call('projects:updateApp', { id: app.id, name: app.name, role: app.role, port: await freePort(), startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: false, needs: [] })
      await call('projects:approveCommands', { id: app.id, approve: true })
      appIds.push(app.id)
      return app.id
    }
    const idA = await prep(a, 'Orphans A')
    const idB = await prep(b, 'Orphans B')
    const status = async (id: string): Promise<string> => (await call('runner:status', { appIds: [id] })).data?.[0]?.status

    expect((await call('runner:start', { appId: idA })).data?.ok, 'A did not start')
    let st = ''
    for (let i = 0; i < 60 && st !== 'running'; i++) {
      await sleep(250)
      st = await status(idA)
    }
    expect(alive().length >= 2, `A: launcher and worker not both running: ${alive().length}`)
    // The launcher ends by itself; the worker it left must be ended too.
    for (let i = 0; i < 120 && alive().some(Boolean); i++) await sleep(500)
    const leftA = alive()
    expect(leftA.length === 0, `A: ${leftA.length} program(s) left running after the app ended (${leftA.join(', ')})`)

    for (let round = 0; round < 3; round++) {
      expect((await call('runner:start', { appId: idB })).data?.ok, `B did not start (round ${round})`)
      await sleep(round * 400)
      await call('runner:stop', { appId: idB })
      await sleep(800)
      const leftB = alive()
      expect(leftB.length === 0, `B round ${round}: ${leftB.length} program(s) left running after Stop`)
      if (leftB.length) execFileSync(ps, ['-NoProfile', '-Command', `Stop-Process -Id ${leftB.join(',')} -Force`], { windowsHide: true })
    }
  } finally {
    for (const id of appIds) await call('runner:stop', { appId: id }).catch(() => undefined)
    const left = alive()
    if (left.length) execFileSync(ps, ['-NoProfile', '-Command', `Stop-Process -Id ${left.join(',')} -Force`], { windowsHide: true })
    await call('auth:logout')
    await sleep(500)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  }
  console.log(`SMOKE_ORPHANS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 13 step 2: link an app to a hosting project, deploy through Git after confirmation, follow it, history. */
async function smokeTestDeployGit(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const js = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { pathToFileURL } = await import('node:url')
  const { execFileSync } = await import('node:child_process')
  const { tmpdir } = await import('node:os')
  const { findOnPath } = await import('./core/safe-exec')
  const gitMod = await import('./git/git')
  const { setHostingTestRoutes } = await import('./hosting/hosting-api')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const git = findOnPath('git')
  if (!git) {
    console.log('SMOKE_DEPLOYGIT issues')
    return ['git not installed on the test computer']
  }
  const base = join(tmpdir(), `ddcc-deploygit-${process.pid}`)
  rmTemp(fs, base)
  const remotes = join(base, 'remotes')
  const remote = join(remotes, 'shop.git')
  const repo = join(base, 'shop-web')
  fs.mkdirSync(remotes, { recursive: true })
  const g = (cwd: string, ...args: string[]): string =>
    execFileSync(git, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', '-c', 'core.hooksPath=NUL', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', windowsHide: true })
  const commitIn = (file: string, text: string, msg: string): void => {
    fs.writeFileSync(join(repo, file), text)
    g(repo, 'add', '-A')
    g(repo, 'commit', '-q', '-m', msg)
  }
  const rp = (dir: string, ref: string): string => {
    try {
      return g(dir, 'rev-parse', '--verify', '--quiet', ref).trim()
    } catch {
      return ''
    }
  }
  // Stand-in for the Vercel API: a deployment appears for each commit that reaches main on the "GitHub" remote.
  const TOKEN = 'vercel_' + 'DeployTest'.repeat(3)
  const failCommits = new Set<string>()
  const polls = new Map<string, number>()
  let authSeen = true
  const srv = http.createServer((q, s) => {
    if (q.headers.authorization !== `Bearer ${TOKEN}`) authSeen = false
    const u = new URL(q.url ?? '/', 'http://x')
    const json = (o: unknown): void => {
      s.writeHead(200, { 'Content-Type': 'application/json' })
      s.end(JSON.stringify(o))
    }
    if (u.pathname === '/v2/user') return json({ user: { username: 'deployer' } })
    if (u.pathname === '/v2/teams') return json({ teams: [] })
    if (u.pathname === '/v9/projects') return json({ projects: [{ id: 'prj_shop', name: 'shop-web', framework: 'vite' }] })
    if (u.pathname === '/v9/projects/prj_shop') return json({ id: 'prj_shop', link: { productionBranch: 'main' } })
    if (u.pathname === '/v6/deployments' && u.searchParams.get('projectId') === 'prj_shop') {
      const deployments: unknown[] = []
      for (const branch of ['main', 'dev']) {
        const sha = rp(remote, `refs/heads/${branch}`)
        if (!sha) continue
        const n = (polls.get(sha) ?? 0) + 1
        polls.set(sha, n)
        const state = n < 3 ? 'BUILDING' : failCommits.has(sha) ? 'ERROR' : 'READY'
        deployments.push({ uid: `dpl_${sha.slice(0, 8)}`, url: `shop-web-${sha.slice(0, 6)}.vercel.app`, readyState: state, created: Date.now(), target: branch === 'main' ? 'production' : null, meta: { githubCommitSha: sha, githubCommitRef: branch } })
      }
      return json({ deployments })
    }
    s.writeHead(404)
    s.end('{}')
  })
  const apiUrl: string = await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(srv.address() as { port: number }).port}`)))
  let connectionId = ''
  try {
    g(base, 'init', '-q', '--bare', remote)
    g(base, 'clone', '-q', remote, repo)
    fs.writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'shop-web', scripts: { build: 'vite build' }, dependencies: { vite: '5', react: '18' } }))
    g(repo, 'add', '-A')
    g(repo, 'commit', '-q', '-m', 'Start')
    g(repo, 'push', '-q', '-u', 'origin', 'main')
    g(repo, 'remote', 'set-url', 'origin', 'https://github.com/ddcc-deploy/shop.git')
    gitMod.setGitTestConfig([`url.${pathToFileURL(remotes).href}/.insteadOf=https://github.com/ddcc-deploy/`, 'protocol.file.allow=always'])
    setHostingTestRoutes({ VERCEL: apiUrl })

    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: repo, name: 'Shop Web' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    connectionId = (await call('hosting:add', { provider: 'VERCEL', token: TOKEN, label: 'Deploy test Vercel' })).data?.connection?.id ?? ''
    expect(!!appId && !!connectionId, 'setup failed')

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    for (const ch of ['deploy:resources', 'deploy:link', 'deploy:view', 'deploy:prepare', 'deploy:start']) expect(!(await call(ch, { appId, projectId, connectionId, target: 'VERCEL' })).ok, `a user could call ${ch}`)
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    const res = (await call('deploy:resources', { connectionId, target: 'VERCEL' })).data
    expect(res?.ok && res.resources?.[0]?.id === ':prj_shop', `resources: ${JSON.stringify(res)}`)
    expect(!(await call('deploy:resources', { connectionId, target: 'NETLIFY' })).data?.ok, 'a Vercel token was used for Netlify')
    expect(!(await call('deploy:link', { appId, target: 'VERCEL', connectionId, resourceId: ':prj_other' })).data?.ok, 'linked a project the token cannot see')
    expect(!(await call('deploy:prepare', { appId })).data?.ok, 'prepared without a link')
    const ln = (await call('deploy:link', { appId, target: 'VERCEL', connectionId, resourceId: ':prj_shop' })).data
    expect(ln?.ok, `link failed: ${JSON.stringify(ln)}`)
    let view = (await call('deploy:view', { projectId })).data?.find((v: any) => v.appId === appId)
    expect(view?.link?.resourceName === 'shop-web' && view.link.productionBranch === 'main' && !JSON.stringify(view).includes(TOKEN), `link view wrong: ${JSON.stringify(view?.link)}`)

    const waitState = async (want: RegExp): Promise<any> => {
      let h: any = null
      for (let i = 0; i < 120 && !want.test(h?.state ?? ''); i++) {
        await sleep(250)
        h = (await call('deploy:view', { projectId })).data?.find((v: any) => v.appId === appId)?.history?.[0]
      }
      return h
    }

    // 1. Production deployment: confirm, push, follow until ready.
    commitIn('a.txt', 'one\n', 'Feature one')
    const p1 = (await call('deploy:prepare', { appId })).data
    expect(p1?.ok && p1.prep.production === true && p1.prep.toPush === 1 && p1.prep.branch === 'main' && p1.prep.remote === 'origin', `prepare wrong: ${JSON.stringify(p1)}`)
    expect(!(await call('deploy:start', { token: p1.prep.token, acceptTerms: false })).data?.ok, 'started without accepting the terms')
    expect(!(await call('deploy:start', { token: 'made-up', acceptTerms: true })).data?.ok, 'started with a made-up token')
    expect(rp(remote, 'refs/heads/main') !== rp(repo, 'HEAD'), 'pushed before confirmation')
    const s1 = (await call('deploy:start', { token: p1.prep.token, acceptTerms: true })).data
    expect(s1?.ok && s1.deployment.state === 'pushing', `start wrong: ${JSON.stringify(s1)}`)
    expect(!(await call('deploy:start', { token: p1.prep.token, acceptTerms: true })).data?.ok, 'the same confirmation was used twice')
    const h1 = await waitState(/ready|error|timeout|unknown/)
    expect(h1?.state === 'ready' && h1.production && /^https:\/\/shop-web-/.test(h1.url ?? '') && /Live/.test(h1.message ?? '') && rp(remote, 'refs/heads/main') === rp(repo, 'HEAD'), `deployment 1: ${JSON.stringify(h1)}`)

    // 2. A failing build is reported as failed.
    commitIn('b.txt', 'two\n', 'Broken')
    failCommits.add(rp(repo, 'HEAD'))
    const p2 = (await call('deploy:prepare', { appId })).data
    await call('deploy:start', { token: p2.prep.token, acceptTerms: true })
    const h2 = await waitState(/ready|error|timeout|unknown/)
    expect(h2?.state === 'error' && /failed/.test(h2.message ?? ''), `failed build not reported: ${JSON.stringify(h2)}`)

    // 3. The repository changed after confirming: refused, nothing pushed.
    commitIn('c.txt', 'three\n', 'Three')
    const p3 = (await call('deploy:prepare', { appId })).data
    commitIn('d.txt', 'four\n', 'Four')
    const s3 = (await call('deploy:start', { token: p3.prep.token, acceptTerms: true })).data
    expect(!s3?.ok && /changed/.test(s3?.error ?? '') && rp(remote, 'refs/heads/main') !== rp(repo, 'HEAD'), `changed repository not refused: ${JSON.stringify(s3)}`)

    // 4. Another branch: the confirmation says preview, not production.
    g(repo, 'switch', '-q', '-c', 'dev')
    const p4 = (await call('deploy:prepare', { appId })).data
    expect(p4?.ok && p4.prep.production === false && p4.prep.toPush === null && p4.prep.warnings.some((w: string) => /preview/.test(w)), `preview not explained: ${JSON.stringify(p4)}`)
    g(repo, 'switch', '-q', 'main')

    // 5. A deployment left "in progress" by an earlier DDCC run is marked as not followed.
    const prisma = (await import('./database/client')).getPrisma()
    const stale = await prisma.deployment.create({ data: { appId, target: 'VERCEL', resourceName: 'shop-web', branch: 'main', commit: 'abc1234', state: 'building', createdAt: new Date(Date.now() - 3600_000) } })
    view = (await call('deploy:view', { projectId })).data?.find((v: any) => v.appId === appId)
    expect(view?.history?.find((h: any) => h.id === stale.id)?.state === 'unknown', 'stale deployment not marked')
    expect(authSeen, 'the API was called without the token')
    const audits = await prisma.auditLog.count({ where: { action: { in: ['deploy.linked', 'deploy.started', 'deploy.finished'] }, targetId: appId } })
    expect(audits === 5, `deploy audit count ${audits}`)

    // 6. UI: Publish online → Deploy… → facts and confirmation → Deploy now → Ready.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=deploy-prepare]');
      })()`)
    }
    await js(`document.querySelector('[data-testid=detail-tab-publish]').click()`)
    await js(`document.querySelector('[data-testid=deploy-prepare]').click()`)
    let confirmText = ''
    for (let i = 0; i < 40 && !confirmText; i++) {
      await sleep(250)
      confirmText = await js(`document.querySelector('[data-testid=deploy-confirm]')?.textContent ?? ''`)
    }
    expect(/production \(the live site\)/.test(confirmText) && /Commercial use/.test(confirmText) && /non-commercial/.test(confirmText) && /vercel\.com\/pricing/.test(confirmText), `confirmation text: ${confirmText.slice(0, 300)}`)
    expect(await js(`document.querySelector('[data-testid=deploy-start]').disabled`), 'Deploy now enabled before accepting')
    await js(`document.querySelector('[data-testid=deploy-accept]').click()`)
    await sleep(200)
    await screenshot(win, 'deploy-confirm')
    const rowsBefore: number = await js(`document.querySelectorAll('[data-testid=deploy-row]').length`)
    await js(`document.querySelector('[data-testid=deploy-start]').click()`)
    let top = ''
    for (let i = 0; i < 160 && !/ready|error|timeout/.test(top); i++) {
      await sleep(250)
      top = await js(`document.querySelectorAll('[data-testid=deploy-row]').length > ${rowsBefore} ? document.querySelector('[data-testid=deploy-row]').dataset.state : ''`)
    }
    expect(top === 'ready' && rp(remote, 'refs/heads/main') === rp(repo, 'HEAD'), `UI deployment: ${top}`)
    await js(`document.querySelector('[data-testid=deploy-history]')?.scrollIntoView({ block: 'center' })`)
    await screenshot(win, 'deploy-history')
  } finally {
    gitMod.setGitTestConfig([])
    setHostingTestRoutes(null)
    if (connectionId) await call('hosting:remove', { id: connectionId, confirm: true }).catch(() => undefined)
    await call('auth:logout')
    srv.close()
    const unlock = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = join(dir, e.name)
        if (e.isDirectory()) unlock(f)
        else fs.chmodSync(f, 0o666)
      }
    }
    try {
      await sleep(500)
      unlock(base)
      fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 })
    } catch (e) {
      console.log(`deploy git: test folder not removed: ${(e as Error).message}`)
    }
  }
  console.log(`SMOKE_DEPLOYGIT ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 13 step 3: direct upload of a built folder to Netlify / Cloudflare Pages – after confirmation, secrets never sent. */
async function smokeTestDeployUpload(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const js = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { createHash } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const { blake3 } = await import('hash-wasm')
  const { setHostingTestRoutes } = await import('./hosting/hosting-api')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-upload-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  const NTOKEN = 'nfp_' + 'UploadTest'.repeat(3)
  const CTOKEN = 'cf_' + 'UploadTest'.repeat(3)
  // What the stand-in received.
  const got = { nDrafts: [] as boolean[], nDigests: {} as Record<string, string>, nPut: new Map<string, string>(), cfUploaded: new Map<string, string>(), cfManifest: '', cfForm: '', badAuth: [] as string[] }
  const nKnown = new Set<string>()
  let nReadyAfter = 0
  let cfPolls = 0
  const srv = http.createServer((q, s) => {
    const chunks: Buffer[] = []
    q.on('data', (c: Buffer) => chunks.push(c))
    q.on('end', () => {
      const body = Buffer.concat(chunks)
      const u = new URL(q.url ?? '/', 'http://x')
      const auth = String(q.headers.authorization ?? '')
      const json = (o: unknown, code = 200): void => {
        s.writeHead(code, { 'Content-Type': 'application/json' })
        s.end(JSON.stringify(o))
      }
      const p = u.pathname
      if (p.startsWith('/api/v1')) {
        if (auth !== `Bearer ${NTOKEN}`) got.badAuth.push(p)
        if (p === '/api/v1/user') return json({ full_name: 'Uploader' })
        if (p === '/api/v1/sites') return json([{ id: 'site1', name: 'shop-site', ssl_url: 'https://shop-site.netlify.app' }])
        if (p === '/api/v1/sites/site1') return json({ id: 'site1', build_settings: { repo_branch: 'main' } })
        if (p === '/api/v1/sites/site1/deploys' && q.method === 'POST') {
          const b = JSON.parse(body.toString('utf8'))
          got.nDrafts.push(b.draft === true)
          got.nDigests = b.files
          nReadyAfter = 2
          return json({ id: `dep${got.nDrafts.length}`, required: [...new Set(Object.values(b.files as Record<string, string>))].filter((h) => !nKnown.has(h)) })
        }
        const m = /^\/api\/v1\/deploys\/(dep\d+)\/files\/(.+)$/.exec(p)
        if (m && q.method === 'PUT') {
          got.nPut.set(decodeURIComponent(m[2]!), createHash('sha1').update(body).digest('hex'))
          return json({})
        }
        if (p === '/api/v1/sites/site1/deploys') {
          nReadyAfter--
          return json(got.nDrafts.map((d, i) => ({ id: `dep${i + 1}`, state: i + 1 < got.nDrafts.length || nReadyAfter <= 0 ? 'ready' : 'processing', deploy_ssl_url: `https://dep${i + 1}--shop-site.netlify.app`, context: d ? 'deploy-preview' : 'production' })).reverse())
        }
      }
      if (p.startsWith('/client/v4')) {
        const jwtCall = p.startsWith('/client/v4/pages/assets')
        if (auth !== (jwtCall ? 'Bearer JWT123' : `Bearer ${CTOKEN}`)) got.badAuth.push(p)
        if (p === '/client/v4/zones') return json({ success: true, result: [{ account: { name: 'Acc' } }] })
        if (p === '/client/v4/accounts') return json({ result: [{ id: 'acc1', name: 'Acc' }] })
        if (p === '/client/v4/accounts/acc1/pages/projects') return json({ result: [{ name: 'docs', production_branch: 'main', subdomain: 'docs.pages.dev' }] })
        if (p === '/client/v4/accounts/acc1/pages/projects/docs') return json({ result: { production_branch: 'main' } })
        if (p === '/client/v4/accounts/acc1/pages/projects/docs/upload-token') return json({ result: { jwt: 'JWT123' } })
        if (p === '/client/v4/pages/assets/check-missing') return json({ result: JSON.parse(body.toString('utf8')).hashes })
        if (p === '/client/v4/pages/assets/upload') {
          for (const it of JSON.parse(body.toString('utf8'))) got.cfUploaded.set(it.key, it.value)
          return json({ success: true })
        }
        if (p === '/client/v4/pages/assets/upsert-hashes') return json({ success: true })
        if (p === '/client/v4/accounts/acc1/pages/projects/docs/deployments' && q.method === 'POST') {
          got.cfForm = body.toString('utf8')
          const mm = /name="manifest"\r\n\r\n(.*?)\r\n--/s.exec(got.cfForm)
          got.cfManifest = mm?.[1] ?? ''
          return json({ result: { id: 'cfdep1', url: 'https://abc.docs.pages.dev' } })
        }
        if (p === '/client/v4/accounts/acc1/pages/projects/docs/deployments') {
          cfPolls++
          return json({ result: [{ id: 'cfdep1', url: 'https://abc.docs.pages.dev', environment: 'production', latest_stage: { name: 'deploy', status: cfPolls > 1 ? 'success' : 'active' }, deployment_trigger: { metadata: { branch: 'main' } } }] })
        }
      }
      json({ error: 'not found' }, 404)
    })
  })
  const apiUrl: string = await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(srv.address() as { port: number }).port}`)))
  const conns: string[] = []
  try {
    // A built React app (dist with secrets and hidden files in it) and a plain static site.
    put('shop/package.json', JSON.stringify({ name: 'shop', scripts: { build: 'vite build' }, dependencies: { vite: '5', react: '18' } }))
    put('shop/dist/index.html', '<h1>shop</h1>')
    put('shop/dist/assets/app.js', 'console.log(1)')
    put('shop/dist/logo.svg', '<svg/>')
    put('shop/dist/.env', 'API_KEY=should-never-leave')
    put('shop/dist/secret.pem', '-----BEGIN PRIVATE KEY-----')
    put('shop/dist/.hidden/x.txt', 'x')
    put('docs/index.html', '<h1>docs</h1>')
    put('docs/page/about.html', '<p>about</p>')
    put('docs/_redirects', '/old /new 301')
    put('docs/.env.local', 'SECRET=1')
    put('docs/notes.key', 'k')
    put('api/package.json', JSON.stringify({ name: 'api', scripts: { start: 'node s.js' }, dependencies: { express: '4' } }))
    put('unbuilt/package.json', JSON.stringify({ name: 'unbuilt', scripts: { build: 'vite build' }, dependencies: { vite: '5', vue: '3' } }))
    setHostingTestRoutes({ NETLIFY: apiUrl, CLOUDFLARE: apiUrl })
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const addProject = async (dir: string, name: string): Promise<{ projectId: string; appId: string }> => {
      const projectId = (await call('projects:add', { path: join(base, dir), name })).data?.id
      return { projectId, appId: (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id }
    }
    const shop = await addProject('shop', 'Upload Shop')
    const docs = await addProject('docs', 'Upload Docs')
    const api = await addProject('api', 'Upload Api')
    const unbuilt = await addProject('unbuilt', 'Upload Unbuilt')
    const nId = (await call('hosting:add', { provider: 'NETLIFY', token: NTOKEN, label: 'Upload test Netlify' })).data?.connection?.id
    const cId = (await call('hosting:add', { provider: 'CLOUDFLARE', token: CTOKEN, label: 'Upload test Cloudflare' })).data?.connection?.id
    conns.push(nId, cId)
    for (const [app, target, conn, res] of [
      [shop.appId, 'NETLIFY', nId, 'site1'],
      [api.appId, 'NETLIFY', nId, 'site1'],
      [unbuilt.appId, 'NETLIFY', nId, 'site1'],
      [docs.appId, 'CLOUDFLARE_PAGES', cId, 'acc1:docs']
    ] as const)
      expect((await call('deploy:link', { appId: app, target, connectionId: conn, resourceId: res })).data?.ok, `link ${target} failed`)

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('deploy:uploadPrepare', { appId: shop.appId, production: true })).ok, 'a user prepared an upload')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    expect(/server|functions/.test((await call('deploy:uploadPrepare', { appId: api.appId, production: true })).data?.error ?? ''), 'a server app was offered upload')
    expect(/does not exist yet/.test((await call('deploy:uploadPrepare', { appId: unbuilt.appId, production: true })).data?.error ?? ''), 'missing build folder not explained')

    const history = async (projectId: string, appId: string): Promise<any> => (await call('deploy:view', { projectId })).data?.find((v: any) => v.appId === appId)?.history?.[0]
    const waitDone = async (projectId: string, appId: string): Promise<any> => {
      let h: any = null
      for (let i = 0; i < 120 && !/ready|error|timeout|canceled/.test(h?.state ?? ''); i++) {
        await sleep(250)
        h = await history(projectId, appId)
      }
      return h
    }

    // Netlify, live site: only the website files, only what Netlify does not have.
    nKnown.add(createHash('sha1').update('<svg/>').digest('hex'))
    const p1 = (await call('deploy:uploadPrepare', { appId: shop.appId, production: true })).data
    expect(p1?.ok && p1.prep.files === 3 && p1.prep.production && p1.prep.skippedTotal === 3 && p1.prep.warnings.some((w: string) => /secret or key/.test(w)), `netlify prepare: ${JSON.stringify(p1)}`)
    expect(!(await call('deploy:uploadStart', { token: p1.prep.token, acceptTerms: false })).data?.ok, 'uploaded without accepting the terms')
    expect(got.nDrafts.length === 0, 'something was sent before confirmation')
    const s1 = (await call('deploy:uploadStart', { token: p1.prep.token, acceptTerms: true })).data
    expect(s1?.ok && s1.deployment.state === 'uploading', `netlify start: ${JSON.stringify(s1)}`)
    const h1 = await waitDone(shop.projectId, shop.appId)
    expect(h1?.state === 'ready' && h1.production && /dep1--shop-site/.test(h1.url ?? ''), `netlify result: ${JSON.stringify(h1)}`)
    expect(Object.keys(got.nDigests).sort().join() === '/assets/app.js,/index.html,/logo.svg' && got.nDrafts[0] === false, `netlify digests: ${JSON.stringify(got.nDigests)}`)
    expect([...got.nPut.keys()].sort().join() === 'assets/app.js,index.html' && [...got.nPut].every(([k, h]) => got.nDigests[`/${k}`] === h), `netlify uploads: ${[...got.nPut.keys()]}`)
    const sent = JSON.stringify(got.nDigests) + [...got.nPut.keys()].join()
    expect(!/\.env|secret\.pem|hidden/.test(sent), 'a secret or hidden file was uploaded')

    // Netlify preview; and files changed after confirming are refused.
    const p2 = (await call('deploy:uploadPrepare', { appId: shop.appId, production: false })).data
    put('shop/dist/index.html', '<h1>changed</h1>')
    expect(/changed/.test((await call('deploy:uploadStart', { token: p2.prep.token, acceptTerms: true })).data?.error ?? ''), 'changed files not refused')
    const p3 = (await call('deploy:uploadPrepare', { appId: shop.appId, production: false })).data
    await call('deploy:uploadStart', { token: p3.prep.token, acceptTerms: true })
    const h3 = await waitDone(shop.projectId, shop.appId)
    expect(h3?.state === 'ready' && !h3.production && got.nDrafts[1] === true && /preview/.test(h3.message ?? ''), `netlify preview: ${JSON.stringify(h3)} drafts ${got.nDrafts}`)

    // Cloudflare Pages: Cloudflare's file hashes, special files beside the manifest, secrets left out.
    const p4 = (await call('deploy:uploadPrepare', { appId: docs.appId, production: true })).data
    expect(p4?.ok && p4.prep.files === 3 && p4.prep.branch === 'main', `cloudflare prepare: ${JSON.stringify(p4)}`)
    await call('deploy:uploadStart', { token: p4.prep.token, acceptTerms: true })
    const h4 = await waitDone(docs.projectId, docs.appId)
    expect(h4?.state === 'ready' && h4.url === 'https://abc.docs.pages.dev', `cloudflare result: ${JSON.stringify(h4)}`)
    const manifest = JSON.parse(got.cfManifest || '{}')
    const want = async (content: string, ext: string): Promise<string> => (await blake3(Buffer.from(content).toString('base64') + ext)).slice(0, 32)
    expect(Object.keys(manifest).sort().join() === '/index.html,/page/about.html' && manifest['/index.html'] === (await want('<h1>docs</h1>', 'html')), `cloudflare manifest: ${got.cfManifest}`)
    expect(got.cfUploaded.size === 2 && Buffer.from(got.cfUploaded.get(manifest['/page/about.html']) ?? '', 'base64').toString() === '<p>about</p>', 'cloudflare assets wrong')
    expect(/name="_redirects"/.test(got.cfForm) && /name="branch"\r\n\r\nmain/.test(got.cfForm) && !/SECRET=1|notes\.key/.test(got.cfForm + JSON.stringify([...got.cfUploaded.values()])), 'cloudflare form wrong or a secret was sent')
    expect(got.badAuth.length === 0, `wrong credentials sent to: ${got.badAuth.join(', ')}`)
    const prisma = (await import('./database/client')).getPrisma()
    expect((await prisma.auditLog.count({ where: { action: 'deploy.uploaded', targetId: { in: [shop.appId, docs.appId] } } })) === 3, 'upload audit wrong')

    // UI: the confirmation lists what is left out.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id: shop.projectId } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=upload-prepare]');
      })()`)
    }
    await js(`document.querySelector('[data-testid=detail-tab-publish]').click()`)
    await js(`document.querySelector('[data-testid=upload-prepare]').click()`)
    let text = ''
    for (let i = 0; i < 40 && !text; i++) {
      await sleep(250)
      text = await js(`document.querySelector('[data-testid=upload-confirm]')?.textContent ?? ''`)
    }
    expect(/3 file\(s\)/.test(text) && /\.env \(secret settings file\)/.test(text) && /the live site/.test(text), `upload confirmation: ${text.slice(0, 300)}`)
    await js(`document.querySelector('[data-testid=upload-confirm]')?.scrollIntoView({ block: 'center' })`)
    await screenshot(win, 'upload-confirm')
  } finally {
    setHostingTestRoutes(null)
    for (const id of conns) if (id) await call('hosting:remove', { id, confirm: true }).catch(() => undefined)
    await call('auth:logout')
    srv.close()
    rmTemp(fs, base)
  }
  console.log(`SMOKE_DEPLOYUPLOAD ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 13 step 4: own server over SSH – identity confirmed first, key login, new release folder, nothing overwritten. */
async function smokeTestDeployServer(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const js = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const fs = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const { posix } = await import('node:path')
  const ssh2Mod: any = await import('ssh2')
  const { Server, utils } = (ssh2Mod.default ?? ssh2Mod) as typeof import('ssh2')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-server-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  // ---- A stand-in SSH server with an in-memory file system (home /home/deploy). ----
  type Node = { type: 'dir' } | { type: 'file'; data: Buffer } | { type: 'link'; target: string }
  const vfs = new Map<string, Node>()
  for (const d of ['/', '/home', '/home/deploy', '/var', '/var/www', '/var/www/site', '/var/www/blocked', '/var/www/blocked/current']) vfs.set(d, { type: 'dir' })
  vfs.set('/var/www/site/keep.txt', { type: 'file', data: Buffer.from('my own file') })
  const HOME = '/home/deploy'
  const abs = (p: string): string => posix.normalize(p.startsWith('/') ? p : posix.join(HOME, p)).replace(/(.)\/$/, '$1')
  const allowed: any[] = []
  const commands: string[] = []
  const auths: Record<string, number> = { a: 0, b: 0 }
  const { STATUS_CODE } = utils.sftp
  const mode = (n: Node): number => (n.type === 'dir' ? 0o40755 : n.type === 'file' ? 0o100644 : 0o120777)
  const attrs = (n: Node): any => ({ mode: mode(n), uid: 0, gid: 0, size: n.type === 'file' ? n.data.length : 0, atime: 0, mtime: 0 })
  const makeServer = (name: 'a' | 'b', hostKey: string): any =>
    new Server({ hostKeys: [hostKey] }, (client: any) => {
      client.on('error', () => undefined)
      client.on('authentication', (ctx: any) => {
        if (ctx.method !== 'publickey') return ctx.reject(['publickey'])
        const k = allowed.find((x) => x.getPublicSSH().equals(ctx.key.data))
        if (!k) return ctx.reject(['publickey'])
        if (ctx.signature && k.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(['publickey'])
        if (ctx.signature) auths[name]!++
        ctx.accept()
      })
      client.on('ready', () =>
        client.on('session', (accept: any) => {
          const session = accept()
          session.on('exec', (acc: any, _rej: any, info: any) => {
            const stream = acc()
            commands.push(info.command)
            stream.write(info.command.includes('fail-now') ? 'something broke\n' : 'restarted ok\n')
            stream.exit(info.command.includes('fail-now') ? 3 : 0)
            stream.end()
          })
          session.on('sftp', (acc: any) => {
            const sftp = acc()
            const handles = new Map<string, { path: string; list?: string[] }>()
            let next = 0
            const newHandle = (v: { path: string; list?: string[] }): Buffer => {
              const h = Buffer.from(String(++next))
              handles.set(h.toString(), v)
              return h
            }
            const parentOk = (p: string): boolean => vfs.get(posix.dirname(p))?.type === 'dir'
            sftp.on('OPEN', (id: number, filename: string, flags: number) => {
              const p = abs(filename)
              const f = utils.sftp.flagsToString(flags) ?? ''
              if (vfs.has(p) && f.includes('x')) return sftp.status(id, STATUS_CODE.FAILURE)
              if (!parentOk(p)) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
              vfs.set(p, { type: 'file', data: Buffer.alloc(0) })
              sftp.handle(id, newHandle({ path: p }))
            })
            sftp.on('WRITE', (id: number, h: Buffer, offset: number, data: Buffer) => {
              const n = vfs.get(handles.get(h.toString())?.path ?? '')
              if (!n || n.type !== 'file') return sftp.status(id, STATUS_CODE.FAILURE)
              const b = Buffer.alloc(Math.max(n.data.length, offset + data.length))
              n.data.copy(b)
              data.copy(b, offset)
              n.data = b
              sftp.status(id, STATUS_CODE.OK)
            })
            sftp.on('CLOSE', (id: number, h: Buffer) => {
              handles.delete(h.toString())
              sftp.status(id, STATUS_CODE.OK)
            })
            sftp.on('MKDIR', (id: number, path: string) => {
              const p = abs(path)
              if (vfs.has(p)) return sftp.status(id, STATUS_CODE.FAILURE)
              if (!parentOk(p)) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
              vfs.set(p, { type: 'dir' })
              sftp.status(id, STATUS_CODE.OK)
            })
            const stat = (id: number, path: string, follow: boolean): void => {
              let p = abs(path)
              let n = vfs.get(p)
              if (follow && n?.type === 'link') n = vfs.get((p = abs(posix.join(posix.dirname(p), n.target))))
              if (!n) return sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
              sftp.attrs(id, attrs(n))
            }
            sftp.on('LSTAT', (id: number, path: string) => stat(id, path, false))
            sftp.on('STAT', (id: number, path: string) => stat(id, path, true))
            sftp.on('OPENDIR', (id: number, path: string) => {
              const p = abs(path)
              if (vfs.get(p)?.type !== 'dir') return sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
              sftp.handle(id, newHandle({ path: p, list: [...vfs.keys()].filter((k) => k !== p && posix.dirname(k) === p) }))
            })
            sftp.on('READDIR', (id: number, h: Buffer) => {
              const e = handles.get(h.toString())
              if (!e?.list) return sftp.status(id, STATUS_CODE.FAILURE)
              if (!e.list.length) return sftp.status(id, STATUS_CODE.EOF)
              const names = e.list.map((k) => ({ filename: posix.basename(k), longname: posix.basename(k), attrs: attrs(vfs.get(k)!) }))
              e.list = []
              sftp.name(id, names)
            })
            sftp.on('REALPATH', (id: number, path: string) => sftp.name(id, [{ filename: abs(path), longname: abs(path), attrs: {} }]))
            sftp.on('SYMLINK', (id: number, linkPath: string, targetPath: string) => {
              const p = abs(linkPath)
              if (vfs.has(p) || !parentOk(p)) return sftp.status(id, STATUS_CODE.FAILURE)
              vfs.set(p, { type: 'link', target: targetPath })
              sftp.status(id, STATUS_CODE.OK)
            })
            sftp.on('REMOVE', (id: number, path: string) => {
              const n = vfs.get(abs(path))
              if (!n || n.type === 'dir') return sftp.status(id, STATUS_CODE.FAILURE)
              vfs.delete(abs(path))
              sftp.status(id, STATUS_CODE.OK)
            })
            sftp.on('RENAME', (id: number, from: string, to: string) => {
              const n = vfs.get(abs(from))
              if (!n || vfs.has(abs(to)) || n.type === 'dir') return sftp.status(id, STATUS_CODE.FAILURE)
              vfs.delete(abs(from))
              vfs.set(abs(to), n)
              sftp.status(id, STATUS_CODE.OK)
            })
            sftp.on('EXTENDED', (id: number) => sftp.status(id, STATUS_CODE.OP_UNSUPPORTED))
          })
        })
      )
    })
  const hostA = utils.generateKeyPairSync('ed25519')
  const hostB = utils.generateKeyPairSync('ed25519')
  const fp = (pub: string): string => {
    const k: any = utils.parseKey(pub)
    return `SHA256:${createHash('sha256').update(k.getPublicSSH()).digest('base64').replace(/=+$/, '')}`
  }
  const srvA = makeServer('a', hostA.private)
  const srvB = makeServer('b', hostB.private)
  const listen = (s: any): Promise<number> => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)))
  const portA = await listen(srvA)
  const portB = await listen(srvB)
  const serverIds: string[] = []
  const prisma = (await import('./database/client')).getPrisma()
  try {
    put('site/package.json', JSON.stringify({ name: 'site', scripts: { build: 'vite build' }, dependencies: { vite: '5', react: '18' } }))
    put('site/dist/index.html', '<h1>site</h1>')
    put('site/dist/assets/app.js', 'console.log("site")')
    put('site/dist/.env', 'TOKEN=never-send')
    put('api/package.json', JSON.stringify({ name: 'api', scripts: { start: 'node server.js' }, dependencies: { express: '4' } }))
    put('api/server.js', 'require("express")')
    put('api/.env', 'DB_PASSWORD=never-send')
    put('api/node_modules/express/index.js', 'x')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    for (const ch of ['server:list', 'server:probe', 'server:add', 'server:test', 'server:remove', 'server:link', 'server:prepare', 'server:start']) expect(!(await call(ch, { host: '127.0.0.1', port: portA, id: 'x', appId: 'x', token: 'x' })).ok, `a user could call ${ch}`)
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const addProject = async (dir: string, name: string): Promise<{ projectId: string; appId: string }> => {
      const projectId = (await call('projects:add', { path: join(base, dir), name })).data?.id
      return { projectId, appId: (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id }
    }
    const site = await addProject('site', 'Server Site')
    const api = await addProject('api', 'Server Api')

    // Identity first, nothing saved; then the key.
    expect(!(await call('server:probe', { host: '-oProxyCommand=calc', port: 22 })).data?.ok, 'an option-like host was accepted')
    const probe = (await call('server:probe', { host: '127.0.0.1', port: portA })).data
    expect(probe?.ok && probe.hostKeyFingerprint === fp(hostA.public) && probe.hostKeyType === 'ssh-ed25519', `probe: ${JSON.stringify(probe)}`)
    expect(!(await call('server:add', { probeToken: probe.token, label: 'VPS one', username: 'deploy', keyMode: 'generate', confirmHostKey: false })).data?.ok, 'saved without confirming the identity')
    const pubOnly = utils.generateKeyPairSync('ed25519').public
    expect(/public key/.test((await call('server:add', { probeToken: probe.token, label: 'VPS one', username: 'deploy', keyMode: 'paste', privateKey: pubOnly, confirmHostKey: true })).data?.error ?? ''), 'a public key was accepted as login key')
    const added = (await call('server:add', { probeToken: probe.token, label: 'VPS one', username: 'deploy', keyMode: 'generate', confirmHostKey: true })).data
    expect(added?.ok && /^ssh-ed25519 \S+ ddcc-VPS-one$/.test(added.server.publicKey) && added.server.hostKeyFingerprint === fp(hostA.public), `add: ${JSON.stringify(added)}`)
    const s1 = added.server.id
    serverIds.push(s1)
    expect(!(await call('server:add', { probeToken: probe.token, label: 'again', username: 'deploy', keyMode: 'generate', confirmHostKey: true })).data?.ok, 'a probe was used twice')
    expect(!JSON.stringify(await call('server:list')).includes('PRIVATE KEY'), 'the private key reached the interface')
    expect(/did not accept/.test((await call('server:test', { id: s1 })).data?.error ?? ''), 'login without authorized key not explained')
    allowed.push(utils.parseKey(added.server.publicKey))
    const t1 = (await call('server:test', { id: s1 })).data
    expect(t1?.ok && t1.home === HOME, `test login: ${JSON.stringify(t1)}`)

    // Own protected key; then the identity changes (another server answers) – no login.
    const own = utils.generateKeyPairSync('ed25519', { passphrase: 'pw-123', cipher: 'aes256-ctr', rounds: 16 })
    const probe2 = (await call('server:probe', { host: '127.0.0.1', port: portA })).data
    expect(/passphrase/.test((await call('server:add', { probeToken: probe2.token, label: 'VPS two', username: 'deploy', keyMode: 'paste', privateKey: own.private, confirmHostKey: true })).data?.error ?? ''), 'protected key without passphrase not explained')
    const added2 = (await call('server:add', { probeToken: probe2.token, label: 'VPS two', username: 'deploy', keyMode: 'paste', privateKey: own.private, passphrase: 'pw-123', confirmHostKey: true })).data
    expect(added2?.ok, `add own key: ${JSON.stringify(added2)}`)
    serverIds.push(added2.server.id)
    allowed.push(utils.parseKey(own.public))
    expect((await call('server:test', { id: added2.server.id })).data?.ok, 'own key login failed')
    await prisma.deployServer.update({ where: { id: added2.server.id }, data: { port: portB } })
    const changed = (await call('server:test', { id: added2.server.id })).data
    expect(/CHANGED/.test(changed?.error ?? '') && auths['b'] === 0, `changed identity: ${JSON.stringify(changed)} logins on other server ${auths['b']}`)

    // Links: unsafe folders and commands refused.
    for (const bad of ['/', '/etc', '/etc/nginx', '/var', '~/x', '../x', 'apps/../x', '/home'])
      expect(!(await call('server:link', { appId: site.appId, serverId: s1, remotePath: bad })).data?.ok, `folder ${bad} was accepted`)
    expect(!(await call('server:link', { appId: site.appId, serverId: s1, remotePath: '/var/www/site', afterCommand: 'a\nb' })).data?.ok, 'a two-line command was accepted')
    expect((await call('server:link', { appId: site.appId, serverId: s1, remotePath: '/var/www/site' })).data?.ok, 'link site failed')
    expect((await call('server:link', { appId: api.appId, serverId: s1, remotePath: 'apps/api', afterCommand: 'npm ci && pm2 restart api' })).data?.ok, 'link api failed')

    const history = async (projectId: string, appId: string): Promise<any> => (await call('deploy:view', { projectId })).data?.find((v: any) => v.appId === appId)
    const waitDone = async (projectId: string, appId: string): Promise<any> => {
      let h: any = null
      for (let i = 0; i < 120 && !/ready|error|timeout|canceled/.test(h?.state ?? ''); i++) {
        await sleep(250)
        h = (await history(projectId, appId))?.history?.[0]
      }
      return h
    }
    const snapshot = (): string => JSON.stringify([...vfs.entries()].map(([k, v]) => [k, v.type, v.type === 'file' ? v.data.toString() : v.type === 'link' ? v.target : '']))

    // Static site: confirm, first release, nothing written before.
    const before = snapshot()
    const p1 = (await call('server:prepare', { appId: site.appId })).data
    expect(p1?.ok && p1.prep.sends === 'built' && p1.prep.files === 2 && p1.prep.otherEntries === 1 && !p1.prep.hasCurrent && p1.prep.warnings.some((w: string) => /stay untouched/.test(w)), `site prepare: ${JSON.stringify(p1)}`)
    expect(snapshot() === before, 'preparing changed something on the server')
    expect(!(await call('server:start', { token: p1.prep.token, acceptTerms: false })).data?.ok, 'deployed without confirming')
    const st1 = (await call('server:start', { token: p1.prep.token, acceptTerms: true })).data
    expect(st1?.ok && st1.deployment.method === 'ssh' && st1.deployment.target === 'VPS', `site start: ${JSON.stringify(st1)}`)
    expect(!(await call('server:start', { token: p1.prep.token, acceptTerms: true })).data?.ok, 'a confirmation was used twice')
    const h1 = await waitDone(site.projectId, site.appId)
    const r1 = p1.prep.release
    const cur = vfs.get('/var/www/site/current') as any
    expect(h1?.state === 'ready' && cur?.type === 'link' && cur.target === `releases/${r1}`, `site result: ${JSON.stringify(h1)} current ${JSON.stringify(cur)}`)
    expect((vfs.get(`/var/www/site/releases/${r1}/index.html`) as any)?.data?.toString() === '<h1>site</h1>' && !!vfs.get(`/var/www/site/releases/${r1}/assets/app.js`), 'site files missing on the server')
    expect((vfs.get('/var/www/site/keep.txt') as any)?.data?.toString() === 'my own file', 'an existing server file was changed')

    // Second release: the link moves, the first release stays.
    await sleep(1100)
    put('site/dist/index.html', '<h1>site v2</h1>')
    const p2 = (await call('server:prepare', { appId: site.appId })).data
    expect(p2?.ok && p2.prep.hasCurrent && p2.prep.releases === 1, `second prepare: ${JSON.stringify(p2?.prep ?? p2)}`)
    await call('server:start', { token: p2.prep.token, acceptTerms: true })
    const h2 = await waitDone(site.projectId, site.appId)
    expect(h2?.state === 'ready' && (vfs.get('/var/www/site/current') as any)?.target === `releases/${p2.prep.release}` && (vfs.get(`/var/www/site/releases/${r1}/index.html`) as any)?.data?.toString() === '<h1>site</h1>', `second release: ${JSON.stringify(h2)}`)

    // Changed files after confirming are refused.
    const p3 = (await call('server:prepare', { appId: site.appId })).data
    put('site/dist/index.html', '<h1>site v3</h1>')
    expect(/changed/.test((await call('server:start', { token: p3.prep.token, acceptTerms: true })).data?.error ?? ''), 'changed files not refused')

    // Node server: own files without secrets/dependencies, then the administrator's command in the release folder.
    const p4 = (await call('server:prepare', { appId: api.appId })).data
    expect(p4?.ok && p4.prep.sends === 'source' && p4.prep.files === 2 && p4.prep.afterCommand === 'npm ci && pm2 restart api', `api prepare: ${JSON.stringify(p4)}`)
    await call('server:start', { token: p4.prep.token, acceptTerms: true })
    const h4 = await waitDone(api.projectId, api.appId)
    expect(h4?.state === 'ready' && /restarted ok/.test(h4.message ?? '') && commands.at(-1) === `cd '${HOME}/apps/api/releases/${p4.prep.release}' && npm ci && pm2 restart api`, `api result: ${JSON.stringify(h4)} cmd ${commands.at(-1)}`)
    expect(![...vfs.keys()].some((k) => /\.env|node_modules/.test(k)), 'a secret file or dependencies were copied')
    await sleep(1100)
    await call('server:link', { appId: api.appId, serverId: s1, remotePath: 'apps/api', afterCommand: 'fail-now' })
    const p5 = (await call('server:prepare', { appId: api.appId })).data
    await call('server:start', { token: p5.prep.token, acceptTerms: true })
    const h5 = await waitDone(api.projectId, api.appId)
    expect(h5?.state === 'error' && /exit code 3/.test(h5.message ?? '') && /something broke/.test(h5.message ?? ''), `failing command: ${JSON.stringify(h5)}`)

    // A real folder named current is never replaced.
    await call('server:link', { appId: site.appId, serverId: s1, remotePath: '/var/www/blocked' })
    expect(/real folder/.test((await call('server:prepare', { appId: site.appId })).data?.error ?? ''), 'a real "current" folder was not refused')
    await call('server:link', { appId: site.appId, serverId: s1, remotePath: '/var/www/site' })
    expect((await prisma.auditLog.count({ where: { action: 'deploy.started', targetId: { in: [site.appId, api.appId] } } })) === 4, 'deploy audit wrong')
    expect((await prisma.auditLog.count({ where: { action: 'server.added', targetId: { in: serverIds } } })) === 2, 'server audit wrong')

    // UI: the confirmation says where the files go and what runs.
    const slug = (await prisma.project.findUniqueOrThrow({ where: { id: site.projectId } })).slug
    await win.webContents.reload()
    let ready = false
    for (let i = 0; i < 360 && !ready; i++) {
      await sleep(250)
      ready = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
        if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
        const card = document.querySelector('[data-testid=project-row-${slug}]');
        if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
        return !!document.querySelector('[data-testid=server-prepare]');
      })()`)
    }
    await js(`document.querySelector('[data-testid=detail-tab-publish]').click()`)
    await js(`document.querySelector('[data-testid=server-prepare]').click()`)
    let text = ''
    for (let i = 0; i < 60 && !text; i++) {
      await sleep(250)
      text = await js(`document.querySelector('[data-testid=server-confirm]')?.textContent ?? ''`)
    }
    expect(/\/var\/www\/site\/releases\//.test(text) && /nothing \(no command set\)/.test(text) && /stay untouched/.test(text) && text.includes(fp(hostA.public)), `server confirmation: ${text.slice(0, 400)}`)
    await js(`document.querySelector('[data-testid=server-manage]')?.click()`)
    await sleep(300)
    const rows = await js(`document.querySelectorAll('[data-testid=server-row]').length`)
    expect(rows === 2, `server list shows ${rows} rows`)
    const histText = await js(`[...document.querySelectorAll('[data-testid=deploy-box][data-app=site] [data-testid=deploy-row]')].map(r => r.textContent).join(' | ')`)
    expect(/server · VPS one:\/var\/www\/site/.test(histText), `server history label: ${histText.slice(0, 200)}`)
    await js(`document.querySelector('[data-testid=server-confirm]')?.scrollIntoView({ block: 'start' })`)
    await screenshot(win, 'server-confirm')

    // Removing a server forgets it and its links; the server is not touched.
    const snap = snapshot()
    expect(!(await call('server:remove', { id: s1 })).data?.ok, 'removed without confirmation')
    expect((await call('server:remove', { id: s1, confirm: true })).data?.ok, 'remove failed')
    serverIds.shift()
    expect(!(await history(site.projectId, site.appId))?.server && snapshot() === snap, 'links kept or the server changed on remove')
  } finally {
    for (const id of serverIds) await call('server:remove', { id, confirm: true }).catch(() => undefined)
    await call('auth:logout')
    srvA.close()
    srvB.close()
    rmTemp(fs, base)
  }
  console.log(`SMOKE_DEPLOYSERVER ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 13 step 5: Websites shows "publicly online" only from real facts, plus DDCC's deployments. */
async function smokeTestDeployStatus(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const js = (code: string): Promise<any> => win.webContents.executeJavaScript(code)
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { isLocalAddress, siteReach } = await import('../shared/websites')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-status-${process.pid}`)
  rmTemp(fs, base)
  const siteIds: string[] = []
  try {
    // The rule itself.
    for (const h of ['localhost', 'app.localhost', 'shop.local', 'intranet', '127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.10', '100.64.1.1', '169.254.1.1', '::1', 'fd12:3456::1', 'fe80::1'])
      expect(isLocalAddress(h), `${h} not seen as local`)
    for (const h of ['8.8.8.8', '172.32.0.1', 'shop.example.org', '2606:4700::1111']) expect(!isLocalAddress(h), `${h} seen as local`)
    const up = (dns?: string[]): any => ({ at: new Date().toISOString(), site: { status: 'up', error: null, dns: dns ? { records: { A: dns, AAAA: [] } } : null } })
    expect(siteReach('localhost', up()).state === 'local', 'a local site that answered was called public')
    expect(siteReach('shop.example.org', up(['192.168.0.20'])).state === 'local', 'a domain pointing to a private address was called public')
    expect(siteReach('shop.example.org', null).state === 'unchecked', 'an unchecked site was not "unchecked"')
    expect(siteReach('shop.example.org', { at: new Date().toISOString(), site: { status: 'down', error: 'timeout', dns: null } } as any).state === 'unreachable', 'a down site was not "unreachable"')
    expect(siteReach('shop.example.org', up(['93.184.216.34'])).state === 'public', 'a checked public site was not "public"')

    // A project with DDCC deployments, and its websites.
    fs.mkdirSync(join(base, 'shop', 'dist'), { recursive: true })
    fs.writeFileSync(join(base, 'shop', 'package.json'), JSON.stringify({ name: 'shop', scripts: { build: 'vite build' }, dependencies: { vite: '5', react: '18' } }))
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('websites:published')).ok, 'a user read the published list')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'shop'), name: 'Status Shop' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    const t0 = Date.now()
    await prisma.deployment.create({ data: { appId, target: 'NETLIFY', resourceName: 'shop-live', method: 'upload', branch: 'production', commit: '-', production: true, state: 'ready', url: 'https://shop-live.ddcc-status.org', createdAt: new Date(t0 - 60000), finishedAt: new Date(t0 - 50000) } })
    await prisma.deployment.create({ data: { appId, target: 'NETLIFY', resourceName: 'shop-live', method: 'upload', branch: 'draft', commit: '-', production: false, state: 'ready', url: 'https://preview--shop-live.ddcc-status.org', createdAt: new Date(t0 - 30000), finishedAt: new Date(t0 - 20000) } })
    await prisma.deployment.create({ data: { appId, target: 'VPS', resourceName: 'VPS:/var/www/shop', method: 'ssh', branch: '20261224-000000', commit: '-', production: true, state: 'error', createdAt: new Date(t0 - 10000), finishedAt: new Date(t0) } })
    const local = (await call('websites:add', { url: 'http://localhost:5173', name: 'Status Local', environment: 'DEVELOPMENT', projectId, ownershipConfirmed: true })).data
    expect(local?.ok, `add local site: ${JSON.stringify(local)}`)
    siteIds.push(local.website.id)
    const pub1 = (await call('websites:published')).data ?? []
    expect(pub1.some((p: any) => p.url === 'https://shop-live.ddcc-status.org' && p.projectId === projectId) && !pub1.some((p: any) => /preview--/.test(p.url)), `published list: ${JSON.stringify(pub1)}`)
    const rowOf = async (id: string): Promise<any> => (await call('websites:list', {})).data?.find((w: any) => w.id === id)
    const l = await rowOf(local.website.id)
    expect(l?.reach?.state === 'local' && /not publicly hosted/.test(l.reach.why), `local reach: ${JSON.stringify(l?.reach)}`)
    expect(l?.deployments?.length === 3 && l.deployments[0].target === 'VPS' && l.deployments[0].state === 'error' && l.deployments[2].sameDomain === false, `deployments on the site: ${JSON.stringify(l?.deployments)}`)

    // UI before adding: the published box offers to add it (prefilled), the local card says local.
    await win.webContents.reload()
    let state: any = null
    for (let i = 0; i < 240 && !state?.published; i++) {
      await sleep(250)
      state = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
        if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
        const card = document.querySelector('[data-testid="website-card-localhost"]');
        return { published: document.querySelector('[data-testid=website-published]')?.textContent ?? '', reach: card?.querySelector('[data-testid=website-reach]')?.getAttribute('data-state'), deployed: card?.querySelector('[data-testid=website-deployed]')?.textContent ?? '' };
      })()`)
    }
    expect(/shop-live\.ddcc-status\.org/.test(state?.published ?? '') && state?.reach === 'local' && /Your own VPS or server.*failed/.test(state?.deployed ?? ''), `websites UI: ${JSON.stringify(state)}`)
    await js(`[...document.querySelectorAll('[data-testid=website-published-row]')].find(r => r.textContent.includes('shop-live.ddcc-status.org'))?.querySelector('[data-testid=website-published-add]')?.click()`)
    await sleep(400)
    const prefilled = await js(`[...document.querySelectorAll('[role=dialog] input')].map(i => i.value).join(' | ')`)
    expect(/https:\/\/shop-live\.ddcc-status\.org/.test(prefilled), `add dialog not prefilled: ${prefilled}`)
    await js(`[...document.querySelectorAll('[role=dialog] button')].find(b => /Cancel|Close/.test(b.textContent))?.click()`)
    await screenshot(win, 'websites-published')

    // Added: no longer offered; unchecked until a check reached it, then public.
    const live = (await call('websites:add', { url: 'https://shop-live.ddcc-status.org', name: 'Status Live', projectId, ownershipConfirmed: true })).data
    expect(live?.ok, `add live site: ${JSON.stringify(live)}`)
    siteIds.push(live.website.id)
    expect(!((await call('websites:published')).data ?? []).some((p: any) => /shop-live\.ddcc-status/.test(p.url)), 'an added site is still offered')
    expect((await rowOf(live.website.id))?.reach?.state === 'unchecked', 'a new site was not "not confirmed online yet"')
    const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 }
    const site = { status: 'up', statusCode: 200, responseMs: 80, totalMs: 90, finalUrl: 'https://shop-live.ddcc-status.org/', redirects: [], https: 'ok', httpsDetail: '', headers: [], cookies: 0, error: null, dns: { domain: 'ddcc-status.org', records: { A: ['93.184.216.34'], AAAA: [], CNAME: [], MX: [], NS: [], TXT: [], CAA: [] }, spf: null, dmarc: null, changes: [], error: null, via: null } }
    await prisma.securityScan.create({ data: { kind: 'website', websiteId: live.website.id, ok: true, finishedAt: new Date(), summary: { counts, filesChecked: 1, newCount: 0, resolvedCount: 0, site } as any } })
    const lr = await rowOf(live.website.id)
    expect(lr?.reach?.state === 'public' && lr.deployments.some((d: any) => d.sameDomain), `checked live site: ${JSON.stringify(lr?.reach)}`)
    await prisma.securityScan.create({ data: { kind: 'website', websiteId: local.website.id, ok: true, finishedAt: new Date(), summary: { counts, filesChecked: 1, newCount: 0, resolvedCount: 0, site: { ...site, finalUrl: 'http://localhost:5173/', dns: null } } as any } })
    expect((await rowOf(local.website.id))?.reach?.state === 'local', 'a local site became "public" after answering a check')

    // Details lists the deployments; the tile counts public sites only.
    await win.webContents.reload()
    let d: any = null
    for (let i = 0; i < 240 && !(d?.why && d?.deps); i++) {
      await sleep(250)
      d = await js(`(() => {
        const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
        if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
        const card = document.querySelector('[data-testid="website-card-shop-live.ddcc-status.org"]');
        if (card && !document.querySelector('[data-testid=website-details]')) card.querySelector('[data-testid=website-details-open]')?.click();
        return { tile: document.querySelector('[data-testid=website-tile-public]')?.textContent ?? '', why: document.querySelector('[data-testid=website-reach-why]')?.textContent ?? '', deps: document.querySelectorAll('[data-testid=website-deployments] tr').length };
      })()`)
    }
    expect(/Publicly online/.test(d?.why ?? '') && d?.deps === 3 && /^\d+Publicly online/.test(d?.tile ?? ''), `details: ${JSON.stringify(d)}`)
    await screenshot(win, 'websites-reach-details')
    await js(`[...document.querySelectorAll('[data-testid=website-details] button')].find(b => b.textContent === 'Close')?.click()`)
  } finally {
    for (const id of siteIds) await call('websites:archive', { id, archived: true }).catch(() => undefined)
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_DEPLOYSTATUS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 10 step 1: build compatibility per app – honest about Apple, signing and missing tools. */
async function smokeTestBuildPlan(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { appBuildPlan } = await import('./build/compat')
  const base = join(tmpdir(), `ddcc-buildplan-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  const pkg = (deps: Record<string, string>, scripts: Record<string, string>, extra: Record<string, unknown> = {}): string => JSON.stringify({ name: 'x', scripts, dependencies: deps, ...extra })
  try {
    put('desk/package.json', pkg({ electron: '30', 'electron-builder': '24' }, { dist: 'electron-builder --win' }, { build: { win: { target: ['nsis', 'portable'] } } }))
    put('mobile/package.json', pkg({ '@capacitor/android': '6', '@capacitor/ios': '6', vite: '5', react: '18' }, { build: 'vite build' }))
    put('mobile/android/gradlew.bat', '')
    put('pwa/package.json', pkg({ vite: '5', react: '18', 'vite-plugin-pwa': '0.20' }, { build: 'vite build' }))
    put('api/package.json', pkg({ express: '4' }, { start: 'node s.js' }))
    const none = { node: 'x', java: null, androidSdk: null, rust: null, flutter: null, wix: null }
    const all = { node: 'x', java: 'java', androidSdk: 'sdk', rust: null, flutter: null, wix: null }
    const plan = (dir: string, build: string | null, approved: boolean, tools: any): any => appBuildPlan({ id: dir, name: dir, path: join(base, dir), framework: dir === 'api' ? 'Express' : dir === 'desk' ? null : 'React (Vite)', buildScript: build, commandsApproved: approved }, tools)
    const fit = (p: any, k: string): any => p.targets.find((t: any) => t.key === k)
    const d = plan('desk', null, true, none)
    expect(fit(d, 'win-exe').fit === 'ready' && fit(d, 'win-portable').fit === 'ready' && fit(d, 'win-msi').fit === 'changes', `electron windows: ${JSON.stringify(d.targets.slice(2, 5))}`)
    expect(['mac-app', 'mac-dmg', 'mac-pkg'].every((k) => fit(d, k).fit === 'elsewhere' && fit(d, k).needs.some((n: string) => /Mac/.test(n))), 'mac not marked as needing a Mac')
    expect(fit(plan('desk', null, false, none), 'win-exe').fit === 'setup', 'unapproved scripts shown as ready')
    const m0 = plan('mobile', 'build', true, none)
    expect(fit(m0, 'android-apk').fit === 'setup' && fit(m0, 'android-apk').needs.some((n: string) => /JDK/.test(n)) && fit(m0, 'android-apk').needs.some((n: string) => /Android SDK/.test(n)), `android without tools: ${JSON.stringify(fit(m0, 'android-apk'))}`)
    const m1 = plan('mobile', 'build', true, all)
    expect(fit(m1, 'android-apk').fit === 'ready' && fit(m1, 'android-aab').needs.some((n: string) => /keystore/.test(n)), 'android with tools wrong')
    expect(fit(m1, 'ios-ipa').fit === 'elsewhere' && fit(m1, 'ios-ipa').needs.some((n: string) => /Windows alone cannot/.test(n)), 'iOS not honest')
    const p = plan('pwa', 'build', true, none)
    expect(fit(p, 'web').fit === 'ready' && fit(p, 'pwa').fit === 'ready' && fit(m1, 'pwa').fit === 'changes', 'pwa detection wrong')
    const a = plan('api', null, true, none)
    expect(['win-exe', 'android-apk', 'ios-ipa'].every((k) => fit(a, k).fit === 'no') && !a.targets.some((t: any) => t.fit === 'ready' && t.key !== 'web'), `api plan: ${JSON.stringify(a.targets.map((t: any) => t.fit))}`)
    expect(!JSON.stringify([d, m0, m1, p, a]).match(/[$€£]\s?\d/), 'a price appeared')
    // Only administrators; real project through IPC.
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('build:plan', { projectId: 'x' })).ok, 'a user read the build plan')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'desk'), name: 'Build Desk' })).data?.id
    const bp = (await call('build:plan', { projectId })).data
    expect(bp?.apps?.length === 1 && bp.apps[0].stack.includes('Electron') && typeof bp.tools === 'object', `build:plan: ${JSON.stringify(bp)?.slice(0, 300)}`)
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_BUILDPLAN ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 10 step 2: build with the approved script, keep the outputs separately, history. */
async function smokeTestBuildRun(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { paths } = await import('./core/paths')
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const base = join(tmpdir(), `ddcc-buildrun-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  try {
    put('shop/package.json', JSON.stringify({ name: 'shop', scripts: { build: 'node build.js', bad: 'node -e "process.exit(3)"' }, dependencies: { vite: '5', react: '18' } }))
    put('shop/node_modules/.keep', '')
    put('shop/build.js', "const fs=require('fs');fs.mkdirSync('dist/assets',{recursive:true});fs.writeFileSync('dist/index.html','<h1>built</h1>');fs.writeFileSync('dist/assets/a.js','1');fs.mkdirSync('release',{recursive:true});fs.writeFileSync('release/Shop Setup 1.0.exe','MZ-fake');console.log('build done')\n")
    put('shop/release/old.exe', 'old')
    const old = new Date(Date.now() - 3600_000)
    fs.utimesSync(join(base, 'shop/release/old.exe'), old, old)
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('build:start', { appId: 'x' })).ok && !(await call('build:history', { projectId: 'x' })).ok, 'a user could build')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'shop'), name: 'Build Shop' })).data?.id
    const app = (await call('projects:detail', { id: projectId })).data.apps[0]
    const setScript = (buildScript: string): Promise<any> => call('projects:updateApp', { id: app.id, name: app.name, role: app.role, port: null, startOrder: 0, startScript: null, buildScript, ownsMigrations: false, needs: [] })
    await setScript('build')
    expect(/not approved/.test((await call('build:start', { appId: app.id })).data?.error ?? ''), 'built without approval')
    await call('projects:approveCommands', { id: app.id, approve: true })
    const history = async (): Promise<any[]> => (await call('build:history', { projectId })).data ?? []
    const waitDone = async (): Promise<any> => {
      let h: any = null
      for (let i = 0; i < 120; i++) {
        await sleep(250)
        h = (await history())[0]
        if (h && h.state !== 'running') break
      }
      return h
    }
    const s1 = (await call('build:start', { appId: app.id })).data
    expect(s1?.ok, `build start: ${JSON.stringify(s1)}`)
    const b1 = await waitDone()
    const names = (b1?.artifacts ?? []).map((a: any) => a.name).sort().join()
    expect(b1?.state === 'succeeded' && names === 'Shop Setup 1.0.exe,web' && /build done/.test(b1.log ?? ''), `build result: ${JSON.stringify(b1)}`)
    const root = join(paths.root, 'builds')
    expect(!!b1?.outputPath && b1.outputPath.startsWith(root) && fs.existsSync(join(b1.outputPath, 'web', 'index.html')) && fs.existsSync(join(b1.outputPath, 'Shop Setup 1.0.exe')) && !fs.existsSync(join(b1.outputPath, 'old.exe')), `outputs not kept separately: ${b1?.outputPath}`)
    expect(fs.existsSync(join(base, 'shop/release/old.exe')) && fs.existsSync(join(base, 'shop/dist/index.html')), "the project's own files were changed")
    expect((await call('build:open', { id: b1.id })).data?.ok, 'open folder failed')

    // Removing kept outputs: preview first, only DDCC's copy, the newest stay.
    await call('build:start', { appId: app.id })
    const b1b = await waitDone()
    expect(b1b?.state === 'succeeded' && b1b.outputPath && b1b.outputPath !== b1.outputPath, `second build: ${JSON.stringify(b1b)}`)
    const pre = (await call('build:removeOlder', { projectId, keep: 1, confirm: false })).data
    expect(pre?.ok && pre.builds === 1 && !pre.removed && fs.existsSync(b1.outputPath), `remove preview: ${JSON.stringify(pre)}`)
    const done = (await call('build:removeOlder', { projectId, keep: 1, confirm: true })).data
    const rows = await history()
    expect(done?.removed && !fs.existsSync(b1.outputPath) && fs.existsSync(b1b.outputPath) && !rows.find((r: any) => r.id === b1.id)?.outputPath && /removed/.test(rows.find((r: any) => r.id === b1.id)?.message ?? ''), 'remove older wrong')
    expect(!(await call('build:remove', { id: b1b.id })).data?.ok && fs.existsSync(b1b.outputPath), 'removed without confirmation')
    expect((await call('build:remove', { id: b1b.id, confirm: true })).data?.ok && !fs.existsSync(b1b.outputPath) && fs.existsSync(join(base, 'shop/dist/index.html')), 'remove one wrong')

    // A failing script keeps nothing; a changed script is refused.
    await setScript('bad')
    await call('projects:approveCommands', { id: app.id, approve: true })
    await call('build:start', { appId: app.id })
    const b2 = await waitDone()
    expect(b2?.state === 'failed' && b2.exitCode === 3 && !b2.outputPath, `failed build: ${JSON.stringify(b2)}`)
    put('shop/package.json', JSON.stringify({ name: 'shop', scripts: { build: 'node build.js', bad: 'node evil.js' }, dependencies: { vite: '5', react: '18' } }))
    expect(/changed since it was approved/.test((await call('build:start', { appId: app.id })).data?.error ?? ''), 'a changed script was run')
    const prisma = (await import('./database/client')).getPrisma()
    expect((await prisma.auditLog.count({ where: { action: 'build.started', targetId: app.id } })) === 3 && (await prisma.auditLog.count({ where: { action: 'build.removed', targetId: app.id } })) === 2, 'build audit wrong')
  } finally {
    await call('auth:logout')
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  console.log(`SMOKE_BUILDRUN ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 5 step 1: more sources in one project, safe ZIP unpacking. */
async function smokeTestMultiSource(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const zlib = await import('node:zlib')
  const { tmpdir } = await import('node:os')
  const base = join(tmpdir(), `ddcc-multisrc-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  // Minimal ZIP writer: entries {name, data, mode?, raw?: stored bytes override, size?: claimed size}.
  const zip = (file: string, entries: { name: string; data: string | Buffer; mode?: number; deflate?: boolean; claim?: number }[]): string => {
    const locals: Buffer[] = []
    const centrals: Buffer[] = []
    let off = 0
    for (const e of entries) {
      const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data)
      const comp = e.deflate ? zlib.deflateRawSync(data) : data
      const name = Buffer.from(e.name)
      const crc = zlib.crc32(data)
      const size = e.claim ?? data.length
      const lh = Buffer.alloc(30)
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(e.deflate ? 8 : 0, 8)
      lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(name.length, 26)
      locals.push(lh, name, comp)
      const ch = Buffer.alloc(46)
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(e.deflate ? 8 : 0, 10)
      ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28)
      ch.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38); ch.writeUInt32LE(off, 42)
      centrals.push(ch, name)
      off += 30 + name.length + comp.length
    }
    const cd = Buffer.concat(centrals)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
    const path = join(base, file)
    fs.writeFileSync(path, Buffer.concat([...locals, cd, end]))
    return path
  }
  const pkg = (name: string, deps: Record<string, string>): string => JSON.stringify({ name, scripts: { start: 'node s.js' }, dependencies: deps })
  try {
    fs.mkdirSync(join(base, 'out'), { recursive: true })
    put('main/package.json', pkg('main-web', { react: '18', vite: '5' }))
    put('other/package.json', pkg('other-api', { express: '4' }))
    put('elsewhere/package.json', pkg('worker', { bullmq: '5' }))
    put('owned/package.json', pkg('owned', { express: '4' }))
    const good = zip('good.zip', [
      { name: 'shop/', data: '', mode: 0o40755 },
      { name: 'shop/package.json', data: pkg('shop-admin', { react: '18', vite: '5' }), deflate: true },
      { name: 'shop/src/a.js', data: 'console.log(1)\n'.repeat(50), deflate: true },
    ])
    const evil = [
      zip('trav.zip', [{ name: '../escape.txt', data: 'x' }]),
      zip('abs.zip', [{ name: 'C:/Windows/x.txt', data: 'x' }]),
      zip('link.zip', [{ name: 'l', data: 'C:/Windows', mode: 0o120777 }]),
      zip('bomb.zip', [{ name: 'b.txt', data: Buffer.alloc(5_000_000), deflate: true }]),
      zip('dup.zip', [{ name: 'a.txt', data: 'x' }, { name: 'A.txt', data: 'y' }]),
    ]
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    const u = await call('projects:extractZip', { zipPath: good, destParent: join(base, 'out'), folderName: 'u' })
    expect(!u.ok || !u.data?.ok, 'a user unpacked a ZIP')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    for (const z of evil) {
      const r = (await call('projects:extractZip', { zipPath: z, destParent: join(base, 'out'), folderName: 'e' })).data
      expect(r && !r.ok, `unsafe ZIP accepted: ${z} ${JSON.stringify(r)}`)
    }
    expect(!fs.existsSync(join(base, 'out', 'e')) || fs.readdirSync(join(base, 'out', 'e')).length === 0, 'something was written from an unsafe ZIP')
    expect(!fs.existsSync(join(base, 'escape.txt')), 'path traversal wrote outside')
    const ex = (await call('projects:extractZip', { zipPath: good, destParent: join(base, 'out'), folderName: 'shop' })).data
    expect(ex?.ok && ex.files === 2 && /shop[\\/]shop$/.test(ex.path) && fs.existsSync(join(ex.path, 'src', 'a.js')), `extract: ${JSON.stringify(ex)}`)
    const again = (await call('projects:extractZip', { zipPath: good, destParent: join(base, 'out'), folderName: 'shop' })).data
    expect(again && !again.ok && /already exists/.test(again.error), 'unpacked over an existing folder')
    const projectId = (await call('projects:add', { path: join(base, 'main'), name: 'Multi Main' })).data?.id
    const ownedId = (await call('projects:add', { path: join(base, 'owned'), name: 'Multi Owned' })).data?.id
    expect(!!projectId && !!ownedId, 'projects not added')
    const a1 = (await call('projects:addApps', { projectId, path: join(base, 'other'), role: 'BACKEND' })).data
    expect(a1?.ok && a1.apps.length === 1, `add folder: ${JSON.stringify(a1)}`)
    const a2 = ex?.ok ? (await call('projects:addApps', { projectId, path: ex.path })).data : null
    expect(a2?.ok, `add zip apps: ${JSON.stringify(a2)}`)
    const clash = (await call('projects:addApps', { projectId, path: join(base, 'owned') })).data
    expect(clash && !clash.ok && /belongs/.test(clash.error), `clash: ${JSON.stringify(clash)}`)
    const inside = (await call('projects:addApps', { projectId, path: join(base, 'main') })).data
    expect(inside && !inside.ok, 'added the project own folder again')
    const det = (await call('projects:detail', { id: projectId })).data
    const paths = (det?.apps ?? []).map((x: any) => x.path)
    expect(paths.length === 3 && paths.some((p: string) => /other$/.test(p)) && paths.some((p: string) => /shop$/.test(p)), `detail apps: ${JSON.stringify(paths)}`)
    expect(det?.apps?.find((x: any) => /other$/.test(x.path))?.role === 'BACKEND', 'manual role not kept')
    expect(fs.existsSync(join(base, 'other', 'package.json')) && !fs.existsSync(join(base, 'main', 'other')), 'files were moved or copied')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    const ua = await call('projects:addApps', { projectId, path: join(base, 'elsewhere') })
    expect(!ua.ok || !ua.data?.ok, 'a user added apps to someone else\u2019s project')
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_MULTISOURCE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 5 step 2: master controls – start by role (with what it needs), restart all, build all, backup all. */
async function smokeTestMaster(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const net = await import('node:net')
  const { tmpdir } = await import('node:os')
  const base = join(tmpdir(), `ddcc-master-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'suite')
  const server = "require('http').createServer((q, s) => s.end('hi ' + process.env.npm_package_name)).listen(Number(process.env.PORT), process.env.HOST, () => console.log('listening ' + process.env.npm_package_name))"
  for (const n of ['api', 'admin', 'user']) {
    fs.mkdirSync(join(root, n, 'node_modules'), { recursive: true })
    fs.writeFileSync(join(root, n, 'package.json'), JSON.stringify({ name: `suite-${n}`, version: '1.0.0', scripts: { start: 'node server.js', build: 'node b.js' } }, null, 2))
    fs.writeFileSync(join(root, n, 'server.js'), server)
    fs.writeFileSync(join(root, n, 'b.js'), "require('fs').writeFileSync(__dirname + '/out.txt', 'built'); console.log('built')")
  }
  const freePort = (): Promise<number> =>
    new Promise((resolve) => {
      const sv = net.createServer().listen(0, '127.0.0.1', () => {
        const p = (sv.address() as { port: number }).port
        sv.close(() => resolve(p))
      })
    })
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  const settle = async (id: string): Promise<any> => {
    let pr: any = null
    for (let i = 0; i < 400; i++) {
      pr = (await call('runner:projectStatus', { projectId: id })).data
      if (pr && pr.state !== 'starting' && pr.state !== 'stopping') return pr
      await sleep(300)
    }
    return pr
  }
  const status = async (appId: string): Promise<any> => (await call('runner:status', { appIds: [appId] })).data?.[0]
  let id = ''
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const added = (await call('projects:add', { path: root, name: 'Master Suite' })).data
    id = added?.id
    const apps = (await call('projects:detail', { id })).data?.apps ?? []
    const [api, admin, user] = ['api', 'admin', 'user'].map((n) => apps.find((a: any) => a.name === `suite-${n}`))
    expect(!!api && !!admin && !!user, `apps: ${JSON.stringify(apps.map((a: any) => a.name))}`)
    const edit = async (a: any, role: string, needs: string[]): Promise<any> =>
      (await call('projects:updateApp', { id: a.id, name: a.name, role, port: await freePort(), startOrder: 0, startScript: 'start', buildScript: 'build', ownsMigrations: false, needs })).data
    expect((await edit(api, 'BACKEND', []))?.ok && (await edit(admin, 'ADMIN', [api.id]))?.ok && (await edit(user, 'USER', [api.id]))?.ok, 'app edits failed')
    for (const a of [api, admin, user]) await call('projects:approveCommands', { id: a.id, approve: true })

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('build:startAll', { projectId: id })).ok && !(await call('backups:runProjectAll', { projectId: id })).ok && !(await call('runner:startProject', { projectId: id, roles: ['ADMIN'] })).ok, 'a user reached the master controls')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    expect((await call('runner:startProject', { projectId: id, roles: ['NOPE'] })).data?.ok === false, 'unknown role accepted')
    expect(/no Worker app/i.test((await call('runner:startProject', { projectId: id, roles: ['WORKER'] })).data?.error ?? ''), 'missing role not explained')
    // Start Admin: the backend it needs first, then admin; the user app stays stopped.
    expect((await call('runner:startProject', { projectId: id, roles: ['ADMIN'] })).data?.ok, 'start admin refused')
    const p1 = await settle(id)
    const s1 = (p1?.steps ?? []).map((x: any) => `${x.name}:${x.state}`).join(',')
    expect(p1?.state === 'started' && s1 === 'suite-api:running,suite-admin:running', `start admin: ${JSON.stringify(p1)}`)
    expect((await status(user.id))?.status !== 'running', 'user app started with admin')
    const apiFirst = (await status(api.id))?.startedAt
    // Restart all: stops what runs, then starts all three in order, each checked.
    await sleep(1100)
    expect((await call('runner:startProject', { projectId: id, restart: true })).data?.ok, 'restart refused')
    const p2 = await settle(id)
    const s2 = (p2?.steps ?? []).map((x: any) => `${x.name}:${x.state}`).join(',')
    const apiAgain = (await status(api.id))?.startedAt
    expect(p2?.state === 'started' && /suite-api:running/.test(s2) && /suite-admin:running/.test(s2) && /suite-user:running/.test(s2) && !/already/.test(s2), `restart: ${JSON.stringify(p2)}`)
    expect(!!apiFirst && !!apiAgain && apiAgain > apiFirst, 'restart did not start the backend again')
    await call('runner:stopProject', { projectId: id })

    // Build all: one after another, each its own outputs.
    const b = (await call('build:startAll', { projectId: id })).data
    expect(b?.ok && b.queued.length === 3 && b.skipped.length === 0, `build all: ${JSON.stringify(b)}`)
    expect((await call('build:startAll', { projectId: id })).data?.ok === false, 'build all twice at once')
    let hist: any[] = []
    for (let i = 0; i < 300; i++) {
      hist = (await call('build:history', { projectId: id })).data ?? []
      if (hist.length === 3 && hist.every((h: any) => h.state !== 'running')) break
      await sleep(500)
    }
    expect(hist.length === 3 && hist.every((h: any) => h.state === 'succeeded') && new Set(hist.map((h: any) => h.appId)).size === 3, `build history: ${JSON.stringify(hist.map((h: any) => [h.appId, h.state, h.message]))}`)

    // Backup all: each part listed with its own result.
    const folder = join(base, 'bk')
    fs.mkdirSync(folder, { recursive: true })
    expect((await call('backups:settings', { folder, mode: 'windows' })).data?.ok, 'backup settings')
    const bk = (await call('backups:runProjectAll', { projectId: id })).data
    expect(bk?.ok && bk.results.some((r: any) => r.what === 'Project files' && r.ok && fs.existsSync(r.path)), `backup all: ${JSON.stringify(bk)}`)
  } finally {
    if (id) await call('runner:stopProject', { projectId: id })
    await call('auth:logout')
    await sleep(500)
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
  console.log(`SMOKE_MASTER ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 5 step 3: relationship map from evidence only. */
async function smokeTestRelations(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const base = join(tmpdir(), `ddcc-relations-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'rel')
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(root, rel)), { recursive: true })
    fs.writeFileSync(join(root, rel), data)
  }
  try {
    put('api/package.json', JSON.stringify({ name: 'rel-api', scripts: { start: 'node s.js' }, dependencies: { express: '4' } }))
    put('api/prisma/migrations/1_init/migration.sql', 'select 1;')
    put('web/package.json', JSON.stringify({ name: 'rel-web', scripts: { start: 'vite' }, dependencies: { react: '18', vite: '5' } }))
    put('web/src/api.ts', "export const API = 'http://localhost:4711/api'\nconst db = 'postgres://bob:hunter2@localhost:5432/x'\nexport const other = 'http://127.0.0.1:9999'\n")
    put('web/.env', 'SECRET_URL=http://localhost:4712\n')
    put('web/node_modules/x/index.js', "fetch('http://localhost:4712')")
    put('worker/package.json', JSON.stringify({ name: 'rel-worker', scripts: { start: 'node w.js' }, dependencies: { 'rel-shared': 'file:../shared' } }))
    put('worker/migrations/001.sql', 'select 1;')
    put('worker/w.js', "const u = 'http://user:Pa55word@127.0.0.1:4712/q'\n")
    put('shared/package.json', JSON.stringify({ name: 'rel-shared', version: '1.0.0', main: 'index.js', dependencies: { lodash: '4' } }))
    put('shared/index.js', 'module.exports = {}\n')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const id = (await call('projects:add', { path: root, name: 'Rel Map' })).data?.id
    const apps = (await call('projects:detail', { id })).data?.apps ?? []
    const app = (n: string): any => apps.find((a: any) => a.name === `rel-${n}`)
    const [api, web, worker, shared] = ['api', 'web', 'worker', 'shared'].map(app)
    expect(!!api && !!web && !!worker && !!shared, `apps: ${JSON.stringify(apps.map((a: any) => a.name))}`)
    const edit = async (a: any, port: number | null, needs: string[]): Promise<any> =>
      (await call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port, startOrder: 0, startScript: a.startCommand ? 'start' : null, buildScript: null, ownsMigrations: false, needs })).data
    expect((await edit(api, 4711, []))?.ok && (await edit(worker, 4712, []))?.ok && (await edit(web, 5173, [api.id]))?.ok, 'edits failed')
    const r = (await call('projects:relations', { projectId: id })).data
    const link = (f: any, t: any, k: string): any => r?.links?.find((l: any) => l.fromId === f.id && l.toId === t.id && l.kind === k)
    const calls = link(web, api, 'calls')
    expect(!!calls && calls.evidence[0]?.file === 'src/api.ts' && calls.evidence[0]?.line === 1, `web→api calls: ${JSON.stringify(r?.links)}`)
    expect(!!link(web, api, 'configured'), 'configured link missing')
    expect(!!link(worker, shared, 'package'), 'package link missing')
    expect(!link(web, worker, 'calls'), 'a link from .env or node_modules was made')
    expect(!r?.links?.some((l: any) => l.evidence.some((e: any) => /\.env$|node_modules/.test(e.file))), 'evidence from .env / node_modules')
    expect(r?.links?.length === 3, `unexpected links: ${JSON.stringify(r?.links?.map((l: any) => [l.fromId, l.toId, l.kind]))}`)
    expect(!JSON.stringify(r).includes('hunter2') && !JSON.stringify(r).includes('Pa55word'), 'a password appeared')
    expect(r?.notes?.some((n: string) => /migration folders/.test(n) && /rel-api/.test(n) && /rel-worker/.test(n)), `migration note: ${JSON.stringify(r?.notes)}`)
    expect(r?.apps?.find((a: any) => a.id === api.id)?.migrations?.includes('prisma/migrations'), 'migrations folder not listed')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('projects:relations', { projectId: id })).data, "a user read another person's project map")
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_RELATIONS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 14 step 1: products and the review for sale (credentials, private files, licences). */
async function smokeTestProductReview(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { randomBytes } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const { licenceCategory } = await import('./products/review')
  const base = join(tmpdir(), `ddcc-product-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'shopapp')
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(root, rel)), { recursive: true })
    fs.writeFileSync(join(root, rel), data)
  }
  const token = 'ghp_' + randomBytes(27).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 36)
  try {
    const cases: [string, string][] = [['MIT', 'permissive'], ['(MIT OR GPL-3.0)', 'permissive'], ['MIT AND GPL-2.0-only', 'strong-copyleft'], ['LGPL-2.1+', 'weak-copyleft'], ['CC-BY-NC-4.0', 'restricted'], ['UNLICENSED', 'restricted'], ['Apache-2.0', 'permissive'], ['AGPL-3.0-or-later', 'strong-copyleft'], ['WeirdThing', 'unknown'], ['', 'unknown']]
    for (const [l, c] of cases) expect(licenceCategory(l) === c, `licence ${l} → ${licenceCategory(l)}, expected ${c}`)
    put('package.json', JSON.stringify({ name: 'shopapp', license: 'UNLICENSED', scripts: { start: 'node s.js' }, dependencies: { express: '4' } }))
    put('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: {
      '': { name: 'shopapp' },
      'node_modules/express': { version: '4.19.0', license: 'MIT' },
      'node_modules/gpl-lib': { version: '1.0.0', license: 'GPL-3.0' },
      'node_modules/nc-lib': { version: '2.0.0', license: 'CC-BY-NC-4.0' },
      'node_modules/mystery': { version: '0.1.0' },
      'node_modules/express/node_modules/dual': { version: '1.1.0', license: '(MIT OR GPL-3.0)' },
      'node_modules/dev-gpl': { version: '9.9.9', license: 'GPL-3.0', dev: true }
    } }))
    put('src/github.js', `export const token = '${token}'\n`)
    put('.env', 'DB_PASSWORD=TopSecretEnvValue1\n')
    put('.env.example', 'DB_PASSWORD=\n')
    put('certs/server.pem', '-----BEGIN NOTHING-----\n')
    put('data/app.sqlite', 'x')
    const before = fs.readdirSync(root, { recursive: true }).length
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: root, name: 'Shop App' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    expect((await call('products:save', { projectId, name: 'S', version: '1.0.0', appIds: [appId] })).data?.ok === false, 'short name accepted')
    expect((await call('products:save', { projectId, name: 'Shop', version: 'v1', appIds: [appId] })).data?.ok === false, 'bad version accepted')
    expect((await call('products:save', { projectId, name: 'Shop', version: '1.0.0', appIds: ['nope'] })).data?.ok === false, 'foreign app accepted')
    const saved = (await call('products:save', { projectId, name: 'Shop Pro', version: '1.0.0', appIds: [appId] })).data
    expect(saved?.ok, `save: ${JSON.stringify(saved)}`)
    const id = saved?.id
    const r = (await call('products:review', { id })).data
    const rv = r?.review
    expect(r?.ok, `review: ${JSON.stringify(r)?.slice(0, 300)}`)
    const names = (rv?.components ?? []).map((c: any) => `${c.name}:${c.category}`).sort().join(',')
    expect(names === 'dual:permissive,express:permissive,gpl-lib:strong-copyleft,mystery:unknown,nc-lib:restricted', `components: ${names}`)
    expect(rv?.blockers?.some((b: string) => /credential/.test(b)) && rv.blockers.some((b: string) => /GPL/.test(b)) && rv.blockers.some((b: string) => /commercial restrictions/.test(b)), `blockers: ${JSON.stringify(rv?.blockers)}`)
    const priv = (rv?.privateFiles ?? []).map((f: any) => f.file).sort().join(',')
    expect(priv === '.env,certs/server.pem,data/app.sqlite', `private files: ${priv}`)
    expect(rv?.ownLicence === 'UNLICENSED', `own licence: ${rv?.ownLicence}`)
    const json = JSON.stringify(rv)
    expect(!json.includes(token) && !json.includes('TopSecretEnvValue1'), 'a secret value appeared in the review')
    const row = ((await call('products:list')).data ?? []).find((x: any) => x.id === id)
    expect(row?.reviewState === 'blocked' && row.apps[0]?.id === appId, `row: ${JSON.stringify(row)}`)
    expect((await call('products:lastReview', { id })).data?.at === rv?.at, 'review not kept')
    expect(fs.readdirSync(root, { recursive: true }).length === before && fs.readFileSync(join(root, '.env'), 'utf8').includes('TopSecretEnvValue1'), 'project files changed')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('products:list')).ok && !(await call('products:review', { id })).ok && !(await call('products:save', { projectId, name: 'X1', version: '1.0.0', appIds: [appId] })).ok, 'a user reached the Product Studio')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('products:remove', { id, confirm: false })).data?.ok === false, 'removed without confirmation')
    expect((await call('products:remove', { id, confirm: true })).data?.ok && fs.existsSync(join(root, 'package.json')), 'remove failed or touched files')
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_PRODUCTREVIEW ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 14 step 2: product branding, settings and customers (no secrets). */
async function smokeTestProductBrand(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { randomBytes } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const { productsRoot } = await import('./products/branding')
  const base = join(tmpdir(), `ddcc-brand-${process.pid}`)
  rmTemp(fs, base)
  const root = join(base, 'brandapp')
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'brandapp', scripts: { start: 'node s.js' } }))
  const png = join(base, 'logo.png')
  fs.writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(64)]))
  fs.writeFileSync(join(base, 'fake.png'), 'not a png')
  fs.writeFileSync(join(base, 'evil.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  fs.writeFileSync(join(base, 'ok.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>')
  const token = 'ghp_' + randomBytes(27).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 36)
  let id = ''
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: root, name: 'Brand App' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    id = (await call('products:save', { projectId, name: 'Brand Pro', version: '2.1.0', appIds: [appId] })).data?.id
    const sb = async (branding: any, settings: any[] = []): Promise<any> => (await call('products:saveBranding', { id, branding, settings })).data
    expect((await sb({ primaryColor: 'red' }))?.ok === false, 'bad colour accepted')
    expect((await sb({ website: 'http://x.com' }))?.ok === false, 'http website accepted')
    expect((await sb({ productName: '<b>x</b>' }))?.ok === false, 'markup in name accepted')
    expect(/password or key/.test((await sb({}, [{ key: 'DB_PASSWORD', label: 'x', default: '' }]))?.error ?? ''), 'secret setting name accepted')
    expect(/looks like a key/.test((await sb({}, [{ key: 'GITHUB_X', label: 'x', default: token }]))?.error ?? ''), 'secret default accepted')
    expect((await sb({}, [{ key: 'lower', label: '', default: '' }]))?.ok === false, 'lower-case key accepted')
    const ok = await sb({ productName: 'Brand Pro', company: 'Acme Ltd', website: 'https://acme.example.com', supportEmail: 'help@acme.example.com', primaryColor: '#112233', accentColor: '#445566', copyright: '© 2026 Acme Ltd' }, [{ key: 'SITE_TITLE', label: 'Title', default: 'Brand Pro' }, { key: 'DEFAULT_LANGUAGE', label: 'Language', default: '' }])
    expect(ok?.ok, `branding: ${JSON.stringify(ok)}`)
    expect((await call('products:setLogo', { id, path: join(base, 'fake.png') })).data?.ok === false, 'fake PNG accepted')
    expect(/scripts/.test((await call('products:setLogo', { id, path: join(base, 'evil.svg') })).data?.error ?? ''), 'SVG with script accepted')
    expect((await call('products:setLogo', { id, path: png })).data?.ok, 'PNG logo refused')
    let d = (await call('products:detail', { id })).data
    expect(d?.branding?.company === 'Acme Ltd' && /^logo-product-\d+\.png$/.test(d.branding.logo ?? '') && d.settings.length === 2, `detail: ${JSON.stringify(d)}`)
    expect(fs.existsSync(join(productsRoot(), id, d?.branding?.logo ?? 'x')), 'logo not copied into DDCC data')
    expect(/^data:image\/png;base64,/.test((await call('products:logo', { id, file: d?.branding?.logo })).data ?? ''), 'logo preview missing')
    expect((await call('products:logo', { id, file: '../../config/x.png' })).data === null, 'logo path traversal')
    const sc = async (req: any): Promise<any> => (await call('products:saveCustomer', { productId: id, branding: {}, values: {}, ...req })).data
    const c1 = await sc({ name: 'Beta Shop', email: 'it@beta.example.com', branding: { primaryColor: '#aa0000', productName: 'Beta Store' }, values: { SITE_TITLE: 'Beta Store' } })
    expect(c1?.ok, `customer: ${JSON.stringify(c1)}`)
    expect((await sc({ name: 'Beta Shop' }))?.ok === false, 'duplicate customer accepted')
    expect((await sc({ name: 'Gamma', values: { OTHER: 'x' } }))?.ok === false, 'unknown setting accepted')
    expect(/looks like a key/.test((await sc({ name: 'Gamma', values: { SITE_TITLE: token } }))?.error ?? ''), 'secret value accepted')
    expect((await sc({ name: 'Gamma', email: 'nope' }))?.ok === false, 'bad email accepted')
    expect((await call('products:setLogo', { id, customerId: c1?.id, path: join(base, 'ok.svg') })).data?.ok, 'customer SVG refused')
    const pv = (await call('products:preview', { id, customerId: c1?.id })).data
    expect(pv?.customer === 'Beta Shop' && pv.branding.primaryColor === '#aa0000' && pv.branding.accentColor === '#445566' && pv.branding.productName === 'Beta Store' && pv.branding.company === 'Acme Ltd' && /\.svg$/.test(pv.branding.logo) && pv.settings.SITE_TITLE === 'Beta Store' && pv.empty.join() === 'DEFAULT_LANGUAGE', `preview: ${JSON.stringify(pv)}`)
    const gp = (await call('products:preview', { id })).data
    expect(gp?.customer === null && gp.branding.primaryColor === '#112233' && gp.settings.SITE_TITLE === 'Brand Pro', `general preview: ${JSON.stringify(gp)}`)
    // Editing the customer keeps its logo.
    expect((await sc({ id: c1?.id, name: 'Beta Shop', branding: { primaryColor: '#bb0000' }, values: {} }))?.ok, 'customer edit failed')
    d = (await call('products:detail', { id })).data
    const cr = d?.customers?.[0]
    expect(cr?.branding?.primaryColor === '#bb0000' && /\.svg$/.test(cr.branding.logo ?? '') && !cr.branding.productName, `customer after edit: ${JSON.stringify(cr)}`)
    expect(!JSON.stringify(d).includes(token), 'a secret was stored')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('products:detail', { id })).ok && !(await call('products:saveCustomer', { productId: id, name: 'Hack', branding: {}, values: {} })).ok && !(await call('products:setLogo', { id, path: png })).ok, 'a user reached product branding')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('products:removeCustomer', { id: c1?.id, confirm: false })).data?.ok === false, 'customer removed without confirmation')
    expect((await call('products:removeCustomer', { id: c1?.id, confirm: true })).data?.ok, 'customer not removed')
    expect(fs.readdirSync(root).join() === 'package.json', 'project files changed')
  } finally {
    if (id) await call('products:remove', { id, confirm: true })
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_PRODUCTBRAND ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 14 step 3: the final package, only after approval. */
async function smokeTestProductPackage(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { createHash, randomBytes } = await import('node:crypto')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-package-${process.pid}`)
  rmTemp(fs, base)
  const put = (rel: string, data: string): void => {
    fs.mkdirSync(dirname(join(base, rel)), { recursive: true })
    fs.writeFileSync(join(base, rel), data)
  }
  const token = 'ghp_' + randomBytes(27).toString('base64').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 36)
  let id = ''
  try {
    put('pkgapp/web/package.json', JSON.stringify({ name: 'pkg-web', scripts: { build: 'vite build' }, dependencies: { express: '4' } }))
    put('pkgapp/web/package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/express': { version: '4.19.0', license: 'MIT' }, 'node_modules/@scope/tool': { version: '1.0.0', license: 'GPL-3.0' } } }))
    put('pkgapp/web/node_modules/express/LICENSE', 'The MIT License\n\nCopyright (c) Express authors\n')
    put('pkgapp/api/package.json', JSON.stringify({ name: 'pkg-api', scripts: { start: 'node s.js' } }))
    put('out-web/web/index.html', '<h1>hi</h1>')
    put('out-web/web/app.js', `const t = '${token}'\n`)
    put('out-web/web/app.js.map', '{}')
    put('out-web/web/.env', 'X=1')
    put('out-web/setup.exe', 'MZ fake')
    put('out-api/server.js', 'console.log(1)')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'pkgapp'), name: 'Pkg App' })).data?.id
    const apps = (await call('projects:detail', { id: projectId })).data?.apps ?? []
    const web = apps.find((a: any) => a.name === 'pkg-web')
    const api = apps.find((a: any) => a.name === 'pkg-api')
    id = (await call('products:save', { projectId, name: 'Pkg Suite', version: '3.0.0', appIds: [web?.id, api?.id] })).data?.id
    await call('products:saveBranding', { id, branding: { company: 'Acme Ltd', productName: 'Pkg Suite' }, settings: [{ key: 'SITE_TITLE', label: 'Title', default: 'Pkg' }] })
    const cust = (await call('products:saveCustomer', { productId: id, name: 'Delta Corp', branding: {}, values: { SITE_TITLE: 'Delta Portal' } })).data?.id
    const prep = async (req: any = {}): Promise<any> => (await call('products:preparePackage', { id, customerId: cust, ...req })).data
    let pl = await prep()
    expect(!pl?.token && pl?.blockers?.some((b: string) => /Review for sale/.test(b)), `no review: ${JSON.stringify(pl)}`)
    await call('products:review', { id })
    pl = await prep()
    expect(!pl?.token && pl.blockers.some((b: string) => /block a sale/.test(b)) && pl.blockers.some((b: string) => /pkg-web has no kept successful build/.test(b)), `blocked: ${JSON.stringify(pl?.blockers)}`)
    await prisma.build.create({ data: { appId: web.id, command: 'npm run build', state: 'succeeded', outputPath: join(base, 'out-web'), createdById: null } })
    await prisma.build.create({ data: { appId: api.id, command: 'npm run build', state: 'succeeded', outputPath: join(base, 'out-api'), createdById: null } })
    pl = await prep({ acceptReview: true })
    expect(!pl?.token && pl.blockers.some((b: string) => /build output contains/.test(b)), `secret in build not blocked: ${JSON.stringify(pl?.blockers)}`)
    put('out-web/web/app.js', 'console.log("clean")\n')
    pl = await prep({ acceptReview: true })
    expect(!!pl?.token && pl.blockers.length === 0 && pl.warnings.some((w: string) => /although the review/.test(w)), `plan: ${JSON.stringify(pl)}`)
    const ex = (pl?.excluded ?? []).map((x: any) => x.file).sort().join(',')
    expect(ex === 'apps/pkg-web/web/.env,apps/pkg-web/web/app.js.map', `excluded: ${ex}`)
    expect(/^Pkg-Suite-3\.0\.0-Delta-Corp-\d{8}-\d{6}\.zip$/.test(pl?.fileName ?? ''), `file name: ${pl?.fileName}`)
    expect((await call('products:startPackage', { token: pl?.token, confirm: false })).data?.ok === false, 'packaged without approval')
    pl = await prep({ acceptReview: true })
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('products:startPackage', { token: pl?.token, confirm: true })).ok && !(await call('products:preparePackage', { id })).ok, 'a user reached packaging')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    // A file changing after the preview stops the packaging.
    await new Promise((r) => setTimeout(r, 30))
    put('out-api/server.js', 'console.log(2)')
    expect(/changed after the preview/.test((await call('products:startPackage', { token: pl?.token, confirm: true })).data?.error ?? ''), 'changed file not noticed')
    pl = await prep({ acceptReview: true })
    const done = (await call('products:startPackage', { token: pl?.token, confirm: true, releaseNotes: 'First public release.' })).data
    expect(done?.ok, `package: ${JSON.stringify(done)}`)
    expect((await call('products:startPackage', { token: pl?.token, confirm: true })).data?.ok === false, 'approval used twice')
    const list = (await call('products:packages', { id })).data ?? []
    expect(list.length === 1 && list[0].file === done?.file && list[0].sha256 === done?.sha256, `packages: ${JSON.stringify(list)}`)
    const { productsRoot } = await import('./products/branding')
    const zipPath = join(productsRoot(), id, 'packages', done?.file ?? 'x')
    expect(fs.existsSync(zipPath) && createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex') === done?.sha256, 'zip or checksum wrong')
    const un = (await call('projects:extractZip', { zipPath, destParent: base, folderName: 'unz' })).data
    expect(un?.ok, `unpack: ${JSON.stringify(un)}`)
    const u = (rel: string): string => (fs.existsSync(join(base, 'unz', rel)) ? fs.readFileSync(join(base, 'unz', rel), 'utf8') : '')
    expect(/Licensee: Delta Corp/.test(u('LICENSE.txt')) && /Acme Ltd/.test(u('LICENSE.txt')) && /not legal advice/.test(u('LICENSE.txt')), 'licence text wrong')
    expect(/express 4\.19\.0/.test(u('THIRD-PARTY-NOTICES.txt')) && /Copyright \(c\) Express authors/.test(u('THIRD-PARTY-NOTICES.txt')) && /@scope\/tool 1\.0\.0/.test(u('THIRD-PARTY-NOTICES.txt')), 'notices wrong')
    const sbom = JSON.parse(u('sbom.cdx.json') || '{}')
    expect(sbom.bomFormat === 'CycloneDX' && sbom.specVersion === '1.5' && sbom.components?.some((c: any) => c.purl === 'pkg:npm/%40scope/tool@1.0.0' && c.licenses?.[0]?.license?.id === 'GPL-3.0'), `sbom: ${u('sbom.cdx.json').slice(0, 300)}`)
    expect(JSON.parse(u('config/settings.json') || '{}').SITE_TITLE === 'Delta Portal' && JSON.parse(u('config/branding.json') || '{}').company === 'Acme Ltd', 'config wrong')
    expect(/First public release/.test(u('RELEASE-NOTES.md')) && /apps\/pkg-web\/web/.test(u('INSTALL.md')) && /setup\.exe/.test(u('INSTALL.md')), 'docs wrong')
    expect(u('apps/pkg-web/web/index.html') === '<h1>hi</h1>' && u('apps/pkg-api/server.js') === 'console.log(2)' && !fs.existsSync(join(base, 'unz', 'apps/pkg-web/web/.env')) && !fs.existsSync(join(base, 'unz', 'apps/pkg-web/web/app.js.map')), 'app files wrong')
    expect(fs.existsSync(join(base, 'pkgapp', 'web', 'package.json')) && fs.existsSync(join(base, 'out-web', 'web', '.env')), 'source or build files removed')
  } finally {
    if (id) {
      const { productsRoot } = await import('./products/branding')
      fs.rmSync(join(productsRoot(), id), { recursive: true, force: true })
      await call('products:remove', { id, confirm: true })
    }
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_PRODUCTPACKAGE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 15 step 1: product licences – signed keys checked offline, device limits, revocation. */
async function smokeTestLicences(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { createRequire } = await import('node:module')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const { VERIFY_LICENCE_JS } = await import('../shared/licences')
  const base = join(tmpdir(), `ddcc-licences-${process.pid}`)
  rmTemp(fs, base)
  fs.mkdirSync(join(base, 'app'), { recursive: true })
  fs.writeFileSync(join(base, 'app', 'package.json'), JSON.stringify({ name: 'licapp', scripts: { start: 'node s.js' } }))
  const future = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10)
  let id = ''
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'app'), name: 'Lic App' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    id = (await call('products:save', { projectId, name: 'Lic Pro', version: '2.4.1', appIds: [appId] })).data?.id
    const cust = (await call('products:saveCustomer', { productId: id, name: 'Omega Ltd', branding: {}, values: {} })).data?.id
    const issue = async (req: any): Promise<any> => (await call('licences:issue', { productId: id, maxDevices: 1, ...req })).data
    expect(/needs an expiry/.test((await issue({ type: 'trial', holder: 'Tri Al' }))?.error ?? ''), 'trial without expiry accepted')
    expect(/no expiry/.test((await issue({ type: 'lifetime', holder: 'Li Fe', expiresOn: future }))?.error ?? ''), 'lifetime with expiry accepted')
    expect(/past/.test((await issue({ type: 'personal', holder: 'Pa St', expiresOn: '2020-01-01' }))?.error ?? ''), 'past expiry accepted')
    expect(/needs a customer/.test((await issue({ type: 'customer', holder: 'No Cust' }))?.error ?? ''), 'customer licence without customer accepted')
    expect((await issue({ type: 'personal', holder: 'X', maxDevices: 0 }))?.ok === false, 'zero devices accepted')
    const l1 = await issue({ type: 'professional', customerId: cust, maxDevices: 2, expiresOn: future })
    expect(l1?.ok && /^DDCC-LIC1\./.test(l1.key), `issue: ${JSON.stringify(l1)}`)
    const ck = (await call('licences:check', { key: l1?.key })).data
    expect(ck?.valid && ck.known && !ck.revoked && ck.payload?.holder === 'Omega Ltd' && ck.payload.ver === '2' && ck.payload.devices === 2, `check: ${JSON.stringify(ck)}`)
    const parts = String(l1?.key).split('.')
    const forged = `${parts[0]}.${Buffer.from(JSON.stringify({ ...ck?.payload, devices: 999 })).toString('base64url')}.${parts[2]}`
    expect((await call('licences:check', { key: forged })).data?.valid === false, 'forged key accepted')
    // The checker shipped with packages works offline with the public key.
    const pem = (await call('licences:publicKey')).data?.pem
    fs.mkdirSync(join(base, 'verifier'), { recursive: true })
    fs.writeFileSync(join(base, 'verifier', 'public-key.pem'), pem ?? '')
    fs.writeFileSync(join(base, 'verifier', 'verify-licence.js'), VERIFY_LICENCE_JS)
    const { verifyLicence } = createRequire(join(base, 'verifier', 'x.js'))('./verify-licence.js')
    expect(verifyLicence(l1?.key).ok === true && verifyLicence(forged).ok === false, 'offline checker wrong')
    // Devices: two seats.
    const act = async (deviceId: string): Promise<any> => (await call('licences:activate', { licenceId: l1?.id, deviceId, deviceName: deviceId })).data
    const a1 = await act('PC-AAAA-1111')
    const a2 = await act('PC-BBBB-2222')
    expect(a1?.ok && a2?.ok && /^DDCC-ACT1\./.test(a1.token), `activations: ${JSON.stringify([a1, a2])}`)
    expect((await act('PC-AAAA-1111'))?.token === a1?.token, 'same device took a second seat')
    expect(/in use/.test((await act('PC-CCCC-3333'))?.error ?? ''), 'device limit not enforced')
    expect((await act('bad id!'))?.ok === false, 'bad device id accepted')
    expect(verifyLicence(l1?.key, { activation: a1?.token, deviceId: 'PC-AAAA-1111' }).ok && !verifyLicence(l1?.key, { activation: a1?.token, deviceId: 'PC-OTHER-9999' }).ok, 'activation check wrong')
    let rows = (await call('licences:list', { productId: id })).data ?? []
    const actRow = rows[0]?.activations?.find((a: any) => a.deviceId === 'PC-BBBB-2222')
    expect((await call('licences:deactivate', { id: actRow?.id, confirm: false })).data?.ok === false, 'deactivated without confirmation')
    expect((await call('licences:deactivate', { id: actRow?.id, confirm: true })).data?.ok && (await act('PC-CCCC-3333'))?.ok, 'freed seat not usable')
    rows = (await call('licences:list', { productId: id })).data ?? []
    expect(rows[0]?.activeDevices === 2 && rows[0].activations.length === 3, `history: ${JSON.stringify(rows[0]?.activations)}`)
    // Revocation.
    expect(/reason/.test((await call('licences:revoke', { id: l1?.id, reason: '', confirm: true })).data?.error ?? ''), 'revoked without reason')
    expect((await call('licences:revoke', { id: l1?.id, reason: 'Refunded', confirm: true })).data?.ok, 'revoke failed')
    expect((await call('licences:check', { key: l1?.key })).data?.revoked === true, 'revocation not shown')
    expect(/revoked/.test((await act('PC-DDDD-4444'))?.error ?? ''), 'revoked licence activated')
    const rl = (await call('licences:revocationList', { productId: id })).data
    expect(rl?.ok && rl.count === 1 && verifyLicence(l1?.key, { revocationList: rl.list }).ok === false && /revoked/.test(verifyLicence(l1?.key, { revocationList: rl.list }).reason), 'revocation list not honoured offline')
    // Expiry.
    const l2 = await issue({ type: 'lifetime', holder: 'Life Time' })
    expect(l2?.ok && (await call('licences:check', { key: l2.key })).data?.payload?.exp === null, 'lifetime licence wrong')
    await prisma.productLicence.update({ where: { id: l2.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    rows = (await call('licences:list', { productId: id })).data ?? []
    expect(rows.find((r: any) => r.id === l2?.id)?.state === 'expired' && /expired/.test((await call('licences:activate', { licenceId: l2?.id, deviceId: 'PC-EEEE-5555' })).data?.error ?? ''), 'expired licence not handled')
    expect(/licence\(s\) issued/.test((await call('products:remove', { id, confirm: true })).data?.error ?? ''), 'product with licences removed')
    const audits = await prisma.auditLog.count({ where: { targetId: id, action: { startsWith: 'licence.' } } })
    expect(audits >= 7, `audit entries: ${audits}`)
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('licences:list', {})).ok && !(await call('licences:issue', { productId: id, type: 'personal', holder: 'Hack', maxDevices: 1 })).ok && !(await call('licences:publicKey')).ok, 'a user reached licences')
  } finally {
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_LICENCES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 15 step 2: marketplace – orders, manual payment approval, refunds, deliveries, support, releases. */
async function smokeTestMarketplace(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { paths } = await import('./core/paths')
  const { productsRoot } = await import('./products/branding')
  const base = join(tmpdir(), `ddcc-market-${process.pid}`)
  rmTemp(fs, base)
  fs.mkdirSync(join(base, 'app'), { recursive: true })
  fs.mkdirSync(join(base, 'out'), { recursive: true })
  fs.writeFileSync(join(base, 'app', 'package.json'), JSON.stringify({ name: 'mktapp', scripts: { start: 'node s.js' } }))
  fs.writeFileSync(join(base, 'slip.pdf'), '%PDF-1.4\n% test slip\n')
  fs.writeFileSync(join(base, 'slip.txt'), 'not a slip')
  let id = ''
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const projectId = (await call('projects:add', { path: join(base, 'app'), name: 'Mkt App' })).data?.id
    const appId = (await call('projects:detail', { id: projectId })).data?.apps?.[0]?.id
    id = (await call('products:save', { projectId, name: 'Mkt Pro', version: '1.5.0', appIds: [appId] })).data?.id
    const other = (await call('products:save', { projectId, name: 'Other Prod', version: '1.0.0', appIds: [appId] })).data?.id
    const sigma = (await call('products:saveCustomer', { productId: id, name: 'Sigma Co', branding: {}, values: {} })).data?.id
    await call('products:saveCustomer', { productId: id, name: 'Tau Co', branding: {}, values: {} })
    const foreign = (await call('products:saveCustomer', { productId: other, name: 'Foreign Co', branding: {}, values: {} })).data?.id
    const order = async (req: any): Promise<any> => (await call('market:createOrder', { productId: id, customerId: sigma, licenceType: 'business', devices: 5, amount: '149.50', currency: 'LKR', method: 'bank-transfer', ...req })).data
    expect((await order({ amount: 'abc' }))?.ok === false, 'bad amount accepted')
    expect((await order({ currency: 'rupees' }))?.ok === false, 'bad currency accepted')
    expect((await order({ method: 'free', amount: '10' }))?.ok === false, 'paid free order accepted')
    expect((await order({ amount: '0' }))?.ok === false, 'zero bank order accepted')
    expect((await order({ customerId: foreign }))?.ok === false, "another product's customer accepted")
    const o1 = await order({})
    expect(o1?.ok && /^ORD-\d{8}-[0-9A-F]{6}$/.test(o1.number), `order: ${JSON.stringify(o1)}`)
    const o2 = await order({ amount: '20' })
    const ap = async (req: any): Promise<any> => (await call('market:approvePayment', { id: o1?.id, confirm: true, ...req })).data
    expect((await ap({ confirm: false, reference: 'BOC-123' }))?.ok === false, 'approved without confirmation')
    expect(/bank reference/.test((await ap({}))?.error ?? ''), 'approved without reference')
    expect(/PDF, PNG or JPG/.test((await ap({ reference: 'BOC-123', evidencePath: join(base, 'slip.txt') }))?.error ?? ''), 'bad slip accepted')
    const okPay = await ap({ reference: 'BOC-123', evidencePath: join(base, 'slip.pdf'), issueLicence: true })
    expect(okPay?.ok && /^DDCC-LIC1\./.test(okPay.licenceKey ?? ''), `approve: ${JSON.stringify(okPay)}`)
    expect((await ap({ reference: 'BOC-123' }))?.ok === false, 'approved twice')
    let rows = (await call('market:orders', {})).data ?? []
    const r1 = rows.find((r: any) => r.id === o1?.id)
    expect(r1?.status === 'paid' && r1.hasEvidence && !!r1.licenceId && r1.amount === '149.50', `paid row: ${JSON.stringify(r1)}`)
    expect(fs.readdirSync(join(paths.paymentEvidence, 'marketplace')).some((f) => f.startsWith(o1?.number)), 'slip not kept')
    const lic = ((await call('licences:list', { productId: id })).data ?? []).find((l: any) => l.id === r1?.licenceId)
    expect(lic?.holder === 'Sigma Co' && lic.maxDevices === 5 && lic.type === 'business', `licence: ${JSON.stringify(lic)}`)
    // Delivery.
    const pk = join(productsRoot(), id, 'packages')
    fs.mkdirSync(pk, { recursive: true })
    fs.writeFileSync(join(pk, 'Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip'), 'zipdata')
    fs.writeFileSync(join(pk, 'Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip.sha256'), 'abc123  Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip\n')
    fs.writeFileSync(join(pk, 'Mkt-Pro-1.5.0-Tau-Co-20261225-101010.zip'), 'zipdata')
    const dl = async (req: any): Promise<any> => (await call('market:deliver', { id: o1?.id, packageFile: 'Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip', destFolder: join(base, 'out'), ...req })).data
    expect(/after the payment/.test((await dl({ id: o2?.id }))?.error ?? ''), 'unpaid order delivered')
    expect(/another customer/.test((await dl({ packageFile: 'Mkt-Pro-1.5.0-Tau-Co-20261225-101010.zip' }))?.error ?? ''), "another customer's package delivered")
    expect(/outside DDCC/.test((await dl({ destFolder: paths.root }))?.error ?? ''), 'delivered into DDCC data')
    const d1 = await dl({})
    expect(d1?.ok && fs.readFileSync(join(base, 'out', 'Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip'), 'utf8') === 'zipdata' && fs.existsSync(join(base, 'out', 'Mkt-Pro-1.5.0-Sigma-Co-20261225-101010.zip.sha256')), `deliver: ${JSON.stringify(d1)}`)
    expect(/already exists/.test((await dl({}))?.error ?? ''), 'delivery overwrote a file')
    // Refund.
    const rf = async (req: any): Promise<any> => (await call('market:refund', { id: o1?.id, confirm: true, amount: '50', reason: 'Partly unused', revokeLicence: true, ...req })).data
    expect((await rf({ amount: '200' }))?.ok === false, 'refund above payment accepted')
    expect((await rf({ reason: '' }))?.ok === false, 'refund without reason accepted')
    expect((await rf({}))?.ok, 'refund failed')
    expect(((await call('licences:list', { productId: id })).data ?? []).find((l: any) => l.id === r1?.licenceId)?.state === 'revoked', 'licence not revoked on refund')
    expect((await call('market:cancelOrder', { id: o1?.id, confirm: true })).data?.ok === false, 'refunded order cancelled')
    expect((await call('market:cancelOrder', { id: o2?.id, confirm: true })).data?.ok, 'pending order not cancelled')
    const free = await order({ method: 'free', amount: '0', licenceType: 'trial', expiresOn: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10) })
    expect((await call('market:approvePayment', { id: free?.id, confirm: true, issueLicence: true })).data?.ok, 'free order not approved without reference')
    const sum = (await call('market:summary')).data
    const lkr = sum?.revenue?.find((r: any) => r.currency === 'LKR')
    expect(sum?.orders?.refunded >= 1 && sum.orders.cancelled >= 1 && lkr?.paid === '149.50' && lkr.refunded === '50.00', `summary: ${JSON.stringify(sum)}`)
    // Support.
    const tk = (await call('market:createTicket', { productId: id, customerId: sigma, subject: 'Cannot log in', text: 'Login page shows an error.' })).data
    expect(tk?.ok, 'ticket not created')
    expect((await call('market:ticketMessage', { id: tk?.id, from: 'you', text: 'Please clear the cache.' })).data?.ok, 'reply failed')
    let t = ((await call('market:tickets', {})).data ?? []).find((x: any) => x.id === tk?.id)
    expect(t?.status === 'answered' && t.messages.length === 2 && t.customerName === 'Sigma Co', `ticket: ${JSON.stringify(t)}`)
    await call('market:ticketMessage', { id: tk?.id, status: 'closed' })
    t = ((await call('market:tickets', {})).data ?? []).find((x: any) => x.id === tk?.id)
    expect(t?.status === 'closed', 'ticket not closed')
    // Releases and guide.
    expect((await call('market:addRelease', { productId: id, version: '1.5.0', notes: 'Launch' })).data?.ok, 'release not recorded')
    expect(/already recorded/.test((await call('market:addRelease', { productId: id, version: '1.5.0' })).data?.error ?? ''), 'duplicate release')
    expect((await call('market:addRelease', { productId: id, version: 'v2' })).data?.ok === false, 'bad version accepted')
    expect((await call('market:saveDocs', { productId: id, docs: '# Guide\n\nStart here.' })).data?.ok && (await call('market:releases', { productId: id })).data?.docs.startsWith('# Guide'), 'guide not saved')
    // Records stay.
    expect(/has orders/.test((await call('products:removeCustomer', { id: sigma, confirm: true })).data?.error ?? ''), 'customer with orders removed')
    expect((await call('products:remove', { id, confirm: true })).data?.ok === false, 'product with records removed')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('market:orders', {})).ok && !(await call('market:approvePayment', { id: o2?.id, confirm: true, reference: 'x' })).ok && !(await call('market:summary')).ok, 'a user reached the marketplace')
  } finally {
    if (id) fs.rmSync(join(productsRoot(), id), { recursive: true, force: true })
    await call('auth:logout')
    rmTemp(fs, base)
  }
  console.log(`SMOKE_MARKETPLACE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Administrators can add administrators; registration never creates one. */
async function smokeTestAdminRoles(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const prisma = getPrisma()
  const { hashPassword } = await import('./auth/password')
  const id = async (username: string): Promise<string> => (await prisma.user.findUniqueOrThrow({ where: { username } })).id
  const owner = { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' }
  try {
    await call('auth:logout')
    // Registration with a forged role still makes a pending normal user.
    await call('auth:register', { fullName: 'Role Pending', email: 'rolepend@example.com', username: 'rolepend', password: 'Us3r-Passw0rd!', role: 'ADMIN', status: 'ACTIVE' })
    const pend = await prisma.user.findUniqueOrThrow({ where: { username: 'rolepend' } })
    expect(pend.role === 'USER' && pend.status === 'PENDING', `registration made ${pend.role}/${pend.status}`)
    const hash = await hashPassword('Us3r-Passw0rd!')
    await prisma.user.createMany({
      data: [
        { fullName: 'Role User', email: 'roleuser@example.com', username: 'roleuser', passwordHash: hash, role: 'USER', status: 'ACTIVE' },
        { fullName: 'Role Admin', email: 'roleadm@example.com', username: 'roleadm', passwordHash: hash, role: 'ADMIN', status: 'ACTIVE' }
      ]
    })

    // A normal user cannot promote anyone, including themselves.
    await call('auth:login', { mode: 'user', login: 'roleuser', password: 'Us3r-Passw0rd!' })
    const selfPromote = await call('users:setRole', { userId: await id('roleuser'), role: 'ADMIN', confirm: true })
    expect(!selfPromote.ok, 'normal user promoted themselves')
    const userCreate = await call('users:createAdmin', { fullName: 'Sneaky Admin', email: 'sneak@example.com', username: 'sneak' })
    expect(!userCreate.ok, 'normal user created an administrator')
    await call('auth:logout')

    // A non-owner administrator can promote an active user, but not pending ones, not themselves, and cannot demote.
    await call('auth:login', { mode: 'admin', login: 'roleadm', password: 'Us3r-Passw0rd!' })
    const noConfirm = await call('users:setRole', { userId: await id('roleuser'), role: 'ADMIN' })
    expect(noConfirm.data?.ok === false, 'role changed without confirmation')
    const pending = await call('users:setRole', { userId: pend.id, role: 'ADMIN', confirm: true })
    expect(pending.data?.ok === false && /active/.test(pending.data.error), 'pending account became administrator')
    const promote = await call('users:setRole', { userId: await id('roleuser'), role: 'ADMIN', confirm: true })
    expect(promote.data?.ok === true, `promote failed: ${JSON.stringify(promote)}`)
    expect((await prisma.user.findUniqueOrThrow({ where: { username: 'roleuser' } })).role === 'ADMIN', 'promotion not saved')
    const demote = await call('users:setRole', { userId: await id('roleuser'), role: 'USER', confirm: true })
    expect(demote.data?.ok === false && /Only the Owner/.test(demote.data.error), 'non-owner admin demoted an admin')
    const self = await call('users:setRole', { userId: await id('roleadm'), role: 'USER', confirm: true })
    expect(self.data?.ok === false, 'admin changed own role')
    const onOwner = await call('users:setRole', { userId: await id('owner'), role: 'USER', confirm: true })
    expect(onOwner.data?.ok === false, 'Owner role changed')

    // Create a new administrator with a temporary password.
    const clash = await call('users:createAdmin', { fullName: 'Dup Admin', email: 'dup@example.com', username: 'roleuser' })
    expect(clash.data?.ok === false && !!clash.data.fieldErrors?.username, 'duplicate username accepted')
    const made = await call('users:createAdmin', { fullName: 'New Admin', email: 'NewAdm@Example.com', username: 'newadm' })
    const temp: string = made.data?.temporaryPassword ?? ''
    expect(made.data?.ok === true && temp.length >= 10, `createAdmin failed: ${JSON.stringify(made)}`)
    const created = await prisma.user.findUniqueOrThrow({ where: { username: 'newadm' } })
    expect(created.role === 'ADMIN' && created.status === 'ACTIVE' && created.mustChangePassword && created.email === 'newadm@example.com', 'new admin saved wrongly')
    expect(!created.passwordHash.includes(temp), 'temporary password stored in plain text')
    await call('auth:logout')
    const tempLogin = await call('auth:login', { mode: 'admin', login: 'newadm', password: temp })
    expect(tempLogin.data?.ok === true && tempLogin.data.user.mustChangePassword === true, `temp admin login failed: ${JSON.stringify(tempLogin)}`)
    await call('auth:logout')

    // The Owner can demote; the demoted account's sessions end.
    await call('auth:login', owner)
    const ownerDemote = await call('users:setRole', { userId: await id('roleuser'), role: 'USER', confirm: true })
    expect(ownerDemote.data?.ok === true, `owner demote failed: ${JSON.stringify(ownerDemote)}`)
    expect((await prisma.user.findUniqueOrThrow({ where: { username: 'roleuser' } })).role === 'USER', 'demotion not saved')
    const actions = (await prisma.auditLog.findMany({ where: { action: { in: ['user.madeAdmin', 'user.adminRemoved', 'user.adminCreated'] } } })).map((a) => a.action)
    for (const a of ['user.madeAdmin', 'user.adminRemoved', 'user.adminCreated']) expect(actions.includes(a), `audit log missing ${a}`)
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_ADMINROLES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 1: visitor numbers from an access log, Plausible and Matomo (local stand-in servers). */
async function smokeTestTraffic(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { tmpdir } = await import('node:os')
  const { getPrisma } = await import('./database/client')
  const prisma = getPrisma()
  const base = join(tmpdir(), `ddcc-traffic-${process.pid}`)
  rmTemp(fs, base)
  fs.mkdirSync(base, { recursive: true })
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const stamp = (d: Date): string => `${String(d.getUTCDate()).padStart(2, '0')}/${MON[d.getUTCMonth()]}/${d.getUTCFullYear()}:${String(d.getUTCHours()).padStart(2, '0')}:00:00 +0000`
  const today = new Date()
  today.setUTCHours(1, 0, 0, 0)
  const yday = new Date(today.getTime() - 86400000)
  const old = new Date(today.getTime() - 60 * 86400000)
  const UA = 'Mozilla/5.0 (Windows NT 10.0) Chrome/130'
  const line = (ip: string, d: Date, m: string, path: string, code: number, ref = '-', ua = UA): string => `${ip} - - [${stamp(d)}] "${m} ${path} HTTP/1.1" ${code} 512 "${ref}" "${ua}"`
  fs.writeFileSync(
    join(base, 'access.log'),
    [
      line('1.1.1.1', yday, 'GET', '/', 200, 'https://www.facebook.com/'),
      line('1.1.1.1', yday, 'GET', '/pricing?x=1', 200),
      line('2.2.2.2', yday, 'GET', '/', 200, 'https://www.google.com/search'),
      line('1.1.1.1', today, 'GET', '/', 200, 'https://www.facebook.com/'),
      line('3.3.3.3', today, 'GET', '/', 304),
      line('3.3.3.3', today, 'GET', '/style.css', 200),
      line('4.4.4.4', today, 'GET', '/', 200, '-', 'Googlebot/2.1'),
      line('5.5.5.5', today, 'GET', '/missing', 404),
      line('6.6.6.6', today, 'POST', '/contact', 200),
      line('7.7.7.7', old, 'GET', '/', 200),
      'garbage line'
    ].join('\n') + '\n'
  )
  fs.writeFileSync(join(base, 'notes.txt'), 'hello\nthis is not a log\n')
  const PKEY = 'plausible-key-ABCDEFGHIJ1234'
  const MKEY = 'matomo0123456789abcdef0123456789'
  let matomoUrlHadToken = false
  const days30: string[] = []
  for (let i = 29; i >= 0; i--) days30.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10))
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const send = (code: number, body: unknown): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (u.pathname.startsWith('/api/v1/stats/')) {
      if (req.headers.authorization !== `Bearer ${PKEY}` || u.searchParams.get('site_id') !== 'shop.example.com') return send(401, { error: 'Invalid API key' })
      const what = u.pathname.split('/').pop()
      if (what === 'aggregate') return send(200, { results: { visitors: { value: 120 }, pageviews: { value: 300 } } })
      if (what === 'timeseries') return send(200, { results: days30.map((d, i) => ({ date: d, visitors: i, pageviews: i * 2 })) })
      if (what === 'breakdown') return send(200, { results: u.searchParams.get('property') === 'event:page' ? [{ page: '/', visitors: 90 }] : [{ source: 'Facebook', visitors: 40 }] })
      return send(404, {})
    }
    if (u.pathname === '/matomo/index.php' && req.method === 'POST') {
      if (u.search.includes(MKEY)) matomoUrlHadToken = true
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        const q = new URLSearchParams(body)
        if (q.get('token_auth') !== MKEY) return send(200, { result: 'error', message: 'You must be logged in to access this functionality.' })
        const m = q.get('method')
        if (m === 'SitesManager.getSiteFromId') return q.get('idSite') === '3' ? send(200, [{ idsite: '3', name: 'Shop' }]) : send(200, { result: 'error', message: 'An unexpected website was found.' })
        if (m === 'VisitsSummary.get') return send(200, Object.fromEntries(days30.map((d) => [d, d === days30[29] ? { nb_visits: 7 } : []])))
        if (m === 'Actions.get') return send(200, Object.fromEntries(days30.map((d) => [d, d === days30[29] ? { nb_pageviews: 11 } : []])))
        if (m === 'Actions.getPageUrls') return send(200, [{ label: '/index', nb_hits: 11, nb_visits: 7 }])
        if (m === 'Referrers.getAll') return send(200, [{ label: 'linkedin.com', nb_visits: 4 }])
        return send(200, { result: 'error', message: 'unknown method' })
      })
      return
    }
    send(404, {})
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as { port: number }).port
  const origin = `http://127.0.0.1:${port}`
  try {
    await call('auth:logout')
    expect(!(await call('traffic:sources')).ok, 'traffic sources open while signed out')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('traffic:sources')).ok && !(await call('traffic:add', { kind: 'ACCESS_LOG', logPath: join(base, 'access.log') })).ok, 'normal user reached visitor tracking')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    // Access log
    const notLog = (await call('traffic:add', { kind: 'ACCESS_LOG', logPath: join(base, 'notes.txt') })).data
    expect(notLog?.ok === false && /does not look like/.test(notLog.error), `non-log accepted: ${JSON.stringify(notLog)}`)
    expect((await call('traffic:add', { kind: 'ACCESS_LOG', logPath: 'access.log' })).data?.ok === false, 'relative log path accepted')
    const logSrc = (await call('traffic:add', { kind: 'ACCESS_LOG', logPath: join(base, 'access.log'), label: 'Shop log' })).data
    expect(logSrc?.ok === true, `log source refused: ${JSON.stringify(logSrc)}`)
    const lr = (await call('traffic:report', { id: logSrc?.source?.id, days: 7 })).data
    const rep = lr?.report
    expect(lr?.ok === true && rep.totals.pageviews === 5 && rep.totals.visitors === 3, `log totals wrong: ${JSON.stringify(rep?.totals)}`)
    expect(rep?.series?.length === 7 && rep.series[6].pageviews === 2 && rep.series[5].pageviews === 3 && rep.series[5].visitors === 2, `log series wrong: ${JSON.stringify(rep?.series?.slice(-2))}`)
    expect(rep?.topPages?.[0]?.name === '/' && rep.topPages[0].count === 4 && rep.topPages.some((p: any) => p.name === '/pricing'), `top pages wrong: ${JSON.stringify(rep?.topPages)}`)
    expect(rep?.referrers?.[0]?.name === 'www.facebook.com' && rep.referrers[0].count === 2, `referrers wrong: ${JSON.stringify(rep?.referrers)}`)
    expect((await call('traffic:report', { id: logSrc?.source?.id, days: 5 })).data?.ok === false, 'odd day count accepted')

    // Plausible
    expect((await call('traffic:add', { kind: 'PLAUSIBLE', baseUrl: 'http://example.com', siteRef: 'shop.example.com', token: PKEY })).data?.ok === false, 'plain http to another computer accepted')
    expect((await call('traffic:add', { kind: 'PLAUSIBLE', baseUrl: `http://user:pw@127.0.0.1:${port}`, siteRef: 'shop.example.com', token: PKEY })).data?.ok === false, 'address with password accepted')
    const before = await prisma.trafficSource.count()
    const wrongKey = (await call('traffic:add', { kind: 'PLAUSIBLE', baseUrl: origin, siteRef: 'shop.example.com', token: 'wrong-key-1234567890' })).data
    expect(wrongKey?.ok === false && /refused/.test(wrongKey.error) && (await prisma.trafficSource.count()) === before, `wrong key saved or unclear: ${JSON.stringify(wrongKey)}`)
    const pl = (await call('traffic:add', { kind: 'PLAUSIBLE', baseUrl: origin + '/', siteRef: 'shop.example.com', token: `  ${PKEY}  ` })).data
    expect(pl?.ok === true && pl.source.tokenHint === '…1234' && pl.source.baseUrl === origin, `plausible refused: ${JSON.stringify(pl)}`)
    const pr = (await call('traffic:report', { id: pl?.source?.id, days: 30 })).data?.report
    expect(pr?.totals?.visitors === 120 && pr.totals.pageviews === 300 && pr.series.length === 30 && pr.series[29].visitors === 29, `plausible report wrong: ${JSON.stringify(pr?.totals)}`)
    expect(pr?.topPages?.[0]?.name === '/' && pr.referrers?.[0]?.name === 'Facebook', 'plausible breakdowns wrong')

    // Matomo: token only in the POST body
    const badSite = (await call('traffic:add', { kind: 'MATOMO', baseUrl: `${origin}/matomo`, siteRef: '9', token: MKEY })).data
    expect(badSite?.ok === false && /unexpected website/.test(badSite.error), `wrong Matomo site accepted: ${JSON.stringify(badSite)}`)
    const mt = (await call('traffic:add', { kind: 'MATOMO', baseUrl: `${origin}/matomo`, siteRef: '3', token: MKEY })).data
    expect(mt?.ok === true, `matomo refused: ${JSON.stringify(mt)}`)
    const mr = (await call('traffic:report', { id: mt?.source?.id, days: 30 })).data?.report
    expect(mr?.totals?.visitors === 7 && mr.totals.pageviews === 11 && mr.series[29].visitors === 7 && mr.series[0].visitors === 0, `matomo report wrong: ${JSON.stringify(mr?.totals)}`)
    expect(mr?.topPages?.[0]?.name === '/index' && mr.referrers?.[0]?.name === 'linkedin.com', 'matomo breakdowns wrong')
    expect(!matomoUrlHadToken, 'Matomo token was put in the address')

    // Keys never leave the backend and are stored encrypted.
    const list = await call('traffic:sources')
    const listText = JSON.stringify(list)
    expect(list.ok && list.data.length === 3 && !listText.includes(PKEY) && !listText.includes(MKEY), 'source list leaks a key')
    const secrets = await prisma.secret.findMany({ where: { scope: 'marketing' } })
    expect(secrets.length === 2 && secrets.every((x) => !Buffer.from(x.encryptedValue).toString('latin1').includes(PKEY.slice(0, 12)) && !Buffer.from(x.encryptedValue).toString('latin1').includes(MKEY.slice(0, 12))), 'keys stored in plain text')

    // Check and remove
    expect((await call('traffic:test', { id: pl?.source?.id })).data?.ok === true, 'check failed')
    expect((await call('traffic:remove', { id: pl?.source?.id })).data?.ok === false, 'removed without confirmation')
    expect((await call('traffic:remove', { id: pl?.source?.id, confirm: true })).data?.ok === true, 'remove failed')
    expect((await prisma.secret.count({ where: { scope: 'marketing' } })) === 1, 'removed source left its key behind')
    expect(fs.existsSync(join(base, 'access.log')), 'log file touched')
    const acts = (await prisma.auditLog.findMany({ where: { action: { startsWith: 'marketing.' } } })).map((a) => a.action)
    for (const a of ['marketing.sourceAdded', 'marketing.sourceTested', 'marketing.sourceRemoved']) expect(acts.includes(a), `audit missing ${a}`)

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=traffic-panel]')) t.click();
        return !!document.querySelector('[data-testid=traffic-report] [data-testid=traffic-total-visitors]');
      })()`)
    }
    expect(shown, 'marketing page did not show a visitor report')
    await screenshot(win, 'marketing-traffic')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    server.close()
    await call('auth:logout').catch(() => undefined)
    rmTemp(fs, base)
  }
  console.log(`SMOKE_TRAFFIC ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 2: social media accounts (token and browser sign-in) against local stand-in platform servers. */
async function smokeTestSocial(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const { getPrisma } = await import('./database/client')
  const { setSocialTestBase } = await import('./marketing/social')
  const prisma = getPrisma()
  const FB_TOKEN = 'EAAfbPastedToken0000000001'
  const FB_SIGNED = 'EAAfbSignedInToken000000002'
  const FB_SECRET = 'fb-client-secret-123456'
  const LI_1 = 'li-access-first-0000000001'
  const LI_2 = 'li-access-renewed-00000002'
  const seen = { fbChallenge: false, fbSecretOk: false, liRefreshed: false }
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const auth = req.headers.authorization ?? ''
    const send = (code: number, body: unknown): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const redirectBack = (code: string): void => {
      const back = new URL(u.searchParams.get('redirect_uri') ?? '')
      back.searchParams.set('code', code)
      back.searchParams.set('state', u.searchParams.get('state') ?? '')
      res.writeHead(302, { Location: back.toString() })
      res.end()
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const f = new URLSearchParams(body)
      const p = u.pathname
      if (p === '/www.facebook.com/v21.0/dialog/oauth') {
        seen.fbChallenge = u.searchParams.get('code_challenge_method') === 'S256' && !!u.searchParams.get('code_challenge') && u.searchParams.get('client_id') === 'fb-app-1'
        return redirectBack('FBCODE')
      }
      if (p === '/graph.facebook.com/v21.0/oauth/access_token') {
        seen.fbSecretOk = u.searchParams.get('client_secret') === FB_SECRET && !!u.searchParams.get('code_verifier')
        return u.searchParams.get('code') === 'FBCODE' ? send(200, { access_token: FB_SIGNED, expires_in: 5184000 }) : send(400, { error: { message: 'bad code' } })
      }
      if (p === '/graph.facebook.com/v21.0/me') {
        if (auth === `Bearer ${FB_TOKEN}`) return send(200, { id: 'fb1', name: 'Shop Page Owner' })
        if (auth === `Bearer ${FB_SIGNED}`) return send(200, { id: 'fb2', name: 'Signed In User' })
        return send(401, { error: { message: 'Invalid OAuth access token.' } })
      }
      if (p === '/graph.facebook.com/v21.0/123456789') return auth === `Bearer ${FB_TOKEN}` ? send(200, { id: '123456789', verified_name: 'Shop', display_phone_number: '+94 77 000 0000' }) : send(401, {})
      if (p === '/api.x.com/2/users/me') {
        const m = /^Bearer xtok-(\d+)-padding-0000$/.exec(auth)
        return m ? send(200, { data: { id: `x${m[1]}`, username: `x${m[1]}` } }) : send(401, {})
      }
      if (p === '/www.googleapis.com/youtube/v3/channels') return send(200, { items: [] })
      if (p === '/www.linkedin.com/oauth/v2/authorization') return redirectBack('LICODE')
      if (p === '/www.linkedin.com/oauth/v2/accessToken') {
        if (f.get('grant_type') === 'authorization_code' && f.get('code') === 'LICODE' && f.get('client_id') === 'li-app') return send(200, { access_token: LI_1, refresh_token: 'li-refresh-token-1', expires_in: 1 })
        if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'li-refresh-token-1') {
          seen.liRefreshed = true
          return send(200, { access_token: LI_2, expires_in: 3600 })
        }
        return send(400, { error: 'invalid_grant' })
      }
      if (p === '/api.linkedin.com/v2/userinfo') return auth === `Bearer ${LI_1}` || auth === `Bearer ${LI_2}` ? send(200, { sub: 'li1', name: 'Lin Kedin' }) : send(401, {})
      send(404, { error: { message: 'not found' } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  setSocialTestBase(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
  const waitJob = async (jobId: string): Promise<any> => {
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 250))
      const s = (await call('social:signInStatus', { jobId })).data
      if (s && s.state !== 'waiting') return s
    }
    return null
  }
  try {
    await call('auth:logout')
    expect(!(await call('social:accounts')).ok, 'social accounts open while signed out')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('social:accounts')).ok && !(await call('social:addToken', { platform: 'X', token: 'xtok-1-padding-0000' })).ok, 'normal user reached social accounts')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

    // Pasted tokens
    const fb = (await call('social:addToken', { platform: 'FACEBOOK', token: ` ${FB_TOKEN} ` })).data
    expect(fb?.ok === true && fb.account.accountName === 'Shop Page Owner' && fb.account.method === 'token' && fb.account.tokenHint === '…0001', `facebook token refused: ${JSON.stringify(fb)}`)
    const bad = (await call('social:addToken', { platform: 'FACEBOOK', token: 'EAAwrongtoken0000000009' })).data
    expect(bad?.ok === false && /refused/.test(bad.error), `wrong token accepted: ${JSON.stringify(bad)}`)
    expect((await call('social:addToken', { platform: 'MYSPACE', token: FB_TOKEN })).data?.ok === false, 'unknown platform accepted')
    expect((await call('social:addToken', { platform: 'WHATSAPP', token: FB_TOKEN })).data?.ok === false, 'WhatsApp without phone number ID accepted')
    const wa = (await call('social:addToken', { platform: 'WHATSAPP', token: FB_TOKEN, extraRef: '123456789' })).data
    expect(wa?.ok === true && /Shop/.test(wa.account.accountName), `whatsapp refused: ${JSON.stringify(wa)}`)
    const yt = (await call('social:addToken', { platform: 'YOUTUBE', token: 'ya29.notachannel-000000' })).data
    expect(yt?.ok === false && /no YouTube channel/.test(yt.error), `youtube without channel accepted: ${JSON.stringify(yt)}`)

    // Up to 10 per platform; the same account again only replaces its token.
    for (let i = 1; i <= 10; i++) await call('social:addToken', { platform: 'X', token: `xtok-${i}-padding-0000` })
    expect((await prisma.socialAccount.count({ where: { platform: 'X' } })) === 10, 'could not add 10 X accounts')
    const eleventh = (await call('social:addToken', { platform: 'X', token: 'xtok-11-padding-0000' })).data
    expect(eleventh?.ok === false && /10/.test(eleventh.error), `11th account accepted: ${JSON.stringify(eleventh)}`)
    const again = (await call('social:addToken', { platform: 'X', token: 'xtok-3-padding-0000' })).data
    expect(again?.ok === true && (await prisma.socialAccount.count({ where: { platform: 'X' } })) === 10, 'reconnecting an existing account failed or duplicated it')

    // Browser sign-in
    const noApp = (await call('social:signIn', { platform: 'FACEBOOK' })).data
    expect(noApp?.ok === false && /developer app/.test(noApp.error), `sign-in without app: ${JSON.stringify(noApp)}`)
    const ig = (await call('social:signIn', { platform: 'INSTAGRAM' })).data
    expect(ig?.ok === false && /https/.test(ig.error), 'Instagram sign-in offered without an https address')
    expect((await call('social:saveApp', { platform: 'INSTAGRAM', clientId: 'ig-app' })).data?.ok === false, 'app saved for a token-only platform')
    expect((await call('social:saveApp', { platform: 'FACEBOOK', clientId: 'fb-app-1', clientSecret: FB_SECRET })).data?.ok === true, 'facebook app not saved')
    const apps = await call('social:apps')
    expect(apps.ok && apps.data[0]?.hasSecret === true && !JSON.stringify(apps).includes(FB_SECRET), 'app list wrong or leaks the client secret')
    const job = (await call('social:signIn', { platform: 'FACEBOOK', label: 'Main page' })).data
    expect(job?.ok === true, `sign-in did not start: ${JSON.stringify(job)}`)
    const done = job?.ok ? await waitJob(job.jobId) : null
    expect(done?.state === 'done' && done.account?.accountName === 'Signed In User' && done.account.method === 'signin' && !!done.account.expiresAt, `facebook sign-in failed: ${JSON.stringify(done)}`)
    expect(seen.fbChallenge && seen.fbSecretOk, `PKCE or secret not used: ${JSON.stringify(seen)}`)

    // Expired sign-in token is renewed on Check.
    await call('social:saveApp', { platform: 'LINKEDIN', clientId: 'li-app', clientSecret: 'li-secret-abcdefgh' })
    const lj = (await call('social:signIn', { platform: 'LINKEDIN' })).data
    const ld = lj?.ok ? await waitJob(lj.jobId) : null
    expect(ld?.state === 'done' && ld.account?.canRefresh === true, `linkedin sign-in failed: ${JSON.stringify(ld)}`)
    await new Promise((r) => setTimeout(r, 1200))
    const lt = (await call('social:test', { id: ld?.account?.id })).data
    expect(lt?.ok === true && seen.liRefreshed && lt.account.tokenHint === '…0002', `token not renewed: ${JSON.stringify(lt)}`)

    // Secrets stay in the backend, encrypted.
    const list = await call('social:accounts')
    const txt = JSON.stringify(list)
    expect(list.ok && list.data.length === 14 && ![FB_TOKEN, FB_SIGNED, LI_2, 'xtok-1-'].some((t) => txt.includes(t)), `account list wrong or leaks tokens (${list.data?.length})`)
    const secrets = await prisma.secret.findMany({ where: { scope: { in: ['social', 'social-app'] } } })
    expect(secrets.length === 16 && secrets.every((x) => ![FB_TOKEN, FB_SIGNED, FB_SECRET, LI_2].some((t) => Buffer.from(x.encryptedValue).toString('latin1').includes(t))), `secrets missing or in plain text (${secrets.length})`)

    // Remove
    const fbId = fb?.account?.id
    expect((await call('social:remove', { id: fbId })).data?.ok === false, 'removed without confirmation')
    expect((await call('social:remove', { id: fbId, confirm: true })).data?.ok === true, 'remove failed')
    expect((await prisma.secret.count({ where: { scope: 'social' } })) === 13, 'removed account left its token behind')
    const acts = new Set((await prisma.auditLog.findMany({ where: { action: { startsWith: 'social.' } } })).map((a) => a.action))
    for (const a of ['social.connected', 'social.reconnected', 'social.appSaved', 'social.signInStarted', 'social.tested', 'social.removed']) expect(acts.has(a), `audit missing ${a}`)

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=social-panel]')) t.click();
        return document.querySelectorAll('[data-testid^=social-platform-]').length === 10 && document.querySelector('[data-testid=social-count-X]')?.textContent === '10/10';
      })()`)
    }
    expect(shown, 'social accounts not shown on the marketing page')
    await screenshot(win, 'marketing-social')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    setSocialTestBase(null)
    server.close()
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_SOCIAL ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 3: posts – approval, publishing, retries, schedule (local stand-in platform servers). */
async function smokeTestPosts(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const { getPrisma } = await import('./database/client')
  const { setSocialTestBase } = await import('./marketing/social')
  const { runDuePosts } = await import('./marketing/posts')
  const prisma = getPrisma()
  const T = { fb: 'EAAfbUserToken00000000001', fbPage: 'EAAfbPageToken00000000002', x: 'xtoken-posts-00000000003', li: 'litoken-posts-0000000004', th: 'thtoken-posts-0000000005', ig: 'igtoken-posts-0000000006', pin: 'pintoken-posts-000000007', tt: 'tttoken-posts-0000000008' }
  const n = { feed: 0, tweets: 0, li: 0, threads: 0 }
  let liAuthorOk = false
  let tweetText = ''
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const auth = req.headers.authorization ?? ''
    const is = (t: string): boolean => auth === `Bearer ${t}`
    const send = (code: number, body: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...headers })
      res.end(body === null ? '' : JSON.stringify(body))
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const p = u.pathname
      const no = (): void => send(401, { error: { message: 'bad token' } })
      if (p === '/graph.facebook.com/v21.0/me') return is(T.fb) ? send(200, { id: 'fbu', name: 'FB User' }) : no()
      if (p === '/graph.facebook.com/v21.0/me/accounts') return is(T.fb) ? send(200, { data: [{ id: 'p1', name: 'Shop Page', ...(u.searchParams.get('fields')?.includes('access_token') ? { access_token: T.fbPage } : {}) }] }) : no()
      if (p === '/graph.facebook.com/v21.0/p1/feed' && req.method === 'POST') {
        if (!is(T.fbPage)) return no()
        n.feed++
        return new URLSearchParams(body).get('link') === 'https://shop.example.com/' ? send(200, { id: `p1_${100 + n.feed}` }) : send(400, { error: { message: 'link missing' } })
      }
      if (p === '/api.x.com/2/users/me') return is(T.x) ? send(200, { data: { id: 'x1', username: 'shopx' } }) : no()
      if (p === '/api.x.com/2/tweets' && req.method === 'POST') {
        if (!is(T.x)) return no()
        n.tweets++
        tweetText = JSON.parse(body).text
        return n.tweets === 1 ? send(503, { title: 'Service Unavailable' }) : send(201, { data: { id: `t${n.tweets}` } })
      }
      if (p === '/api.linkedin.com/v2/userinfo') return is(T.li) ? send(200, { sub: 'li1', name: 'Lin Kedin' }) : no()
      if (p === '/api.linkedin.com/rest/posts' && req.method === 'POST') {
        if (!is(T.li)) return no()
        n.li++
        liAuthorOk = JSON.parse(body).author === 'urn:li:person:li1' && req.headers['linkedin-version'] === '202501'
        return send(201, null, { 'x-restli-id': 'urn:li:share:9' })
      }
      if (p === '/graph.threads.net/v1.0/me') return is(T.th) ? send(200, { id: 'th1', username: 'shopth' }) : no()
      if (p === '/graph.threads.net/v1.0/th1/threads') return is(T.th) ? send(200, { id: 'c1' }) : no()
      if (p === '/graph.threads.net/v1.0/th1/threads_publish') {
        n.threads++
        return is(T.th) && new URLSearchParams(body).get('creation_id') === 'c1' ? send(200, { id: 'thpost1' }) : no()
      }
      if (p === '/graph.instagram.com/v21.0/me') return is(T.ig) ? send(200, { user_id: 'ig1', username: 'shopig' }) : no()
      if (p === '/api.pinterest.com/v5/user_account') return is(T.pin) ? send(200, { id: 'pin1', username: 'shoppin' }) : no()
      if (p === '/api.pinterest.com/v5/boards') return is(T.pin) ? send(200, { items: [{ id: 'b1', name: 'Products' }] }) : no()
      if (p === '/open.tiktokapis.com/v2/user/info/') return is(T.tt) ? send(200, { data: { user: { open_id: 'tt1', display_name: 'shoptt' } }, error: { code: 'ok' } }) : no()
      send(404, { error: { message: 'not found' } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  setSocialTestBase(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('posts:list')).ok && !(await call('posts:save', { text: 'x', targets: [] })).ok, 'normal user reached posts')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const acc: Record<string, string> = {}
    for (const [k, platform] of [['fb', 'FACEBOOK'], ['x', 'X'], ['li', 'LINKEDIN'], ['th', 'THREADS'], ['ig', 'INSTAGRAM'], ['pin', 'PINTEREST'], ['tt', 'TIKTOK']] as const) {
      const r = (await call('social:addToken', { platform, token: T[k] })).data
      if (!r?.ok) failures.push(`could not connect ${platform}: ${JSON.stringify(r)}`)
      acc[k] = r?.account?.id
    }
    const pages = (await call('posts:fbPages', { accountId: acc['fb'] })).data
    expect(Array.isArray(pages) && pages[0]?.id === 'p1' && !JSON.stringify(pages).includes(T.fbPage), `facebook pages wrong or leak a token: ${JSON.stringify(pages)}`)
    const boards = (await call('posts:pinBoards', { accountId: acc['pin'] })).data
    expect(Array.isArray(boards) && boards[0]?.id === 'b1', 'pinterest boards wrong')

    // Validation
    expect((await call('posts:save', { text: '  ', targets: [] })).data?.ok === false, 'empty post saved')
    expect((await call('posts:save', { text: 'Hi', link: 'http://shop.example.com', targets: [] })).data?.ok === false, 'http link accepted')

    // Draft → approval required
    const targets = [{ accountId: acc['fb'], targetRef: 'p1', targetName: 'Shop Page' }, { accountId: acc['x'] }, { accountId: acc['li'] }, { accountId: acc['th'] }, { accountId: acc['tt'] }]
    const d = (await call('posts:save', { text: 'New summer offer!', link: 'https://shop.example.com', targets })).data
    expect(d?.ok === true && d.post.status === 'draft' && d.post.targets.length === 5, `draft not saved: ${JSON.stringify(d)}`)
    const id = d?.post?.id
    const early = (await call('posts:publish', { id, confirm: true })).data
    expect(early?.ok === false && /Approve/.test(early.error) && n.feed + n.tweets + n.li === 0, 'draft was published without approval')
    expect((await call('posts:approve', { id })).data?.ok === false, 'approved without confirmation')
    expect((await call('posts:approve', { id, confirm: true })).data?.post?.status === 'approved', 'approve failed')
    // Editing an approved post needs approval again.
    const ed = (await call('posts:save', { id, text: 'New summer offer – 20% off!', link: 'https://shop.example.com', targets })).data
    expect(ed?.post?.status === 'draft' && ed.post.approvedAt === null, 'edited approved post kept its approval')
    expect((await call('posts:publish', { id, confirm: true })).data?.ok === false, 'edited post published without new approval')
    const ap = (await call('posts:approve', { id, confirm: true })).data
    expect(ap?.post?.status === 'approved' && ap.post.approvedBy === 'owner' && ap.post.targets.find((t: any) => t.platform === 'TIKTOK')?.status === 'copy', `approval wrong: ${JSON.stringify(ap?.post)}`)

    // Publish: X fails once → partly; retry only X.
    const pub = (await call('posts:publish', { id, confirm: true })).data?.post
    const st = (p: any, pl: string): any => p?.targets?.find((t: any) => t.platform === pl)
    expect(pub?.status === 'partly' && st(pub, 'FACEBOOK')?.status === 'published' && st(pub, 'FACEBOOK')?.remoteId === 'p1_101' && st(pub, 'X')?.status === 'failed' && /503/.test(st(pub, 'X')?.error ?? ''), `publish result wrong: ${JSON.stringify(pub?.targets)}`)
    expect(st(pub, 'LINKEDIN')?.remoteId === 'urn:li:share:9' && liAuthorOk && st(pub, 'THREADS')?.remoteId === 'thpost1', 'linkedin/threads result wrong')
    expect((await call('posts:publish', { id, confirm: true })).data?.ok === false, 'published twice')
    const re = (await call('posts:retry', { id, confirm: true })).data?.post
    expect(re?.status === 'done' && st(re, 'X')?.remoteUrl === 'https://x.com/i/web/status/t2' && /shop\.example\.com/.test(tweetText), `retry wrong: ${JSON.stringify(re?.targets)}`)
    expect(n.feed === 1 && n.li === 1 && n.threads === 1 && n.tweets === 2, `an account got the post twice: ${JSON.stringify(n)}`)
    expect((await call('posts:save', { id, text: 'changed', targets })).data?.ok === false, 'published post could be edited')
    expect((await call('posts:delete', { id, confirm: true })).data?.ok === false, 'published post could be deleted')
    const tt = st(re, 'TIKTOK')
    expect((await call('posts:markPosted', { targetId: tt?.id })).data?.post?.targets?.find((t: any) => t.platform === 'TIKTOK')?.status === 'posted-by-you', 'mark as posted failed')

    // Problems block approval.
    const bad = (await call('posts:save', { text: 'x'.repeat(300), targets: [{ accountId: acc['x'] }, { accountId: acc['ig'] }, { accountId: acc['pin'] }] })).data
    const badAp = (await call('posts:approve', { id: bad?.post?.id, confirm: true })).data
    const probs = (badAp?.problems ?? []).join(' | ')
    expect(badAp?.ok === false && /300 characters/.test(probs) && /Instagram.*picture/.test(probs) && /board/.test(probs), `problems not reported: ${probs}`)
    expect((await call('posts:delete', { id: bad?.post?.id, confirm: true })).data?.ok === true, 'draft could not be deleted')

    // Schedule: due → published by the scheduler; far too late → missed.
    const soon = new Date(Date.now() + 1500).toISOString()
    const s1 = (await call('posts:save', { text: 'Scheduled hello', scheduledAt: soon, targets: [{ accountId: acc['li'] }] })).data?.post
    await call('posts:approve', { id: s1?.id, confirm: true })
    expect((await runDuePosts()) === 0, 'scheduled post published before its time')
    await new Promise((r) => setTimeout(r, 1800))
    await runDuePosts()
    expect((await prisma.socialPost.findUnique({ where: { id: s1?.id } }))?.status === 'done' && n.li === 2, 'due post not published by the scheduler')
    const s2 = (await call('posts:save', { text: 'Late hello', scheduledAt: new Date(Date.now() + 1000).toISOString(), targets: [{ accountId: acc['li'] }] })).data?.post
    await call('posts:approve', { id: s2?.id, confirm: true })
    // DDCC was closed: the approved time is now 7 hours ago.
    await prisma.socialPost.update({ where: { id: s2?.id }, data: { scheduledAt: new Date(Date.now() - 7 * 3600000) } })
    await runDuePosts()
    const late = await prisma.socialPost.findUnique({ where: { id: s2?.id } })
    expect(late?.status === 'missed' && late.approvedAt === null && n.li === 2, 'late post was published or not marked missed')
    const past = (await call('posts:approve', { id: s2?.id, confirm: true })).data
    expect(past?.ok === false && /passed/.test(past.error), 'missed post approved with a time in the past')

    const acts = new Set((await prisma.auditLog.findMany({ where: { action: { startsWith: 'post.' } } })).map((a) => a.action))
    for (const a of ['post.created', 'post.edited', 'post.approved', 'post.published', 'post.retried', 'post.markedPosted', 'post.missed', 'post.deleted']) expect(acts.has(a), `audit missing ${a}`)

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=posts-panel]')) t.click();
        const s = [...document.querySelectorAll('[data-testid=post-status]')].map(e => e.textContent);
        return s.includes('Published') && s.some(x => /Missed/.test(x));
      })()`)
    }
    expect(shown, 'posts not shown on the marketing page')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=posts-panel]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-posts')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    setSocialTestBase(null)
    server.close()
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_POSTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 4: campaigns, free promotion for chosen customers (limits in the backend), paid boosts. */
async function smokeTestCampaigns(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { hashPassword } = await import('./auth/password')
  const prisma = getPrisma()
  const owner = { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' }
  const PW = 'Pr0mo-Passw0rd!'
  const as = async (u: string): Promise<void> => {
    await call('auth:logout')
    const r = await call('auth:login', { mode: 'user', login: u, password: PW })
    if (r.data?.ok !== true) failures.push(`${u} could not sign in: ${JSON.stringify(r)}`)
  }
  try {
    const hash = await hashPassword(PW)
    await prisma.user.createMany({
      data: ['promoa', 'promob', 'promoc'].map((u) => ({ fullName: `Promo ${u.slice(-1).toUpperCase()}`, email: `${u}@example.com`, username: u, passwordHash: hash, role: 'USER' as const, status: 'ACTIVE' as const }))
    })
    const uid = async (u: string): Promise<string> => (await prisma.user.findUniqueOrThrow({ where: { username: u } })).id
    const paymentsBefore = await prisma.payment.count()

    // A customer cannot use the administrator parts.
    await as('promoa')
    expect(!(await call('campaigns:list')).ok && !(await call('boosts:save', { platform: 'X', what: 'x', budget: '1', currency: 'USD', days: 1 })).ok && !(await call('promo:grant', { userId: await uid('promoa'), perMonth: 9 })).ok, 'customer reached campaign administration')
    expect((await call('me:promotion')).data?.grant === null, 'customer has free promotion without a grant')
    expect((await call('me:requestPromotion', { url: 'https://a.example.com', text: 'Please promote my shop' })).data?.ok === false, 'request without a grant accepted')
    await call('auth:logout')
    await call('auth:login', owner)

    // Campaigns
    expect((await call('campaigns:save', { name: 'X', startsOn: '2027-02-01' })).data?.ok === false, 'one-letter name accepted')
    expect((await call('campaigns:save', { name: 'Bad dates', startsOn: '2027-02-10', endsOn: '2027-02-01' })).data?.ok === false, 'end before start accepted')
    expect((await call('campaigns:save', { name: 'No currency', budgetPlanned: '50' })).data?.ok === false, 'budget without currency accepted')
    const camp = (await call('campaigns:save', { name: 'Summer sale', goal: 'More shop visits', websiteUrl: 'https://shop.example.com', startsOn: '2027-06-01', endsOn: '2027-06-30', budgetPlanned: '50', currency: 'usd' })).data
    expect(camp?.ok === true && camp.campaign.budgetPlanned === '50.00' && camp.campaign.currency === 'USD', `campaign not saved: ${JSON.stringify(camp)}`)
    const cid = camp?.campaign?.id
    const post = (await call('posts:save', { text: 'Summer sale starts!', scheduledAt: '2027-06-01T09:00:00.000Z', targets: [], campaignId: cid })).data
    expect(post?.post?.campaignId === cid, 'post not linked to the campaign')
    const listed = (await call('campaigns:list')).data?.find((c: any) => c.id === cid)
    expect(listed?.posts?.length === 1 && listed.posts[0].scheduledAt === '2027-06-01T09:00:00.000Z', 'campaign calendar misses the post')
    expect((await call('campaigns:delete', { id: cid, confirm: true })).data?.ok === false, 'campaign with posts deleted')
    const empty = (await call('campaigns:save', { name: 'Empty one' })).data?.campaign?.id
    expect((await call('campaigns:delete', { id: empty })).data?.ok === false && (await call('campaigns:delete', { id: empty, confirm: true })).data?.ok === true, 'empty campaign delete wrong')
    expect((await call('campaigns:setStatus', { id: cid, status: 'active' })).data?.campaign?.status === 'active', 'status not changed')

    // Free promotion: maximum customers
    expect(/off/.test((await call('promo:grant', { userId: await uid('promoa'), perMonth: 2 })).data?.error ?? ''), 'grant allowed while free promotion is off')
    expect((await call('promo:saveSettings', { maxFreeCustomers: -1 })).data?.ok === false, 'negative maximum accepted')
    await call('promo:saveSettings', { maxFreeCustomers: 1 })
    expect((await call('promo:grant', { userId: await uid('promoa'), perMonth: 2, note: 'Friend' })).data?.ok === true, 'grant failed')
    expect(/maximum of 1/.test((await call('promo:grant', { userId: await uid('promob'), perMonth: 1 })).data?.error ?? ''), 'grant over the maximum allowed')
    expect((await call('promo:grant', { userId: await uid('promoa'), perMonth: 2 })).data?.ok === true, 'changing an existing grant blocked by the maximum')
    expect((await call('promo:grant', { userId: await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } }).then((u) => u.id), perMonth: 1 })).data?.ok === false, 'administrator given customer promotion')
    await call('promo:saveSettings', { maxFreeCustomers: 2 })
    expect((await call('promo:grant', { userId: await uid('promob'), perMonth: 1 })).data?.ok === true, 'grant after raising the maximum failed')
    expect((await call('promo:settings')).data?.activeGrants === 2, 'active grant count wrong')

    // Monthly allowance (customer side)
    await as('promoa')
    expect((await call('me:promotion')).data?.grant?.left === 2, 'allowance not shown')
    expect((await call('me:requestPromotion', { url: 'ftp://a.example.com', text: 'Please promote my shop' })).data?.ok === false, 'bad address accepted')
    expect((await call('me:requestPromotion', { url: 'https://a.example.com', text: 'short' })).data?.ok === false, 'too short text accepted')
    expect((await call('me:requestPromotion', { url: 'https://a.example.com', text: 'New year offer: 20% off all cakes' })).data?.ok === true, 'first request refused')
    expect((await call('me:requestPromotion', { url: 'https://a.example.com/menu', text: 'Our new menu is online now' })).data?.ok === true, 'second request refused')
    const third = (await call('me:requestPromotion', { url: 'https://a.example.com', text: 'One more please, thank you' })).data
    expect(third?.ok === false && /used all 2/.test(third.error), `allowance not enforced: ${JSON.stringify(third)}`)
    expect(!(await call('promo:decide', { id: 'x', approve: true, confirm: true })).ok, 'customer could decide requests')

    // Administrator decides
    await call('auth:logout')
    await call('auth:login', owner)
    const reqs = (await call('promo:requests')).data ?? []
    const first = reqs.find((r: any) => /cakes/.test(r.text))
    const second = reqs.find((r: any) => /menu/.test(r.text))
    expect((await call('promo:decide', { id: first?.id, approve: true })).data?.ok === false, 'decided without confirmation')
    const ap = (await call('promo:decide', { id: first?.id, approve: true, confirm: true })).data
    const madePost = ap?.postId ? await prisma.socialPost.findUnique({ where: { id: ap.postId } }) : null
    expect(ap?.ok === true && madePost?.status === 'draft' && madePost.link === 'https://a.example.com/' && /cakes/.test(madePost.text), `approval did not make a draft post: ${JSON.stringify(ap)}`)
    expect((await call('promo:decide', { id: first?.id, approve: false, confirm: true })).data?.ok === false, 'request decided twice')
    expect((await call('promo:decide', { id: second?.id, approve: false, reason: 'Not this month', confirm: true })).data?.ok === true, 'reject failed')
    await as('promoa')
    const mine = (await call('me:promotion')).data
    expect(mine?.grant?.left === 1 && mine.requests.some((r: any) => r.reason === 'Not this month'), `a rejected request still counts: ${JSON.stringify(mine?.grant)}`)
    expect((await call('me:requestPromotion', { url: 'https://a.example.com', text: 'Weekend special: free delivery' })).data?.ok === true, 'request after a rejection refused')
    expect((await prisma.payment.count()) === paymentsBefore, 'free promotion created a payment')

    // UI: the customer's own card
    await win.webContents.reload()
    let card = false
    for (let i = 0; i < 240 && !card; i++) {
      await new Promise((r) => setTimeout(r, 250))
      card = await win.webContents.executeJavaScript(`/0 more free promotion/.test(document.querySelector('[data-testid=my-promotion-left]')?.textContent ?? '')`)
    }
    expect(card, 'customer does not see their free promotion card')
    await screenshot(win, 'customer-promotion')
    await call('auth:logout')
    await call('auth:login', owner)
    expect((await call('promo:end', { userId: await uid('promob') })).data?.ok === true && (await call('promo:settings')).data?.activeGrants === 1, 'ending a grant failed')

    // Paid boosts: DDCC never spends; you approve the cost and run it yourself.
    expect((await call('boosts:save', { platform: 'FACEBOOK', what: 'Summer post', budget: '0', currency: 'USD', days: 5 })).data?.ok === false, 'zero budget accepted')
    expect((await call('boosts:save', { platform: 'FACEBOOK', what: 'Summer post', budget: '20', currency: 'US', days: 5 })).data?.ok === false, 'bad currency accepted')
    expect((await call('boosts:save', { platform: 'MYSPACE', what: 'Summer post', budget: '20', currency: 'USD', days: 5 })).data?.ok === false, 'unknown platform accepted')
    const b = (await call('boosts:save', { platform: 'FACEBOOK', what: 'Summer sale post', budget: '20', currency: 'usd', days: 5, audience: 'Colombo, 18-45', campaignId: cid })).data?.boost
    expect(b?.status === 'planned' && b.budget === '20.00' && b.currency === 'USD', `boost not planned: ${JSON.stringify(b)}`)
    expect((await call('boosts:setStatus', { id: b?.id, status: 'launched' })).data?.ok === false, 'boost started before approval')
    expect((await call('boosts:approve', { id: b?.id })).data?.ok === false, 'cost approved without confirmation')
    const ab = (await call('boosts:approve', { id: b?.id, confirm: true })).data?.boost
    expect(ab?.status === 'approved' && ab.approvedBy === 'owner', 'boost approval failed')
    expect((await call('boosts:save', { id: b?.id, platform: 'FACEBOOK', what: 'Bigger', budget: '200', currency: 'USD', days: 5 })).data?.ok === false, 'approved boost budget changed')
    expect((await call('boosts:setStatus', { id: b?.id, status: 'launched' })).data?.boost?.status === 'launched', 'launch not recorded')
    expect((await call('boosts:setStatus', { id: b?.id, status: 'finished' })).data?.ok === false, 'finished without the amount spent')
    expect((await call('boosts:setStatus', { id: b?.id, status: 'finished', spent: '18.40', results: '1,200 reached' })).data?.boost?.spent === '18.40', 'spent not recorded')
    expect((await call('boosts:setStatus', { id: b?.id, status: 'cancelled' })).data?.ok === false, 'finished boost cancelled')
    expect((await call('campaigns:list')).data?.find((c: any) => c.id === cid)?.spentRecorded === '18.40', 'campaign spend not summed')

    const acts = new Set((await prisma.auditLog.findMany({ where: { OR: [{ action: { startsWith: 'campaign.' } }, { action: { startsWith: 'promotion.' } }, { action: { startsWith: 'boost.' } }] } })).map((a) => a.action))
    for (const a of ['campaign.created', 'campaign.deleted', 'promotion.settings', 'promotion.granted', 'promotion.requested', 'promotion.approved', 'promotion.rejected', 'promotion.ended', 'boost.planned', 'boost.approved', 'boost.launched', 'boost.finished']) expect(acts.has(a), `audit missing ${a}`)

    // UI: administrator
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=campaigns-panel]')) t.click();
        return !!document.querySelector('[data-testid="campaign-Summer sale"]') && /1 of 2 in use/.test(document.querySelector('[data-testid=promo-usage]')?.textContent ?? '') && !!document.querySelector('[data-testid=boosts-panel] [data-testid=boost-status]');
      })()`)
    }
    expect(shown, 'campaigns, promotion or boosts not shown on the marketing page')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=campaigns-panel]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-campaigns')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_CAMPAIGNS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 5: marketing reports – real results read from the platforms, totals, visitors, CSV. */
async function smokeTestMarketingReports(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const http = await import('node:http')
  const { tmpdir } = await import('node:os')
  const { getPrisma } = await import('./database/client')
  const { setSocialTestBase } = await import('./marketing/social')
  const prisma = getPrisma()
  const base = join(tmpdir(), `ddcc-reports-${process.pid}`)
  rmTemp(fs, base)
  fs.mkdirSync(base, { recursive: true })
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const now = new Date()
  now.setUTCHours(1, 0, 0, 0)
  const stamp = `${String(now.getUTCDate()).padStart(2, '0')}/${MON[now.getUTCMonth()]}/${now.getUTCFullYear()}:01:00:00 +0000`
  const line = (ip: string, ref: string): string => `${ip} - - [${stamp}] "GET / HTTP/1.1" 200 512 "${ref}" "Mozilla/5.0 (Windows NT 10.0) Chrome/130"`
  fs.writeFileSync(join(base, 'access.log'), [line('1.1.1.1', 'https://l.facebook.com/'), line('2.2.2.2', 'https://t.co/abc'), line('3.3.3.3', 'https://www.google.com/'), line('4.4.4.4', 'https://l.facebook.com/')].join('\n') + '\n')
  const T = { fb: 'EAAfbUserToken0000000rep1', fbPage: 'EAAfbPageToken0000000rep2', x: 'xtoken-report-0000000003', li: 'litoken-report-000000004' }
  let liFailed = 0
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const auth = req.headers.authorization ?? ''
    const is = (t: string): boolean => auth === `Bearer ${t}`
    const send = (code: number, body: unknown, headers: Record<string, string> = {}): void => {
      res.writeHead(code, { 'Content-Type': 'application/json', ...headers })
      res.end(body === null ? '' : JSON.stringify(body))
    }
    req.resume()
    req.on('end', () => {
      const p = decodeURIComponent(u.pathname)
      const no = (): void => send(401, { error: { message: 'bad token' } })
      if (p === '/graph.facebook.com/v21.0/me') return is(T.fb) ? send(200, { id: 'fbrep', name: 'FB Rep' }) : no()
      if (p === '/graph.facebook.com/v21.0/me/accounts') return is(T.fb) ? send(200, { data: [{ id: 'prep', name: 'Report Page', access_token: T.fbPage }] }) : no()
      if (p === '/graph.facebook.com/v21.0/prep/feed' && req.method === 'POST') return is(T.fbPage) ? send(200, { id: 'prep_1' }) : no()
      if (p === '/graph.facebook.com/v21.0/prep_1') return is(T.fbPage) ? send(200, { id: 'prep_1', reactions: { summary: { total_count: 5 } }, comments: { summary: { total_count: 2 } }, shares: { count: 1 } }) : no()
      if (p === '/api.x.com/2/users/me') return is(T.x) ? send(200, { data: { id: 'xrep', username: 'repx' } }) : no()
      if (p === '/api.x.com/2/tweets' && req.method === 'POST') return is(T.x) ? send(201, { data: { id: 'trep1' } }) : no()
      if (p === '/api.x.com/2/tweets/trep1') return is(T.x) ? send(200, { data: { id: 'trep1', public_metrics: { impression_count: 100, like_count: 3, reply_count: 1, retweet_count: 2, quote_count: 1 } } }) : no()
      if (p === '/api.linkedin.com/v2/userinfo') return is(T.li) ? send(200, { sub: 'lirep', name: 'Li Rep' }) : no()
      if (p === '/api.linkedin.com/rest/posts' && req.method === 'POST') return is(T.li) ? send(201, null, { 'x-restli-id': 'urn:li:share:77' }) : no()
      if (p === '/api.linkedin.com/rest/socialActions/urn:li:share:77') {
        liFailed++
        return send(403, { message: 'Not enough permissions to read social actions' })
      }
      send(404, { error: { message: 'not found' } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  setSocialTestBase(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
  const csvPath = join(base, 'results.csv')
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('mreports:report', { days: 30 })).ok && !(await call('mreports:refresh', { days: 30 })).ok && !(await call('mreports:export', { days: 30 })).ok, 'normal user reached marketing reports')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('mreports:report', { days: 5 })).data?.ok === false, 'unsupported period accepted')

    // Earlier tests may have filled a platform to its 10-account limit: remove spare test accounts no post uses.
    for (const platform of ['FACEBOOK', 'X', 'LINKEDIN']) {
      const list = await prisma.socialAccount.findMany({ where: { platform }, orderBy: { createdAt: 'asc' } })
      for (const a of list.slice(0, Math.max(0, list.length - 9))) {
        if ((await prisma.socialPostTarget.count({ where: { accountId: a.id } })) === 0) await call('social:remove', { id: a.id, confirm: true })
      }
    }
    // Before anything is read, the numbers are empty – never guessed.
    const acc: Record<string, string> = {}
    for (const [k, platform] of [['fb', 'FACEBOOK'], ['x', 'X'], ['li', 'LINKEDIN']] as const) {
      const r = (await call('social:addToken', { platform, token: T[k] })).data
      if (!r?.ok) failures.push(`could not connect ${platform}: ${JSON.stringify(r)}`)
      acc[k] = r?.account?.id
    }
    const cid = (await call('campaigns:save', { name: 'Report camp', budgetPlanned: '40', currency: 'USD' })).data?.campaign?.id
    const post = (await call('posts:save', { text: '=SUM(1,1) report deal', link: 'https://shop.example.com', campaignId: cid, targets: [{ accountId: acc['fb'], targetRef: 'prep', targetName: 'Report Page' }, { accountId: acc['x'] }, { accountId: acc['li'] }] })).data?.post
    await call('posts:approve', { id: post?.id, confirm: true })
    const pub = (await call('posts:publish', { id: post?.id, confirm: true })).data?.post
    expect(pub?.status === 'done', `report post not published: ${JSON.stringify(pub?.targets)}`)
    const line0 = (await call('mreports:report', { days: 7 })).data?.report?.campaigns?.find((c: any) => c.id === cid)
    expect(line0?.published === 3 && line0.likes === null && line0.views === null, `results shown before reading them: ${JSON.stringify(line0)}`)

    // Refresh: Facebook and X answer, LinkedIn refuses – the refusal is shown, not hidden.
    const rf = (await call('mreports:refresh', { days: 7 })).data
    expect(rf?.ok === true && rf.updated >= 2 && rf.errors.some((e: string) => /LINKEDIN/.test(e) && /refused/.test(e)) && liFailed === 1, `refresh wrong: ${JSON.stringify(rf)}`)
    const tg = await prisma.socialPostTarget.findMany({ where: { postId: post?.id } })
    const of = (pl: string): any => tg.find((t) => t.platform === pl)
    expect((of('FACEBOOK')?.metrics as any)?.likes === 5 && (of('X')?.metrics as any)?.shares === 3 && of('LINKEDIN')?.metrics === null && /refused/.test(of('LINKEDIN')?.metricsError ?? ''), `stored results wrong: ${JSON.stringify(tg.map((t) => [t.platform, t.metrics, t.metricsError]))}`)
    const listed = (await call('posts:list')).data?.find((p: any) => p.id === post?.id)
    expect(listed?.targets?.find((t: any) => t.platform === 'X')?.metrics?.views === 100, 'post list does not show results')

    // Boosts: what you recorded as spent, and what you approved but has not finished.
    const b1 = (await call('boosts:save', { platform: 'FACEBOOK', what: 'Report post', budget: '15', currency: 'USD', days: 3, campaignId: cid })).data?.boost
    await call('boosts:approve', { id: b1?.id, confirm: true })
    await call('boosts:setStatus', { id: b1?.id, status: 'launched' })
    await call('boosts:setStatus', { id: b1?.id, status: 'finished', spent: '12.50' })
    const b2 = (await call('boosts:save', { platform: 'X', what: 'Report post', budget: '30', currency: 'USD', days: 3 })).data?.boost
    await call('boosts:approve', { id: b2?.id, confirm: true })

    const src = (await call('traffic:add', { kind: 'ACCESS_LOG', logPath: join(base, 'access.log'), label: 'Report log' })).data?.source
    const rep = (await call('mreports:report', { days: 7, sourceId: src?.id })).data?.report
    const cl = rep?.campaigns?.find((c: any) => c.id === cid)
    expect(cl?.published === 3 && cl.likes === 8 && cl.comments === 3 && cl.shares === 4 && cl.views === 100 && cl.clicks === null, `campaign results wrong: ${JSON.stringify(cl)}`)
    expect(cl?.budgetPlanned === '40.00' && cl.spent?.[0]?.amount === '12.50', `campaign spend wrong: ${JSON.stringify(cl)}`)
    const usd = (l: any[]): number => Number(l?.find((x: any) => x.currency === 'USD')?.amount ?? 0)
    expect(usd(rep?.boosts?.spent) >= 12.5 && usd(rep?.boosts?.approvedNotFinished) >= 30, `boost totals wrong: ${JSON.stringify(rep?.boosts)}`)
    const fbLine = rep?.platforms?.find((p: any) => p.platform === 'FACEBOOK')
    expect(fbLine?.withResults >= 1 && fbLine.likes >= 5 && rep.totals.published >= 3 && rep.totals.likes >= 8, `platform totals wrong: ${JSON.stringify(rep?.platforms)}`)
    expect(typeof rep?.promotion?.activeGrants === 'number' && typeof rep.promotion.requests.pending === 'number', 'promotion counts missing')
    const soc = rep?.visitors?.fromSocial ?? []
    expect(rep?.visitors?.total === 4 && soc.find((s: any) => s.name === 'Facebook')?.count >= 1 && soc.some((s: any) => s.name === 'X') && !soc.some((s: any) => /google/i.test(s.name)), `visitors from social media wrong: ${JSON.stringify(rep?.visitors)}`)

    // CSV export – formulas are made harmless.
    process.env['DDCC_TEST_SAVE_PATH'] = csvPath
    const ex = (await call('mreports:export', { days: 7 })).data
    const csv = fs.existsSync(csvPath) ? fs.readFileSync(csvPath, 'utf8') : ''
    expect(ex?.ok === true && ex.rows >= 3 && csv.startsWith('\ufeffpublished_at,') && csv.includes(`"'=SUM(1,1) report deal"`) && !/,=SUM/.test(csv) && csv.includes('Report camp'), `CSV wrong: ${JSON.stringify(ex)} ${csv.slice(0, 300)}`)
    const leak = csv + JSON.stringify(rep) + JSON.stringify(listed)
    expect(!Object.values(T).some((t) => leak.includes(t)), 'a token leaked into the report or CSV')

    const acts = new Set((await prisma.auditLog.findMany({ where: { action: { startsWith: 'report.' } } })).map((a) => a.action))
    for (const a of ['report.refreshed', 'report.exported']) expect(acts.has(a), `audit missing ${a}`)

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=mreports-panel]')) t.click();
        return /Report camp/.test(document.querySelector('[data-testid=mreports-campaigns]')?.textContent ?? '') && /12\\.50 USD/.test(document.querySelector('[data-testid=mreports-spent]')?.textContent ?? '') && !!document.querySelector('[data-testid=post-metrics]');
      })()`)
    }
    expect(shown, 'reports not shown on the marketing page')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=mreports-panel]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-reports')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    delete process.env['DDCC_TEST_SAVE_PATH']
    setSocialTestBase(null)
    server.close()
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_MREPORTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 6a: website marketing check (search engines, sharing previews) against local stand-in websites. */
async function smokeTestMarketingCheck(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const sc = await import('./websites/site-check')
  const { analyseRobots } = await import('./marketing/seo-check')
  const { getPrisma } = await import('./database/client')
  const good = `<!doctype html><html lang="en"><head><title>Cake Shop – fresh cakes in Colombo</title>
<meta name="description" content="Order fresh birthday and wedding cakes online with free delivery across Colombo every day.">
<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="https://good.test/">
<meta property="og:title" content="Cake Shop"><meta property="og:description" content="Fresh cakes &amp; free delivery">
<meta property="og:image" content="/share.png"><meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/icon.png">
<script type="application/ld+json">{"@type":"Bakery"}</script></head><body><!-- <h1>old</h1> --><h1>Cakes</h1><img src="a.png" alt="Chocolate cake"></body></html>`
  const bad = `<html><head><title>Hi</title><meta name="robots" content="noindex,follow"><meta property="og:image" content="https://bad.test/missing.png"></head><body><h1>A</h1><h1>B</h1><img src="x.png"><img src="y.png" alt=""></body></html>`
  const mk = (pages: Record<string, [number, string, string]>): import('node:http').Server =>
    http.createServer((req, res) => {
      const p = pages[new URL(req.url ?? '/', 'http://x').pathname]
      if (!p) {
        res.writeHead(404, { 'Content-Type': 'text/html' })
        return res.end('<h1>Not found</h1>')
      }
      res.writeHead(p[0], { 'Content-Type': p[1] })
      res.end(p[2])
    })
  const goodSrv = mk({ '/': [200, 'text/html; charset=utf-8', good], '/robots.txt': [200, 'text/plain', 'User-agent: *\nAllow: /\nSitemap: https://good.test/site-map.xml\n'], '/site-map.xml': [200, 'application/xml', '<?xml version="1.0"?><urlset><url><loc>https://good.test/</loc></url><url><loc>https://good.test/cakes</loc></url></urlset>'], '/share.png': [200, 'image/png', 'png'] })
  const badSrv = mk({ '/': [200, 'text/html', bad], '/robots.txt': [200, 'text/plain', '# test site\nUser-agent: Googlebot\nAllow: /\n\nUser-agent: *\nDisallow: /\n'] })
  await Promise.all([goodSrv, badSrv].map((s) => new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))))
  const port = (s: import('node:http').Server): number => (s.address() as { port: number }).port
  sc.setSiteCheckTestRoutes({ 'https://good.test': `http://127.0.0.1:${port(goodSrv)}`, 'http://bad.test': `http://127.0.0.1:${port(badSrv)}`, 'https://bad.test': `http://127.0.0.1:${port(badSrv)}` })
  try {
    // Pure robots.txt reading
    expect(analyseRobots('User-agent: Googlebot\nDisallow: /\n').blocksAll === false, 'blocking one crawler counted as blocking all')
    expect(analyseRobots('User-agent: a\nUser-agent: *\nDisallow: /   # all\nSitemap: https://x/s.xml').blocksAll === true, 'Disallow: / for * not found')

    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('seo:check', { websiteId: 'x' })).ok && !(await call('seo:history', { websiteId: 'x' })).ok, 'normal user reached the marketing check')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('seo:check', { websiteId: 'nope' })).data?.ok === false, 'unknown website checked')
    const g = (await call('websites:add', { url: 'https://good.test', name: 'Good shop', ownershipConfirmed: true })).data?.website
    const b = (await call('websites:add', { url: 'http://bad.test', name: 'Bad shop', ownershipConfirmed: true })).data?.website
    expect(!!g?.id && !!b?.id, 'stand-in websites not added')

    const gc = (await call('seo:check', { websiteId: g?.id })).data?.check
    const st = (c: any, k: string): string | undefined => c?.items?.find((i: any) => i.key === k)?.status
    const notPass = (gc?.items ?? []).filter((i: any) => i.status !== 'pass').map((i: any) => `${i.key}:${i.status}:${i.detail}`)
    expect(gc && !gc.error && gc.problems === 0 && gc.warnings === 0 && notPass.length === 0, `good site not all OK: ${gc?.error} ${notPass.join(' | ')}`)
    expect(/2 address/.test(gc?.items?.find((i: any) => i.key === 'sitemap')?.detail ?? ''), 'sitemap named in robots.txt not read')
    expect(gc?.preview?.title === 'Cake Shop' && gc.preview.description === 'Fresh cakes & free delivery' && gc.preview.image === 'https://good.test/share.png' && gc.preview.imageOk === true, `sharing preview wrong: ${JSON.stringify(gc?.preview)}`)

    const bc = (await call('seo:check', { websiteId: b?.id })).data?.check
    const exp: Record<string, string> = { https: 'fail', title: 'warn', description: 'fail', noindex: 'fail', robots: 'fail', sitemap: 'warn', viewport: 'fail', h1: 'warn', lang: 'warn', alt: 'warn', 'og:image': 'fail', 'og:title': 'warn', icon: 'warn', canonical: 'info', structured: 'info' }
    const wrong = Object.entries(exp).filter(([k, v]) => st(bc, k) !== v).map(([k, v]) => `${k}: ${st(bc, k)} (want ${v})`)
    expect(wrong.length === 0, `bad site results wrong: ${wrong.join(', ')}`)
    expect(/1 of 2/.test(bc?.items?.find((i: any) => i.key === 'alt')?.detail ?? '') && bc?.preview?.imageOk === false && bc.items.every((i: any) => i.status === 'pass' || !!i.fix || i.key === 'sitemap'), 'bad site details or fixes missing')

    const hist = (await call('seo:history', { websiteId: b?.id })).data
    expect(Array.isArray(hist) && hist.length === 1 && hist[0].problems === bc?.problems, 'check history not kept')
    expect((await getPrisma().auditLog.count({ where: { action: 'marketing.checked' } })) >= 2, 'audit missing marketing.checked')

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=mcheck-panel]')) t.click();
        const sel = document.querySelector('[data-testid=mcheck-site]');
        const want = ${JSON.stringify(b?.id ?? '')};
        if (sel && sel.value !== want) { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, want); sel.dispatchEvent(new Event('change', { bubbles: true })); }
        return document.querySelector('[data-testid="mcheck-item-noindex"]')?.getAttribute('data-status') === 'fail' && /Picture not loading/.test(document.querySelector('[data-testid=mcheck-preview]')?.textContent ?? '');
      })()`)
    }
    expect(shown, 'marketing check not shown on the marketing page')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=mcheck-panel]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-check')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    sc.setSiteCheckTestRoutes(null)
    goodSrv.close()
    badSrv.close()
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_MCHECK ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 6b: Google Analytics 4 and Search Console as visitor sources (stand-in Google servers). */
async function smokeTestGoogleSources(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const { getPrisma } = await import('./database/client')
  const { setSocialTestBase } = await import('./marketing/social')
  const prisma = getPrisma()
  const TOKEN = 'ya29.google-test-token-000001'
  const today = new Date().toISOString().slice(0, 10)
  const server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x')
    const send = (code: number, body: unknown): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: { message: 'bad token' } })
      const p = decodeURIComponent(u.pathname)
      const j = body ? JSON.parse(body) : {}
      const dim = j.dimensions?.[0]?.name ?? j.dimensions?.[0] ?? null
      if (p === '/openidconnect.googleapis.com/v1/userinfo') return send(200, { sub: 'g1', email: 'analytics@example.com' })
      if (p === '/analyticsdata.googleapis.com/v1beta/properties/9999999:runReport') return send(403, { error: { message: 'User does not have sufficient permissions for this property.' } })
      if (p === '/analyticsdata.googleapis.com/v1beta/properties/123456789:runReport') {
        const mh = { metricHeaders: [{ name: 'x' }] }
        if (!dim) return send(200, { ...mh, rows: [{ metricValues: [{ value: '42' }, { value: '130' }] }] })
        if (dim === 'date') return send(200, { ...mh, rows: [{ dimensionValues: [{ value: today.replace(/-/g, '') }], metricValues: [{ value: '5' }, { value: '9' }] }] })
        if (dim === 'pagePath') return send(200, { ...mh, rows: [{ dimensionValues: [{ value: '/' }], metricValues: [{ value: '80' }] }] })
        if (dim === 'sessionSource') return send(200, { ...mh, rows: [{ dimensionValues: [{ value: 'google' }], metricValues: [{ value: '20' }] }, { dimensionValues: [{ value: 'facebook.com' }], metricValues: [{ value: '7' }] }] })
      }
      if (p === '/www.googleapis.com/webmasters/v3/sites/https://shop.example.com/') return send(200, { siteUrl: 'https://shop.example.com/', permissionLevel: 'siteOwner' })
      if (p === '/www.googleapis.com/webmasters/v3/sites/https://other.example.com/') return send(200, { siteUrl: 'https://other.example.com/', permissionLevel: 'siteUnverifiedUser' })
      if (p === '/www.googleapis.com/webmasters/v3/sites/https://shop.example.com//searchAnalytics/query' || p === '/www.googleapis.com/webmasters/v3/sites/https://shop.example.com/searchAnalytics/query') {
        if (dim === 'date') return send(200, { rows: [{ keys: [today], clicks: 3, impressions: 50 }] })
        if (dim === 'page') return send(200, { rows: [{ keys: ['https://shop.example.com/'], clicks: 3 }] })
        if (dim === 'query') return send(200, { rows: [{ keys: ['cake shop'], clicks: 2 }] })
      }
      send(404, { error: { message: `not found ${p}` } })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  setSocialTestBase(`http://127.0.0.1:${(server.address() as { port: number }).port}`)
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    const g = (await call('social:addToken', { platform: 'GOOGLE', token: TOKEN })).data
    expect(g?.ok === true && g.account?.accountName === 'analytics@example.com', `Google account not connected: ${JSON.stringify(g)}`)
    const gid = g?.account?.id
    const np = (await call('posts:save', { text: 'Hello', targets: [{ accountId: gid }] })).data
    expect(np?.ok === false && /cannot post/.test(np.error), 'a post could target the Google account')
    expect((await call('boosts:save', { platform: 'GOOGLE', what: 'x', budget: '5', currency: 'USD', days: 1 })).data?.ok === false, 'a boost could use Google')

    const secretsBefore = await prisma.secret.count({ where: { scope: 'marketing' } })
    expect((await call('traffic:add', { kind: 'GA4', siteRef: '123456789', googleAccountId: 'nope' })).data?.ok === false, 'GA4 added without a Google account')
    expect((await call('traffic:add', { kind: 'GA4', siteRef: 'G-ABC123', googleAccountId: gid })).data?.ok === false, 'measurement ID accepted as property ID')
    const denied = (await call('traffic:add', { kind: 'GA4', siteRef: '9999999', googleAccountId: gid })).data
    expect(denied?.ok === false && /Nothing was saved/.test(denied.error), `property without access saved: ${JSON.stringify(denied)}`)
    const ga = (await call('traffic:add', { kind: 'GA4', siteRef: '123456789', googleAccountId: gid })).data
    expect(ga?.ok === true && ga.source.googleAccountId === gid && ga.source.tokenHint === null, `GA4 not added: ${JSON.stringify(ga)}`)
    const gr = (await call('traffic:report', { id: ga?.source?.id, days: 7 })).data?.report
    expect(gr?.totals?.visitors === 42 && gr.totals.pageviews === 130 && gr.series.find((d: any) => d.date === today)?.visitors === 5 && gr.topPages[0]?.name === '/' && gr.referrers.some((r: any) => r.name === 'facebook.com' && r.count === 7), `GA4 report wrong: ${JSON.stringify(gr)}`)
    const mr = (await call('mreports:report', { days: 7, sourceId: ga?.source?.id })).data?.report
    expect(mr?.visitors?.fromSocial?.some((s: any) => s.name === 'Facebook' && s.count === 7), `social visitors from GA4 wrong: ${JSON.stringify(mr?.visitors)}`)

    expect((await call('traffic:add', { kind: 'SEARCH_CONSOLE', siteRef: 'shop.example.com', googleAccountId: gid })).data?.ok === false, 'bad Search Console property accepted')
    expect(/not a verified user/.test((await call('traffic:add', { kind: 'SEARCH_CONSOLE', siteRef: 'https://other.example.com/', googleAccountId: gid })).data?.error ?? ''), 'unverified Search Console property accepted')
    const scs = (await call('traffic:add', { kind: 'SEARCH_CONSOLE', siteRef: 'https://shop.example.com/', googleAccountId: gid })).data
    expect(scs?.ok === true, `Search Console not added: ${JSON.stringify(scs)}`)
    const sr = (await call('traffic:report', { id: scs?.source?.id, days: 7 })).data
    const rep = sr?.report
    expect(rep?.totals?.visitors === 3 && rep.totals.pageviews === null && /cake shop/.test(rep.notes.join(' ')) && /50 time/.test(rep.notes.join(' ')) && /Clicks from Google Search/.test(rep.visitorsMeaning), `Search Console report wrong: ${JSON.stringify(sr)}`)
    expect((await prisma.secret.count({ where: { scope: 'marketing' } })) === secretsBefore, 'Google sources stored their own key copies')
    const leak = JSON.stringify([ga, gr, scs, sr, (await call('traffic:sources')).data])
    expect(!leak.includes(TOKEN), 'the Google token leaked')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    setSocialTestBase(null)
    server.close()
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_GOOGLESRC ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 6c: pictures from templates, drawn locally (exact sizes, colours, picture, escaping, save). */
async function smokeTestGraphics(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { nativeImage } = await import('electron')
  const { graphicHtml } = await import('./marketing/graphics')
  const { GRAPHIC_SIZES } = await import('../shared/graphics')
  const { getPrisma } = await import('./database/client')
  const base = join(tmpdir(), `ddcc-graphics-${process.pid}`)
  rmTemp(fs, base)
  fs.mkdirSync(base, { recursive: true })
  const red = Buffer.alloc(40 * 40 * 4)
  for (let i = 0; i < red.length; i += 4) red.set([0, 0, 255, 255], i) // BGRA red
  fs.writeFileSync(join(base, 'red.png'), nativeImage.createFromBitmap(red, { width: 40, height: 40 }).toPNG())
  fs.writeFileSync(join(base, 'fake.png'), 'not a picture')
  const f = { template: 'bold', size: 'share', title: 'Fresh cakes every day', subtitle: 'Free delivery in Colombo', cta: 'Order now', badge: '20% OFF', footer: 'shop.example.com', background: '#102030', text: '#ffffff', accent: '#ffcc00' }
  const pixel = (img: Electron.NativeImage, x: number, y: number): number[] => {
    const s = img.getSize()
    const b = img.toBitmap()
    const i = (y * s.width + x) * 4
    return [b[i + 2], b[i + 1], b[i]] // RGB
  }
  const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) <= 12)
  try {
    expect(!/<script>/i.test(graphicHtml({ ...f, title: '<script>alert(1)</script>', image: null, w: 100, h: 100 } as any)), 'title not escaped in the template')
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('graphics:render', f)).ok && !(await call('graphics:save', f)).ok, 'normal user reached the graphics maker')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('graphics:render', { ...f, title: '  ' })).data?.ok === false, 'picture without a title drawn')
    expect((await call('graphics:render', { ...f, background: 'red' })).data?.ok === false, 'bad colour accepted')
    expect((await call('graphics:render', { ...f, size: 'huge' })).data?.ok === false, 'unknown size accepted')
    expect((await call('graphics:render', { ...f, imagePath: 'red.png' })).data?.ok === false, 'relative picture path accepted')
    expect(/PNG or JPEG/.test((await call('graphics:render', { ...f, imagePath: join(base, 'fake.png') })).data?.error ?? ''), 'non-picture file accepted')

    for (const s of GRAPHIC_SIZES) {
      const r = (await call('graphics:render', { ...f, size: s.key })).data
      const img = r?.ok ? nativeImage.createFromDataURL(r.png) : null
      const got = img?.getSize()
      expect(!!img && got?.width === s.w && got?.height === s.h, `${s.key}: size ${JSON.stringify(got)} instead of ${s.w}x${s.h} (${r?.error ?? ''})`)
      if (img && s.key === 'share') expect(near(pixel(img, 3, 3), [0x10, 0x20, 0x30]), `background colour wrong: ${pixel(img, 3, 3)}`)
    }
    const sp = (await call('graphics:render', { ...f, template: 'split', imagePath: join(base, 'red.png') })).data
    const spi = sp?.ok ? nativeImage.createFromDataURL(sp.png) : null
    expect(!!spi && near(pixel(spi, 100, 315), [255, 0, 0]) && near(pixel(spi, 1190, 5), [0x10, 0x20, 0x30]), `picture not placed in the split template: ${spi ? pixel(spi, 100, 315) : sp?.error}`)

    process.env['DDCC_TEST_SAVE_PATH'] = join(base, 'out.png')
    const sv = (await call('graphics:save', { ...f, size: 'square', template: 'offer' })).data
    const saved = fs.existsSync(join(base, 'out.png')) ? fs.readFileSync(join(base, 'out.png')) : Buffer.alloc(0)
    expect(sv?.ok === true && saved.subarray(0, 4).toString('hex') === '89504e47' && nativeImage.createFromBuffer(saved).getSize().width === 1080, `saved picture wrong: ${JSON.stringify(sv)}`)
    expect((await getPrisma().auditLog.count({ where: { action: 'graphic.saved' } })) >= 1, 'audit missing graphic.saved')

    // UI
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=graphics-panel]')) t.click();
        const inp = document.querySelector('[data-testid=graphics-title]');
        if (inp && !inp.value) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, 'Grand opening'); inp.dispatchEvent(new Event('input', { bubbles: true })); }
        const b = document.querySelector('[data-testid=graphics-preview]');
        if (b && !b.disabled && !document.querySelector('[data-testid=graphics-img]')) b.click();
        return !!document.querySelector('[data-testid=graphics-img]')?.getAttribute('src')?.startsWith('data:image/png');
      })()`)
    }
    expect(shown, 'graphics maker preview not shown')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid=graphics-panel]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-graphics')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    delete process.env['DDCC_TEST_SAVE_PATH']
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_GRAPHICS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 18 step 6d: campaign launch checklist worked out from real records. */
async function smokeTestLaunch(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const prisma = getPrisma()
  try {
    await call('auth:logout')
    await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
    expect(!(await call('campaigns:checklist', { id: 'x' })).ok, 'normal user reached the launch checklist')
    await call('auth:logout')
    await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
    expect((await call('campaigns:checklist', { id: 'nope' })).data?.ok === false, 'checklist for an unknown campaign')
    const c = (await call('campaigns:save', { name: 'Launch test' })).data?.campaign
    const st = (r: any, k: string): boolean | undefined => r?.steps?.find((s: any) => s.key === k)?.done
    const r0 = (await call('campaigns:checklist', { id: c?.id })).data
    expect(r0?.ok === true && r0.steps.length === 10 && st(r0, 'goal') === false && st(r0, 'website') === false && st(r0, 'posts') === false && st(r0, 'published') === false, `empty campaign checklist wrong: ${JSON.stringify(r0)}`)
    await call('campaigns:save', { id: c?.id, name: 'Launch test', goal: 'Launch the new menu', websiteUrl: 'https://www.launch.test' })
    const r1 = (await call('campaigns:checklist', { id: c?.id })).data
    expect(st(r1, 'goal') === true && st(r1, 'website') === false && /not in Websites/.test(r1?.steps?.find((s: any) => s.key === 'website')?.detail ?? ''), 'website step wrong before adding the website')
    const w = (await call('websites:add', { url: 'https://launch.test', name: 'Launch site', ownershipConfirmed: true })).data?.website
    await prisma.marketingCheck.create({ data: { websiteId: w.id, url: 'https://launch.test', passed: 10, warnings: 2, problems: 1, items: [] } })
    const r2 = (await call('campaigns:checklist', { id: c?.id })).data
    expect(st(r2, 'website') === true && st(r2, 'check') === false && /1 problem/.test(r2?.steps?.find((s: any) => s.key === 'check')?.detail ?? ''), 'a check with problems counted as done')
    await prisma.marketingCheck.create({ data: { websiteId: w.id, url: 'https://launch.test', passed: 12, warnings: 1, problems: 0, items: [] } })
    await call('posts:save', { text: 'Our new menu is here!', targets: [], campaignId: c?.id })
    const r3 = (await call('campaigns:checklist', { id: c?.id })).data
    expect(st(r3, 'check') === true && st(r3, 'posts') === true && st(r3, 'approved') === false && r3.done > r0.done, `checklist did not follow the real records: ${JSON.stringify(r3?.steps)}`)

    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`(() => {
        const t = document.querySelector('[data-testid=part-tabs]:not(.hidden) [data-testid=part-tab-marketing]');
        if (t && !document.querySelector('[data-testid=campaigns-panel]')) t.click();
        const card = document.querySelector('[data-testid="campaign-Launch test"]');
        if (card && !card.querySelector('[data-testid=launch-checklist]')) card.querySelector('button')?.click();
        return card?.querySelector('[data-testid=launch-check]')?.getAttribute('data-done') === '1';
      })()`)
    }
    expect(shown, 'launch checklist not shown on the campaign')
    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="campaign-Launch test"]')?.scrollIntoView()`)
    await screenshot(win, 'marketing-launch')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_LAUNCH ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** The Owner's switch "Let users install the programs DDCC needs" (enforced in the backend). Nothing is installed. */
async function smokeTestUserInstall(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const owner = { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' }
  const user = { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' }
  const blocked = async (): Promise<string[]> => {
    const out: string[] = []
    for (const [ch, req] of [['system:runtimes'], ['runtimes:fixPlan', { key: 'git' }], ['runtimes:jobs'], ['computerSetup:plan'], ['computerSetup:status'], ['runtimes:install', { key: 'git', confirmToken: 'x', acceptLicence: true }]] as const) {
      const r = await call(ch, req)
      if (r.ok || !/Only administrators/.test(r.error ?? '')) out.push(`${ch}: ${JSON.stringify(r).slice(0, 120)}`)
    }
    return out
  }
  try {
    await call('auth:logout')
    await call('auth:login', user)
    expect((await call('runtimes:installPolicy')).data?.usersMayInstall === false, 'users may install by default')
    const b0 = await blocked()
    expect(b0.length === 0, `user reached installs while the switch is off: ${b0.join(' | ')}`)
    expect(!(await call('runtimes:setInstallPolicy', { allow: true })).ok, 'a user changed the install switch')

    await call('auth:logout')
    await call('auth:login', owner)
    expect((await call('system:runtimes')).ok === true, 'owner lost access to the runtime report')
    const on = (await call('runtimes:setInstallPolicy', { allow: true })).data
    expect(on?.ok === true && on.usersMayInstall === true, `owner could not switch it on: ${JSON.stringify(on)}`)

    await call('auth:logout')
    await call('auth:login', user)
    const rep = await call('system:runtimes')
    const plan = (await call('runtimes:fixPlan', { key: 'git' })).data
    expect(rep.ok === true && Array.isArray(rep.data?.runtimes) && plan?.ok === true && (await call('computerSetup:plan')).ok === true, `user blocked although the switch is on: ${JSON.stringify(rep).slice(0, 200)}`)
    const bad = (await call('runtimes:install', { key: 'git', confirmToken: 'forged', acceptLicence: true })).data
    expect(bad?.ok === false && /confirm/.test(bad.error), 'install started without a real confirmation')

    // UI: the user's own page shows the card.
    await win.webContents.reload()
    let shown = false
    for (let i = 0; i < 240 && !shown; i++) {
      await new Promise((r) => setTimeout(r, 250))
      shown = await win.webContents.executeJavaScript(`!!document.querySelector('[data-testid=user-computer]')`)
    }
    expect(shown, 'This computer card not shown to the user')
    await screenshot(win, 'user-computer-setup')

    await call('auth:logout')
    await call('auth:login', owner)
    await call('runtimes:setInstallPolicy', { allow: false })
    await call('auth:logout')
    await call('auth:login', user)
    const b1 = await blocked()
    expect(b1.length === 0, `user still reached installs after the switch was turned off: ${b1.join(' | ')}`)
    await win.webContents.reload()
    let gone = false
    for (let i = 0; i < 120 && !gone; i++) {
      await new Promise((r) => setTimeout(r, 250))
      gone = await win.webContents.executeJavaScript(`!!document.querySelector('[data-testid=my-access], [data-testid=projects-panel], main') && !document.querySelector('[data-testid=user-computer]')`)
    }
    expect(gone, 'This computer card still shown after the switch was turned off')
    expect((await getPrisma().auditLog.count({ where: { action: 'runtimes.userInstallPolicy' } })) >= 2, 'switch changes not in the activity log')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  } finally {
    await call('auth:logout').catch(() => undefined)
  }
  console.log(`SMOKE_USERINSTALL ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 19 step 1: Mac / Linux readings, checked with real sample output from those systems (pure functions). */
async function smokeTestPortable(): Promise<string[]> {
  const failures: string[] = []
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  try {
    const { parsePs } = await import('./runner/resources')
    const { parseLsof, parseSs } = await import('./runner/app-runner')
    const { parseProcNetDev, parseNetstatIb } = await import('./resources/monitor')
    const { parseProcMounts } = await import('./resources/resource-alerts')
    const { macFromDarwin, judgeComputer } = await import('./system/computer-check')
    const { postgresPackage } = await import('./database/postgres-manager')

    const ps = [
      '    1     0  12345      0:03.12 Thu Dec 25 09:00:01 2026     /sbin/launchd',
      '  812     1 204800   1-02:03:04 Fri Dec 26 16:21:05 2026     /Applications/DDCC.app/Contents/MacOS/DDCC',
      ' 9001   812  51200     00:00:07 Fri Dec 26 17:01:00 2026     node',
      'garbage'
    ].join('\n')
    const p = parsePs(ps)
    const app = p.get(812)
    expect(p.size === 3 && app?.ppid === 1 && app.memory === 204800 * 1024 && app.cpuTime === (86400 + 2 * 3600 + 3 * 60 + 4) * 1e7 && app.name === 'DDCC' && app.created === Date.parse('Fri Dec 26 16:21:05 2026') && p.get(9001)?.cpuTime === 7e7, `ps parsing wrong: ${JSON.stringify([...p.values()])}`)

    const ls = parseLsof('p4242\nf20\nn127.0.0.1:3000\np4243\nn*:3000\nn[::1]:3000\n')
    expect(ls.pids.join() === '4242,4243' && ls.addresses.includes('127.0.0.1') && ls.addresses.includes('0.0.0.0') && ls.addresses.includes('[::1]'), `lsof parsing wrong: ${JSON.stringify(ls)}`)
    const ss = parseSs('LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=777,fd=21))\nLISTEN 0 511 *:8080 *:* users:(("x",pid=1,fd=3))\nLISTEN 0 511 [::]:3000 [::]:* users:(("node",pid=778,fd=22))\n', 3000)
    expect(ss.pids.join() === '777,778' && ss.addresses.join() === '127.0.0.1,[::]', `ss parsing wrong: ${JSON.stringify(ss)}`)

    const dev = parseProcNetDev('Inter-|   Receive |  Transmit\n face |bytes packets errs drop fifo frame compressed multicast|bytes packets\n    lo: 9999 10 0 0 0 0 0 0 9999 10 0 0 0 0 0 0\n  eth0: 1000 5 0 0 0 0 0 0 400 3 0 0 0 0 0 0\n wlan0: 500 2 0 0 0 0 0 0 100 1 0 0 0 0 0 0\n')
    expect(dev?.rx === 1500 && dev.tx === 500, `/proc/net/dev parsing wrong: ${JSON.stringify(dev)}`)
    const ib = parseNetstatIb([
      'Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll',
      'lo0        16384 <Link#1>                        100     0      9000      100     0      9000     0',
      'en0        1500  <Link#6>    a4:83:e7:11:22:33   2000     0    300000     1500     0    120000     0',
      'en0        1500  192.168.1     192.168.1.20      2000     -    300000     1500     -    120000     -',
      'utun0      1380  <Link#9>                          10     0       700       12     0       800     0'
    ].join('\n'))
    expect(ib?.rx === 300700 && ib.tx === 120800, `netstat -ib parsing wrong: ${JSON.stringify(ib)}`)

    const mounts = parseProcMounts('/dev/sda2 / ext4 rw 0 0\nproc /proc proc rw 0 0\n/dev/sdb1 /media/dhanu/USB\\040Drive exfat rw 0 0\ntmpfs /run tmpfs rw 0 0\n/dev/sda1 /boot/efi vfat rw 0 0\n')
    expect(mounts.join('|') === '/|/boot/efi|/media/dhanu/USB Drive', `mount parsing wrong: ${mounts.join('|')}`)

    expect(macFromDarwin(21) === 12 && macFromDarwin(24) === 15 && macFromDarwin(25) === 26 && macFromDarwin(19) === 0, 'macOS version mapping wrong')
    const base = { arch: 'arm64', memoryGB: 16, logicalCpus: 8, cpuModel: 'Apple M2', dataDrive: '/', freeGB: 100, winget: false, windowsBuild: 0, tools: [] }
    const mac = judgeComputer({ ...base, platform: 'darwin', macMajor: 15 })
    expect(mac.overall === 'ready' && mac.items.some((i) => i.key === 'os' && i.value === 'macOS 15') && !mac.items.some((i) => i.key === 'winget' || i.key === 'windows'), `Mac verdict wrong: ${JSON.stringify(mac)}`)
    expect(judgeComputer({ ...base, platform: 'darwin', macMajor: 11 }).overall === 'notReady', 'macOS 11 accepted')
    const lin = judgeComputer({ ...base, arch: 'x64', platform: 'linux', linuxName: 'Ubuntu 24.04 LTS', kernel: '6.8.0' })
    expect(lin.overall === 'ready' && lin.items.find((i) => i.key === 'os')?.value === 'Ubuntu 24.04 LTS, kernel 6.8.0', `Linux verdict wrong: ${JSON.stringify(lin.items[0])}`)
    const win = judgeComputer({ ...base, arch: 'x64', windowsBuild: 26200, winget: true })
    expect(win.items[0]?.key === 'windows' && win.items.some((i) => i.key === 'winget'), 'Windows verdict changed')

    expect(postgresPackage('win32', 'x64') === 'windows-x64' && postgresPackage('darwin', 'arm64') === 'darwin-arm64' && postgresPackage('darwin', 'x64') === 'darwin-x64' && postgresPackage('linux', 'x64') === 'linux-x64' && postgresPackage('linux', 'arm64') === 'linux-arm64' && postgresPackage('win32', 'arm64') === null && postgresPackage('freebsd', 'x64') === null, 'PostgreSQL package choice wrong')
  } catch (e) {
    failures.push(`threw: ${(e as Error).message}`)
  }
  console.log(`SMOKE_PORTABLE ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 4 step 4: loading project data (SQL files, Prisma migrations) with preview and approval. */
async function smokeTestProjectData(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { createHash } = await import('node:crypto')
  const pgMod = (await import('pg')).default
  const { connectionConfig } = await import('./database/postgres-manager')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-data-${process.pid}`)
  const put = (rel: string, content: string): void => {
    const f = join(base, ...rel.split('/'))
    fs.mkdirSync(join(f, '..'), { recursive: true })
    fs.writeFileSync(f, content)
  }
  const bs = '\\'
  put('shopdb/package.json', JSON.stringify({ name: 'shopdb', scripts: { dev: 'node index.js' }, dependencies: { pg: '8.0.0', '@prisma/client': '6.0.0', express: '5.0.0' } }))
  put('shopdb/prisma/schema.prisma', 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n')
  const m1 = 'CREATE TABLE "Customer" (id SERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE);\n'
  put('shopdb/prisma/migrations/20240101000000_init/migration.sql', m1)
  put('shopdb/prisma/migrations/20240102000000_orders/migration.sql', '-- orders\nCREATE TABLE "Order" (id SERIAL PRIMARY KEY, "customerId" INT NOT NULL REFERENCES "Customer"(id), total NUMERIC(10,2));\n')
  const dump = [
    '--', '-- PostgreSQL database dump', '--', `${bs}restrict k3y`, 'SET statement_timeout = 0;', "SET client_encoding = 'UTF8';", "SELECT pg_catalog.set_config('search_path', '', false);",
    "CREATE FUNCTION public.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.note := coalesce(NEW.note, 'a;b'); RETURN NEW; END; $$;",
    'CREATE TABLE public.items (id integer NOT NULL, name text, note text, "semi;col" text);',
    'ALTER TABLE public.items OWNER TO someone_else;',
    'COPY public.items (id, name, note, "semi;col") FROM stdin;',
    `1\tApple\t${bs}N\tx`, `2\tTab${bs}there\tline${bs}nbreak\t${bs}N`, `3\tO'Brien\tquote\t;`, `${bs}.`,
    "INSERT INTO public.items VALUES (4, E'it\\'s', 'four', NULL);",
    'GRANT ALL ON TABLE public.items TO PUBLIC;', `${bs}unrestrict k3y`, ''
  ].join('\n')
  put('shopdb/db/dump.sql', dump)
  put('shopdb/db/broken.sql', 'CREATE TABLE public.halfway (id int);\nINSERT INTO public.nowhere VALUES (1);\n')
  put('shopdb/db/evil.sql', `CREATE TABLE public.x (id int);\n${bs}! calc.exe\nCOPY public.x FROM PROGRAM 'whoami';\nCREATE ROLE sneaky;\n`)
  put('shopdb/db/mysql.sql', 'CREATE TABLE `users` (id int) ENGINE=InnoDB;\n')
  put('shopdb/seeds/seed.js', 'console.log(1)\n')
  put('outside.sql', 'CREATE TABLE public.outside (id int);\n')
  const root = join(base, 'shopdb')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Data Shop', createDatabase: true })).data
  expect(added?.ok && !!added.database, `project or database not created: ${JSON.stringify(added)}`)
  const projectId = added?.id as string
  const dbName = added?.database as string
  const v = (await call('projects:dataSources', { projectId })).data
  const src = (label: string): any => v?.sources?.find((x: any) => x.label === label)
  const prismaSrc = v?.sources?.find((x: any) => x.kind === 'prisma')
  expect(src('db/dump.sql')?.loadable && src('seeds/seed.js')?.loadable === false && /seed script/.test(src('seeds/seed.js').reason) && /\(2\)/.test(prismaSrc?.label ?? '') && v.databases.length === 1 && v.canLoad,
    `sources wrong: ${JSON.stringify(v)}`)
  const databaseId = v?.databases?.[0]?.id as string
  const preview = async (sourceId: string): Promise<any> => (await call('projects:dataPreview', { projectId, sourceId, databaseId })).data
  const load = async (sourceId: string, sha256: string, confirm = true): Promise<any> => (await call('projects:dataLoad', { projectId, sourceId, databaseId, sha256, confirm })).data

  // Who may do what.
  await call('auth:logout')
  expect(!(await call('projects:dataSources', { projectId })).ok && !(await call('projects:dataLoad', { projectId })).ok, 'data open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect((await call('projects:dataSources', { projectId })).data === null && (await call('projects:dataPreview', { projectId, sourceId: 'file:db/dump.sql', databaseId })).data?.ok === false && !(await call('projects:dataLoad', { projectId, sourceId: 'file:db/dump.sql', databaseId, sha256: 'x', confirm: true })).ok,
    "a user reached another person's project data")
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  expect((await call('projects:dataPreview', { projectId, sourceId: 'file:../outside.sql', databaseId })).data?.ok === false && (await call('projects:dataPreview', { projectId, sourceId: 'file:C:/Windows/win.ini', databaseId })).data?.ok === false, 'a file outside the project was accepted')

  // Prisma migrations: applied in order and recorded as Prisma does; a second run has nothing to do.
  const pm = await preview(prismaSrc?.id)
  expect(pm?.ok && pm.canLoad && pm.migrations.map((m: any) => m.state).join() === 'pending,pending' && pm.database.tables === 0, `migration preview wrong: ${JSON.stringify(pm)}`)
  const pl = await load(prismaSrc?.id, pm?.sha256)
  expect(pl?.ok && pl.migrations === 2, `migrations not applied: ${JSON.stringify(pl)}`)
  const pm2 = await preview(prismaSrc?.id)
  expect(pm2?.ok && !pm2.canLoad && pm2.migrations.every((m: any) => m.state === 'applied') && pm2.warnings.some((w: string) => /already applied/.test(w)), `applied migrations not recognised: ${JSON.stringify(pm2)}`)
  const admin = new pgMod.Client({ ...connectionConfig(dbName) })
  await admin.connect()
  const q = async (sql: string): Promise<any[]> => (await admin.query(sql)).rows
  const recorded = await q('SELECT migration_name, checksum FROM public._prisma_migrations ORDER BY migration_name')
  expect(recorded.length === 2 && recorded[0].checksum === createHash('sha256').update(m1).digest('hex') && recorded[1].migration_name === '20240102000000_orders', `migration records wrong: ${JSON.stringify(recorded)}`)

  // A pg_dump-style file: preview, then load only with the box ticked and the same file.
  const dp = await preview('file:db/dump.sql')
  const items = dp?.tables?.find((t: any) => t.name === 'public.items')
  expect(dp?.ok && dp.canLoad && dp.counts.copy === 1 && dp.counts.skip === 4 && items?.actions.join() === 'created,rows added' && items.rows === 4 && dp.skipped.some((x: any) => /ownership/.test(x.why)) && dp.blocked.length === 0 && dp.database.tables === 2 &&
    dp.warnings.some((w: string) => /already has 2 table/.test(w)), `dump preview wrong: ${JSON.stringify(dp)}`)
  expect((await load('file:db/dump.sql', dp?.sha256, false))?.ok === false, 'loaded without confirmation')
  expect(/changed after the preview/.test((await load('file:db/dump.sql', 'f'.repeat(64)))?.error ?? ''), 'a different file version was loaded')
  const dl = await load('file:db/dump.sql', dp?.sha256)
  const rows = await q('SELECT id, name, note, "semi;col" AS s FROM public.items ORDER BY id')
  const owner = (await q("SELECT tableowner FROM pg_tables WHERE tablename = 'items'"))[0]?.tableowner
  expect(dl?.ok && dl.rows === 4 && dl.skipped === 4 && rows.length === 4 && rows[1].name === 'Tab\there' && rows[1].note === 'line\nbreak' && rows[1].s === null && rows[2].name === "O'Brien" && rows[3].name === "it's" && rows[0].note === null && owner !== 'someone_else' && owner !== 'postgres',
    `dump not loaded right: ${JSON.stringify(dl)} ${JSON.stringify(rows)} owner=${owner}`)

  // A failing file changes nothing; blocked and MySQL files cannot be loaded at all.
  const bp = await preview('file:db/broken.sql')
  const bl = await load('file:db/broken.sql', bp?.sha256)
  expect(bl?.ok === false && bl.line === 2 && /Nothing was changed/.test(bl.error) && (await q("SELECT to_regclass('public.halfway')::text AS t"))[0].t === null, `failed load left changes: ${JSON.stringify(bl)}`)
  const ep = await preview('file:db/evil.sql')
  expect(ep?.ok && !ep.canLoad && ep.blocked.length === 3 && ep.blocked.some((b: any) => /psql command/.test(b.why)) && /not allowed/.test((await load('file:db/evil.sql', ep.sha256))?.error ?? '') && (await q("SELECT to_regclass('public.x')::text AS t"))[0].t === null,
    `blocked file wrong: ${JSON.stringify(ep)}`)
  const mp = await preview('file:db/mysql.sql')
  expect(mp?.ok && !mp.canLoad && mp.warnings.some((w: string) => /MySQL/.test(w)), `MySQL dump not recognised: ${JSON.stringify(mp)}`)
  // Changed after the preview.
  const before = await preview('file:db/broken.sql')
  put('shopdb/db/broken.sql', 'CREATE TABLE public.halfway (id int);\n')
  expect(/changed after the preview/.test((await load('file:db/broken.sql', before?.sha256))?.error ?? ''), 'file changed after preview was loaded')
  await admin.end()
  expect((await prisma.auditLog.count({ where: { action: 'project.dataLoaded', targetId: projectId } })) === 2 && (await prisma.auditLog.count({ where: { action: 'project.dataLoadFailed', targetId: projectId } })) === 1, 'loads not audit-logged')
  const hist = (await call('projects:dataSources', { projectId })).data?.history
  expect(hist?.length === 3 && hist[0].ok === false && /line 2/.test(hist[0].summary), `history wrong: ${JSON.stringify(hist)}`)

  // UI: the Data section in the project's Details window.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.preview; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-data-shop]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const sec = document.querySelector('[data-testid=data-section]');
      if (!sec) return null;
      const radio = [...sec.querySelectorAll('[data-testid=data-sources] li')].find(li => li.textContent.includes('db/dump.sql'))?.querySelector('input');
      if (radio && !radio.checked) { radio.click(); return { step: 'chose' }; }
      const res = sec.querySelector('[data-testid=data-preview-result]');
      if (!res) { const b = sec.querySelector('[data-testid=data-preview]'); if (b && !b.disabled) b.click(); return { step: 'preview' }; }
      return { preview: true, text: res.textContent, history: sec.querySelectorAll('[data-testid=data-history] li').length, confirm: !!sec.querySelector('[data-testid=data-confirm]'), sources: sec.querySelectorAll('[data-testid=data-sources] li').length };
    })()`)
  }
  expect(ui?.preview && /public\.items/.test(ui.text) && ui.history === 3 && ui.confirm && ui.sources >= 6, `data UI wrong: ${JSON.stringify(ui).slice(0, 400)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=data-section]')?.scrollIntoView()`)
  await screenshot(win, 'project-data')
  await call('auth:logout')
  console.log(`SMOKE_DATA ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 4 step 3: project details page – edit apps, read again, approve exactly which scripts may run. */
async function smokeTestProjectDetails(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-details-${process.pid}`)
  const put = (rel: string, content: string): void => {
    const f = join(base, ...rel.split('/'))
    fs.mkdirSync(join(f, '..'), { recursive: true })
    fs.writeFileSync(f, content)
  }
  const json = (o: unknown): string => JSON.stringify(o, null, 2)
  put('tasks/web/package.json', json({ name: 'tasks-web', scripts: { dev: 'vite --port 5180', build: 'vite build' }, dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }))
  put('tasks/api/package.json', json({ name: 'tasks-api', scripts: { dev: 'node --watch server.js', start: 'node server.js', postinstall: 'node setup.js' }, dependencies: { express: '5.0.0' } }))
  const root = join(base, 'tasks')

  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const added = (await call('projects:add', { path: root, name: 'Tasks App' })).data
  expect(added?.ok && added.apps === 2, `project not added: ${JSON.stringify(added)}`)
  const id = added?.id as string
  const detail = async (): Promise<any> => (await call('projects:detail', { id })).data
  let d = await detail()
  const app = (n: string): any => d?.apps?.find((a: any) => a.name === n)
  const api = app('tasks-api')
  const web = app('tasks-web')
  expect(!!api && !!web && api.scripts.map((x: any) => x.name).join() === 'dev,start,postinstall' && api.installScripts[0]?.name === 'postinstall' && !api.commandsApproved && d.canApprove && d.project.name === 'Tasks App',
    `detail wrong: ${JSON.stringify(d?.apps?.map((a: any) => [a.name, a.scripts.map((x: any) => x.name)]))}`)

  // Who may see and change it.
  await call('auth:logout')
  expect(!(await call('projects:detail', { id })).ok && !(await call('projects:rescan', { id })).ok, 'details open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect((await call('projects:detail', { id })).data === null && (await call('projects:updateApp', { id: api.id, name: 'x', role: 'API', port: null, startOrder: 0, startScript: null, buildScript: null, ownsMigrations: false, needs: [] })).data?.ok === false &&
    (await call('projects:update', { id, name: 'Hacked', description: '' })).data?.ok === false && (await call('projects:rescan', { id })).data?.ok === false && !(await call('projects:approveCommands', { id: api.id, approve: true })).ok,
    "a user reached another person's project")
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Project name and description.
  expect((await call('projects:update', { id, name: 'T', description: '' })).data?.ok === false, 'one-letter name accepted')
  expect((await call('projects:update', { id, name: 'Task Board', description: 'Team tasks' })).data?.ok && (await detail()).project.name === 'Task Board' && (await prisma.auditLog.count({ where: { action: 'project.updated', targetId: id } })) === 1, 'rename failed')

  // Apps: only the app's own scripts; checked ports, names, needs.
  const edit = (a: any, change: Record<string, unknown>): Promise<any> =>
    call('projects:updateApp', { id: a.id, name: a.name, role: a.role, port: a.port, startOrder: a.startOrder, startScript: a.startScript, buildScript: a.buildScript, ownsMigrations: a.ownsMigrations, needs: a.needsIds, ...change }).then((r) => r.data)
  const refused: Array<[Record<string, unknown>, RegExp, string]> = [
    [{ startScript: 'rm -rf /' }, /own scripts/, 'typed command'],
    [{ buildScript: 'build' }, /own scripts/, 'script of another app'],
    [{ port: 70000 }, /1 to 65535/, 'port too high'],
    [{ name: '' }, /1–80/, 'empty name'],
    [{ name: 'tasks-web' }, /already has that name/, 'duplicate name'],
    [{ role: 'ROOT' }, /kind of app/, 'unknown kind'],
    [{ needs: [api.id] }, /other apps/, 'needs itself'],
    [{ startOrder: -1 }, /0 to 99/, 'negative order']
  ]
  for (const [change, why, what] of refused) {
    const r = await edit(api, change)
    expect(r?.ok === false && why.test(r.error), `accepted or wrong message (${what}): ${JSON.stringify(r)}`)
  }
  const saved = await edit(api, { name: 'Tasks API', role: 'BACKEND', port: 4100, startOrder: 0, startScript: 'start', buildScript: null, ownsMigrations: true })
  d = await detail()
  const api2 = app('Tasks API')
  expect(saved?.ok && api2?.startCommand === 'npm run start' && api2.port === 4100 && api2.role === 'BACKEND' && api2.ownsMigrations, `app edit failed: ${JSON.stringify(saved)} ${JSON.stringify(api2)}`)
  expect((await edit(web, { port: 4100 }))?.error === 'Port 4100 is already used by Tasks API.', 'port clash inside the project accepted')
  expect((await edit(web, { needs: [api2.id], ownsMigrations: true, startOrder: 1 }))?.ok, 'needs not saved')
  d = await detail()
  expect(app('tasks-web')?.needs.join() === 'Tasks API' && app('tasks-web').ownsMigrations && !app('Tasks API').ownsMigrations, 'needs or migrations owner wrong')
  const cycle = await edit(app('Tasks API'), { needs: [web.id] })
  expect(cycle?.ok === false && /each other/.test(cycle.error), `cycle accepted: ${JSON.stringify(cycle)}`)

  // Approval: administrators only, exactly these scripts; any change withdraws it.
  expect((await call('projects:approveCommands', { id: api2.id, approve: true })).data?.ok, 'approve failed')
  let row = await prisma.appUnit.findUniqueOrThrow({ where: { id: api2.id } })
  const snap = row.approvedCommands as any
  d = await detail()
  expect(row.commandsApproved && snap?.start === 'npm run start' && snap.startText === 'node server.js' && snap.install.join() === 'postinstall: node setup.js' && app('Tasks API').approvedBy === 'Test Owner' &&
    (await prisma.auditLog.count({ where: { action: 'project.commandsApproved', targetId: api2.id } })) === 1, `approval not recorded: ${JSON.stringify(snap)}`)
  // Unchanged re-read keeps the approval; a changed script text withdraws it.
  const r1 = (await call('projects:rescan', { id })).data
  expect(r1?.ok && r1.changes.length === 0 && (await prisma.appUnit.findUniqueOrThrow({ where: { id: api2.id } })).commandsApproved, `unchanged re-read changed something: ${JSON.stringify(r1)}`)
  put('tasks/api/package.json', json({ name: 'tasks-api', scripts: { dev: 'node --watch server.js', start: 'node server.js && curl example.com', postinstall: 'node setup.js' }, dependencies: { express: '5.0.0' } }))
  const r2 = (await call('projects:rescan', { id })).data
  row = await prisma.appUnit.findUniqueOrThrow({ where: { id: api2.id } })
  expect(r2?.ok && r2.changes.some((c: string) => /Tasks API: its scripts changed since they were approved/.test(c)) && !row.commandsApproved && row.startCommand === 'npm run start', `changed script kept its approval: ${JSON.stringify(r2)}`)
  // Approve again, then pick another script: withdrawn too.
  await call('projects:approveCommands', { id: api2.id, approve: true })
  d = await detail()
  expect((await edit(app('Tasks API'), { startScript: 'dev' }))?.ok && !(await prisma.appUnit.findUniqueOrThrow({ where: { id: api2.id } })).commandsApproved, 'changed command kept its approval')
  await call('projects:approveCommands', { id: api2.id, approve: true })
  expect((await call('projects:approveCommands', { id: api2.id, approve: false })).data?.ok && !(await prisma.appUnit.findUniqueOrThrow({ where: { id: api2.id } })).commandsApproved && (await prisma.auditLog.count({ where: { action: 'project.commandsRevoked', targetId: api2.id } })) === 1, 'withdraw failed')

  // Re-read: a new app is added (not approved), a vanished one is kept and reported, a vanished script is cleared.
  put('tasks/admin/package.json', json({ name: 'tasks-admin', scripts: { dev: 'next dev -p 3005' }, dependencies: { next: '15.0.0', react: '19.0.0' } }))
  fs.rmSync(join(root, 'web'), { recursive: true, force: true })
  put('tasks/api/package.json', json({ name: 'tasks-api', scripts: { start: 'node server.js' }, dependencies: { express: '5.0.0' } }))
  const r3 = (await call('projects:rescan', { id })).data
  d = await detail()
  expect(r3?.ok && r3.changes.some((c: string) => /New app found: tasks-admin/.test(c)) && r3.changes.some((c: string) => /tasks-web: not found/.test(c)) && r3.changes.some((c: string) => /start script "dev" is gone/.test(c)) &&
    d.apps.length === 3 && !app('tasks-admin').commandsApproved && app('Tasks API').startCommand === null && app('tasks-web')?.folderFound === false && app('Tasks API').installScripts.length === 0,
    `re-read wrong: ${JSON.stringify(r3)}`)
  expect((await call('projects:approveCommands', { id: api2.id, approve: true })).data?.error === 'Choose a start or build script first.', 'approved with no command')
  expect((await prisma.auditLog.count({ where: { action: 'project.rescanned', targetId: id } })) === 3, 're-reads not audit-logged')

  // UI: Details window from the project card.
  await win.webContents.reload()
  let ui: any = null
  for (let i = 0; i < 360 && !ui?.apps; i++) {
    await new Promise((r) => setTimeout(r, 250))
    ui = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const card = document.querySelector('[data-testid=project-row-tasks-app]');
      if (card && !document.querySelector('[data-testid=project-details]')) card.querySelector('[data-testid=project-open]')?.click();
      const dlg = document.querySelector('[data-testid=project-details]');
      const apps = dlg ? dlg.querySelectorAll('[data-testid^=detail-app-]').length : 0;
      return apps ? { apps, text: dlg.textContent, notApproved: dlg.querySelectorAll('[data-testid=app-not-approved]').length, approve: dlg.querySelectorAll('[data-testid=app-approve]').length, name: dlg.querySelector('[data-testid=detail-project-name]').value } : null;
    })()`)
  }
  expect(ui?.apps === 3 && ui.notApproved === 3 && ui.approve >= 1 && ui.name === 'Task Board' && /Folder not found/.test(ui.text) && /runs: next dev -p 3005/.test(ui.text), `details UI wrong: ${JSON.stringify(ui).slice(0, 400)}`)
  await screenshot(win, 'project-details')
  const clicked = await win.webContents.executeJavaScript(`(() => {
    const b = document.querySelector('[data-testid=project-details] [data-testid=app-approve]:not([disabled])');
    if (!b) return false;
    b.click();
    return true;
  })()`)
  let approvedShown = false
  for (let i = 0; clicked && i < 40 && !approvedShown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    approvedShown = await win.webContents.executeJavaScript(`!!document.querySelector('[data-testid=project-details] [data-testid=app-approved]')`)
  }
  expect(approvedShown && (await prisma.appUnit.count({ where: { projectId: id, commandsApproved: true } })) === 1, 'approve button did not work')
  await call('auth:logout')
  rmTemp(fs, base)
  console.log(`SMOKE_DETAILS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 7 steps 3–5: sync (this computer as main and as member, with stand-in computers), conflicts, removal, device limit. */
async function smokeTestSync(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const { randomUUID } = await import('node:crypto')
  const P = await import('./computers/pair-protocol')
  const S = await import('./computers/sync-protocol')
  const sync = await import('./computers/sync')
  const { thisComputer, thisComputerKey } = await import('./computers/identity')
  const prisma = (await import('./database/client')).getPrisma()
  const me = thisComputer()
  const myKey = thisComputerKey()
  const view = async (): Promise<any> => (await call('computers:list')).data
  await call('auth:logout')
  expect(!(await call('computers:syncNow')).ok && !(await call('computers:remove', { id: 'x', confirm: true })).ok, 'sync actions open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('computers:syncPause', { paused: true })).ok && !(await call('computers:resolveConflict', { id: 'x', use: 'kept' })).ok, 'normal user reached sync actions')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Change numbers come from the database: every change gets a new one; permissions count as a user change.
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const exp = await prisma.user.findUniqueOrThrow({ where: { username: 'expiring' } })
  await prisma.userPermission.deleteMany({ where: { userId: exp.id, module: 'websites' } })
  const v0 = (await prisma.user.findUniqueOrThrow({ where: { id: exp.id } })).syncVersion
  await prisma.userPermission.create({ data: { userId: exp.id, module: 'websites', allowed: true } })
  const v1 = await prisma.user.findUniqueOrThrow({ where: { id: exp.id } })
  expect(v1.syncVersion > v0 && owner.syncVersion > 0n, `change numbers not set: ${v0} → ${v1.syncVersion}`)
  await prisma.userPermission.deleteMany({ where: { userId: exp.id, module: 'websites' } })

  // ── A: this computer is the main one; a stand-in member syncs with it. ──
  await call('computers:setMain', { id: me.id })
  const member = { id: randomUUID(), key: P.newIdentityKey() }
  await prisma.computer.create({ data: { id: member.id, machineId: member.id, name: 'Laptop', status: 'APPROVED', publicKey: member.key.publicKey, certFingerprint: P.fingerprintOf(member.key.publicKey), lastAddress: '127.0.0.1' } })
  const desk = { id: randomUUID(), key: P.newIdentityKey() }
  await prisma.computer.create({ data: { id: desk.id, machineId: desk.id, name: 'Desk PC', status: 'APPROVED', publicKey: desk.key.publicKey, certFingerprint: P.fingerprintOf(desk.key.publicKey), lastAddress: '127.0.0.1' } })
  sync.setSyncTestHooks({ ports: [0], intervalMs: 600000, firstRunMs: 600000 })
  await sync.refreshSync()
  const port = sync.syncServerPort()
  expect(!!port && (await view()).sync.role === 'main' && (await view()).sync.listening, `main listener not running: ${port}`)
  const base = `http://127.0.0.1:${port}`
  const k = (await (await fetch(`${base}/ddcc/sync/key`)).json()) as any
  expect(k.id === me.id && P.verifyText(myKey.publicKey, S.exchangeKeyText(me.id, k.x25519), k.sig), 'exchange key not signed')
  const raw: string[] = []
  const send = async (op: 'push' | 'pull', data: unknown, who = member, mutate?: (e: any) => void): Promise<{ status: number; data: any; env: any }> => {
    const { envelope, key } = S.sealRequest(op, { id: who.id, signingKey: who.key.privateKey }, { id: me.id, exchangeKey: k.x25519 }, data)
    mutate?.(envelope)
    const r = await fetch(`${base}/ddcc/sync/${op}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) })
    const text = await r.text()
    raw.push(text)
    const body = JSON.parse(text)
    return { status: r.status, data: r.status === 200 ? S.openReply(op, key, { id: me.id, signingKey: myKey.publicKey }, who.id, envelope.nonce, body) : body, env: envelope }
  }
  const pulled = await send('pull', { cursor: '0' })
  const ownerRow = pulled.data?.rows?.find((r: any) => r.table === 'User' && r.data.username === 'owner')
  expect(pulled.status === 200 && !!ownerRow && ownerRow.data.passwordHash === owner.passwordHash && pulled.data.rows.some((r: any) => r.table === 'Plan') && !raw.at(-1)!.includes('owner') && !raw.at(-1)!.includes(owner.passwordHash),
    `pull wrong or not encrypted: ${pulled.status} ${JSON.stringify(pulled.data)?.slice(0, 200)}`)
  let cursor = pulled.data.next
  for (let i = 0; i < 20 && pulled.data?.more; i++) cursor = (await send('pull', { cursor })).data.next
  const served = (await prisma.computer.findUniqueOrThrow({ where: { id: member.id } })).syncServedCursor
  expect(String(served) === String(cursor), 'served cursor not recorded')

  const t = (min: number): string => new Date(Date.now() + min * 60000).toISOString()
  const newUser = { id: `sync${randomUUID().slice(0, 8)}`, fullName: 'Synced Person', email: 'synced@ddcc.test', username: 'synced', passwordHash: owner.passwordHash, role: 'USER', accessType: 'FREE', status: 'ACTIVE', planId: null, accessStartsAt: null, accessExpiresAt: null, mustChangePassword: false, lastLoginAt: null, createdAt: t(-5), updatedAt: t(-5), permissions: [{ module: 'projects', allowed: true }] }
  const p1 = await send('push', { rows: [{ table: 'User', seq: '1', data: newUser }], deletes: [] })
  const su = await prisma.user.findUnique({ where: { id: newUser.id }, include: { permissions: true } })
  expect(p1.data?.applied === 1 && su?.username === 'synced' && su.permissions.length === 1 && su.permissions[0]!.module === 'projects' && su.updatedAt.toISOString() === newUser.updatedAt, `push not applied: ${JSON.stringify(p1.data)}`)
  expect((await send('push', { rows: [{ table: 'User', seq: '1', data: newUser }], deletes: [] })).data?.skipped === 1, 'same change applied twice')

  // Both changed before syncing: the newer one wins, the other is kept as a conflict.
  await prisma.user.update({ where: { id: newUser.id }, data: { fullName: 'Changed On Main' } })
  const older = await send('push', { rows: [{ table: 'User', seq: '2', data: { ...newUser, fullName: 'Older Laptop Edit', updatedAt: t(-2) } }], deletes: [] })
  expect(older.data?.conflicts === 1 && (await prisma.user.findUniqueOrThrow({ where: { id: newUser.id } })).fullName === 'Changed On Main', 'older change not kept out')
  const newer = await send('push', { rows: [{ table: 'User', seq: '3', data: { ...newUser, fullName: 'Newer Laptop Edit', updatedAt: t(1) } }], deletes: [] })
  expect(newer.data?.applied === 1 && newer.data.conflicts === 1 && (await prisma.user.findUniqueOrThrow({ where: { id: newUser.id } })).fullName === 'Newer Laptop Edit', 'newer change not applied')
  const clash = await send('push', { rows: [{ table: 'User', seq: '4', data: { ...newUser, id: `sync${randomUUID().slice(0, 8)}`, username: 'owner', email: 'other@ddcc.test' } }], deletes: [] })
  expect(clash.data?.conflicts === 1 && (await prisma.syncConflict.count({ where: { kind: 'rejected' } })) === 1, 'duplicate user name not refused')
  const conflicts = (await view()).sync.conflicts
  expect(conflicts.length === 3 && conflicts.some((c: any) => /made here\) was kept/.test(c.message)) && conflicts.some((c: any) => /from Laptop\) was kept/.test(c.message)), `conflicts wrong: ${JSON.stringify(conflicts.map((c: any) => c.message))}`)
  const lost = conflicts.find((c: any) => /from Laptop\) was kept/.test(c.message))
  expect((await call('computers:resolveConflict', { id: lost.id, use: 'other' })).data?.ok && (await prisma.user.findUniqueOrThrow({ where: { id: newUser.id } })).fullName === 'Changed On Main', 'other version not restored')
  const rejected = conflicts.find((c: any) => c.kind === 'rejected')
  expect(!(await call('computers:resolveConflict', { id: rejected.id, use: 'other' })).data?.ok && (await call('computers:resolveConflict', { id: rejected.id, use: 'kept' })).data?.ok, 'rejected conflict handling wrong')

  // Deletions travel too (and leave a tombstone here for the other members).
  const del = await send('push', { rows: [], deletes: [{ table: 'User', seq: '5', recordId: newUser.id }] })
  expect(del.data?.applied === 1 && !(await prisma.user.findUnique({ where: { id: newUser.id } })) && (await prisma.syncTombstone.count({ where: { recordId: newUser.id } })) === 1, 'deletion not applied')

  // Refused: unpaired, tampered, replayed, removed.
  const stranger = { id: randomUUID(), key: P.newIdentityKey() }
  expect((await send('pull', { cursor: '0' }, stranger)).status === 403, 'unpaired computer served')
  expect((await send('pull', { cursor: '0' }, member, (e) => (e.ct = Buffer.from('x'.repeat(40)).toString('base64')))).status === 403, 'tampered request served')
  const once = await send('pull', { cursor: '0' })
  const replay = await fetch(`${base}/ddcc/sync/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(once.env) })
  expect(replay.status === 403, 'replayed request served')
  expect(!(await call('computers:remove', { id: member.id })).data?.ok && (await call('computers:remove', { id: member.id, confirm: true })).data?.ok, 'remove failed')
  const gone = await send('pull', { cursor: '0' })
  expect(gone.status === 403 && /removed/.test(gone.data.error) && (await view()).sync.listening === true && (await view()).sync.reason.includes('1 other'), `removed computer still served: ${JSON.stringify(gone.data)}`)

  // ── B: this computer is a member; a stand-in main computer. ──
  const main = { id: randomUUID(), key: P.newIdentityKey(), x: S.newExchangeKey(), pushed: [] as any[], up: true }
  const plan = { id: `plan${randomUUID().slice(0, 8)}`, name: 'Synced Plan', tier: 'CUSTOM', description: null, price: '1500.00', currency: 'LKR', billingPeriod: 'MONTHLY', modules: ['projects'], maxProjects: 3, maxStorageMb: null, maxDevices: 2, maxBuildsPerMonth: null, isActive: true, createdAt: t(-10), updatedAt: t(-10) }
  const site = { id: `site${randomUUID().slice(0, 8)}`, name: 'Synced Site', url: 'https://synced.ddcc.test', domain: 'synced.ddcc.test', environment: 'PRODUCTION', mode: 'MONITOR', hosting: 'Vercel', notes: null, ownershipConfirmedAt: t(-10), ownershipConfirmedById: null, createdById: null, archivedAt: null, createdAt: t(-10), updatedAt: t(-10), hostingConnectionId: 'should-not-be-used', projectId: 'nope' }
  const fakeMain = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const out = (code: number, b: unknown): void => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(b))
      }
      if (req.url === '/ddcc/sync/key') return out(200, { id: main.id, x25519: main.x.publicKey, sig: P.signText(main.key.privateKey, S.exchangeKeyText(main.id, main.x.publicKey)) })
      const op = req.url === '/ddcc/sync/push' ? 'push' : 'pull'
      const env = JSON.parse(body)
      const opened = S.openRequest(op, env, { id: main.id, exchangePrivate: main.x.privateKey }, myKey.publicKey)
      if (!opened) return out(403, { error: 'bad' })
      const d = opened.data as any
      let reply: unknown
      if (op === 'push') {
        main.pushed.push(...d.rows, ...d.deletes)
        reply = { applied: d.rows.length, skipped: 0, conflicts: 0 }
      } else reply = BigInt(d.cursor) >= 100n ? { rows: [], deletes: [], next: d.cursor, more: false } : { rows: [{ table: 'Website', seq: '90', data: site }, { table: 'Plan', seq: '91', data: plan }], deletes: [], next: '100', more: false }
      out(200, S.sealReply(op, opened.key, { id: main.id, signingKey: main.key.privateKey }, me.id, env.nonce, reply))
    })
  })
  await new Promise<void>((done) => fakeMain.listen(0, '127.0.0.1', () => done()))
  const fakePort = (fakeMain.address() as { port: number }).port
  await prisma.computer.create({ data: { id: main.id, machineId: main.id, name: 'Main PC', status: 'APPROVED', isCentral: true, publicKey: main.key.publicKey, certFingerprint: P.fingerprintOf(main.key.publicKey), lastAddress: `127.0.0.1:54340` } })
  await prisma.computer.update({ where: { id: me.id }, data: { isCentral: false } })
  sync.setSyncTestHooks({ ports: [fakePort], intervalMs: 600000 })
  await sync.refreshSync()
  const s1 = (await call('computers:syncNow')).data
  const gotPlan = await prisma.plan.findUnique({ where: { id: plan.id } })
  const gotSite = await prisma.website.findUnique({ where: { id: site.id } })
  expect(s1?.ok && s1.received === 2 && s1.sent > 0 && gotPlan?.name === 'Synced Plan' && String(gotPlan.price) === '1500' && gotPlan.maxDevices === 2 && gotSite?.url === site.url && gotSite.hostingConnectionId === null && gotSite.projectId === null,
    `member sync wrong: ${JSON.stringify(s1)} ${JSON.stringify(gotSite, (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`)
  expect(main.pushed.some((r: any) => r.table === 'User' && r.data?.username === 'owner' && r.data.passwordHash === owner.passwordHash) && main.pushed.some((r: any) => r.recordId === newUser.id), 'local changes not sent to the main computer')
  const sent1 = main.pushed.length
  const s2 = (await call('computers:syncNow')).data
  expect(s2?.ok && s2.received === 0 && main.pushed.length - sent1 <= 3, `second sync not incremental: ${JSON.stringify(s2)} +${main.pushed.length - sent1}`)
  const v = await view()
  expect(v.sync.role === 'member' && /Main PC/.test(v.sync.reason) && !!v.sync.lastSyncAt && v.sync.history.some((h: any) => h.side === 'member' && h.ok && h.received === 2), `member view wrong: ${JSON.stringify(v.sync).slice(0, 300)}`)
  await new Promise<void>((done) => { fakeMain.closeAllConnections(); fakeMain.close(() => done()) })
  const s3 = (await call('computers:syncNow')).data
  expect(!s3?.ok && /did not answer/.test(s3.error) && /did not answer/.test((await view()).sync.lastError ?? ''), `offline main not reported: ${JSON.stringify(s3)}`)
  expect((await call('computers:syncPause', { paused: true })).data?.ok && /paused/.test((await call('computers:syncNow')).data?.error) && (await view()).sync.paused, 'pause not working')
  await call('computers:syncPause', { paused: false })

  // UI: the Sync section on the Computers tab.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !shown?.state; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Computers');
      if (tab && !document.querySelector('[data-testid=computers-panel]')) tab.click();
      const s = document.querySelector('[data-testid=sync-section]');
      return s ? { state: document.querySelector('[data-testid=sync-state]')?.textContent, text: s.textContent, now: !!document.querySelector('[data-testid=sync-now]'), history: document.querySelectorAll('[data-testid=sync-history] tbody tr').length, conflicts: document.querySelectorAll('[data-testid=sync-conflict]').length } : null;
    })()`)
  }
  expect(shown?.now && /Main PC/.test(shown.text) && shown.history >= 2 && shown.conflicts === 1 && /did not answer/.test(shown.text), `sync UI wrong: ${JSON.stringify(shown).slice(0, 300)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=sync-section]')?.scrollIntoView()`)
  await screenshot(win, 'computers-sync')

  // Device limit at sign-in, counted with devices that came from other computers.
  const { hashPassword } = await import('./auth/password')
  const devUser = await prisma.user.create({ data: { fullName: 'Device Test', email: 'devices@ddcc.test', username: 'devices', passwordHash: await hashPassword('D3vice-Passw0rd!'), role: 'USER', status: 'ACTIVE', accessType: 'PAID', planId: plan.id, accessStartsAt: new Date(), accessExpiresAt: new Date(Date.now() + 30 * 86400000) } })
  await prisma.userDevice.createMany({ data: [{ userId: devUser.id, name: 'Laptop', fingerprint: 'a'.repeat(64) }, { userId: devUser.id, name: 'Home PC', fingerprint: 'b'.repeat(64) }] })
  await call('auth:logout')
  const refused = await call('auth:login', { mode: 'user', login: 'devices', password: 'D3vice-Passw0rd!' })
  expect(refused.data?.ok === false && /2 device\(s\) and is already used on 2/.test(refused.data.error), `device limit not applied: ${JSON.stringify(refused)}`)
  await prisma.userDevice.updateMany({ where: { userId: devUser.id, name: 'Home PC' }, data: { revokedAt: new Date() } })
  const allowed = await call('auth:login', { mode: 'user', login: 'devices', password: 'D3vice-Passw0rd!' })
  expect(allowed.data?.ok === true && (await prisma.auditLog.count({ where: { action: 'auth.deviceLimit', actorId: devUser.id } })) === 1, `sign-in after freeing a device failed: ${JSON.stringify(allowed)}`)
  await call('auth:logout')

  // Clean up.
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  await prisma.website.deleteMany({ where: { id: site.id } })
  await prisma.computer.updateMany({ where: { id: { in: [member.id, main.id, desk.id] } }, data: { status: 'REVOKED', isCentral: false } })
  await prisma.computer.update({ where: { id: me.id }, data: { isCentral: true } })
  sync.setSyncTestHooks({ ports: null, intervalMs: 60000, firstRunMs: 3000 })
  await sync.refreshSync()
  await call('auth:logout')
  console.log(`SMOKE_SYNC ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Projects in 3 parts: admin, backend and user from separate folders or repositories. */
async function smokeTestParts(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const base = join(tmpdir(), `ddcc-parts-${process.pid}`)
  const put = (rel: string, content: string): void => {
    const p = join(base, ...rel.split('/'))
    fs.mkdirSync(join(p, '..'), { recursive: true })
    fs.writeFileSync(p, content)
  }
  const json = (o: unknown): string => JSON.stringify(o, null, 2)
  put('shop-admin/package.json', json({ name: 'shop-admin', scripts: { dev: 'vite --port 5174', build: 'vite build' }, dependencies: { react: '19.0.0' }, devDependencies: { vite: '6.0.0' } }))
  put('shop-admin/sub/package.json', json({ name: 'inner', dependencies: { express: '5.0.0' } }))
  put('shop-backend/package.json', json({ name: 'shop-backend', description: 'Shop API', scripts: { dev: 'node src/index.js' }, dependencies: { express: '5.0.0', pg: '8.0.0', '@prisma/client': '6.0.0' } }))
  put('shop-backend/prisma/schema.prisma', 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n')
  put('shop-user/package.json', json({ name: 'shop-user', scripts: { dev: 'next dev -p 3001' }, dependencies: { next: '15.0.0', react: '19.0.0' } }))
  const P = (n: string): string => join(base, n)

  expect(!(await call('projects:addParts', { name: 'Shop', parts: [] })).ok, 'parts allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'freebie', password: 'Fr33-Us3r-Pass!' })
  expect(/does not include Projects/.test((await call('projects:addParts', { name: 'Shop', parts: [] })).error ?? ''), 'user without Projects could add parts')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Refused: too few, repeated, nested, unknown, missing folder, short name.
  const bad: Array<[unknown, RegExp, string]> = [
    [{ name: 'Shop', parts: [] }, /at least one/, 'no part'],
    [{ name: 'Shop', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'ADMIN', path: P('shop-user') }] }, /twice/, 'same role twice'],
    [{ name: 'Shop', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'BACKEND', path: P('shop-admin') }] }, /separate folders/, 'same folder twice'],
    [{ name: 'Shop', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'BACKEND', path: join(P('shop-admin'), 'sub') }] }, /separate folders/, 'nested folder'],
    [{ name: 'Shop', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'WORKER', path: P('shop-user') }] }, /Unknown part/, 'unknown role'],
    [{ name: 'Shop', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'USER', path: P('missing') }] }, /User app/, 'missing folder'],
    [{ name: 'S', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'USER', path: P('shop-user') }] }, /Project name/, 'short name']
  ]
  for (const [req, why, what] of bad) {
    const r = (await call('projects:addParts', req)).data
    expect(r?.ok === false && why.test(r.error), `accepted or wrong message (${what}): ${JSON.stringify(r)}`)
  }

  // The user app comes from a repository (a local one stands in for github.com).
  const { setGitTestConfig, findOnPath } = await import('./core/safe-exec')
  const { pathToFileURL } = await import('node:url')
  const { execFileSync } = await import('node:child_process')
  const git = findOnPath('git')
  let userPath = P('shop-user')
  if (git) {
    const run = (cwd: string, ...args: string[]): void => void execFileSync(git, ['-c', 'user.name=DDCC Test', '-c', 'user.email=test@ddcc.invalid', ...args], { cwd, stdio: 'ignore' })
    run(P('shop-user'), 'init', '-q', '-b', 'main')
    run(P('shop-user'), 'add', '-A')
    run(P('shop-user'), 'commit', '-q', '-m', 'first')
    fs.mkdirSync(P('remotes'))
    run(base, 'clone', '-q', '--bare', P('shop-user'), join(P('remotes'), 'shop-user.git'))
    setGitTestConfig([`url.${pathToFileURL(P('remotes')).href}/.insteadOf=https://github.com/ddcc-parts/`, 'protocol.file.allow=always'])
    fs.mkdirSync(P('downloads'))
    const started = (await call('projects:clone', { url: 'https://github.com/ddcc-parts/shop-user', branch: '', parentFolder: P('downloads'), folderName: 'shop-user' })).data
    let j: any = null
    for (let i = 0; i < 150 && (!j || j.state === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 200))
      j = (await call('projects:cloneJobs')).data?.find((x: any) => x.id === started?.job?.id)
    }
    expect(j?.state === 'done', `user part not downloaded: ${JSON.stringify(j).slice(0, 300)}`)
    userPath = join(P('downloads'), 'shop-user')
  } else console.log('[smoke] Git not installed: GitHub part not exercised')

  const added = (await call('projects:addParts', { name: 'Shop Parts', description: '', parts: [{ role: 'USER', path: userPath }, { role: 'ADMIN', path: P('shop-admin') }, { role: 'BACKEND', path: P('shop-backend') }] })).data
  expect(added?.ok && added.apps === 3, `parts not added: ${JSON.stringify(added)}`)
  const proj = await prisma.project.findUnique({ where: { id: added?.id ?? '' }, include: { apps: { include: { dependsOn: { include: { dependsOn: true } } } } } })
  const app = (role: string): any => proj?.apps.find((x) => x.role === role)
  expect(proj?.rootPath === null && proj.description === 'Shop API' && (proj.analysis as any)?.layout === 'parts', `project wrong: ${JSON.stringify({ root: proj?.rootPath, d: proj?.description })}`)
  expect(app('BACKEND')?.startOrder === 0 && app('BACKEND').ownsMigrations && app('BACKEND').framework === 'express' && app('BACKEND').path === P('shop-backend') &&
    app('ADMIN')?.framework === 'vite-react' && app('ADMIN').path === P('shop-admin') && app('ADMIN').startOrder === 1 && !app('ADMIN').ownsMigrations &&
    app('USER')?.framework === 'nextjs' && app('USER').startOrder === 2 && proj!.apps.every((x) => !x.commandsApproved), `apps wrong: ${JSON.stringify(proj?.apps.map((x) => [x.role, x.framework, x.startOrder, x.ownsMigrations]))}`)
  expect(app('ADMIN')?.dependsOn.map((d: any) => d.dependsOn.role).join() === 'BACKEND' && app('USER')?.dependsOn.map((d: any) => d.dependsOn.role).join() === 'BACKEND' && app('BACKEND')?.dependsOn.length === 0, 'dependencies wrong')
  if (git) expect(app('USER')?.sourceType === 'GITHUB' && app('USER').repoUrl === 'https://github.com/ddcc-parts/shop-user.git' && app('ADMIN')?.sourceType === 'LOCAL', `sources wrong: ${app('USER')?.sourceType} ${app('USER')?.repoUrl}`)
  expect(((proj?.analysis as any)?.databasePlan?.engine) === 'postgresql', 'database plan not taken from the backend')
  const audit = await prisma.auditLog.findFirst({ where: { action: 'project.added', targetId: proj?.id } })
  expect((audit?.details as any)?.layout === 'parts' && (audit?.details as any)?.parts?.length === 3, 'parts not audit-logged')
  const again = (await call('projects:addParts', { name: 'Shop Again', parts: [{ role: 'ADMIN', path: P('shop-admin') }, { role: 'BACKEND', path: P('shop-backend') }] })).data
  expect(again?.ok === false && /already belongs to the project "Shop Parts"/.test(again.error), `folder used twice: ${JSON.stringify(again)}`)
  const row = (await call('projects:list')).data?.find((p: any) => p.id === proj?.id)
  expect(row?.layout === 'parts' && row.folderFound && row.apps.find((a: any) => a.role === 'ADMIN')?.needs.join() === app('BACKEND')?.name && row.apps[0].role === 'BACKEND', `list wrong: ${JSON.stringify(row?.apps)}`)

  // UI: the parts dialog reads two folders.
  await win.webContents.reload()
  const ui = (js: string): Promise<any> => win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Projects');
      if (tab && !document.querySelector('[data-testid=projects-panel]')) tab.click();
      const set = (id, v) => { const el = document.querySelector('[data-testid=' + id + ']'); if (el && el.value !== v) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); } };
      ${js}
    })()`)
  let found = 0
  for (let i = 0; i < 360 && found < 2; i++) {
    await new Promise((r) => setTimeout(r, 250))
    found = await ui(`
      if (document.querySelector('[data-testid=projects-panel]') && !document.querySelector('[data-testid=parts-dialog]')) document.querySelector('[data-testid=import-parts-folder]')?.click();
      if (!document.querySelector('[data-testid=parts-dialog]')) return 0;
      set('part-ADMIN-path', ${JSON.stringify(P('shop-admin'))});
      set('part-BACKEND-path', ${JSON.stringify(P('shop-backend'))});
      for (const r of ['ADMIN', 'BACKEND']) if (!document.querySelector('[data-testid=part-' + r + '-found]')) document.querySelector('[data-testid=part-' + r + '-read]')?.click();
      return document.querySelectorAll('[data-testid$=-found]').length;`)
  }
  const dlg = await ui(`return { text: document.querySelector('[data-testid=parts-dialog]')?.textContent ?? '', name: document.querySelector('[data-testid=parts-details] input')?.value ?? '' }`)
  expect(found === 2 && /Vite/.test(dlg.text) && /Express/.test(dlg.text) && /2 of 3 parts ready/.test(dlg.text) && /Admin panel folder/.test(dlg.text) && /Backend folder/.test(dlg.text) && /User app folder/.test(dlg.text) && dlg.name === 'Shop', `parts dialog wrong: found=${found} name=${dlg.name} ${dlg.text.slice(0, 200)}`)
  await screenshot(win, 'project-parts')
  await ui(`[...document.querySelectorAll('[data-testid=parts-dialog] button')].find(b => b.textContent === 'Cancel')?.click()`)
  let gh: any = null
  for (let i = 0; i < 60 && !gh?.repos; i++) {
    await new Promise((r) => setTimeout(r, 250))
    gh = await ui(`
      if (!document.querySelector('[data-testid=parts-dialog]')) document.querySelector('[data-testid=import-parts-github]')?.click();
      const d = document.querySelector('[data-testid=parts-dialog]');
      if (!d) return null;
      set('part-BACKEND-url', 'https://github.com/acme/shop-backend');
      return { repos: d.querySelectorAll('[data-testid$=-url]').length, downloads: d.querySelectorAll('[data-testid$=-download]').length, folder: document.querySelector('[data-testid=part-BACKEND-folder]')?.value, text: d.textContent };`)
  }
  expect(gh?.repos === 3 && gh.downloads === 3 && gh.folder === 'shop-backend' && /Admin panel repository/.test(gh.text) && /User app repository/.test(gh.text), `GitHub parts dialog wrong: ${JSON.stringify(gh).slice(0, 300)}`)
  await screenshot(win, 'project-parts-github')
  await ui(`[...document.querySelectorAll('[data-testid=parts-dialog] button')].find(b => b.textContent === 'Cancel')?.click()`)
  await screenshot(win, 'projects-list-parts')

  // Clean up.
  await prisma.project.delete({ where: { id: proj!.id } })
  setGitTestConfig([])
  await call('auth:logout')
  const writable = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) writable(p)
      else fs.chmodSync(p, 0o666)
    }
  }
  try {
    writable(base)
    rmTemp(fs, base)
  } catch {
    // Left in the temp folder; harmless.
  }
  console.log(`SMOKE_PARTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 7 step 2: pairing (both sides) with stand-in computers on 127.0.0.1. */
async function smokeTestPairing(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const { randomUUID, randomBytes } = await import('node:crypto')
  const P = await import('./computers/pair-protocol')
  const pairing = await import('./computers/pairing')
  const { thisComputer, thisComputerKey } = await import('./computers/identity')
  const prisma = (await import('./database/client')).getPrisma()
  const me = thisComputer()
  const myKey = thisComputerKey()
  pairing.setPairingTestHooks({ port: 0, pollMs: 200 })
  const view = async (): Promise<any> => (await call('computers:list')).data
  const post = async (url: string, body: unknown): Promise<{ status: number; data: any }> => {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: r.status, data: await r.json() }
  }
  const getInfo = async (base: string): Promise<any> => (await fetch(`${base}/ddcc/pair/info`)).json()
  const helloAs = async (base: string, info: any, who: { id: string; name: string; key: { publicKey: string } }, code: string): Promise<{ status: number; data: any; shared: Buffer; nonce: string }> => {
    const shared = await P.pairingKey(P.normaliseCode(code)!, info.salt)
    const nonce = randomBytes(18).toString('base64url')
    const r = await post(`${base}/ddcc/pair/hello`, { v: 1, id: who.id, name: who.name, hostname: 'LAPTOP-1', os: 'Windows 11', publicKey: who.key.publicKey, nonce, proof: P.helloProof(shared, info.id, who.id, who.key.publicKey, nonce) })
    return { ...r, shared, nonce }
  }
  const statusAs = (base: string, who: { id: string; key: { privateKey: string } }, ts = Date.now(), sigFor = me.id): Promise<{ status: number; data: any }> =>
    post(`${base}/ddcc/pair/status`, { id: who.id, ts, sig: P.signText(who.key.privateKey, P.statusText(sigFor, who.id, ts)) })
  const genuineReply = (r: { data: any }, bId: string): boolean => P.verifyText(myKey.publicKey, P.statusReplyText(me.id, bId, r.data.status, r.data.central, r.data.ts), r.data.sig)
  const waitFor = async (check: () => Promise<boolean>, ms = 8000): Promise<boolean> => {
    for (let t = 0; t < ms; t += 200) {
      if (await check()) return true
      await new Promise((res) => setTimeout(res, 200))
    }
    return false
  }

  // Pure parts.
  expect(P.isPrivateAddress('192.168.1.5') && P.isPrivateAddress('10.0.0.1') && P.isPrivateAddress('172.20.1.1') && P.isPrivateAddress('::ffff:127.0.0.1') && P.isPrivateAddress('fd12::1') && P.isPrivateAddress('100.101.1.2') &&
    !P.isPrivateAddress('8.8.8.8') && !P.isPrivateAddress('172.32.0.1') && !P.isPrivateAddress('2001:4860::8888') && !P.isPrivateAddress('example.com'), 'private address check wrong')
  expect(P.normaliseCode(' k7mqx-3htpa ') === 'K7MQX3HTPA' && P.normaliseCode('K7MQX-3HTP0') === null && P.normaliseCode('short') === null, 'code check wrong')
  expect(JSON.stringify(P.parseAddress('192.168.1.20')) === '{"host":"192.168.1.20","port":54340}' && P.parseAddress('office-pc:54341')?.port === 54341 && P.parseAddress('[fd00::5]:1234')?.host === 'fd00::5' &&
    P.parseAddress('a b') === null && P.parseAddress('host:99999') === null && P.parseAddress('http://x') === null, 'address parsing wrong')

  // Permissions.
  await call('auth:logout')
  expect(!(await call('computers:openPairing')).ok && !(await call('computers:join', { address: '127.0.0.1', code: 'x' })).ok, 'pairing open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('computers:openPairing')).ok && !(await call('computers:approve', { id: 'x' })).ok && !(await call('computers:join', { address: '127.0.0.1', code: 'x' })).ok, 'normal user reached pairing')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // ── This computer shows a code; a stand-in laptop joins it. ──
  const o = (await call('computers:openPairing')).data
  expect(o?.ok && /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/.test(o.pairing.code) && o.pairing.port > 0 && o.pairing.codeUnused, `pairing not opened: ${JSON.stringify(o)}`)
  const base = `http://127.0.0.1:${o?.pairing?.port}`
  const info = await getInfo(base)
  expect(info.v === 1 && info.id === me.id && info.publicKey === myKey.publicKey && typeof info.salt === 'string' && !JSON.stringify(info).includes(o.pairing.code.replace('-', '')), 'info wrong or leaks the code')
  const laptop = { id: randomUUID(), name: 'Laptop', key: P.newIdentityKey() }
  const wrong = await helloAs(base, info, laptop, P.newPairingCode())
  expect(wrong.status === 403 && /Wrong code \(4 tries left\)/.test(wrong.data.error) && (await view()).pairing.wrongAttempts === 1, `wrong code not refused: ${JSON.stringify(wrong.data)}`)
  expect((await post(`${base}/ddcc/pair/hello`, { v: 1, id: 'x' })).status === 400, 'malformed hello accepted')
  const ok = await helloAs(base, info, laptop, o.pairing.code)
  expect(ok.status === 200 && ok.data.id === me.id && ok.data.publicKey === myKey.publicKey && ok.data.proof === P.welcomeProof(ok.shared, me.id, myKey.publicKey, laptop.id, ok.nonce), `hello failed: ${JSON.stringify(ok.data)}`)
  const lrow = await prisma.computer.findUnique({ where: { id: laptop.id } })
  expect(lrow?.status === 'PENDING' && lrow.publicKey === laptop.key.publicKey && lrow.certFingerprint === P.fingerprintOf(laptop.key.publicKey) && lrow.lastAddress === '127.0.0.1' && lrow.name === 'Laptop' && lrow.hostname === 'LAPTOP-1',
    `laptop not recorded: ${JSON.stringify(lrow, (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`)
  expect((await helloAs(base, info, { ...laptop, id: randomUUID() }, o.pairing.code)).status === 410 && !(await view()).pairing.codeUnused, 'code used twice')
  const s1 = await statusAs(base, laptop)
  expect(s1.status === 200 && s1.data.status === 'PENDING' && genuineReply(s1, laptop.id), `status not pending/signed: ${JSON.stringify(s1.data)}`)
  expect((await statusAs(base, { ...laptop, key: P.newIdentityKey() })).status === 403 && (await statusAs(base, laptop, Date.now() - 5 * 60000)).status === 400, 'forged or old status accepted')
  const stranger = { id: randomUUID(), key: P.newIdentityKey() }
  const s2 = await statusAs(base, stranger)
  expect(s2.data.status === 'UNKNOWN' && genuineReply(s2, stranger.id), 'unknown computer not answered UNKNOWN')
  expect((await call('computers:approve', { id: laptop.id })).data?.ok, 'approve failed')
  const s3 = await statusAs(base, laptop)
  expect(s3.data.status === 'APPROVED' && s3.data.central === true && genuineReply(s3, laptop.id) && (await prisma.computer.findUniqueOrThrow({ where: { id: laptop.id } })).approvedById !== null, `approval not reported: ${JSON.stringify(s3.data)}`)
  expect(!(await call('computers:approve', { id: laptop.id })).data?.ok && !(await call('computers:approve', { id: me.id })).data?.ok, 'approved twice or approved itself')

  // Approval needs open pairing; rejecting deletes the request.
  const o2 = (await call('computers:openPairing')).data
  const base2 = `http://127.0.0.1:${o2.pairing.port}`
  const tablet = { id: randomUUID(), name: 'Laptop', key: P.newIdentityKey() }
  expect((await helloAs(base2, await getInfo(base2), tablet, o2.pairing.code)).status === 200 && (await prisma.computer.findUniqueOrThrow({ where: { id: tablet.id } })).name === 'Laptop (2)', 'duplicate name not made unique')
  // Fill the remaining places (limit 5): no further computer can be added.
  const fillers = [randomUUID(), randomUUID()]
  await prisma.computer.createMany({ data: fillers.map((id, i) => ({ id, machineId: id, name: `Filler ${i}`, status: 'PENDING' as const })) })
  expect(!(await call('computers:openPairing')).data?.ok, 'a sixth computer could be added')
  await prisma.computer.deleteMany({ where: { id: { in: fillers } } })
  expect((await call('computers:closePairing')).data?.ok && (await view()).pairing === null, 'pairing not closed')
  expect((await fetch(`${base2}/ddcc/pair/info`).then(() => 'answered', () => 'closed')) === 'closed', 'listener still answering after close')
  const ap = (await call('computers:approve', { id: tablet.id })).data
  expect(!ap?.ok && /closed/.test(ap?.error), 'approved while pairing closed')
  expect((await call('computers:reject', { id: tablet.id })).data?.ok && !(await prisma.computer.findUnique({ where: { id: tablet.id } })), 'reject failed')

  // Five wrong codes close pairing.
  const o3 = (await call('computers:openPairing')).data
  const base3 = `http://127.0.0.1:${o3.pairing.port}`
  const info3 = await getInfo(base3)
  let last: any = null
  for (let i = 0; i < 5; i++) last = await helloAs(base3, info3, { id: randomUUID(), name: 'Guess', key: P.newIdentityKey() }, P.newPairingCode())
  expect(/Too many wrong codes/.test(last?.data?.error) && (await view()).pairing === null, 'pairing not closed after 5 wrong codes')
  await waitFor(async () => (await prisma.auditLog.count({ where: { action: 'computer.pairingClosed', details: { path: ['reason'], equals: '5 wrong codes' } } })) > 0)
  const closedAudit = await prisma.auditLog.findFirst({ where: { action: 'computer.pairingClosed' }, orderBy: { createdAt: 'desc' } })
  expect((closedAudit?.details as any)?.reason === '5 wrong codes', 'closing reason not logged')

  // ── This computer joins a stand-in main computer. ──
  const fake = { id: randomUUID(), key: P.newIdentityKey(), salt: randomBytes(16).toString('base64url'), code: P.newPairingCode(), status: 'PENDING' as string, mitm: false, b: null as any }
  const fakeShared = await P.pairingKey(fake.code, fake.salt)
  const send = (res: import('node:http').ServerResponse, code: number, body: unknown): void => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const srv = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const b = body ? JSON.parse(body) : null
      if (req.url === '/ddcc/pair/info') return send(res, 200, { v: 1, id: fake.id, name: 'Main PC', publicKey: fake.key.publicKey, salt: fake.salt })
      if (req.url === '/ddcc/pair/hello') {
        if (b.proof !== P.helloProof(fakeShared, fake.id, b.id, b.publicKey, b.nonce)) return send(res, 403, { error: 'Wrong code (4 tries left).' })
        fake.b = b
        return send(res, 200, { ok: true, id: fake.id, name: 'Main PC', publicKey: fake.key.publicKey, proof: fake.mitm ? 'forged' : P.welcomeProof(fakeShared, fake.id, fake.key.publicKey, b.id, b.nonce) })
      }
      if (req.url === '/ddcc/pair/status') {
        if (!fake.b || !P.verifyText(fake.b.publicKey, P.statusText(fake.id, b.id, b.ts), b.sig)) return send(res, 403, { error: 'Signature not valid.' })
        const ts = Date.now()
        return send(res, 200, { status: fake.status, central: true, ts, sig: P.signText(fake.key.privateKey, P.statusReplyText(fake.id, b.id, fake.status as never, true, ts)) })
      }
      send(res, 404, {})
    })
  })
  await new Promise<void>((done) => srv.listen(0, '127.0.0.1', () => done()))
  const fakeAddr = `127.0.0.1:${(srv.address() as { port: number }).port}`
  const joinWith = async (address: string, code: string): Promise<any> => (await call('computers:join', { address, code })).data

  expect(/own network/.test((await joinWith('8.8.8.8', fake.code))?.error) && /10 letters/.test((await joinWith(fakeAddr, 'abc'))?.error) && /address shown/.test((await joinWith('a b', fake.code))?.error), 'bad join input accepted')
  const self = (await call('computers:openPairing')).data
  expect(/same computer/.test((await joinWith(`127.0.0.1:${self.pairing.port}`, self.pairing.code))?.error), 'joined itself')
  await call('computers:closePairing')
  expect(/Wrong code/.test((await joinWith(fakeAddr, P.newPairingCode()))?.error), 'wrong code error not shown')
  fake.mitm = true
  expect(/could not prove/.test((await joinWith(fakeAddr, fake.code))?.error) && !(await prisma.computer.findUnique({ where: { id: fake.id } })), 'impostor accepted')
  fake.mitm = false
  fake.status = 'UNKNOWN'
  expect((await joinWith(fakeAddr, fake.code))?.ok, 'join (to be rejected) failed')
  expect(await waitFor(async () => (await view()).join?.state === 'failed') && !(await prisma.computer.findUnique({ where: { id: fake.id } })), 'rejection not handled')
  await call('computers:cancelJoin')
  fake.status = 'PENDING'
  expect((await joinWith(fakeAddr, fake.code))?.ok && (await view()).join?.state === 'waiting', 'join (to be cancelled) failed')
  expect((await call('computers:cancelJoin')).data?.ok && !(await prisma.computer.findUnique({ where: { id: fake.id } })) && (await view()).join === null, 'cancel failed')

  // UI: open pairing with the button, a request arrives, reject it with the button.
  await win.webContents.reload()
  const ui = async (js: string): Promise<any> => win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Computers');
      if (tab && !document.querySelector('[data-testid=computers-panel]')) tab.click();
      ${js}
    })()`)
  expect(await waitFor(async () => !!(await ui(`const b = document.querySelector('[data-testid=pairing-open]'); b?.click(); return !!b;`)), 30000), 'pairing button missing')
  let shownCode = ''
  await waitFor(async () => /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test((shownCode = (await ui(`return document.querySelector('[data-testid=pairing-code]')?.textContent ?? ''`)) ?? '')))
  const pv = (await view()).pairing
  expect(!!pv && shownCode === pv.code, `code not shown: "${shownCode}"`)
  const phone = { id: randomUUID(), name: 'Home PC', key: P.newIdentityKey() }
  const bu = `http://127.0.0.1:${pv?.port}`
  expect((await helloAs(bu, await getInfo(bu), phone, pv?.code ?? '')).status === 200, 'UI pairing hello failed')
  expect(await waitFor(async () => !!(await ui(`return document.querySelector('[data-testid=computer-approve]') && /Home PC/.test(document.querySelector('[data-testid=computers-panel]').textContent)`))), 'request not shown with Approve')
  await screenshot(win, 'computers-pairing')
  await ui(`document.querySelector('[data-testid=computer-reject]')?.click()`)
  expect(await waitFor(async () => !(await prisma.computer.findUnique({ where: { id: phone.id } }))), 'Reject button did not work')
  await ui(`document.querySelector('[data-testid=pairing-close]')?.click()`)
  expect(await waitFor(async () => (await view()).pairing === null), 'Stop button did not close pairing')

  // Proper join: approved by the stand-in main computer, which becomes the main computer here too.
  expect((await joinWith(fakeAddr, ` ${fake.code.toLowerCase().slice(0, 5)}-${fake.code.toLowerCase().slice(5)} `))?.ok, 'join failed')
  const pend = await prisma.computer.findUnique({ where: { id: fake.id } })
  expect(pend?.status === 'PENDING' && pend.name === 'Main PC' && pend.publicKey === fake.key.publicKey && pend.lastAddress === fakeAddr && fake.b?.publicKey === myKey.publicKey, `pending main not recorded: ${JSON.stringify(pend, (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`)
  fake.status = 'APPROVED'
  expect(await waitFor(async () => (await view()).join?.state === 'approved'), `approval not received: ${JSON.stringify((await view()).join)}`)
  const joined = await prisma.computer.findUniqueOrThrow({ where: { id: fake.id } })
  const mine = await prisma.computer.findUniqueOrThrow({ where: { id: me.id } })
  expect(joined.status === 'APPROVED' && joined.isCentral && !mine.isCentral && !!joined.pairedAt && (await prisma.auditLog.count({ where: { action: 'computer.joined', targetId: fake.id } })) === 1, 'join result not saved')
  const actions = new Set((await prisma.auditLog.findMany({ where: { action: { startsWith: 'computer.' } } })).map((a) => a.action))
  expect(['computer.pairingOpened', 'computer.pairingClosed', 'computer.joinRequested', 'computer.approved', 'computer.rejected', 'computer.joinSent', 'computer.joined', 'computer.joinRefused', 'computer.joinCancelled'].every((a) => actions.has(a)), `audit missing: ${[...actions]}`)
  await win.webContents.reload()
  await waitFor(async () => !!(await ui(`return document.querySelectorAll('[data-testid^=computer-card-]').length === 3`)), 30000)
  await screenshot(win, 'computers-paired')

  // Clean up.
  await call('computers:cancelJoin')
  await new Promise<void>((done) => { srv.closeAllConnections(); srv.close(() => done()) })
  await prisma.computer.deleteMany({ where: { id: { in: [laptop.id, fake.id] } } })
  await call('computers:setMain', { id: me.id })
  pairing.setPairingTestHooks({ port: null, pollMs: 3000 })
  await call('auth:logout')
  console.log(`SMOKE_PAIRING ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 7 step 1: this computer's identity, the computer stamp on audit entries and sessions, the Computers tab. */
async function smokeTestComputers(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs/promises')
  const os = await import('node:os')
  const prisma = (await import('./database/client')).getPrisma()
  const { thisComputer, loadIdentity } = await import('./computers/identity')
  const { registerThisComputer } = await import('./computers/computers')

  // Permissions: administrators only.
  await call('auth:logout')
  expect(!(await call('computers:list')).ok && !(await call('computers:rename', { id: 'x', name: 'y' })).ok, 'computers open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('computers:list')).ok && !(await call('computers:setMain', { id: 'x' })).ok, 'normal user reached computers')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // This computer: recorded once (the database was started twice in this run), with real facts.
  const me = thisComputer()
  const all = await prisma.computer.findMany()
  const row = all.find((c) => c.id === me.id)
  expect(all.length === 1 && !!row && row.isThisComputer && row.status === 'APPROVED' && row.machineId === me.id && row.hostname === os.hostname() && (row.ramMb ?? 0) > 0 && !!row.cpu && !!row.os && !!row.lastSeenAt,
    `this computer not recorded correctly: ${JSON.stringify(all, (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`)
  expect((await prisma.auditLog.count({ where: { action: 'computer.registered' } })) === 1, 'computer registered more than once')

  // Every connection stamps its computer: sign-in session and audit entries, also ones written without it.
  const login = await prisma.auditLog.findFirst({ where: { action: 'auth.login' }, orderBy: { createdAt: 'desc' } })
  const session = await prisma.session.findFirst({ orderBy: { createdAt: 'desc' } })
  const raw = await prisma.auditLog.create({ data: { action: 'test.computerStamp' } })
  expect(login?.computerId === me.id && session?.computerId === me.id && raw.computerId === me.id, `computer not stamped: ${login?.computerId} ${session?.computerId} ${raw.computerId} vs ${me.id}`)
  await prisma.auditLog.delete({ where: { id: raw.id } })

  // Identity file: kept between starts, encrypted, replaced when copied from another computer or user.
  const dir = await fs.mkdtemp(join(os.tmpdir(), 'ddcc-identity-'))
  const file = join(dir, 'computer-id.bin')
  const a = loadIdentity(file)
  const b = loadIdentity(file)
  const stored = await fs.readFile(file)
  expect(a.created && !a.replacedCopy && !b.created && a.id === b.id && !stored.toString('latin1').includes(a.id), 'identity not kept or not encrypted')
  await fs.writeFile(file, Buffer.from('v10' + 'x'.repeat(60)))
  const c = loadIdentity(file)
  expect(c.created && c.replacedCopy && c.id !== a.id && loadIdentity(file).id === c.id, 'copied identity not replaced')
  await fs.rm(dir, { recursive: true, force: true })

  // Rename: checked, audit-logged, kept on the next start.
  for (const bad of ['', '   ', 'x'.repeat(61), '<b>PC</b>']) expect(!(await call('computers:rename', { id: me.id, name: bad })).data?.ok, `bad name accepted: ${JSON.stringify(bad)}`)
  expect(!(await call('computers:rename', { id: 'nope', name: 'Office PC' })).data?.ok, 'renamed an unknown computer')
  expect((await call('computers:rename', { id: me.id, name: '  Office   PC ' })).data?.ok, 'rename failed')
  await registerThisComputer()
  const renamed = await prisma.computer.findUniqueOrThrow({ where: { id: me.id } })
  const renameAudit = await prisma.auditLog.findFirst({ where: { action: 'computer.renamed', targetId: me.id } })
  expect(renamed.name === 'Office PC' && (renameAudit?.details as any)?.to === 'Office PC', `name not kept: ${renamed.name}`)

  // Main computer: only approved ones, only one at a time.
  const other = await prisma.computer.create({ data: { id: 'smoke-other-pc', machineId: 'smoke-other-pc', name: 'Laptop', status: 'APPROVED' } })
  const pending = await prisma.computer.create({ data: { id: 'smoke-pending-pc', machineId: 'smoke-pending-pc', name: 'Unknown PC', status: 'PENDING' } })
  expect(!(await call('computers:rename', { id: other.id, name: 'office pc' })).data?.ok, 'duplicate name accepted')
  expect(!(await call('computers:setMain', { id: pending.id })).data?.ok && !(await call('computers:setMain', { id: 'nope' })).data?.ok, 'pending or unknown computer made main')
  expect((await call('computers:setMain', { id: me.id })).data?.ok && (await call('computers:setMain', { id: other.id })).data?.ok, 'setting the main computer failed')
  const centrals = await prisma.computer.findMany({ where: { isCentral: true } })
  expect(centrals.length === 1 && centrals[0]!.id === other.id && (await prisma.auditLog.count({ where: { action: 'computer.mainChanged' } })) === 2, `more than one main computer: ${centrals.map((x) => x.name)}`)
  await call('computers:setMain', { id: me.id })

  // List: this computer first, activity counted.
  const list = (await call('computers:list')).data
  expect(list?.thisId === me.id && list.limit === 5 && list.rows.length === 3 && list.rows[0].isThisComputer && list.rows[0].isCentral && list.rows[0].activity.signIns > 0 && list.rows[0].activity.auditEntries > 0 && !list.replacedCopy,
    `list wrong: ${JSON.stringify(list?.rows?.[0])}`)

  // UI.
  await prisma.computer.deleteMany({ where: { id: { in: [other.id, pending.id] } } })
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !shown?.cards; i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Computers');
      if (tab && !document.querySelector('[data-testid=computers-panel]')) tab.click();
      const p = document.querySelector('[data-testid=computers-panel]');
      return p ? { cards: p.querySelectorAll('[data-testid^=computer-card-]').length, add: !!p.querySelector('[data-testid=computer-add-card]'), count: p.querySelector('[data-testid=computers-tile-count]')?.textContent, text: p.textContent } : null;
    })()`)
  }
  expect(shown?.cards === 1 && shown.add && /^1Computers \(of 5\)$/.test(shown.count) && /Office PC/.test(shown.text) && /This computer/.test(shown.text) && /Main computer/.test(shown.text) && /4 free/.test(shown.text),
    `computers UI wrong: ${JSON.stringify(shown).slice(0, 300)}`)
  await screenshot(win, 'computers')
  await call('auth:logout')
  console.log(`SMOKE_COMPUTERS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 12: file integrity and backup verification. */
async function smokeTestIntegrity(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs/promises')
  const zlib = await import('node:zlib')
  const prisma = (await import('./database/client')).getPrisma()
  const root = join(app.getPath('temp'), `ddcc-integrity-${process.pid}`)
  const bk = join(app.getPath('temp'), `ddcc-backups-${process.pid}`)
  const w = async (rel: string, text: string | Buffer): Promise<void> => {
    await fs.mkdir(join(root, rel, '..'), { recursive: true })
    await fs.writeFile(join(root, rel), text)
  }
  await w('src/app.js', 'console.log(1)\n')
  await w('.env', 'DB_PASSWORD=do-not-read\n')
  await w('.htaccess', 'Options -Indexes\n')
  await w('public/logo.png', 'PNG')
  await w('node_modules/x/index.js', 'x')
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const project = await prisma.project.create({ data: { name: 'Integrity project', slug: `integrity-${process.pid}`, ownerId: owner.id, rootPath: root } })

  // Permissions.
  expect(!(await call('security:scanIntegrity', { projectId: project.id })).ok && !(await call('security:backupLocation', { projectId: project.id, folder: bk })).ok, 'integrity/backups open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('security:scanIntegrity', { projectId: project.id })).ok && !(await call('security:acceptBaseline', { projectId: project.id })).ok && !(await call('security:scanBackups', { projectId: project.id })).ok, 'normal user ran integrity/backups')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // First check records the baseline.
  const first = (await call('security:scanIntegrity', { projectId: project.id })).data
  const base = await prisma.fileBaseline.findUnique({ where: { projectId: project.id } })
  const manifest = base ? JSON.parse(zlib.gunzipSync(Buffer.from(base.manifest)).toString('utf8')) : {}
  expect(first?.ok && first.findings.length === 0 && first.summary.integrity?.created && first.summary.integrity.envSkipped === 1 && base?.files === 3 &&
    Object.keys(manifest).sort().join() === '.htaccess,public/logo.png,src/app.js', `baseline wrong: ${JSON.stringify(first?.summary)} ${Object.keys(manifest)}`)

  // Changes, including code that runs commands from a request (assembled here so this file is not itself flagged).
  await w('src/app.js', 'console.log(2)\n')
  await w('.htaccess', 'Options -Indexes\nRewriteRule .* http://elsewhere.example [R]\n')
  await w('public/uploads/img.php', '<?php echo 1;')
  await w('src/route.js', ["app.get('/r', (req, res) => require('child_", "process').exec(req.query.c", 'md))\n'].join(''))
  await fs.rm(join(root, 'public', 'logo.png'))
  await w('.env', 'DB_PASSWORD=changed\n')
  const second = (await call('security:scanIntegrity', { projectId: project.id })).data
  const got = (second?.findings ?? []).map((f: any) => `${f.severity}:${f.rule}:${f.file}`).sort().join(',')
  expect(second?.ok && got === 'CRITICAL:integrity-injected-code:src/route.js,HIGH:integrity-script-in-public:public/uploads/img.php,INFO:integrity-modified:src/app.js,INFO:integrity-removed:public/logo.png,MEDIUM:integrity-sensitive-changed:.htaccess' &&
    second.summary.integrity.added === 2 && second.summary.integrity.modified === 2 && second.summary.integrity.removed === 1, `integrity findings wrong: ${got}`)
  expect((await prisma.notification.count({ where: { source: `project:${project.id}`, title: { contains: 'file integrity' } } })) === 1, 'no alert for injected code')

  // Accepting the current files makes them the new known-good state.
  expect((await call('security:acceptBaseline', { projectId: project.id })).data?.ok, 'accept failed')
  const third = (await call('security:scanIntegrity', { projectId: project.id })).data
  expect(third?.ok && third.findings.length === 0 && third.summary.integrity.created === false && (await prisma.auditLog.count({ where: { action: 'security.integrityAccepted', targetId: project.id } })) === 1, 'accept did not take effect')

  // Backups.
  await fs.mkdir(bk, { recursive: true })
  const dump = '-- PostgreSQL database dump\nCREATE TABLE a(id int);\n-- PostgreSQL database dump complete\n'.repeat(50)
  const day = 86400000
  const put = async (name: string, data: Buffer | string, daysOld: number): Promise<void> => {
    await fs.writeFile(join(bk, name), data)
    const t = new Date(Date.now() - daysOld * day)
    await fs.utimes(join(bk, name), t, t)
  }
  await put('db-1.sql.gz', zlib.gzipSync(dump), 3)
  await put('db-2.sql.gz', zlib.gzipSync(dump), 2)
  expect(/backup folder/.test((await call('security:scanBackups', { projectId: project.id })).data?.error ?? ''), 'backup check without a folder')
  expect(!(await call('security:backupLocation', { projectId: project.id, folder: 'relative', maxAgeHours: 24 })).data?.ok && !(await call('security:backupLocation', { projectId: project.id, folder: join(bk, 'nope'), maxAgeHours: 24 })).data?.ok &&
    !(await call('security:backupLocation', { projectId: project.id, folder: bk, maxAgeHours: 5 })).data?.ok, 'bad backup folder accepted')
  expect((await call('security:backupLocation', { projectId: project.id, folder: bk, maxAgeHours: 24 })).data?.ok, 'backup folder not saved')
  const rules = (r: any): string => (r?.findings ?? []).map((f: any) => `${f.severity}:${f.rule}`).sort().join(',')
  const b1 = (await call('security:scanBackups', { projectId: project.id })).data
  expect(b1?.ok && rules(b1) === 'HIGH:backup-old,INFO:backup-not-encrypted,LOW:backup-same-drive' && b1.summary.backupFacts.some((f: string) => /could be read to the end/.test(f)), `old backups: ${rules(b1)}`)
  const full = zlib.gzipSync(dump)
  await put('db-3.sql.gz', full.subarray(0, full.length - 20), 0.1)
  await put('db-1.sql.gz', zlib.gzipSync('overwritten'), 3)
  const b2 = (await call('security:scanBackups', { projectId: project.id })).data
  expect(b2?.ok && rules(b2) === 'HIGH:backup-changed,HIGH:backup-unreadable,INFO:backup-not-encrypted,LOW:backup-same-drive', `bad backups: ${rules(b2)}`)
  const files = await fs.readdir(bk)
  expect(files.sort().join() === 'db-1.sql.gz,db-2.sql.gz,db-3.sql.gz', 'backup folder was changed')

  // UI.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.integ && shown.backup); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      const row = document.querySelector('[data-testid="scan-project-${project.id}"]');
      return { integ: row?.querySelector('[data-testid=scan-integrity]')?.textContent ?? '', backup: row?.querySelector('[data-testid=scan-backups]')?.textContent ?? '' };
    })()`)
  }
  expect(/0 added, 0 changed, 0 removed/.test(shown?.integ) && /2 High/.test(shown.backup) && shown.backup.includes(bk), `integrity UI wrong: ${JSON.stringify(shown)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid="scan-project-${project.id}"]')?.scrollIntoView()`)
  await screenshot(win, 'integrity-backups')

  expect((await call('security:backupLocation', { projectId: project.id, folder: null })).data?.ok && !(await prisma.backupLocation.findUnique({ where: { projectId: project.id } })), 'backup folder not removed')
  await call('auth:logout')
  await prisma.project.delete({ where: { id: project.id } })
  await prisma.notification.deleteMany({ where: { category: 'security' } })
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(bk, { recursive: true, force: true })
  console.log(`SMOKE_INTEGRITY ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 11: hosting connections (encrypted tokens, read-only API use) with stand-in provider APIs. */
async function smokeTestHosting(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const api = await import('./hosting/hosting-api')

  const TOKENS: Record<string, string> = { vercel: 'vcp_TestToken_abcdefghijklmnop1234', netlify: 'nfp_TestToken_abcdefghijklmnop5678', cloudflare: 'cfTestToken_abcdefghijklmnopqrs9012', github: 'github_pat_TestToken_abcdefghij3456' }
  const methods = new Set<string>()
  const urls: string[] = []
  const json = (res: import('node:http').ServerResponse, code: number, body: unknown): void => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const srv = http.createServer((req, res) => {
    methods.add(req.method ?? '')
    urls.push(req.url ?? '')
    const [, prov, ...rest] = (req.url ?? '').split('/')
    const path = '/' + rest.join('/')
    if (req.headers.authorization !== `Bearer ${TOKENS[prov!]}`) return json(res, 401, { message: 'bad token' })
    const p = path.split('?')[0]
    if (prov === 'vercel') {
      if (p === '/v2/user') return json(res, 200, { user: { username: 'dhanu' } })
      if (p === '/v2/teams') return json(res, 200, { teams: [] })
      if (p === '/v9/projects') return json(res, 200, { projects: [{ id: 'prj_1', name: 'shop', framework: 'nextjs' }] })
      if (p === '/v6/deployments') return json(res, 200, { deployments: [{ state: 'ERROR', created: Date.now() - 7200000, url: 'shop-abc.vercel.app' }] })
      if (p === '/v9/projects/prj_1/domains') return json(res, 200, { domains: [{ name: 'shop.test', verified: true }] })
      if (p === '/v6/domains/shop.test/config') return json(res, 200, { misconfigured: true })
    }
    if (prov === 'netlify') {
      if (p === '/api/v1/user') return json(res, 200, { full_name: 'Dhanu N' })
      if (p === '/api/v1/sites') return json(res, 200, [{ id: 's1', name: 'blog', custom_domain: 'blog.test', ssl_url: 'https://blog.test', published_deploy: { state: 'ready', created_at: new Date().toISOString() } }])
      if (p === '/api/v1/sites/s1') return json(res, 200, { ssl: true, force_ssl: false, custom_domain: 'blog.test' })
      if (p === '/api/v1/sites/s1/deploys') return json(res, 200, [{ state: 'ready', context: 'production', created_at: new Date().toISOString() }])
    }
    if (prov === 'cloudflare') {
      if (p === '/client/v4/zones' && /per_page=5(&|$)/.test(path)) return json(res, 200, { success: true, result: [{ account: { name: 'Dhanu account' } }] })
      if (p === '/client/v4/zones') return json(res, 200, { success: true, result: [{ id: 'z1', name: 'shop.test', status: 'active', plan: { name: 'Free' } }] })
      if (p === '/client/v4/zones/z1') return json(res, 200, { result: { status: 'active', paused: false } })
      const set: Record<string, string> = { ssl: 'flexible', always_use_https: 'off', min_tls_version: '1.0', security_level: 'medium' }
      const m = /^\/client\/v4\/zones\/z1\/settings\/(\w+)$/.exec(p)
      if (m && set[m[1]!]) return json(res, 200, { result: { value: set[m[1]!] } })
    }
    if (prov === 'github') {
      if (p === '/user') return json(res, 200, { login: 'dhanu' })
      if (p === '/user/repos') return json(res, 200, [{ full_name: 'dhanu/shop', private: true, html_url: 'https://github.com/dhanu/shop', pushed_at: new Date().toISOString() }])
      if (p === '/repos/dhanu/shop/dependabot/alerts') return json(res, 200, [{ number: 7, security_advisory: { severity: 'high', summary: 'Prototype pollution', ghsa_id: 'GHSA-xxxx' }, dependency: { package: { name: 'lodash' }, manifest_path: 'package-lock.json' } }])
      if (p === '/repos/dhanu/shop/secret-scanning/alerts') return json(res, 403, { message: 'disabled' })
      if (p === '/repos/dhanu/shop/code-scanning/alerts') return json(res, 200, [])
    }
    json(res, 404, { message: 'not found' })
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()))
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  api.setHostingTestRoutes({ VERCEL: `${base}/vercel`, NETLIFY: `${base}/netlify`, CLOUDFLARE: `${base}/cloudflare`, GITHUB: `${base}/github` })

  // Permissions.
  expect(!(await call('hosting:list')).ok && !(await call('hosting:add', { provider: 'VERCEL', token: TOKENS['vercel'] })).ok, 'hosting open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('hosting:list')).ok && !(await call('hosting:add', { provider: 'VERCEL', token: TOKENS['vercel'] })).ok && !(await call('websites:linkHosting', { id: 'x', connectionId: null })).ok, 'normal user reached hosting')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Adding: the provider must accept the token first.
  expect(!(await call('hosting:add', { provider: 'HEROKU', token: TOKENS['vercel'] })).data?.ok && !(await call('hosting:add', { provider: 'VERCEL', token: 'short' })).data?.ok, 'bad provider or token accepted')
  const wrong = (await call('hosting:add', { provider: 'VERCEL', token: 'vcp_WrongToken_zzzzzzzzzzzzzzzzzzzz' })).data
  expect(!wrong?.ok && /did not accept/.test(wrong?.error) && (await prisma.hostingConnection.count()) === 0 && (await prisma.secret.count({ where: { scope: 'hosting' } })) === 0, `refused token was saved: ${JSON.stringify(wrong)}`)
  const conn: Record<string, any> = {}
  for (const [prov, key] of [['VERCEL', 'vercel'], ['NETLIFY', 'netlify'], ['CLOUDFLARE', 'cloudflare'], ['GITHUB', 'github']] as const) {
    const r = (await call('hosting:add', { provider: prov, token: `  ${TOKENS[key]}  ` })).data
    expect(r?.ok && r.connection.tokenHint === `…${TOKENS[key]!.slice(-4)}` && r.connection.usableHere, `${prov} not connected: ${JSON.stringify(r)}`)
    conn[prov] = r?.connection
  }
  expect(conn['VERCEL']?.accountName === 'dhanu' && conn['CLOUDFLARE']?.accountName === 'Dhanu account' && conn['NETLIFY']?.accountName === 'Dhanu N', 'account names wrong')

  // Tokens: encrypted at rest, never returned, never logged.
  const secrets = await prisma.secret.findMany({ where: { scope: 'hosting' } })
  const listed = JSON.stringify((await call('hosting:list')).data)
  const audits = JSON.stringify(await prisma.auditLog.findMany({ where: { action: { startsWith: 'hosting.' } } }))
  expect(secrets.length === 4 && secrets.every((x) => !Buffer.from(x.encryptedValue).toString('latin1').includes('TestToken')), 'token stored in plain text')
  expect(!Object.values(TOKENS).some((t) => listed.includes(t) || audits.includes(t)), 'token returned or logged')

  // Resources, and linking only to something the token can see.
  const vr = (await call('hosting:resources', { id: conn['VERCEL'].id })).data
  expect(vr?.ok && vr.resources.length === 1 && vr.resources[0].id === ':prj_1' && vr.resources[0].name === 'shop', `Vercel projects wrong: ${JSON.stringify(vr)}`)
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const site = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-security-policy': "default-src 'self'; frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()' })
    res.end('ok')
  })
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', () => ok()))
  const ws = await prisma.website.create({ data: { name: 'Hosted', url: `http://127.0.0.1:${(site.address() as { port: number }).port}`, domain: '127.0.0.1', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  expect(!(await call('websites:linkHosting', { id: ws.id, connectionId: conn['VERCEL'].id, resourceId: ':prj_999' })).data?.ok, 'linked to an unknown project')

  const checkWith = async (prov: string, resourceId: string): Promise<any> => {
    expect((await call('websites:linkHosting', { id: ws.id, connectionId: conn[prov].id, resourceId })).data?.ok, `${prov} link failed`)
    return (await call('websites:check', { id: ws.id })).data
  }
  const rules = (r: any): string => (r?.findings ?? []).map((f: any) => `${f.severity}:${f.rule}`).sort().join(',')
  const v = await checkWith('VERCEL', ':prj_1')
  expect(v?.ok && rules(v) === 'HIGH:vercel-deploy-failed,HIGH:vercel-domain-misconfigured' && v.website.lastCheck.site.hosting.facts.some((f: string) => /production deployment: error/.test(f)) && v.website.hostingLink.resourceName === 'shop',
    `Vercel facts wrong: ${rules(v)} ${JSON.stringify(v?.website?.lastCheck?.site?.hosting)}`)
  const n = await checkWith('NETLIFY', 's1')
  expect(n?.ok && rules(n) === 'MEDIUM:netlify-force-https-off', `Netlify facts wrong: ${rules(n)}`)
  const c = await checkWith('CLOUDFLARE', 'z1')
  expect(c?.ok && rules(c) === 'HIGH:cf-ssl-flexible,MEDIUM:cf-always-https-off,MEDIUM:cf-min-tls-old', `Cloudflare facts wrong: ${rules(c)}`)
  const g = await checkWith('GITHUB', 'dhanu/shop')
  const gf = g?.website?.lastCheck?.site?.hosting?.facts ?? []
  expect(g?.ok && rules(g) === 'HIGH:gh-dependabot-7' && gf.some((f: string) => /Secret scanning alerts: could not read/.test(f)) && gf.includes('Open code scanning alerts: 0'), `GitHub facts wrong: ${rules(g)} ${JSON.stringify(gf)}`)
  expect([...methods].join() === 'GET' && !urls.some((u) => Object.values(TOKENS).some((t) => u.includes(t))), `not read-only or token in an address: ${[...methods]}`)

  // A revoked token is reported; a token from another computer cannot be used.
  TOKENS['cloudflare'] = 'cfTestToken_NoLongerValid_zz77'
  const t = (await call('hosting:test', { id: conn['CLOUDFLARE'].id })).data
  const stored = await prisma.hostingConnection.findUniqueOrThrow({ where: { id: conn['CLOUDFLARE'].id } })
  expect(!t?.ok && /refused/.test(t?.error) && /refused/.test(stored.lastError ?? ''), `revoked token not reported: ${JSON.stringify(t)}`)
  await prisma.secret.update({ where: { id: stored.secretId }, data: { encryptedValue: new Uint8Array(Buffer.from('not-dpapi-data')) } })
  const other = ((await call('hosting:list')).data ?? []).find((x: any) => x.id === conn['CLOUDFLARE'].id)
  const otherCheck = await checkWith('GITHUB', 'dhanu/shop')
  expect(other?.usableHere === false && /another computer/.test((await call('hosting:resources', { id: conn['CLOUDFLARE'].id })).data?.error ?? '') && otherCheck?.ok, 'undecryptable token not explained')

  // Removing: confirmation required; website unlinked; token deleted.
  expect(!(await call('hosting:remove', { id: conn['GITHUB'].id })).data?.ok, 'removed without confirmation')
  expect((await call('hosting:remove', { id: conn['GITHUB'].id, confirm: true })).data?.ok, 'remove failed')
  const after = await prisma.website.findUniqueOrThrow({ where: { id: ws.id } })
  expect(after.hostingConnectionId === null && (await prisma.secret.count({ where: { scope: 'hosting' } })) === 3 && (await prisma.auditLog.count({ where: { action: 'hosting.removed' } })) === 1, 'remove left data behind')

  // UI: dialog lists accounts, token never in the page.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !shown?.rows; i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      if (!document.querySelector('[data-testid=hosting-dialog]')) document.querySelector('[data-testid=hosting-open]')?.click();
      const d = document.querySelector('[data-testid=hosting-dialog]');
      return d ? { rows: d.querySelectorAll('[data-testid^=hosting-row-]').length, text: d.textContent, html: document.body.innerHTML } : null;
    })()`)
  }
  expect(shown?.rows === 3 && /another computer/.test(shown.text) && /…1234/.test(shown.text) && !Object.values(TOKENS).some((x) => shown.html.includes(x)), `hosting UI wrong: ${JSON.stringify({ rows: shown?.rows })}`)
  await screenshot(win, 'hosting')
  await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-testid=hosting-dialog] button')].find(b => b.textContent === 'Close')?.click()`)
  await call('auth:logout')

  api.setHostingTestRoutes(null)
  for (const x of [srv, site]) await new Promise<void>((done) => { x.closeAllConnections(); x.close(() => done()) })
  await prisma.website.deleteMany({})
  for (const h of await prisma.hostingConnection.findMany()) {
    await prisma.hostingConnection.delete({ where: { id: h.id } })
    await prisma.secret.delete({ where: { id: h.secretId } })
  }
  console.log(`SMOKE_HOSTING ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 10: optional security tools (found, verified, then used), with stand-in tools; optional live run with real ones. */
async function smokeTestTools(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs/promises')
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const tl = await import('./security/tools')
  await prisma.setting.deleteMany({ where: { key: 'security.tools' } })

  // Stand-in tools: they behave like the real ones (files in, JSON report out).
  const stamps: Record<string, string> = { gitleaks: '1:1', trivy: '2:2', zap: '3:3' }
  let glReadsEnv = false
  const calls: string[] = []
  tl.setToolTestHooks({
    locate: (key) =>
      key === 'clamav' ? null : key === 'zap' ? { path: 'C:\\fake\\java.exe', jar: 'C:\\fake\\zap-2.17.1.jar', folder: 'C:\\fake', stamp: stamps['zap']! } : { path: `C:\\fake\\${key}.exe`, stamp: stamps[key]! },
    run: async (id, _program, p) => {
      calls.push(id)
      const ok = (stdout = ''): any => ({ ok: true, exitCode: 0, stdout, stderr: '', error: null })
      const has = async (f: string): Promise<boolean> => !!(await fs.stat(join(p.target!, f)).catch(() => null))
      if (id === 'gitleaks.version') return ok('8.30.1')
      if (id === 'trivy.version') return ok('Version: 0.77.0')
      if (id === 'zap.version') return ok('ZAP 2.17.1')
      if (id === 'gitleaks.dir') {
        expect(!!p.config && /useDefault = true/.test(await fs.readFile(p.config, 'utf8')) && /\.env/.test(await fs.readFile(p.config, 'utf8')), 'Gitleaks run without DDCC settings')
        const list: any[] = []
        const g = (file: string, line: number, rule = 'stripe-access-token'): any => ({ RuleID: rule, Description: 'Stripe key', StartLine: line, File: join(p.target!, file), Match: 'REDACTED', Secret: 'REDACTED' })
        if (await has('config.js')) list.push(g('config.js', 1))
        if (await has('lib/extra.js')) list.push(g('lib/extra.js', 2, 'slack-bot-token'))
        if (glReadsEnv && (await has('.env'))) list.push(g('.env', 1))
        await fs.writeFile(p.out!, JSON.stringify(list))
        return ok()
      }
      if (id === 'trivy.config') {
        const res = (await has('Dockerfile')) ? [{ Target: 'Dockerfile', Type: 'dockerfile', Misconfigurations: [{ ID: 'DS-0002', Title: "Image user should not be 'root'", Message: 'Last USER command is root', Resolution: 'Add a USER line', Severity: 'HIGH', Status: 'FAIL', CauseMetadata: { StartLine: 2 } }] }] : []
        await fs.writeFile(p.out!, JSON.stringify({ Results: res }))
        return ok()
      }
      if (id === 'zap.autorun') {
        const plan = await fs.readFile(p.plan!, 'utf8')
        const url = JSON.parse(/urls: \[(".*?")\]/.exec(plan)![1]!)
        const dir = JSON.parse(/reportDir: (".*")/.exec(plan)![1]!)
        const file = JSON.parse(/reportFile: (".*")/.exec(plan)![1]!)
        expect(!/activeScan/.test(plan) && /type: spider/.test(plan) && /passiveScan-wait/.test(plan), 'ZAP plan is not passive-only')
        const res = await fetch(url).catch(() => null)
        const alerts = res && !res.headers.get('content-security-policy') ? [{ pluginid: '10038', alert: 'Content Security Policy (CSP) Header Not Set', riskcode: '2', solution: '<p>Set a CSP header.</p>', cweid: '693', instances: [{ uri: url, method: 'GET', evidence: '' }] }] : []
        await fs.writeFile(join(dir, file), JSON.stringify({ site: [{ '@name': url, alerts }] }))
        return ok()
      }
      return { ok: false, exitCode: 2, stdout: '', stderr: 'unexpected', error: 'unexpected' }
    }
  })

  // Permissions.
  expect(!(await call('tools:list')).ok && !(await call('tools:verify', { key: 'gitleaks' })).ok && !(await call('tools:set', { key: 'gitleaks', enabled: false })).ok, 'tools open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('tools:list')).ok && !(await call('tools:verify', { key: 'gitleaks' })).ok && !(await call('security:scanTool', { projectId: 'x', kind: 'config' })).ok && !(await call('websites:zapScan', { id: 'x' })).ok, 'normal user reached tools')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const st = async (): Promise<Record<string, any>> => Object.fromEntries(((await call('tools:list')).data?.tools ?? []).map((t: any) => [t.key, t]))
  let t = await st()
  expect(t['gitleaks']?.status === 'found' && t['gitleaks'].version === '8.30.1' && t['clamav']?.status === 'missing' && t['zap']?.status === 'found' && t['trivy']?.status === 'found', `detection wrong: ${JSON.stringify(Object.values(t).map((x: any) => [x.key, x.status, x.version]))}`)
  expect((await call('tools:list')).data?.serverSide?.some((x: any) => x.label === 'CrowdSec' && /cannot install or verify/.test(x.detail)), 'CrowdSec not explained')

  // A project with files the tools look at.
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const root = join(app.getPath('temp'), `ddcc-tools-project-${process.pid}`)
  await fs.mkdir(join(root, 'lib'), { recursive: true })
  await fs.writeFile(join(root, 'config.js'), `const key = "sk_live_${'4eC39HqLyjWDarjtT1zdp7dc'}"\n`)
  await fs.writeFile(join(root, 'lib', 'extra.js'), 'export const x = 1\n\n')
  await fs.writeFile(join(root, 'Dockerfile'), 'FROM alpine\nUSER root\n')
  const project = await prisma.project.create({ data: { name: 'Tools project', slug: `tools-project-${process.pid}`, ownerId: owner.id, rootPath: root } })

  // Not used before verification.
  const beforeVerify = (await call('security:scanSecrets', { projectId: project.id })).data
  expect(beforeVerify?.ok && !(beforeVerify.summary.tools ?? []).length && !calls.includes('gitleaks.dir'), 'Gitleaks used before verification')
  expect(/not installed and verified/.test((await call('security:scanTool', { projectId: project.id, kind: 'config' })).data?.error ?? ''), 'Trivy check ran before verification')

  // Verification is a real run on DDCC's own test.
  glReadsEnv = true
  const bad = (await call('tools:verify', { key: 'gitleaks' })).data
  expect(!bad?.ok && /\.env/.test(bad?.error ?? '') && bad.tool?.status === 'failed', `a Gitleaks that reads .env files was accepted: ${JSON.stringify(bad)}`)
  glReadsEnv = false
  const good = (await call('tools:verify', { key: 'gitleaks' })).data
  expect(good?.ok && good.tool.status === 'verified' && /test key/.test(good.detail), `Gitleaks verification failed: ${JSON.stringify(good)}`)
  expect((await prisma.auditLog.count({ where: { action: 'security.toolVerified', targetId: 'gitleaks' } })) === 2, 'verification not audit-logged')

  // Used in "Secrets in files", without double-reporting what DDCC already found.
  const withGl = (await call('security:scanSecrets', { projectId: project.id })).data
  const glRules = withGl?.findings?.filter((f: any) => f.rule.startsWith('gitleaks-')) ?? []
  const atConfig = withGl?.findings?.filter((f: any) => f.file === 'config.js' && f.line === 1) ?? []
  expect(withGl?.ok && withGl.summary.tools.includes('Gitleaks') && glRules.some((f: any) => f.file === 'lib/extra.js' && f.severity === 'CRITICAL') && atConfig.length === 1,
    `Gitleaks results wrong: ${JSON.stringify(withGl?.findings?.map((f: any) => [f.rule, f.file, f.line]))}`)

  // A changed program must be verified again; switched off means not used.
  stamps['gitleaks'] = '9:9'
  t = await st()
  const ranBefore = calls.filter((c) => c === 'gitleaks.dir').length
  const changed = (await call('security:scanSecrets', { projectId: project.id })).data
  expect(t['gitleaks']?.status === 'changed' && changed?.ok && !(changed.summary.tools ?? []).length && calls.filter((c) => c === 'gitleaks.dir').length === ranBefore, 'changed Gitleaks still used')
  stamps['gitleaks'] = '1:1'
  expect((await call('tools:set', { key: 'gitleaks', enabled: false })).data?.ok, 'switch off failed')
  const off = (await call('security:scanSecrets', { projectId: project.id })).data
  expect(off?.ok && !(off.summary.tools ?? []).length, 'switched-off Gitleaks used')
  await call('tools:set', { key: 'gitleaks', enabled: true })

  // Locations: only the right file names.
  expect(!(await call('tools:set', { key: 'gitleaks', path: 'gitleaks.exe' })).data?.ok && !(await call('tools:set', { key: 'gitleaks', path: 'C:\\Windows\\notepad.exe' })).data?.ok &&
    !(await call('tools:set', { key: 'nmap', path: 'C:\\x.exe' })).data?.ok, 'bad tool location accepted')

  // Trivy: config files check.
  expect((await call('tools:verify', { key: 'trivy' })).data?.ok, 'Trivy verification failed')
  const cfg = (await call('security:scanTool', { projectId: project.id, kind: 'config' })).data
  expect(cfg?.ok && cfg.findings.some((f: any) => f.rule === 'trivy-ds-0002' && f.severity === 'HIGH' && f.file === 'Dockerfile' && f.line === 2) && (await prisma.securityScan.count({ where: { projectId: project.id, kind: 'config' } })) === 1,
    `config check wrong: ${JSON.stringify(cfg).slice(0, 300)}`)
  expect(/ClamAV is not installed/.test((await call('security:scanTool', { projectId: project.id, kind: 'malware' })).data?.error ?? '') && !(await call('tools:verify', { key: 'clamav' })).data?.ok, 'malware check without ClamAV')

  // ZAP: verification against a local test page, then a passive scan of an owned site.
  expect((await call('tools:verify', { key: 'zap' })).data?.ok, 'ZAP verification failed')
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<a href="/x">x</a>')
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()))
  const site = await prisma.website.create({ data: { name: 'ZAP site', url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, domain: '127.0.0.1', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  const zap = (await call('websites:zapScan', { id: site.id })).data
  const row = (await call('websites:list', {})).data?.find((x: any) => x.id === site.id)
  expect(zap?.ok && zap.findings.some((f: any) => f.rule === 'zap-10038' && f.severity === 'MEDIUM') && row?.lastZap?.counts.MEDIUM === 1 && row.lastCheck === null, `ZAP scan wrong: ${JSON.stringify(zap).slice(0, 300)}`)

  // Install help reuses the System tab's confirmed winget install.
  const plan = (await call('runtimes:fixPlan', { key: 'clamav' })).data
  expect(plan?.ok && plan.plan.downloadUrl.startsWith('https://') && plan.plan.status === 'missing' && (plan.plan.install?.packageId === 'Cisco.ClamAV') && plan.plan.steps.some((x: string) => /freshclam/.test(x)), `ClamAV install help wrong: ${JSON.stringify(plan).slice(0, 300)}`)
  expect((await call('system:runtimes')).data?.runtimes?.length === 10, 'security tools leaked into the System tab list')

  // UI.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.gl && shown.cfg); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      const q = (s) => document.querySelector(s)?.textContent ?? '';
      return { gl: q('[data-testid=tool-gitleaks] [data-testid=tool-status]'), clam: q('[data-testid=tool-clamav] [data-testid=tool-status]'), crowd: q('[data-testid=tools-section]'),
        cfg: q('[data-testid="scan-project-${project.id}"] [data-testid=scan-config]'), mal: q('[data-testid="scan-project-${project.id}"] [data-testid=scan-malware]') };
    })()`)
  }
  expect(/Verified/.test(shown?.gl) && /Not installed/.test(shown.clam) && /CrowdSec/.test(shown.crowd) && /with Trivy/.test(shown.cfg) && /Needs ClamAV/.test(shown.mal), `tools UI wrong: ${JSON.stringify(shown).slice(0, 400)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=tools-section]')?.scrollIntoView()`)
  await screenshot(win, 'tools')

  // Optional: the real tools (DDCC_GITLEAKS_EXE / DDCC_TRIVY_EXE point to downloaded programs).
  tl.setToolTestHooks({})
  for (const [key, envName] of [['gitleaks', 'DDCC_GITLEAKS_EXE'], ['trivy', 'DDCC_TRIVY_EXE']] as const) {
    const exe = process.env[envName]
    if (!exe) continue
    expect((await call('tools:set', { key, path: exe })).data?.ok, `${key}: location not accepted`)
    const live = (await call('tools:verify', { key })).data
    console.log(`SMOKE_TOOLSLIVE ${key} ${live?.ok ? 'ok' : 'issues'} ${live?.ok ? live.detail : live?.error}`)
    expect(live?.ok, `${key} live verification failed: ${live?.error}`)
    if (live?.ok) {
      const r = key === 'gitleaks' ? (await call('security:scanSecrets', { projectId: project.id })).data : (await call('security:scanTool', { projectId: project.id, kind: 'config' })).data
      expect(r?.ok && (key === 'gitleaks' ? r.summary.tools.includes('Gitleaks') : r.findings.some((f: any) => /ds-?0*2$/.test(f.rule))), `${key} live run wrong: ${JSON.stringify(r).slice(0, 300)}`)
    }
  }
  await call('auth:logout')

  await new Promise<void>((done) => { srv.closeAllConnections(); srv.close(() => done()) })
  await prisma.website.deleteMany({})
  await prisma.project.delete({ where: { id: project.id } })
  await fs.rm(root, { recursive: true, force: true })
  await prisma.setting.deleteMany({ where: { key: 'security.tools' } })
  console.log(`SMOKE_TOOLS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 9: Monitor / Protection / Repair modes and prepared fixes. */
async function smokeTestModes(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const rep = await import('./websites/repair')
  const al = await import('./security/alerts')

  // Prepared fixes on their own.
  const F = (rule: string, severity = 'MEDIUM', title = rule): any => ({ id: rule, severity, rule, title, file: null, line: null, evidence: null, recommendation: `advice for ${rule}`, isNew: true })
  const fs1 = [F('csp-missing'), F('clickjacking'), F('nosniff-missing', 'LOW'), F('hsts-missing'), F('referrer-missing', 'LOW'), F('cookie-sid'), F('spf-missing', 'LOW'), F('caa-missing', 'INFO'), F('weird-rule', 'HIGH', 'Strange thing'), F('site-down', 'HIGH')]
  const summary: any = { ssl: { issuer: 'R11' }, domain: { domain: 'shop.test', registrar: 'Example Registrar' }, dns: { domain: 'shop.test', records: { MX: [] } } }
  const plan = (hosting: string | null): import('../shared/websites').RepairPlan => rep.buildRepairPlan({ id: 'w', name: 'Shop', url: 'https://shop.test', hosting }, new Date(), summary, fs1)
  const v = plan('Vercel')
  const vh = v.steps.find((x) => x.key === 'headers')
  let vjson: any = null
  try { vjson = JSON.parse(vh?.snippet?.code ?? '') } catch { /* checked below */ }
  const vkeys = vjson?.headers?.[0]?.headers?.map((h: any) => h.key).sort().join() ?? ''
  expect(vh?.snippet?.file === 'vercel.json' && vkeys === 'Content-Security-Policy-Report-Only,Referrer-Policy,Strict-Transport-Security,X-Content-Type-Options,X-Frame-Options', `Vercel header fix wrong: ${vkeys}`)
  expect(v.steps.reduce((n, x) => n + x.fixes.length, 0) === fs1.length, 'a finding was left out or used twice')
  expect(v.steps[0]!.severity === 'HIGH' && v.steps.some((x) => x.key === 'availability') && v.steps.some((x) => x.key === 'other-weird-rule' && x.steps[0] === 'advice for weird-rule'), 'order or fallback wrong')
  expect(/v=spf1 -all/.test(v.steps.find((x) => x.key === 'spf')?.snippet?.code ?? '') && /CAA\s+0 issue "letsencrypt\.org"/.test(v.steps.find((x) => x.key === 'caa')?.snippet?.code ?? ''), 'DNS fixes wrong')
  expect(plan('Netlify').steps.find((x) => x.key === 'headers')?.snippet?.file === '_headers' && /^\/\*\n  Strict-Transport-Security: max-age=31536000/.test(plan('Cloudflare Pages').steps.find((x) => x.key === 'headers')!.snippet!.code), '_headers fix wrong')
  expect(/Header always set X-Frame-Options "SAMEORIGIN"/.test(plan('Shared hosting').steps.find((x) => x.key === 'headers')?.snippet?.code ?? '') &&
    /add_header X-Frame-Options "SAMEORIGIN" always;/.test(plan('VPS').steps.find((x) => x.key === 'headers')?.snippet?.code ?? '') && /cannot send custom headers/.test(plan('GitHub Pages').steps.find((x) => x.key === 'headers')?.snippet?.label ?? ''),
    'server header fixes wrong')

  // A local site whose answers can be changed.
  let headers: Record<string, string> = {}
  let cookie: string | null = null
  const srv = http.createServer((_req, res) => {
    if (cookie) res.setHeader('set-cookie', cookie)
    res.writeHead(200, headers)
    res.end('ok')
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()))
  const port = (srv.address() as { port: number }).port
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const site = await prisma.website.create({ data: { name: 'Mode site', url: `http://127.0.0.1:${port}`, domain: '127.0.0.1', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  const other = await prisma.website.create({ data: { name: 'Plain monitor', url: `http://localhost:${port}`, domain: 'localhost', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  await prisma.notification.deleteMany({ where: { category: 'security' } })

  // Permissions.
  expect(!(await call('websites:setMode', { id: site.id, mode: 'REPAIR' })).ok && !(await call('websites:repairPlan', { id: site.id })).ok, 'modes open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('websites:setMode', { id: site.id, mode: 'REPAIR' })).ok && !(await call('websites:repairPlan', { id: site.id })).ok, 'normal user changed a mode')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  const row0 = (await call('websites:list', {})).data?.find((x: any) => x.id === site.id)
  expect(row0?.mode === 'MONITOR', `new site not in Monitor mode: ${row0?.mode}`)
  // Monitor: medium findings do not alert.
  const c1 = (await call('websites:check', { id: site.id })).data
  expect(c1?.ok && c1.findings.some((f: any) => f.rule === 'csp-missing') && (await prisma.notification.count({ where: { category: 'security' } })) === 0, `Monitor mode alerted medium findings or check failed: ${JSON.stringify(c1).slice(0, 200)}`)
  expect(!(await call('websites:setMode', { id: site.id, mode: 'AUTO' })).data?.ok && !(await call('websites:repairPlan', { id: site.id })).data?.ok, 'bad mode accepted or repair plan shown in Monitor mode')

  // Protection: a new medium finding alerts.
  expect((await call('websites:setMode', { id: site.id, mode: 'PROTECTION' })).data?.ok, 'Protection mode not set')
  cookie = 'session_id=abc123; Path=/'
  const c2 = (await call('websites:check', { id: site.id })).data
  const medAlert = await prisma.notification.findFirst({ where: { category: 'security', source: `website:${site.id}` } })
  expect(c2?.ok && /1 new medium finding/.test(medAlert?.title ?? ''), `Protection mode did not alert a new medium finding: ${medAlert?.title}`)

  // Repair: prepared fixes for the real findings, then verify after "applying" them.
  expect((await call('websites:setMode', { id: site.id, mode: 'REPAIR' })).data?.ok, 'Repair mode not set')
  expect((await prisma.auditLog.count({ where: { action: 'website.modeChanged', targetId: site.id } })) === 2, 'mode changes not audit-logged')
  const p1 = (await call('websites:repairPlan', { id: site.id })).data
  const hs = p1?.plan?.steps.find((x: any) => x.key === 'headers')
  expect(p1?.ok && /add_header X-Frame-Options "SAMEORIGIN" always;/.test(hs?.snippet?.code ?? '') && /Content-Security-Policy-Report-Only/.test(hs.snippet.code) && p1.plan.steps.some((x: any) => x.key === 'cookies' && x.fixes.length === 1),
    `repair plan wrong: ${JSON.stringify(p1).slice(0, 400)}`)
  const unchanged = await prisma.website.findUniqueOrThrow({ where: { id: site.id } })
  expect(unchanged.url === site.url, 'repair plan changed the site record')
  headers = { 'content-security-policy': "default-src 'self'; frame-ancestors 'self'", 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=()' }
  cookie = 'session_id=abc123; Path=/; HttpOnly; SameSite=Lax'
  const c3 = (await call('websites:check', { id: site.id })).data
  const p2 = (await call('websites:repairPlan', { id: site.id })).data
  expect(c3?.ok && c3.findings.length === 0 && p2?.ok && p2.plan.steps.length === 0, `after fixes: ${c3?.findings?.map((f: any) => f.rule)} steps=${p2?.plan?.steps?.length}`)

  // Scheduler: with automatic checks off, Protection / Repair sites are still checked every 15 minutes; Monitor sites are not.
  await prisma.setting.deleteMany({ where: { key: 'security.alerts' } })
  al.setSchedulerRunner({ checkWebsite: (id) => checkWebsite(null, { id }), scanProject: async () => undefined })
  const before = await prisma.securityScan.count({ where: { websiteId: other.id } })
  expect((await al.runDueChecks(new Date(Date.now() + 5 * 60000))).websites === 0, 'protected site checked before 15 minutes')
  const r = await al.runDueChecks(new Date(Date.now() + 16 * 60000))
  expect(r.websites === 1 && (await prisma.securityScan.count({ where: { websiteId: other.id } })) === before, `scheduler modes wrong: ${JSON.stringify(r)}`)

  // UI: mode on the card, repair plan in Details.
  headers = {}
  await call('websites:check', { id: site.id })
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.repair && /headers/.test(shown.steps)); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      const card = document.querySelector('[data-testid="website-card-127.0.0.1"]');
      const mode = card?.querySelector('[data-testid=website-mode]')?.value ?? '';
      if (card && !document.querySelector('[data-testid=website-details]')) card.querySelector('[data-testid=website-details-open]')?.click();
      const repair = document.querySelector('[data-testid=website-repair]')?.textContent ?? '';
      const steps = [...document.querySelectorAll('[data-testid^=repair-step-]')].map(e => e.getAttribute('data-testid')).join(',');
      const otherMode = document.querySelector('[data-testid="website-card-localhost"] [data-testid=website-mode]')?.value ?? '';
      return { mode, otherMode, repair, steps, snippet: document.querySelector('[data-testid=repair-snippet]')?.textContent ?? '' };
    })()`)
  }
  expect(shown?.mode === 'REPAIR' && shown.otherMode === 'MONITOR' && /does not change your site/.test(shown.repair) && /repair-step-headers/.test(shown.steps) && /add_header/.test(shown.snippet), `modes UI wrong: ${JSON.stringify(shown).slice(0, 400)}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=website-repair]')?.scrollIntoView()`)
  await screenshot(win, 'repair-plan')
  await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-testid=website-details] button')].find(b => b.textContent === 'Close')?.click()`)
  await call('auth:logout')

  await new Promise<void>((done) => { srv.closeAllConnections(); srv.close(() => done()) })
  await prisma.website.deleteMany({})
  await prisma.notification.deleteMany({ where: { category: 'security' } })
  console.log(`SMOKE_MODES ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 8: security reports (HTML, CSV, PDF) from saved results. */
async function smokeTestReports(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const fs = await import('node:fs/promises')
  const prisma = (await import('./database/client')).getPrisma()
  const rp = await import('./security/reports')
  const dir = join(app.getPath('temp'), `ddcc-reports-${process.pid}`)
  await fs.mkdir(dir, { recursive: true })
  rp.setReportTestDir(dir)

  // A website with a saved check (no network needed), including text that must not run in HTML or as a spreadsheet formula.
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const site = await prisma.website.create({ data: { name: 'Report <Shop>', url: 'https://report.test', domain: 'report.test', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  const summary = { counts: { CRITICAL: 0, HIGH: 1, MEDIUM: 1, LOW: 0, INFO: 0 }, filesChecked: 0, truncated: false, newCount: 2, resolvedCount: 0,
    site: { status: 'up', statusCode: 200, responseMs: 120, totalMs: 130, finalUrl: 'https://report.test/', redirects: [], https: 'ok', httpsDetail: null, headers: [{ name: 'HSTS', present: true, ok: true, value: null }, { name: 'CSP', present: false, ok: false, value: null }], cookies: 0, error: null,
      ssl: { valid: true, error: null, subject: 'report.test', issuer: 'R11', validFrom: null, validTo: '2027-03-01T00:00:00.000Z', daysLeft: 70, altNames: [], protocol: 'TLSv1.3' } } }
  await prisma.securityScan.create({ data: { kind: 'website', websiteId: site.id, ok: true, summary: summary as never, findings: { create: [
    { severity: 'HIGH', rule: 'x-test', title: '=HYPERLINK("http://evil")', file: 'https://report.test/', evidence: '<script>alert(1)</script>', recommendation: 'Fix it', fingerprint: 'r1' },
    { severity: 'MEDIUM', rule: 'csp-missing', title: 'No Content-Security-Policy', file: null, evidence: null, recommendation: 'Add a CSP', fingerprint: 'r2' }
  ] } } })

  // Permissions.
  expect(!(await call('reports:export', { scope: 'all', format: 'html' })).ok, 'report saved while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('reports:export', { scope: 'all', format: 'html' })).ok, 'normal user saved a report')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  expect(!(await call('reports:export', { scope: 'all', format: 'docx' })).data?.ok && !(await call('reports:export', { scope: 'website', id: 'nope', format: 'html' })).data?.ok &&
    !(await call('reports:export', { scope: 'project', format: 'csv' })).data?.ok, 'bad report request accepted')

  const html = (await call('reports:export', { scope: 'website', id: site.id, format: 'html' })).data
  const htmlText = html?.ok ? await fs.readFile(html.path, 'utf8') : ''
  expect(html?.ok && html.findings === 2 && html.path.startsWith(dir) && /Report &lt;Shop&gt;/.test(htmlText) && /&lt;script&gt;alert\(1\)&lt;\/script&gt;/.test(htmlText) && !/<script/i.test(htmlText) &&
    /default-src 'none'/.test(htmlText) && /70 days left/.test(htmlText) && /1 of 2 in place/.test(htmlText) && /2 open finding/.test(htmlText),
    `HTML report wrong: ${JSON.stringify(html)} ${htmlText.slice(0, 200)}`)
  const csv = (await call('reports:export', { scope: 'website', id: site.id, format: 'csv' })).data
  const csvText = csv?.ok ? await fs.readFile(csv.path, 'utf8') : ''
  const lines = csvText.replace(/^\ufeff/, '').trim().split('\r\n')
  expect(csv?.ok && csvText.startsWith('\ufeff') && lines.length === 3 && /^"Type","Name","Severity"/.test(lines[0]!) && lines[1]!.includes(`"'=HYPERLINK(""http://evil"")"`) && /"High"/.test(lines[1]!) && /"Medium"/.test(lines[2]!),
    `CSV report wrong: ${csvText.slice(0, 400)}`)
  const pdf = (await call('reports:export', { scope: 'all', format: 'pdf' })).data
  const pdfBytes = pdf?.ok ? await fs.readFile(pdf.path) : Buffer.alloc(0)
  expect(pdf?.ok && pdfBytes.subarray(0, 5).toString() === '%PDF-' && pdfBytes.length > 5000 && pdf.findings >= 2, `PDF report wrong: ${JSON.stringify(pdf)} ${pdfBytes.length}`)
  expect((await prisma.auditLog.count({ where: { action: 'security.reportExported' } })) === 3, 'reports not audit-logged')
  expect((await call('reports:show', { path: html.path })).data?.ok && !(await call('reports:show', { path: 'C:\\Windows\\notepad.exe' })).data?.ok, 'show-in-folder check wrong')

  // UI: Security tab › Reports › Save HTML.
  await win.webContents.reload()
  let result = ''
  for (let i = 0; i < 360 && !/Saved/.test(result); i++) {
    await new Promise((res) => setTimeout(res, 250))
    result = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      const btn = document.querySelector('[data-testid=report-save-html]');
      const out = document.querySelector('[data-testid=report-result]')?.textContent ?? '';
      if (btn && !out && !btn.disabled && !window.__reportClicked) { window.__reportClicked = true; btn.click(); }
      return out;
    })()`)
  }
  expect(/Saved .*\.html \(\d+ finding/.test(result), `report UI wrong: ${result}`)
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=reports-section]')?.scrollIntoView()`)
  await screenshot(win, 'reports')
  await call('auth:logout')

  rp.setReportTestDir(null)
  await fs.rm(dir, { recursive: true, force: true })
  await prisma.website.deleteMany({})
  console.log(`SMOKE_REPORTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 7: alerts (no repeats, rule switches) and the automatic check schedule. */
async function smokeTestAlerts(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const al = await import('./security/alerts')
  await prisma.notification.deleteMany({ where: { category: 'security' } })
  await prisma.setting.deleteMany({ where: { key: 'security.alerts' } })

  // Permissions: administrators only.
  expect(!(await call('alerts:centre')).ok && !(await call('alerts:saveSettings', { websiteInterval: 15 })).ok, 'alerts open while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('alerts:centre')).ok && !(await call('alerts:saveSettings', { websiteInterval: 15 })).ok && !(await call('alerts:markRead', {})).ok, 'normal user reached alerts')
  await call('auth:logout')
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })

  // Settings: defaults (everything automatic is off), validation, saving, audit.
  const c0 = (await call('alerts:centre')).data
  expect(c0?.settings.websiteInterval === 0 && c0.settings.projectInterval === 0 && Object.values(c0.settings.rules).every((v) => v === true) && c0.alerts.length === 0, `defaults wrong: ${JSON.stringify(c0?.settings)}`)
  expect(!(await call('alerts:saveSettings', { websiteInterval: 7 })).data?.ok && !(await call('alerts:saveSettings', { projectInterval: 5 })).data?.ok, 'odd interval accepted')
  expect((await call('alerts:saveSettings', { websiteInterval: 15, rules: { dnsChange: false } })).data?.ok, 'settings not saved')
  const c1 = (await call('alerts:centre')).data
  expect(c1?.settings.websiteInterval === 15 && c1.settings.rules.dnsChange === false && c1.settings.rules.siteDown === true && c1.settings.projectInterval === 0, `saved settings wrong: ${JSON.stringify(c1?.settings)}`)
  expect((await prisma.auditLog.count({ where: { action: 'security.alertSettings' } })) === 1, 'settings change not audit-logged')

  // Alert rules on their own (made-up check results).
  const base: import('../shared/websites').SiteCheckSummary = { status: 'up', statusCode: 200, responseMs: 80, totalMs: 90, finalUrl: 'https://a.test/', redirects: [], https: 'ok', httpsDetail: null, headers: [], cookies: 0, error: null } as never
  const ssl = (days: number, validTo = '2027-01-01T00:00:00.000Z'): any => ({ valid: true, error: null, subject: 'a.test', issuer: 'R11', validFrom: null, validTo, daysLeft: days, altNames: [], protocol: 'TLSv1.3' })
  // A fixed expiry date: the same registration seen on different days (a new date would mean it was renewed).
  const dom = (days: number, expires = '2027-02-01T00:00:00.000Z'): any => ({ domain: 'a.test', available: true, registrar: 'Reg', created: null, expires, daysLeft: days, status: [], note: null })
  const site = { id: 'site-a', name: 'Site A' }
  const n = (prev: any, now: any, scan: string, findings: any[] = []): Promise<number> => al.alertAfterWebsiteCheck(site, scan, prev, now, findings)
  expect((await n(base, { ...base, status: 'down', statusCode: null, error: 'Connection refused' }, 's1')) === 1, 'down not alerted')
  expect((await n({ ...base, status: 'down' }, { ...base, status: 'down' }, 's2')) === 0, 'down alerted twice in one outage')
  expect((await n({ ...base, status: 'down' }, base, 's3')) === 1, 'back up not alerted')
  expect((await n(base, base, 's4')) === 0, 'healthy check alerted')
  expect((await n(base, { ...base, ssl: ssl(10) }, 's5')) === 1 && (await n(base, { ...base, ssl: ssl(9) }, 's6')) === 0 && (await n(base, { ...base, ssl: ssl(6) }, 's7')) === 1, 'certificate expiry levels wrong')
  expect((await n(base, { ...base, ssl: ssl(5, '2028-01-01T00:00:00.000Z') }, 's8')) === 1, 'renewed certificate not treated as new')
  expect((await n(base, { ...base, ssl: { ...ssl(40), valid: false, error: 'Self-signed certificate' } }, 's9')) === 1, 'invalid certificate not alerted')
  expect((await n(base, { ...base, domain: dom(25) }, 's10')) === 1 && (await n(base, { ...base, domain: dom(24) }, 's11')) === 0 && (await n(base, { ...base, domain: dom(45) }, 's12')) === 0, 'domain expiry levels wrong')
  const dnsNow: any = { domain: 'a.test', records: {}, spf: null, dmarc: null, changes: [{ type: 'A', added: ['203.0.113.1'], removed: ['192.0.2.1'] }], error: null, via: null }
  expect((await n(base, { ...base, dns: dnsNow }, 's13')) === 0, 'DNS change alerted while switched off')
  await call('alerts:saveSettings', { rules: { dnsChange: true } })
  expect((await n(base, { ...base, dns: dnsNow }, 's14')) === 1, 'DNS change not alerted')
  const f = (o: any): any => ({ id: 'x', severity: 'HIGH', rule: 'csp-missing', title: 'No CSP', file: null, line: null, evidence: '', recommendation: '', isNew: true, ...o })
  expect((await n(base, base, 's15', [f({}), f({ severity: 'LOW' })])) === 1 && (await n(base, base, 's16', [f({ isNew: false })])) === 0 && (await n(base, base, 's17', [f({ rule: 'ssl-expiring' })])) === 0,
    'new serious website findings wrong')
  expect((await al.alertAfterProjectScan({ id: 'p1', name: 'Shop' }, 'secrets', 'ps1', [f({ severity: 'CRITICAL', title: 'AWS key' })])) === 1 &&
    (await al.alertAfterProjectScan({ id: 'p1', name: 'Shop' }, 'packages', 'ps2', [f({ isNew: false })])) === 0, 'project scan alerts wrong')
  const dbAlerts = await prisma.notification.findMany({ where: { category: 'security' } })
  expect(dbAlerts.length === 10 && dbAlerts.every((a) => a.userId === null && !!a.dedupeKey) && dbAlerts.some((a) => a.level === 'ERROR' && /Site A is down/.test(a.title) && a.source === 'website:site-a') &&
    dbAlerts.some((a) => a.level === 'INFO' && /back up/.test(a.title)) && dbAlerts.some((a) => /AWS key/.test(a.message) && a.source === 'project:p1'), `stored alerts wrong: ${dbAlerts.length} ${dbAlerts.map((a) => a.title).join(' | ')}`)

  // Scheduler with a real local site: due checks run without a signed-in user, then not again until the interval has passed.
  let up = true
  const srv = http.createServer((_req, res) => {
    res.writeHead(200)
    res.end('ok')
  })
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()))
  const port = (srv.address() as { port: number }).port
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const ws = await prisma.website.create({ data: { name: 'Local', url: `http://127.0.0.1:${port}`, domain: '127.0.0.1', ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id } })
  let projectRuns = 0
  al.setSchedulerRunner({ checkWebsite: (id) => checkWebsite(null, { id }), scanProject: async () => void projectRuns++ })
  const t0 = new Date()
  const r1 = await al.runDueChecks(t0)
  const scans = await prisma.securityScan.findMany({ where: { websiteId: ws.id } })
  const audit = await prisma.auditLog.findFirst({ where: { action: 'website.checked', targetId: ws.id } })
  expect(r1.websites === 1 && r1.projects === 0 && scans.length === 1 && scans[0]!.createdById === null && audit?.actorId === null && (audit?.details as any)?.scheduled === true,
    `first automatic run wrong: ${JSON.stringify(r1)} scans=${scans.length} audit=${JSON.stringify(audit)}`)
  expect((await al.runDueChecks(new Date(t0.getTime() + 5 * 60000))).websites === 0, 'site checked again before the interval')
  expect((await al.runDueChecks(new Date(Date.now() + 16 * 60000))).websites === 1, 'site not checked after the interval')
  up = false
  await new Promise<void>((done) => { srv.closeAllConnections(); srv.close(() => done()) })
  const r3 = await al.runDueChecks(new Date(Date.now() + 32 * 60000))
  const downAlert = await prisma.notification.findFirst({ where: { source: `website:${ws.id}`, level: 'ERROR' } })
  expect(!up && r3.websites === 1 && /Local is down/.test(downAlert?.title ?? ''), `scheduled check did not alert a down site: ${JSON.stringify(r3)} ${downAlert?.title}`)
  await call('alerts:saveSettings', { websiteInterval: 0, projectInterval: 1440 })
  const projects = await prisma.project.count()
  const r4 = await al.runDueChecks(new Date(Date.now() + 60 * 60000))
  expect(r4.websites === 0 && r4.projects === Math.min(projects, 5) && projectRuns === r4.projects, `project schedule wrong: ${JSON.stringify(r4)} projects=${projects} runs=${projectRuns}`)
  await call('alerts:saveSettings', { websiteInterval: 15, projectInterval: 0 })

  // Centre: list, unread, mark read.
  const c2 = (await call('alerts:centre')).data
  expect(c2?.alerts.length === 11 && c2.unread === 11 && c2.scheduler.lastRunAt && !c2.scheduler.lastError, `centre wrong: ${c2?.alerts.length} unread=${c2?.unread} ${JSON.stringify(c2?.scheduler)}`)
  await call('alerts:markRead', { ids: [c2.alerts[0].id] })
  expect((await call('alerts:centre')).data?.unread === 10, 'single alert not marked read')

  // UI: Security tab section, Websites tab status line.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.section && shown.select === '15'); i++) {
    await new Promise((res) => setTimeout(res, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Security');
      if (tab && !document.querySelector('[data-testid=security-panel]')) tab.click();
      return { section: document.querySelector('[data-testid=alerts-section]')?.textContent ?? '', select: document.querySelector('[data-testid=alerts-website-interval]')?.value ?? '',
        dns: document.querySelector('[data-testid=alerts-rule-dnsChange]')?.checked ?? null };
    })()`)
  }
  expect(/10 unread/.test(shown?.section) && /Local is down/.test(shown.section) && shown.select === '15' && shown.dns === true, `alerts section wrong: ${JSON.stringify(shown).slice(0, 300)}`)
  await screenshot(win, 'alerts')
  await win.webContents.executeJavaScript(`document.querySelector('[data-testid=alerts-read-all]')?.click()`)
  let unread = -1
  for (let i = 0; i < 40 && unread !== 0; i++) {
    await new Promise((res) => setTimeout(res, 250))
    unread = (await call('alerts:centre')).data?.unread
  }
  expect(unread === 0, 'Mark all as read did not work')
  let status = ''
  for (let i = 0; i < 80 && !/Every 15 minutes/.test(status); i++) {
    await new Promise((res) => setTimeout(res, 250))
    status = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      return document.querySelector('[data-testid=website-auto-status]')?.textContent ?? '';
    })()`)
  }
  expect(/Every 15 minutes/.test(status), `websites tab status wrong: ${status}`)
  await call('auth:logout')

  await prisma.website.deleteMany({})
  await prisma.notification.deleteMany({ where: { category: 'security' } })
  await prisma.setting.deleteMany({ where: { key: 'security.alerts' } })
  console.log(`SMOKE_ALERTS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 12 step 5: website checks (status, timing, http→https, security headers, cookies) with history. */
async function smokeTestSiteChecks(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const http = await import('node:http')
  const prisma = (await import('./database/client')).getPrisma()
  const sc = await import('./websites/site-check')

  // Header review on its own.
  const good = {
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'content-security-policy': "default-src 'self'; frame-ancestors 'self'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=()',
    server: 'nginx'
  }
  const g = sc.analyseHeaders(new Headers(good), true, 'Vercel')
  expect(g.hits.length === 0 && g.results.length === 6 && g.results.every((r) => r.ok), `good headers flagged: ${JSON.stringify(g.hits.map((h) => h.rule))}`)
  const weak = sc.analyseHeaders(new Headers({ 'strict-transport-security': 'max-age=600', 'content-security-policy': "script-src 'self' 'unsafe-inline'", 'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'unsafe-url', 'permissions-policy': 'camera=()', 'x-powered-by': 'PHP/8.1.2' }), true, 'VPS')
  expect(weak.hits.map((h) => h.rule).sort().join() === 'csp-unsafe-inline,hsts-short,referrer-unsafe,version-x-powered-by', `weak headers: ${weak.hits.map((h) => h.rule)}`)
  const vercelHint = sc.analyseHeaders(new Headers({}), true, 'Vercel').hits.find((h) => h.rule === 'hsts-missing')?.recommendation ?? ''
  expect(/vercel\.json/.test(vercelHint), 'hosting-specific advice missing')
  const ck = new Headers()
  ck.append('set-cookie', 'session_id=TOPSECRET999; Path=/')
  ck.append('set-cookie', 'theme=dark; Secure; HttpOnly; SameSite=Lax')
  const cookieHits = sc.analyseHeaders(ck, true, null).hits.filter((h) => h.rule.startsWith('cookie-'))
  expect(cookieHits.length === 1 && cookieHits[0]!.severity === 'MEDIUM' && /Secure, HttpOnly, SameSite/.test(cookieHits[0]!.title) && !JSON.stringify(cookieHits).includes('TOPSECRET999'),
    `cookie check wrong: ${JSON.stringify(cookieHits)}`)
  expect(sc.analyseHeaders(new Headers({}), false, null).results.every((r) => r.name !== 'Strict-Transport-Security'), 'HSTS required on plain http')

  // Local stand-in websites. Each records the requests it gets.
  const requests: Array<{ method: string; ua: string; url: string }> = []
  let badFixed = false
  const serve = (handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void): Promise<{ port: number; close: () => Promise<void> }> =>
    new Promise((resolve) => {
      const s = http.createServer((req, res) => {
        requests.push({ method: req.method ?? '', ua: String(req.headers['user-agent'] ?? ''), url: req.url ?? '' })
        handler(req, res)
      })
      s.listen(0, '127.0.0.1', () =>
        resolve({ port: (s.address() as { port: number }).port, close: () => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()) }) })
      )
    })
  const goodSite = await serve((req, res) => {
    if (req.url === '/old') {
      res.writeHead(308, { location: '/' })
      return res.end()
    }
    res.writeHead(200, { ...good, 'set-cookie': 'session=SECRETVALUE1; Secure; HttpOnly; SameSite=Lax', 'content-type': 'text/html' })
    res.end('<h1>ok</h1>')
  })
  const goodHttp = await serve((req, res) => {
    res.writeHead(301, { location: `https://good.test${req.url}` })
    res.end()
  })
  const badSite = await serve((_req, res) => {
    if (badFixed) res.writeHead(200, { ...good, 'set-cookie': 'sessionid=TOPSECRET123; Secure; HttpOnly; SameSite=Strict' })
    else res.writeHead(200, { server: 'nginx/1.18.0', 'set-cookie': 'sessionid=TOPSECRET123; Path=/' })
    res.end('hello')
  })
  const badHttp = await serve((req, res) => {
    if (badFixed) res.writeHead(301, { location: `https://bad.test${req.url}` })
    else res.writeHead(200, { 'content-type': 'text/html' })
    res.end()
  })
  const downSite = await serve((_req, res) => {
    res.writeHead(503)
    res.end('maintenance')
  })
  const privateSite = await serve((_req, res) => {
    res.writeHead(401, { ...good, 'www-authenticate': 'Basic realm="staging"' })
    res.end()
  })
  const plainSite = await serve((_req, res) => {
    res.writeHead(200, { 'content-security-policy': "default-src 'self'", 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()' })
    res.end()
  })
  const closed = await serve(() => undefined)
  const closedUrl = `http://127.0.0.1:${closed.port}`
  await closed.close()
  const at = (p: { port: number }): string => `http://127.0.0.1:${p.port}`
  sc.setSiteCheckTestRoutes({
    'https://good.test': at(goodSite), 'http://good.test': at(goodHttp),
    'https://bad.test': at(badSite), 'http://bad.test': at(badHttp),
    'https://down.test': at(downSite), 'http://down.test': closedUrl,
    'https://gone.test': closedUrl, 'http://gone.test': closedUrl,
    'https://private.test': at(privateSite), 'http://private.test': closedUrl,
    'http://plain.test': at(plainSite), 'https://plain.test': closedUrl
  })
  // Certificate, DNS and registry stand-ins that are all fine (step 6 parts are tested in their own test).
  const sd = await import('./websites/ssl-dns')
  sd.setNetworkTestFakes({
    tls: async () => ({ authorized: true, authError: null, identityError: null, subject: 'site', issuer: 'Test CA', validFrom: new Date().toISOString(),
      validTo: new Date(Date.now() + 90 * 86400000).toISOString(), altNames: [], protocol: 'TLSv1.3' }),
    dns: goodDnsFake(() => ['192.0.2.10']),
    rdapBootstrap: closedUrl
  })

  const owner = await prisma.user.findUniqueOrThrow({ where: { username: 'owner' } })
  const mk = (name: string, url: string, extra: Record<string, unknown> = {}): Promise<{ id: string }> =>
    prisma.website.create({ data: { name, url, domain: new URL(url).hostname, ownershipConfirmedAt: new Date(), ownershipConfirmedById: owner.id, ...extra } })
  const S = {
    good: await mk('Good', 'https://good.test'),
    old: await mk('Old page', 'https://good.test/old'),
    bad: await mk('Bad', 'https://bad.test', { hosting: 'Netlify' }),
    down: await mk('Down', 'https://down.test'),
    gone: await mk('Gone', 'https://gone.test'),
    priv: await mk('Private staging', 'https://private.test', { environment: 'STAGING' }),
    plain: await mk('Plain', 'http://plain.test'),
    arch: await mk('Archived', 'https://arch.test', { archivedAt: new Date() })
  }

  expect(!(await call('websites:check', { id: S.good.id })).ok && !(await call('websites:checkAll')).ok && !(await call('websites:history', { id: S.good.id })).ok, 'site check allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('websites:check', { id: S.good.id })).ok && !(await call('websites:checkAll')).ok, 'normal user checked a site')
  await call('auth:logout')
  expect(requests.length === 0, 'a site was contacted before permission was checked')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const pre = (await call('security:report')).data?.checks.find((c: any) => c.key === 'websites')
  expect(pre?.status === 'info' && /none checked yet/.test(pre.detail), `websites check before: ${JSON.stringify(pre)}`)
  const run = async (id: string): Promise<any> => (await call('websites:check', { id })).data
  const rules = (r: any): string => (r?.findings ?? []).map((f: any) => f.rule).sort().join()

  const rGood = await run(S.good.id)
  const gs = rGood?.website?.lastCheck?.site
  expect(rGood?.ok && gs?.status === 'up' && gs.statusCode === 200 && gs.https === 'ok' && rGood.findings.length === 0 && gs.headers.length === 6 && gs.headers.every((h: any) => h.ok) && gs.cookies === 1,
    `good site wrong: ${JSON.stringify(gs)} ${rules(rGood)}`)
  expect(typeof gs?.responseMs === 'number' && gs.responseMs >= 0 && gs.finalUrl === 'https://good.test/', 'timing or final address missing')
  const rOld = await run(S.old.id)
  expect(rOld?.ok && rOld.website.lastCheck.site.redirects.length === 1 && rOld.website.lastCheck.site.redirects[0].status === 308 && rOld.website.lastCheck.site.finalUrl === 'https://good.test/' && rOld.findings.length === 0,
    `redirect not followed: ${JSON.stringify(rOld?.website?.lastCheck?.site)}`)
  const rBad = await run(S.bad.id)
  expect(rBad?.ok && rBad.website.lastCheck.site.status === 'up' && rBad.website.lastCheck.site.https === 'missing'
    && rules(rBad) === 'clickjacking,cookie-sessionid,csp-missing,hsts-missing,no-https-redirect,nosniff-missing,permissions-missing,referrer-missing,version-server',
    `bad site findings: ${rules(rBad)} ${JSON.stringify(rBad?.website?.lastCheck?.site?.https)}`)
  const bc = rBad?.website?.lastCheck?.counts
  expect(bc?.MEDIUM === 5 && bc.LOW === 3 && bc.INFO === 1 && bc.HIGH === 0, `bad site counts: ${JSON.stringify(bc)}`)
  expect(/_headers|netlify/.test(rBad?.findings?.find((f: any) => f.rule === 'hsts-missing')?.recommendation ?? ''), 'Netlify advice missing')
  const rDown = await run(S.down.id)
  expect(rDown?.ok && rDown.website.lastCheck.site.status === 'down' && rDown.website.lastCheck.site.statusCode === 503 && rules(rDown) === 'site-error' && rDown.website.lastCheck.site.https === 'not-served',
    `down site wrong: ${rules(rDown)} ${JSON.stringify(rDown?.website?.lastCheck?.site)}`)
  const rGone = await run(S.gone.id)
  expect(rGone?.ok && rGone.website.lastCheck.site.status === 'down' && /refused/.test(rGone.website.lastCheck.site.error) && rules(rGone) === 'site-down', `unreachable site wrong: ${JSON.stringify(rGone?.website?.lastCheck?.site)}`)
  const rPriv = await run(S.priv.id)
  expect(rPriv?.ok && rPriv.website.lastCheck.site.status === 'warning' && rPriv.website.lastCheck.site.statusCode === 401 && rules(rPriv) === 'site-4xx' && /staging/.test(rPriv.findings[0].recommendation),
    `401 site wrong: ${rules(rPriv)}`)
  const rPlain = await run(S.plain.id)
  expect(rPlain?.ok && rPlain.website.lastCheck.site.https === 'http-site' && rules(rPlain) === 'no-https' && /no working https/.test(rPlain.findings[0].evidence) && rPlain.website.lastCheck.site.headers.length === 5,
    `http site wrong: ${rules(rPlain)} ${JSON.stringify(rPlain?.website?.lastCheck?.site?.headers)}`)
  expect((await call('websites:check', { id: S.arch.id })).data?.ok === false && (await call('websites:check', { id: 'nope' })).data?.ok === false, 'archived or unknown site checked')
  expect(requests.length > 0 && requests.every((r) => r.method === 'GET' && r.ua.startsWith('DDCC-SiteCheck')), `unexpected request: ${JSON.stringify(requests.find((r) => r.method !== 'GET' || !r.ua.startsWith('DDCC')))}`)
  const rep = (await call('security:report')).data?.checks.find((c: any) => c.key === 'websites')
  expect(rep?.status === 'problem' && /2 down/.test(rep.detail), `websites check after: ${JSON.stringify(rep)}`)

  // UI: cards show the real status; the details window shows headers, findings and history.
  await win.webContents.reload()
  let shown: any = null
  for (let i = 0; i < 360 && !(shown?.findings === 9 && shown.history === 1); i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Websites');
      if (tab && !document.querySelector('[data-testid=websites-panel]')) tab.click();
      const card = (d) => document.querySelector('[data-testid="website-card-' + d + '"]');
      const bad = card('bad.test');
      if (bad && !document.querySelector('[data-testid=website-details]')) bad.querySelector('[data-testid=website-details-open]')?.click();
      const d = document.querySelector('[data-testid=website-details]');
      return { bad: bad?.querySelector('[data-testid=website-status]')?.textContent ?? '', down: card('down.test')?.querySelector('[data-testid=website-status]')?.textContent ?? '',
        badCounts: bad?.querySelector('[data-testid=website-check-counts]')?.textContent ?? '',
        tiles: ['up','down'].map(k => document.querySelector('[data-testid="website-tile-' + k + '"]')?.textContent ?? ''),
        details: d?.textContent ?? '', findings: d?.querySelectorAll('[data-testid=finding-row]').length ?? 0, history: d?.querySelectorAll('[data-testid=website-history] tr').length ?? 0 };
    })()`)
  }
  expect(/Up/.test(shown?.bad) && /200/.test(shown.bad) && /ms/.test(shown.bad) && /Down/.test(shown.down) && /503/.test(shown.down), `card status wrong: ${JSON.stringify(shown)}`)
  expect(/5 Medium/.test(shown?.badCounts) && /^5/.test(shown.tiles[0]) && /^2/.test(shown.tiles[1]), `card counts or tiles wrong: ${JSON.stringify(shown)}`)
  expect(shown?.findings === 9 && shown.history === 1 && /No redirect/.test(shown.details) && /Missing/.test(shown.details) && /Strict-Transport-Security/.test(shown.details), `details wrong: ${JSON.stringify(shown).slice(0, 500)}`)
  expect(!/TOPSECRET123|SECRETVALUE1/.test(shown?.details ?? ''), 'cookie value shown')
  await screenshot(win, 'website-check')
  await win.webContents.executeJavaScript(`[...document.querySelectorAll('[data-testid=website-details] button')].find(b => b.textContent === 'Close')?.click()`)

  // The owner fixes the bad site: everything resolved, nothing new; history and uptime grow.
  badFixed = true
  const rFix = await run(S.bad.id)
  expect(rFix?.ok && rFix.findings.length === 0 && rFix.website.lastCheck.resolvedCount === 9 && rFix.website.lastCheck.newCount === 0 && rFix.website.lastCheck.site.https === 'ok',
    `fixed site wrong: ${JSON.stringify(rFix?.website?.lastCheck)}`)
  const hist = (await call('websites:history', { id: S.bad.id })).data
  expect(hist?.length === 2 && hist[0].scanId === rFix.scanId && hist[1].counts.MEDIUM === 5 && rFix.website.uptime?.checks === 2 && rFix.website.uptime.up === 2, `history wrong: ${JSON.stringify(hist)}`)
  const oldFindings = (await call('security:findings', { scanId: hist?.[1]?.scanId })).data
  expect(oldFindings?.length === 9, 'older check findings lost')

  const all = (await call('websites:checkAll')).data
  expect(all?.ok && all.checked === 7 && all.up === 4 && all.warning === 1 && all.down === 2 && all.errors.length === 0, `check all wrong: ${JSON.stringify(all)}`)
  expect((await prisma.auditLog.count({ where: { action: 'website.checked' } })) === 15, `website.checked audit count ${await prisma.auditLog.count({ where: { action: 'website.checked' } })}`)
  const stored = JSON.stringify(await prisma.securityScan.findMany({ where: { kind: 'website' }, include: { findings: true } })) + JSON.stringify(await prisma.auditLog.findMany({ where: { action: 'website.checked' } }))
  expect(!/TOPSECRET123|SECRETVALUE1/.test(stored), 'cookie value stored')
  await call('auth:logout')

  // Optional live check of a real site (manual runs: DDCC_SITE_LIVE=https://example.com).
  sc.setSiteCheckTestRoutes(null)
  sd.setNetworkTestFakes(null)
  const live = process.env['DDCC_SITE_LIVE']
  if (live) {
    for (const url of live.split(',')) {
      const r = await sc.checkSite(url.trim(), null)
      console.log(`SMOKE_SITELIVE ${url} ${r.site.status} ${r.site.statusCode ?? ''} ${r.site.responseMs ?? ''}ms https=${r.site.https} headers ok=${r.site.headers.filter((h) => h.ok).length}/${r.site.headers.length} findings=${r.hits.map((h) => `${h.severity}:${h.rule}`).join(',')}${r.site.error ? ' error=' + r.site.error : ''}`)
    }
  }

  for (const s of [goodSite, goodHttp, badSite, badHttp, downSite, privateSite, plainSite]) await s.close()
  await prisma.website.deleteMany({})
  console.log(`SMOKE_SITECHECKS ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Phase 3 step 3: per-project databases with their own login, isolated from DDCC's data. */
async function smokeTestProjectDatabases(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  const call = (channel: string, req?: unknown): Promise<any> =>
    win.webContents.executeJavaScript(`window.ddcc.invoke(${JSON.stringify(channel)}, ${JSON.stringify(req ?? null)})`)
  const expect = (cond: boolean, msg: string): void => {
    if (!cond) failures.push(msg)
  }
  const { getPrisma } = await import('./database/client')
  const { connectionConfig, getDbStatus } = await import('./database/postgres-manager')
  const { safeStorage } = await import('electron')
  const pg = (await import('pg')).default
  const prisma = getPrisma()
  const superuser = async <T,>(sql: string, params: unknown[] = []): Promise<T[]> => {
    const c = new pg.Client(connectionConfig('postgres'))
    await c.connect()
    try {
      return (await c.query(sql, params)).rows as T[]
    } finally {
      await c.end()
    }
  }
  const canConnect = async (user: string, password: string, database: string): Promise<boolean> => {
    const c = new pg.Client({ host: '127.0.0.1', port: getDbStatus().port!, user, password, database, connectionTimeoutMillis: 5000 })
    try {
      await c.connect()
      await c.end()
      return true
    } catch {
      return false
    }
  }

  expect(!(await call('dbs:list')).ok, 'dbs:list allowed while signed out')
  await call('auth:login', { mode: 'user', login: 'expiring', password: 'Us3r-Passw0rd!' })
  expect(!(await call('dbs:create', { label: 'Mine', name: 'mine_db', projectId: null })).ok, 'normal user created a database')
  await call('auth:logout')

  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const bad = async (input: object, field: string, msg: string): Promise<void> => {
    const r = await call('dbs:create', { label: 'Shop', name: 'shop_db', projectId: null, ...input })
    expect(r.data?.ok === false && !!r.data.fieldErrors?.[field], msg)
  }
  await bad({ name: 'Bad-Name' }, 'name', 'invalid database name accepted')
  await bad({ name: 'x"; DROP DATABASE ddcc; --' }, 'name', 'injection-like name accepted')
  await bad({ name: 'ddcc' }, 'name', 'reserved name ddcc accepted')
  await bad({ name: 'pg_shop' }, 'name', 'reserved pg_ prefix accepted')
  await bad({ label: 'x' }, 'label', 'too-short label accepted')
  await bad({ projectId: 'nope' }, 'projectId', 'unknown project accepted')

  const project = await prisma.project.findUniqueOrThrow({ where: { slug: 'kept-project' } })
  const created = await call('dbs:create', { label: 'Shop', name: 'shop_db', projectId: project.id })
  expect(created.data?.ok === true, `create database failed: ${JSON.stringify(created)}`)
  const dup = await call('dbs:create', { label: 'Shop again', name: 'shop_db', projectId: null })
  expect(dup.data?.ok === false && !!dup.data.fieldErrors?.name, 'duplicate database name accepted')
  await call('dbs:create', { label: 'Other', name: 'other_db', projectId: null })

  // A leftover login with the same name blocks creation instead of being taken over.
  await superuser(`CREATE ROLE ghost_db_user LOGIN PASSWORD 'x-unused-x'`)
  const ghost = await call('dbs:create', { label: 'Ghost', name: 'ghost_db', projectId: null })
  expect(ghost.data?.ok === false && (await superuser('SELECT 1 FROM pg_database WHERE datname = $1', ['ghost_db'])).length === 0,
    'database created although its login name was already taken')
  await superuser('DROP ROLE ghost_db_user')

  const row = await prisma.projectDatabase.findFirstOrThrow({ where: { database: 'shop_db' }, include: { secret: true } })
  const password = safeStorage.decryptString(Buffer.from(row.secret.encryptedValue))
  expect(password.length === 32 && !Buffer.from(row.secret.encryptedValue).toString('latin1').includes(password), 'password not random or stored in plain text')
  const [role] = await superuser<{ rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; owner: string }>(
    `SELECT r.rolsuper, r.rolcreatedb, r.rolcreaterole, pg_get_userbyid(d.datdba) AS owner
     FROM pg_roles r, pg_database d WHERE r.rolname = 'shop_db_user' AND d.datname = 'shop_db'`
  )
  expect(!!role && !role.rolsuper && !role.rolcreatedb && !role.rolcreaterole && role.owner === 'shop_db_user', `login has too many rights: ${JSON.stringify(role)}`)

  // Isolation, checked for real.
  expect(await canConnect('shop_db_user', password, 'shop_db'), 'project login cannot open its own database')
  expect(!(await canConnect('shop_db_user', password, 'ddcc')), "project login can open DDCC's own data")
  expect(!(await canConnect('shop_db_user', password, 'postgres')), 'project login can open the postgres database')
  expect(!(await canConnect('shop_db_user', password, 'other_db')), "project login can open another project's database")
  expect(!(await canConnect('shop_db_user', 'wrong-password', 'shop_db')), 'project login works with a wrong password')

  const list = await call('dbs:list')
  const listed = list.data?.find((d: any) => d.database === 'shop_db')
  expect(listed?.username === 'shop_db_user' && listed.projectName === project.name && listed.sizeBytes > 0, `list row wrong: ${JSON.stringify(listed)}`)
  expect(!JSON.stringify(list.data).includes(password) && !/secret|password/i.test(Object.keys(listed ?? {}).join()), 'password or secret exposed by dbs:list')

  const tested = await call('dbs:test', { id: row.id })
  expect(tested.data?.ok === true && /cannot open/.test(tested.data.message) && !JSON.stringify(tested).includes(password), `login test failed: ${JSON.stringify(tested)}`)
  expect((await prisma.projectDatabase.findUniqueOrThrow({ where: { id: row.id } })).lastCheckOk === true, 'test result not recorded')
  expect((await prisma.auditLog.count({ where: { action: 'database.created', targetId: row.id } })) === 1, 'creation not audit-logged')
  const centre = await call('db:centre')
  expect(centre.data?.centre?.databases.find((d: any) => d.name === 'shop_db')?.system === false, 'project database missing from the database centre')

  await win.webContents.reload()
  let shown = false
  for (let i = 0; i < 360 && !shown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    shown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Databases');
      if (tab && !document.querySelector('[data-testid=database-panel]')) tab.click();
      return (document.querySelector('[data-testid="pdb-row-shop_db"]')?.textContent ?? '').includes('OK');
    })()`)
  }
  const pdbText = shown ? '' : await win.webContents.executeJavaScript(`document.querySelector('[data-testid=database-panel]')?.textContent?.slice(0, 300) ?? 'no panel'`)
  expect(shown, `Databases tab does not list the project database with its check: ${JSON.stringify(pdbText)}`)
  await screenshot(win, 'project-databases')
  await call('auth:logout')

  // ── Step 4: external PostgreSQL. DDCC's own server stands in for "another server". ──
  await call('auth:login', { mode: 'admin', login: 'owner', password: 'Str0ng-Passw0rd!' })
  const ext = {
    label: 'Hosted shop', host: '127.0.0.1', port: getDbStatus().port, database: 'shop_db', username: 'shop_db_user',
    password, sslMode: 'disable', projectId: null
  }
  const tryExt = async (patch: object): Promise<any> => (await call('dbs:testExternal', { ...ext, ...patch })).data
  const good = await tryExt({})
  expect(good?.ok === true && /PostgreSQL 18/.test(good.message) && /not encrypted/.test(good.message), `external test failed: ${JSON.stringify(good)}`)
  const wrongPw = await tryExt({ password: 'Wr0ng-Secret-123' })
  expect(wrongPw?.ok === false && /password is wrong/.test(wrongPw.error) && !wrongPw.error.includes('Wr0ng-Secret-123'), `wrong password not explained: ${JSON.stringify(wrongPw)}`)
  expect(/Nothing answered/.test((await tryExt({ port: 1 }))?.error ?? ''), 'closed port not explained')
  expect(/no database with that name/.test((await tryExt({ database: 'nope_db' }))?.error ?? ''), 'missing database not explained')
  expect(/does not support encrypted/.test((await tryExt({ sslMode: 'require' }))?.error ?? ''), 'SSL-required against a non-SSL server not explained')
  expect(/could not be found/.test((await tryExt({ host: 'no-such-host.invalid' }))?.error ?? ''), 'unknown host not explained')
  expect((await tryExt({ host: 'bad host!' }))?.ok === false && (await tryExt({ port: 0 }))?.ok === false, 'invalid host or port accepted')

  const notSaved = await call('dbs:addExternal', { ...ext, password: 'Wr0ng-Secret-123' })
  expect(notSaved.data?.ok === false && /Not saved/.test(notSaved.data.error), 'connection with a wrong password was saved')
  const added = await call('dbs:addExternal', ext)
  expect(added.data?.ok === true && added.data.test.ok === true, `add external failed: ${JSON.stringify(added)}`)
  expect((await call('dbs:addExternal', { ...ext, label: 'Again' })).data?.ok === false, 'same external database saved twice')
  const extRow = await prisma.projectDatabase.findUniqueOrThrow({ where: { id: added.data?.id }, include: { secret: true } })
  expect(extRow.kind === 'EXTERNAL' && extRow.sslMode === 'disable' && extRow.lastCheckOk === true, 'external row wrong')
  expect(!Buffer.from(extRow.secret.encryptedValue).toString('latin1').includes(password), 'external password stored in plain text')
  const extList = (await call('dbs:list')).data
  expect(!JSON.stringify(extList).includes(password) && extList.some((d: any) => d.kind === 'EXTERNAL' && d.server.startsWith('127.0.0.1:')), 'external row missing or password exposed')
  expect((await call('dbs:test', { id: extRow.id })).data?.ok === true, 'saved external connection does not test OK')
  const extAudit = await prisma.auditLog.findFirst({ where: { action: 'database.externalAdded', targetId: extRow.id } })
  expect(!!extAudit && !JSON.stringify(extAudit.details).includes(password), 'external add not audit-logged or logs the password')
  await win.webContents.reload()
  let extShown = false
  for (let i = 0; i < 360 && !extShown; i++) {
    await new Promise((r) => setTimeout(r, 250))
    extShown = await win.webContents.executeJavaScript(`(() => {
      const tab = [...document.querySelectorAll('[data-testid=admin-tabs] button')].find(b => b.textContent === 'Databases');
      if (tab && !document.querySelector('[data-testid=database-panel]')) tab.click();
      const rows = [...document.querySelectorAll('[data-testid="project-databases"] tr')].map(r => r.textContent ?? '');
      return rows.some(t => t.includes('Hosted shop') && t.includes('External'));
    })()`)
  }
  const extText = extShown ? '' : await win.webContents.executeJavaScript(`(document.querySelector('[data-testid=database-panel]')?.textContent ?? 'NO PANEL: ' + document.body.innerText).slice(0, 600)`)
  expect(extShown, `Databases tab does not list the external connection | screen: ${JSON.stringify(extText)}`)
  await screenshot(win, 'external-database')
  const dialogOpens = await win.webContents.executeJavaScript(`(async () => {
    const btn = [...document.querySelectorAll('button')].find(b => b.textContent?.includes('Connect external'));
    btn?.click();
    await new Promise(r => setTimeout(r, 400));
    return !!document.querySelector('[data-testid="external-database"]');
  })()`)
  expect(dialogOpens, 'Connect external dialog does not open')
  await screenshot(win, 'external-dialog')
  await call('auth:logout')
  expect(!(await call('dbs:testExternal', ext)).ok, 'external test allowed while signed out')

  console.log(`SMOKE_PROJECTDB ${failures.length ? 'issues' : 'ok'}`)
  return failures
}

/** Database checks for the smoke test. Returns a list of failures (empty = pass). */
/** Failures found so far, so an overall timeout still reports them. */
let smokeFailuresSoFar: string[] = []
async function smokeTestDatabase(win: BrowserWindow): Promise<string[]> {
  const failures: string[] = []
  smokeFailuresSoFar = failures
  let db = getDbStatus()
  const deadline = Date.now() + 300000 // first run creates the database: slow on a 2-core PC with the project on a USB drive
  while (!['running', 'error'].includes(db.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500))
    db = getDbStatus()
  }
  console.log(`SMOKE_DB ${JSON.stringify(db)}`)
  if (db.state !== 'running') return [`database not running: ${db.state} ${db.error ?? ''}`]
  if (db.listenAddress !== '127.0.0.1') failures.push(`database listens on ${db.listenAddress}`)

  // A connection without the password must be refused.
  const { default: pg } = await import('pg')
  const anon = new pg.Client({ host: '127.0.0.1', port: db.port!, user: 'ddcc_admin', database: 'ddcc', password: 'wrong' })
  const refused = await anon.connect().then(
    async () => (await anon.end(), false),
    () => true
  )
  if (!refused) failures.push('database accepted a wrong password')

  if (!db.schemaVersion) failures.push('no migrations applied')

  // Prisma can write and read DDCC's tables.
  const { getPrisma } = await import('./database/client')
  const marker = `smoke-${Date.now()}`
  await getPrisma().setting.upsert({
    where: { key: 'smoke.marker' },
    create: { key: 'smoke.marker', value: marker },
    update: { value: marker }
  })

  const stopped = await stopDatabase()
  if (stopped.state !== 'stopped') failures.push(`database did not stop: ${stopped.error ?? stopped.state}`)

  // Restart: data must survive, and migrations must not run twice.
  const restarted = await startDatabase()
  if (restarted.state !== 'running') failures.push(`restart failed: ${restarted.error}`)
  else {
    const row = await getPrisma().setting.findUnique({ where: { key: 'smoke.marker' } })
    if (row?.value !== marker) failures.push('data did not survive a restart')
    if (restarted.schemaVersion !== db.schemaVersion) failures.push('schema version changed on restart')
    const users = await getPrisma().user.count()
    console.log(`SMOKE_PRISMA marker ok, users=${users}, schema=${restarted.schemaVersion}`)
  }
  // DDCC_SMOKE_ONLY=ResourceAlerts,Storage runs only those groups (plus the set-up groups that create the test users).
  const only = (process.env['DDCC_SMOKE_ONLY'] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const want = (name: string): boolean => !only.length || only.includes(name)
  if (restarted.state === 'running') failures.push(...(await smokeTestSetup(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestAuth(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestUsers(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestUserEdits(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestPlans(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestPayments(win)))
  if (restarted.state === 'running') failures.push(...(await smokeTestAccess(win)))
  if (restarted.state === 'running' && want('UserDetail')) failures.push(...(await smokeTestUserDetail(win)))
  if (restarted.state === 'running' && want('Overview')) failures.push(...(await smokeTestOverview(win)))
  if (restarted.state === 'running' && want('Runtimes')) failures.push(...(await smokeTestRuntimes(win)))
  if (restarted.state === 'running' && want('DatabaseCentre')) failures.push(...(await smokeTestDatabaseCentre(win)))
  if (restarted.state === 'running' && want('ProjectDatabases')) failures.push(...(await smokeTestProjectDatabases(win)))
  if (restarted.state === 'running' && want('Projects')) failures.push(...(await smokeTestProjects(win)))
  if (restarted.state === 'running' && want('Security')) failures.push(...(await smokeTestSecurity(win)))
  if (restarted.state === 'running' && want('SecretScan')) failures.push(...(await smokeTestSecretScan(win)))
  if (restarted.state === 'running' && want('PackageScan')) failures.push(...(await smokeTestPackageScan(win)).map((f) => `packages: ${f}`))
  if (restarted.state === 'running' && want('Websites')) failures.push(...(await smokeTestWebsites(win)).map((f) => `websites: ${f}`))
  if (restarted.state === 'running' && want('SiteChecks')) failures.push(...(await smokeTestSiteChecks(win)).map((f) => `site checks: ${f}`))
  if (restarted.state === 'running' && want('SslDns')) failures.push(...(await smokeTestSslDns(win)).map((f) => `ssl/dns: ${f}`))
  if (restarted.state === 'running' && want('Alerts')) failures.push(...(await smokeTestAlerts(win)).map((f) => `alerts: ${f}`))
  if (restarted.state === 'running' && want('Reports')) failures.push(...(await smokeTestReports(win)).map((f) => `reports: ${f}`))
  if (restarted.state === 'running' && want('Modes')) failures.push(...(await smokeTestModes(win)).map((f) => `modes: ${f}`))
  if (restarted.state === 'running' && want('Tools')) failures.push(...(await smokeTestTools(win)).map((f) => `tools: ${f}`))
  if (restarted.state === 'running' && want('Hosting')) failures.push(...(await smokeTestHosting(win)).map((f) => `hosting: ${f}`))
  if (restarted.state === 'running' && want('Integrity')) failures.push(...(await smokeTestIntegrity(win)).map((f) => `integrity: ${f}`))
  if (restarted.state === 'running' && want('Computers')) failures.push(...(await smokeTestComputers(win)).map((f) => `computers: ${f}`))
  if (restarted.state === 'running' && want('Pairing')) failures.push(...(await smokeTestPairing(win)).map((f) => `pairing: ${f}`))
  if (restarted.state === 'running' && want('Parts')) failures.push(...(await smokeTestParts(win)).map((f) => `parts: ${f}`))
  if (restarted.state === 'running' && want('Sync')) failures.push(...(await smokeTestSync(win)).map((f) => `sync: ${f}`))
  if (restarted.state === 'running' && want('ProjectDetails')) failures.push(...(await smokeTestProjectDetails(win)).map((f) => `details: ${f}`))
  if (restarted.state === 'running' && want('ProjectData')) failures.push(...(await smokeTestProjectData(win)).map((f) => `data: ${f}`))
  if (restarted.state === 'running' && want('CodeFixes')) failures.push(...(await smokeTestCodeFixes(win)).map((f) => `code: ${f}`))
  if (restarted.state === 'running' && want('Backup')) failures.push(...(await smokeTestBackup(win)).map((f) => `backup: ${f}`))
  if (restarted.state === 'running' && want('ProjectBackup')) failures.push(...(await smokeTestProjectBackup(win)).map((f) => `backup db: ${f}`))
  if (restarted.state === 'running' && want('FileBackup')) failures.push(...(await smokeTestFileBackup(win)).map((f) => `backup files: ${f}`))
  if (restarted.state === 'running' && want('Restore')) failures.push(...(await smokeTestRestore(win)).map((f) => `restore: ${f}`))
  if (restarted.state === 'running' && want('RestoreDdcc')) failures.push(...(await smokeTestRestoreDdcc(win)).map((f) => `restore ddcc: ${f}`))
  if (restarted.state === 'running' && want('BackupSchedule')) failures.push(...(await smokeTestBackupSchedule(win)).map((f) => `schedule: ${f}`))
  if (restarted.state === 'running' && want('RunApp')) failures.push(...(await smokeTestRunApp(win)).map((f) => `run app: ${f}`))
  if (restarted.state === 'running' && want('Install')) failures.push(...(await smokeTestInstall(win)).map((f) => `install: ${f}`))
  if (restarted.state === 'running' && want('ProjectRun')) failures.push(...(await smokeTestProjectRun(win)).map((f) => `project run: ${f}`))
  if (restarted.state === 'running' && want('RunningApps')) failures.push(...(await smokeTestRunningApps(win)).map((f) => `running apps: ${f}`))
  if (restarted.state === 'running' && want('Resources')) failures.push(...(await smokeTestResources(win)).map((f) => `resources: ${f}`))
  if (restarted.state === 'running' && want('ResourceAlerts')) failures.push(...(await smokeTestResourceAlerts(win)).map((f) => `resource alerts: ${f}`))
  if (restarted.state === 'running' && want('Storage')) failures.push(...(await smokeTestStorage(win)).map((f) => `storage: ${f}`))
  if (restarted.state === 'running' && want('Cleanup')) failures.push(...(await smokeTestCleanup(win)).map((f) => `cleanup: ${f}`))
  if (restarted.state === 'running' && want('GitView')) failures.push(...(await smokeTestGitView(win)).map((f) => `git view: ${f}`))
  if (restarted.state === 'running' && want('GitCommit')) failures.push(...(await smokeTestGitCommit(win)).map((f) => `git commit: ${f}`))
  if (restarted.state === 'running' && want('GitBranch')) failures.push(...(await smokeTestGitBranch(win)).map((f) => `git branch: ${f}`))
  if (restarted.state === 'running' && want('GitSync')) failures.push(...(await smokeTestGitSync(win)).map((f) => `git sync: ${f}`))
  if (restarted.state === 'running' && want('GitTag')) failures.push(...(await smokeTestGitTag(win)).map((f) => `git tag: ${f}`))
  if (restarted.state === 'running' && want('DeployPlan')) failures.push(...(await smokeTestDeployPlan(win)).map((f) => `deploy plan: ${f}`))
  if (restarted.state === 'running' && want('Layout')) failures.push(...(await smokeTestLayout(win)).map((f) => `layout: ${f}`))
  if (restarted.state === 'running' && want('Orphans')) failures.push(...(await smokeTestOrphans(win)).map((f) => `orphans: ${f}`))
  if (restarted.state === 'running' && want('DeployGit')) failures.push(...(await smokeTestDeployGit(win)).map((f) => `deploy git: ${f}`))
  if (restarted.state === 'running' && want('DeployUpload')) failures.push(...(await smokeTestDeployUpload(win)).map((f) => `deploy upload: ${f}`))
  if (restarted.state === 'running' && want('DeployServer')) failures.push(...(await smokeTestDeployServer(win)).map((f) => `deploy server: ${f}`))
  if (restarted.state === 'running' && want('DeployStatus')) failures.push(...(await smokeTestDeployStatus(win)).map((f) => `deploy status: ${f}`))
  if (restarted.state === 'running' && want('BuildPlan')) failures.push(...(await smokeTestBuildPlan(win)).map((f) => `build plan: ${f}`))
  if (restarted.state === 'running' && want('BuildRun')) failures.push(...(await smokeTestBuildRun(win)).map((f) => `build run: ${f}`))
  if (restarted.state === 'running' && want('MultiSource')) failures.push(...(await smokeTestMultiSource(win)).map((f) => `multi source: ${f}`))
  if (restarted.state === 'running' && want('Master')) failures.push(...(await smokeTestMaster(win)).map((f) => `master controls: ${f}`))
  if (restarted.state === 'running' && want('Relations')) failures.push(...(await smokeTestRelations(win)).map((f) => `relations: ${f}`))
  if (restarted.state === 'running' && want('ProductReview')) failures.push(...(await smokeTestProductReview(win)).map((f) => `product review: ${f}`))
  if (restarted.state === 'running' && want('ProductBrand')) failures.push(...(await smokeTestProductBrand(win)).map((f) => `product brand: ${f}`))
  if (restarted.state === 'running' && want('ProductPackage')) failures.push(...(await smokeTestProductPackage(win)).map((f) => `product package: ${f}`))
  if (restarted.state === 'running' && want('Licences')) failures.push(...(await smokeTestLicences(win)).map((f) => `licences: ${f}`))
  if (restarted.state === 'running' && want('Marketplace')) failures.push(...(await smokeTestMarketplace(win)).map((f) => `marketplace: ${f}`))
  if (restarted.state === 'running' && want('AdminRoles')) failures.push(...(await smokeTestAdminRoles(win)).map((f) => `admin roles: ${f}`))
  if (restarted.state === 'running' && want('Traffic')) failures.push(...(await smokeTestTraffic(win)).map((f) => `traffic: ${f}`))
  if (restarted.state === 'running' && want('Social')) failures.push(...(await smokeTestSocial(win)).map((f) => `social: ${f}`))
  if (restarted.state === 'running' && want('Posts')) failures.push(...(await smokeTestPosts(win)).map((f) => `posts: ${f}`))
  if (restarted.state === 'running' && want('Campaigns')) failures.push(...(await smokeTestCampaigns(win)).map((f) => `campaigns: ${f}`))
  if (restarted.state === 'running' && want('MarketingReports')) failures.push(...(await smokeTestMarketingReports(win)).map((f) => `marketing reports: ${f}`))
  if (restarted.state === 'running' && want('MarketingCheck')) failures.push(...(await smokeTestMarketingCheck(win)).map((f) => `marketing check: ${f}`))
  if (restarted.state === 'running' && want('GoogleSources')) failures.push(...(await smokeTestGoogleSources(win)).map((f) => `google sources: ${f}`))
  if (restarted.state === 'running' && want('Graphics')) failures.push(...(await smokeTestGraphics(win)).map((f) => `graphics: ${f}`))
  if (restarted.state === 'running' && want('Launch')) failures.push(...(await smokeTestLaunch(win)).map((f) => `launch: ${f}`))
  if (restarted.state === 'running' && want('UserInstall')) failures.push(...(await smokeTestUserInstall(win)).map((f) => `user install: ${f}`))
  if (want('Portable')) failures.push(...(await smokeTestPortable()).map((f) => `portable: ${f}`))
  if (restarted.state === 'running' && want('Computer')) failures.push(...(await smokeTestComputer(win)).map((f) => `computer: ${f}`))
  if (restarted.state === 'running' && want('OneClick')) failures.push(...(await smokeTestOneClick(win)).map((f) => `one-click setup: ${f}`))
  if (restarted.state === 'running' && want('Readiness')) failures.push(...(await smokeTestReadiness(win)).map((f) => `readiness: ${f}`))
  if (restarted.state === 'running' && want('MariaDb')) failures.push(...(await smokeTestMariaDb(win)).map((f) => `mariadb: ${f}`))
  if (restarted.state === 'running' && want('MysqlProject')) failures.push(...(await smokeTestMysqlProject(win)).map((f) => `mysql project: ${f}`))

  const stoppedAgain = await stopDatabase()
  if (stoppedAgain.state !== 'stopped') failures.push('database did not stop after restart')
  return failures
}

/** Automated launch test: checks UI → preload → IPC → backend round trip, prints result, exits. */
function runSmokeTest(win: BrowserWindow): void {
  let done = false
  const finish = (pass: boolean, detail: string): void => {
    if (done) return
    done = true
    console.log(`SMOKE_TEST ${pass ? 'PASS' : 'FAIL'} ${detail}`)
    // app.exit skips before-quit, so stop the database here first.
    void stopMaria()
      .catch(() => undefined)
      .then(() => stopDatabase())
      .finally(() => app.exit(pass ? 0 : 1))
  }
  win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.message}`))
  win.webContents.on('preload-error', (_e, path, err) => console.log(`[preload-error] ${path} ${err.message}`))
  const timeout = setTimeout(async () => {
    const body = await win.webContents.executeJavaScript('document.body.innerText').catch(() => '?')
    const probe = await win.webContents
      .executeJavaScript(
        `(async () => 'api=' + typeof window.ddcc + ' | ' + await Promise.race([
          window.ddcc.invoke('app:getInfo').then(r => JSON.stringify(r)).catch(e => 'ERR ' + e),
          new Promise(r => setTimeout(() => r('no reply in 3s'), 3000))
        ]))()`
      )
      .catch((e: unknown) => `probe failed: ${String(e)}`)
    finish(false, `timeout; failures so far: ${smokeFailuresSoFar.join('; ') || 'none'}; screen shows: ${JSON.stringify(String(body).slice(0, 400))}; probe: ${probe}`)
  }, 4500000) // the full suite (about 70 groups) takes 30+ minutes on a 2-core PC with the project on a USB drive
  win.webContents.once('did-finish-load', async () => {
    // Keep polling until the overall timeout; slow PCs can take a while on first launch.
    for (;;) {
      const result = (await win.webContents.executeJavaScript(
        `(() => {
          const el = document.querySelector('[data-testid="app-info"]');
          return { info: el ? el.textContent : null, nodeExposed: typeof window.require !== 'undefined' || typeof window.process !== 'undefined', api: typeof window.ddcc?.invoke };
        })()`
      )) as { info: string | null; nodeExposed: boolean; api: string }
      if (result.info) {
        // A crash inside a test step is reported as a failure instead of waiting for the overall timeout.
        const failures = await smokeTestDatabase(win).catch(async (e: unknown) => {
          await screenshot(win, 'crash').catch(() => undefined)
          const page = await win.webContents.executeJavaScript('document.body.innerText.slice(0, 300)').catch(() => '?')
          return [`test crashed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)} | page: ${JSON.stringify(page)}`]
        })
        if (result.nodeExposed) failures.push('Node.js is exposed to the UI')
        if (result.api !== 'function') failures.push('DDCC API missing in UI')
        clearTimeout(timeout)
        finish(failures.length === 0, failures.length ? failures.join('; ') : JSON.stringify(result))
        return
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  })
}

function registerHandlers(): void {
  handle('app:getInfo', () => ({
    name: 'Dhanushka Digital Control Centre',
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome
  }))
  // Who may call each channel is defined in src/shared/ipc.ts (IPC_ACCESS) and enforced by the router.
  handle('db:status', () => getDbStatus())
  handle('db:start', () => startDatabase())
  handle('db:stop', () => stopDatabase())
  handle('setup:status', () => getSetupStatus())
  handle('setup:createOwner', (input) => createOwner(input))
  handle('auth:me', (_req, ctx) => {
    if (!ctx.actor) return null
    const { sessionId: _s, ...user } = ctx.actor
    return user
  })
  handle('auth:login', (req, ctx) => login(ctx.windowId, req))
  handle('auth:logout', (_req, ctx) => logout(ctx.windowId))
  handle('auth:register', (req) => register(req))
  // The router guarantees ctx.actor is a signed-in administrator for these.
  handle('users:list', (_req, ctx) => listUsers(ctx.actor!))
  handle('users:setStatus', (req, ctx) => setUserStatus(ctx.actor!, req))
  handle('users:setAccess', (req, ctx) => setUserAccess(ctx.actor!, req))
  handle('users:update', (req, ctx) => updateUser(ctx.actor!, req))
  handle('users:resetPassword', (req, ctx) => resetPassword(ctx.actor!, req))
  handle('users:delete', (req, ctx) => deleteUser(ctx.actor!, req))
  handle('users:setRole', (req, ctx) => setUserRole(ctx.actor!, req))
  handle('users:createAdmin', (req, ctx) => createAdmin(ctx.actor!, req))
  handle('auth:changePassword', (req, ctx) => changePassword(ctx.actor!, req))
  handle('plans:list', () => listPlans())
  handle('plans:save', (req, ctx) => savePlan(ctx.actor!, req))
  handle('plans:delete', (req, ctx) => deletePlan(ctx.actor!, req))
  handle('users:assignPlan', (req, ctx) => assignPlan(ctx.actor!, req, whyNotAllowed))
  handle('payments:list', (req) => listPayments(req))
  handle('payments:record', (req, ctx) => recordPayment(ctx.actor!, req))
  handle('payments:review', (req, ctx) => reviewPayment(ctx.actor!, req))
  handle('payments:refund', (req, ctx) => refundPayment(ctx.actor!, req))
  handle('payments:evidence', (req) => openEvidence(req))
  handle('access:getFree', () => getFreePolicy())
  handle('access:saveFree', (req, { actor }) => saveFreePolicy(actor!, req))
  handle('users:entitlements', (req) => getEntitlements(String(req?.userId ?? '')))
  handle('users:setPermissions', (req, { actor }) => setPermissions(actor!, req, whyNotAllowed))
  handle('me:entitlements', (_req, { actor }) => getEntitlements(actor!.id))
  handle('projects:mine', (_req, { actor }) => myProjects(actor!))
  handle('users:detail', (req, { actor }) => getUserDetail(actor!, req))
  handle('overview:admin', (_req, { actor }) => adminOverview(actor!))
  handle('overview:markRead', (_req, { actor }) => markNotificationsRead(actor!, true))
  handle('me:overview', (_req, { actor }) => userOverview(actor!))
  handle('me:markRead', (_req, { actor }) => markNotificationsRead(actor!, false))
  handle('system:runtimes', async (_req, { actor }) => (await assertMayInstall(actor!), detectRuntimes()))
  handle('system:computer', () => checkComputer())
  handle('mariadb:status', () => mariaStatus())
  handle('mariadb:plan', (_req, { actor }) => mariaInstallPlan(actor!))
  handle('mariadb:install', (req, { actor }) => startMariaInstall(actor!, req))
  handle('mariadb:startStop', (req, { actor }) => mariaStartStop(actor!, req))
  handle('projects:pickFolder', (_req, { event }) => pickFolder(event.sender))
  handle('projects:pickZip', (_req, { event }) => pickZip(event.sender))
  handle('projects:extractZip', (req, { actor }) => extractZip(actor!, req))
  handle('projects:addApps', (req, { actor }) => addAppsToProject(actor!, req))
  handle('projects:relations', (req, { actor }) => projectRelations(actor!, req))
  handle('products:list', (_req, { actor }) => listProducts(actor!))
  handle('products:save', (req, { actor }) => saveProduct(actor!, req))
  handle('products:review', (req, { actor }) => reviewProduct(actor!, req))
  handle('products:lastReview', (req, { actor }) => productReview(actor!, req))
  handle('products:remove', (req, { actor }) => removeProduct(actor!, req))
  handle('products:detail', (req, { actor }) => productDetail(actor!, req))
  handle('products:saveBranding', (req, { actor }) => saveBranding(actor!, req))
  handle('products:pickLogo', (_req, { event }) => pickLogo(event.sender))
  handle('products:setLogo', (req, { actor }) => setLogo(actor!, req))
  handle('products:logo', (req, { actor }) => logoData(actor!, req))
  handle('products:saveCustomer', (req, { actor }) => saveCustomer(actor!, req))
  handle('products:removeCustomer', (req, { actor }) => removeCustomer(actor!, req))
  handle('products:preview', (req, { actor }) => configPreview(actor!, req))
  handle('products:preparePackage', (req, { actor }) => preparePackage(actor!, req))
  handle('products:startPackage', (req, { actor }) => startPackage(actor!, req))
  handle('products:packages', (req, { actor }) => listPackages(actor!, req))
  handle('products:showPackage', (req, { actor }) => showPackage(actor!, req))
  handle('licences:list', (req, { actor }) => listLicences(actor!, req))
  handle('licences:issue', (req, { actor }) => issueLicence(actor!, req))
  handle('licences:activate', (req, { actor }) => activateLicence(actor!, req))
  handle('licences:deactivate', (req, { actor }) => deactivateDevice(actor!, req))
  handle('licences:revoke', (req, { actor }) => revokeLicence(actor!, req))
  handle('licences:revocationList', (req, { actor }) => revocationList(actor!, req))
  handle('licences:check', (req, { actor }) => checkLicence(actor!, req))
  handle('licences:publicKey', (_req, { actor }) => licencePublicKey(actor!))
  handle('mreports:report', (req) => marketingReport(req))
  handle('mreports:refresh', (req, { actor }) => refreshResults(actor!, req))
  handle('mreports:export', (req, { actor, event }) => exportResultsCsv(actor!, event.sender, req))
  handle('seo:check', (req, { actor }) => marketingCheck(actor!, req))
  handle('seo:history', (req) => marketingCheckHistory(req))
  handle('graphics:render', (req) => renderGraphic(req))
  handle('graphics:save', (req, { actor, event }) => saveGraphic(actor!, event.sender, req))
  handle('graphics:pickImage', (_req, { event }) => pickGraphicImage(event.sender))
  handle('campaigns:list', () => listCampaigns())
  handle('campaigns:save', (req, { actor }) => saveCampaign(actor!, req))
  handle('campaigns:setStatus', (req, { actor }) => setCampaignStatus(actor!, req))
  handle('campaigns:delete', (req, { actor }) => deleteCampaign(actor!, req))
  handle('campaigns:checklist', (req) => campaignChecklist(req))
  handle('promo:settings', () => promotionSettings())
  handle('promo:saveSettings', (req, { actor }) => savePromotionSettings(actor!, req))
  handle('promo:grants', () => listGrants())
  handle('promo:grant', (req, { actor }) => grantPromotion(actor!, req))
  handle('promo:end', (req, { actor }) => endPromotion(actor!, req))
  handle('promo:requests', () => listPromotionRequests())
  handle('promo:decide', (req, { actor }) => decidePromotion(actor!, req))
  handle('boosts:list', () => listBoosts())
  handle('boosts:save', (req, { actor }) => saveBoost(actor!, req))
  handle('boosts:approve', (req, { actor }) => approveBoost(actor!, req))
  handle('boosts:setStatus', (req, { actor }) => setBoostStatus(actor!, req))
  handle('me:promotion', (_req, { actor }) => myPromotion(actor!))
  handle('me:requestPromotion', (req, { actor }) => requestPromotion(actor!, req))
  handle('posts:list', () => listPosts())
  handle('posts:save', (req, { actor }) => savePost(actor!, req))
  handle('posts:approve', (req, { actor }) => approvePost(actor!, req))
  handle('posts:publish', (req, { actor }) => publishPostNow(actor!, req))
  handle('posts:retry', (req, { actor }) => retryPost(actor!, req))
  handle('posts:cancel', (req, { actor }) => cancelPost(actor!, req))
  handle('posts:delete', (req, { actor }) => deletePost(actor!, req))
  handle('posts:markPosted', (req, { actor }) => markPostedByYou(actor!, req))
  handle('posts:fbPages', (req) => facebookPages(req))
  handle('posts:pinBoards', (req) => pinterestBoards(req))
  handle('social:apps', () => listSocialApps())
  handle('social:saveApp', (req, { actor }) => saveSocialApp(actor!, req))
  handle('social:removeApp', (req, { actor }) => removeSocialApp(actor!, req))
  handle('social:accounts', () => listSocialAccounts())
  handle('social:addToken', (req, { actor }) => addSocialToken(actor!, req))
  handle('social:signIn', (req, { actor }) => startSocialSignIn(actor!, req))
  handle('social:signInStatus', (req) => socialSignInStatus(req))
  handle('social:test', (req, { actor }) => testSocialAccount(actor!, req))
  handle('social:remove', (req, { actor }) => removeSocialAccount(actor!, req))
  handle('traffic:sources', () => listTrafficSources())
  handle('traffic:pickLog', (_req, { event }) => pickTrafficLog(event.sender))
  handle('traffic:add', (req, { actor }) => addTrafficSource(actor!, req))
  handle('traffic:test', (req, { actor }) => testTrafficSource(actor!, req))
  handle('traffic:remove', (req, { actor }) => removeTrafficSource(actor!, req))
  handle('traffic:report', (req) => trafficReport(req))
  handle('market:summary', (_req, { actor }) => marketSummary(actor!))
  handle('market:orders', (req, { actor }) => listOrders(actor!, req))
  handle('market:createOrder', (req, { actor }) => createOrder(actor!, req))
  handle('market:pickEvidence', (_req, { event }) => pickEvidence(event.sender))
  handle('market:approvePayment', (req, { actor }) => approvePayment(actor!, req))
  handle('market:cancelOrder', (req, { actor }) => cancelOrder(actor!, req))
  handle('market:refund', (req, { actor }) => refundOrder(actor!, req))
  handle('market:deliver', (req, { actor }) => deliverOrder(actor!, req))
  handle('market:tickets', (req, { actor }) => listTickets(actor!, req))
  handle('market:createTicket', (req, { actor }) => createTicket(actor!, req))
  handle('market:ticketMessage', (req, { actor }) => addTicketMessage(actor!, req))
  handle('market:releases', (req, { actor }) => listReleases(actor!, req))
  handle('market:addRelease', (req, { actor }) => addRelease(actor!, req))
  handle('market:saveDocs', (req, { actor }) => saveDocs(actor!, req))
  handle('projects:scan', (req) => scanProject(req))
  handle('projects:add', (req, { actor }) => addProject(actor!, req))
  handle('projects:addParts', (req, { actor }) => addProjectFromParts(actor!, req))
  handle('projects:list', (_req, { actor }) => listProjects(actor!))
  handle('projects:clone', (req, { actor }) => startClone(actor!, req))
  handle('projects:cloneJobs', (_req, { actor }) => listCloneJobs(actor!))
  handle('projects:detail', (req, { actor }) => projectDetail(actor!, req))
  handle('projects:update', (req, { actor }) => updateProject(actor!, req))
  handle('projects:updateApp', (req, { actor }) => updateApp(actor!, req))
  handle('projects:rescan', (req, { actor }) => rescanProject(actor!, req))
  handle('projects:approveCommands', (req, { actor }) => approveCommands(actor!, req))
  handle('projects:dataSources', (req, { actor }) => dataSources(actor!, req))
  handle('projects:dataPreview', (req, { actor }) => dataPreview(actor!, req))
  handle('projects:dataLoad', (req, { actor }) => dataLoad(actor!, req))
  handle('projects:codeCheck', (req, { actor }) => codeCheck(actor!, req))
  handle('projects:applyFix', (req, { actor }) => applyFix(actor!, req))
  handle('projects:undoFix', (req, { actor }) => undoFix(actor!, req))
  handle('backups:view', (_req, { actor }) => backupsView(actor!))
  handle('backups:settings', (req, { actor }) => saveBackupSettings(actor!, req))
  handle('backups:pickFolder', (_req, { event }) => pickBackupFolder(event.sender))
  handle('backups:run', (_req, { actor }) => runBackupNow(actor!))
  handle('backups:runProject', (req, { actor }) => runProjectBackup(actor!, req))
  handle('backups:runFiles', (req, { actor }) => runProjectFilesBackup(actor!, req))
  handle('backups:runProjectAll', (req, { actor }) => runProjectAllBackup(actor!, req))
  handle('backups:inspect', (req, { actor }) => inspectBackup(actor!, req))
  handle('backups:restore', (req, { actor }) => restoreBackup(actor!, req))
  handle('backups:schedule', (req, { actor }) => saveSchedule(actor!, req))
  handle('backups:verify', (req, { actor }) => verifyBackup(actor!, req))
  handle('runner:start', (req, { actor }) => startApp(actor!, req))
  handle('runner:stop', (req, { actor }) => stopApp(actor!, req))
  handle('runner:status', (req, { actor }) => appStatus(actor!, req))
  handle('runner:output', (req, { actor }) => appOutput(actor!, req))
  handle('runner:open', (req, { actor }) => openApp(actor!, req))
  handle('runner:installPlan', (req, { actor }) => installPlan(actor!, req))
  handle('runner:install', (req, { actor }) => installApp(actor!, req))
  handle('runner:settings', (req, { actor }) => saveRunSettings(actor!, req))
  handle('runner:startProject', (req, { actor }) => startProject(actor!, req))
  handle('runner:stopProject', (req, { actor }) => stopProject(actor!, req))
  handle('runner:projectStatus', (req, { actor }) => projectRunStatus(actor!, req))
  handle('runner:overview', (_req, { actor }) => runningOverview(actor!))
  handle('resources:view', (_req, { actor }) => resourcesView(actor!))
  handle('resources:saveLimits', (req, { actor }) => saveResourceLimits(actor!, req))
  handle('storage:scan', (req, { actor }) => startStorageScan(actor!, req))
  handle('storage:state', (req, { actor }) => storageState(actor!, req))
  handle('storage:export', (req, { actor }) => exportStorageReport(actor!, req))
  handle('storage:cleanup', (req, { actor }) => cleanupItems(actor!, req))
  handle('git:project', (req, { actor }) => projectGit(actor!, req))
  handle('projects:readiness', (req, { actor }) => projectReadiness(actor!, req))
  handle('projects:saveRunEnv', (req, { actor }) => saveProjectRunSettings(actor!, req))
  handle('projects:autoFill', (req, { actor }) => autoFillRunSettings(actor!, req))
  handle('git:commit', (req, { actor }) => commitFiles(actor!, req))
  handle('git:branch', (req, { actor }) => branchAction(actor!, req))
  handle('git:remote', (req, { actor }) => remoteAction(actor!, req))
  handle('git:tag', (req, { actor }) => tagAction(actor!, req))
  handle('deploy:plan', (req, { actor }) => projectDeployPlan(actor!, req))
  handle('deploy:resources', (req, { actor }) => deployResources(actor!, req))
  handle('deploy:link', (req, { actor }) => linkDeploy(actor!, req))
  handle('deploy:view', (req, { actor }) => deployView(actor!, req))
  handle('deploy:prepare', (req, { actor }) => prepareDeploy(actor!, req))
  handle('deploy:start', (req, { actor }) => startDeploy(actor!, req))
  handle('server:list', (_req, { actor }) => listServers(actor!))
  handle('build:plan', (req, { actor }) => projectBuildPlan(actor!, req))
  handle('build:start', (req, { actor }) => startBuild(actor!, req))
  handle('build:startAll', (req, { actor }) => buildAll(actor!, req))
  handle('build:history', (req, { actor }) => buildHistory(actor!, req))
  handle('build:open', (req, { actor }) => openBuild(actor!, req))
  handle('build:remove', (req, { actor }) => removeBuild(actor!, req))
  handle('build:removeOlder', (req, { actor }) => removeOlderBuilds(actor!, req))
  handle('server:probe', (req, { actor }) => probeServer(actor!, req))
  handle('server:add', (req, { actor }) => addServer(actor!, req as unknown as Record<string, unknown>))
  handle('server:test', (req, { actor }) => testServer(actor!, req))
  handle('server:remove', (req, { actor }) => removeServer(actor!, req))
  handle('server:link', (req, { actor }) => linkServer(actor!, req))
  handle('server:prepare', (req, { actor }) => prepareServerDeploy(actor!, req))
  handle('server:start', (req, { actor }) => startServerDeploy(actor!, req))
  handle('deploy:uploadPrepare', (req, { actor }) => prepareUpload(actor!, req))
  handle('deploy:uploadStart', (req, { actor }) => startUpload(actor!, req))
  handle('runner:stopAll', (_req, { actor }) => stopEverything(actor!))
  handle('security:report', (_req, { actor }) => securityReport(actor!))
  handle('security:audit', (req) => auditLog(req))
  handle('security:endSession', (req, { actor }) => endSession(actor!, req))
  handle('security:unlock', (req, { actor }) => unlockSignIn(actor!, req))
  handle('security:projectScans', () => projectScans())
  handle('security:scanSecrets', (req, { actor }) => scanProjectSecrets(actor!, req))
  handle('security:scanPackages', (req, { actor }) => scanProjectPackages(actor!, req))
  handle('security:findings', (req) => scanFindings(req))
  handle('websites:list', (req) => listWebsites(req))
  handle('websites:published', () => publishedSites())
  handle('websites:add', (req, { actor }) => addWebsite(actor!, req))
  handle('websites:update', (req, { actor }) => updateWebsite(actor!, req))
  handle('websites:archive', (req, { actor }) => setWebsiteArchived(actor!, req))
  handle('websites:open', (req) => openWebsite(req))
  handle('websites:check', (req, { actor }) => checkWebsite(actor!, req))
  handle('websites:checkAll', (_req, { actor }) => checkAllWebsites(actor!))
  handle('websites:history', (req) => websiteHistory(req))
  handle('websites:setMode', (req, { actor }) => setWebsiteMode(actor!, req))
  handle('websites:repairPlan', (req) => websiteRepairPlan(req))
  handle('websites:zapScan', (req, { actor }) => zapScanWebsite(actor!, req))
  handle('security:scanTool', (req, { actor }) => scanProjectWithTool(actor!, req?.kind === 'malware' ? 'malware' : 'config', req))
  handle('security:scanIntegrity', (req, { actor }) => scanProjectIntegrity(actor!, req))
  handle('security:acceptBaseline', (req, { actor }) => acceptIntegrityBaseline(actor!, req))
  handle('security:backupLocation', (req, { actor }) => setBackupLocation(actor!, req))
  handle('security:scanBackups', (req, { actor }) => scanProjectBackups(actor!, req))
  handle('tools:list', () => toolsReport())
  handle('hosting:list', () => listConnections())
  handle('computers:list', () => listComputers())
  handle('computers:rename', (req, { actor }) => renameComputer(actor!, req))
  handle('computers:setMain', (req, { actor }) => setMainComputer(actor!, req))
  handle('computers:openPairing', (_req, { actor }) => openPairing(actor!))
  handle('computers:closePairing', (_req, { actor }) => closePairing(actor!))
  handle('computers:approve', (req, { actor }) => approveComputer(actor!, req))
  handle('computers:reject', (req, { actor }) => rejectComputer(actor!, req))
  handle('computers:join', (req, { actor }) => joinComputer(actor!, req))
  handle('computers:cancelJoin', (_req, { actor }) => cancelJoin(actor!))
  handle('computers:syncNow', (_req, { actor }) => syncNow(actor!))
  handle('computers:syncPause', (req, { actor }) => setSyncPaused(actor!, req))
  handle('computers:remove', (req, { actor }) => removeComputer(actor!, req))
  handle('computers:resolveConflict', (req, { actor }) => resolveConflict(actor!, req))
  handle('hosting:add', (req, { actor }) => addConnection(actor!, req))
  handle('hosting:test', (req, { actor }) => testConnection(actor!, req))
  handle('hosting:remove', (req, { actor }) => removeConnection(actor!, req))
  handle('hosting:resources', (req) => connectionResources(req))
  handle('websites:linkHosting', (req, { actor }) => linkWebsite(actor!, req))
  handle('tools:verify', (req, { actor }) => verifyTool(actor!, req))
  handle('tools:set', (req, { actor }) => setTool(actor!, req))
  handle('alerts:centre', () => alertCentre())
  handle('alerts:saveSettings', (req, { actor }) => saveAlertSettings(actor!, req))
  handle('alerts:markRead', (req) => markAlertsRead(req))
  handle('reports:export', (req, { actor }) => exportReport(actor!, req))
  handle('reports:show', (req) => showReport(req))
  handle('runtimes:fixPlan', async (req, { actor }) => (await assertMayInstall(actor!), getFixPlan(actor!, req)))
  handle('runtimes:install', async (req, { actor }) => (await assertMayInstall(actor!), startInstall(actor!, req)))
  handle('runtimes:jobs', async (_req, { actor }) => (await assertMayInstall(actor!), listInstallJobs()))
  handle('computerSetup:plan', async (_req, { actor }) => (await assertMayInstall(actor!), setupPlan(actor!)))
  handle('computerSetup:start', async (req, { actor }) => (await assertMayInstall(actor!), startSetup(actor!, req)))
  handle('computerSetup:status', async (_req, { actor }) => (await assertMayInstall(actor!), setupStatus()))
  handle('runtimes:openDownload', async (req, { actor }) => (await assertMayInstall(actor!), openDownloadPage(req)))
  handle('runtimes:installPolicy', () => userInstallPolicy())
  handle('runtimes:setInstallPolicy', (req, { actor }) => setUserInstallPolicy(actor!, req))
  handle('db:centre', () => inspectDatabases())
  handle('dbs:list', () => listProjectDatabases())
  handle('dbs:create', (req, { actor }) => createLocalDatabase(actor!, req))
  handle('dbs:test', (req) => testProjectDatabase(req))
  handle('projects:brief', () => listProjectsBrief())
  handle('dbs:testExternal', (req) => testExternalDetails(req))
  handle('dbs:addExternal', (req, { actor }) => addExternalDatabase(actor!, req))
}

// Stop PostgreSQL cleanly before DDCC exits.
let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  event.preventDefault()
  quitting = true
  stopScheduler()
  stopBackupScheduler()
  stopResourceMonitor()
  stopPairing()
  stopSync()
  void stopAllApps()
    .catch(() => undefined)
    .then(() => stopMaria().catch(() => undefined))
    .then(() => stopDatabase())
    .finally(() => app.quit())
})

// Tests use their own throwaway data folder so they never touch real data or clash with an open DDCC.
if (process.env['DDCC_SMOKE_TEST'] === '1') {
  app.setPath('userData', join(app.getPath('temp'), `ddcc-smoke-${process.pid}`))
  // Keep painting the test window when other windows cover it, so screenshots are reliable.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

// Only one DDCC window per computer (per data folder).
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId('com.dhanushka.ddcc')
    // DDCC needs no camera, microphone, notifications-from-web etc.
    // Only writing to the clipboard (Copy buttons) is allowed; reading it is not.
    session.defaultSession.setPermissionRequestHandler((_wc, perm, callback) =>
      callback(perm === 'clipboard-sanitized-write')
    )

    ensureDataFolders()
    registerHandlers()
    registerIpcRouter(isTrustedSender)
    createWindow()
    // Start the database in the background: the window opens even if it fails.
    void startDatabase().then(() => {
      if (getDbStatus().state === 'running') void recoverInterruptedPosts().catch(() => undefined)
    })
    // MariaDB too, when it has been installed for MySQL projects.
    void startMaria()
    // Scheduled backups (only when turned on in the Backups tab).
    startBackupScheduler()
    startResourceMonitor()
    // Approved, scheduled social media posts (checked every minute while DDCC runs).
    startPostScheduler()
    // Automatic website and project checks (only when turned on in Security > Alerts & schedules).
    startScheduler({
      checkWebsite: (id) => checkWebsite(null, { id }),
      scanProject: async (id) => {
        await scanProjectSecrets(null, { projectId: id })
        await scanProjectPackages(null, { projectId: id })
        // Optional tools take part only when installed and verified (otherwise these return a message and save nothing).
        await scanProjectWithTool(null, 'config', { projectId: id })
        await scanProjectWithTool(null, 'malware', { projectId: id })
        // Integrity only against a baseline the administrator already has (the first baseline is never set by the schedule).
        const { getPrisma: db } = await import('./database/client')
        if (await db().fileBaseline.findUnique({ where: { projectId: id }, select: { projectId: true } })) await scanProjectIntegrity(null, { projectId: id })
        await scanProjectBackups(null, { projectId: id })
      }
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
