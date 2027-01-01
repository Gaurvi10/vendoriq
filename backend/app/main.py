import json
import os
import re
from datetime import datetime, timezone

import fitz
from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.db import connect, init_db
from app.services.extractor import extract_documents, combine_document_fields
from app.services.report import build_investigation_report
from app.services.verification import verify

app = FastAPI(
    title="VendorIQ API",
    version="0.5.0",
    description="Vendor onboarding and verification workflow",
)

# Keep local development origins and add the deployed frontend origin(s)
# through the comma-separated CORS_ORIGINS environment variable on Render.
allowed_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]

extra_origins = os.getenv("CORS_ORIGINS", "")
if extra_origins:
    allowed_origins.extend(
        origin.strip()
        for origin in extra_origins.split(",")
        if origin.strip()
    )

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

init_db()

MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_FILES = 10

class ReviewRequest(BaseModel):
    decision: str
    reviewer: str = Field(min_length=1, max_length=100)
    comments: str = Field(min_length=5, max_length=1000)

class SimulationRequest(BaseModel):
    resolved_check_indices: list[int] = Field(default_factory=list, max_length=100)

def normalize_identifier(value: str | None) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").upper())

def stored_payload(row) -> dict:
    try:
        return json.loads(row["payload"] or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}

def stored_result(row) -> dict:
    try:
        return json.loads(row["result"] or "{}")
    except (TypeError, json.JSONDecodeError):
        return {}

def flagged_checks(result: dict) -> list[dict]:
    return [check for check in result.get("checks", [])
            if int(check.get("risk_points", 0) or 0) > 0 or check.get("status") in ("review", "fail", "incomplete")]

def recommended_actions(checks: list[dict]) -> list[str]:
    actions = []
    for check in checks:
        if check.get("status") in ("pass", "not_verified") or not int(check.get("risk_points", 0) or 0):
            continue
        name = check.get("check", "This check")
        detail = check.get("detail", "")
        if "duplicate" in name.lower():
            action = f"Review the linked applications for {name.removeprefix('Duplicate ').removesuffix(' detection').lower()} reuse and confirm the relationship with the vendor."
        elif "format" in name.lower():
            action = f"Request and verify corrected source documentation for {name}."
        elif "document" in name.lower() or "pdf" in name.lower():
            action = f"Review the supporting documents and resolve: {detail}"
        elif "account name" in name.lower():
            action = "Confirm the bank account holder relationship against supporting bank proof."
        elif "required" in name.lower() or "missing" in name.lower():
            action = f"Request the missing information identified by this check: {detail}"
        else:
            action = f"Investigate and document the outcome for {name}: {detail}"
        if action not in actions:
            actions.append(action)
    return actions

def apply_duplicate_checks(submission: dict, result: dict) -> None:
    """Flag identifiers already used by another vendor record for analyst review."""
    fields = (
        ("PAN", "pan"),
        ("GSTIN", "gstin"),
        ("Bank account number", "bank_account_number"),
    )
    current = {field: normalize_identifier(submission.get(field)) for _, field in fields}
    matches = {field: [] for _, field in fields}

    with connect() as con:
        rows = con.execute(
            "SELECT id, vendor_name, payload FROM vendors ORDER BY id DESC"
        ).fetchall()

    for row in rows:
        try:
            payload = json.loads(row["payload"] or "{}")
            previous = payload.get("submission", {})
        except (TypeError, json.JSONDecodeError):
            continue

        for label, field in fields:
            value = current[field]
            if value and value == normalize_identifier(previous.get(field)):
                matches[field].append({
                    "vendor_id": row["id"],
                    "vendor_name": row["vendor_name"] or previous.get("vendor_name") or "Unknown vendor",
                })

    duplicate_found = False
    for label, field in fields:
        found = matches[field]
        if found:
            duplicate_found = True
            ids = ", ".join(str(item["vendor_id"]) for item in found)
            result.setdefault("checks", []).append({
                "check": f"Duplicate {label} detection",
                "status": "review",
                "detail": f"This {label} appears in existing application(s): {ids}. Possible reuse; analyst review required.",
                "risk_points": 25,
                "matched_vendor_ids": [item["vendor_id"] for item in found],
            })
            result["risk_score"] = min(100, int(result.get("risk_score", 0)) + 25)
        else:
            result.setdefault("checks", []).append({
                "check": f"Duplicate {label} detection",
                "status": "pass",
                "detail": f"No existing application with the same {label} was found.",
                "risk_points": 0,
            })

    if duplicate_found and result.get("decision") != "rejected":
        result["decision"] = "pending"
        result["reason"] = (
            "A PAN, GSTIN or bank account identifier matches an existing vendor application. "
            "Possible duplicate detected; manual review is required."
        )

