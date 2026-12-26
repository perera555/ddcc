# DDCC – Administrator Guide

This guide is for the **owner and administrators** of DDCC (Dhanushka Digital Control Centre). It goes through DDCC in the order you use it: **1 Setup → 2 Web manager → 3 Marketing**. Normal users have their own guide (`USER-GUIDE.md`).

Your own administrator access is free on all your computers. DDCC needs no paid service for its core work.

---

## Part 0 – Install and first start

### 0.1 Install
1. Run **DDCC-Setup.exe**.
2. Read and accept the DDCC licence, then click **Install**. DDCC installs for your Windows account only. You do not need administrator rights in Windows.
3. DDCC adds a **desktop shortcut** and a **Start menu** entry.

DDCC brings its own Node.js runtime and its own PostgreSQL database server. You do **not** install Node.js, PostgreSQL or Docker for DDCC itself. Your data is kept in `%LOCALAPPDATA%\DDCC`. Uninstalling keeps your data.

### 0.2 First-run wizard (first start only)
1. Open DDCC. It starts its built-in database (a few seconds the first time).
2. The **setup wizard** appears. Create the **owner account**: your name, email, user name and a strong password (at least 10 characters).
   This account is the **Owner**, the top administrator. It can be created only once: after that the wizard never appears again and the database refuses a second Owner. Type your details here yourself; never put your password in a file or message.
3. Finish the wizard. You are taken to the sign-in screen.

### 0.3 Sign in
1. Choose **Administrator login**.
2. Enter your user name or email and password, then click **Sign in**.
3. After several wrong passwords DDCC locks that sign-in name for a few minutes.

---

## Part 1 – Setup (always first)

### 1.1 Automatic setup check
Right after you sign in, DDCC checks what this computer already has (Git, Node.js, npm and the other programs it needs).

- **Everything present:** DDCC goes straight on to the **Web manager**.
- **Something missing:** DDCC opens **Setup** and installs the missing programs automatically, one after another, with Windows' own installer (winget) from the publishers' official packages. Each program shows *waiting → installing → installed*. When all succeed, DDCC moves on to the Web manager by itself.
- **Something cannot be installed automatically** (for example Node.js managed by nvm): DDCC says exactly what to do, and **Go to the Web manager** continues.

Automatic setup accepts those programs' licence terms for you, and the screen says so. To be asked first instead, untick **Install missing programs automatically when DDCC opens**; you then get a **Set up now** button. Optional tools are never installed automatically.

### 1.2 System (this computer)
**Setup › Computers › System**
- **Runtime health:** each tool with its version and status. Click **Install** (missing) or **Fix** (not working): tick the licence box and click Install / Fix. DDCC downloads it from the official source (Windows Package Manager), installs it and checks it again. Node.js, Git, Python, Java, .NET SDK, pnpm, Yarn, PHP and Docker can be installed this way. On a Mac or Linux computer, automatic installs are not available yet; DDCC says how to install there.
- **One-click setup:** installs several programs after one confirmation, the same way as the automatic check.
- **Let users install the programs DDCC needs on this computer** (Owner only, **off** by default): when on, signed-in users see a **This computer** card on their own page with the same Install / Fix buttons. They can only install from DDCC's fixed list of official packages, each after their own confirmation, and every install is in the activity log. Turn it off again at any time; DDCC checks the switch in the backend for every request.
- **Updates and repair:** DDCC's version, optional update check, database checks.

### 1.3 Computers (up to 5)
**Setup › Computers › Computers**. Use this to link your other computers and sync selected projects.
1. On your **main computer**, open **Computers** and start **Pairing**. DDCC shows the **Address to type on the other computer**, a **One-time code** and its key fingerprint.
2. On the other computer, install DDCC, sign in, open **Computers**, type that address and code, check the fingerprint matches, and click **Send request**.
3. On the main computer, approve the request (**Waiting for approval**). Both computers now show **Paired**.
4. Choose which projects to synchronise. Use **Sync now**, **Pause** and **Resume** when needed.
5. **Conflicts:** if the same record changed on two computers, DDCC shows both versions and you choose. Nothing is overwritten silently.
6. A computer that is offline keeps working; it catches up when it is back.

### 1.4 Resources
**Setup › Computers › Resources**: processor, memory, disk and per-project storage. **Clean-up** suggestions always show what would be removed and ask before deleting anything. DDCC never deletes your files on its own.

