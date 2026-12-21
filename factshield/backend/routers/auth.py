import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from utils.auth import create_token, hash_password, require_user, user_public, verify_password
from utils.cache_manager import rate_limiter
from utils.database import SessionLocal, Task, User

router = APIRouter(prefix="/auth")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(max_length=320)
    password: str = Field(min_length=8, max_length=200)


class LoginRequest(BaseModel):
    email: str
    password: str


def _session_payload(user: User) -> dict:
    return {"token": create_token(user), "user": user_public(user)}


@router.post("/register", status_code=201)
def register(payload: RegisterRequest):
    email = payload.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    user = User(email=email, name=payload.name.strip(), password_hash=hash_password(payload.password))
    with SessionLocal() as session:
        session.add(user)
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        session.refresh(user)
    return _session_payload(user)


@router.post("/login")
def login(payload: LoginRequest):
    email = payload.email.strip().lower()
    if not rate_limiter.is_allowed(f"login:{email}"):
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Wait a minute and try again.")
    with SessionLocal() as session:
        user = session.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    return _session_payload(user)


@router.get("/me")
def me(user: User = Depends(require_user)):
    with SessionLocal() as session:
        checks = session.scalar(select(func.count()).select_from(Task).where(Task.user_id == user.id))
    return {**user_public(user), "check_count": checks or 0}