@app.get("/api/health")
def health():
    return {"status": "ok", "app": "VendorIQ", "version": "0.5.0", "ai_mode": "local_regex_heuristics"}

@app.post("/api/vendors/onboard")
async def onboard(
    vendor_name: str = Form(""),
    email: str = Form(""),
    pan: str = Form(""),
    gstin: str = Form(""),
    bank_account_name: str = Form(""),
    bank_account_number: str = Form(""),
    ifsc: str = Form(""),
    files: list[UploadFile] = File(default=[]),
):
    if not vendor_name.strip() and not files:
        raise HTTPException(status_code=400, detail="Provide vendor details or at least one PDF document.")
    if len(files) > MAX_FILES:
        raise HTTPException(status_code=400, detail=f"Upload no more than {MAX_FILES} PDF files at once.")

    doc_names = []
    documents_for_extraction = []
    stages = []

    for uploaded_file in files:
        filename = uploaded_file.filename or "unnamed.pdf"
        if not filename.lower().endswith(".pdf"):
            raise HTTPException(status_code=400, detail=f"Only PDF files are supported: {filename}")

        raw = await uploaded_file.read()
        if not raw:
            raise HTTPException(status_code=400, detail=f"{filename} is empty.")
        if len(raw) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail=f"{filename} exceeds 8 MB.")

        try:
            with fitz.open(stream=raw, filetype="pdf") as pdf:
                if pdf.needs_pass:
                    raise HTTPException(status_code=400, detail=f"{filename} is password-protected and cannot be processed.")
                if pdf.page_count == 0:
                    raise HTTPException(status_code=400, detail=f"{filename} contains no pages.")
                extracted_text = "\n".join(page.get_text("text") for page in pdf)
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=400, detail=f"Could not read {filename} as a valid PDF.")

        doc_names.append(filename)
        documents_for_extraction.append({"filename": filename, "text": extracted_text})
        stages.append({"name": "Document received", "status": "complete", "detail": filename})

    document_extractions = extract_documents(documents_for_extraction)
    extracted = combine_document_fields(document_extractions)
    total_characters = sum(doc["text_length"] for doc in document_extractions)

    stages.append({
        "name": "Document text extraction",
        "status": "complete" if total_characters else "warning",
        "detail": (
            f"Extracted {total_characters} characters across {len(document_extractions)} document(s)."
            if total_characters else "No selectable text found. The PDF may be scanned/image-only; OCR or manual review is required."
        ),
    })

    for document in document_extractions:
        status = "warning" if (
            not document["text_extracted"] or document.get("document_type_mismatch")
        ) else "complete"
        detail = (
            f"{document['filename']} classified as {document['document_type'].upper()}; "
            f"extracted {document['text_length']} characters."
        )
        if document.get("document_type_mismatch"):
            detail += f" Possible wrong document: content resembles {document.get('content_document_type', 'unknown').upper()}."
        if not document["text_extracted"]:
            detail += " No selectable text; OCR/manual review required."
        stages.append({"name": "Individual document analysis", "status": status, "detail": detail})

    submission = {
        "vendor_name": vendor_name, "email": email, "pan": pan, "gstin": gstin,
        "bank_account_name": bank_account_name, "bank_account_number": bank_account_number, "ifsc": ifsc,
    }

    result = verify(
        submission=submission,
        extracted=extracted,
        document_names=doc_names,
        document_extractions=document_extractions,
    )
    apply_duplicate_checks(submission, result)

    stages.append({
        "name": "Cross-document verification",
        "status": "complete",
        "detail": f"Verification completed with status: {result['decision'].upper()}.",
    })

    payload = {
        "submission": submission,
        "extracted": extracted,
        "document_extractions": document_extractions,
        "documents": doc_names,
        "stages": stages,
        "review_history": [],
    }
    now = datetime.now(timezone.utc).isoformat()

    with connect() as con:
        cur = con.execute(
            """INSERT INTO vendors
               (created_at, vendor_name, email, decision, risk_score, payload, result)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (
                now,
                vendor_name or extracted.get("vendor_name"),
                email or extracted.get("email"),
                result["decision"],
                result["risk_score"],
                json.dumps(payload),
                json.dumps(result),
            ),
        )
        vendor_id = cur.lastrowid

    return {"id": vendor_id, "created_at": now, **payload, "result": result}

@app.get("/api/vendors")
def list_vendors():
    with connect() as con:
        rows = con.execute(
            """SELECT id, created_at, vendor_name, email, decision, risk_score
               FROM vendors ORDER BY id DESC"""
        ).fetchall()
    return [dict(row) for row in rows]

@app.get("/api/review-queue")
def review_queue():
    with connect() as con:
        rows = con.execute(
            """SELECT id, created_at, vendor_name, email, decision, risk_score, payload, result
               FROM vendors WHERE decision = 'pending' ORDER BY id DESC"""
        ).fetchall()

    queue = []
    for row in rows:
        payload = json.loads(row["payload"])
        result = json.loads(row["result"])
        queue.append({
            "id": row["id"], "created_at": row["created_at"],
            "vendor_name": row["vendor_name"] or "", "email": row["email"] or "",
            "decision": row["decision"], "risk_score": row["risk_score"],
            "submission": payload.get("submission", {}),
            "extracted": payload.get("extracted", {}),
            "document_extractions": payload.get("document_extractions", []),
            "documents": payload.get("documents", []),
            "checks": result.get("checks", []),
            "missing_items": result.get("missing_items", []),
            "limitations": result.get("limitations", []),
            "review_history": payload.get("review_history", []),
        })
    return queue

@app.post("/api/vendors/{vendor_id}/review")
def review_vendor(vendor_id: int, request: ReviewRequest):
    decision = request.decision.strip().lower()
    reviewer = request.reviewer.strip()
    comments = request.comments.strip()
    if decision not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="Decision must be approved or rejected.")
    if not reviewer:
        raise HTTPException(status_code=400, detail="Reviewer name is required.")
    if len(comments) < 5:
        raise HTTPException(status_code=400, detail="Review comments must contain at least 5 characters.")

    with connect() as con:
        row = con.execute("SELECT * FROM vendors WHERE id = ?", (vendor_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Vendor application not found.")
        if row["decision"] != "pending":
            raise HTTPException(status_code=409, detail="Only pending applications can be manually reviewed.")

        payload = json.loads(row["payload"])
        result = json.loads(row["result"])
        now = datetime.now(timezone.utc).isoformat()
        history = payload.get("review_history", [])
        history.append({
            "reviewer": reviewer, "decision": decision, "comments": comments,
            "reviewed_at": now, "previous_decision": "pending",
        })
        payload["review_history"] = history
        payload.setdefault("stages", []).append({
            "name": "Manual analyst review",
            "status": "complete",
            "detail": f"{decision.upper()} by {reviewer}: {comments}",
        })
        result["decision"] = decision
        result["reason"] = f"Manually {decision} by {reviewer}. Analyst comments: {comments}"
        result["manual_review"] = True
        result["reviewer"] = reviewer
        result["reviewed_at"] = now

        con.execute(
            """UPDATE vendors SET decision = ?, payload = ?, result = ? WHERE id = ?""",
            (decision, json.dumps(payload), json.dumps(result), vendor_id),
        )

    return {
        "success": True, "vendor_id": vendor_id, "decision": decision,
        "reviewer": reviewer, "comments": comments, "reviewed_at": now,
        "message": f"Vendor application manually {decision}.",
    }

@app.get("/api/vendors/{vendor_id}/intelligence")
def vendor_intelligence(vendor_id: int):
    with connect() as con:
        row = con.execute("SELECT * FROM vendors WHERE id = ?", (vendor_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Vendor not found.")
        all_rows = con.execute("SELECT * FROM vendors WHERE id != ? ORDER BY id DESC", (vendor_id,)).fetchall()

    payload = stored_payload(row)
    result = stored_result(row)
    submission = payload.get("submission", {})
    keys = (("PAN", "pan"), ("GSTIN", "gstin"), ("Bank account number", "bank_account_number"), ("Email", "email"))
    current = {field: normalize_identifier(submission.get(field) or (row["email"] if field == "email" else "")) for _, field in keys}
    connections = []
    for other in all_rows:
        other_payload = stored_payload(other)
        other_submission = other_payload.get("submission", {})
        matched = [label for label, field in keys
                   if current[field] and current[field] == normalize_identifier(
                       other_submission.get(field) or (other["email"] if field == "email" else ""))]
        if not matched:
            continue
        other_result = stored_result(other)
        history = other_payload.get("review_history", [])
        connections.append({
            "vendor_id": other["id"],
            "vendor_name": other["vendor_name"] or other_submission.get("vendor_name") or "Unknown vendor",
            "decision": other["decision"],
            "risk_score": other["risk_score"],
            "matching_identifiers": matched,
            "flagged_checks": flagged_checks(other_result),
            "review_history": history,
            "previously_rejected": other["decision"] == "rejected",
            "previously_flagged": bool(flagged_checks(other_result)),
        })

    checks = result.get("checks", [])
    return {
        "vendor_id": vendor_id,
        "decision": row["decision"],
        "risk_score": int(row["risk_score"]),
        "checks": checks,
        "recommended_actions": recommended_actions(checks),
        "connections": connections,
        "connection_notice": "A shared identifier is a match for analyst review; it does not establish fraud or wrongdoing.",
    }

@app.post("/api/vendors/{vendor_id}/simulate")
def simulate_vendor_risk(vendor_id: int, request: SimulationRequest):
    with connect() as con:
        row = con.execute("SELECT risk_score, result FROM vendors WHERE id = ?", (vendor_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Vendor not found.")
    result = stored_result(row)
    checks = result.get("checks", [])
    requested = sorted(set(request.resolved_check_indices))
    if any(index < 0 or index >= len(checks) for index in requested):
        raise HTTPException(status_code=400, detail="One or more check indices are invalid.")
    selected = []
    for index in requested:
        check = checks[index]
        if check.get("status") in ("pass", "not_verified") or int(check.get("risk_points", 0) or 0) <= 0:
            raise HTTPException(status_code=400, detail=f"Check {index} is not an unresolved risk check.")
        selected.append({"index": index, "check": check.get("check", "Unknown check"),
                         "risk_points_removed": int(check.get("risk_points", 0) or 0)})

    # Existing checks are the deterministic score contributions. This mirrors verify()'s
    # sum and 0–100 cap, including duplicate-check contributions appended at onboarding.
    raw_score = sum(int(check.get("risk_points", 0) or 0) for check in checks)
    original_score = min(100, raw_score)
    simulated_score = min(100, max(0, raw_score - sum(item["risk_points_removed"] for item in selected)))
    return {"simulated": True, "original_score": original_score,
            "simulated_score": simulated_score, "resolved_checks": selected,
            "notice": "Simulation only. No vendor record, score, or decision was changed."}

@app.get("/api/vendors/{vendor_id}/report")
def download_investigation_report(vendor_id: int):
    vendor = get_vendor(vendor_id)
    intelligence = vendor_intelligence(vendor_id)
    pdf_bytes = build_investigation_report(vendor, intelligence)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="vendor-investigation-{vendor_id}.pdf"'},
    )

@app.get("/api/vendors/{vendor_id}")
def get_vendor(vendor_id: int):
    with connect() as con:
        row = con.execute("SELECT * FROM vendors WHERE id = ?", (vendor_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Vendor not found.")
    data = dict(row)
    data["payload"] = json.loads(data["payload"])
    data["result"] = json.loads(data["result"])
    return data

@app.get("/api/dashboard")
def dashboard():
    with connect() as con:
        total = con.execute("SELECT COUNT(*) n FROM vendors").fetchone()["n"]
        approved = con.execute("SELECT COUNT(*) n FROM vendors WHERE decision='approved'").fetchone()["n"]
        pending = con.execute("SELECT COUNT(*) n FROM vendors WHERE decision='pending'").fetchone()["n"]
        rejected = con.execute("SELECT COUNT(*) n FROM vendors WHERE decision='rejected'").fetchone()["n"]
    return {"total": total, "approved": approved, "pending": pending, "rejected": rejected}
