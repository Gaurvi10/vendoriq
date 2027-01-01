"""VendorIQ document extraction engine.

Uses local PDF text and regex heuristics. It does not establish authenticity
and does not perform OCR.
"""
import re
from typing import Any

PATTERNS = {
    "pan": r"\b[A-Z]{5}[0-9]{4}[A-Z]\b",
    "gstin": r"\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b",
    "ifsc": r"\b[A-Z]{4}0[A-Z0-9]{6}\b",
    "email": r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b",
}
BASE_FIELDS = {
    "vendor_name": None, "pan": None, "gstin": None,
    "bank_account_name": None, "bank_account_number": None,
    "ifsc": None, "email": None,
}

def clean_value(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(" \t\r\n:,-.;")

def extract_label_value(text: str, labels: list[str]) -> str | None:
    for label in labels:
        match = re.search(rf"(?im)^\s*(?:{label})\s*(?::|-)?\s*([^\r\n]+)", text)
        if match:
            value = clean_value(match.group(1))
            if value:
                return value
    return None

def extract_valid_identifier(text: str, labels: list[str], value_pattern: str) -> str | None:
    for label in labels:
        pattern = rf"(?:{label})\s*(?::|-)?\s*([A-Z0-9][A-Z0-9 \t-]{{0,30}})"
        for match in re.finditer(pattern, text, re.IGNORECASE):
            candidate = match.group(1).upper()
            found = re.search(value_pattern, candidate)
            if found:
                return found.group(0)
    found = re.search(value_pattern, text.upper())
    return found.group(0) if found else None

def extract_fields(text: str) -> dict[str, Any]:
    text = text or ""
    result = dict(BASE_FIELDS)
    result["pan"] = extract_valid_identifier(
        text, [r"\bPAN\s*(?:NO\.?|NUMBER|CARD)?", r"\bPERMANENT ACCOUNT NUMBER\b"], PATTERNS["pan"])
    result["gstin"] = extract_valid_identifier(
        text, [r"\bGSTIN\s*(?:NO\.?|NUMBER)?", r"\bGST IDENTIFICATION NUMBER\b"], PATTERNS["gstin"])
    result["ifsc"] = extract_valid_identifier(text, [r"\bIFSC\s*(?:CODE)?"], PATTERNS["ifsc"])

    account_match = re.search(
        r"(?i)(?:(?:BANK\s+)?ACCOUNT\s*(?:NO\.?|NUMBER)|A/C\s*(?:NO\.?|NUMBER)?)"
        r"\s*[:#-]?\s*([0-9][0-9 \-]{5,25})", text)
    if account_match and account_match.group(1):
        digits = re.sub(r"\D", "", account_match.group(1))
        if 6 <= len(digits) <= 20:
            result["bank_account_number"] = digits

    result["bank_account_name"] = extract_label_value(text, [
        r"BANK\s+ACCOUNT\s+NAME", r"ACCOUNT\s+HOLDER\s+NAME", r"ACCOUNT\s+NAME",
        r"BENEFICIARY\s+NAME", r"NAME\s+OF\s+ACCOUNT\s+HOLDER",
    ])
    result["vendor_name"] = extract_label_value(text, [
        r"LEGAL\s+NAME\s+OF\s+BUSINESS", r"LEGAL\s+COMPANY\s+NAME",
        r"VENDOR\s+NAME", r"COMPANY\s+NAME", r"BUSINESS\s+NAME", r"DOCUMENT\s+HOLDER",
    ])
    email_match = re.search(PATTERNS["email"], text, re.IGNORECASE)
    if email_match:
        result["email"] = email_match.group(0).lower()
    for field, value in result.items():
        if isinstance(value, str):
            result[field] = clean_value(value)
    result["extraction_method"] = "local_regex_heuristics"
    result["extraction_note"] = (
        "Extracted using selectable PDF text and regex heuristics. Scanned PDFs may "
        "require OCR. Extracted values are not proof of document authenticity."
    )
    return result

def _classify_content(text: str) -> str:
    content = (text or "").lower()
    if any(term in content for term in ("goods and services tax", "gstin", "gst registration")):
        return "gst"
    if any(term in content for term in ("permanent account number", "income tax department", "pan card")):
        return "pan"
    if any(term in content for term in ("bank account", "cancelled cheque", "account number", "ifsc")):
        return "bank"
    return "unknown"

def classify_document(filename: str, text: str) -> str:
    name = (filename or "").lower()
    if "pan" in name:
        return "pan"
    if "gst" in name:
        return "gst"
    if any(term in name for term in ("bank", "cheque", "account")):
        return "bank"
    return _classify_content(text)

def extract_documents(documents: list[dict[str, str]]) -> list[dict[str, Any]]:
    results = []
    for document in documents:
        filename = document.get("filename", "unnamed.pdf")
        text = document.get("text", "") or ""
        document_type = classify_document(filename, text)
        content_type = _classify_content(text)
        filename_type = (
            "pan" if "pan" in filename.lower() else
            "gst" if "gst" in filename.lower() else
            "bank" if any(t in filename.lower() for t in ("bank", "cheque", "account")) else
            None
        )
        mismatch = bool(filename_type and content_type not in ("unknown", filename_type))
        fields = extract_fields(text)
        if document_type == "pan":
            fields["gstin"] = fields["bank_account_name"] = fields["bank_account_number"] = fields["ifsc"] = None
        elif document_type == "gst":
            fields["bank_account_name"] = fields["bank_account_number"] = fields["ifsc"] = None
        elif document_type == "bank":
            fields["pan"] = fields["gstin"] = None
        results.append({
            "filename": filename,
            "document_type": document_type,
            "content_document_type": content_type,
            "document_type_mismatch": mismatch,
            "text_length": len(text),
            "text_extracted": bool(text.strip()),
            "extraction_status": "complete" if text.strip() else "no_selectable_text",
            "fields": fields,
        })
    return results

def combine_document_fields(document_extractions: list[dict[str, Any]]) -> dict[str, Any]:
    combined = dict(BASE_FIELDS)
    preferred_types = {
        "vendor_name": ("gst", "pan", "bank", "unknown"),
        "pan": ("pan", "gst", "unknown"),
        "gstin": ("gst", "unknown"),
        "bank_account_name": ("bank", "unknown"),
        "bank_account_number": ("bank", "unknown"),
        "ifsc": ("bank", "unknown"),
        "email": ("gst", "pan", "bank", "unknown"),
    }
    for field, types in preferred_types.items():
        for doc_type in types:
            for document in document_extractions:
                if document.get("document_type") == doc_type:
                    value = document.get("fields", {}).get(field)
                    if value:
                        combined[field] = value
                        break
            if combined[field]:
                break
    combined["extraction_method"] = "per_document_local_regex_heuristics"
    combined["extraction_note"] = "Summary of independently extracted document fields; see document_extractions for file-level evidence."
    return combined
