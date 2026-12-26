"""Exercise every backend endpoint against a running Flask server.

Usage (from backend/):
    .venv/Scripts/python.exe scripts/smoke_test.py [base_url]

The script creates two confirmed throwaway accounts through the Supabase admin
API, seeds workflow sessions for the routes that normally need a model draft,
walks the API, then removes every row, file and account it made.

AI routes use the selected model. When no model can answer (OpenAI or
OpenRouter returns 502 or 429, Ollama is unavailable with 503, or the selected
model is unknown with 400), the route is reported as BLOCKED; its validation
paths (400/409) are still checked.
"""

import io
import os
import sys
import time
import uuid
from pathlib import Path

import httpx
from docx import Document as Docx
from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
REPO = BACKEND.parent
load_dotenv(BACKEND / ".env.local")

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5010"
SUPABASE = os.getenv("SUPABASE_URL", "").rstrip("/")
SECRET = os.getenv("SUPABASE_SECRET_KEY", "")
PDF = REPO / "src/__tests__/fixtures/sample-resume.pdf"
PASSWORD = "Smoke-Test-Pass-9f2b!"
results: list[dict] = []
client = httpx.Client(base_url=BASE, timeout=180)


def record(name, call, expected, response, ok, note=""):
    results.append(
        {
            "name": name,
            "call": call,
            "expected": expected,
            "got": response.status_code if response is not None else "-",
            "ok": ok,
            "body": response.text[:160].replace("\n", " ") if response else "",
            "note": note,
        }
    )


def check(name, method, path, expected, response):
    codes = expected if isinstance(expected, tuple) else (expected,)
    record(name, f"{method} {path}", expected, response, response.status_code in codes)
    return response


def same(name, call, expected, response, condition, note=""):
    record(name, call, expected, response, condition, note)
    return response


def blocked(name, method, path, response, reason):
    record(name, f"{method} {path}", "n/a", response, None, reason)


def admin(method, path, **kwargs):
    headers = {"apikey": SECRET, **kwargs.pop("headers", {})}
    return httpx.request(
        method, f"{SUPABASE}{path}", headers=headers, timeout=30, **kwargs
    )


def create_user(tag):
    email = f"smoke-{tag}-{int(time.time())}-{uuid.uuid4().hex[:6]}@applyai-smoke.test"
    r = admin(
        "POST",
        "/auth/v1/admin/users",
        json={"email": email, "password": PASSWORD, "email_confirm": True},
    )
    if r.status_code != 200:
        raise RuntimeError(f"could not create {tag}: {r.status_code} {r.text[:120]}")
    return r.json()["id"], email


def remove_user(user_id):
    if not user_id:
        return
    listed = admin(
        "POST",
        "/storage/v1/object/list/resumes",
        json={"prefix": user_id, "limit": 100},
    )
    if listed.status_code == 200:
        paths = [f"{user_id}/{item['name']}" for item in listed.json()]
        if paths:
            admin("DELETE", "/storage/v1/object/resumes", json={"prefixes": paths})
    admin("DELETE", f"/auth/v1/admin/users/{user_id}")


def seed(table, row):
    r = admin(
        "POST",
        f"/rest/v1/{table}",
        json=row,
        headers={"Prefer": "return=representation"},
    )
    if r.status_code not in (200, 201):
        raise RuntimeError(f"seed {table} failed: {r.status_code} {r.text[:200]}")
    return r.json()[0]


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def docx_bytes():
    document = Docx()
    document.add_paragraph("Smoke Test")
    document.add_paragraph("Backend Engineer")
    document.add_paragraph("Built Flask APIs and the test suite.")
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def login(email):
    r = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    r.raise_for_status()
    return r.json()["session"]


JOB = {
    "company": "Smoke Co",
    "role": "Backend Engineer",
    "description": "Build Flask services and tests.",
    "url": "https://example.com/jobs/1",
}
FIELDS = [
    {"id": key, "text": "", "editable": True}
    for key in ("education", "skills", "experience", "projects", "achievements")
]