### 1.5 Backups
**Setup › Computers › Backups**
1. **Choose a backup folder.** An external SSD or HDD is best, and it must not be inside a project.
2. Choose the protection: **Windows account** (only this Windows user can open the backup) or **password** (works on any computer; keep the password safe, it cannot be recovered).
3. **Back up now**, or set a **schedule** (daily or weekly; optional "keep the last N").
4. Every backup is **checked** after it is written.
5. **Restore:** pick a backup, inspect what it holds, then restore. DDCC first makes a safety copy of the current state. The only remaining backup is never overwritten.

### 1.6 Users
**Setup › Users & payments › Users**
1. **Pending registrations:** approve or reject new accounts.
2. For each user decide **FREE** or **PAID** access. Free users are never charged.
3. Choose which **modules** the user may use (for example Projects) and the limits.
4. You can suspend, reactivate or reset a password (the user must change it at next sign-in).

**Add an administrator**
- **Brand-new administrator:** click **Add administrator**, enter full name, email and user name, then **Create administrator**. DDCC shows a **temporary password** once. Give it to that person privately; they must choose their own password at first sign-in.
- **Promote an existing user:** on an **active** user's row click **Make administrator** and confirm. Pending or suspended accounts must be approved or reactivated first.
- **Remove administrator rights:** **Make normal user** on an administrator's row. Only the **Owner** can do this. Nobody can change the Owner account or their own role.
- Every change is written to the activity log, and the changed person is signed out so the new role takes effect at once.

**Can someone make themselves an administrator by registering?** No. The public registration page always creates a normal, FREE account that waits for your approval, whatever is sent. Only the Owner or an administrator can grant administrator rights.

Permissions are enforced by DDCC's backend, not just by hiding buttons.

### 1.7 Plans
**Setup › Users & payments › Plans**. Create the plans for PAID users: name, length, modules, limits and the price you set. DDCC does not hard-code prices.

### 1.8 Payments (DDCC user plans)
**Setup › Users & payments › Payments**
1. When a user says they paid, click **Record payment**: user, plan, amount, bank reference, optional slip (image or PDF). It is saved as pending.
2. Check your bank. Then **Approve** (the user's access becomes PAID for the plan period) or **Reject** with a reason.
3. **Record refund** records a refund you made yourself. DDCC never moves money.

---

## Part 2 – Web manager

### 2.1 Overview
Totals for projects (running, stopped, failed), websites, databases, deployments, builds, computers, users (free / paid / pending), payments waiting, storage, security alerts, backup status and recent activity. **Fix** buttons open the right page.

### 2.2 Projects – add your projects
**Web manager › Projects**

**A. An existing folder (any drive)**
1. Click **Add an existing project folder** → **Choose folder…** → **Read folder**.
2. DDCC reads the folder **without changing anything**. It finds every app (user app, admin panel, backend, API, worker, shared code…), its framework, port, scripts and databases. `.env` files are listed by name and never opened.
3. For a PostgreSQL project, keep **Create database … and link it** ticked to get its own database.
4. Click **Add project**.

**B. From GitHub**
1. Click **Import from GitHub**, paste the address, optionally choose a branch and a GitHub connection (needed for private repositories).
2. Choose **Download into** and a **New folder name**, then click **Download** and then **Add project**.

**C. More apps into one project** (several folders, repositories or ZIPs)
1. Open the project → **Apps** → **Add more apps**.
2. Choose **Another folder…**, **A GitHub repository…** or **A ZIP file…**, and optionally a role (Admin, User, Backend…).
3. Each app keeps its own folder and Git history. Nothing is moved or merged. ZIP files are checked completely before anything is unpacked, and only into a new folder.

### 2.3 Project Details
Click a project to open its Details.

**Overview & ready to run**
1. See what the project needs on this computer: Node.js, packages, database, settings.
2. Settings are filled in automatically where possible (database address, ports, generated secrets). Missing ones are listed.
3. **Approve the scripts.** DDCC shows each app's start and build scripts and any install-time scripts. Nothing runs until you approve, and a changed script must be approved again.
4. **Install packages** when asked (shown first, run only after you confirm).

**Apps**
- Each app with role, framework, port, scripts, "Needs running first", health path and restart-on-crash.
- **Start whole project / Stop whole project:** starts apps in the right order, each checked (port answers, health check passes) before the next.
- For projects with several apps: **Restart all**, **Start Admin / User / Backend** (that app plus the apps it needs), **Open Admin / User**, **Combined logs**, **Build all**, **Backup all**.
- **How the apps connect:** a map that only shows connections DDCC can prove (your settings, local addresses found in files with file and line, shared code packages), plus a warning when more than one app has database migrations.

**Data & code**
- Databases of the project, data files (SQL dumps, seeds), and **code checks**. Suggested fixes are previewed and applied only after your approval.

**Version control** (Git, local – no paid GitHub needed)
- See changes and history, commit the ticked files (warnings for `.env`, keys and secrets first), branches, pull and push (your local changes are never overwritten without asking), release tags.

**Build**
- Targets: Web (production, PWA), Windows (EXE, MSI, Portable), Android (APK, AAB). macOS and iOS are explained honestly: they need a Mac with Xcode; Windows alone cannot make signed Apple apps.
- **Build now:** runs the approved build script. The outputs are copied into DDCC's own builds folder, separate for each project and app. History, logs, **Open folder**, and **Remove outputs** (with confirmation).

**Publish online**
- Optional. For each app DDCC shows the suitable hosts (Vercel, Netlify, Cloudflare Pages, GitHub Pages, your own VPS…), the method, known free-tier limits, commercial-use rules and the credentials needed. It never subscribes to anything and never promises unlimited free hosting.
- Deploy by Git push, by upload with a host's API, or to your own server by SSH (you confirm the server's identity first). Each deployment is shown with its result.

