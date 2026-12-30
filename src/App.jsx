import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Cpu,
  LoaderCircle,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import LiveScanner from './components/LiveScanner.jsx';
import ProductManager from './components/ProductManager.jsx';
import ToastRegion from './components/ToastRegion.jsx';
import { getErrorMessage, pluralize } from './lib/format.js';
import { loadVisionModel } from './vision/modelLoader.js';

const NAV_ITEMS = [
  {
    id: 'scanner',
    label: 'Live Scanner',
    description: 'Recognize on camera',
    number: '01',
    icon: ScanLine,
  },
  {
    id: 'products',
    label: 'Manage Products',
    description: 'Train & organize',
    number: '02',
    icon: Boxes,
  },
];

function BrandMark() {
  return (
    <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[15px] bg-lime text-ink shadow-[0_14px_30px_-14px_rgba(208,245,99,0.8)]">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-6 w-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 8.5V6a2 2 0 0 1 2-2h2.5" />
        <path d="M20 8.5V6a2 2 0 0 0-2-2h-2.5" />
        <path d="M4 15.5V18a2 2 0 0 0 2 2h2.5" />
        <path d="M20 15.5V18a2 2 0 0 1-2 2h-2.5" />
        <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
      </svg>
    </div>
  );
}

function modelCopy(modelState) {
  if (modelState.status === 'ready') {
    return {
      dot: 'bg-lime shadow-[0_0_0_4px_rgba(208,245,99,0.14)]',
      title: 'Ready to recognize',
      detail: `MobileNet V2 · ${modelState.backend === 'webgl' ? 'WebGL' : 'CPU'} backend`,
    };
  }
  if (modelState.status === 'error') {
    return {
      dot: 'bg-coral shadow-[0_0_0_4px_rgba(255,116,85,0.14)]',
      title: 'Needs attention',
      detail: 'The vision model could not start. Retry from the scanner.',
    };
  }
  return {
    dot: 'animate-pulse bg-amber shadow-[0_0_0_4px_rgba(245,183,59,0.14)]',
    title: 'Warming up',
    detail: 'Loading MobileNet V2 on this device…',
  };
}

function Sidebar({ activeView, onNavigate, modelState, stats, statsLoading }) {
  const copy = modelCopy(modelState);

  return (
    <aside className="surface-sidebar relative flex w-[252px] shrink-0 flex-col overflow-hidden px-5 pb-5 pt-6 text-paper max-[1160px]:w-[232px]">
      <div
        aria-hidden="true"
        className="dot-grid-light pointer-events-none absolute inset-x-0 top-0 h-44 opacity-25 [mask-image:linear-gradient(to_bottom,black,transparent)]"
      />

      <div className="relative flex items-center gap-3 px-1.5">
        <BrandMark />
        <div className="min-w-0">
          <p className="font-display text-[19px] font-semibold leading-none tracking-[-0.035em] text-paper">
            ProductVision
          </p>
          <p className="mt-1.5 font-mono text-[9px] font-medium uppercase tracking-[0.22em] text-paper/40">
            Offline point of sale
          </p>
        </div>
      </div>

      <nav aria-label="Primary" className="relative mt-10">
        <p className="px-3 font-mono text-[9.5px] font-medium uppercase tracking-[0.2em] text-paper/35">
          Workspace
        </p>
        <div className="mt-3 flex flex-col gap-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const selected = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={selected ? 'page' : undefined}
                className={`group flex w-full items-center gap-3 rounded-[20px] px-3 py-3 text-left transition duration-200 ${
                  selected
                    ? 'bg-lime text-ink shadow-[0_20px_38px_-22px_rgba(208,245,99,0.85)]'
                    : 'text-paper/70 hover:bg-white/[0.06] hover:text-paper'
                }`}
              >
                <span
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] transition ${
                    selected
                      ? 'bg-ink/10 text-ink'
                      : 'bg-white/[0.06] text-paper/55 group-hover:text-paper'
                  }`}
                >
                  <Icon aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-semibold leading-tight">{item.label}</span>
                  <span
                    className={`mt-1 block text-[11px] leading-none ${
                      selected ? 'text-ink/55' : 'text-paper/35'
                    }`}
                  >
                    {item.description}
                  </span>
                </span>
                <span
                  className={`font-mono text-[9.5px] ${
                    selected ? 'text-ink/45' : 'text-paper/25'
                  }`}
                >
                  {item.number}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <div className="relative mt-8 rounded-[14px] border border-white/[0.08] bg-white/[0.035] px-4 py-3.5">
        <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-paper/35">How it works</p>
        <p className="mt-2 text-[12px] leading-relaxed text-paper/55">
          Train each product with a few angles. Hold it up to the camera and the match appears in under a second.
        </p>
      </div>

      <div className="relative mt-auto pt-6">
        <div className="rounded-[24px] border border-white/10 bg-white/[0.045] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[9.5px] font-medium uppercase tracking-[0.18em] text-paper/40">
              Vision engine
            </span>
            <Cpu aria-hidden="true" className="h-4 w-4 text-paper/35" />
          </div>

          <div className="mt-3 flex items-start gap-2.5">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${copy.dot}`} />
            <div className="min-w-0">
              <p className="font-display text-[17px] font-medium leading-tight tracking-[-0.02em] text-paper">
                {copy.title}
              </p>
              <p className="mt-1 text-[11.5px] leading-snug text-paper/45">{copy.detail}</p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3.5">
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-paper/35">Products</p>
              <p className="mt-1 font-display text-[17px] font-medium leading-none text-paper">
                {statsLoading ? '—' : stats.products}
              </p>
            </div>
            <div>
              <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-paper/35">Angles</p>
              <p className="mt-1 font-display text-[17px] font-medium leading-none text-paper">
                {statsLoading ? '—' : stats.angles}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between px-1 text-[11px] text-paper/35">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
            100% offline &amp; local
          </span>
          <span className="font-mono text-[9px] tracking-[0.16em]">v1.0</span>
        </div>
      </div>
    </aside>
  );
}

