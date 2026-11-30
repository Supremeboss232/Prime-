import os
from typing import Any, Dict


class ExternalIntegrationsRegistry:
    """
    Reports live status and configuration readiness of external institutional rails.
    When client API credentials are supplied via environment variables, live webhook/SDK adapters activate.
    """

    @staticmethod
    def status_summary() -> Dict[str, Dict[str, Any]]:
        return {
            "fiat_banking": {
                "provider": os.getenv("BANKING_PROVIDER", "Manual Fedwire / SWIFT Treasury Desk"),
                "configured": bool(os.getenv("STRIPE_TREASURY_KEY") or os.getenv("PLAID_CLIENT_ID")),
                "mode": "API_LIVE" if (os.getenv("STRIPE_TREASURY_KEY") or os.getenv("PLAID_CLIENT_ID")) else "TREASURY_MANUAL_SETTLEMENT",
            },
            "crypto_custody": {
                "provider": os.getenv("CUSTODY_PROVIDER", "Segregated Multi-Chain Vault + TXHash Desk"),
                "configured": bool(os.getenv("FIREBLOCKS_API_KEY") or os.getenv("NOWPAYMENTS_API_KEY")),
                "mode": "CUSTODY_API" if (os.getenv("FIREBLOCKS_API_KEY") or os.getenv("NOWPAYMENTS_API_KEY")) else "VAULT_VERIFICATION_DESK",
            },
            "automated_kyc": {
                "provider": os.getenv("KYC_PROVIDER", "Internal Compliance File Vault & Suitability Engine"),
                "configured": bool(os.getenv("SUMSUB_APP_TOKEN") or os.getenv("ONFIDO_API_TOKEN")),
                "mode": "AUTOMATED_VENDOR" if (os.getenv("SUMSUB_APP_TOKEN") or os.getenv("ONFIDO_API_TOKEN")) else "INTERNAL_COMPLIANCE_REVIEW",
            },
            "market_liquidity": {
                "provider": "Open-ER FX + Frankfurter ECB + CoinGecko + Yahoo Finance",
                "configured": True,
                "mode": "LIVE_EXTERNAL_MARKET_FEED",
            },
            "transactional_email": {
                "provider": os.getenv("SMTP_HOST", "In-App Encrypted Notification Inbox"),
                "configured": bool(os.getenv("SMTP_HOST") and os.getenv("SMTP_USER")),
                "mode": "SMTP_LIVE" if os.getenv("SMTP_HOST") else "INBOX_ONLY",
            },
        }


integrations_registry = ExternalIntegrationsRegistry()
