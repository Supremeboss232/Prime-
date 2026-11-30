import csv
import html
import io
import uuid
from typing import Any, Dict, List, Optional, Tuple

from app.db.engine import _now_iso, db, dec_usd


def record_journal_entry(
    reference_code: str,
    entry_type: str,
    description: str,
    lines: List[Tuple[str, float, float]],
    user_id: Optional[str] = None,
) -> str:
    """
    Records a balanced double-entry accounting journal entry.
    Each line is `(account_code, debit_usd, credit_usd)`.
    Raises ValueError if total debits != total credits.
    """
    total_debits = dec_usd(sum(max(0.0, float(d)) for _, d, _ in lines))
    total_credits = dec_usd(sum(max(0.0, float(c)) for _, _, c in lines))
    if abs(total_debits - total_credits) > 0.01:
        raise ValueError(
            f"Unbalanced journal entry rejected ({entry_type}): debits={total_debits} != credits={total_credits}"
        )

    jid = f"je-{uuid.uuid4().hex[:12]}"
    now = _now_iso()
    with db.transaction():
        db.execute_query(
            """
            INSERT INTO journal_entries (id, reference_code, entry_type, user_id, description, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (jid, reference_code[:64], entry_type[:64], user_id, description[:400], now),
            fetch="none",
        )
        for acct_code, dr, cr in lines:
            db.execute_query(
                """
                INSERT INTO ledger_lines (id, journal_id, user_id, account_code, debit_usd, credit_usd, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    jid,
                    user_id,
                    acct_code[:80],
                    dec_usd(dr),
                    dec_usd(cr),
                    now,
                ),
                fetch="none",
            )
    return jid


def verify_ledger_integrity() -> Dict[str, Any]:
    """Audits all general ledger lines to verify global Debit == Credit equilibrium."""
    row = db.execute_query(
        "SELECT COALESCE(SUM(debit_usd), 0.0) AS total_dr, COALESCE(SUM(credit_usd), 0.0) AS total_cr, COUNT(*) AS line_count FROM ledger_lines",
        fetch="one",
    ) or {"total_dr": 0.0, "total_cr": 0.0, "line_count": 0}
    total_dr = dec_usd(row.get("total_dr") or 0.0)
    total_cr = dec_usd(row.get("total_cr") or 0.0)
    diff = dec_usd(abs(total_dr - total_cr))
    return {
        "balanced": diff <= 0.05,
        "total_debits_usd": total_dr,
        "total_credits_usd": total_cr,
        "variance_usd": diff,
        "ledger_lines_count": int(row.get("line_count") or 0),
    }


def _csv_safe(val: Any) -> str:
    """Neutralizes spreadsheet formula injection (CWE-1236) in exported text cells."""
    s = str(val or "")
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def build_statement_csv(user_id: str) -> str:
    """Exports client's financial transactions and settled trades as institutional CSV."""
    txs = db.execute_query(
        "SELECT reference_code, tx_type, method, amount_usd, balance_after, status, notes, created_at FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC",
        (user_id,),
    )
    orders = db.execute_query(
        "SELECT id, account_mode, symbol, side, order_type, lots, entry_price, close_price, rebate_usd, realized_pnl, status, opened_at, closed_at FROM orders_positions WHERE user_id = ? ORDER BY opened_at DESC",
        (user_id,),
    )

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["SECTION", "TIMESTAMP", "REFERENCE", "TYPE/SYMBOL", "CHANNEL/SIDE", "AMOUNT_OR_PNL_USD", "BALANCE_AFTER_OR_PRICE", "STATUS", "DETAILS"])

    for tx in txs:
        writer.writerow([
            "LEDGER",
            tx.get("created_at", ""),
            _csv_safe(tx.get("reference_code", "")),
            _csv_safe(tx.get("tx_type", "")),
            _csv_safe(tx.get("method", "")),
            f"{float(tx.get('amount_usd') or 0.0):.2f}",
            f"{float(tx.get('balance_after') or 0.0):.2f}",
            _csv_safe(tx.get("status", "")),
            _csv_safe(tx.get("notes", "")),
        ])
    for o in orders:
        writer.writerow([
            f"ORDER_{o.get('account_mode', 'LIVE')}",
            o.get("closed_at") or o.get("opened_at", ""),
            _csv_safe(o.get("id", "")),
            _csv_safe(o.get("symbol", "")),
            f"{o.get('side', '')} {float(o.get('lots') or 0.0):.2f}L",
            f"{float(o.get('realized_pnl') or 0.0):.2f}",
            f"Entry {o.get('entry_price', '')} / Exit {o.get('close_price') or '-'}",
            _csv_safe(o.get("status", "")),
            f"Rebate +${float(o.get('rebate_usd') or 0.0):.2f}",
        ])
    return output.getvalue()


