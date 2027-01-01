"""VendorIQ verification and risk assessment engine."""
import re
from difflib import SequenceMatcher
from typing import Any

PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")
GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
IFSC_RE = re.compile(r"^[A-Z]{4}0[A-Z0-9]{6}$")

def normalize(value: str | None) -> str:
    return re.sub(r"[^A-Z0-9]", "", value.upper()) if value else ""

def similarity(a: str | None, b: str | None) -> float:
    first, second = normalize(a), normalize(b)
    return SequenceMatcher(None, first, second).ratio() if first and second else 0.0

def verify(
    submission: dict[str, Any],
    extracted: dict[str, Any],
    document_names: list[str],
    document_extractions: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    document_extractions = document_extractions or []
    checks: list[dict[str, Any]] = []
    risk = 0
    missing: list[str] = []

    def add(name: str, status: str, detail: str, points: int = 0):
        nonlocal risk
        risk += points
        checks.append({"check": name, "status": status, "detail": detail, "risk_points": points})

    vendor = str(submission.get("vendor_name") or "").strip()
    pan = str(submission.get("pan") or "").strip().upper()
    gstin = str(submission.get("gstin") or "").strip().upper()
    bank_name = str(submission.get("bank_account_name") or "").strip()
    bank_number = str(submission.get("bank_account_number") or "").strip()
    ifsc = str(submission.get("ifsc") or "").strip().upper()

    required_fields = {
        "Company/vendor name": vendor, "PAN": pan, "GSTIN": gstin,
        "Bank account holder name": bank_name, "Bank account number": bank_number, "IFSC code": ifsc,
    }
    for label, value in required_fields.items():
        if not value:
            missing.append(label)

    types_present = {doc.get("document_type", "unknown") for doc in document_extractions}
    if document_extractions:
        for doc_type, label in (("bank", "Bank proof document"), ("gst", "GST registration document"), ("pan", "PAN document")):
            if doc_type not in types_present:
                missing.append(label)
    else:
        names = [name.lower() for name in document_names]
        for terms, label in ((("bank", "cancel", "cheque"), "Bank proof document"), (("gst",), "GST registration document"), (("pan",), "PAN document")):
            if not any(term in name for name in names for term in terms):
                missing.append(label)

    add("Vendor name", "pass" if vendor else "missing",
        "Company name provided." if vendor else "Company name is missing.", 0 if vendor else 10)

    pan_valid = bool(PAN_RE.fullmatch(pan))
    add("PAN format", "pass" if pan_valid else ("missing" if not pan else "fail"),
        "PAN format looks valid." if pan_valid else ("PAN is missing." if not pan else "PAN format is invalid."),
        0 if pan_valid else (10 if not pan else 35))

    gstin_valid = bool(GSTIN_RE.fullmatch(gstin))
    add("GSTIN format", "pass" if gstin_valid else ("missing" if not gstin else "fail"),
        "GSTIN format looks valid." if gstin_valid else ("GSTIN is missing." if not gstin else "GSTIN format is invalid."),
        0 if gstin_valid else (10 if not gstin else 30))

    ifsc_valid = bool(IFSC_RE.fullmatch(ifsc))
    add("IFSC format", "pass" if ifsc_valid else ("missing" if not ifsc else "fail"),
        "IFSC format looks valid; bank ownership is not verified." if ifsc_valid else ("IFSC is missing." if not ifsc else "IFSC format is invalid."),
        0 if ifsc_valid else (5 if not ifsc else 20))

    comparisons = [
        ("Vendor name", "vendor_name", "name"), ("PAN", "pan", "exact"),
        ("GSTIN", "gstin", "exact"), ("Bank account holder", "bank_account_name", "name"),
        ("Bank account number", "bank_account_number", "digits"), ("IFSC", "ifsc", "exact"),
    ]
    for label, field, comparison_type in comparisons:
        submitted = str(submission.get(field) or "").strip()
        found = str(extracted.get(field) or "").strip()
        if not submitted and not found:
            add(f"{label} document match", "missing", "Neither submitted nor extracted value is available.")
            continue
        if not submitted:
            add(f"{label} document match", "not_verified", "Document value extracted but no form value supplied.")
            continue
        if not found:
            add(f"{label} document match", "review", "Could not extract this value from uploaded documents; manual verification required.", 5)
            continue
        if comparison_type == "name":
            score = similarity(submitted, found)
            matched = score >= 0.88
            detail = f"Submitted and extracted values have {score:.0%} similarity."
        elif comparison_type == "digits":
            matched = re.sub(r"\D", "", submitted) == re.sub(r"\D", "", found)
            detail = "Account numbers match." if matched else "Submitted and extracted account numbers differ."
        else:
            matched = normalize(submitted) == normalize(found)
            detail = "Submitted and extracted values match." if matched else "Submitted and extracted values differ."
        add(f"{label} document match", "pass" if matched else "review", detail,
            0 if matched else (5 if comparison_type == "name" else 25))

    expected_documents = {"PAN": ("pan", "pan"), "GSTIN": ("gst", "gstin"),
                          "Bank account number": ("bank", "bank_account_number"), "IFSC": ("bank", "ifsc")}
    for label, (expected_type, field) in expected_documents.items():
        if not document_extractions:
            continue
        found = any(doc.get("document_type") == expected_type and doc.get("fields", {}).get(field)
                    for doc in document_extractions)
        add(f"{label} document evidence", "pass" if found else "review",
            f"{label} found in {expected_type.upper()} document." if found
            else f"Could not find {label} in a document classified as {expected_type.upper()}.",
            0 if found else 5)

    for label, field in (("PAN", "pan"), ("GSTIN", "gstin"),
                         ("Bank account number", "bank_account_number"), ("IFSC", "ifsc")):
        values = [(doc.get("filename", "Unknown file"), normalize(str(doc.get("fields", {}).get(field) or "")))
                  for doc in document_extractions if doc.get("fields", {}).get(field)]
        unique_values = {value for _, value in values}
        if len(unique_values) > 1:
            add(f"{label} cross-document consistency", "review",
                f"Different {label} values were extracted across documents: {', '.join(n for n, _ in values)}.", 25)
        elif len(unique_values) == 1:
            add(f"{label} cross-document consistency", "pass", "No conflicting values found across uploaded documents.")

    if vendor and bank_name:
        score = similarity(vendor, bank_name)
        add("Account name consistency", "pass" if score >= 0.88 else "review",
            f"Vendor and bank account names are similar ({score:.0%})." if score >= 0.88
            else f"Vendor and bank account names differ (similarity {score:.0%}); manual review required.",
            0 if score >= 0.88 else 25)
    else:
        add("Account name consistency", "missing", "Cannot compare names until both are supplied.", 10)

    # New safeguards: wrong-type documents and PDFs with no selectable text.
    for doc in document_extractions:
        filename = doc.get("filename", "Uploaded file")
        if doc.get("document_type_mismatch"):
            add("Document type mismatch", "review",
                f"{filename} appears to contain {str(doc.get('content_document_type', 'unknown')).upper()} content, "
                f"but its filename suggests {str(doc.get('document_type', 'unknown')).upper()}. Check manually.", 15)
        if not doc.get("text_extracted", True):
            add("PDF text extraction", "review",
                f"{filename} contains no selectable text. It may be scanned or image-only; OCR/manual review is required.", 10)

    add("Required documents", "pass" if not missing else "incomplete",
        "All required fields/documents are present." if not missing else "Missing: " + ", ".join(missing),
        15 if missing else 0)

    hard_fail = any(check["status"] == "fail" for check in checks)
    manual_review = any(check["status"] == "review" for check in checks)
    if hard_fail:
        decision = "rejected"
        reason = "One or more submitted identifiers failed format validation. Confirm source documents before resubmission."
    elif missing:
        decision = "pending"
        reason = "More information is required before onboarding can be completed."
    elif manual_review or risk >= 25:
        decision = "pending"
        reason = "Document discrepancies, duplicate records or unverified fields require manual review."
    else:
        decision = "approved"
        reason = "Submitted information passed the prototype's configured checks. This is not external KYC verification."

    limitations = [
        "PAN/GSTIN format checks do not establish government registration.",
        "Bank account ownership is not externally verified.",
        "PDF text extraction does not establish document authenticity.",
        "Document classification uses filename and text clues and may be wrong.",
        "Name similarity is heuristic and can produce false matches.",
        "Scanned PDFs are flagged for OCR/manual review; OCR is not implemented.",
        "Duplicate identifier checks flag possible reuse and do not establish fraud.",
    ]
    return {"decision": decision, "risk_score": min(risk, 100), "reason": reason,
            "checks": checks, "missing_items": missing, "limitations": limitations}
