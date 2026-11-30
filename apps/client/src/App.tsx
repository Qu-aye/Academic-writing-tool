import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { apiRequest } from './api/client';
import { sendContactMessage } from './api/contact';
import { deleteDocument, listDocuments } from './api/documents';
import { BibliographyPanel } from './components/BibliographyPanel';
import { EditorShell } from './components/EditorShell';
import { StyleSelector } from './components/StyleSelector';
import { WorkspacesPanel } from './components/WorkspacesPanel';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DocumentProvider, useDocument } from './context/DocumentContext';
import { useTheme } from './context/ThemeContext';

type Route =
  | '/'
  | '/features'
  | '/about'
  | '/contact'
  | '/dashboard'
  | '/dashboard/editor'
  | '/subscription';

type NavItem = {
  label: string;
  path: Route;
};

type DocumentSummary = {
  _id: string;
  title: string;
  updatedAt: string;
};

const marketingNav: NavItem[] = [
  { label: 'Features', path: '/features' },
  { label: 'About', path: '/about' },
  { label: 'Contact', path: '/contact' },
];

const dashboardNav: NavItem[] = [
  { label: 'Editor', path: '/dashboard/editor' },
  { label: 'Sources', path: '/dashboard' },
  { label: 'Subscription', path: '/subscription' },
];