def build_statement_html(user: Dict[str, Any], company: Dict[str, str]) -> str:
    """Builds a print-ready institutional account statement for PDF/Print export."""
    txs = db.execute_query(
        "SELECT * FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 60",
        (user["id"],),
    )
    orders = db.execute_query(
        "SELECT * FROM orders_positions WHERE user_id = ? AND status = 'CLOSED' ORDER BY closed_at DESC LIMIT 40",
        (user["id"],),
    )
    co_name = html.escape(company.get("company_name", "Stocker Prime Global"))
    legal_name = html.escape(company.get("legal_entity_name", co_name))
    client_name = html.escape(str(user.get("full_name", "")))
    acct_num = html.escape(str(user.get("account_number", "")))

    tx_rows = "".join(
        f"<tr><td>{html.escape(str(t['created_at'])[:19])}</td><td><code>{html.escape(str(t['reference_code']))}</code></td>"
        f"<td>{html.escape(str(t['tx_type']))}</td><td>{html.escape(str(t['method']))}</td>"
        f"<td style='text-align:right;font-weight:bold'>${float(t['amount_usd']):,.2f}</td>"
        f"<td style='text-align:right'>${float(t['balance_after']):,.2f}</td></tr>"
        for t in txs
    ) or "<tr><td colspan='6'>No financial ledger entries in period.</td></tr>"

    ord_rows = "".join(
        f"<tr><td><code>{html.escape(str(o['id']))}</code></td><td>{html.escape(str(o['symbol']))}</td>"
        f"<td>{html.escape(str(o['side']))} ({float(o['lots']):.2f}L)</td><td>{o['entry_price']} → {o['close_price'] or '-'}</td>"
        f"<td style='text-align:right'>+${float(o['rebate_usd'] or 0):,.2f}</td>"
        f"<td style='text-align:right;font-weight:bold'>${float(o['realized_pnl'] or 0):,.2f}</td></tr>"
        for o in orders
    ) or "<tr><td colspan='6'>No closed trades in period.</td></tr>"

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Account Statement — {acct_num} | {co_name}</title>
<style>
  body {{ font-family: Arial, sans-serif; color: #0f172a; margin: 36px; line-height: 1.5; }}
  .hdr {{ display:flex; justify-content:space-between; border-bottom:2px solid #0f172a; padding-bottom:14px; margin-bottom:22px; }}
  .box-grid {{ display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:24px; }}
  .box {{ border:1px solid #cbd5e1; border-radius:8px; padding:12px; background:#f8fafc; }}
  .lbl {{ font-size:11px; color:#64748b; text-transform:uppercase; }}
  .val {{ font-size:18px; font-weight:700; margin-top:4px; }}
  table {{ width:100%; border-collapse:collapse; margin-bottom:26px; font-size:12px; }}
  th, td {{ border-bottom:1px solid #e2e8f0; padding:8px; text-align:left; }}
  th {{ background:#f1f5f9; text-transform:uppercase; font-size:11px; color:#475569; }}
  @media print {{ .no-print {{ display:none; }} }}
</style>
</head>
<body>
  <div class="hdr">
    <div>
      <h2 style="margin:0;">{co_name} — Official Account Statement</h2>
      <div style="font-size:12px;color:#475569;">{legal_name} • {html.escape(company.get('office_address') or company.get('hq_address', ''))}</div>
    </div>
    <div style="text-align:right;font-size:12px;">
      <div><strong>Client:</strong> {client_name}</div>
      <div><strong>Account #:</strong> {acct_num}</div>
      <div><strong>Generated:</strong> {html.escape(_now_iso()[:19])} UTC</div>
      <div class="no-print" style="margin-top:8px;font-size:11px;color:#64748b;">Press Ctrl+P / Cmd+P to Print or Save PDF</div>
    </div>
  </div>
  <div class="box-grid">
    <div class="box"><div class="lbl">Live Cash Balance</div><div class="val">${float(user.get('cash_balance') or 0):,.2f}</div></div>
    <div class="box"><div class="lbl">Withdrawable Earnings</div><div class="val">${float(user.get('earnings_balance') or 0):,.2f}</div></div>
    <div class="box"><div class="lbl">Invested Principal</div><div class="val">${float(user.get('invested_balance') or 0):,.2f}</div></div>
    <div class="box"><div class="lbl">Compliance Tier</div><div class="val" style="font-size:13px;">{html.escape(str(user.get('kyc_status', '')))}</div></div>
  </div>
  <h3>Cashier &amp; ROI Financial Ledger</h3>
  <table><thead><tr><th>Timestamp</th><th>Reference</th><th>Event Type</th><th>Rail / Channel</th><th style="text-align:right">Amount (USD)</th><th style="text-align:right">Cash Balance After</th></tr></thead><tbody>{tx_rows}</tbody></table>
  <h3>Settled ECN Trade Confirmations</h3>
  <table><thead><tr><th>Ticket #</th><th>Instrument</th><th>Side / Volume</th><th>Execution</th><th style="text-align:right">Rebate</th><th style="text-align:right">Realized P&amp;L</th></tr></thead><tbody>{ord_rows}</tbody></table>
</body>
</html>"""
