"""Create a compact, paginated VendorIQ investigation report PDF."""
from datetime import datetime, timezone
from typing import Any

import fitz

PAGE_WIDTH = 595
PAGE_HEIGHT = 842
LEFT = 44
RIGHT = 551
BOTTOM = 785
NAVY = (0.06, 0.12, 0.20)
BLUE = (0.16, 0.36, 0.85)
TEXT = (0.16, 0.21, 0.29)
MUTED = (0.40, 0.46, 0.55)
LINE = (0.85, 0.88, 0.92)


class ReportBuilder:
    def __init__(self):
        self.doc = fitz.open()
        self.page = None
        self.y = 0
        self._new_page()

    def _new_page(self):
        self.page = self.doc.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)
        self.page.draw_rect(fitz.Rect(0, 0, PAGE_WIDTH, 72), color=NAVY, fill=NAVY)
        self.page.insert_text((LEFT, 31), "VendorIQ", fontname="hebo", fontsize=17, color=(1, 1, 1))
        self.page.insert_text((LEFT, 52), "VENDOR RISK INTELLIGENCE", fontname="helv", fontsize=8, color=(0.75, 0.82, 0.91))
        self.page.insert_text((385, 42), "INVESTIGATION REPORT", fontname="hebo", fontsize=9, color=(1, 1, 1))
        self.y = 96

    def _ensure(self, height: float):
        if self.y + height > BOTTOM:
            self._new_page()

    @staticmethod
    def _clean(value: Any, fallback: str = "Not provided") -> str:
        if value is None or str(value).strip() == "":
            return fallback
        return str(value).replace("\r", " ").replace("\n", " ")

    @staticmethod
    def _wrap(text: str, width: float, size: float, font: str) -> list[str]:
        words = (text or "").split()
        if not words:
            return ["Not provided"]
        lines, line = [], ""
        for word in words:
            candidate = f"{line} {word}".strip()
            if line and fitz.get_text_length(candidate, fontname=font, fontsize=size) > width:
                lines.append(line)
                line = word
            else:
                line = candidate
        if line:
            lines.append(line)
        return lines

    def section(self, title: str):
        self._ensure(36)
        self.page.insert_text((LEFT, self.y + 12), title.upper(), fontname="hebo", fontsize=10, color=BLUE)
        self.page.draw_line((LEFT, self.y + 19), (RIGHT, self.y + 19), color=LINE, width=0.7)
        self.y += 31

    def paragraph(self, text: str, size: float = 9, color=TEXT, bold: bool = False, indent: float = 0):
        font = "hebo" if bold else "helv"
        lines = self._wrap(str(text), RIGHT - LEFT - indent, size, font)
        line_height = size * 1.45
        for start in range(0, len(lines), 42):
            batch = lines[start:start + 42]
            self._ensure(len(batch) * line_height + 5)
            for line in batch:
                self.page.insert_text((LEFT + indent, self.y + size), line, fontname=font, fontsize=size, color=color)
                self.y += line_height
        self.y += 3

    def table(self, headers: list[str], rows: list[list[Any]], widths: list[float], font_size: float = 8):
        x_positions = [LEFT]
        for width in widths[:-1]:
            x_positions.append(x_positions[-1] + width)
        usable_widths = [width - 10 for width in widths]
        line_height = font_size * 1.35

        def draw_row(values: list[Any], header: bool):
            font = "hebo" if header else "helv"
            wrapped = [self._wrap(self._clean(value), usable_widths[index], font_size, font)
                       for index, value in enumerate(values)]
            row_height = max(24 if header else 18, max(len(cell) for cell in wrapped) * line_height + 10)
            self._ensure(row_height + 3)
            if header:
                self.page.draw_rect(fitz.Rect(LEFT, self.y, RIGHT, self.y + row_height), color=(0.91, 0.94, 0.98), fill=(0.91, 0.94, 0.98))
            for index, cell_lines in enumerate(wrapped):
                y = self.y + 7 + font_size
                for line in cell_lines:
                    self.page.insert_text((x_positions[index] + 5, y), line, fontname=font, fontsize=font_size,
                                          color=BLUE if header else TEXT)
                    y += line_height
            self.y += row_height
            self.page.draw_line((LEFT, self.y), (RIGHT, self.y), color=LINE, width=0.45)

        draw_row(headers, True)
        for row in rows:
            draw_row([self._clean(value) for value in row], False)
        self.y += 8

    def finish(self) -> bytes:
        total = len(self.doc)
        for number, page in enumerate(self.doc, start=1):
            page.draw_line((LEFT, 803), (RIGHT, 803), color=LINE, width=0.6)
            page.insert_text((LEFT, 819), "VendorIQ  |  Confidential internal review", fontname="helv", fontsize=7, color=MUTED)
            page.insert_text((RIGHT - 55, 819), f"Page {number} of {total}", fontname="helv", fontsize=7, color=MUTED)
        output = self.doc.tobytes(garbage=4, deflate=True)
        self.doc.close()
        return output


