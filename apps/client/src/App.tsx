import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { EditorShell } from './components/EditorShell';
import { StyleSelector } from './components/StyleSelector';
import { BibliographyPanel } from './components/BibliographyPanel';
import { WorkspacesPanel } from './components/WorkspacesPanel';
import { PdfLibrary } from './components/PdfLibrary';
import { sendContactMessage } from './api/contact';
import { apiRequest } from './api/client';
import { deleteDocument, listDocuments } from './api/documents';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DocumentProvider, useDocument } from './context/DocumentContext';
import { useTheme } from './context/ThemeContext';
import { ErrorBoundary } from 'react-error-boundary';

type Route =
  | '/'
  | '/features'
  | '/about'
  | '/contact'
  | '/dashboard'
  | '/dashboard/editor'
  | '/dashboard/library'
  | '/subscription';

type NavItem = {
  label: string;
  path: Route;
};

type DocumentSummary = {
  _id: string;
  title?: string;
  updatedAt?: string;
};

const FREE_SEARCH_LIMIT = 10;

const marketingNav: NavItem[] = [
  { label: 'Features', path: '/features' },
  { label: 'About', path: '/about' },
  { label: 'Contact', path: '/contact' },
];

const dashboardNav: NavItem[] = [
  { label: 'Editor', path: '/dashboard/editor' },
  { label: 'Sources', path: '/dashboard' },
  { label: 'Library', path: '/dashboard/library' },
  { label: 'Subscription', path: '/subscription' },
];

const APP_ROUTE_SET = new Set<string>([
  '/',
  '/features',
  '/about',
  '/contact',
  '/dashboard',
  '/dashboard/editor',
  '/dashboard/library',
  '/subscription',
]);

function isRoute(value: string): value is Route {
  return APP_ROUTE_SET.has(value);
}

function normalizePath(pathname: string): Route {
  return isRoute(pathname) ? pathname : '/';
}

// Static hosts without a rewrite rule answer deep links with 404.html, which
// forwards the path here as ?__route=. Put the original URL back before the
// first render so a refresh opens the same page.
function restoreFallbackRoute(): void {
  const current = new URL(window.location.href);
  const fallback = current.searchParams.get('__route');

  if (fallback === null) {
    return;
  }

  current.searchParams.delete('__route');
  let target = current.pathname + current.search + current.hash;

  // Only accept a same-origin path to a known app route. Reject protocol-
  // relative (//) and malformed values so a bad link cannot crash the app.
  if (fallback.startsWith('/') && !fallback.startsWith('//')) {
    try {
      const candidate = new URL(fallback, window.location.origin);

      if (candidate.origin === window.location.origin && isRoute(candidate.pathname)) {
        target = candidate.pathname + candidate.search + candidate.hash;
      }
    } catch {
      // Ignore a malformed fallback and keep the cleaned URL.
    }
  }

  window.history.replaceState({}, '', target);
}

if (typeof window !== 'undefined') {
  restoreFallbackRoute();
}

