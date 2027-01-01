
import { useEffect, useState, type FormEvent } from 'react';
import {
  ShieldCheck, LayoutDashboard, Building2, FileCheck2,
  UploadCloud, CheckCircle2, Clock3, XCircle, AlertTriangle,
  ArrowRight, Activity, RefreshCw, ClipboardCheck, Eye, Download
} from 'lucide-react';

const API = (import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '');

type Vendor = {
  id: number;
  created_at: string;
  vendor_name: string;
  email: string;
  decision: string;
  risk_score: number;
};

type Check = {
  check: string;
  status: string;
  detail: string;
  risk_points?: number;
  matched_vendor_ids?: number[];
};

type Intelligence = {
  vendor_id: number;
  risk_score: number;
  checks: Check[];
  recommended_actions: string[];
  connection_notice: string;
  connections: {
    vendor_id: number;
    vendor_name: string;
    decision: string;
    risk_score: number;
    matching_identifiers: string[];
    flagged_checks: Check[];
    review_history: ReviewHistory[];
    previously_rejected: boolean;
    previously_flagged: boolean;
  }[];
};

type Simulation = {
  simulated: boolean;
  original_score: number;
  simulated_score: number;
  resolved_checks: { index: number; check: string; risk_points_removed: number }[];
  notice: string;
};

type DocumentExtraction = {
  filename: string;
  document_type: string;
  text_length: number;
  text_extracted: boolean;
  fields: Record<string, string | null>;
};

type Detail = {
  id: number;
  payload: {
    submission?: Record<string, string>;
    extracted: Record<string, string>;
    documents: string[];
    document_extractions?: DocumentExtraction[];
    stages: { name: string; status: string; detail: string }[];
    review_history?: ReviewHistory[];
  };
  result: {
    decision: string;
    risk_score: number;
    reason: string;
    checks: Check[];
    missing_items: string[];
    limitations: string[];
  };
};

type OnboardResponse = {
  id: number;
  submission?: Record<string, string>;
  extracted: Record<string, string>;
  documents: string[];
  document_extractions?: DocumentExtraction[];
  stages: { name: string; status: string; detail: string }[];
  result: Detail['result'];
};

type ReviewHistory = {
  reviewer: string;
  decision: string;
  comments: string;
  reviewed_at: string;
};

type ReviewItem = {
  id: number;
  created_at: string;
  vendor_name: string;
  email: string;
  decision: string;
  risk_score: number;
  submission: Record<string, string>;
  extracted: Record<string, string>;
  document_extractions?: DocumentExtraction[];
  documents: string[];
  checks: Check[];
  missing_items: string[];
  review_history: ReviewHistory[];
};

type Page = 'overview' | 'applications' | 'queue';

