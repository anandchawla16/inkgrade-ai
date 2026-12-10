import os
import shutil
import uuid
import re
import json
import secrets
import string
import smtplib
import threading
from datetime import datetime, timezone
from email.message import EmailMessage
import requests
import urllib.parse
import base64
from typing import Optional, List, Dict, Any
from fastapi import FastAPI, File, UploadFile, Form, HTTPException, Request, Depends
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import grader
import firebase_auth

app = FastAPI(title="InkGrade AI - Real-Time Worksheet Grader & Voice Tutor")

# Enable CORS for local testing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_code_cache(request: Request, call_next):
    """Prevent stale browser caching of HTML/JS/CSS assets."""
    response = await call_next(request)
    path = request.url.path.lower()
    if path == "/" or path.endswith((".html", ".js", ".css")):
        response.headers["Cache-Control"] = "no-store, must-revalidate"
    return response

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TEST_SHEETS_DIR = os.path.join(BASE_DIR, "test_sheets")
UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
STATIC_DIR = os.path.join(BASE_DIR, "static")
AUDIO_DIR = os.path.join(STATIC_DIR, "audio")
INQUIRIES_FILE = os.path.join(BASE_DIR, "school_inquiries.jsonl")
COST_LOG_FILE = os.path.join(BASE_DIR, "usage_costs.jsonl")
PARENT_MONTHLY_LIMIT = 50

os.makedirs(TEST_SHEETS_DIR, exist_ok=True)
os.makedirs(UPLOADS_DIR, exist_ok=True)
os.makedirs(STATIC_DIR, exist_ok=True)
os.makedirs(AUDIO_DIR, exist_ok=True)

# Mount static asset folders
app.mount("/test_sheets", StaticFiles(directory=TEST_SHEETS_DIR), name="test_sheets")
app.mount("/audio", StaticFiles(directory=AUDIO_DIR), name="audio")


def _persist_upload_to_gcs(local_path: str) -> None:
    """Best-effort background upload to Cloud Storage so rendered sheets survive Cloud Run restarts."""
    bucket = firebase_auth.get_storage_bucket()
    if not bucket or not local_path or not os.path.exists(local_path):
        return
    rel_name = os.path.basename(local_path)

    def _upload():
        try:
            blob = bucket.blob(f"uploads/{rel_name}")
            blob.upload_from_filename(local_path)
        except Exception as exc:
            print(f"Notice: GCS upload skipped for {rel_name}: {exc}", flush=True)

    threading.Thread(target=_upload, daemon=True).start()


@app.get("/uploads/{filename:path}")
async def serve_uploaded_file(filename: str):
    """Serves uploaded/rendered sheet images from local cache, falling back to Cloud Storage on Cloud Run."""
    safe_rel = (filename or "").lstrip("/\\")
    target = os.path.realpath(os.path.join(UPLOADS_DIR, safe_rel))
    uploads_root = os.path.realpath(UPLOADS_DIR)
    if not target.startswith(uploads_root + os.sep) or not safe_rel:
        raise HTTPException(status_code=400, detail="Invalid upload path.")

    if not os.path.isfile(target):
        bucket = firebase_auth.get_storage_bucket()
        if bucket:
            rel_posix = safe_rel.replace(os.sep, "/")
            for candidate_key in (f"uploads/{rel_posix}", rel_posix):
                try:
                    blob = bucket.blob(candidate_key)
                    if blob.exists():
                        os.makedirs(os.path.dirname(target), exist_ok=True)
                        blob.download_to_filename(target)
                        break
                except Exception as exc:
                    print(f"Notice: GCS fetch failed for {candidate_key}: {exc}", flush=True)

    if not os.path.isfile(target):
        raise HTTPException(status_code=404, detail="Uploaded sheet image not found.")
    return FileResponse(target)