### 2.4 Running apps
Every app DDCC started: status, port, memory and processor use, health, logs. **Stop**, **Restart**, **Open**. **Stop all** stops everything gracefully.

### 2.5 Databases
DDCC's own PostgreSQL (and MariaDB for MySQL projects, installed on request): each project database, its size and login, backups, and external databases (connection tested, credentials encrypted). DDCC never changes a database's structure silently; it backs up before any schema change.

### 2.6 Websites
1. **Add website:** the domain, and confirm you own it.
2. DDCC checks uptime, response time, HTTPS, security headers, SSL certificate and domain expiry, and DNS changes. **Publicly online** is shown only when a real check reached a public address; local addresses are always "this computer only".
3. **Hosting accounts:** connect Vercel, Netlify, Cloudflare or GitHub with a token (encrypted, only the last 4 characters shown) to add what the host says.
4. DDCC never changes live DNS records without your confirmation.

### 2.7 Security
- **Secrets in project files:** finds keys and passwords written in code (values masked).
- **Packages:** known vulnerabilities in dependencies.
- **Tools:** Gitleaks, Trivy, ClamAV and OWASP ZAP. Each is found on this computer and verified with a real test run before use.
- **Alerts & schedules:** automatic checks (off by default) and notifications.
- **Reports:** PDF, HTML or CSV.
- Only scan websites and systems you own or have permission to test.

### 2.8 Products – prepare a project for sale
**Web manager › Products**
1. **New product:** choose the project, tick the apps you sell, enter a name and version (e.g. 1.0.0).
2. **Review for sale:**
   - credentials in the code (masked);
   - private files that must never ship (`.env`, keys, certificates, database files);
   - the licence of every dependency, sorted as permissive / weak copyleft / strong copyleft / commercial restriction / unknown.

   This is automatic sorting, **not legal clearance**. Have unclear results checked.
3. **Branding & customers:**
   - product name, company, website, support email, colours, logo;
   - the settings each customer copy gets, never passwords or keys;
   - customers with their own branding and setting values, and a preview of each.
4. **Package:**
   1. Build every app first (Build tab).
   2. Choose the general package or a customer, then click **Prepare package**. DDCC checks everything and lists what goes in and what is left out (private files, source maps).
   3. Add release notes, and your own licence text if you have one.
   4. Tick **I approve this package** → **Make the package**. You get a new ZIP with LICENSE, THIRD-PARTY-NOTICES, an SBOM (CycloneDX), README, INSTALL, RELEASE-NOTES, USER-GUIDE, branding and settings, and the licence checker, plus a SHA-256 checksum. Source files are never removed.