def resume_session(owner, previous=False):
    field = {"kind": "resume_draft", "fields": FIELDS}
    return seed(
        "workflow_sessions",
        {
            "id": str(uuid.uuid4()),
            "user_id": owner,
            "workflow": "resume",
            "context": {
                "workflow": "resume",
                "mode": "tailor",
                "format": "latex",
                "job": JOB,
                "facts": {},
                "template": "",
                "reference": "",
                "rules": "",
                "paragraphs": FIELDS,
                "draft_revision": "seed",
                "word_snapshot": False,
            },
            "result": field,
            "previous_result": {**field, "fields": []} if previous else None,
            "previous_messages": [] if previous else None,
            "messages": [],
            "revision": 1,
        },
    )


def application_session(owner):
    question = {
        "id": "why",
        "label": "Why this role?",
        "description": "",
        "section": "",
        "kind": "text",
        "options": [],
        "required": False,
        "sensitive": False,
        "current_value": None,
        "max_length": None,
    }
    return seed(
        "workflow_sessions",
        {
            "id": str(uuid.uuid4()),
            "user_id": owner,
            "workflow": "application",
            "context": {
                "job": JOB,
                "job_scope": "seed-scope",
                "questions": [question],
                "provided_answers": {},
                "sensitive_requested": False,
                "share_sensitive": False,
                "rules": "",
            },
            "result": {
                "kind": "application_plan",
                "answers": [
                    {
                        "field_id": "why",
                        "status": "needs_input",
                        "value": None,
                        "fact_ids": [],
                        "reason": "",
                        "approved": False,
                    }
                ],
                "notes": [],
            },
            "messages": [],
            "revision": 1,
        },
    )