function useRoute() {
  const [route, setRoute] = useState<Route>(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const handlePopState = () => setRoute(normalizePath(window.location.pathname));
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((path: Route) => {
    window.history.pushState({}, '', path);
    setRoute(path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return { route, navigate };
}

function AppLink({
  children,
  className,
  path,
  onNavigate,
}: {
  children: ReactNode;
  className?: string;
  path: Route;
  onNavigate: (path: Route) => void;
}) {
  return (
    <a
      className={className}
      href={path}
      onClick={(event) => {
        event.preventDefault();
        onNavigate(path);
      }}
    >
      {children}
    </a>
  );
}

function MarketingShell({
  children,
  currentRoute,
  onNavigate,
}: {
  children: ReactNode;
  currentRoute: Route;
  onNavigate: (path: Route) => void;
}) {
  const { user, signInWithGoogle, signOutUser } = useAuth();
  const { toggleTheme } = useTheme();
  return (
    <div className="site-shell">
      <header className="site-header">
        <AppLink className="brand-lockup" path="/" onNavigate={onNavigate}>
          <span className="brand-mark">A</span>
          <span>SewornaAI</span>
        </AppLink>

        <nav className="site-nav" aria-label="Primary navigation">
          {marketingNav.map((item) => (
            <AppLink
              key={item.path}
              className={currentRoute === item.path ? 'nav-link nav-link--active' : 'nav-link'}
              path={item.path}
              onNavigate={onNavigate}
            >
              {item.label}
            </AppLink>
          ))}
        </nav>
        <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label="Toggle dark mode">
          <span className="theme-toggle__icon"></span>
        </button>
        {user ? (
          <button className="primary-link primary-link--button" type="button" onClick={signOutUser}>
            Sign out
          </button>
        ) : (
          <button className="primary-link primary-link--button" type="button" onClick={signInWithGoogle}>
            Sign in
          </button>
        )}
      </header>

      {children}
    </div>
  );
}

function LandingPage({ onNavigate }: { onNavigate: (path: Route) => void }) {
  return (
    <MarketingShell currentRoute="/" onNavigate={onNavigate}>
      <main>
        <section className="landing-hero">
          <div className="landing-hero__copy">
            <span className="eyebrow">Research writing SaaS</span>
            <h1>SewornaAI</h1>
            <p>
              A focused workspace for drafting, source discovery, citations, bibliography sync,
              document import, and polished export.
            </p>
            <div className="hero-actions">
              <button className="primary-link primary-link--button" type="button" onClick={() => onNavigate('/dashboard/editor')}>
                Start writing
              </button>
              <button className="secondary-link" type="button" onClick={() => onNavigate('/features')}>
                View features
              </button>
            </div>
          </div>

          <div className="product-visual" aria-label="SewornaAI dashboard preview">
            <div className="product-visual__bar">
              <span></span>
              <span></span>
              <span></span>
            </div>
            <div className="product-visual__body">
              <aside>
                <strong>Draft</strong>
                <span>Sources</span>
                <span>Exports</span>
              </aside>
              <section>
                <div className="visual-line visual-line--wide"></div>
                <div className="visual-line"></div>
                <div className="visual-editor">
                  <p>Climate adaptation requires locally grounded evidence <mark>(Smith, 2025)</mark></p>
                  <p>Imported formatting, citations, and bibliography output stay together.</p>
                </div>
              </section>
            </div>
          </div>
        </section>

        <section className="metric-band" aria-label="Product capabilities">
          <div>
            <strong>8</strong>
            <span>Ranked academic results</span>
          </div>
          <div>
            <strong>4</strong>
            <span>Citation styles</span>
          </div>
          <div>
            <strong>7</strong>
            <span>Export formats</span>
          </div>
        </section>
      </main>
    </MarketingShell>
  );
}

function FeaturesPage({ onNavigate }: { onNavigate: (path: Route) => void }) {
  const features = [
    'Rich document import with formatting-aware DOCX handling',
    'Academic search across Semantic Scholar, Crossref, PubMed, and OpenAlex',
    'Inline citation tokens that refresh when the citation style changes',
    'Live bibliography in Harvard, APA, MLA, and Vancouver styles',
    'Exports to DOCX, DOC, RTF, PDF, HTML, Markdown, and plain text',
    'Dashboard workspace designed for long writing sessions',
  ];

  return (
    <MarketingShell currentRoute="/features" onNavigate={onNavigate}>
      <main className="content-page">
        <span className="eyebrow">Features</span>
        <h1>Everything needed to move from draft to cited document.</h1>
        <div className="feature-grid">
          {features.map((feature) => (
            <article className="feature-card" key={feature}>
              <span className="feature-card__icon">+</span>
              <p>{feature}</p>
            </article>
          ))}
        </div>
      </main>
    </MarketingShell>
  );
}

function AboutPage({ onNavigate }: { onNavigate: (path: Route) => void }) {
  return (
    <MarketingShell currentRoute="/about" onNavigate={onNavigate}>
      <main className="content-page content-page--narrow">
        <span className="eyebrow">About</span>
        <h1>Built for researchers who want fewer context switches.</h1>
        <p>
          SewornaAI brings the writing surface, source search, citation insertion, bibliography
          management, and document export into one quiet workspace. The app keeps the existing
          research assistant core intact while giving it a SaaS-ready product structure.
        </p>
      </main>
    </MarketingShell>
  );
}

function ContactPage({ onNavigate }: { onNavigate: (path: Route) => void }) {
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);

    setSending(true);
    setFailed(false);

    try {
      await sendContactMessage({
        name: String(formData.get('name') ?? ''),
        email: String(formData.get('email') ?? ''),
        message: String(formData.get('message') ?? ''),
      });
      form.reset();
      setStatus('Message sent.');
    } catch {
      setFailed(true);
      setStatus('Unable to send this message right now.');
    } finally {
      setSending(false);
    }
  };

  return (
    <MarketingShell currentRoute="/contact" onNavigate={onNavigate}>
      <main className="content-page content-page--narrow">
        <span className="eyebrow">Contact</span>
        <h1>Talk to us about academic writing workflows.</h1>
        <form className="contact-form" onSubmit={handleSubmit}>
          <label>
            Name
            <input type="text" name="name" autoComplete="name" required minLength={1} maxLength={120} />
          </label>
          <label>
            Email
            <input type="email" name="email" autoComplete="email" required maxLength={254} />
          </label>
          <label>
            Message
            <textarea name="message" rows={5} required minLength={10} maxLength={5000} />
          </label>
          <button className="primary-link primary-link--button" type="submit" disabled={sending}>
            {sending ? 'Sending...' : 'Send message'}
          </button>
          {status && <p className={failed ? 'form-error' : undefined}>{status}</p>}
        </form>
      </main>
    </MarketingShell>
  );
}

function EditorWorkspace() {
  const { style, setStyle } = useDocument();

  return (
    <section className="dashboard-panel">
      <div className="dashboard-panel__header">
        <div>
          <span className="eyebrow">Editor</span>
          <h1>Writing workspace</h1>
          <p>Select text to search sources and insert citations without leaving the draft.</p>
        </div>
        <StyleSelector value={style} onChange={setStyle} />
      </div>

      <div className="workspace-grid">
        <EditorShell />
        <BibliographyPanel />
      </div>
    </section>
  );
}

function SourcesOverview({ onNavigate }: { onNavigate: (path: Route) => void }) {
  const { bibliography, openDocument } = useDocument();
  const { user, getIdToken } = useAuth();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoadingDocuments(true);
    setError(null);

    try {
      const result = (await listDocuments({ getIdToken })) as { documents?: DocumentSummary[] };
      setDocuments(result.documents ?? []);
    } catch {
      setError('Unable to load your documents right now.');
      setDocuments([]);
    } finally {
      setLoadingDocuments(false);
    }
  }, [getIdToken]);

  useEffect(() => {
    if (!user) {
      setDocuments([]);
      return;
    }

    void loadDocuments();
  }, [loadDocuments, user]);

  const handleOpen = (documentId: string) => {
    openDocument(documentId);
    onNavigate('/dashboard/editor');
  };

  const handleDelete = async (document: DocumentSummary) => {
    const title = document.title || 'Untitled document';

    if (!window.confirm(`Delete “${title}”? This cannot be undone.`)) {
      return;
    }

    setDeletingId(document._id);

    try {
      await deleteDocument(document._id, { getIdToken });
      setDocuments((current) => current.filter((entry) => entry._id !== document._id));
    } catch {
      setError('Unable to delete that document right now.');
    } finally {
      setDeletingId(null);
    }
  };

  const sourceCount = bibliography.length;

  return (
    <section className="dashboard-panel dashboard-panel--compact">
      <span className="eyebrow">Dashboard</span>
      <h1>Source command center</h1>
      <p>
        You have {sourceCount} {sourceCount === 1 ? 'source' : 'sources'} in the current draft. Open
        the editor to search, cite, import documents, and export the final file.
      </p>

      <div className="document-list">
        <h2>Your documents</h2>
        {error && <p className="form-error">{error}</p>}
        {loadingDocuments ? (
          <p>Loading documents...</p>
        ) : documents.length === 0 ? (
          <p>No documents yet. Start writing to create one.</p>
        ) : (
          <ul>
            {documents.map((document) => (
              <li key={document._id}>
                <button
                  className="document-list__item"
                  type="button"
                  onClick={() => handleOpen(document._id)}
                >
                  <span>{document.title || 'Untitled document'}</span>
                  <small>
                    {document.updatedAt
                      ? new Date(document.updatedAt).toLocaleDateString()
                      : 'No date'}
                  </small>
                </button>
                <button
                  className="document-list__delete"
                  type="button"
                  disabled={deletingId === document._id}
                  onClick={() => void handleDelete(document)}
                  aria-label={`Delete ${document.title || 'Untitled document'}`}
                >
                  {deletingId === document._id ? '...' : 'Delete'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <WorkspacesPanel />

      <button className="primary-link primary-link--button" type="button" onClick={() => onNavigate('/dashboard/editor')}>
        Open editor
      </button>
    </section>
  );
}

function DashboardShell({
  children,
  currentRoute,
  onNavigate,
}: {
  children: ReactNode;
  currentRoute: Route;
  onNavigate: (path: Route) => void;
}) {
  const { user, signInWithGoogle, signOutUser } = useAuth();
  const { toggleTheme } = useTheme();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const navigate = useCallback(
    (path: Route) => {
      setSidebarOpen(false);
      onNavigate(path);
    },
    [onNavigate],
  );

  return (
    <div className="dashboard-shell">
      <button
        className="sidebar-toggle"
        type="button"
        aria-expanded={sidebarOpen}
        onClick={() => setSidebarOpen((open) => !open)}
      >
        {sidebarOpen ? 'Close menu' : 'Menu'}
      </button>

      <aside className={sidebarOpen ? 'sidebar sidebar--open' : 'sidebar'}>
        <AppLink className="brand-lockup sidebar__brand" path="/" onNavigate={navigate}>
          <span className="brand-mark">A</span>
          <span>SewornaAI</span>
        </AppLink>

        <nav className="sidebar-nav" aria-label="Dashboard navigation">
          {dashboardNav.map((item) => (
            <AppLink
              key={item.path}
              className={currentRoute === item.path ? 'sidebar-link sidebar-link--active' : 'sidebar-link'}
              path={item.path}
              onNavigate={navigate}
            >
              <span>{item.label.charAt(0)}</span>
              {item.label}
            </AppLink>
          ))}
        </nav>
        <SearchQuotaDisplay />
        <div className="sidebar__footer">
          <button className="sidebar-link theme-toggle--sidebar" type="button" onClick={toggleTheme} aria-label="Toggle dark mode">
            <span>T</span> Theme
          </button>
          {user ? (
            <button className="sidebar-link" type="button" onClick={signOutUser}>
              <span>S</span>
              Sign out
            </button>
          ) : (
            <button className="sidebar-link" type="button" onClick={signInWithGoogle}>
              <span>G</span>
              Sign in
            </button>
          )}
          <AppLink className="sidebar-link" path="/" onNavigate={navigate}>
            <span>H</span>
            Home
          </AppLink>
        </div>
      </aside>

      <main className="dashboard-main">{children}</main>
    </div>
  );
}

function RoutedApp() {
  const { route, navigate } = useRoute();
  const { authError, dismissAuthError } = useAuth();
  const isDashboard =
    route === '/dashboard' ||
    route === '/dashboard/editor' ||
    route === '/dashboard/library' ||
    route === '/subscription';
  const page = useMemo(() => {
    switch (route) {
      case '/features':
        return <FeaturesPage onNavigate={navigate} />;
      case '/about':
        return <AboutPage onNavigate={navigate} />;
      case '/contact':
        return <ContactPage onNavigate={navigate} />;
      case '/dashboard':
        return (
          <DashboardShell currentRoute={route} onNavigate={navigate}>
            <SourcesOverview onNavigate={navigate} />
          </DashboardShell>
        );
      case '/dashboard/editor':
        return (
          <DashboardShell currentRoute={route} onNavigate={navigate}>
            <EditorWorkspace />
          </DashboardShell>
        );
      case '/dashboard/library':
        return (
          <DashboardShell currentRoute={route} onNavigate={navigate}>
            <PdfLibrary />
          </DashboardShell>
        );
      case '/subscription':
        return (
          <DashboardShell currentRoute={route} onNavigate={navigate}>
            <SubscriptionPage />
          </DashboardShell>
        );
      case '/':
      default:
        return <LandingPage onNavigate={navigate} />;
    }
  }, [navigate, route]);

  return (
    <div className={isDashboard ? 'app app--dashboard' : 'app'}>
      {authError && (
        <div className="auth-error-bar" role="alert">
          <span>{authError}</span>
          <button type="button" className="ghost-button" onClick={dismissAuthError}>
            Dismiss
          </button>
        </div>
      )}
      {page}
    </div>
  );
}

function SubscriptionPage() {
  const { user, profile, loading, signInWithGoogle, getIdToken, refreshProfile } = useAuth();
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      void refreshProfile();
    }
  }, [refreshProfile, user]);

  const handleRefresh = async () => {
    setRefreshing(true);

    try {
      await refreshProfile();
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckout = async (tier: 'premium' | 'team') => {
    setStarting(true);
    setError(null);

    try {
      const response = await apiRequest('/api/webhooks/paystack/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier }),
        getIdToken,
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Checkout failed with status ${response.status}`);
      }

      const { authorizationUrl } = (await response.json()) as { authorizationUrl?: string };

      if (!authorizationUrl) {
        throw new Error('Checkout did not return a payment link.');
      }

      window.location.href = authorizationUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setStarting(false);
    }
  };

  if (loading) {
    return (
      <section className="dashboard-panel dashboard-panel--compact">
        <span className="eyebrow">Subscription</span>
        <h1>Checking your account...</h1>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="dashboard-panel dashboard-panel--compact">
        <span className="eyebrow">Subscription</span>
        <h1>Sign in to manage your plan</h1>
        <button className="primary-link primary-link--button" type="button" onClick={signInWithGoogle}>
          Sign in with Google
        </button>
      </section>
    );
  }

  return (
    <section className="dashboard-panel dashboard-panel--compact">
      <span className="eyebrow">Subscription</span>
      <h1>Choose your plan</h1>
      {profile && (
        <p>
          Current plan: <strong>{profile.subscriptionTier}</strong> ({profile.subscriptionStatus})
        </p>
      )}
      <button
        className="ghost-button"
        type="button"
        onClick={() => void handleRefresh()}
        disabled={refreshing}
      >
        {refreshing ? 'Checking...' : 'Check plan again'}
      </button>
      <p>After payment, Paystack returns you here. A new plan can take a moment to show.</p>
      <div className="subscription-options">
        <button
          className="primary-link primary-link--button"
          type="button"
          onClick={() => void handleCheckout('premium')}
          disabled={starting}
        >
          {starting ? 'Starting...' : 'Upgrade to Premium'}
        </button>
        <button
          className="primary-link primary-link--button"
          type="button"
          onClick={() => void handleCheckout('team')}
          disabled={starting}
        >
          {starting ? 'Starting...' : 'Upgrade to Team'}
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

function SearchQuotaDisplay() {
  const { profile, loading } = useAuth();
  const tier = profile?.subscriptionTier ?? 'free';

  if (loading) {
    return (
      <div className="sidebar-quota">
        <strong>Loading quota...</strong>
      </div>
    );
  }

  if (tier === 'premium' || tier === 'team') {
    return (
      <div className="sidebar-quota sidebar-quota--unlimited">
        <strong>Unlimited searches</strong>
        <small>{tier} plan</small>
      </div>
    );
  }

  const used = Math.min(profile?.searchCount ?? 0, FREE_SEARCH_LIMIT);
  const now = new Date();
  const nextReset = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  return (
    <div className="sidebar-quota">
      <strong>
        {used} / {FREE_SEARCH_LIMIT} searches used
      </strong>
      <small>Resets {nextReset.toLocaleDateString()}</small>
    </div>
  );
}

function ErrorFallback({ error, resetErrorBoundary }: { error: unknown; resetErrorBoundary: () => void }) {
  const message = error instanceof Error ? error.message : 'An unexpected error occurred';
  return (
    <div className="error-boundary">
      <h1>Something went wrong</h1>
      <pre>{message}</pre>
      <button className="primary-link primary-link--button" type="button" onClick={resetErrorBoundary}>
        Try again
      </button>
    </div>
  );
}

const App = () => (
  <ErrorBoundary FallbackComponent={ErrorFallback}>
    <AuthProvider>
      <DocumentProvider>
        <RoutedApp />
      </DocumentProvider>
    </AuthProvider>
  </ErrorBoundary>
);

export default App;