5. **Licences:**
   1. Issue personal, professional, business, trial, lifetime, subscription or customer-specific licences: holder, number of devices, expiry.
   2. **Copy key** and give it to the customer. The product checks it offline with the public key included in every package (`licence/verify-licence.js`).
   3. **Activate device:** enter the device id the product shows. The limit is enforced, and deactivating frees a seat.
   4. **Revoke** with a reason, then give installations the new **Revocation list**. Offline copies only learn of it when they receive the list.

   Customer licences never affect DDCC's own users or your access.

### 2.9 Marketplace (optional)
**Web manager › Marketplace**. DDCC records sales; it never takes, sends or refunds money.
1. **New order:** product, customer, licence type, devices, expiry, the amount you agreed and the currency, and the payment method (bank transfer, cash, other, free).
2. **Approve payment** only after you have seen the money arrive. Enter the bank reference, optionally attach the slip, and optionally **Issue the licence now** (the key is shown to copy).
3. **Deliver a package:** **Copy to a folder…** puts the customer's package and its checksum where you choose. This is refused before payment, or for another customer's package.
4. **Record refund** (amount and reason; optionally revoke the licence). **Cancel order** for unpaid orders.
5. **Support:** save what a customer wrote, save your answer, close the request.
6. **Releases & user guide:** releases are recorded when you package. Write the product's user guide (Markdown); it is shipped as USER-GUIDE.md.

Online payment gateways are not built in (optional).

---

## Part 3 – Marketing

### 3.1 Website visitors (ready)
**Marketing › Website visitors**. Shows real visitor numbers for your websites, so you can see whether promotion works.

