# VendorIQ — Vendor Onboarding Prototype

A runnable PS-2 prototype: vendor intake → PDF text extraction → deterministic validation → explainable decision → SQLite history/dashboard.

## Current scope and honest limitations
- Works with text-based PDFs and manually entered form fields.
- Uses local regex/label heuristics when no Gemini key is configured. It does **not** pretend this is an LLM.
- Scanned PDFs need OCR/vision; external PAN/GST registration and bank ownership checks are not performed.
- Approval is a prototype rule outcome, not legal/KYC clearance. Configure review gates before real use.

## Run backend (Windows PowerShell)
```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

## Run frontend (second terminal)
```powershell
cd frontend
npm install
npm run dev
```
Open http://localhost:5173. Backend API docs: http://localhost:8000/docs

## Add Gemini later
Create an API key in Google AI Studio and store it in `backend/.env` as `GEMINI_API_KEY=...`. Never commit `.env` or expose the key in React. The current extractor is deliberately modular; Gemini integration is the next implementation step.
