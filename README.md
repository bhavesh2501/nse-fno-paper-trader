# 🇮🇳 Indian NSE F&O Paper Trader (Cloud 24/7 — Free)

> **PAPER TRADING ONLY:** Simulated NIFTY & BANKNIFTY F&O engine with realistic brokerage, STT, slippage, and Black-Scholes option pricing. Zero real money, zero broker logins required.

- **Live Dashboard:** Open [`reports/daily_summary.md`](./reports/daily_summary.md) anytime (even on your phone!).
- **Schedule:** Runs automatically on GitHub Actions **Mon–Fri 09:15–15:25 IST** + **7:00 PM IST Daily Recap**.
- **Active Strategy:** `vwap_ema_momentum` (Backtest Profit Factor `1.23`, Win Rate `43.6%`).

---

## Simple 5-Minute Cloud Setup (PC Can Stay OFF)

### Step 1: Create a free Public Repository on GitHub
1. Go to [github.com/new](https://github.com/new) (sign up free if needed).
2. Repository name: `nse-fno-paper-trader`
3. Select **Public** (free unlimited cloud minutes — there are no passwords or real money here).
4. Click **Create repository**.

### Step 2: Upload this folder
Open PowerShell on your PC and run (replace `YOUR_USERNAME` with your GitHub username):
```powershell
cd "C:\Users\bhave\.gemini\antigravity\scratch\fno-crypto-paper-trader\repos\nse-fno-paper-trader"
git init
git branch -M main
git add .
git commit -m "Initial NSE F&O paper trader"
git remote add origin https://github.com/YOUR_USERNAME/nse-fno-paper-trader.git
git push -u origin main
```

### Step 3: Turn ON Telegram Alerts (Optional — 2 Minutes)
1. In Telegram on your phone, message **@BotFather** → send `/newbot` → follow prompts → copy the **Bot Token**.
2. Message **@userinfobot** in Telegram → copy your numeric **Id** (your Chat ID).
3. Message your new bot once (tap **Start**).
4. In your GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret**:
   - Name: `TELEGRAM_BOT_TOKEN` | Secret: *(paste Bot Token)*
   - Name: `TELEGRAM_CHAT_ID` | Secret: *(paste Chat ID)*
5. Go to the **Actions** tab → click **NSE F&O Paper Trader** → click **Run workflow** (check `test_telegram` to confirm you get a message on your phone!).
