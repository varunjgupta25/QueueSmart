from email.message import EmailMessage
from email.utils import parseaddr
import html
import json
import logging
import smtplib
import ssl
import urllib.error
import urllib.request

from app.config import get_settings

logger = logging.getLogger(__name__)
BREVO_EMAIL_ENDPOINT = "https://api.brevo.com/v3/smtp/email"


def _sanitize_header_value(value: str, field_name: str) -> str:
    """Strip whitespace and reject CR/LF/NUL characters to prevent header injection."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be empty.")
    if any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        raise ValueError(f"{field_name} contains invalid header characters.")
    return cleaned


def _validate_recipient(to_email: str) -> str:
    """Validate and normalize the recipient email address."""
    cleaned = _sanitize_header_value(to_email, "to_email")
    local, sep, domain = cleaned.partition("@")
    if not sep or not local or not domain or "." not in domain or any(ch.isspace() for ch in cleaned):
        raise ValueError("to_email must be a valid email address.")
    return cleaned


def _build_otp_content(otp: str) -> tuple[str, str, str]:
    """Return `(subject, text_content, html_content)` for the OTP verification email."""
    subject = "Your QueueSmart verification code"
    text_content = (
        f"Your QueueSmart verification code is: {otp}\n\n"
        "This code expires in 5 minutes.\n"
        "If you did not request this code, you can safely ignore this email.\n"
    )
    escaped_otp = html.escape(otp)
    html_content = f"""\
<!doctype html>
<html>
  <body style="font-family: Arial, sans-serif; color: #111827; line-height: 1.5;">
    <div style="max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 8px;">
      <h2 style="margin: 0 0 12px; font-size: 18px;">QueueSmart Verification Code</h2>
      <p style="margin: 0 0 16px;">Use the code below to verify your email address:</p>
      <div style="font-size: 28px; font-weight: 700; letter-spacing: 6px; padding: 12px 16px; background: #f3f4f6; border-radius: 6px; text-align: center;">
        {escaped_otp}
      </div>
      <p style="margin: 16px 0 0; font-size: 13px; color: #4b5563;">
        This code expires in 5 minutes. If you did not request it, you can safely ignore this email.
      </p>
    </div>
  </body>
</html>
"""
    return subject, text_content, html_content


def _build_otp_message(sender: str, recipient: str, otp: str) -> EmailMessage:
    """Create the plain-text and HTML OTP verification email."""
    subject, text_content, html_content = _build_otp_content(otp)
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = recipient
    msg.set_content(text_content)
    msg.add_alternative(html_content, subtype="html")
    return msg


def _parse_brevo_sender(raw_mail_from: str, fallback_email: str) -> dict[str, str]:
    """Parse `QueueSmart <email@domain>` into Brevo's `{name, email}` sender object."""
    source = (raw_mail_from or "").strip() or (fallback_email or "").strip()
    if not source:
        raise RuntimeError(
            "MAIL_FROM (or SMTP_USER) must be configured when using BREVO_API_KEY."
        )
    sanitized = _sanitize_header_value(source, "MAIL_FROM")
    display_name, email_addr = parseaddr(sanitized)
    cleaned_email = email_addr.strip()
    if "@" not in cleaned_email:
        raise RuntimeError(
            "MAIL_FROM must include a valid sender email address for Brevo."
        )
    return {
        "name": display_name.strip() or "QueueSmart",
        "email": cleaned_email,
    }


def _send_via_brevo(
    *,
    api_key: str,
    sender: dict[str, str],
    recipient: str,
    subject: str,
    text_content: str,
    html_content: str,
    timeout: int,
) -> None:
    payload = {
        "sender": sender,
        "to": [{"email": recipient}],
        "subject": subject,
        "textContent": text_content,
        "htmlContent": html_content,
    }
    req = urllib.request.Request(
        BREVO_EMAIL_ENDPOINT,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "api-key": api_key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "QueueSmart/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read()
    except urllib.error.HTTPError as exc:
        raw_body = ""
        try:
            raw_body = exc.read().decode("utf-8", errors="replace").strip()
        except Exception:
            raw_body = ""
        logger.error("Brevo OTP API error: status=%s body=%s", exc.code, raw_body)
        raise RuntimeError(
            f"Failed to deliver OTP email via Brevo (HTTP {exc.code}): {raw_body}"
        ) from exc
    except (urllib.error.URLError, OSError) as exc:
        logger.error("Brevo OTP API connection error: %s", exc)
        raise RuntimeError(
            f"Failed to deliver OTP email via Brevo ({type(exc).__name__}): {exc}"
        ) from exc


def send_otp(to_email: str, otp: str) -> None:
    """Deliver a 6-digit OTP email via Brevo HTTP API when configured, else SMTP."""
    recipient = _validate_recipient(to_email)
    cleaned_otp = _sanitize_header_value(otp, "otp")

    settings = get_settings()
    timeout = settings.smtp_timeout_seconds
    brevo_api_key = (settings.brevo_api_key or "").strip()

    if brevo_api_key:
        sender_obj = _parse_brevo_sender(
            settings.mail_from or "", (settings.smtp_user or "").strip()
        )
        subject, text_content, html_content = _build_otp_content(cleaned_otp)
        _send_via_brevo(
            api_key=brevo_api_key,
            sender=sender_obj,
            recipient=recipient,
            subject=subject,
            text_content=text_content,
            html_content=html_content,
            timeout=timeout,
        )
        return

    host = _sanitize_header_value(settings.smtp_host or "smtp.gmail.com", "SMTP_HOST")
    port = settings.smtp_port
    user = (settings.smtp_user or "").strip()
    password = settings.smtp_pass or ""

    if not user or not password.strip():
        raise RuntimeError("SMTP credentials (SMTP_USER, SMTP_PASS) are not configured.")

    sender = _sanitize_header_value((settings.mail_from or "").strip() or user, "MAIL_FROM")
    msg = _build_otp_message(sender=sender, recipient=recipient, otp=cleaned_otp)
    ctx = ssl.create_default_context()

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, context=ctx, timeout=timeout) as server:
                server.login(user, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=timeout) as server:
                server.ehlo()
                server.starttls(context=ctx)
                server.ehlo()
                server.login(user, password)
                server.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        raise RuntimeError(
            f"Failed to deliver OTP email via SMTP ({type(exc).__name__})."
        ) from exc