export default function App() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [queue, setQueue] = useState<ReviewItem[]>([]);
  const [stats, setStats] = useState({
    total: 0, approved: 0, pending: 0, rejected: 0
  });

  const [page, setPage] = useState<Page>('overview');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [selectedReview, setSelectedReview] =
    useState<ReviewItem | null>(null);

  const [reviewer, setReviewer] = useState('Demo Analyst');
  const [comments, setComments] = useState('');
  const [error, setError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [files, setFiles] = useState<FileList | null>(null);

  const [form, setForm] = useState({
    vendor_name: '',
    email: '',
    pan: '',
    gstin: '',
    bank_account_name: '',
    bank_account_number: '',
    ifsc: ''
  });

  async function refresh() {
    try {
      const [v, s, q] = await Promise.all([
        fetch(API + '/api/vendors').then(r => r.json()),
        fetch(API + '/api/dashboard').then(r => r.json()),
        fetch(API + '/api/review-queue').then(r => r.json())
      ]);

      setVendors(v);
      setStats(s);
      setQueue(q);
    } catch {
      setError('Backend not reachable. Start FastAPI on port 8000.');
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setUploadError('');
    setDetail(null);

    try {
      const body = new FormData();

      Object.entries(form).forEach(([k, v]) => body.append(k, v));

      if (files) {
        Array.from(files).forEach(f => body.append('files', f));
      }

      const r = await fetch(API + '/api/vendors/onboard', {
        method: 'POST',
        body
      });

      const responseText = await r.text();
      let responseBody: unknown = {};
      try {
        responseBody = responseText ? JSON.parse(responseText) : {};
      } catch {
        responseBody = {};
      }

      if (!r.ok) {
        const errorBody = responseBody && typeof responseBody === 'object'
          ? responseBody as { detail?: unknown }
          : {};
        const errorDetail = errorBody.detail;
        const detail = typeof errorDetail === 'string'
          ? errorDetail
          : Array.isArray(errorDetail)
          ? errorDetail.map(item => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object' && 'msg' in item) return String(item.msg);
            return 'Invalid upload';
          }).join(' ')
          : '';
        const selectedNames = files ? Array.from(files).map(file => file.name) : [];
        const message = detail || responseText.trim() || `Upload failed (HTTP ${r.status}).`;
        const namedMessage = selectedNames.length === 1 && !message.includes(selectedNames[0])
          ? `${selectedNames[0]}: ${message}`
          : message;
        throw new Error(namedMessage);
      }

      const data = responseBody as OnboardResponse;

      setDetail({
        id: data.id,
        payload: {
          submission: data.submission,
          extracted: data.extracted,
          documents: data.documents,
          document_extractions: data.document_extractions || [],
          stages: data.stages,
          review_history: []
        },
        result: data.result
      });

      await refresh();

    } catch (e: unknown) {
      setUploadError(e instanceof Error ? e.message : 'Submission failed. Please check the uploaded PDF and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function openVendor(id: number) {
    try {
      const r = await fetch(API + `/api/vendors/${id}`);
      const d = await r.json();

      if (!r.ok) throw new Error(d.detail || 'Could not load vendor');

      setDetail({
        id: d.id,
        payload: d.payload,
        result: d.result
      });

      setPage('applications');
      setSelectedReview(null);

    } catch {
      setError('Could not load vendor record');
    }
  }

  async function loadReviewQueue() {
    setPage('queue');
    setSelectedReview(null);
    setError('');

    try {
      const r = await fetch(API + '/api/review-queue');
      const data = await r.json();

      if (!r.ok) throw new Error(data.detail || 'Unable to load queue');

      setQueue(data);
    } catch {
      setError('Could not load verification queue.');
    }
  }

  async function submitReview(decision: 'approved' | 'rejected') {
    if (!selectedReview) return;

    if (comments.trim().length < 5) {
      setError('Please enter review comments (minimum 5 characters).');
      return;
    }

    setBusy(true);
    setError('');

    try {
      const r = await fetch(
        API + `/api/vendors/${selectedReview.id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            reviewer,
            comments
          })
        }
      );

      const data = await r.json();

      if (!r.ok) throw new Error(data.detail || 'Review failed');

      setSelectedReview(null);
      setComments('');

      await refresh();

      setError('');
      alert(data.message);

    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Review failed');
    } finally {
      setBusy(false);
    }
  }

  const badge = (s: string) => (
    <span className={'badge ' + s}>{s.toUpperCase()}</span>
  );

  const nav = (p: Page, label: string, icon: React.ReactNode) => (
    <button
      className={'nav ' + (page === p ? 'active' : '')}
      onClick={() => {
        setPage(p);
        setSelectedReview(null);
        setDetail(null);
        setError('');
        if (p === 'queue') loadReviewQueue();
      }}
    >
      {icon} {label}
    </button>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brandmark"><ShieldCheck size={21}/></div>
          <div>
            <b>VendorIQ</b>
            <small>VENDOR OPERATIONS</small>
          </div>
        </div>

        <div className="navlabel">WORKSPACE</div>

        {nav('overview', 'Overview', <LayoutDashboard size={17}/>)}
        {nav('applications', 'Vendor applications', <Building2 size={17}/>)}
        {nav('queue', 'Verification queue', <FileCheck2 size={17}/>)}

        <div className="sidebottom">
  <div className="secure">
    <ShieldCheck size={17}/>
    <div>
      <b>Verification engine</b>
      <small>Local rules active</small>
    </div>
    <i/>
  </div>

  {/* ZAMP BRANDING */}
  <div className="zamp-brand">
    <img src="/zamp-logo.png" alt="Zamp" />
    <span>CASE STUDY PROTOTYPE</span>
  </div>

  <small>VENDORIQ · PROTOTYPE 0.2</small>
</div>
      </aside>

      <main className="main">
        <header>
          <div>
            <div className="eyebrow">
              OPERATIONS / {page.toUpperCase()}
            </div>
            <h1>
              {page === 'overview' ? 'Vendor onboarding' :
               page === 'applications' ? 'Vendor applications' :
               'Verification queue'}
            </h1>
            <p className="muted">
              {page === 'overview'
                ? 'Review submissions, verify documents and manage approval decisions.'
                : page === 'queue'
                ? 'Review pending applications and make analyst decisions.'
                : 'View vendor submissions and verification records.'}
            </p>
          </div>

          <button className="secondary" onClick={refresh}>
            <RefreshCw size={15}/> Refresh
          </button>
        </header>

        {error && (
          <div className="error">
            <AlertTriangle size={16}/> {error}
          </div>
        )}

        {/* DASHBOARD */}

        {page === 'overview' && (
          <>
            <section className="stats">
              <Stat icon={<Building2/>} label="Total applications"
                value={stats.total} tone="blue"/>
              <Stat icon={<CheckCircle2/>} label="Approved"
                value={stats.approved} tone="green"/>
              <Stat icon={<Clock3/>} label="Pending review"
                value={stats.pending} tone="amber"/>
              <Stat icon={<XCircle/>} label="Rejected"
                value={stats.rejected} tone="red"/>
            </section>

            <section className="content">
              <div className="panel formpanel">
                <div className="panelhead">
                  <div>
                    <h2>New vendor submission</h2>
                    <p>Enter vendor details and attach supporting PDFs.</p>
                  </div>
                  <span className="step">01 / INTAKE</span>
                </div>

                <form onSubmit={submit} aria-busy={busy}>
                  {uploadError && (
                    <div className="upload-error" role="alert" aria-live="assertive">
                      <AlertTriangle size={17}/>
                      <div>
                        <b>Upload could not be processed</b>
                        <p>{uploadError}</p>
                      </div>
                    </div>
                  )}
                  <div className="fields">
                    <Field label="Legal company name"
                      value={form.vendor_name}
                      onChange={v => setForm({...form, vendor_name:v})}
                      placeholder="e.g. Acme Technologies Pvt Ltd"/>

                    <Field label="Business email"
                      value={form.email}
                      onChange={v => setForm({...form, email:v})}
                      placeholder="accounts@company.com"/>

                    <Field label="PAN"
                      value={form.pan}
                      onChange={v => setForm({...form, pan:v.toUpperCase()})}
                      placeholder="ABCDE1234F"/>

                    <Field label="GSTIN"
                      value={form.gstin}
                      onChange={v => setForm({...form, gstin:v.toUpperCase()})}
                      placeholder="22ABCDE1234F1Z5"/>

                    <Field label="Bank account holder name"
                      value={form.bank_account_name}
                      onChange={v => setForm({...form, bank_account_name:v})}
                      placeholder="Name as per bank records"/>

                    <Field label="Bank account number"
                      value={form.bank_account_number}
                      onChange={v => setForm({...form, bank_account_number:v})}
                      placeholder="Demo account number"/>

                    <Field label="IFSC code"
                      value={form.ifsc}
                      onChange={v => setForm({...form, ifsc:v.toUpperCase()})}
                      placeholder="HDFC0001234"/>
                  </div>

                  <label className="upload">
                    <UploadCloud size={22}/>
                    <b>Upload supporting documents</b>
                    <span>PAN, GST certificate, cancelled cheque / bank proof · PDF · max 8 MB each</span>
                    <input type="file" accept="application/pdf,.pdf"
                      multiple disabled={busy} onChange={e => {
                        setFiles(e.target.files);
                        setUploadError('');
                      }}/>
                    <em>
                      {files
                        ? Array.from(files).map(f => f.name).join(' · ')
                        : 'Choose PDF files'}
                    </em>
                  </label>

                  <button className="primary" disabled={busy}>
                    {busy ? 'Processing submission…' : 'Run verification workflow'}
                    <ArrowRight size={16}/>
                  </button>
                </form>
              </div>

              <div className="panel runpanel">
                <div className="panelhead">
                  <div>
                    <h2>Workflow output</h2>
                    <p>Live stages and decision rationale.</p>
                  </div>
                  <span className="live"><i/> SYSTEM READY</span>
                </div>

                {detail ? (
                  <DetailPanel detail={detail}/>
                ) : (
                  <div className="empty">
                    <Activity size={28}/>
                    <b>No workflow run selected</b>
                    <span>Submit a vendor application to see extraction, verification and decision stages here.</span>
                  </div>
                )}
              </div>
            </section>
          </>
        )}

        {/* APPLICATION HISTORY */}

        {page === 'applications' && (
          <section className="panel history">
            <div className="panelhead">
              <div>
                <h2>Application history</h2>
                <p>Previously processed vendor submissions.</p>
              </div>
              <span className="step">{vendors.length} RECORDS</span>
            </div>

            <VendorTable vendors={vendors} onOpen={openVendor}/>

            {detail && (
              <div style={{marginTop:24}}>
                <h2>Application #{detail.id}</h2>
                <DetailPanel detail={detail}/>
              </div>
            )}
          </section>
        )}

        {/* HUMAN REVIEW QUEUE */}

        {page === 'queue' && (
          <section className="panel history">
            <div className="panelhead">
              <div>
                <h2>Pending applications</h2>
                <p>These applications require analyst intervention.</p>
              </div>
              <span className="step">{queue.length} PENDING</span>
            </div>

            {queue.length === 0 ? (
              <div className="empty">
                <CheckCircle2 size={30}/>
                <b>No pending applications</b>
                <span>All submitted applications have been processed.</span>
              </div>
            ) : (
              <div className="tablewrap">
                <table>
                  <thead>
                    <tr>
                      <th>VENDOR</th>
                      <th>RISK SCORE</th>
                      <th>SUBMITTED</th>
                      <th>STATUS</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {queue.map(v => (
                      <tr key={v.id}>
                        <td>
                          <b>{v.vendor_name}</b>
                          <small>{v.email}</small>
                        </td>
                        <td><b>{v.risk_score}</b></td>
                        <td>{new Date(v.created_at).toLocaleString()}</td>
                        <td>{badge(v.decision)}</td>
                        <td>
                          <button className="linkbtn"
                            onClick={() => {
                              setSelectedReview(v);
                              setComments('');
                              setError('');
                            }}>
                            Review <ArrowRight size={13}/>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {selectedReview && (
              <div className="reviewbox">
                <div className="panelhead">
                  <div>
                    <h2>Review application #{selectedReview.id}</h2>
                    <p>{selectedReview.vendor_name}</p>
                  </div>
                  {badge('pending')}
                </div>

                <h3>Individual document analysis</h3>

                <DocumentAnalysis
                  documents={selectedReview.document_extractions}
                />

                <h3>Document comparison</h3>

                <div className="tablewrap">
                  <table>
                    <thead>
                      <tr>
                        <th>FIELD</th>
                        <th>SUBMITTED VALUE</th>
                        <th>EXTRACTED VALUE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ['Vendor name','vendor_name'],
                        ['PAN','pan'],
                        ['GSTIN','gstin'],
                        ['Bank account name','bank_account_name'],
                        ['Bank account number','bank_account_number'],
                        ['IFSC','ifsc']
                      ].map(([label,key]) => (
                        <tr key={key}>
                          <td><b>{label}</b></td>
                          <td>{selectedReview.submission[key] || '—'}</td>
                          <td>{selectedReview.extracted[key] || 'Not extracted'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <h3>Verification checks</h3>

                <IntelligencePanel vendorId={selectedReview.id}/>

                {selectedReview.checks.map((c,i) => (
                  <div className="check" key={i}>
                    <span>{c.check}</span>
                    <b className={'check-' + c.status}>
                      {c.status.replace(/_/g, ' ').toUpperCase()}
                    </b>
                    <small>{c.detail}</small>
                  </div>
                ))}

                <h3>Supporting documents</h3>
                <ul>
                  {selectedReview.documents.map((d,i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>

                <h3>Analyst review</h3>

                <label className="field">
                  <span>Reviewer name</span>
                  <input value={reviewer}
                    onChange={e => setReviewer(e.target.value)}
                    placeholder="Enter reviewer name"/>
                </label>

                <label className="field" style={{marginTop:12}}>
                  <span>Review comments (minimum 5 characters)</span>
                  <textarea
                    value={comments}
                    onChange={e => setComments(e.target.value)}
                    placeholder="Explain your verification decision..."
                    rows={4}
                  />
                </label>

                <div className="reviewactions">
                  <button className="primary"
                    disabled={busy || comments.trim().length < 5 || !reviewer.trim()}
                    onClick={() => submitReview('approved')}>
                    <CheckCircle2 size={16}/> Approve application
                  </button>

                  <button className="dangerbtn"
                    disabled={busy || comments.trim().length < 5 || !reviewer.trim()}
                    onClick={() => submitReview('rejected')}>
                    <XCircle size={16}/> Reject application
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        <footer>
          <span>VendorIQ · AI-assisted vendor operations</span>
          <span>Prototype · Local extraction mode</span>
        </footer>
      </main>
    </div>
  );
}


// --------------------------------------------------
// REUSABLE COMPONENTS
// --------------------------------------------------

function Stat({icon,label,value,tone}:{
  icon:React.ReactNode;
  label:string;
  value:number;
  tone:string;
}) {
  return (
    <div className="stat">
      <div className={'staticon '+tone}>{icon}</div>
      <div>
        <small>{label}</small>
        <b>{value}</b>
      </div>
    </div>
  );
}

function Field({label,value,onChange,placeholder}:{
  label:string;
  value:string;
  onChange:(v:string)=>void;
  placeholder:string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input value={value}
        onChange={e=>onChange(e.target.value)}
        placeholder={placeholder}/>
    </label>
  );
}

function VendorTable({vendors,onOpen}:{
  vendors:Vendor[];
  onOpen:(id:number)=>void;
}) {
  return (
    <div className="tablewrap">
      <table>
        <thead>
          <tr>
            <th>VENDOR</th>
            <th>SUBMITTED</th>
            <th>RISK</th>
            <th>STATUS</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {vendors.map(v=>(
            <tr key={v.id}>
              <td>
                <b>{v.vendor_name}</b>
                <small>{v.email}</small>
              </td>
              <td>{new Date(v.created_at).toLocaleString()}</td>
              <td>{v.risk_score}</td>
              <td><span className={'badge '+v.decision}>{v.decision}</span></td>
              <td>
                <button className="linkbtn" onClick={()=>onOpen(v.id)}>
                  View details <ArrowRight size={13}/>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


function DocumentAnalysis({
  documents
}: {
  documents?: DocumentExtraction[];
}) {
  if (!documents || documents.length === 0) {
    return (
      <div className="notice neutral">
        Document-level extraction data is unavailable for this application.
        Older applications may not contain individual document results.
      </div>
    );
  }

  const labels: Record<string, string> = {
    pan: "PAN",
    gst: "GST registration",
    bank: "Bank proof",
    unknown: "Unclassified document"
  };

  return (
    <div className="document-grid">
      {documents.map((doc, index) => {
        const visibleFields = Object.entries(doc.fields || {}).filter(
          ([key, value]) =>
            Boolean(value) &&
            key !== "extraction_method" &&
            key !== "extraction_note"
        );

        return (
          <div className="document-card" key={`${doc.filename}-${index}`}>
            <div className="document-top">
              <div className="document-icon">
                <FileCheck2 size={19}/>
              </div>

              <span className={
                "document-status " +
                (doc.text_extracted ? "doc-success" : "doc-warning")
              }>
                {doc.text_extracted ? "TEXT FOUND" : "NO TEXT"}
              </span>
            </div>

            <b className="document-name">{doc.filename}</b>

            <span className="document-type">
              {labels[doc.document_type] || doc.document_type}
            </span>

            <div className="document-meta">
              {doc.text_length} characters extracted
            </div>

            <div className="document-fields">
              {visibleFields.map(([key, value]) => (
                <div className="document-field" key={key}>
                  <small>{key.replace(/_/g, " ").toUpperCase()}</small>
                  <b>{value}</b>
                </div>
              ))}

              {visibleFields.length === 0 && (
                <small className="muted">
                  No structured fields extracted.
                </small>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function IntelligencePanel({vendorId}: {vendorId:number}) {
  const [data, setData] = useState<Intelligence | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    setSelected([]);
    setSimulation(null);
    fetch(API + `/api/vendors/${vendorId}/intelligence`)
      .then(async r => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.detail || 'Unable to load risk intelligence.');
        return body as Intelligence;
      })
      .then(body => { if (active) setData(body); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load risk intelligence.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [vendorId]);

  function toggle(index: number) {
    setSelected(current => current.includes(index) ? current.filter(i => i !== index) : [...current, index]);
    setSimulation(null);
  }

  async function runSimulation() {
    setSimulating(true);
    setError('');
    try {
      const r = await fetch(API + `/api/vendors/${vendorId}/simulate`, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({resolved_check_indices: selected})
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.detail || 'Simulation failed.');
      setSimulation(body as Simulation);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Simulation failed.');
    } finally {
      setSimulating(false);
    }
  }

  async function downloadReport() {
    setDownloading(true);
    setError('');
    try {
      const response = await fetch(API + `/api/vendors/${vendorId}/report`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || 'Could not generate the investigation report.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vendor-investigation-${vendorId}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not generate the investigation report.');
    } finally {
      setDownloading(false);
    }
  }

  if (loading) return <section className="intel-panel"><b>Risk intelligence</b><p>Loading stored checks and vendor history…</p></section>;
  if (error && !data) return <section className="intel-panel"><b>Risk intelligence unavailable</b><p className="intel-error">{error}</p></section>;
  if (!data) return null;

  const unresolved = data.checks.map((check,index)=>({check,index})).filter(({check}) =>
    (check.risk_points || 0) > 0 && !['pass','not_verified'].includes(check.status));

  return <section className="intel-panel">
    <div className="intel-heading"><div><h3>Risk intelligence</h3><p>Deterministic breakdown from the stored verification checks.</p></div><div className="intel-heading-actions"><span className="intel-score">Actual score: {data.risk_score} / 100</span><button className="secondary report-btn" onClick={downloadReport} disabled={downloading}><Download size={14}/>{downloading ? 'Generating PDF…' : 'Generate Investigation Report'}</button></div></div>
    {error && <p className="intel-error">{error}</p>}

    <h4>Risk indicators and supporting evidence</h4>
    {data.checks.map((check,index)=><div className="intel-check" key={`${check.check}-${index}`}>
      <div><b>{check.check}</b><span className={'check-'+check.status}>{check.status.replace(/_/g,' ')}</span></div>
      <small>{check.detail}</small>
      <em>{check.risk_points || 0} risk points</em>
    </div>)}

    <h4>Recommended next actions</h4>
    {data.recommended_actions.length ? <ul className="intel-actions">{data.recommended_actions.map((action,i)=><li key={i}>{action}</li>)}</ul> : <p className="intel-muted">No action is recommended by the current risk checks.</p>}

    <h4>Connected vendor records ({data.connections.length})</h4>
    <p className="intel-muted">{data.connection_notice}</p>
    {data.connections.length ? data.connections.map(v=><article className="connection-card" key={v.vendor_id}>
      <div className="connection-head"><b>#{v.vendor_id} · {v.vendor_name}</b><span className={'badge '+v.decision}>{v.decision}</span></div>
      <small>Shared identifiers: {v.matching_identifiers.join(', ')} · Prior score: {v.risk_score}/100</small>
      {(v.previously_rejected || v.previously_flagged) && <div className="connection-alert">{v.previously_rejected ? 'Previously rejected application' : 'Previously had risk checks flagged'} — review the stored history below.</div>}
      {v.flagged_checks.length > 0 && <details><summary>{v.flagged_checks.length} prior flagged checks</summary>{v.flagged_checks.map((c,i)=><p key={i}><b>{c.check}</b> ({c.status}, {c.risk_points || 0} points): {c.detail}</p>)}</details>}
      {v.review_history.length > 0 && <details><summary>{v.review_history.length} review history entries</summary>{v.review_history.map((h,i)=><p key={i}>{h.reviewed_at ? new Date(h.reviewed_at).toLocaleString() : 'Date unavailable'} · {h.reviewer || 'Reviewer unavailable'} · {h.decision}: {h.comments}</p>)}</details>}
      {v.flagged_checks.length === 0 && v.review_history.length === 0 && <p className="intel-muted">No stored flagged checks or review history for this record.</p>}
    </article>) : <p className="intel-muted">No matching identifiers were found in other stored vendor submissions.</p>}

    <h4>What-if risk simulator</h4>
    <p className="intel-muted">Select unresolved, positive-point checks to simulate as resolved. This does not change the actual score or decision.</p>
    {unresolved.length ? <div className="sim-checks">{unresolved.map(({check,index})=><label key={index}><input type="checkbox" checked={selected.includes(index)} onChange={()=>toggle(index)}/><span>{check.check} · {check.risk_points} points</span></label>)}</div> : <p className="intel-muted">There are no unresolved checks with risk points to simulate.</p>}
    <button className="secondary simulate-btn" disabled={simulating || unresolved.length === 0} onClick={runSimulation}>{simulating ? 'Calculating…' : 'Run simulation'}</button>
    {simulation && <div className="simulation-result"><b>SIMULATED ONLY</b><div><span>Original score<strong>{simulation.original_score}</strong></span><span>Simulated score<strong>{simulation.simulated_score}</strong></span></div><small>{simulation.resolved_checks.length ? `Simulated resolved: ${simulation.resolved_checks.map(x=>x.check).join(', ')}. ` : 'No checks selected. '}{simulation.notice}</small></div>}
  </section>;
}

function DetailPanel({detail}: {detail:Detail}) {
  return (
    <>
      <IntelligencePanel vendorId={detail.id}/>
      <div className="decision">
        <div>
          <small>APPLICATION #{detail.id}</small>
          <h2>{detail.result.decision.toUpperCase()}</h2>
          <p>{detail.result.reason}</p>
        </div>
        <div className="score">
          <b>{detail.result.risk_score}</b>
          <small>RISK POINTS</small>
        </div>
      </div>

      <div className="stageTitle">INDIVIDUAL DOCUMENT ANALYSIS</div>

      <DocumentAnalysis
        documents={detail.payload.document_extractions}
      />

      <div className="stageTitle">EXECUTION TRACE</div>

      {(detail.payload.stages || []).map((s,i)=>(
        <div className="stage" key={i}>
          <CheckCircle2 size={17}/>
          <div>
            <b>{s.name}</b>
            <small>{s.detail}</small>
          </div>
        </div>
      ))}

      <div className="stageTitle">VERIFICATION CHECKS</div>

      {detail.result.checks.map((c,i)=>(
        <div className="check" key={i}>
          <span>{c.check}</span>
          <b className={'check-'+c.status}>{c.status.replace(/_/g, ' ')}</b>
          <small>{c.detail}</small>
        </div>
      ))}

      {detail.result.missing_items.length>0 && (
        <div className="notice">
          <b>Follow-up required</b>
          <p>{detail.result.missing_items.join(' · ')}</p>
        </div>
      )}

      <div className="notice neutral">
        <b>Verification limitations</b>
        <p>{detail.result.limitations.join(' ')}</p>
      </div>
    </>
  );
}
