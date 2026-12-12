# IEEE MergeMail 📧

IEEE MergeMail is a secure, full-stack mail merge web application designed to help you compose and send personalized bulk emails. It features a dark glassmorphism UI, a Gmail-style rich text formatting toolbar (with an optional raw HTML source mode), dynamic placeholder injection, inline images, custom attachments (local uploads, remote URLs, and MEGA.nz links), live per-recipient previewing, hardened authentication with Forgot Password recovery, and real-time queue monitoring.

---

## ✨ Features

- ✍️ **Gmail-Style Rich Text Composer**:
  - Floating pill formatting toolbar with **Font Family**, **Font Size (`TT`)**, **Bold**, **Italic**, **Underline**, **Text & Highlight Colors**, **Alignment**, **Numbered/Bulleted Lists**, **Indent/Outdent**, **Blockquote**, **Strikethrough**, and **Remove Formatting**.
  - Bottom action bar with **`Aa` toolbar toggle**, **File Attachments**, **Insert Link** popover, **Emoji Picker**, **Insert Image** (inline `cid:` or public URL), and **`</> HTML` source mode** toggle.
- 📂 **Flexible Data Import**: Drag & drop CSV or Excel (`.xlsx`, `.xls`) files to load recipient lists, or download sample CSV/Excel templates.
- 🏷️ **Dynamic Placeholders**: Automatically detects spreadsheet columns (e.g., `{{Email}}`, `{{Name}}`) and inserts them at your cursor in the subject or email body.
- 📎 **Advanced Attachments & Inline Images**:
  - Upload local files directly in the browser (global or matched per recipient via spreadsheet columns).
  - Attach remote `http://` / `https://` URLs (with SSRF protection) or shared **MEGA.nz** links (resolved and downloaded via `megajs`).
  - Embed self-contained inline images (`cid:`) directly into your email body.
- 👁️ **Live Interactive Preview**: Step through recipients to inspect exact rendered HTML/plain text output, headers, and attachments before sending.
- 🔐 **Hardened Authentication & Forgot Password**:
  - Interactive split-screen auth studio with live **Password Strength Meter** and requirement chips.
  - Host-approved **Sign Up** flow (6-digit OTP emailed to the host administrator).
  - **Forgot Password** flow (`Reset Your Password` → 6-digit email OTP → `Create New Password` with automatic session invalidation).
- 📊 **Real-Time Queue Monitor**: Control delay between emails, pause/resume/stop bulk sends, and inspect live per-recipient status logs.

---

## 🔒 Security Highlights

- **Authenticated Email Dispatch**: `POST /api/send-email` requires a valid `Authorization: Bearer <token>` session verified against the database (7-day max session lifetime).
- **Verified Registration Only**: Direct open registration (`/api/auth/register`) is disabled; all new accounts require host-approved 6-digit OTP verification.
- **Brute-Force & OTP Protection**: In-memory rate limiting on auth/reset routes, `crypto.randomInt` 6-digit OTPs, 10-minute expiration, and a 5-attempt limit per code.
- **Password Policy**: Minimum 8 characters with uppercase, lowercase, number, and symbol enforced on signup and password reset, hashed with `bcryptjs` (cost 12).
- **SSRF & Header Hardening**: Blocks private/loopback/metadata IP ranges in remote attachment URLs, escapes HTML in system emails, and sets `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Permissions-Policy` headers.

---

## 🛠️ Tech Stack

- **Frontend**: HTML5, Vanilla CSS3, JavaScript (ES6), FontAwesome, PapaParse, SheetJS, Canvas Confetti.
- **Backend**: Node.js, Express, Nodemailer, `bcryptjs`, `megajs`.
- **Database**: SQLite (`mergemail.db` for local development) or PostgreSQL (`pg`, automatically used when `POSTGRES_URL` or `DATABASE_URL` is set).
- **Deployment**: Pre-configured for **Vercel** (`vercel.json`).

---

