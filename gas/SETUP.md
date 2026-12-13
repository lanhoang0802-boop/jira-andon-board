# Google Apps Script Setup Guide (Jira Operations Andon Board)

Google Sheet: `https://docs.google.com/spreadsheets/d/1YMMCCF4CUniIRaE_1fO5x8zHI3heoX6EbMF6WYRpLOM/edit`

## 1. Paste `gas/Code.gs`
1. Open the Google Sheet above → click **Extensions → Apps Script**.
2. Delete any default `myFunction` code in `Code.gs` and paste the entire contents of `gas/Code.gs`.
3. Click **Save** (`Ctrl+S`) and rename the project to **`Jira Andon Board API`**.

## 2. Add Script Properties (Keep Jira Token Private)
1. Click the gear icon (**Project Settings**) in the left sidebar → scroll to **Script Properties** → **Add script property**:
   - `JIRA_BASE_URL` = `https://kolbiss.jira.com`
   - `JIRA_EMAIL` = `lanhoang0802@gmail.com`
   - `JIRA_API_TOKEN` = *(paste your Jira API token)*
   - `SPREADSHEET_ID` = `1YMMCCF4CUniIRaE_1fO5x8zHI3heoX6EbMF6WYRpLOM`
2. Click **Save script properties**.

## 3. Seed Data & Enable 1-Minute Auto-Sync
1. Back in the **Editor** (`Code.gs`), select **`setupAutoSyncTrigger`** from the top function dropdown → click **Run** (approve permissions once when prompted).
   - This creates the `Andon_Issues` & `Andon_Meta` tabs and starts automatic 1-minute live Jira delta sync 24/7!
2. Select **`initialBackfillMonth`** from the dropdown → click **Run** to load this month's Jira data into your Google Sheet immediately.

## 4. Deploy as Web App
1. Click **Deploy → New deployment**.
2. Click the gear next to *Select type* → choose **Web app**.
   - **Description:** `v1 Live Andon Board`
   - **Execute as:** `Me (lanhoang0802@gmail.com)`
   - **Who has access:** `Anyone`
3. Click **Deploy** → copy the **Web app URL** (`https://script.google.com/macros/s/.../exec`).

## 5. Wire into GitHub Pages
Set `window.ANDON_GAS_URL` inside `docs/config.js` to your Web App URL and push to `main`!