1. Click **Add visitor source** and choose one:
   - **Web server access log (file):** click **Browse…** and pick the access log your Apache or nginx server writes. DDCC only reads it. Free, nothing leaves this computer.
   - **Plausible Analytics:** your Plausible address (https://plausible.io or your own), the site domain, and a **Stats API key** (Plausible › Account settings › API keys).
   - **Matomo:** your Matomo address, the site ID number, and an **auth token** (Matomo › Personal › Security › Auth tokens; read access is enough).
   - **Google Analytics 4:** first connect your Google account in **Social media accounts › Google (Analytics & Search Console)** (see 3.2; in your Google Cloud project enable "Google Analytics Data API" and "Google Search Console API"). Then choose the account and enter the **property ID** (numbers, from GA4 Admin › Property details; not the G-… measurement ID).
   - **Google Search Console:** same Google account; enter the property exactly as Search Console shows it (`https://example.com/` or `sc-domain:example.com`). It shows **clicks from Google Search** and how often you were shown, plus top searches, not all visitors.
2. Click **Check and save**. DDCC asks the source for real data first; if it does not answer correctly, nothing is saved and the reason is shown.
3. Pick a source and **Last 7 / 30 / 90 days**: visitors, page views, visitors per day (hover a bar, or **Show as table**), top pages and where visitors came from.
4. **Check** tests a source again; **Remove** deletes it and its stored key from DDCC (the log file and your analytics account are not touched).

Good to know: "visitors" means slightly different things per tool, and the page says which. From a log file it is approximate (one IP address with one browser). Keys are stored encrypted on this computer and never shown again; a key saved on another computer must be entered again here. Plain http:// is allowed only for an analytics server on this computer.

### 3.2 Social media accounts (ready)
**Marketing › Social media accounts**. Connect up to **10 accounts per platform**: Facebook (Pages), Instagram, Threads, WhatsApp Business, LinkedIn, YouTube, X, TikTok and Pinterest. DDCC **never asks for your social media passwords**.

There are two official ways to connect an account:

**A. Sign in (Facebook, LinkedIn, YouTube, X, Pinterest, Google)**

The **Google (Analytics & Search Console)** card is only for reading visitor numbers: DDCC asks Google for read-only access and never posts with it.
1. Create a free developer app on the platform (the card shows the address, for example developers.facebook.com/apps).
2. In that app, add this redirect / callback address exactly: `http://127.0.0.1:47811/callback`
3. In DDCC click **Developer app** on the platform's card, paste the **Client ID** (App ID) and, if the app has one, the **Client secret**, then **Save app**.
4. Click **Sign in**. Your normal browser opens the platform's own sign-in page. Sign in there and allow access.
5. Back in DDCC the account appears on the card. If the platform renews sign-ins (LinkedIn, YouTube, X, Pinterest), **Check** renews an expired one automatically; otherwise sign in again when the date shown passes.

**B. Paste token (all platforms; the only way for Instagram, Threads, TikTok and WhatsApp)**
Those platforms only allow sign-in to an https website, which DDCC on your computer does not have.
1. Create an access token with the platform's official developer tools (Meta: Graph API Explorer or a system user in Business settings; TikTok: your app in the developer portal).
2. Click **Paste token**, paste it (WhatsApp also needs the **Phone number ID**), then **Check and save**.

In both cases DDCC first asks the platform which account the token belongs to and saves nothing if it does not answer. Connecting the same account again only replaces its token.

**Good to know**
- Cards marked **Paid or limited API** (X, WhatsApp) may cost money or allow very little on the free level. DDCC never subscribes to anything.
- Meta, TikTok, YouTube and Pinterest review new apps; until then posting may be limited or private. Each card says so.
- **Check** tests an account again; **Remove** deletes it and its token from DDCC. Also remove DDCC's access in the platform's settings if you no longer want it.
- Tokens are encrypted on this computer. On another computer, connect the accounts again.
- Nothing is posted from here yet. Posting comes in the next step, and only after your approval.

### 3.3 Posts (ready)
**Marketing › Posts**. Nothing is published without your approval.

1. Click **New post**. Write the text; add a **link** and a **picture address** if you like (both must start with https://; Instagram and Pinterest need a picture).
2. Under **Post to**, tick the accounts. For a Facebook account choose the **Page**; for Pinterest choose the **board**. The character limit of each chosen platform is shown (for example X: 280).
3. Optional: **Publish at** a date and time. Leave it empty to publish when you click **Publish now**.
4. **Save draft**. DDCC lists anything that must be fixed first (too long, missing picture, no board).
5. Click **Approve**. DDCC shows the exact text, the accounts and the time; confirm. If you edit an approved post, it goes back to draft and needs approval again.
6. **Publish now** (confirm), or wait for the planned time: DDCC checks every minute **while it is running**. If DDCC was closed and the post is more than 6 hours late, it is not published by itself; it shows **Missed its time** and waits for you to approve a new time.
7. The result is shown per account (published with its link, or the reason it failed). **Retry failed** tries only the accounts that failed; an account that already has the post never gets it twice.

**TikTok, YouTube and WhatsApp:** DDCC cannot publish this kind of post there (TikTok and YouTube take videos; WhatsApp is for messages to customers). For them the post shows **Copy text**; paste it on the platform yourself, then click **Mark as posted**.

Published posts stay in the list as a record and cannot be edited or deleted in DDCC. To remove a published post, delete it on the platform.

### 3.4 Campaigns (ready)
**Marketing › Campaigns**
1. **New campaign**: name, website, goal and audience, dates, and a **planned budget** (your plan only; DDCC never spends money).
2. When you write a post, choose the campaign in the post form.
3. Click the campaign's name to see its **calendar** (posts by date) and to change its status (planned, active, finished, cancelled). A campaign without posts or boosts can be deleted.

### 3.5 Free promotion for customers (ready)
**Marketing › Free promotion for customers**. You decide who gets free promotion; customers are never charged.
1. Set **Maximum customers with free promotion** and click **Save** (0 = nobody new can get it).
2. Choose a customer (an active normal user), set **how many free promotions per month**, and click **Give free promotion**. When the maximum is reached DDCC refuses until you raise it or **End** another customer's free promotion.
3. The customer asks from their own DDCC page (website and text). The request appears under **Requests**.
4. **Approve** makes a draft post in **Posts**; choose the accounts there and approve the post as usual (3.3). **Reject** lets you give a reason; a rejected request does not use up the customer's allowance.

The limits (maximum customers, monthly allowance) are checked by DDCC's backend, not only on screen.

### 3.6 Paid boosts (ready)
**Marketing › Campaigns › Paid boosts**. **DDCC never pays for or starts adverts.**
1. **Plan a boost**: platform, what to boost, budget, currency, days, audience, campaign.
2. **Approve cost**: DDCC shows the amount and reminds you that you pay the platform yourself.
3. Open the platform's ads manager (the address is shown), start the boost there with your own payment method, then click **I started it**.
4. When it ends, enter the amount **actually spent** (from the ads manager) and click **Finished**. The campaign shows the total recorded spend.

An approved boost cannot be changed; plan a new one instead.

### 3.7 Reports (ready)
**Marketing › Reports** shows only real numbers. A dash (–) means nobody reported that number; DDCC never estimates.
1. Choose **Last 7, 30 or 90 days**.
2. Click **Refresh results from platforms**. DDCC asks each platform for the likes, comments, shares, views and clicks of every post published in that period (Facebook Pages, X, LinkedIn, Threads, Instagram, Pinterest). If a platform refuses (for example, your app has no permission to read results yet), the reason is listed, and that post's result line in **Posts** says why.
3. The page shows totals, one line per platform and one line per campaign (planned budget, spend you recorded, results).
4. **Paid boosts** shows the spend you entered for finished boosts, and the amounts you approved that have not finished yet.
5. **Free promotion** shows how many customers have it and how many requests are waiting, approved or rejected.
6. Choose a visitor source (from 3.1) to see your website visitors and how many came from social media.
7. **Save post results (CSV)** saves one row per published post for a spreadsheet. Text that looks like a formula is made harmless.

Results are read only when you click Refresh, so the page shows when they were read.

### 3.8 Website marketing check (ready)
**Marketing › Website marketing check** looks at a website you added in **Websites** the way a search engine and a social media platform would. It only reads the site and never changes it.
1. Choose the website and click **Check now**.
2. Each line says **OK**, **Improve**, **Problem** or **Optional**, and what to change:
   - search engines: page title, description, "noindex", robots.txt (for example a leftover "Disallow: /"), sitemap, main address (canonical), structured data;
   - sharing previews: og:title, og:description, og:image (DDCC checks that the picture really loads), the X card;
   - page basics: https, one main heading, language, phone view, picture descriptions, site icon.
3. The box at the top shows roughly what people see when your link is shared.

Earlier checks are kept, so you can compare after you fix something.

### 3.9 Pictures for social media (ready)
**Marketing › Pictures for social media** makes posters, link previews and post pictures. DDCC draws them on this computer: free, offline, nothing is uploaded.
1. Optionally **Start from a product** (fills in the title from Products).
2. Choose a **template** (Bold, Split, Offer, Minimal) and a **size** (link preview 1200 × 630, Instagram square / portrait, story 1080 × 1920, X header, Pinterest pin).
3. Enter the title and, if you like, a subtitle, button text, badge (for example "20% OFF") and website. Pick the colours. **Choose picture…** adds a PNG or JPEG photo.
4. **Preview**, then **Save as PNG**. Upload the picture on the platform, or put it on your website and use its https address in a post.

### 3.10 Launch checklist (ready)
Open a campaign in **Marketing › Campaigns**. The **Launch checklist** shows what is done and what is missing, worked out from what DDCC really has (you cannot tick it by hand): goal and website, website added in Websites, marketing check without problems, visitor numbers, social accounts, pictures, posts for the campaign, approval, published, results read. Each open item says where to do it.

### 3.11 Not built yet
Writing help (captions, hashtags, texts in several languages) and video posting to TikTok and YouTube.

---

## What DDCC never does

- Delete or overwrite your project files without your approval.
- Run a project's scripts before you approve them.
- Expose local services to the internet by default.
- Show or store passwords, API keys or tokens in plain text (they are encrypted with Windows DPAPI).
- Change live websites, DNS, databases or source code without your approval.
- Subscribe to paid services or charge free users.
- Claim a feature works when it has not been checked.

## Troubleshooting

| Problem | What to do |
|---|---|
| DDCC shows "database not running" | Wait 30 seconds; it restarts its database itself. If it stays, open **Setup › System** and use the database repair. Check that the drive holding `%LOCALAPPDATA%` has free space. |
| A project will not start | Open its Details → **Overview & ready to run** and fix what is listed (scripts not approved, packages not installed, missing settings, port in use). Look at the app's log in **Running apps**. |
| "Port already in use" | Another program uses that port. Stop it, or change the app's port in **Apps**. |
| Automatic setup failed for a program | Read the message next to it. Retry with **Fix** on **Setup › System**, or install it from the publisher's page. |
| A drive is missing | Projects on a removed USB drive show "Folder not found". Plug it back in; nothing is lost. |
| A backup cannot be opened on another computer | Backups protected with the **Windows account** only open for the same Windows user. Use **password** protection for backups you move. |
| A token or SSH key "cannot be read here" | Secrets are encrypted for one computer and Windows account. Add them again on the other computer. |
| Licence keys cannot be issued on a second computer | The signing key lives on the computer that first issued licences. Issue licences there. |