## 🚀 How to Run Locally

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/Abhijit12322/Mail_merge_web.git
cd Mail_merge_web
npm install
```

### 2. Configure Environment Variables
Create a `.env` file in the project root (see `.env.example`):

```env
# Required SMTP Configuration
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-app-password
SMTP_SECURE=true

# Optional Security & Database Overrides
# ADMIN_PASSWORD=YourStrongAdminPassword1!
# POSTGRES_URL=postgres://user:pass@host:5432/dbname
# ALLOWED_ORIGIN=https://your-domain.vercel.app
```

> **Note:** On first startup, if no `admin` user exists and `ADMIN_PASSWORD` is not set, a random password for `admin` is generated and printed once in the server console.

### 3. Start the Server
```bash
npm start
```
The server runs on `http://localhost:3000` (or `process.env.PORT`).

---

## ☁️ Deployment (Vercel)

This project is pre-configured for **Vercel** via `vercel.json`:
1. Connect your repository to your **Vercel Dashboard**.
2. Add your environment variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, and `POSTGRES_URL` / `DATABASE_URL` for persistent serverless storage).
3. `vercel.json` automatically routes:
   - `/api/*` → `/api/index.js` (Express API)
   - `/*` → `/public/*` (Static frontend assets)

### Deploying to Multiple Vercel Hobby Accounts from One GitHub Repo
On Vercel's Hobby plan, automatic Git-triggered deployments only run when the Git commit author matches the Vercel account owner. To deploy this single GitHub repository to multiple Vercel accounts (e.g., separate club/chapter accounts), deployments are handled by **GitHub Actions** in `.github/workflows/deploy-vercel.yml`.

#### How to Add Another Vercel Account
1. **Collect 3 values from the new Vercel account**:
   - **Token**: **Account Settings → Tokens → Create**
   - **Org ID**: **Account Settings → General → Vercel ID** (for personal Hobby accounts) or **Team Settings → General → Team ID** (`team_...`)
   - **Project ID**: **Project → Settings → General → Project ID** (`prj_...`)
2. **Configure the Vercel Project's own Environment Variables** (**Project → Settings → Environment Variables**):
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`
   - `POSTGRES_URL` (or `DATABASE_URL`) — give each project its own database so users/sessions stay isolated and persistent across serverless restarts.
   - *(Optional)* Disconnect **Settings → Git** on the Vercel project to avoid "not a member" commit-author warnings; GitHub Actions will deploy directly.
3. **Add 3 Secrets to GitHub** (**Repo → Settings → Secrets and variables → Actions → New repository secret**), e.g. for an account named `NEWACCOUNT`:
   - `VERCEL_TOKEN_NEWACCOUNT`
   - `VERCEL_ORG_ID_NEWACCOUNT`
   - `VERCEL_PROJECT_ID_NEWACCOUNT`
4. **Add the entry to `.github/workflows/deploy-vercel.yml`** under `jobs.deploy.strategy.matrix.include`:
   ```yaml
   - name: NEWACCOUNT
     token_key: VERCEL_TOKEN_NEWACCOUNT
     org_key: VERCEL_ORG_ID_NEWACCOUNT
     project_key: VERCEL_PROJECT_ID_NEWACCOUNT
   ```
   > **Important:** GitHub Actions does not allow referencing `secrets.*` directly inside `strategy.matrix`. Always store the **secret key names** (`token_key`, `org_key`, `project_key`) in `matrix.include` so the workflow steps can resolve them via `secrets[matrix.*]`.

> Each Vercel project uses its own environment variables and `VERCEL_PROJECT_ID`, so adding or deploying this app will **not** affect any other projects hosted on the same Vercel account.

---

## 📧 Gmail App Password Reminder

For **Gmail** accounts, standard account passwords are blocked by Google SMTP. You **must** use a 16-character **App Password**:
1. Go to your Google Account Settings and enable **2-Step Verification**.
2. Search for **App Passwords** and generate a password for "Mail".
3. Set that 16-character code as `SMTP_PASS` in your `.env` or deployment environment variables.
