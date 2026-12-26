# DDCC – User Guide

This guide is for **normal users** of DDCC (Dhanushka Digital Control Centre): people who were given an account with FREE or PAID access. If you are an administrator, read the **Admin Guide** (`ADMIN-GUIDE.md`) instead.

You only ever see the parts of DDCC your administrator has allowed. Administrator controls are never shown to you, and DDCC also blocks them behind the scenes, so nothing can be changed by accident.

---

## 1. Open DDCC

1. Double-click the **DDCC** icon on your desktop, or open it from the **Start menu**.
2. Wait a few seconds while DDCC starts its own built-in services. You do **not** need to install Node.js, PostgreSQL or Docker yourself.
3. The sign-in screen appears.

## 2. Create an account (first time only)

1. On the sign-in screen, choose **User login**.
2. Click **Register new account**.
3. Fill in your name, email or user name, and a strong password (at least 10 characters, mixing letters, numbers and symbols).
4. Click **Register**.
5. You will see **Registration received**. New accounts are reviewed by the administrator before they can sign in.
6. Wait until the administrator approves your account. They also decide whether your access is **FREE** or **PAID**. You are never charged automatically.

## 3. Sign in

1. Open DDCC and choose **User login**.
2. Enter your email or user name and your password.
3. Click **Sign in**.
4. If DDCC asks you to **change your password** (for example after an administrator reset it), choose a new strong password and confirm it.

If sign-in fails, check the password and try again. After several wrong tries DDCC waits a short time before allowing another try, to protect your account. If your account is still waiting for approval, has expired or was suspended, DDCC tells you so; contact your administrator.

## 4. Your dashboard

After signing in you see **My dashboard**. It contains:

| Section | What it shows |
|---|---|
| **What you can use** | The modules (features) your administrator gave you, and any limits of your plan (for example how many projects). If it says *"No modules yet"*, ask your administrator for access. |
| **FREE / PAID access** | Your access type and, for PAID access, the plan and the date it runs until. |
| **My payments** | Payments you have made and whether the administrator has approved them. |
| **Messages** | Messages from the administrator (for example "your payment was approved"). |
| **Projects** | Only if your access includes Projects: your own projects. You never see other people's projects. |

## 5. Pay for PAID access (bank transfer)

DDCC does not take card payments by itself. Payments are checked by hand by the administrator.

1. Ask your administrator which plan you need and the bank details.
2. Make the bank transfer from your bank.
3. Send the administrator the bank reference and, if they ask, a photo or PDF of the bank slip (by email or however you normally contact them).
4. The administrator records the payment in DDCC and checks it. It then appears in **My payments**.
5. When it is approved you get a message, and your access changes to PAID until the date shown.

If a payment is refused or refunded, the reason appears in **My payments**.

## 6. Work with your projects (if allowed)

If your access includes **Projects**:

### 6.1 Add a project folder
1. In **Projects**, click **Add an existing project folder**.
2. Click **Choose folder…** and pick the folder of your project. It can be on any drive; you do not have to move it.
3. Click **Read folder**. DDCC looks at the files **without changing anything** and fills in the details: name, framework, apps (for example user app, admin panel, backend), ports and database libraries.
4. Check the details, then click **Add project**.

DDCC never opens your `.env` files (they hold passwords); it only lists their names.

### 6.2 Import from GitHub
1. Click **Import from GitHub**.
2. Paste the repository address (for example `https://github.com/you/your-app`). Optionally enter a branch.
3. Choose **Download into** (a folder) and a **New folder name**.
4. Click **Download**. When it finishes, check the details and click **Add project**.

### 6.3 Look at a project
Click a project to open its **Details**:
- **Overview & ready to run** – what the project needs on this computer and whether it is ready.
- **Apps** – each part of the project (user app, admin panel, backend, …), its framework, port and scripts.
- **Data & code** – databases, data files and code checks.

Some actions (running scripts, building, publishing) need an administrator. DDCC never runs a project's scripts until an administrator has approved them.

## 7. Your limits

Your plan may limit, for example, the number of projects. If you reach a limit, DDCC tells you plainly and nothing is lost. Ask your administrator if you need more.

## 7a. Free promotion (only if the administrator gave it to you)
If the administrator gave your account free promotion, your dashboard shows a **Free promotion** card with how many you can still ask for this month.
1. Enter your **website address** and a short text about what should be promoted (an offer, a product).
2. Click **Ask for free promotion**.
3. The card shows the status: *waiting for the administrator*, *approved – being prepared*, *published*, or *not accepted* (with the reason). A request that was not accepted does not count towards your monthly number.

Free promotion is free: you are never charged for it. The administrator decides what is posted and where.

## 7b. Install programs on this computer (only if the Owner allowed it)
If the Owner of this computer allowed it, your dashboard shows a **This computer** card listing programs your projects may need (Node.js, Git, Python, PHP…).
1. Click **Install** next to a missing program, or **Fix** next to one that is not working. **Install what is missing** installs several at once.
2. Tick the box to accept the program's licence and click **Install**. Windows may ask for permission.
3. Wait: the card shows the progress and checks the program again when it is done.

If you installed DDCC on your own computer, you are its Owner: use **Setup › Computers › System** instead.

## 8. Sign out

Click **Sign out** at the top right. Always sign out on a shared computer.

## 9. Common questions

**DDCC says my account is waiting for approval.** The administrator has not approved it yet. Contact them.

**I do not see a feature someone else has.** Your administrator decides which modules each user gets. Ask them.

**I forgot my password.** Ask your administrator to reset it. You will be asked to choose a new one at your next sign-in.

**Is my password safe?** Passwords are stored only as secure one-way hashes; nobody, including the administrator, can read them.

**Does DDCC need the internet?** No for everyday local work. It needs the internet only for things that are online by nature, such as downloading from GitHub.