def main():
    owner = guest = None
    try:
        owner, owner_email = create_user("owner")
        guest, guest_email = create_user("guest")

        check("health", "GET", "/health", 200, client.get("/health"))
        check(
            "auth is required",
            "GET",
            "/api/users/me",
            401,
            client.get("/api/users/me", headers=bearer("not-a-token")),
        )

        check(
            "signup validates the email",
            "POST",
            "/api/auth/signup",
            400,
            client.post(
                "/api/auth/signup", json={"email": "not-an-email", "password": PASSWORD}
            ),
        )
        record(
            "signup success path",
            "POST /api/auth/signup",
            "201 or 202",
            None,
            None,
            "confirmation email is on; a real signup sends mail and hits the SMTP limit",
        )

        session = login(owner_email)
        token, refresh = session["access_token"], session["refresh_token"]
        check(
            "login rejects a wrong password",
            "POST",
            "/api/auth/login",
            401,
            client.post(
                "/api/auth/login", json={"email": owner_email, "password": "wrong"}
            ),
        )

        refreshed = client.post("/api/auth/refresh", json={"refresh_token": refresh})
        check("refresh", "POST", "/api/auth/refresh", 200, refreshed)
        if refreshed.status_code == 200:
            new = refreshed.json()["session"]
            token, refresh = new["access_token"], new["refresh_token"]
        check(
            "refresh rejects an unknown token",
            "POST",
            "/api/auth/refresh",
            (400, 401),
            client.post("/api/auth/refresh", json={"refresh_token": "unknown"}),
        )
        check(
            "refresh validates its body",
            "POST",
            "/api/auth/refresh",
            400,
            client.post("/api/auth/refresh", json={}),
        )
        check(
            "me",
            "GET",
            "/api/auth/me",
            200,
            client.get("/api/auth/me", headers=bearer(token)),
        )

        check(
            "profile starts empty",
            "GET",
            "/api/users/me",
            200,
            client.get("/api/users/me", headers=bearer(token)),
        )
        check(
            "model list",
            "GET",
            "/api/models",
            200,
            client.get("/api/models", headers=bearer(token)),
        )
        check(
            "profile update",
            "PATCH",
            "/api/users/me",
            200,
            client.patch(
                "/api/users/me",
                headers=bearer(token),
                json={
                    "fullName": "Smoke Test",
                    "email": owner_email,
                    "phone": "+1 555 0100",
                    "city": "Testville",
                    "state": "CA",
                    "targetRole": "Backend Engineer",
                    "university": "Test University",
                    "degree": "BSc",
                    "major": "Computer Science",
                    "graduationDate": "2022-05-01",
                    "gpa": "3.7",
                    "skills": ["Python", "Flask", "PostgreSQL"],
                    "workExperience": [
                        {
                            "company": "Test Co",
                            "role": "Engineer",
                            "startDate": "2022-06",
                            "endDate": "2024-01",
                            "highlights": [
                                "Built Flask APIs",
                                "Wrote the test suite",
                            ],
                        }
                    ],
                    "projects": [
                        {
                            "name": "ApplyAI",
                            "description": "Resume and cover letter tool",
                            "highlights": ["Served 100 users"],
                        }
                    ],
                    "achievements": ["Dean's list"],
                },
            ),
        )
        check(
            "profile update rejects an empty body",
            "PATCH",
            "/api/users/me",
            400,
            client.patch("/api/users/me", headers=bearer(token), json={}),
        )
        check(
            "profile merge",
            "PATCH",
            "/api/users/me",
            200,
            client.patch(
                "/api/users/me", headers=bearer(token), json={"phone": "+1 555 0199"}
            ),
        )
        read = client.get("/api/users/me", headers=bearer(token))
        check("profile read back", "GET", "/api/users/me", 200, read)
        if read.status_code == 200:
            data = read.json().get("data", {})
            same(
                "profile keeps merged fields",
                "GET /api/users/me",
                "fullName + new phone",
                read,
                data.get("fullName") == "Smoke Test"
                and data.get("phone") == "+1 555 0199",
            )

        check(
            "upload-url rejects a text file",
            "POST",
            "/api/files/upload-url",
            400,
            client.post(
                "/api/files/upload-url",
                headers=bearer(token),
                json={"filename": "notes.txt"},
            ),
        )
        upload = client.post(
            "/api/files/upload-url",
            headers=bearer(token),
            json={"filename": "sample-resume.pdf"},
        )
        check("upload-url", "POST", "/api/files/upload-url", 201, upload)
        file_id = ""
        if upload.status_code == 201:
            info = upload.json()
            file_id = info["id"]
            put = httpx.put(
                info["upload_url"],
                content=PDF.read_bytes(),
                headers={"Content-Type": info["content_type"]},
                timeout=120,
            )
            check("storage upload", "PUT", "signed upload_url", (200, 201), put)

        docx_upload = client.post(
            "/api/files/upload-url",
            headers=bearer(token),
            json={"filename": "sample.docx"},
        )
        check("upload-url for DOCX", "POST", "/api/files/upload-url", 201, docx_upload)
        docx_id = ""
        if docx_upload.status_code == 201:
            info = docx_upload.json()
            docx_id = info["id"]
            put = httpx.put(
                info["upload_url"],
                content=docx_bytes(),
                headers={"Content-Type": info["content_type"]},
                timeout=120,
            )
            check("DOCX upload", "PUT", "signed upload_url", (200, 201), put)

        listing = client.get("/api/files", headers=bearer(token))
        check("file list", "GET", "/api/files", 200, listing)
        if listing.status_code == 200 and file_id:
            same(
                "file appears in the list",
                "GET /api/files",
                "file_id present",
                listing,
                any(item["id"] == file_id for item in listing.json()["files"]),
            )
        check(
            "file list rejects a bad limit",
            "GET",
            "/api/files?limit=0",
            400,
            client.get("/api/files?limit=0", headers=bearer(token)),
        )
        if file_id:
            check(
                "download-url",
                "GET",
                f"/api/files/{file_id}/download-url",
                200,
                client.get(f"/api/files/{file_id}/download-url", headers=bearer(token)),
            )
            signed = client.get(
                f"/api/files/{file_id}/download-url", headers=bearer(token)
            )
            if signed.status_code == 200:
                fetched = httpx.get(signed.json()["download_url"], timeout=120)
                same(
                    "signed download returns the file",
                    "GET download_url",
                    "200 and identical bytes",
                    fetched,
                    fetched.status_code == 200 and fetched.content == PDF.read_bytes(),
                )
            check(
                "another user cannot download the file",
                "GET",
                f"/api/files/{file_id}/download-url",
                404,
                client.get(
                    f"/api/files/{file_id}/download-url",
                    headers=bearer(login(guest_email)["access_token"]),
                ),
            )

        check(
            "application history starts empty",
            "GET",
            "/api/applications",
            200,
            client.get("/api/applications", headers=bearer(token)),
        )
        created = client.post(
            "/api/applications",
            headers=bearer(token),
            json={"company": JOB["company"], "role": JOB["role"], "url": JOB["url"]},
        )
        check("application create", "POST", "/api/applications", 201, created)
        application_id = created.json()["id"] if created.status_code == 201 else ""
        if application_id:
            check(
                "application status update",
                "PATCH",
                f"/api/applications/{application_id}",
                200,
                client.patch(
                    f"/api/applications/{application_id}",
                    headers=bearer(token),
                    json={"status": "submitted"},
                ),
            )
            listing = client.get("/api/applications", headers=bearer(token))
            check("application list", "GET", "/api/applications", 200, listing)
            if listing.status_code == 200:
                same(
                    "application appears in history",
                    "GET /api/applications",
                    "application_id present",
                    listing,
                    any(
                        row["id"] == application_id
                        for row in listing.json()["applications"]
                    ),
                )
            check(
                "another user cannot update the application",
                "PATCH",
                f"/api/applications/{application_id}",
                404,
                client.patch(
                    f"/api/applications/{application_id}",
                    headers=bearer(login(guest_email)["access_token"]),
                    json={"status": "rejected"},
                ),
            )

        check(
            "document library list",
            "GET",
            "/api/document-versions?kind=resume",
            200,
            client.get("/api/document-versions?kind=resume", headers=bearer(token)),
        )
        check(
            "document library rejects a bad kind",
            "GET",
            "/api/document-versions?kind=other",
            400,
            client.get("/api/document-versions?kind=other", headers=bearer(token)),
        )

        resume = resume_session(owner)
        resume_previous = resume_session(owner, previous=True)
        application = application_session(owner)
        discardable = application_session(owner)

        check(
            "session read",
            "GET",
            f"/api/workflow-sessions/{resume['id']}",
            200,
            client.get(f"/api/workflow-sessions/{resume['id']}", headers=bearer(token)),
        )
        check(
            "another user cannot read the session",
            "GET",
            f"/api/workflow-sessions/{resume['id']}",
            404,
            client.get(
                f"/api/workflow-sessions/{resume['id']}",
                headers=bearer(login(guest_email)["access_token"]),
            ),
        )
        check(
            "session message rejects a stale revision",
            "POST",
            f"/api/workflow-sessions/{resume['id']}/messages",
            409,
            client.post(
                f"/api/workflow-sessions/{resume['id']}/messages",
                headers=bearer(token),
                json={"expected_revision": 9, "instruction": "Tighten the summary."},
            ),
        )
        check(
            "undo needs a previous draft",
            "POST",
            f"/api/workflow-sessions/{resume['id']}/undo",
            409,
            client.post(
                f"/api/workflow-sessions/{resume['id']}/undo",
                headers=bearer(token),
                json={"expected_revision": 1},
            ),
        )
        undone = client.post(
            f"/api/workflow-sessions/{resume_previous['id']}/undo",
            headers=bearer(token),
            json={"expected_revision": 1},
        )
        check(
            "undo restores the previous draft",
            "POST",
            "/api/workflow-sessions/<id>/undo",
            200,
            undone,
        )

        saved = client.post(
            "/api/document-versions",
            headers=bearer(token),
            json={
                "session_id": resume["id"],
                "expected_revision": 1,
                "name": "Smoke Resume",
            },
        )
        check("document version save", "POST", "/api/document-versions", 201, saved)
        version_id = saved.json()["id"] if saved.status_code == 201 else ""
        if version_id:
            check(
                "document version read",
                "GET",
                f"/api/document-versions/{version_id}",
                200,
                client.get(
                    f"/api/document-versions/{version_id}", headers=bearer(token)
                ),
            )
            check(
                "another user cannot read the version",
                "GET",
                f"/api/document-versions/{version_id}",
                404,
                client.get(
                    f"/api/document-versions/{version_id}",
                    headers=bearer(login(guest_email)["access_token"]),
                ),
            )
            check(
                "document version default",
                "POST",
                f"/api/document-versions/{version_id}/default",
                204,
                client.post(
                    f"/api/document-versions/{version_id}/default",
                    headers=bearer(token),
                ),
            )
            library = client.get(
                "/api/document-versions?kind=resume", headers=bearer(token)
            )
            if library.status_code == 200:
                same(
                    "saved version appears in the library",
                    "GET /api/document-versions",
                    "version_id present",
                    library,
                    any(row["id"] == version_id for row in library.json()["versions"]),
                )

        check(
            "application plan read",
            "GET",
            f"/api/applications/plans/{application['id']}",
            200,
            client.get(
                f"/api/applications/plans/{application['id']}", headers=bearer(token)
            ),
        )
        edited = client.patch(
            f"/api/applications/plans/{application['id']}/questions/why",
            headers=bearer(token),
            json={
                "expected_revision": 1,
                "value": "I build Flask APIs with tests.",
                "approved": True,
            },
        )
        check("application answer edit", "PATCH", "/questions/<field_id>", 200, edited)
        if edited.status_code == 200:
            answer = edited.json()["result"]["answers"][0]
            same(
                "edited answer is stored",
                "PATCH /questions/<field_id>",
                "edited, approved",
                edited,
                answer["status"] == "edited" and answer["approved"] is True,
            )
            check(
                "answer edit rejects a stale revision",
                "PATCH",
                "/questions/<field_id>",
                409,
                client.patch(
                    f"/api/applications/plans/{application['id']}/questions/why",
                    headers=bearer(token),
                    json={"expected_revision": 1, "value": "Again."},
                ),
            )
            check(
                "answer edit rejects an unknown question",
                "PATCH",
                "/questions/<field_id>",
                404,
                client.patch(
                    f"/api/applications/plans/{application['id']}/questions/unknown",
                    headers=bearer(token),
                    json={"expected_revision": 2, "value": "Again."},
                ),
            )
        check(
            "answer route rejects a stale revision",
            "POST",
            "/questions/<field_id>/answer",
            409,
            client.post(
                f"/api/applications/plans/{application['id']}/questions/why/answer",
                headers=bearer(token),
                json={"expected_revision": 9, "instruction": "Make it shorter."},
            ),
        )
        check(
            "plan chat rejects a stale revision",
            "POST",
            "/plans/<id>/chat",
            409,
            client.post(
                f"/api/applications/plans/{application['id']}/chat",
                headers=bearer(token),
                json={
                    "expected_revision": 9,
                    "instruction": "Do I fit this role?",
                },
            ),
        )
        check(
            "plan delete",
            "DELETE",
            f"/api/applications/plans/{discardable['id']}",
            204,
            client.delete(
                f"/api/applications/plans/{discardable['id']}", headers=bearer(token)
            ),
        )
        check(
            "deleted plan is gone",
            "GET",
            f"/api/applications/plans/{discardable['id']}",
            404,
            client.get(
                f"/api/applications/plans/{discardable['id']}", headers=bearer(token)
            ),
        )
        check(
            "session delete",
            "DELETE",
            f"/api/workflow-sessions/{resume_previous['id']}",
            204,
            client.delete(
                f"/api/workflow-sessions/{resume_previous['id']}", headers=bearer(token)
            ),
        )
        check(
            "deleted session is gone",
            "GET",
            f"/api/workflow-sessions/{resume_previous['id']}",
            404,
            client.get(
                f"/api/workflow-sessions/{resume_previous['id']}", headers=bearer(token)
            ),
        )
        if version_id:
            check(
                "document version delete",
                "DELETE",
                f"/api/document-versions/{version_id}",
                204,
                client.delete(
                    f"/api/document-versions/{version_id}", headers=bearer(token)
                ),
            )
        if application_id:
            check(
                "application delete",
                "DELETE",
                f"/api/applications/{application_id}",
                204,
                client.delete(
                    f"/api/applications/{application_id}", headers=bearer(token)
                ),
            )

        missing = str(uuid.uuid4())
        check(
            "unknown ids are 404",
            "GET",
            f"/api/workflow-sessions/{missing}",
            404,
            client.get(f"/api/workflow-sessions/{missing}", headers=bearer(token)),
        )
        check(
            "analyze requires questions",
            "POST",
            "/api/applications/analyze",
            400,
            client.post(
                "/api/applications/analyze",
                headers=bearer(token),
                json={"job": JOB, "questions": []},
            ),
        )

        reason = (
            "needs a working AI model "
            "(start Ollama, set OPENAI_API_KEY, or set OPENROUTER_API_KEY)"
        )
        tailor = client.post(
            "/api/resumes/tailor", headers=bearer(token), json={"job": JOB}
        )
        if tailor.status_code in {400, 429, 502, 503}:
            blocked("resume tailor", "POST", "/api/resumes/tailor", tailor, reason)
        else:
            check("resume tailor", "POST", "/api/resumes/tailor", 201, tailor)
        if tailor.status_code == 201:
            draft = tailor.json()
            follow = client.post(
                f"/api/workflow-sessions/{draft['session_id']}/messages",
                headers=bearer(token),
                json={
                    "expected_revision": draft["revision"],
                    "instruction": "Make the experience section shorter.",
                },
            )
            check(
                "session follow-up",
                "POST",
                "/api/workflow-sessions/<id>/messages",
                200,
                follow,
            )
            if follow.status_code == 200:
                check(
                    "undo after follow-up",
                    "POST",
                    "/api/workflow-sessions/<id>/undo",
                    200,
                    client.post(
                        f"/api/workflow-sessions/{draft['session_id']}/undo",
                        headers=bearer(token),
                        json={"expected_revision": follow.json()["revision"]},
                    ),
                )
        if docx_id:
            docx_draft = client.post(
                "/api/resumes/tailor",
                headers=bearer(token),
                json={"job": JOB, "format": "docx", "file_id": docx_id},
            )
            if docx_draft.status_code in {400, 429, 502, 503}:
                blocked(
                    "resume tailor (DOCX)",
                    "POST",
                    "/api/resumes/tailor",
                    docx_draft,
                    reason,
                )
            else:
                check(
                    "resume tailor (DOCX)",
                    "POST",
                    "/api/resumes/tailor",
                    201,
                    docx_draft,
                )
                if docx_draft.status_code == 201:
                    result = docx_draft.json()["result"]
                    same(
                        "DOCX draft returns paragraph edits",
                        "POST /api/resumes/tailor",
                        "docx format with edits",
                        docx_draft,
                        result.get("format") == "docx"
                        and isinstance(result.get("edits"), list),
                    )
        letter = client.post(
            "/api/cover-letters/draft", headers=bearer(token), json={"job": JOB}
        )
        if letter.status_code in {400, 429, 502, 503}:
            blocked(
                "cover letter draft",
                "POST",
                "/api/cover-letters/draft",
                letter,
                reason,
            )
        else:
            check("cover letter draft", "POST", "/api/cover-letters/draft", 201, letter)
        if file_id:
            extract = client.post(
                "/api/resumes/extract", headers=bearer(token), json={"file_id": file_id}
            )
            if extract.status_code in {400, 429, 502, 503}:
                blocked(
                    "resume extract", "POST", "/api/resumes/extract", extract, reason
                )
            else:
                check("resume extract", "POST", "/api/resumes/extract", 201, extract)
        analyze = client.post(
            "/api/applications/analyze",
            headers=bearer(token),
            json={
                "job": JOB,
                "approved_answers": {},
                "questions": [
                    {"id": "why", "label": "Why this role?", "kind": "text"},
                    {"id": "email", "label": "Email", "kind": "email"},
                ],
            },
        )
        if analyze.status_code in {400, 429, 502, 503}:
            blocked(
                "application analyze",
                "POST",
                "/api/applications/analyze",
                analyze,
                reason,
            )
        else:
            check(
                "application analyze",
                "POST",
                "/api/applications/analyze",
                201,
                analyze,
            )
        if analyze.status_code == 201:
            plan = analyze.json()
            revised = client.post(
                f"/api/applications/plans/{plan['session_id']}/questions/why/answer",
                headers=bearer(token),
                json={
                    "expected_revision": plan["revision"],
                    "instruction": "Make the answer one sentence.",
                },
            )
            check(
                "answer route",
                "POST",
                "/api/applications/plans/<id>/questions/<field_id>/answer",
                200,
                revised,
            )
            if revised.status_code == 200:
                chat = client.post(
                    f"/api/applications/plans/{plan['session_id']}/chat",
                    headers=bearer(token),
                    json={
                        "expected_revision": revised.json()["revision"],
                        "instruction": "What should I emphasize?",
                    },
                )
                check(
                    "plan chat",
                    "POST",
                    "/api/applications/plans/<id>/chat",
                    200,
                    chat,
                )
                if chat.status_code == 200:
                    same(
                        "chat returns a reply",
                        "POST /api/applications/plans/<id>/chat",
                        "non-empty reply text",
                        chat,
                        bool(
                            (chat.json().get("result") or {})
                            .get("reply", {})
                            .get("text")
                        ),
                    )

        if file_id:
            check(
                "file delete",
                "DELETE",
                f"/api/files/{file_id}",
                204,
                client.delete(f"/api/files/{file_id}", headers=bearer(token)),
            )
            check(
                "deleted file is gone",
                "DELETE",
                f"/api/files/{file_id}",
                404,
                client.delete(f"/api/files/{file_id}", headers=bearer(token)),
            )
        if docx_id:
            check(
                "DOCX file delete",
                "DELETE",
                f"/api/files/{docx_id}",
                204,
                client.delete(f"/api/files/{docx_id}", headers=bearer(token)),
            )

        check(
            "logout",
            "POST",
            "/api/auth/logout",
            204,
            client.post("/api/auth/logout", headers=bearer(token)),
        )
        check(
            "refresh after logout fails",
            "POST",
            "/api/auth/refresh",
            401,
            client.post("/api/auth/refresh", json={"refresh_token": refresh}),
        )
        return report()
    finally:
        remove_user(owner)
        remove_user(guest)


def report():
    width = max(len(item["name"]) for item in results) + 2
    for item in results:
        mark = "PASS" if item["ok"] else ("BLOCK" if item["ok"] is None else "FAIL")
        print(
            f"{mark:<6}{item['name']:<{width}}{item['call']:<46}"
            f"{item['expected']} -> {item['got']}"
        )
        if not item["ok"] and item["note"]:
            print(f"      note: {item['note']}")
        if item["ok"] is False:
            print(f"      body: {item['body']}")
    passed = sum(1 for i in results if i["ok"] is True)
    failed = [i for i in results if i["ok"] is False]
    blocked_count = sum(1 for i in results if i["ok"] is None)
    print(f"\n{passed} passed, {len(failed)} failed, {blocked_count} blocked")
    if failed:
        print("failed:", ", ".join(i["name"] for i in failed))
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
