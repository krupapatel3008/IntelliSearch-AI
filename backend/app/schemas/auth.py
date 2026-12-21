import re
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator


def _normalize_username(value: str) -> str:
    normalized = value.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{2,63}", normalized):
        raise ValueError(
            "Username must be 3-64 characters and contain only "
            "letters, numbers, '.', '_' or '-'."
        )
    return normalized


def _normalize_email(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip().lower()
    email_pattern = (
        r"[A-Z0-9!#$%&'*+/=?^_`{|}~-]+"
        r"(?:\.[A-Z0-9!#$%&'*+/=?^_`{|}~-]+)*@"
        r"(?:[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?\.)+"
        r"[A-Z]{2,63}"
    )
    if not re.fullmatch(email_pattern, normalized, re.IGNORECASE):
        raise ValueError("Enter a valid email address.")
    return normalized


class UsernameInput(BaseModel):
    username: str = Field(min_length=3, max_length=64)

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value: str) -> str:
        return _normalize_username(value)


class AuthCredentials(UsernameInput):
    password: SecretStr = Field(max_length=128)


class RegisterRequest(AuthCredentials):
    email: str = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        return _normalize_email(value)

    @field_validator("password")
    @classmethod
    def validate_password_policy(cls, password: SecretStr) -> SecretStr:
        return _validate_password_policy(password)


class LoginRequest(AuthCredentials):
    pass


class LegacyClaimRequest(RegisterRequest):
    email: str | None = Field(default=None, max_length=254)
    claim_secret: SecretStr = Field(min_length=32, max_length=256)


class ProfileUpdateRequest(UsernameInput):
    model_config = ConfigDict(extra="forbid")

    email: str | None = Field(max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str | None) -> str | None:
        return _normalize_email(value)


def _validate_password_policy(password: SecretStr) -> SecretStr:
    value = password.get_secret_value()
    if (
        len(value) < 12
        or re.search(r"[A-Z]", value) is None
        or re.search(r"[0-9]", value) is None
        or re.search(r"[^A-Za-z0-9]", value) is None
    ):
        raise ValueError(
            "Password must be at least 12 characters and include an uppercase "
            "letter, a number, and a special character."
        )
    return password


class EmailOtpRequest(BaseModel):
    email: str = Field(max_length=254)
    purpose: Literal[
        "signup_verification",
        "verify_email",
        "passwordless_login",
        "password_reset",
    ]

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = _normalize_email(value)
        if normalized is None:
            raise ValueError("Enter a valid email address.")
        return normalized


class EmailOtpVerifyRequest(BaseModel):
    email: str = Field(max_length=254)
    purpose: Literal[
        "signup_verification", "verify_email", "passwordless_login"
    ]
    code: str = Field(pattern=r"^[0-9]{6}$")

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = _normalize_email(value)
        if normalized is None:
            raise ValueError("Enter a valid email address.")
        return normalized


class PasswordResetOtpVerifyRequest(BaseModel):
    email: str = Field(max_length=254)
    code: str = Field(pattern=r"^[0-9]{6}$")

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = _normalize_email(value)
        if normalized is None:
            raise ValueError("Enter a valid email address.")
        return normalized


class PasswordResetCompleteRequest(BaseModel):
    email: str = Field(max_length=254)
    reset_token: str = Field(min_length=32, max_length=128)
    password: SecretStr = Field(max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        normalized = _normalize_email(value)
        if normalized is None:
            raise ValueError("Enter a valid email address.")
        return normalized

    @field_validator("password")
    @classmethod
    def validate_password_policy(cls, password: SecretStr) -> SecretStr:
        return _validate_password_policy(password)


class AuthUserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    email: str | None
    email_verified: bool
    created_at: datetime


class AuthSessionRead(BaseModel):
    csrf_token: str
    expires_at: datetime
    user: AuthUserRead


class CsrfTokenRead(BaseModel):
    csrf_token: str


class EmailOtpRequestRead(BaseModel):
    message: str
    cooldown_seconds: int
    expires_in_seconds: int


class PasswordResetVerificationRead(BaseModel):
    reset_token: str
    expires_at: datetime


class PasswordResetCompleteRead(BaseModel):
    message: str
