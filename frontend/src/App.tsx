
import { useEffect, useState, type FormEvent } from 'react';
import {
  ShieldCheck, LayoutDashboard, Building2, FileCheck2,
  UploadCloud, CheckCircle2, Clock3, XCircle, AlertTriangle,
  ArrowRight, Activity, RefreshCw, ClipboardCheck, Eye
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

      const data = await r.json();

      if (!r.ok) {
        throw new Error(data.detail || 'Submission failed');
      }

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
      setError(e instanceof Error ? e.message : 'Submission failed');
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

                <form onSubmit={submit}>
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
                      multiple onChange={e => setFiles(e.target.files)}/>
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

                {selectedReview.checks.map((c,i) => (
                  <div className="check" key={i}>
                    <span>{c.check}</span>
                    <b className={'check-' + c.status}>
                      {c.status.replaceAll('_',' ').toUpperCase()}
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

function DetailPanel({detail}: {detail:Detail}) {
  return (
    <>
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
          <b className={'check-'+c.status}>{c.status.replaceAll('_',' ')}</b>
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