function CatalogUnavailable({ message, onRetry, retrying }) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="max-w-2xl">
        <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.2em] text-ink-soft">
          Local catalog
        </p>
        <h1 className="mt-2.5 font-display text-[38px] font-semibold leading-[1.02] tracking-[-0.045em] text-ink sm:text-[46px]">
          The catalog couldn&apos;t open.
        </h1>
        <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-ink-soft">
          ProductVision keeps everything on this computer. We couldn&apos;t reach your local catalog, so nothing was changed.
        </p>
      </header>

      <div className="mt-8 flex max-w-2xl flex-col items-start gap-5 rounded-[28px] border border-ink/10 bg-paper-light p-6 shadow-card sm:flex-row sm:p-7">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-coral-soft text-[#b43d25]">
          <AlertTriangle aria-hidden="true" className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[21px] font-semibold tracking-[-0.02em] text-ink">
            Could not read local products
          </h2>
          <p role="alert" className="mt-1.5 break-words text-sm leading-relaxed text-ink-soft">
            {message}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              disabled={retrying}
              className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-paper transition hover:bg-forest-soft disabled:opacity-60"
            >
              {retrying ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
              )}
              {retrying ? 'Trying again…' : 'Try again'}
            </button>
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <WifiOff aria-hidden="true" className="h-3.5 w-3.5" />
              No internet connection is needed.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [activeView, setActiveView] = useState('scanner');
  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [modelState, setModelState] = useState({ status: 'loading', backend: null, message: null });
  const [modelAttempt, setModelAttempt] = useState(0);
  const [toast, setToast] = useState(null);
  const [autoOpenCreate, setAutoOpenCreate] = useState(false);

  const toastTimerRef = useRef(null);

  const refreshProducts = useCallback(async ({ initial = false } = {}) => {
    if (initial) {
      setProductsLoading(true);
    }

    try {
      if (!window.api?.getAllProducts) {
        throw new Error(
          'The desktop bridge is unavailable. Open ProductVision POS through the desktop app (npm run dev) instead of a browser tab.',
        );
      }
      const data = await window.api.getAllProducts();
      const nextProducts = Array.isArray(data) ? data : [];
      setProducts(nextProducts);
      setLoadError(null);
      return nextProducts;
    } catch (error) {
      const message = getErrorMessage(error, 'The catalog could not be loaded. Please try again.');
      setLoadError(message);
      return null;
    } finally {
      if (initial) {
        setProductsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshProducts({ initial: true });
  }, [refreshProducts]);

  useEffect(() => {
    let active = true;
    setModelState({ status: 'loading', backend: null, message: null });

    loadVisionModel()
      .then(({ backend }) => {
        if (active) {
          setModelState({ status: 'ready', backend, message: null });
        }
      })
      .catch((error) => {
        console.error('[vision] Model load failed:', error);
        if (active) {
          setModelState({
            status: 'error',
            backend: null,
            message: getErrorMessage(error, 'The on-device vision engine could not be loaded.'),
          });
        }
      });

    return () => {
      active = false;
    };
  }, [modelAttempt]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const notify = useCallback(
    ({ tone = 'success', title, message = '' }) => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setToast({ id, tone, title, message });
      toastTimerRef.current = setTimeout(
        () => {
          setToast((current) => (current?.id === id ? null : current));
          toastTimerRef.current = null;
        },
        tone === 'error' ? 6500 : 4600,
      );
    },
    [],
  );

  const retryModel = useCallback(() => {
    setModelAttempt((attempt) => attempt + 1);
  }, []);

  const stats = useMemo(() => {
    let angles = 0;
    let scannable = 0;
    for (const product of products) {
      const count = Array.isArray(product.embeddings) ? product.embeddings.length : 0;
      angles += count;
      if (count > 0) {
        scannable += 1;
      }
    }
    return { products: products.length, angles, scannable };
  }, [products]);

  const handleNavigate = useCallback((view) => {
    setActiveView(view);
    if (view !== 'products') {
      setAutoOpenCreate(false);
    }
  }, []);

  const handleOpenCatalog = useCallback((openCreate = false) => {
    setAutoOpenCreate(Boolean(openCreate));
    setActiveView('products');
  }, []);

  const handleCreateHandled = useCallback(() => {
    setAutoOpenCreate(false);
  }, []);

  const showCatalogError = Boolean(loadError) && products.length === 0 && !productsLoading;
  const sidebarStatsLoading = productsLoading && products.length === 0;

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-paper font-sans text-ink">
      <Sidebar
        activeView={activeView}
        onNavigate={handleNavigate}
        modelState={modelState}
        stats={stats}
        statsLoading={sidebarStatsLoading}
      />

      <main className="surface-canvas relative min-w-0 flex-1 overflow-y-auto">
        <div className="relative mx-auto flex min-h-full w-full max-w-[1480px] flex-col px-6 py-7 sm:px-8 lg:px-10 lg:py-9">
          {showCatalogError ? (
            <CatalogUnavailable
              message={loadError}
              onRetry={() => refreshProducts({ initial: true })}
              retrying={productsLoading}
            />
          ) : activeView === 'scanner' ? (
            <LiveScanner
              products={products}
              productsLoading={productsLoading}
              modelState={modelState}
              onRetryModel={retryModel}
              onProductsChanged={refreshProducts}
              onOpenCatalog={handleOpenCatalog}
              notify={notify}
            />
          ) : (
            <ProductManager
              products={products}
              loading={productsLoading}
              modelState={modelState}
              onRetryModel={retryModel}
              onProductsChanged={refreshProducts}
              notify={notify}
              autoOpenCreate={autoOpenCreate}
              onAutoOpenCreateHandled={handleCreateHandled}
            />
          )}

          {!showCatalogError && stats.products > 0 && (
            <p className="mt-8 hidden items-center gap-2 px-1 font-mono text-[9.5px] uppercase tracking-[0.16em] text-ink-muted/70 lg:flex">
              <span className="h-1 w-1 rounded-full bg-ink/20" />
              {pluralize(stats.products, 'product')} · {pluralize(stats.angles, 'trained angle')} ·{' '}
              {stats.scannable === stats.products
                ? 'all scannable'
                : `${stats.products - stats.scannable} waiting for photos`}
            </p>
          )}
        </div>
      </main>

      <ToastRegion toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
