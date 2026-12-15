import smtplib
from unittest.mock import MagicMock, patch

import pytest

from app.config import get_settings
from app.mailer import send_otp


@pytest.fixture(autouse=True)
def clear_settings_cache():
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def _configure_smtp_env(monkeypatch, **overrides):
    defaults = {
        "SMTP_HOST": "smtp.gmail.com",
        "SMTP_PORT": "587",
        "SMTP_USER": "queuesmart@example.com",
        "SMTP_PASS": "app-password-placeholder",
        "MAIL_FROM": "QueueSmart <queuesmart@example.com>",
    }
    defaults.update(overrides)
    for key, value in defaults.items():
        if value is None:
            monkeypatch.delenv(key, raising=False)
        else:
            monkeypatch.setenv(key, value)


def test_send_otp_uses_starttls_on_port_587(monkeypatch):
    _configure_smtp_env(monkeypatch)
    mock_server = MagicMock()
    mock_smtp_cls = MagicMock()
    mock_smtp_cls.return_value.__enter__.return_value = mock_server

    with patch("app.mailer.smtplib.SMTP", mock_smtp_cls):
        send_otp("customer@example.com", "482910")

    mock_smtp_cls.assert_called_once()
    args, kwargs = mock_smtp_cls.call_args
    assert args == ("smtp.gmail.com", 587)
    assert kwargs["timeout"] == 15
    mock_server.starttls.assert_called_once()
    mock_server.login.assert_called_once_with(
        "queuesmart@example.com", "app-password-placeholder"
    )
    mock_server.send_message.assert_called_once()

    sent_msg = mock_server.send_message.call_args.args[0]
    assert sent_msg["To"] == "customer@example.com"
    assert sent_msg["From"] == "QueueSmart <queuesmart@example.com>"
    assert "482910" in sent_msg.get_body(preferencelist=("plain",)).get_content()
    assert "482910" in sent_msg.get_body(preferencelist=("html",)).get_content()


def test_send_otp_uses_ssl_on_port_465_and_defaults_mail_from(monkeypatch):
    _configure_smtp_env(monkeypatch, SMTP_PORT="465", MAIL_FROM="")
    mock_server = MagicMock()
    mock_ssl_cls = MagicMock()
    mock_ssl_cls.return_value.__enter__.return_value = mock_server

    with patch("app.mailer.smtplib.SMTP_SSL", mock_ssl_cls):
        send_otp("customer@example.com", "123456")

    mock_ssl_cls.assert_called_once()
    args, kwargs = mock_ssl_cls.call_args
    assert args == ("smtp.gmail.com", 465)
    assert "context" in kwargs
    mock_server.login.assert_called_once_with(
        "queuesmart@example.com", "app-password-placeholder"
    )
    sent_msg = mock_server.send_message.call_args.args[0]
    assert sent_msg["From"] == "queuesmart@example.com"


def test_send_otp_raises_when_credentials_missing(monkeypatch):
    _configure_smtp_env(monkeypatch, SMTP_USER="", SMTP_PASS="")

    with pytest.raises(RuntimeError, match="SMTP credentials"):
        send_otp("customer@example.com", "123456")


@pytest.mark.parametrize(
    ("to_email", "otp"),
    [
        ("bad\nemail@example.com", "123456"),
        ("customer@example.com", "123456\r\nBcc: attacker@example.com"),
        ("not-an-email", "123456"),
        ("customer@example.com", ""),
    ],
)
def test_send_otp_rejects_invalid_or_injected_inputs(monkeypatch, to_email, otp):
    _configure_smtp_env(monkeypatch)

    with pytest.raises(ValueError):
        send_otp(to_email, otp)


def test_send_otp_wraps_smtp_errors_without_leaking_secrets(monkeypatch):
    _configure_smtp_env(monkeypatch, SMTP_PASS="super-secret-password")
    mock_server = MagicMock()
    mock_server.login.side_effect = smtplib.SMTPAuthenticationError(
        535, b"Authentication failed"
    )
    mock_smtp_cls = MagicMock()
    mock_smtp_cls.return_value.__enter__.return_value = mock_server

    with patch("app.mailer.smtplib.SMTP", mock_smtp_cls):
        with pytest.raises(RuntimeError, match="SMTPAuthenticationError") as exc_info:
            send_otp("customer@example.com", "999888")

    assert "super-secret-password" not in str(exc_info.value)
    assert "999888" not in str(exc_info.value)
