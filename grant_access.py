"""Manage who may use the private Role Radar dashboard.

Access is keyed by email in role_radar_allowed_emails (checked by the
role_radar_access_allowed() RPC and every RLS policy), so a person can be
approved before they first sign in with Pocket ID.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from supabase import create_client

DEFAULT_SUPABASE_URL = "https://xcijdgzgecnizcwskzcb.supabase.co"
TABLE = "role_radar_allowed_emails"


def load_local_env() -> None:
    """Load the ignored local .env file without adding another dependency."""
    env_file = Path(__file__).with_name(".env")
    if not env_file.exists():
        return
    for line in env_file.read_text().splitlines():
        key, separator, value = line.partition("=")
        if separator and key and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def main() -> None:
    load_local_env()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("email", nargs="?", help="Email address to approve (or revoke with --revoke)")
    parser.add_argument("--revoke", action="store_true", help="Remove the email's access instead of granting it.")
    parser.add_argument("--list", action="store_true", help="Print every approved email.")
    args = parser.parse_args()
    if not args.list and not args.email:
        parser.error("an email is required unless --list is given")

    secret_key = os.getenv("SUPABASE_SECRET_KEY")
    if not secret_key:
        raise RuntimeError("SUPABASE_SECRET_KEY is required.")
    client = create_client(os.getenv("SUPABASE_URL", DEFAULT_SUPABASE_URL), secret_key)

    if args.list:
        for row in client.table(TABLE).select("email, created_at").order("created_at").execute().data:
            print(f"{row['email']}\t{row['created_at']}")
        return

    email = args.email.strip().lower()
    if args.revoke:
        client.table(TABLE).delete().eq("email", email).execute()
        print(f"Revoked Role Radar access for {email}.")
    else:
        client.table(TABLE).upsert({"email": email}).execute()
        print(f"Granted Role Radar access to {email}. They can now sign in with Pocket ID.")


if __name__ == "__main__":
    main()