function normalizePath(pathname: string): Route {
  if (
    pathname === '/' ||
    pathname === '/features' ||
    pathname === '/about' ||
    pathname === '/contact' ||
    pathname === '/dashboard' ||
    pathname === '/dashboard/editor' ||
    pathname === '/subscription'
  ) {
    return pathname;
  }

  return '/';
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
  const { user, loading, signInWithGoogle, signOutUser } = useAuth();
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
        {loading ? (
          <span className="nav-auth-status">Checking session...</span>
        ) : user ? (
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
            <span className="eyebrow">Academic referencing assistant</span>
            <h1>SewornaAI</h1>
            <p>
              A focused workspace for drafting, source discovery, citations, bibliography sync,
              document import, and polished export.
            </p>
            <div className="hero-actions">
              <button
                className="primary-link primary-link--button"
                type="button"
                onClick={() => onNavigate('/dashboard/editor')}
              >
                Start writing
              </button>
              <button
                className="secondary-link"
                type="button"
                onClick={() => onNavigate('/features')}
              >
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
                  <p>
                    Climate adaptation requires locally grounded evidence <mark>(Smith, 2025)</mark>
                  </p>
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
    'Live bibliography in Harvard (Cite Them Right), APA, MLA, and Vancouver styles',
    'Exports to DOCX, DOC, RTF, PDF, HTML, Markdown, and plain text',
    'Dashboard workspace designed for long writing sessions and team projects',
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
        <h1>Built for students and researchers who want accurate referencing.</h1>
        <p>
          SewornaAI brings the writing surface, academic source search, citation insertion,
          bibliography formatting, and document export into one calm workspace.
        </p>
      </main>
    </MarketingShell>
  );
}

function ContactPage({ onNavigate }: { onNavigate: (path: Route) => void }) {
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);

    setSending(true);
    setStatus(null);

    try {
      await sendContactMessage({
        name: String(formData.get('name') ?? ''),
        email: String(formData.get('email') ?? ''),
        message: String(formData.get('message') ?? ''),
      });
      form.reset();
      setStatus({ type: 'success', text: 'Message sent! We will reply soon.' });
    } catch (error) {
      setStatus({
        type: 'error',
        text: error instanceof Error ? error.message : 'Unable to send this message right now.',
      });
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
            <input type="text" name="name" autoComplete="name" required maxLength={120} />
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
          {status && (
            <p className={status.type === 'error' ? 'form-error' : 'form-success'}>
              {status.text}
            </p>
          )}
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
  const {
    bibliography,
    activeWorkspaceId,
    setActiveDocumentId,
    requestNewDraft,
  } = useDocument();
  const { user, getIdToken } = useAuth();
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setDocuments([]);
      return;
    }

    let cancelled = false;
    setLoadingDocuments(true);
    setError(null);

    const load = async () => {
      try {
        const data = (await listDocuments({
          getIdToken,
          workspaceId: activeWorkspaceId ?? undefined,
        })) as { documents?: DocumentSummary[] };

        if (!cancelled) {
          setDocuments(data.documents ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load your documents.');
        }
      } finally {
        if (!cancelled) {
          setLoadingDocuments(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, getIdToken, user]);

  const handleOpenDocument = (docId: string) => {
    setActiveDocumentId(docId);
    onNavigate('/dashboard/editor');
  };

  const handleNewDraft = () => {
    requestNewDraft();
    onNavigate('/dashboard/editor');
  };

  const handleDeleteDocument = async (docId: string) => {
    setError(null);
    try {
      await deleteDocument(docId, { getIdToken });
      setDocuments((prev) => prev.filter((doc) => doc._id !== docId));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete document.');
    }
  };

  const sourceCount = bibliography.length;

  return (
    <section className="dashboard-panel dashboard-panel--compact">
      <span className="eyebrow">Dashboard</span>
      <h1>Source command center</h1>
      <p>
        You have {sourceCount} {sourceCount === 1 ? 'source' : 'sources'} in the current draft.
        Open an existing draft or start a new one.
      </p>

      <div className="document-list">
        <div className="document-list__header">
          <h2>{activeWorkspaceId ? 'Workspace documents' : 'Your documents'}</h2>
          <button type="button" className="ghost-button" onClick={handleNewDraft}>
            + New draft
          </button>
        </div>

        {error && <p className="form-error">{error}</p>}

        {!user ? (
          <p>Sign in with Google to save and manage documents across sessions.</p>
        ) : loadingDocuments ? (
          <p>Loading documents...</p>
        ) : documents.length === 0 ? (
          <p>No documents yet. Start writing to create one.</p>
        ) : (
          <ul>
            {documents.map((doc) => (
              <li key={doc._id} className="document-list__row">
                <button
                  className="document-list__item"
                  type="button"
                  onClick={() => handleOpenDocument(doc._id)}
                >
                  <span>{doc.title || 'Untitled document'}</span>
                  <small>{new Date(doc.updatedAt).toLocaleDateString()}</small>
                </button>
                {confirmDeleteId === doc._id ? (
                  <div className="inline-confirm">
                    <button
                      type="button"
                      className="ghost-button ghost-button--danger"
                      onClick={() => void handleDeleteDocument(doc._id)}
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="ghost-button ghost-button--small"
                    onClick={() => setConfirmDeleteId(doc._id)}
                    aria-label={`Delete ${doc.title || 'Untitled document'}`}
                  >
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <WorkspacesPanel />

      <button
        className="primary-link primary-link--button"
        type="button"
        onClick={() => onNavigate('/dashboard/editor')}
      >
        Open editor
      </button>
    </section>
  );
}

function getNextMonthlyResetLabel(resetAtIso?: string | null): string {
  const baseDate = resetAtIso ? new Date(resetAtIso) : new Date();
  const validDate = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const nextMonth = new Date(validDate.getFullYear(), validDate.getMonth() + 1, 1);
  return nextMonth.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function SearchQuotaDisplay() {
  const { user, profile, loading } = useAuth();

  if (loading) {
    return (
      <div className="sidebar-quota">
        <strong>Loading account...</strong>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="sidebar-quota">
        <strong>10 free searches/mo</strong>
        <small>Sign in to search sources</small>
      </div>
    );
  }

  const tier = profile?.subscriptionTier ?? 'free';
  const used = profile?.searchCount ?? 0;
  const limit = profile?.searchLimit ?? 10;

  if (tier === 'premium' || tier === 'team') {
    return (
      <div className="sidebar-quota sidebar-quota--unlimited">
        <strong>Unlimited searches</strong>
        <small>{tier} plan</small>
      </div>
    );
  }

  return (
    <div className="sidebar-quota">
      <strong>
        {used} / {limit} searches used
      </strong>
      <small>Resets {getNextMonthlyResetLabel(profile?.searchCountResetAt)}</small>
    </div>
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
  const { user, loading, signInWithGoogle, signOutUser } = useAuth();
  const { toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavigate = (path: Route) => {
    setMobileMenuOpen(false);
    onNavigate(path);
  };

  return (
    <div className="dashboard-shell">
      <aside className={mobileMenuOpen ? 'sidebar sidebar--open' : 'sidebar'}>
        <div className="sidebar__top-row">
          <AppLink className="brand-lockup sidebar__brand" path="/" onNavigate={handleNavigate}>
            <span className="brand-mark">A</span>
            <span>SewornaAI</span>
          </AppLink>
          <button
            type="button"
            className="sidebar__menu-toggle"
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-expanded={mobileMenuOpen}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? 'Close' : 'Menu'}
          </button>
        </div>

        <div className="sidebar__collapsible">
          <nav className="sidebar-nav" aria-label="Dashboard navigation">
            {dashboardNav.map((item) => (
              <AppLink
                key={item.path}
                className={
                  currentRoute === item.path ? 'sidebar-link sidebar-link--active' : 'sidebar-link'
                }
                path={item.path}
                onNavigate={handleNavigate}
              >
                <span>{item.label.charAt(0)}</span>
                {item.label}
              </AppLink>
            ))}
          </nav>

          <SearchQuotaDisplay />

          <div className="sidebar__footer">
            <button
              className="sidebar-link theme-toggle--sidebar"
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
            >
              <span>T</span> Theme
            </button>
            {loading ? (
              <span className="sidebar-link">
                <span>...</span>
                Signing in...
              </span>
            ) : user ? (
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
            <AppLink className="sidebar-link" path="/" onNavigate={handleNavigate}>
              <span>H</span>
              Home
            </AppLink>
          </div>
        </div>
      </aside>

      <main className="dashboard-main">{children}</main>
    </div>
  );
}

function SubscriptionPage() {
  const { user, profile, loading: authLoading, getIdToken, refreshProfile, signInWithGoogle } =
    useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      void refreshProfile();
    }
  }, [refreshProfile, user]);

  const handleCheckout = async (tier: 'premium' | 'team') => {
    setLoading(true);
    setError(null);
    try {
      const response = await apiRequest('/api/webhooks/paystack/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier }),
        getIdToken,
      });

      const data = (await response.json().catch(() => null)) as {
        authorizationUrl?: string;
        error?: string;
      } | null;

      if (!response.ok || !data?.authorizationUrl) {
        throw new Error(data?.error ?? `Checkout failed with status ${response.status}`);
      }

      window.location.href = data.authorizationUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start checkout.');
    } finally {
      setLoading(false);
    }
  };

  if (authLoading) {
    return (
      <section className="dashboard-panel">
        <span className="eyebrow">Subscription</span>
        <h1>Loading your plan...</h1>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="dashboard-panel">
        <span className="eyebrow">Subscription</span>
        <h1>Sign in to manage your plan</h1>
        <p>Sign in with your Google account before upgrading your plan.</p>
        <div className="subscription-options">
          <button
            className="primary-link primary-link--button"
            type="button"
            onClick={signInWithGoogle}
          >
            Sign in with Google
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="dashboard-panel">
      <span className="eyebrow">Subscription</span>
      <h1>Choose your plan</h1>
      {profile && (
        <p>
          Current plan: <strong>{profile.subscriptionTier}</strong> ({profile.subscriptionStatus})
        </p>
      )}
      <div className="subscription-options">
        <button
          className="primary-link primary-link--button"
          type="button"
          onClick={() => void handleCheckout('premium')}
          disabled={loading}
        >
          {loading ? 'Starting checkout...' : 'Upgrade to Premium'}
        </button>
        <button
          className="secondary-link"
          type="button"
          onClick={() => void handleCheckout('team')}
          disabled={loading}
        >
          {loading ? 'Starting checkout...' : 'Upgrade to Team'}
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}

function RoutedApp() {
  const { route, navigate } = useRoute();
  const isDashboard =
    route === '/dashboard' || route === '/dashboard/editor' || route === '/subscription';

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

  return <div className={isDashboard ? 'app app--dashboard' : 'app'}>{page}</div>;
}

function ErrorFallback({
  error,
  resetErrorBoundary,
}: {
  error: unknown;
  resetErrorBoundary: () => void;
}) {
  const message = error instanceof Error ? error.message : 'An unexpected error occurred';
  return (
    <div className="error-boundary">
      <h1>Something went wrong</h1>
      <pre>{message}</pre>
      <button
        className="primary-link primary-link--button"
        type="button"
        onClick={resetErrorBoundary}
      >
        Try again
      </button>
    </div>
  );
}

const App = () => {
  return (
    <ErrorBoundary FallbackComponent={ErrorFallback}>
      <AuthProvider>
        <DocumentProvider>
          <RoutedApp />
        </DocumentProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
};

export default App;
