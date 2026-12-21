import base64
import hashlib
import hmac
import json
import os
import secrets
import smtplib
import sqlite3
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import closing
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from pydantic import BaseModel

TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days
CHALLENGE_TTL_SECONDS = 600  # 10 minutes
OTP_TTL_SECONDS = 300  # 5 minutes
OTP_MAX_ATTEMPTS = 5


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(s: str) -> bytes:
    pad = "=" * (-len(s) % 4)
    return base64.urlsafe_b64decode(s + pad)


class CloudAuthManager:
    """SQLite-backed Google OAuth 2.0 + HMAC-SHA256 session manager for Web, Android APK, and Windows App."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "vocalpulse.db"
        self.secret_file = self.data_dir / ".app_secret"
        self.secret = self._load_or_create_secret()
        self._init_db()

    def _load_or_create_secret(self) -> bytes:
        env_secret = os.getenv("APP_SECRET", "").strip()
        if env_secret:
            return env_secret.encode("utf-8")
        if self.secret_file.exists():
            return self.secret_file.read_text(encoding="utf-8").strip().encode("utf-8")
        generated = secrets.token_urlsafe(48)
        self.secret_file.write_text(generated, encoding="utf-8")
        return generated.encode("utf-8")

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with closing(self._connect()) as conn, conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    google_sub TEXT UNIQUE NOT NULL,
                    email TEXT NOT NULL,
                    name TEXT NOT NULL,
                    picture TEXT DEFAULT '',
                    password_hash TEXT DEFAULT '',
                    provider TEXT DEFAULT 'local',
                    created_at TEXT NOT NULL,
                    last_login TEXT NOT NULL
                )
                """
            )
            cols = {r[1] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
            if "password_hash" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN password_hash TEXT DEFAULT ''")
            if "provider" not in cols:
                conn.execute("ALTER TABLE users ADD COLUMN provider TEXT DEFAULT 'google'")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS auth_challenges (
                    challenge TEXT PRIMARY KEY,
                    token TEXT,
                    user_json TEXT,
                    expires_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS otp_challenges (
                    id TEXT PRIMARY KEY,
                    mode TEXT NOT NULL,
                    email TEXT NOT NULL,
                    name TEXT DEFAULT '',
                    password_hash TEXT DEFAULT '',
                    otp_hash TEXT NOT NULL,
                    attempts INTEGER DEFAULT 0,
                    expires_at REAL NOT NULL
                )
                """
            )
            conn.commit()

    def google_client_id(self) -> str:
        return os.getenv("GOOGLE_CLIENT_ID", "").strip()

    def google_client_secret(self) -> str:
        return os.getenv("GOOGLE_CLIENT_SECRET", "").strip()

    def is_google_configured(self) -> bool:
        return bool(self.google_client_id() and self.google_client_secret())

    def resolve_base_url(self, request: Request) -> str:
        configured = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
        if configured:
            return configured
        proto = request.headers.get("x-forwarded-proto") or request.url.scheme
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
        return f"{proto}://{host}".rstrip("/")

    def sign_token(self, payload: Dict[str, Any]) -> str:
        body = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        b64_body = _b64u_encode(body)
        sig = hmac.new(self.secret, b64_body.encode("ascii"), hashlib.sha256).digest()
        return f"{b64_body}.{_b64u_encode(sig)}"

    def verify_token(self, token: str) -> Optional[Dict[str, Any]]:
        if not token or "." not in token:
            return None
        try:
            b64_body, b64_sig = token.split(".", 1)
            expected = hmac.new(self.secret, b64_body.encode("ascii"), hashlib.sha256).digest()
            if not hmac.compare_digest(expected, _b64u_decode(b64_sig)):
                return None
            payload = json.loads(_b64u_decode(b64_body).decode("utf-8"))
            if float(payload.get("exp", 0)) < time.time():
                return None
            return payload
        except Exception:
            return None

    @staticmethod
    def _hash_password(password: str, salt: Optional[str] = None) -> str:
        s = salt or secrets.token_hex(16)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), s.encode("ascii"), 120_000)
        return f"{s}${dk.hex()}"

    @classmethod
    def _verify_password(cls, password: str, stored_hash: str) -> bool:
        if not stored_hash or "$" not in stored_hash:
            return False
        salt, _ = stored_hash.split("$", 1)
        expected = cls._hash_password(password, salt)
        return hmac.compare_digest(expected, stored_hash)

    def signup_local_user(self, name: str, email: str, password: str) -> Dict[str, Any]:
        clean_email = email.strip().lower()
        clean_name = name.strip() or clean_email.split("@")[0]
        if "@" not in clean_email or "." not in clean_email.split("@", 1)[-1]:
            raise HTTPException(status_code=400, detail="Please enter a valid email address.")
        if len(password) < 4:
            raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        pw_hash = self._hash_password(password)
        local_sub = f"local:{clean_email}"
        user_id = "u_" + hashlib.sha256(local_sub.encode("utf-8")).hexdigest()[:16]

        with closing(self._connect()) as conn, conn:
            existing = conn.execute(
                "SELECT id FROM users WHERE lower(email) = ?", (clean_email,)
            ).fetchone()
            if existing:
                raise HTTPException(status_code=409, detail="An account with this email already exists. Please Log In.")
            conn.execute(
                """
                INSERT INTO users (id, google_sub, email, name, picture, password_hash, provider, created_at, last_login)
                VALUES (?, ?, ?, ?, '', ?, 'local', ?, ?)
                """,
                (user_id, local_sub, clean_email, clean_name, pw_hash, now_iso, now_iso),
            )
            conn.commit()
        return {"id": user_id, "email": clean_email, "name": clean_name, "picture": "", "provider": "local"}

    def login_local_user(self, email: str, password: str) -> Dict[str, Any]:
        clean_email = email.strip().lower()
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        with closing(self._connect()) as conn, conn:
            row = conn.execute(
                "SELECT * FROM users WHERE lower(email) = ?", (clean_email,)
            ).fetchone()
            if not row or not row["password_hash"]:
                raise HTTPException(status_code=401, detail="Account not found or uses Google Sign-In. Please Sign Up.")
            if not self._verify_password(password, row["password_hash"]):
                raise HTTPException(status_code=401, detail="Incorrect password.")
            conn.execute("UPDATE users SET last_login = ? WHERE id = ?", (now_iso, row["id"]))
            conn.commit()
        return {
            "id": row["id"],
            "email": row["email"],
            "name": row["name"],
            "picture": row["picture"] or "",
            "provider": "local",
        }

    def _otp_digest(self, challenge_id: str, otp: str) -> str:
        return hmac.new(self.secret, f"{challenge_id}:{otp}".encode("utf-8"), hashlib.sha256).hexdigest()

    @staticmethod
    def _send_otp_email(email: str, otp: str, mode: str) -> Tuple[bool, str]:
        smtp_host = os.getenv("SMTP_HOST", "").strip()
        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_pass = os.getenv("SMTP_PASS", "").strip()
        smtp_port = int(os.getenv("SMTP_PORT", "587").strip() or "587")
        smtp_from = os.getenv("SMTP_FROM", smtp_user).strip() or "noreply@vocalpulse.local"

        if not (smtp_host and smtp_user and smtp_pass):
            return False, "local"

        action_word = "Sign Up" if mode == "signup" else "Log In"
        msg = EmailMessage()
        msg["Subject"] = f"VocalPulse AI — Your {action_word} OTP Code: {otp}"
        msg["From"] = smtp_from
        msg["To"] = email
        msg.set_content(
            f"Hello,\n\nYour 6-digit OTP verification code for VocalPulse AI ({action_word}) is:\n\n"
            f"    {otp}\n\nThis code expires in 5 minutes.\n"
        )
        ctx = ssl.create_default_context()
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, context=ctx, timeout=12) as server:
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as server:
                server.starttls(context=ctx)
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        return True, "email"

    def request_otp(self, mode: str, name: str, email: str, password: str) -> Dict[str, Any]:
        clean_mode = (mode or "signup").strip().lower()
        if clean_mode not in ("signup", "login"):
            raise HTTPException(status_code=400, detail="Mode must be signup or login.")

        clean_email = email.strip().lower()
        clean_name = name.strip() or clean_email.split("@")[0]
        if "@" not in clean_email or "." not in clean_email.split("@", 1)[-1]:
            raise HTTPException(status_code=400, detail="Please enter a valid email address.")
        if len(password) < 4:
            raise HTTPException(status_code=400, detail="Password must be at least 4 characters.")

        pw_hash = ""
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM otp_challenges WHERE expires_at < ?", (time.time(),))
            existing = conn.execute("SELECT * FROM users WHERE lower(email) = ?", (clean_email,)).fetchone()
            if clean_mode == "signup":
                if existing:
                    raise HTTPException(
                        status_code=409,
                        detail="An account with this email already exists. Please switch to Log In.",
                    )
                pw_hash = self._hash_password(password)
            else:
                if not existing or not existing["password_hash"]:
                    raise HTTPException(
                        status_code=401,
                        detail="Account not found or uses Google Sign-In. Please Sign Up first.",
                    )
                if not self._verify_password(password, existing["password_hash"]):
                    raise HTTPException(status_code=401, detail="Incorrect password.")
                clean_name = existing["name"]

            challenge_id = "otp_" + secrets.token_hex(12)
            otp_code = f"{secrets.randbelow(900000) + 100000}"
            otp_hash = self._otp_digest(challenge_id, otp_code)
            expires_at = time.time() + OTP_TTL_SECONDS

            conn.execute(
                """
                INSERT INTO otp_challenges (id, mode, email, name, password_hash, otp_hash, attempts, expires_at)
                VALUES (?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (challenge_id, clean_mode, clean_email, clean_name, pw_hash, otp_hash, expires_at),
            )
            conn.commit()

        print(f"[VocalPulse OTP] {clean_mode.upper()} for {clean_email} -> {otp_code}")

        delivery = "local"
        try:
            sent, delivery = self._send_otp_email(clean_email, otp_code, clean_mode)
            if not sent:
                delivery = "local"
        except Exception as exc:
            delivery = "local"
            print(f"[VocalPulse OTP] SMTP send fallback to local mode: {exc}")

        res: Dict[str, Any] = {
            "ok": True,
            "challengeId": challenge_id,
            "email": clean_email,
            "mode": clean_mode,
            "delivery": delivery,
            "expiresInSec": OTP_TTL_SECONDS,
            "message": (
                f"6-digit OTP sent to {clean_email}."
                if delivery == "email"
                else f"Verification OTP generated for {clean_email}."
            ),
        }
        if delivery != "email":
            res["devOtp"] = otp_code
        return res

    def verify_otp(self, challenge_id: str, otp: str) -> Dict[str, Any]:
        clean_id = challenge_id.strip()
        clean_otp = otp.strip()
        if not clean_otp or len(clean_otp) < 4:
            raise HTTPException(status_code=400, detail="Please enter the 6-digit OTP code.")

        now = time.time()
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT * FROM otp_challenges WHERE id = ?", (clean_id,)).fetchone()
            if not row:
                raise HTTPException(status_code=400, detail="OTP session not found or already used. Please request a new OTP.")
            if float(row["expires_at"]) < now:
                conn.execute("DELETE FROM otp_challenges WHERE id = ?", (clean_id,))
                conn.commit()
                raise HTTPException(status_code=400, detail="OTP expired. Please request a new OTP.")

            attempts = int(row["attempts"] or 0)
            if attempts >= OTP_MAX_ATTEMPTS:
                conn.execute("DELETE FROM otp_challenges WHERE id = ?", (clean_id,))
                conn.commit()
                raise HTTPException(status_code=429, detail="Too many wrong OTP attempts. Please request a new OTP.")

            expected_hash = self._otp_digest(clean_id, clean_otp)
            if not hmac.compare_digest(expected_hash, row["otp_hash"]):
                new_attempts = attempts + 1
                conn.execute("UPDATE otp_challenges SET attempts = ? WHERE id = ?", (new_attempts, clean_id))
                conn.commit()
                left = max(0, OTP_MAX_ATTEMPTS - new_attempts)
                raise HTTPException(status_code=400, detail=f"Invalid OTP code. {left} attempt(s) remaining.")

            mode = row["mode"]
            email = row["email"]
            name = row["name"] or email.split("@")[0]
            pw_hash = row["password_hash"]

            if mode == "signup":
                existing = conn.execute("SELECT id FROM users WHERE lower(email) = ?", (email,)).fetchone()
                if existing:
                    conn.execute("DELETE FROM otp_challenges WHERE id = ?", (clean_id,))
                    conn.commit()
                    raise HTTPException(status_code=409, detail="Account already exists. Please Log In.")
                local_sub = f"local:{email}"
                user_id = "u_" + hashlib.sha256(local_sub.encode("utf-8")).hexdigest()[:16]
                conn.execute(
                    """
                    INSERT INTO users (id, google_sub, email, name, picture, password_hash, provider, created_at, last_login)
                    VALUES (?, ?, ?, ?, '', ?, 'local', ?, ?)
                    """,
                    (user_id, local_sub, email, name, pw_hash, now_iso, now_iso),
                )
                user = {"id": user_id, "email": email, "name": name, "picture": "", "provider": "local"}
            else:
                u_row = conn.execute("SELECT * FROM users WHERE lower(email) = ?", (email,)).fetchone()
                if not u_row:
                    conn.execute("DELETE FROM otp_challenges WHERE id = ?", (clean_id,))
                    conn.commit()
                    raise HTTPException(status_code=404, detail="Account not found.")
                conn.execute("UPDATE users SET last_login = ? WHERE id = ?", (now_iso, u_row["id"]))
                user = {
                    "id": u_row["id"],
                    "email": u_row["email"],
                    "name": u_row["name"],
                    "picture": u_row["picture"] or "",
                    "provider": "local",
                }

            conn.execute("DELETE FROM otp_challenges WHERE id = ?", (clean_id,))
            conn.commit()

        token = self.issue_user_session(user)
        return {"token": token, "user": user}

    def upsert_google_user(self, sub: str, email: str, name: str, picture: str = "") -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
        with closing(self._connect()) as conn, conn:
            row = conn.execute("SELECT * FROM users WHERE google_sub = ?", (sub,)).fetchone()
            if row:
                user_id = row["id"]
                conn.execute(
                    "UPDATE users SET email = ?, name = ?, picture = ?, last_login = ? WHERE id = ?",
                    (email, name, picture, now_iso, user_id),
                )
            else:
                user_id = "u_" + hashlib.sha256(sub.encode("utf-8")).hexdigest()[:16]
                conn.execute(
                    "INSERT INTO users (id, google_sub, email, name, picture, password_hash, provider, created_at, last_login) VALUES (?, ?, ?, ?, ?, '', 'google', ?, ?)",
                    (user_id, sub, email, name, picture, now_iso, now_iso),
                )
            conn.commit()
        return {
            "id": user_id,
            "email": email,
            "name": name,
            "picture": picture,
            "provider": "google",
        }

    def issue_user_session(self, user: Dict[str, Any]) -> str:
        return self.sign_token(
            {
                "sub": user["id"],
                "email": user["email"],
                "name": user["name"],
                "picture": user.get("picture", ""),
                "exp": time.time() + TOKEN_TTL_SECONDS,
            }
        )

    def get_user_from_request(self, request: Request) -> Optional[Dict[str, Any]]:
        auth_header = request.headers.get("authorization", "")
        token = ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
        if not token:
            token = request.query_params.get("token", "").strip()
        if not token:
            return None
        claims = self.verify_token(token)
        if not claims:
            return None
        return {
            "id": claims["sub"],
            "email": claims.get("email", ""),
            "name": claims.get("name", "User"),
            "picture": claims.get("picture", ""),
            "provider": "google",
        }

    def save_challenge_result(self, challenge: str, token: str, user: Dict[str, Any]) -> None:
        if not challenge:
            return
        now = time.time()
        with closing(self._connect()) as conn, conn:
            conn.execute("DELETE FROM auth_challenges WHERE expires_at < ?", (now,))
            conn.execute(
                "INSERT OR REPLACE INTO auth_challenges (challenge, token, user_json, expires_at) VALUES (?, ?, ?, ?)",
                (challenge, token, json.dumps(user), now + CHALLENGE_TTL_SECONDS),
            )
            conn.commit()

    def pop_challenge_result(self, challenge: str) -> Optional[Dict[str, Any]]:
        now = time.time()
        with closing(self._connect()) as conn, conn:
            row = conn.execute(
                "SELECT token, user_json, expires_at FROM auth_challenges WHERE challenge = ?",
                (challenge,),
            ).fetchone()
            if not row:
                return None
            if float(row["expires_at"]) < now:
                conn.execute("DELETE FROM auth_challenges WHERE challenge = ?", (challenge,))
                conn.commit()
                return None
            conn.execute("DELETE FROM auth_challenges WHERE challenge = ?", (challenge,))
            conn.commit()
            return {"token": row["token"], "user": json.loads(row["user_json"])}


class IdTokenRequest(BaseModel):
    idToken: str


class SignupRequest(BaseModel):
    name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


class OtpRequestModel(BaseModel):
    mode: str = "signup"
    name: str = ""
    email: str
    password: str


class OtpVerifyModel(BaseModel):
    challengeId: str
    otp: str


def _http_post_form(url: str, data: Dict[str, str]) -> Dict[str, Any]:
    encoded = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=encoded,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(status_code=400, detail=f"Google OAuth error: {body[:300]}")


def _http_get_json(url: str, headers: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        raise HTTPException(status_code=400, detail=f"Google verification error: {body[:300]}")


def build_auth_router(auth: CloudAuthManager) -> APIRouter:
    router = APIRouter(prefix="/api/auth", tags=["auth"])

    @router.get("/config")
    def auth_config(request: Request):
        return {
            "googleConfigured": auth.is_google_configured(),
            "googleClientId": auth.google_client_id() if auth.is_google_configured() else "",
            "publicBaseUrl": auth.resolve_base_url(request),
            "cloudMode": bool(os.getenv("VOCALPULSE_DATA_DIR") or os.getenv("RENDER") or os.getenv("PORT")),
        }

    @router.get("/me")
    def auth_me(request: Request):
        user = auth.get_user_from_request(request)
        if not user:
            raise HTTPException(status_code=401, detail="Not signed in")
        return {"user": user}

    @router.post("/request-otp")
    def request_otp_endpoint(req: OtpRequestModel):
        return auth.request_otp(req.mode, req.name, req.email, req.password)

    @router.post("/verify-otp")
    def verify_otp_endpoint(req: OtpVerifyModel):
        return auth.verify_otp(req.challengeId, req.otp)

    @router.post("/signup")
    def local_signup(req: SignupRequest):
        user = auth.signup_local_user(req.name, req.email, req.password)
        token = auth.issue_user_session(user)
        return {"token": token, "user": user}

    @router.post("/login")
    def local_login(req: LoginRequest):
        user = auth.login_local_user(req.email, req.password)
        token = auth.issue_user_session(user)
        return {"token": token, "user": user}

    @router.post("/logout")
    def auth_logout():
        return {"ok": True}

    @router.get("/google/login")
    def google_login(
        request: Request,
        challenge: str = Query("", max_length=128),
        mode: str = Query("web", max_length=24),
        return_to: str = Query("/", max_length=512),
    ):
        if not auth.is_google_configured():
            raise HTTPException(
                status_code=503,
                detail="Google Sign-In is not configured on this server yet (set GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET).",
            )
        base_url = auth.resolve_base_url(request)
        redirect_uri = f"{base_url}/api/auth/google/callback"
        state_token = auth.sign_token(
            {
                "challenge": challenge,
                "mode": mode,
                "returnTo": return_to if return_to.startswith("/") else "/",
                "exp": time.time() + CHALLENGE_TTL_SECONDS,
            }
        )
        qs = urllib.parse.urlencode(
            {
                "client_id": auth.google_client_id(),
                "redirect_uri": redirect_uri,
                "response_type": "code",
                "scope": "openid email profile",
                "access_type": "online",
                "prompt": "select_account",
                "state": state_token,
            }
        )
        return RedirectResponse(f"https://accounts.google.com/o/oauth2/v2/auth?{qs}")

    @router.get("/google/callback")
    def google_callback(
        request: Request,
        code: Optional[str] = Query(None),
        state: Optional[str] = Query(None),
        error: Optional[str] = Query(None),
    ):
        if error:
            return HTMLResponse(f"<h3>Google Sign-In cancelled: {error}</h3>", status_code=400)
        if not code or not state:
            raise HTTPException(status_code=400, detail="Missing OAuth code or state")
        state_data = auth.verify_token(state)
        if not state_data:
            raise HTTPException(status_code=400, detail="Expired or invalid OAuth state")
        if not auth.is_google_configured():
            raise HTTPException(status_code=503, detail="Google OAuth not configured")

        base_url = auth.resolve_base_url(request)
        redirect_uri = f"{base_url}/api/auth/google/callback"
        token_resp = _http_post_form(
            "https://oauth2.googleapis.com/token",
            {
                "code": code,
                "client_id": auth.google_client_id(),
                "client_secret": auth.google_client_secret(),
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        access_token = token_resp.get("access_token")
        if not access_token:
            raise HTTPException(status_code=400, detail="Google did not return an access token")

        info = _http_get_json(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        sub = info.get("sub")
        email = info.get("email")
        if not sub or not email:
            raise HTTPException(status_code=400, detail="Incomplete Google profile returned")

        user = auth.upsert_google_user(
            sub=sub,
            email=email,
            name=info.get("name") or email.split("@")[0],
            picture=info.get("picture", ""),
        )
        session_token = auth.issue_user_session(user)

        challenge = str(state_data.get("challenge", ""))
        mode = str(state_data.get("mode", "web"))
        return_to = str(state_data.get("returnTo", "/"))
        if challenge:
            auth.save_challenge_result(challenge, session_token, user)

        if mode == "app":
            deep_link = f"com.vocalpulse.voicestudio://auth?token={urllib.parse.quote(session_token)}"
            safe_name = user["name"].replace("<", "&lt;").replace(">", "&gt;")
            safe_email = user["email"].replace("<", "&lt;").replace(">", "&gt;")
            return HTMLResponse(
                f"""<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Signed In — VocalPulse AI</title>
<style>body{{font-family:system-ui,sans-serif;background:#09090b;color:#fafafa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center;padding:24px}}
.card{{background:#111114;border:1px solid #27272a;border-radius:16px;padding:28px;max-width:380px;width:100%}}
.btn{{display:inline-block;margin-top:16px;background:#38bdf8;color:#09090b;font-weight:800;padding:12px 20px;border-radius:10px;text-decoration:none}}</style>
</head><body><div class="card">
<h2>Signed in as {safe_name}</h2>
<p style="color:#a1a1aa">{safe_email}</p>
<p style="color:#34d399;font-size:14px">You can now return to the VocalPulse AI app.</p>
<a class="btn" href="{deep_link}">Open VocalPulse AI App</a>
</div><script>setTimeout(function(){{window.location.href="{deep_link}";}},250);</script></body></html>"""
            )

        sep = "&" if "?" in return_to else "?"
        return RedirectResponse(f"{return_to}{sep}auth_token={urllib.parse.quote(session_token)}")

    @router.get("/google/poll")
    def google_poll(challenge: str = Query(..., min_length=8, max_length=128)):
        result = auth.pop_challenge_result(challenge)
        if not result:
            return {"status": "pending"}
        return {"status": "complete", **result}

    @router.post("/google/id-token")
    def google_id_token(req: IdTokenRequest):
        if not auth.google_client_id():
            raise HTTPException(status_code=503, detail="GOOGLE_CLIENT_ID is not configured on this server.")
        info = _http_get_json(
            f"https://oauth2.googleapis.com/tokeninfo?{urllib.parse.urlencode({'id_token': req.idToken})}"
        )
        if info.get("aud") != auth.google_client_id():
            raise HTTPException(status_code=401, detail="Google ID token audience mismatch")
        sub = info.get("sub")
        email = info.get("email")
        if not sub or not email:
            raise HTTPException(status_code=400, detail="Invalid Google ID token payload")
        user = auth.upsert_google_user(
            sub=sub,
            email=email,
            name=info.get("name") or email.split("@")[0],
            picture=info.get("picture", ""),
        )
        token = auth.issue_user_session(user)
        return {"token": token, "user": user}

    return router