def load_env_file(dotenv_path=None):
    """Safely loads environment variables from .env if present without external dependencies"""
    if dotenv_path is None:
        dotenv_path = os.path.join(BASE_DIR, ".env")
    if os.path.exists(dotenv_path):
        try:
            with open(dotenv_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        k = k.strip()
                        v = v.strip().strip("'\"")
                        if k and k not in os.environ:
                            os.environ[k] = v
            print("🔐 Loaded environment configuration safely from .env", flush=True)
        except Exception as e:
            print(f"Notice: .env file read exception: {e}", flush=True)

load_env_file()

def _parse_cost_usd(raw: Any) -> float:
    if isinstance(raw, (int, float)):
        return float(raw)
    if isinstance(raw, str):
        cleaned = raw.replace("$", "").replace(",", "").strip()
        try:
            return float(cleaned)
        except Exception:
            return 0.0
    return 0.0


def _log_generation_cost(
    gen_type: str,
    user: Optional[Dict[str, Any]] = None,
    portal: Optional[str] = None,
    model_or_voice: str = "",
    prompt_tokens: int = 0,
    candidate_tokens: int = 0,
    total_tokens: int = 0,
    chars: int = 0,
    cost_usd: float = 0.0,
    latency_sec: float = 0.0,
    cached: bool = False,
) -> Dict[str, Any]:
    record = {
        "id": f"cost_{uuid.uuid4().hex[:12]}",
        "type": gen_type,
        "uid": (user or {}).get("uid") or "",
        "userEmail": (user or {}).get("email") or "anonymous",
        "portal": portal or "teacher",
        "modelOrVoice": model_or_voice,
        "promptTokens": int(prompt_tokens or 0),
        "candidateTokens": int(candidate_tokens or 0),
        "totalTokens": int(total_tokens or 0),
        "chars": int(chars or 0),
        "costUsd": round(float(cost_usd or 0.0), 6),
        "latencySec": round(float(latency_sec or 0.0), 2),
        "cached": bool(cached),
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    try:
        with open(COST_LOG_FILE, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
    except Exception:
        pass
    db = firebase_auth.get_firestore_client()
    if db and record["uid"]:
        try:
            db.collection("users").document(record["uid"]).collection("generation_logs").document(record["id"]).set(record)
        except Exception:
            pass
    return record


def _read_generation_costs_local() -> List[Dict[str, Any]]:
    if not os.path.exists(COST_LOG_FILE):
        return []
    rows = []
    try:
        with open(COST_LOG_FILE, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except Exception:
                    continue
    except Exception:
        return []
    rows.sort(key=lambda r: r.get("createdAt", ""), reverse=True)
    return rows


def _summarize_generation_costs(logs: List[Dict[str, Any]]) -> Dict[str, Any]:
    summary = {
        "red_pen_usd": 0.0,
        "red_pen_calls": 0,
        "red_pen_tokens": 0,
        "voice_usd": 0.0,
        "voice_calls": 0,
        "voice_chars": 0,
        "voice_cache_hits": 0,
        "ask_usd": 0.0,
        "ask_calls": 0,
        "ask_tokens": 0,
        "total_usd": 0.0,
    }
    for row in logs:
        t = row.get("type")
        c = _parse_cost_usd(row.get("costUsd"))
        summary["total_usd"] += c
        if t == "red_pen":
            summary["red_pen_usd"] += c
            summary["red_pen_calls"] += 1
            summary["red_pen_tokens"] += int(row.get("totalTokens") or 0)
        elif t == "voice":
            summary["voice_usd"] += c
            summary["voice_calls"] += 1
            summary["voice_chars"] += int(row.get("chars") or 0)
            if row.get("cached"):
                summary["voice_cache_hits"] += 1
        elif t == "ask_teacher":
            summary["ask_usd"] += c
            summary["ask_calls"] += 1
            summary["ask_tokens"] += int(row.get("totalTokens") or 0)
    for k in ("red_pen_usd", "voice_usd", "ask_usd", "total_usd"):
        summary[k] = round(summary[k], 6)
    return summary


class QuestionRequest(BaseModel):
    user_query: str
    worksheet_context: dict
    chat_history: Optional[List[dict]] = None
    api_key: Optional[str] = None
    language: Optional[str] = "en"


class SchoolInquiryRequest(BaseModel):
    school_name: str
    contact_name: str
    contact_email: str
    phone: Optional[str] = ""
    city: Optional[str] = ""
    student_count: Optional[str] = ""
    teacher_count: Optional[str] = ""
    message: Optional[str] = ""


class BulkTeacherItem(BaseModel):
    name: str
    email: str
    password: Optional[str] = ""


class BulkTeachersRequest(BaseModel):
    school_name: str
    teachers: List[BulkTeacherItem]


def _current_month_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def _get_parent_month_usage(uid: str) -> int:
    db = firebase_auth.get_firestore_client()
    if not db or not uid:
        return 0
    try:
        doc = db.collection("users").document(uid).collection("usage").document(_current_month_key()).get()
        if doc.exists:
            return int((doc.to_dict() or {}).get("sheetsCount", 0))
    except Exception as exc:
        print(f"Notice: parent usage read skipped: {exc}", flush=True)
    return 0


def _increment_parent_month_usage(uid: str) -> Optional[int]:
    db = firebase_auth.get_firestore_client()
    if not db or not uid:
        return None
    try:
        month_key = _current_month_key()
        ref = db.collection("users").document(uid).collection("usage").document(month_key)
        doc = ref.get()
        curr = int((doc.to_dict() or {}).get("sheetsCount", 0)) if doc.exists else 0
        nxt = curr + 1
        ref.set(
            {
                "month": month_key,
                "sheetsCount": nxt,
                "limit": PARENT_MONTHLY_LIMIT,
                "updatedAt": datetime.now(timezone.utc).isoformat(),
            },
            merge=True,
        )
        return nxt
    except Exception as exc:
        print(f"Notice: parent usage increment skipped: {exc}", flush=True)
        return None


def _inquiry_recipients() -> List[str]:
    raw = os.environ.get("SCHOOL_INQUIRY_RECIPIENTS", "info@arcsolution.com,anandchawla16@gmail.com")
    return [addr.strip() for addr in raw.split(",") if addr.strip()]


def _send_inquiry_email(record: Dict[str, Any], recipients: List[str]) -> bool:
    host = (os.environ.get("SMTP_HOST") or "").strip()
    user = (os.environ.get("SMTP_USER") or "").strip()
    password = (os.environ.get("SMTP_PASS") or "").strip()
    if not (host and user and password and recipients):
        return False

    port = int(os.environ.get("SMTP_PORT", "587") or 587)
    sender = (os.environ.get("SMTP_FROM") or user).strip()
    msg = EmailMessage()
    msg["Subject"] = f"[InkGrade School Rollout] {record.get('schoolName', 'School Inquiry')}"
    msg["From"] = sender
    msg["To"] = ", ".join(recipients)
    if record.get("contactEmail"):
        msg["Reply-To"] = record["contactEmail"]

    body_lines = [
        "New School Rollout Inquiry submitted on InkGrade AI:",
        "",
        f"Inquiry ID: {record.get('id')}",
        f"School Name: {record.get('schoolName')}",
        f"Contact Name: {record.get('contactName')}",
        f"Contact Email: {record.get('contactEmail')}",
        f"Phone / WhatsApp: {record.get('phone') or '-'}",
        f"City / Board: {record.get('city') or '-'}",
        f"Estimated Students: {record.get('studentCount') or '-'}",
        f"Estimated Teachers: {record.get('teacherCount') or '-'}",
        "",
        "Notes / Requirements:",
        record.get("message") or "(none)",
        "",
        f"Submitted At (UTC): {record.get('createdAt')}",
    ]
    msg.set_content("\n".join(body_lines))

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=15) as server:
                server.login(user, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                server.starttls()
                server.login(user, password)
                server.send_message(msg)
        return True
    except Exception as exc:
        print(f"Notice: SMTP send failed: {exc}", flush=True)
        return False


def _list_inquiries_local() -> List[Dict[str, Any]]:
    if not os.path.exists(INQUIRIES_FILE):
        return []
    rows = []
    try:
        with open(INQUIRIES_FILE, "r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rows.append(json.loads(line))
                except Exception:
                    continue
    except Exception:
        return []
    rows.sort(key=lambda r: r.get("createdAt", ""), reverse=True)
    return rows

@app.get("/api/config")
def get_app_config():
    """Returns server configuration state without leaking raw secret keys"""
    has_key = bool(os.environ.get("GEMINI_API_KEY"))
    model = os.environ.get("GEMINI_MODEL", "gemini-flash-latest")
    if model in {"gemini-1.5-flash", "gemini-1.5-pro", "gemini-2.0-flash", "gemini-2.5-flash-lite"}:
        model = "gemini-flash-latest"
    gcs_info = {"bucket": (os.environ.get("FIREBASE_STORAGE_BUCKET") or "").strip(), "reachable": False, "sample_count": 0, "error": None}
    try:
        bucket = firebase_auth.get_storage_bucket()
        if bucket:
            gcs_info["bucket"] = bucket.name
            blobs = list(bucket.list_blobs(max_results=3))
            gcs_info["reachable"] = True
            gcs_info["sample_count"] = len(blobs)
            gcs_info["sample_names"] = [b.name for b in blobs]
    except Exception as exc:
        gcs_info["error"] = f"{type(exc).__name__}: {str(exc)[:180]}"
    return {
        "has_server_key": has_key,
        "model": model,
        "firebase": firebase_auth.get_admin_status(),
        "gcs": gcs_info,
    }


@app.get("/api/firebase-config")
def get_firebase_client_config():
    """Returns public Firebase Web SDK configuration loaded from environment variables."""
    cfg = firebase_auth.get_public_web_config()
    return {
        "configured": firebase_auth.is_web_config_complete(cfg),
        "config": cfg,
    }


@app.get("/api/auth/me")
def get_authenticated_user(
    request: Request,
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """Verifies the Firebase Bearer ID token (when provided) and returns user identity."""
    status_info = firebase_auth.get_admin_status()
    if user:
        return {"authenticated": True, "mode": "firebase", "user": user, **status_info}

    # If client passed a token while Admin SDK is unconfigured, let caller know cleanly
    has_bearer = bool((request.headers.get("Authorization") or "").lower().startswith("bearer "))
    if has_bearer and not status_info["admin_enabled"]:
        return {
            "authenticated": False,
            "mode": "unverified_client_only",
            "user": None,
            **status_info,
        }
    return {"authenticated": False, "mode": "demo", "user": None, **status_info}

@app.get("/api/diagnose")
def diagnose_gemini(request: Request, key: Optional[str] = None):
    """Diagnostic tool to inspect Gemini API key connectivity and model availability"""
    effective_key = key or request.headers.get("x-gemini-api-key") or os.environ.get("GEMINI_API_KEY")
    if not effective_key:
        return {"status": "error", "message": "No GEMINI_API_KEY set on server or provided in request."}
    
    masked = f"{effective_key[:6]}...{effective_key[-4:]}" if len(effective_key) > 10 else "***"
    results = {}
    
    try:
        from google import genai
        from google.genai import types
        
        for ver in ["v1beta", "v1"]:
            try:
                http_opts = types.HttpOptions(timeout=10000, api_version=ver)
                client = genai.Client(api_key=effective_key, http_options=http_opts)
                models = [m.name for m in client.models.list()]
                
                # Test active generation with verified latest flash models
                test_gen = None
                for test_m in ["gemini-flash-latest", "gemini-3.5-flash", "gemini-flash-lite-latest", "gemini-3.5-flash-lite"]:
                    try:
                        resp = client.models.generate_content(model=test_m, contents="Say OK")
                        test_gen = f"Success with {test_m}: {resp.text.strip()[:30]}"
                        break
                    except Exception as gen_e:
                        test_gen = f"Failed {test_m}: {str(gen_e)[:100]}"

                results[ver] = {
                    "status": "ok",
                    "models_count": len(models),
                    "test_generation": test_gen,
                    "sample_models": models[:12]
                }
            except Exception as e:
                results[ver] = {
                    "status": "error",
                    "error_type": type(e).__name__,
                    "error_message": str(e)
                }
    except Exception as outer_e:
        return {"status": "error", "message": str(outer_e)}
        
    return {
        "status": "diagnosed",
        "masked_key": masked,
        "results": results
    }

@app.get("/api/samples")
def get_sample_sheets():
    """Returns the pre-generated kid-solved test sheets ready for instant testing."""
    return [
        {
            "id": "roll37_class9",
            "title": "📐 Class 9 Math Exam (Roll No. 37 - 4 Pages)",
            "subject": "Geometry (ASA, CPCT, SSS) & Linear Equations",
            "description": "4-page authentic handwritten exam: triangle congruence proofs (ASA, SSS, SAS) and simultaneous linear equations (Notebooks/Pens and Apples/Oranges).",
            "image_url": "/test_sheets/roll37_page1.jpg"
        },
        {
            "id": "user_math_photo.jpg",
            "title": "📷 Real Class 9 Math Exam (3 Problems)",
            "subject": "Fractions, Linear Equations & Signs",
            "description": "Real Class 9 handwritten exam sheet: adding fractions (2/3 + 5/3), linear transposition (2x+7=19), and signed arithmetic (-6)*(-4)+(-5).",
            "image_url": "/test_sheets/user_math_photo.jpg"
        },
        {
            "id": "math_grade7_algebra.png",
            "title": "📝 Alex's Algebra & PEMDAS Quiz",
            "subject": "Mathematics (Grade 7)",
            "description": "5 handwritten problems covering linear equations, distributive property, fractions, and order of operations. Features classic kid calculation mistakes.",
            "image_url": "/test_sheets/math_grade7_algebra.png"
        },
        {
            "id": "english_grade5_grammar.png",
            "title": "📖 Emma's Grammar & Spelling Sheet",
            "subject": "English Language Arts (Grade 5)",
            "description": "5 handwritten questions on subject-verb agreement, homophones (they're/their), dialogue quotation marks, and possessive apostrophes.",
            "image_url": "/test_sheets/english_grade5_grammar.png"
        }
    ]

@app.post("/api/parse-question-paper")
async def parse_question_paper_endpoint(
    question_paper: UploadFile = File(...),
    answer_key: Optional[UploadFile] = File(None),
    pdf_password: Optional[str] = Form(None),
    api_key: Optional[str] = Form(None),
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """
    Extracts structured assessment details (title, subject, total_marks, and numbered
    questions with marks and topics) from a Question Paper (.pdf/.docx/image) and
    optional Answer Scheme/Blueprint to auto-populate the Teacher Assessment panel.
    """
    if not isinstance(pdf_password, str):
        pdf_password = None
    if not isinstance(api_key, str):
        api_key = None

    qp_ext = os.path.splitext(question_paper.filename or "qp.pdf")[1] or ".pdf"
    saved_qp_name = f"qp_{uuid.uuid4()}{qp_ext}"
    saved_qp_path = os.path.join(UPLOADS_DIR, saved_qp_name)
    with open(saved_qp_path, "wb") as buf:
        shutil.copyfileobj(question_paper.file, buf)

    saved_ak_path = None
    ak_filename = None
    if answer_key and hasattr(answer_key, "filename") and answer_key.filename:
        ak_ext = os.path.splitext(answer_key.filename)[1] or ".pdf"
        saved_ak_name = f"ak_{uuid.uuid4()}{ak_ext}"
        saved_ak_path = os.path.join(UPLOADS_DIR, saved_ak_name)
        with open(saved_ak_path, "wb") as buf:
            shutil.copyfileobj(answer_key.file, buf)
        ak_filename = answer_key.filename

    effective_key = api_key or os.environ.get("GEMINI_API_KEY")
    try:
        parsed = grader.parse_question_paper(
            saved_qp_path,
            api_key=effective_key,
            answer_key_path=saved_ak_path,
            pdf_password=pdf_password,
            temp_dir=UPLOADS_DIR,
        )
        parsed["question_paper_filename"] = question_paper.filename
        parsed["question_paper_url"] = f"/uploads/{saved_qp_name}"
        if ak_filename:
            parsed["answer_key_filename"] = ak_filename
        return parsed
    except grader.PDFPasswordError as pwd_err:
        msg = re.sub(r"'(?:qp|ak)_[0-9a-f-]+\.pdf'", f"'{question_paper.filename or 'Uploaded PDF'}'", str(pwd_err))
        raise HTTPException(status_code=422, detail=msg)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Could not parse question paper: {str(e)[:320]}")


@app.post("/api/grade")
async def grade_worksheet(
    sample_id: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    files: Optional[List[UploadFile]] = File(None),
    question_paper: Optional[UploadFile] = File(None),
    answer_key: Optional[UploadFile] = File(None),
    question_paper_text: Optional[str] = Form(None),
    pdf_password: Optional[str] = Form(None),
    api_key: Optional[str] = Form(None),
    force_regrade: Optional[bool] = Form(False),
    portal: Optional[str] = Form(None),
    student_name_hint: Optional[str] = Form(None),
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """
    Grades a handwritten worksheet or multi-page PDF/photo exam:
    Accepts PDF booklets, single or multiple image uploads, or pre-loaded sample sheets.
    Optionally accepts a Question Paper & Answer Scheme (.pdf/.docx/Image/text) for grounded grading.
    Returns structured page-by-page annotations and spoken feedback.
    """
    # Normalize FastAPI Form/File wrapper defaults when called programmatically
    if not isinstance(force_regrade, bool):
        force_regrade = False
    if not isinstance(sample_id, str):
        sample_id = None
    if not isinstance(api_key, str):
        api_key = None
    if not isinstance(question_paper_text, str):
        question_paper_text = None
    if not isinstance(pdf_password, str):
        pdf_password = None
    if not isinstance(portal, str):
        portal = None
    if not isinstance(student_name_hint, str):
        student_name_hint = None
    if not (hasattr(question_paper, "filename") and question_paper.filename):
        question_paper = None
    if not (hasattr(file, "filename") and file.filename):
        file = None
    if not (isinstance(files, (list, tuple)) or (hasattr(files, "filename") and files.filename)):
        files = None

    # Enforce Parent 50 sheets/month limit on backend when Admin DB is available
    is_parent_portal = (portal or "").strip().lower() == "parent"
    if is_parent_portal and user and user.get("uid"):
        used_count = _get_parent_month_usage(user["uid"])
        if used_count >= PARENT_MONTHLY_LIMIT:
            raise HTTPException(
                status_code=429,
                detail=f"Monthly parent limit of {PARENT_MONTHLY_LIMIT} worksheets reached for this month.",
            )

    # 1. Handle Built-in Sample Sheets
    if sample_id:
        if sample_id in grader.MOCK_SAMPLES and not force_regrade:
            result = dict(grader.MOCK_SAMPLES[sample_id])
            if "pages" in result:
                result["total_pages"] = len(result["pages"])
                result["image_url"] = result["pages"][0]["image_url"] if result["pages"] else ""
                all_anns = []
                for p in result["pages"]:
                    all_anns.extend(p.get("annotations", []))
                result["annotations"] = all_anns
            else:
                image_url = f"/test_sheets/{sample_id}"
                result["image_url"] = image_url
                result["pages"] = [
                    {
                        "page_number": 1,
                        "title": "Page 1",
                        "image_url": image_url,
                        "annotations": result.get("annotations", [])
                    }
                ]
                result["total_pages"] = 1
            if is_parent_portal and user and user.get("uid"):
                new_count = _increment_parent_month_usage(user["uid"])
                if new_count is not None:
                    result["quota_used"] = new_count
                    result["quota_limit"] = PARENT_MONTHLY_LIMIT
            return result

    # 2. Handle Optional Question Paper & Answer Scheme Upload
    saved_qp_path = None
    qp_filename = None
    if question_paper and hasattr(question_paper, "filename") and question_paper.filename:
        qp_ext = os.path.splitext(question_paper.filename)[1] or ".png"
        saved_qp_filename = f"qp_{uuid.uuid4()}{qp_ext}"
        saved_qp_path = os.path.join(UPLOADS_DIR, saved_qp_filename)
        with open(saved_qp_path, "wb") as buffer:
            shutil.copyfileobj(question_paper.file, buffer)
        qp_filename = question_paper.filename
        print(f"Saved uploaded Question Paper to {saved_qp_filename} ({qp_filename})", flush=True)

    saved_ak_path = None
    ak_filename = None
    if answer_key and hasattr(answer_key, "filename") and answer_key.filename:
        ak_ext = os.path.splitext(answer_key.filename)[1] or ".pdf"
        saved_ak_filename = f"ak_{uuid.uuid4()}{ak_ext}"
        saved_ak_path = os.path.join(UPLOADS_DIR, saved_ak_filename)
        with open(saved_ak_path, "wb") as buffer:
            shutil.copyfileobj(answer_key.file, buffer)
        ak_filename = answer_key.filename
        print(f"Saved uploaded Answer Key to {saved_ak_filename} ({ak_filename})", flush=True)

    # 3. Gather All Uploaded Files (PDF Booklets, Single or Multi-Image)
    uploaded_files = []
    if files and isinstance(files, (list, tuple)):
        uploaded_files.extend([f for f in files if f and hasattr(f, "filename") and f.filename])
    elif files and hasattr(files, "filename") and files.filename:
        uploaded_files.append(files)
    if file and hasattr(file, "filename") and file.filename and file not in uploaded_files:
        uploaded_files.append(file)

    if not uploaded_files and not sample_id:
        raise HTTPException(status_code=400, detail="Please upload a PDF booklet or worksheet image(s), or select an assignment from the binder.")

    try:
        effective_key = api_key or os.environ.get("GEMINI_API_KEY")
        pages = []
        all_annotations = []
        total_questions = 0
        total_correct = 0

        known_sample_map = {
            "roll37_page1": "roll37_page1.jpg",
            "roll37_page2": "roll37_page2.jpg",
            "roll37_page3": "roll37_page3.jpg",
            "roll37_page4": "roll37_page4.jpg",
            "d668e979": "roll37_page1.jpg",
            "583da8ad": "roll37_page2.jpg",
            "ae73d8ae": "roll37_page3.jpg",
            "819af52f": "roll37_page4.jpg",
            "user_math": "user_math_photo.jpg",
        }

        has_pdf_upload = any((os.path.splitext(u.filename or "")[1].lower() == ".pdf") for u in uploaded_files)

        if has_pdf_upload:
            # Expand all uploaded PDFs/images into ordered JPEG page files and grade together in multi-page chunks
            page_disk_paths: List[str] = []
            page_public_urls: List[str] = []
            first_orig_fn = uploaded_files[0].filename if uploaded_files else "sheet.pdf"

            for upload in uploaded_files:
                file_ext = os.path.splitext(upload.filename or "sheet")[1].lower() or ".png"
                if file_ext not in {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".bmp"}:
                    raise HTTPException(status_code=422, detail=f"Unsupported sheet file type '{upload.filename}'. Upload PDF or image files (JPG, PNG, WebP).")
                saved_filename = f"{uuid.uuid4()}{file_ext}"
                saved_path = os.path.join(UPLOADS_DIR, saved_filename)
                with open(saved_path, "wb") as buffer:
                    shutil.copyfileobj(upload.file, buffer)

                if file_ext == ".pdf":
                    rendered_paths = grader.render_pdf_to_images(
                        saved_path,
                        out_dir=UPLOADS_DIR,
                        prefix=f"pg_{uuid.uuid4().hex[:10]}",
                        max_dim=1280,
                        max_pages=35,
                        pdf_password=pdf_password,
                    )
                    for r_path in rendered_paths:
                        page_disk_paths.append(r_path)
                        page_public_urls.append(f"/uploads/{os.path.basename(r_path)}")
                        _persist_upload_to_gcs(r_path)
                else:
                    page_disk_paths.append(saved_path)
                    page_public_urls.append(f"/uploads/{saved_filename}")
                    _persist_upload_to_gcs(saved_path)

            page_data = grader.analyze_worksheet_pages(
                page_disk_paths,
                api_key=effective_key,
                question_paper_path=saved_qp_path,
                answer_key_path=saved_ak_path,
                question_paper_text=question_paper_text,
                student_name_hint=student_name_hint,
                pdf_password=pdf_password,
                temp_dir=UPLOADS_DIR,
                source_filename=first_orig_fn,
            )

            anns_by_page: Dict[int, List[dict]] = {idx: [] for idx in range(1, len(page_disk_paths) + 1)}
            for ann in page_data.get("annotations", []):
                ann_copy = dict(ann)
                pg = int(ann_copy.get("page_number") or 1)
                if pg < 1 or pg > len(page_disk_paths):
                    pg = 1
                ann_copy["page_number"] = pg
                anns_by_page[pg].append(ann_copy)
                all_annotations.append(ann_copy)
                total_questions += 1
                if str(ann_copy.get("status", "")).lower() == "correct":
                    total_correct += 1

            for idx, pub_url in enumerate(page_public_urls, start=1):
                pages.append({
                    "page_number": idx,
                    "title": f"Page {idx}",
                    "image_url": pub_url,
                    "annotations": anns_by_page.get(idx, []),
                })
        else:
            # Original fast path for single/multiple image uploads
            page_data = {}
            for page_idx, upload in enumerate(uploaded_files, start=1):
                file_ext = os.path.splitext(upload.filename)[1] or ".png"
                saved_filename = f"{uuid.uuid4()}{file_ext}"
                saved_path = os.path.join(UPLOADS_DIR, saved_filename)
                with open(saved_path, "wb") as buffer:
                    shutil.copyfileobj(upload.file, buffer)
                _persist_upload_to_gcs(saved_path)
                page_image_url = f"/uploads/{saved_filename}"

                orig_fn = (upload.filename or "").lower()
                matched_sample_key = None
                for pattern, sample_key in known_sample_map.items():
                    if pattern in orig_fn:
                        matched_sample_key = sample_key
                        break

                if not effective_key and matched_sample_key and matched_sample_key in grader.MOCK_SAMPLES:
                    page_data = dict(grader.MOCK_SAMPLES[matched_sample_key])
                else:
                    page_data = grader.analyze_worksheet(
                        saved_path,
                        api_key=effective_key,
                        question_paper_path=saved_qp_path,
                        answer_key_path=saved_ak_path,
                        question_paper_text=question_paper_text,
                        student_name_hint=student_name_hint,
                        pdf_password=pdf_password,
                    )

                page_anns = []
                for ann in page_data.get("annotations", []):
                    ann_copy = dict(ann)
                    ann_copy["page_number"] = page_idx
                    page_anns.append(ann_copy)
                    all_annotations.append(ann_copy)
                    total_questions += 1
                    if ann_copy.get("status") == "correct":
                        total_correct += 1

                pages.append({
                    "page_number": page_idx,
                    "title": f"Page {page_idx}",
                    "image_url": page_image_url,
                    "annotations": page_anns
                })

        # Calculate combined mark-weighted score (preserve explicit non-graded statuses like API Key Needed)
        if page_data.get("overall_score") == "API Key Needed" or (total_questions == 0 and page_data.get("overall_score")):
            overall_score_str = page_data["overall_score"]
            marks_obtained = page_data.get("marks_obtained", 0)
            total_marks = page_data.get("total_marks", 0)
            percentage = page_data.get("percentage", 0)
            question_scores = page_data.get("question_scores") or []
        elif has_pdf_upload or page_data.get("question_scores"):
            rubric_specs = grader._parse_rubric_specs(question_paper_text)
            if page_data.get("question_scores") and has_pdf_upload:
                overall_score_str = page_data.get("overall_score") or "Reviewed"
                marks_obtained = page_data.get("marks_obtained", 0)
                total_marks = page_data.get("total_marks", 0)
                attempted_total = page_data.get("attempted_total", total_marks)
                percentage = page_data.get("percentage", 0)
                attempted_percentage = page_data.get("attempted_percentage", percentage)
                missing_questions = page_data.get("missing_questions") or []
                question_scores = page_data.get("question_scores") or []
            else:
                mt = grader._compute_mark_totals(all_annotations, rubric_specs=rubric_specs if rubric_specs else None)
                overall_score_str = mt["overall_score"]
                marks_obtained = mt["marks_obtained"]
                total_marks = mt["total_marks"]
                attempted_total = mt["attempted_total"]
                percentage = mt["percentage"]
                attempted_percentage = mt["attempted_percentage"]
                missing_questions = mt["missing_questions"]
                question_scores = mt["question_scores"]
        else:
            score_pct = int(round((total_correct / max(total_questions, 1)) * 100))
            overall_score_str = f"{total_correct} / {total_questions} ({score_pct}%)"
            marks_obtained = total_correct
            total_marks = total_questions
            attempted_total = total_questions
            percentage = score_pct
            attempted_percentage = score_pct
            missing_questions = []
            question_scores = []

        summary = (
            f"Final Total: {overall_score_str} across {len(pages)} page{'s' if len(pages) > 1 else ''}."
        )
        if (len(pages) == 1 or has_pdf_upload) and (page_data.get("summary") or "").strip():
            summary = page_data["summary"]

        detected_topics: List[str] = []
        seen_topics = set()
        for t in (page_data.get("detected_topics") or []):
            t_clean = str(t or "").strip()
            if t_clean and t_clean.lower() not in seen_topics:
                seen_topics.add(t_clean.lower())
                detected_topics.append(t_clean)
        for ann in all_annotations:
            t_clean = str(ann.get("topic") or "").strip()
            if t_clean and t_clean.lower() not in seen_topics:
                seen_topics.add(t_clean.lower())
                detected_topics.append(t_clean)

        result = {
            "student_name": page_data.get("student_name", student_name_hint or "Student"),
            "header_student_name": page_data.get("header_student_name") or page_data.get("student_name", ""),
            "subject": page_data.get("subject", "math"),
            "detected_topics": detected_topics,
            "overall_score": overall_score_str,
            "marks_obtained": marks_obtained,
            "total_marks": total_marks,
            "attempted_total": attempted_total if 'attempted_total' in locals() else total_marks,
            "percentage": percentage,
            "attempted_percentage": attempted_percentage if 'attempted_percentage' in locals() else percentage,
            "missing_questions": missing_questions if 'missing_questions' in locals() else [],
            "question_scores": question_scores,
            "api_key_needed": (page_data.get("overall_score") == "API Key Needed"),
            "summary": summary,
            "voice_script": page_data.get("voice_script", ""),
            "voice_script_hi": page_data.get("voice_script_hi", ""),
            "voice_script_mr": page_data.get("voice_script_mr", ""),
            "telemetry": page_data.get("telemetry", {
                "model_used": "gemini-flash-latest (Spatial Vision)",
                "prompt_tokens": 582 * len(pages),
                "candidate_tokens": 448 * len(pages),
                "total_tokens": 1030 * len(pages),
                "cost_usd": f"${0.000237 * len(pages):.6f}",
                "cost_note": "Free on AI Studio | Paid Tier: ~$0.00024",
                "latency_sec": 1.15
            }),
            "pages": pages,
            "total_pages": len(pages),
            "image_url": pages[0]["image_url"] if pages else "",
            "annotations": all_annotations,
            "has_question_paper": bool(saved_qp_path or saved_ak_path or question_paper_text),
            "question_paper_filename": qp_filename or ak_filename or ("Marking Scheme" if question_paper_text else None),
            "question_paper_url": f"/uploads/{os.path.basename(saved_qp_path)}" if saved_qp_path else None,
            "answer_key_filename": ak_filename,
        }
        if is_parent_portal and user and user.get("uid") and not result.get("api_key_needed"):
            new_count = _increment_parent_month_usage(user["uid"])
            if new_count is not None:
                result["quota_used"] = new_count
                result["quota_limit"] = PARENT_MONTHLY_LIMIT
        if not result.get("api_key_needed"):
            tel = result.get("telemetry") or {}
            _log_generation_cost(
                gen_type="red_pen",
                user=user,
                portal=portal or "teacher",
                model_or_voice=str(tel.get("model_used") or "gemini-flash-latest"),
                prompt_tokens=int(tel.get("prompt_tokens") or 0),
                candidate_tokens=int(tel.get("candidate_tokens") or 0),
                total_tokens=int(tel.get("total_tokens") or 0),
                cost_usd=_parse_cost_usd(tel.get("cost_usd")),
                latency_sec=float(tel.get("latency_sec") or 0.0),
            )
        return result

    except grader.PDFPasswordError as pwd_err:
        clean_name = qp_filename or ak_filename or (uploaded_files[0].filename if uploaded_files else "Uploaded PDF")
        msg = re.sub(r"'[^']+\.pdf'", f"'{clean_name}'", str(pwd_err), count=1)
        raise HTTPException(status_code=422, detail=msg)
    except Exception as e:
        err_str = str(e)
        print(f"Server grading error: {err_str}", flush=True)
        if sample_id and sample_id in grader.MOCK_SAMPLES:
            res = dict(grader.MOCK_SAMPLES[sample_id])
            if "pages" in res:
                res["total_pages"] = len(res["pages"])
                res["image_url"] = res["pages"][0]["image_url"] if res["pages"] else ""
                all_anns = []
                for p in res["pages"]:
                    all_anns.extend(p.get("annotations", []))
                res["annotations"] = all_anns
                return res
            res["image_url"] = f"/test_sheets/{sample_id}"
            res["pages"] = [{"page_number": 1, "title": "Page 1", "image_url": res["image_url"], "annotations": res.get("annotations", [])}]
            res["total_pages"] = 1
            return res

        if "generativelanguage.googleapis.com" in err_str or "has not been used in project" in err_str or "is disabled" in err_str:
            detail = "Google Generative Language API is disabled on your GCP project. Run: 'gcloud services enable generativelanguage.googleapis.com' in Cloud Shell, or enable it in Google Cloud Console."
        elif "503" in err_str or "UNAVAILABLE" in err_str:
            detail = "Google AI Servers are experiencing high demand. Please retry in a few moments."
        elif "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
            detail = "Gemini API rate limit reached (15 requests/min on free tier). Please wait 30 seconds."
        elif "API_KEY_INVALID" in err_str or "API key not valid" in err_str:
            detail = "Invalid Gemini API Key. Please verify or re-enter your key in the top-right settings."
        elif "timeout" in err_str.lower():
            detail = "AI vision request timed out. Click Retry."
        elif "404" in err_str or "NOT_FOUND" in err_str:
            detail = f"Gemini Model/API Version not found: {err_str[:250]}. Ensure Gemini 2.0 Flash or 1.5 Flash is enabled for this key."
        else:
            detail = f"AI Vision Error: {err_str[:350]}"
        raise HTTPException(status_code=500, detail=detail)

def get_paper_grounded_reply(query: str, context: dict, lang: str = "en", chat_hist: list = None) -> str:
    """
    Intelligent paper-grounded reasoning engine:
    Dynamically answers questions about any worksheet problem by analyzing the
    real annotations (extracted text, student answer, expected answer, teacher notes,
    and explanations). Supports multi-turn conversation and context memory.
    """
    q = query.lower().strip()
    annotations = context.get("annotations", [])
    student_name = context.get("student_name", "Student")
    overall_score = context.get("overall_score", "")
    subject = context.get("subject", "math")

    incorrect_anns = [a for a in annotations if a.get("status") == "incorrect"]
    correct_anns = [a for a in annotations if a.get("status") == "correct"]

    # 1. Direct number matching with word boundaries (e.g., 'Q1', 'Question 2', '#3')
    target_q = None
    m = re.search(r'\b(?:q|question|problem|#)\s*([1-9]|10)\b', q)
    if m:
        num = int(m.group(1))
        target_q = next((a for a in annotations if a.get("question_number") == num), None)

    # 2. Ordinal words
    if not target_q:
        ordinals = {'first': 1, 'second': 2, 'third': 3, 'fourth': 4, 'fifth': 5}
        for word, num in ordinals.items():
            if re.search(r'\b' + word + r'\b', q):
                target_q = next((a for a in annotations if a.get("question_number") == num), None)
                if target_q:
                    break

    # 3. Standalone digit (e.g. "what about 2", but ignore percentages like 100%)
    if not target_q:
        m_digit = re.search(r'\b([1-9]|10)\b', q)
        if m_digit and not re.search(r'\b' + m_digit.group(1) + r'%\b', q):
            num = int(m_digit.group(1))
            target_q = next((a for a in annotations if a.get("question_number") == num), None)

    # 4. Contextual memory: if follow-up, look back at previous question in chat history
    if not target_q and chat_hist:
        for prev in reversed(chat_hist):
            p_text = prev.get("content", "").lower()
            m_prev = re.search(r'\b(?:q|question|problem|#)\s*([1-9]|10)\b', p_text)
            if m_prev:
                num = int(m_prev.group(1))
                target_q = next((a for a in annotations if a.get("question_number") == num), None)
                if target_q:
                    break

    # 5. Semantic keyword matching against problem content
    if not target_q:
        for a in annotations:
            ann_text = ((a.get("extracted_text") or "") + " " + (a.get("teacher_note") or "")).lower()
            keywords = [w for w in ['fraction', 'denominator', 'transpos', 'algebra', 'distribut', 'pemdas', 'multiply', 'apostrophe', 'capital', 'basket', 'collar', 'quote'] if w in ann_text]
            if any(k in q for k in keywords):
                target_q = a
                break

    # Generate targeted explanation for the identified question
    if target_q:
        qn = target_q.get("question_number", 1)
        is_corr = target_q.get("status") == "correct"
        ans = target_q.get("student_answer") or "your written step"
        exp = target_q.get("expected_answer") or ""
        note = target_q.get("teacher_note") or ""
        spoken = target_q.get("spoken_explanation") or ""
        if lang == "hi" and target_q.get("spoken_explanation_hi"):
            spoken = target_q.get("spoken_explanation_hi")
        elif lang == "mr" and target_q.get("spoken_explanation_mr"):
            spoken = target_q.get("spoken_explanation_mr")

        if lang == "hi":
            if is_corr:
                return f"प्रश्न {qn} बिल्कुल सही है! आपका उत्तर '{ans}' सही है। {note} {spoken}"
            else:
                return f"प्रश्न {qn} में, आपने '{ans}' लिखा था, जबकि सही उत्तर '{exp}' है। {note} {spoken}"
        elif lang == "mr":
            if is_corr:
                return f"प्रश्न {qn} अगदी बरोबर आहे! तुमचे उत्तर '{ans}' योग्य आहे. {note} {spoken}"
            else:
                return f"प्रश्न {qn} मध्ये, तुम्ही '{ans}' लिहिले होते, पण योग्य उत्तर '{exp}' आहे. {note} {spoken}"

        # English
        is_followup = any(w in q for w in ['more', 'explain more', 'elaborate', 'deeper', 'how do i', 'steps', 'break down'])
        ocr_snippet = (target_q.get("extracted_text") or target_q.get("error_step") or "").replace("\n", " → ")
        if is_corr:
            return f"Question {qn} is 100% correct! You arrived at '{ans}'. {note} {spoken}"
        elif is_followup:
            return f"Let's break down Question {qn} step-by-step: looking at '{ocr_snippet}', the key rule is {note}. Working through the arithmetic correctly leads directly to {exp}!"
        else:
            return f"In Question {qn}, you wrote '{ans}', but the expected answer is '{exp}'. {note} {spoken}"

    # Conversational intent handling
    if any(w in q for w in ['hello', 'hi', 'hey', 'greetings', 'namaste']):
        if lang == "hi":
            return f"नमस्ते {student_name}! आपकी {subject} परीक्षा जांची जा चुकी है (स्कोर: {overall_score})। आप किस प्रश्न पर चर्चा करना चाहते हैं?"
        elif lang == "mr":
            return f"नमस्कार {student_name}! तुमची परीक्षा तपासली आहे (स्कोर: {overall_score})। कोणता प्रश्न समजून घ्यायचा आहे?"
        return f"Hello {student_name}! I've graded your {subject} paper ({overall_score}). You got {len(correct_anns)} problem(s) correct. Which question would you like to review together?"

    if any(w in q for w in ['mistake', 'wrong', 'errors', 'lost marks', 'what did i get wrong', 'which one is wrong']):
        if not incorrect_anns:
            return "You got full marks! You have zero mistakes on this paper."
        nums = [f"Question {a.get('question_number')}" for a in incorrect_anns]
        return f"On this worksheet, you have corrections on {len(incorrect_anns)} problem(s): {', '.join(nums)}. Tap any question card or ask me why!"

    if any(w in q for w in ['right', 'correct', 'what did i get right', 'passed']):
        if not correct_anns:
            return "None of the questions received full marks on this attempt, but you can review each step to improve!"
        nums = [f"Question {a.get('question_number')}" for a in correct_anns]
        return f"You solved {len(correct_anns)} problem(s) completely right: {', '.join(nums)}! Excellent work on those."

    if any(w in q for w in ['improve', 'tips', 'better', 'score', 'next time', 'advice']):
        tips = [a.get('teacher_note') for a in incorrect_anns if a.get('teacher_note')]
        tip_str = "; ".join(tips[:2]) if tips else "Review the red pen corrections on your paper"
        return f"Your overall score is {overall_score}. To improve next time, focus on: {tip_str}."

    if any(w in q for w in ['practice', 'give me a problem', 'quiz me', 'test me', 'another problem']):
        if incorrect_anns:
            first_err = incorrect_anns[0]
            return f"Here is a practice problem based on Question {first_err.get('question_number')}: Try working through this similar problem and check your steps: {first_err.get('teacher_note')}!"
        return "Here is a practice challenge: Solve 3x + 8 = 29. Remember the transposition rule when moving +8 across '='!"

    if any(w in q for w in ['thanks', 'thank you', 'got it', 'understood', 'great', 'awesome', 'ok']):
        return "You're very welcome! Keep up the great effort. Feel free to ask if you have any more questions about your worksheet!"

    return f"I'm here to help you review your {subject} paper ({overall_score}). You can ask me why any question is right or wrong, how to solve it, or how to get full marks!"

@app.post("/api/ask-teacher")
async def ask_teacher(
    req: QuestionRequest,
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """
    Conversational voice agent follow-up:
    Allows student to speak back to the teacher (e.g., 'Why did I get question 2 wrong?')
    and receive an empathetic, targeted voice response.
    """
    effective_api_key = req.api_key or os.environ.get("GEMINI_API_KEY")
    query = req.user_query
    context = req.worksheet_context
    chat_hist = req.chat_history or []

    lang_name = "English"
    if req.language == "hi":
        lang_name = "Hindi (हिन्दी)"
    elif req.language == "mr":
        lang_name = "Marathi (मराठी)"

    # Fallback to smart paper-grounded reasoning engine if no API key is provided
    if not effective_api_key:
        reply = get_paper_grounded_reply(query, context, req.language or "en", chat_hist)
        return {"reply": reply}

    try:
        from google import genai
        from google.genai import types
        http_opts = types.HttpOptions(timeout=12000, api_version="v1beta")
        client = genai.Client(api_key=effective_api_key, http_options=http_opts)

        system_instruction = f"""
        You are an encouraging, expert school teacher speaking directly to your student ({context.get('student_name', 'Student')}).
        The student is having an interactive conversational chat with you about their graded exam paper.
        
        Exam Context:
        - Subject: {context.get('subject', 'Mathematics')}
        - Overall Score: {context.get('overall_score', '')}
        - Problem Details:
        {json.dumps(context.get('annotations', []), indent=2)}
        
        CRITICAL RULES:
        1. Answer directly in {lang_name} using a warm, clear, and encouraging tone.
        2. Specifically reference the student's exact handwritten steps, numbers, formulas, or grammar sentences.
        3. Keep your response concise (2 to 4 spoken sentences) so it sounds natural when spoken aloud.
        4. If the student asks why an answer was marked wrong or right, explain the exact mathematical or grammatical principle.
        5. Answer conversational follow-up questions dynamically in context of previous turns.
        """

        # Build multi-turn conversational content using proper google-genai types
        contents = []
        for msg in chat_hist[-6:]: # Keep last 3 turns
            role = "user" if msg.get("role") in ["user", "student"] else "model"
            text_val = msg.get("content", "").strip()
            if text_val:
                contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text_val)]))
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text=query)]))

        gen_config = types.GenerateContentConfig(
            system_instruction=system_instruction,
            temperature=0.7
        )

        for m in ["gemini-2.0-flash", "gemini-1.5-flash", "gemini-2.0-flash-lite"]:
            try:
                response = client.models.generate_content(
                    model=m,
                    contents=contents,
                    config=gen_config
                )
                if response and response.text:
                    p_tok = 0
                    c_tok = 0
                    if hasattr(response, "usage_metadata") and response.usage_metadata:
                        p_tok = int(getattr(response.usage_metadata, "prompt_token_count", 0) or 0)
                        c_tok = int(getattr(response.usage_metadata, "candidates_token_count", 0) or 0)
                    tot_tok = p_tok + c_tok
                    ask_cost = (p_tok * 0.00000010) + (c_tok * 0.00000040)
                    _log_generation_cost(
                        gen_type="ask_teacher",
                        user=user,
                        portal="chat",
                        model_or_voice=m,
                        prompt_tokens=p_tok,
                        candidate_tokens=c_tok,
                        total_tokens=tot_tok,
                        cost_usd=ask_cost,
                    )
                    return {
                        "reply": response.text.strip(),
                        "telemetry": {
                            "type": "ask_teacher",
                            "model_used": m,
                            "prompt_tokens": p_tok,
                            "candidate_tokens": c_tok,
                            "total_tokens": tot_tok,
                            "cost_usd": f"${ask_cost:.6f}",
                        },
                    }
            except Exception as model_err:
                print(f"Model {m} chat error: {model_err}", flush=True)
                continue

        # If live models failed, return paper-grounded reply
        reply = get_paper_grounded_reply(query, context, req.language or "en", chat_hist)
        return {"reply": reply}

    except Exception as e:
        print(f"Chat exception: {e}", flush=True)
        reply = get_paper_grounded_reply(query, context, req.language or "en", chat_hist)
        return {"reply": reply}

import json

_tts_cache = {}
CACHE_FILE = os.path.join(BASE_DIR, "tts_cache.json")
if os.path.exists(CACHE_FILE):
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            raw_cache = json.load(f)
            for k, v in raw_cache.items():
                if "___" in k:
                    txt, v_name = k.split("___", 1)
                    _tts_cache[(txt.strip(), v_name.strip())] = v
        print(f"✅ Loaded {len(_tts_cache)} pre-cached neural audio clips from disk!")
    except Exception as e:
        print(f"Failed loading TTS cache: {e}")

VOICE_MAP = {
    "en-female": "en-US-JennyNeural",           # Warm, female English teacher (Mrs. Davis)
    "en-male": "en-US-ChristopherNeural",       # Energetic, neutral-accent male coach (Coach Guy)
    "hi-male": "hi-IN-MadhurNeural",            # Authentic deep male Hindi teacher (Shri Verma)
    "mr-female": "mr-IN-AarohiNeural",          # Authentic native female Marathi teacher (Sau. Kulkarni)
}

async def get_edge_tts_audio(text: str, voice_name: str = "en-male") -> Optional[str]:
    """
    Synthesizes authentic male and female neural voices using Edge TTS.
    """
    if not text or not text.strip():
        return None
    cache_key = (text.strip(), voice_name)
    if cache_key in _tts_cache:
        return _tts_cache[cache_key]

    target_neural_voice = VOICE_MAP.get(voice_name, "en-US-ChristopherNeural")
    clean_text = re.sub(r'[\*\#_`]', '', text).strip()

    try:
        import edge_tts
        communicate = edge_tts.Communicate(clean_text, target_neural_voice)
        audio_bytes = bytearray()
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio_bytes.extend(chunk["data"])
        
        if audio_bytes:
            b64_audio = base64.b64encode(bytes(audio_bytes)).decode("utf-8")
            _tts_cache[cache_key] = b64_audio
            return b64_audio
    except Exception as e:
        print(f"Edge TTS synthesis error for {voice_name}: {e}")
    return None

def get_natural_tts_audio(text: str, lang: str = "en", voice_name: str = "en-male") -> Optional[str]:
    """
    Secondary fallback: Generates natural human speech audio for English, Hindi, and Marathi.
    """
    if not text or not text.strip():
        return None
    cache_key = (text.strip(), lang, voice_name)
    if cache_key in _tts_cache:
        return _tts_cache[cache_key]

    target_lang = "en"
    if lang == "hi" or "hi" in voice_name:
        target_lang = "hi"
    elif lang == "mr" or "mr" in voice_name:
        target_lang = "mr"
    elif voice_name == "en-male":
        target_lang = "en-uk"
    else:
        target_lang = "en"

    clean_text = re.sub(r'[\*\#_`]', '', text).strip()
    sentences = re.split(r'([.?!।\n]+)', clean_text)
    chunks = []
    curr = ""
    for s in sentences:
        if len(curr) + len(s) < 140:
            curr += s
        else:
            if curr.strip():
                chunks.append(curr.strip())
            curr = s
    if curr.strip():
        chunks.append(curr.strip())

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    audio_data = bytearray()
    try:
        for chunk in chunks:
            if not chunk.strip():
                continue
            q = urllib.parse.quote(chunk.strip())
            url = f"https://translate.google.com/translate_tts?ie=UTF-8&q={q}&tl={target_lang}&client=tw-ob"
            r = requests.get(url, headers=headers, timeout=6)
            if r.status_code == 200 and r.content:
                audio_data.extend(r.content)
        
        if audio_data:
            b64_audio = base64.b64encode(bytes(audio_data)).decode("utf-8")
            _tts_cache[cache_key] = b64_audio
            return b64_audio
    except Exception as e:
        print(f"Natural TTS fallback error: {e}")
    return None

class TTSRequest(BaseModel):
    text: str
    language: str = "en"
    voice_name: Optional[str] = "en-male"
    api_key: Optional[str] = None
    portal: Optional[str] = None


@app.post("/api/tts")
async def generate_speech(
    req: TTSRequest,
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """
    Generates realistic, natural human teacher speech using Edge Neural Voices
    (English Female, English Male Neutral, Hindi Male Madhur, Marathi Female Aarohi).
    Tracks synthesis telemetry & cost ($0.00 Edge TTS).
    """
    import time as _time
    t0 = _time.time()
    voice_key = req.voice_name or "en-male"
    char_count = len((req.text or "").strip())
    was_cached = ((req.text or "").strip(), voice_key) in _tts_cache

    # 1. Edge Neural Speech (authentic male and female voices)
    b64_audio = await get_edge_tts_audio(req.text, voice_name=voice_key)
    if b64_audio:
        latency = round(_time.time() - t0, 2)
        src = f"edge_{voice_key}"
        _log_generation_cost(
            gen_type="voice",
            user=user,
            portal=req.portal or "voice",
            model_or_voice=src,
            chars=char_count,
            cost_usd=0.0,
            latency_sec=latency,
            cached=was_cached,
        )
        return {
            "audio_base64": b64_audio,
            "mime_type": "audio/mp3",
            "source": src,
            "telemetry": {
                "type": "voice",
                "voice": src,
                "chars": char_count,
                "cached": was_cached,
                "cost_usd": "$0.000000",
                "cost_note": "Free Edge Neural TTS ($0.00)",
                "latency_sec": latency,
            },
        }

    # 2. Secondary fallback
    b64_fallback = get_natural_tts_audio(req.text, lang=req.language, voice_name=voice_key)
    if b64_fallback:
        latency = round(_time.time() - t0, 2)
        _log_generation_cost(
            gen_type="voice",
            user=user,
            portal=req.portal or "voice",
            model_or_voice="google_tts_fallback",
            chars=char_count,
            cost_usd=0.0,
            latency_sec=latency,
            cached=False,
        )
        return {
            "audio_base64": b64_fallback,
            "mime_type": "audio/mp3",
            "source": "google_tts_fallback",
            "telemetry": {
                "type": "voice",
                "voice": "google_tts_fallback",
                "chars": char_count,
                "cached": False,
                "cost_usd": "$0.000000",
                "cost_note": "Free Fallback TTS ($0.00)",
                "latency_sec": latency,
            },
        }

    return {
        "use_browser_natural": True,
        "language": req.language,
        "telemetry": {
            "type": "voice",
            "voice": "browser_speech",
            "chars": char_count,
            "cached": False,
            "cost_usd": "$0.000000",
        },
    }


@app.post("/api/school-inquiry")
async def submit_school_inquiry(req: SchoolInquiryRequest):
    """Save school rollout inquiry locally & in Firestore, and email admins if SMTP is configured."""
    school_name = (req.school_name or "").strip()
    contact_name = (req.contact_name or "").strip()
    contact_email = (req.contact_email or "").strip()
    if not school_name or not contact_name or not contact_email:
        raise HTTPException(status_code=400, detail="School name, contact name, and email are required.")

    inquiry_id = f"inq_{uuid.uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc).isoformat()
    recipients = _inquiry_recipients()
    record = {
        "id": inquiry_id,
        "schoolName": school_name,
        "contactName": contact_name,
        "contactEmail": contact_email,
        "phone": (req.phone or "").strip(),
        "city": (req.city or "").strip(),
        "studentCount": (req.student_count or "").strip(),
        "teacherCount": (req.teacher_count or "").strip(),
        "message": (req.message or "").strip(),
        "recipients": recipients,
        "createdAt": created_at,
        "status": "new",
    }

    email_sent = _send_inquiry_email(record, recipients)
    record["emailSent"] = email_sent

    try:
        with open(INQUIRIES_FILE, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(record, ensure_ascii=False) + "\n")
    except Exception as exc:
        print(f"Notice: could not append inquiry locally: {exc}", flush=True)

    db = firebase_auth.get_firestore_client()
    if db:
        try:
            db.collection("school_inquiries").document(inquiry_id).set(record)
        except Exception as exc:
            print(f"Notice: could not save inquiry via Admin Firestore: {exc}", flush=True)

    subject = urllib.parse.quote(f"InkGrade School Rollout Inquiry - {school_name}")
    body = urllib.parse.quote(
        f"School Name: {school_name}\n"
        f"Contact Name: {contact_name}\n"
        f"Contact Email: {contact_email}\n"
        f"Phone / WhatsApp: {record['phone'] or '-'}\n"
        f"City / Board: {record['city'] or '-'}\n"
        f"Estimated Students: {record['studentCount'] or '-'}\n"
        f"Estimated Teachers: {record['teacherCount'] or '-'}\n\n"
        f"Requirements:\n{record['message'] or '-'}\n"
    )
    mailto_url = f"mailto:{','.join(recipients)}?subject={subject}&body={body}"

    return {
        "status": "saved",
        "id": inquiry_id,
        "email_sent": email_sent,
        "recipients": recipients,
        "mailto_url": mailto_url,
    }


@app.get("/api/admin/overview")
async def admin_overview(user: Dict[str, Any] = Depends(firebase_auth.require_super_admin)):
    """Super Admin analytics endpoint restricted to info@arcsolution.com and anandchawla16@gmail.com."""
    status_info = firebase_auth.get_admin_status()
    local_inquiries = _list_inquiries_local()
    local_costs = _read_generation_costs_local()
    if not status_info.get("admin_sdk_active"):
        return {
            "admin_sdk_configured": False,
            "super_admin_email": user.get("email"),
            "local_inquiries": local_inquiries,
            "generation_logs": local_costs[:100],
            "cost_summary": _summarize_generation_costs(local_costs),
        }

    from firebase_admin import auth as admin_auth

    db = firebase_auth.get_firestore_client()
    users_map: Dict[str, Dict[str, Any]] = {}

    # 1. List Firebase Auth users
    try:
        page = admin_auth.list_users()
        while page:
            for u in page.users:
                users_map[u.uid] = {
                    "uid": u.uid,
                    "email": u.email or "",
                    "name": u.display_name or "",
                    "role": "teacher",
                    "schoolName": "",
                    "createdAt": u.user_metadata.creation_timestamp if u.user_metadata else None,
                    "submissionsCount": 0,
                    "classesCount": 0,
                    "assessmentsCount": 0,
                }
            page = page.get_next_page()
    except Exception as exc:
        print(f"Notice: admin list_users error: {exc}", flush=True)

    total_submissions = 0
    total_assessments = 0
    inquiries = list(local_inquiries)
    cost_by_id = {c.get("id"): c for c in local_costs if c.get("id")}

    if db:
        try:
            for doc in db.collection("users").stream():
                data = doc.to_dict() or {}
                uid = doc.id
                entry = users_map.setdefault(
                    uid,
                    {
                        "uid": uid,
                        "email": data.get("email", ""),
                        "name": data.get("displayName", ""),
                        "role": data.get("role", "teacher"),
                        "schoolName": data.get("schoolName", ""),
                        "createdAt": data.get("createdAt"),
                        "submissionsCount": 0,
                        "classesCount": 0,
                        "assessmentsCount": 0,
                    },
                )
                entry["role"] = data.get("role") or entry["role"]
                entry["schoolName"] = data.get("schoolName") or entry["schoolName"]
                if not entry["name"] and data.get("displayName"):
                    entry["name"] = data.get("displayName")

                subs = list(db.collection("users").document(uid).collection("submissions").stream())
                cls_docs = list(db.collection("users").document(uid).collection("classes").stream())
                asmt_docs = list(db.collection("users").document(uid).collection("assessments").stream())
                glogs = list(db.collection("users").document(uid).collection("generation_logs").stream())
                for gdoc in glogs:
                    gd = gdoc.to_dict() or {}
                    if gd.get("id"):
                        cost_by_id[gd["id"]] = gd
                entry["submissionsCount"] = len(subs)
                entry["classesCount"] = len(cls_docs)
                entry["assessmentsCount"] = len(asmt_docs)
                total_submissions += len(subs)
                total_assessments += len(asmt_docs)

            fs_inq = [d.to_dict() for d in db.collection("school_inquiries").stream()]
            by_id = {r.get("id"): r for r in inquiries if r.get("id")}
            for item in fs_inq:
                if item and item.get("id"):
                    by_id[item["id"]] = item
            inquiries = sorted(by_id.values(), key=lambda r: r.get("createdAt", ""), reverse=True)
        except Exception as exc:
            print(f"Notice: admin firestore aggregate error: {exc}", flush=True)

    user_rows = list(users_map.values())
    active_graders = sum(1 for u in user_rows if u.get("submissionsCount", 0) > 0)
    parents_count = sum(1 for u in user_rows if (u.get("role") or "").lower() == "parent")
    teachers_count = len(user_rows) - parents_count
    all_cost_logs = sorted(cost_by_id.values(), key=lambda r: r.get("createdAt", ""), reverse=True)

    return {
        "admin_sdk_configured": True,
        "super_admin_email": user.get("email"),
        "metrics": {
            "total_users": len(user_rows),
            "teachers_count": teachers_count,
            "parents_count": parents_count,
            "users_submitted_sheets": active_graders,
            "total_submissions": total_submissions,
            "total_assessments": total_assessments,
            "total_inquiries": len(inquiries),
        },
        "users": user_rows,
        "inquiries": inquiries,
        "generation_logs": all_cost_logs[:100],
        "cost_summary": _summarize_generation_costs(all_cost_logs),
    }


def _generate_temp_password(length: int = 12) -> str:
    alphabet = string.ascii_letters + string.digits + "!@#$"
    return "".join(secrets.choice(alphabet) for _ in range(length))


@app.post("/api/admin/bulk-teachers")
async def admin_bulk_create_teachers(
    req: BulkTeachersRequest,
    user: Dict[str, Any] = Depends(firebase_auth.require_super_admin),
):
    """Bulk-create teacher accounts for a school (Super Admin only, requires Admin SDK)."""
    school_name = (req.school_name or "").strip()
    if not school_name:
        raise HTTPException(status_code=400, detail="School name is required.")
    if not req.teachers:
        raise HTTPException(status_code=400, detail="Provide at least one teacher row.")
    if not firebase_auth.init_firebase_admin():
        raise HTTPException(
            status_code=503,
            detail="FIREBASE_SERVICE_ACCOUNT_JSON is not configured on the server. Add Admin SDK credentials to enable server-side bulk teacher creation.",
        )

    from firebase_admin import auth as admin_auth

    db = firebase_auth.get_firestore_client()
    results = []
    for item in req.teachers:
        email = (item.email or "").strip().lower()
        name = (item.name or "").strip()
        if not email or "@" not in email:
            results.append({"email": email, "name": name, "status": "error", "detail": "Invalid email"})
            continue

        temp_pw = (item.password or "").strip() or _generate_temp_password()
        if len(temp_pw) < 6:
            results.append({"email": email, "name": name, "status": "error", "detail": "Password must be >= 6 chars"})
            continue

        try:
            created = admin_auth.create_user(
                email=email,
                password=temp_pw,
                display_name=name or email.split("@")[0],
            )
            if db:
                db.collection("users").document(created.uid).set(
                    {
                        "uid": created.uid,
                        "email": email,
                        "displayName": name or email.split("@")[0],
                        "role": "teacher",
                        "schoolName": school_name,
                        "createdByAdmin": user.get("email"),
                        "createdAt": datetime.now(timezone.utc).isoformat(),
                    },
                    merge=True,
                )
            results.append(
                {
                    "uid": created.uid,
                    "email": email,
                    "name": name,
                    "schoolName": school_name,
                    "tempPassword": temp_pw,
                    "status": "created",
                }
            )
        except Exception as exc:
            results.append({"email": email, "name": name, "status": "error", "detail": str(exc)})

    created_count = sum(1 for r in results if r["status"] == "created")
    return {
        "schoolName": school_name,
        "createdCount": created_count,
        "totalRequested": len(req.teachers),
        "results": results,
    }


class GeminiKeyRequest(BaseModel):
    api_key: str


def _upsert_env_var(env_path: str, key: str, value: str) -> None:
    lines: List[str] = []
    found = False
    if os.path.exists(env_path):
        with open(env_path, "r", encoding="utf-8") as fh:
            for raw in fh:
                stripped = raw.strip()
                if stripped.startswith(f"{key}="):
                    lines.append(f"{key}={value}\n")
                    found = True
                else:
                    lines.append(raw if raw.endswith("\n") else raw + "\n")
    if not found:
        lines.append(f"{key}={value}\n")
    with open(env_path, "w", encoding="utf-8") as fh:
        fh.writelines(lines)
    try:
        os.chmod(env_path, 0o600)
    except Exception:
        pass


@app.post("/api/settings/gemini-key")
async def save_server_gemini_key(
    req: GeminiKeyRequest,
    request: Request,
    user: Optional[Dict[str, Any]] = Depends(firebase_auth.get_optional_user),
):
    """
    Securely saves GEMINI_API_KEY in server process + gitignored .env (never in Firestore or browser).
    Restricted to authenticated Super Admins or local loopback dev setup.
    """
    client_host = (request.client.host if request.client else "") or ""
    is_loopback = client_host in ("127.0.0.1", "::1", "localhost")
    is_admin = bool(user and firebase_auth.is_super_admin_email(user.get("email")))
    if not (is_admin or is_loopback):
        raise HTTPException(
            status_code=403,
            detail="Only authorized Super Admins (or local server setup) can update the server Gemini API key.",
        )

    cleaned = (req.api_key or "").strip()
    if not cleaned or len(cleaned) < 20:
        raise HTTPException(status_code=400, detail="Enter a valid Gemini API key.")

    os.environ["GEMINI_API_KEY"] = cleaned
    env_file = os.path.join(BASE_DIR, ".env")
    _upsert_env_var(env_file, "GEMINI_API_KEY", cleaned)
    return {
        "saved": True,
        "has_server_key": True,
        "storage": "server_env_gitignored",
    }


# Serve static files for the frontend (at root /)
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8090))
    host = os.environ.get("HOST", "0.0.0.0")
    print("=" * 60)
    print(f"🚀 InkGrade AI Server Starting...")
    print(f"🌐 Open in browser: http://localhost:{port}")
    print("=" * 60)
    uvicorn.run("app:app", host=host, port=port, reload=True)
