"""Pydantic models for the /auth router (Phase 3)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

# Track values match the CHECK constraint on profiles.track.
TrackValue = Literal["tir", "sip"]

# The other ARTPARK portals whose users sign up through this identity API
# (single login). "careers": applicants of the HR careers portal — their
# accounts live in this Supabase project; their portal data lives in the HR
# service, which exchanges our access token for its own session. Hiring staff
# never self-sign-up: the HR service issues their accounts through
# POST /auth/provision. "vendor": suppliers registering for tenders from
# www.artpark.in/tenders (migration 048).
PortalApp = Literal["careers", "vendor"]


# ─── Request bodies ─────────────────────────────────────────────

class OTPRequest(BaseModel):
    email: EmailStr
    # Optional. When set on the FIRST OTP request (i.e. signup), the value
    # is written to auth.users.raw_user_meta_data and read by the
    # handle_new_user() trigger to populate profiles.track. For existing
    # users this field is ignored — track is locked once set.
    track: TrackValue | None = None
    # Set by the careers portal and the vendor registration flow. Those
    # sign-ups are not applications, so the TIR/VIP intake gates don't apply:
    # the account is always creatable. Stamped into user_metadata.signup_app on
    # first signup; `track` is ignored.
    app: PortalApp | None = None


class ProvisionRequest(BaseModel):
    """Backend-issued identity for an HR hiring-portal staff account.

    `password` is the staff member's existing HR password, copied in on their
    first single-login sign-in so it keeps working. Omitted → the account is
    created without a password (email-code sign-in only until they set one).
    """

    email: EmailStr
    password: str | None = Field(default=None, min_length=1, max_length=128)


class OTPVerify(BaseModel):
    email: EmailStr
    # Supabase email OTP is a fixed 6-digit numeric code.
    token: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10)


# Password auth (Phase B). Supabase enforces lowercase+uppercase+digit+symbol
# and min length 8 server-side; we mirror just the length here so an obviously
# wrong payload is rejected before we hit Supabase. The full character-class
# check is the frontend's job (immediate feedback) and Supabase's job
# (authoritative). Don't double-check here — the rules can drift.
class PasswordSignIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class SetPassword(BaseModel):
    """New password for the currently-authenticated user.

    No `current_password` field: Supabase's "Secure password change" setting
    (24h recent-login window) gates this server-side. After 24h the session
    must re-auth via OTP before this endpoint will succeed.
    """

    password: str = Field(min_length=8, max_length=128)


# ─── Response bodies ────────────────────────────────────────────

class UserInfo(BaseModel):
    id: str
    email: EmailStr


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    user: UserInfo


class UserMe(BaseModel):
    """Shape returned by GET /auth/me — mirrors `profiles` columns + a
    `password_set` flag derived from auth.users.app_metadata so the
    frontend can decide whether to force the user through SetPasswordPage
    after OTP verify.

    Phase 1 additions:
      - roles: list of granted roles from `user_roles` (drives post-signin
        redirect + RoleSwitcher + RBAC capability checks frontend-side).
      - active_role: UI navigation device — which dashboard the user is
        currently viewing. NULL is valid; the frontend defaults to the
        first granted role.
    """

    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    full_name: str | None = None
    phone: str | None = None
    linkedin_url: str | None = None
    location_city: str | None = None
    location_country: str | None = None
    created_at: datetime | None = None
    password_set: bool = False
    roles: list[str] = []
    active_role: str | None = None
    track: TrackValue | None = None


class ProvisionPortalsRequest(BaseModel):
    """Which apply staff portals an HR hiring-portal member can also open."""

    email: EmailStr


class ProvisionPortalsResponse(BaseModel):
    # Staff portal roles only (leadership, reviewer, admin, jury, founder);
    # empty when the email has no account or no staff role.
    roles: list[str]


class ProvisionResponse(BaseModel):
    id: str
    # False → the email already had an account; it is returned untouched.
    created: bool
    # True only when a new account was created WITH the supplied password.
    password_copied: bool


class SimpleOK(BaseModel):
    ok: bool
    message: str | None = None


# ─── Track flip (chooser screen) ────────────────────────────────
#
# PATCH /auth/me/track lets the frontend chooser flip the user's
# profiles.track between 'tir' and 'sip' so the SIP RLS policies
# (migration 011) permit drafting in the chosen track. See
# routers/auth.py::patch_my_track for the full rationale.
class TrackUpdate(BaseModel):
    track: TrackValue


class TrackUpdateResponse(BaseModel):
    ok: bool
    track: TrackValue
