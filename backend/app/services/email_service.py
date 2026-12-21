from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from typing import Protocol

from app.core.config import Settings, get_settings


class EmailDeliveryError(Exception):
    pass


class EmailSender(Protocol):
    def send_email(self, recipient: str, subject: str, body: str) -> None: ...


class SmtpEmailSender:
    def __init__(self, settings: Settings):
        self._settings = settings

    def send_email(self, recipient: str, subject: str, body: str) -> None:
        settings = self._settings
        if not settings.smtp_host or not settings.smtp_from_email:
            raise EmailDeliveryError("Email delivery is not configured.")

        message = EmailMessage()
        message["Subject"] = subject
        message["From"] = formataddr(
            (settings.smtp_from_name, settings.smtp_from_email)
        )
        message["To"] = recipient
        message.set_content(body)
        context = ssl.create_default_context()

        try:
            if settings.smtp_use_ssl:
                with smtplib.SMTP_SSL(
                    settings.smtp_host,
                    settings.smtp_port,
                    timeout=settings.smtp_timeout_seconds,
                    context=context,
                ) as smtp:
                    self._deliver(smtp, message)
            else:
                with smtplib.SMTP(
                    settings.smtp_host,
                    settings.smtp_port,
                    timeout=settings.smtp_timeout_seconds,
                ) as smtp:
                    if settings.smtp_starttls:
                        smtp.starttls(context=context)
                    self._deliver(smtp, message)
        except (OSError, smtplib.SMTPException) as exc:
            raise EmailDeliveryError("Email delivery failed.") from exc

    def _deliver(self, smtp: smtplib.SMTP, message: EmailMessage) -> None:
        settings = self._settings
        if settings.smtp_username and settings.smtp_password:
            smtp.login(
                settings.smtp_username,
                settings.smtp_password.get_secret_value(),
            )
        refused = smtp.send_message(message)
        if refused:
            raise EmailDeliveryError("Email delivery failed.")


def get_email_sender() -> EmailSender:
    return SmtpEmailSender(get_settings())
