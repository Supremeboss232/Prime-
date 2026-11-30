# Stocker Prime Global — White-Label Forex, Crypto & Automated Wealth Brokerage

A commercial, client-ready **Forex, Crypto & Automated Wealth Investment Brokerage Platform** powered by a **FastAPI** execution engine and **CourierSUPABASE / PostgreSQL** hybrid storage.

---

## Live Local URLs

```powershell
.\.venv\Scripts\python.exe main.py
```

- **Public Website & Investment Plans:** `http://127.0.0.1:8000/`
- **Customer Trading, Crypto & Wealth Portal:** `http://127.0.0.1:8000/dashboard.html`
- **Company Owner & Dealing Desk Admin Console:** `http://127.0.0.1:8000/admin.html`
- **FastAPI OpenAPI Specification:** `http://127.0.0.1:8000/api/docs`

### Company Owner / Admin Console Login (`ADMIN` Role)
- **URL:** `http://127.0.0.1:8000/admin.html`
- **Email:** `admin@tastyfx-stocker.com`
- **Password:** `TastyFXAdmin#2026!`

### Sample Customer Account (`TRADER` Role)
- **URL:** `http://127.0.0.1:8000/dashboard.html`
- **Email:** `trader@tastyfx-stocker.com`
- **Password:** `TastyFX#2026!`

---

## Commercial Features Built for Live Client Deployment

1. **White-Label Company Branding & Payment Rails (`admin.html` → Tab 2: Company Name & Payment Wallets)**
   - The company owner can change the **Company Brand Name**, **Tagline**, **Support Email**, **Phone Number**, **Headquarters Address**, **Regulatory Disclosure**, and **Official Custody Deposit Wallets (`BTC`, `ETH`, `USDT-TRC20`, `USDT-ERC20`, `SOL`) & Bank Wire Instructions** directly from the Admin Console (`PUT /api/v1/admin/company-settings`).
   - Every page of the website updates automatically in real time.

2. **Real Live Global Forex & Crypto Pricing + ECN Trading (`app/market_engine.py`)**
   - Pulls live global spot prices from Coinbase (`BTC/USD`, `ETH/USD`, `SOL/USD`) and live G10 FX rates (`EUR/USD`, `GBP/USD`, `USD/JPY`, `AUD/USD`, `USD/CAD`, `USD/CHF`, `NZD/USD`, `EUR/GBP`, `EUR/JPY`, `GBP/JPY`, `USD/MXN`, `XAU/USD`, `US500`) with continuous WebSocket streaming (`/ws/markets`).
   - Full ECN trading terminal with multi-timeframe candlestick charts, EMA(20/50) & RSI(14) quant signals, Market/Limit/Stop orders, Stop-Loss/Take-Profit protection, and up to **$20/$1M Active Trader Cash Rebates**.

3. **Instant Crypto & Fiat Buy / Sell / Swap Desk (`dashboard.html` → Tab 3: Buy / Swap Crypto)**
   - Every customer has segregated multi-asset wallets (`USD Cash`, `BTC`, `ETH`, `USDT`, `SOL`) and can convert USD ↔ Crypto instantaneously at live market spot rates (`POST /api/v1/crypto/swap`).

4. **Automated Wealth & Crypto Daily ROI Investment Plans (`dashboard.html` → Tab 2: Invest & Grow)**
   - Customers can invest USD, USDT, or accrued profits into 4 managed copy-trading & algorithmic yield portfolios:
     - **Starter FX & Crypto Yield:** `1.80% / Day` for 7 Days (`$250 – $4,999`)
     - **Prime Algo FX & Gold Vault:** `2.50% / Day` for 14 Days (`$5,000 – $24,999`)
     - **Institutional Crypto & Multi-Asset Desk:** `3.20% / Day` for 30 Days (`$25,000 – $99,999`)
     - **Executive Sovereign Wealth Syndicate:** `4.00% / Day` for 45 Days (`$100,000 – $2,500,000`)
   - Admin can trigger 1-click **Daily ROI Yield Distributions** (`POST /api/v1/admin/investments/distribute-roi`) across all active customer portfolios or credit individual customer profits (`PATCH /api/v1/admin/users/{id}`).

5. **Customer Deposits & Earning Payouts Queue (`dashboard.html` → Tab 4 & `admin.html` → Tab 1)**
   - **Customer Deposits:** Customers send Crypto (`BTC`, `ETH`, `USDT-TRC20`) or Bank Wire to the company's configured custody addresses and submit their TXHash/Reference (`POST /api/v1/payouts/request`).
   - **Customer Earning Payouts:** Customers request withdrawals of their ROI & trading profits to their personal Crypto Wallet Address or Bank Account.
   - **Admin Treasury Approval:** The Admin Payouts Queue (`admin.html` → Tab 1) displays the customer's exact destination wallet/bank address and lets the admin **Approve & Mark Paid (with Blockchain TXHash)** or **Reject & Refund** (`POST /api/v1/admin/payouts/{req_id}/process`).