def build_investigation_report(vendor: dict, intelligence: dict) -> bytes:
    """Render a report using persisted vendor information and existing intelligence."""
    payload = vendor.get("payload") or {}
    result = vendor.get("result") or {}
    submission = payload.get("submission") or {}
    checks = intelligence.get("checks") or result.get("checks") or []
    connections = intelligence.get("connections") or []
    generated = datetime.now(timezone.utc).strftime("%d %b %Y, %H:%M UTC")
    score = int(vendor.get("risk_score", 0))
    decision = str(vendor.get("decision", "unknown")).upper()

    builder = ReportBuilder()
    builder.paragraph("Vendor Investigation Report", size=19, color=NAVY, bold=True)
    builder.paragraph("Evidence-led review of the stored VendorIQ application record.", size=9, color=MUTED)

    builder.section("Report overview")
    threshold = "Met — 25 or more points triggers the application's score-based review condition." if score >= 25 else "Not met — score is below the application's 25-point review condition."
    builder.table(["Field", "Recorded value"], [
        ["Vendor", builder._clean(vendor.get("vendor_name") or submission.get("vendor_name"))],
        ["Vendor ID", vendor.get("id", "Not available")],
        ["Generated", generated],
        ["Current decision", decision],
        ["Current actual risk score", f"{score} / 100"],
        ["Risk classification", threshold],
    ], [145, 362])

    builder.section("Vendor information")
    fields = [
        ("Legal company name", "vendor_name"), ("Business email", "email"), ("PAN", "pan"),
        ("GSTIN", "gstin"), ("Bank account holder", "bank_account_name"),
        ("Bank account number", "bank_account_number"), ("IFSC code", "ifsc"),
    ]
    builder.table(["Field", "Stored value"], [[label, submission.get(key)] for label, key in fields], [160, 347])

    builder.section("Risk assessment")
    builder.paragraph(f"Overall actual risk score: {score} / 100. Stored decision: {decision}. No what-if simulation values are included.", size=9, bold=True)
    check_rows = [[check.get("check", "Unnamed check"), check.get("status", "unknown"),
                   f"{int(check.get('risk_points', 0) or 0)}", check.get("detail", "No supporting detail stored.")]
                  for check in checks]
    if not check_rows:
        check_rows = [["No verification checks stored", "unknown", "0", "No check data is available for this record."]]
    builder.table(["Verification check", "Status", "Points", "Explanation / stored evidence"],
                  check_rows, [139, 63, 42, 263], font_size=7.4)

    builder.section("Connected vendor analysis")
    builder.paragraph("Shared identifiers are investigation signals for analyst review and are not proof of wrongdoing.", size=9, color=MUTED)
    connection_rows = [[f"{entry.get('vendor_name', 'Unknown vendor')} (ID {entry.get('vendor_id', '—')})",
                        ", ".join(entry.get("matching_identifiers", [])) or "Not available",
                        str(entry.get("decision", "unknown")).upper(),
                        f"{entry.get('risk_score', '—')} / 100"] for entry in connections]
    if not connection_rows:
        connection_rows = [["No connected vendor records", "—", "—", "—"]]
    builder.table(["Connected vendor", "Shared identifier", "Decision", "Score"], connection_rows,
                  [182, 137, 93, 95], font_size=7.5)

    builder.section("Historical risk memory")
    history_rows = []
    for entry in connections:
        for check in entry.get("flagged_checks", []):
            history_rows.append([f"{entry.get('vendor_name', 'Unknown')} (ID {entry.get('vendor_id', '—')})",
                                 entry.get("decision", "unknown").upper(),
                                 f"{check.get('check', 'Check')} — {check.get('status', 'unknown')}: {check.get('detail', '')}"])
        for review in entry.get("review_history", []):
            history_rows.append([f"{entry.get('vendor_name', 'Unknown')} (ID {entry.get('vendor_id', '—')})",
                                 f"{review.get('decision', 'unknown').upper()} · {review.get('reviewed_at', 'Date unavailable')}",
                                 f"{review.get('reviewer', 'Reviewer unavailable')}: {review.get('comments', 'No comments stored.')}"])
    if history_rows:
        builder.table(["Historical vendor", "Decision / date", "Stored indicator or review note"], history_rows,
                      [142, 125, 240], font_size=7.2)
    else:
        builder.paragraph("No flagged checks or analyst review history are stored for connected vendor records.", size=9, color=MUTED)

    builder.section("Analyst recommendations")
    unresolved = [check for check in checks if check.get("status") in ("review", "fail", "incomplete")]
    if unresolved:
        builder.paragraph("Checks requiring manual investigation:", size=9, bold=True)
        for check in unresolved:
            builder.paragraph(f"• {check.get('check', 'Unnamed check')} — {check.get('status', 'unknown')}: {check.get('detail', '')}", size=8.2, indent=8)
    actions = intelligence.get("recommended_actions") or []
    if actions:
        builder.paragraph("Recommended next actions:", size=9, bold=True)
        for action in actions:
            builder.paragraph(f"• {action}", size=8.2, indent=8)
    if not unresolved and not actions:
        builder.paragraph("No unresolved check-driven actions are recorded.", size=9, color=MUTED)

    builder.section("Disclaimer")
    builder.paragraph(
        "This report is generated using VendorIQ's automated verification and risk assessment rules. "
        "Findings are indicators for investigation and do not independently establish fraud or wrongdoing. "
        "Final decisions should be made by an authorised human reviewer.",
        size=9, color=TEXT,
    )
    return builder.finish()
