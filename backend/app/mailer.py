import html
import smtplib
import ssl
from email.message import EmailMessage

from app.config import get_settings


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


def _build_otp_message(sender: str, recipient: str, otp: str) -> EmailMessage:
    """Create the plain-text and HTML OTP verification email."""
    msg = EmailMessage()
    msg["Subject"] = "Your QueueSmart verification code"
    msg["From"] = sender
    msg["To"] = recipient

    msg.set_content(
        f"Your QueueSmart verification code is: {otp}\n\n"
        "This code expires in 5 minutes.\n"
        "If you did not request this code, you can safely ignore this email.\n"
    )

    escaped_otp = html.escape(otp)
    msg.add_alternative(
        f"""\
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
""",
        subtype="html",
    )
    return msg


def send_otp(to_email: str, otp: str) -> None:
    """Deliver a 6-digit OTP email to `to_email` using configured SMTP credentials."""
    recipient = _validate_recipient(to_email)
    cleaned_otp = _sanitize_header_value(otp, "otp")

    settings = get_settings()
    host = _sanitize_header_value(settings.smtp_host or "smtp.gmail.com", "SMTP_HOST")
    port = settings.smtp_port
    user = (settings.smtp_user or "").strip()
    password = settings.smtp_pass or ""

    if not user or not password.strip():
        raise RuntimeError("SMTP credentials (SMTP_USER, SMTP_PASS) are not configured.")

    sender = _sanitize_header_value((settings.mail_from or "").strip() or user, "MAIL_FROM")
    msg = _build_otp_message(sender=sender, recipient=recipient, otp=cleaned_otp)
    ctx = ssl.create_default_context()
    timeout = settings.smtp_timeout_seconds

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
