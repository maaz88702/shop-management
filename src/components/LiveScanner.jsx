import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Barcode,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  ImagePlus,
  Layers,
  LoaderCircle,
  PackagePlus,
  Pause,
  Play,
  RefreshCw,
  ScanLine,
  ScanEye,
  SlidersHorizontal,
  Sparkles,
  Video,
} from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import {
  DEFAULT_THRESHOLD,
  MAX_PRODUCT_PHOTOS,
  MAX_THRESHOLD,
  MIN_THRESHOLD,
  MISSED_FRAMES_TO_CLEAR,
  REQUIRED_STABLE_FRAMES,
  SCAN_INTERVAL_MS,
} from '../lib/constants.js';
import { formatPercent, formatPriceParts, getErrorMessage, pluralize } from '../lib/format.js';
import { canvasToJpegDataUrl, drawVideoFrame } from '../lib/images.js';
import { decodeBarcodeFromCanvas } from '../vision/barcode.js';
import { extractEmbedding } from '../vision/embeddings.js';
import { findBestMatch, MatchStabilizer } from '../vision/matcher.js';
import ProductImage from './ProductImage.jsx';

const GUIDE_STEPS = [
  {
    number: '01',
    title: 'Frame the item',
    detail: 'Fill about a third of the viewfinder with the product.',
  },
  {
    number: '02',
    title: 'Hold it steady',
    detail: 'Two matching frames lock the result on screen.',
  },
  {
    number: '03',
    title: 'Teach new sides',
    detail: 'Save the current frame as another angle when needed.',
  },
];

function findProductByBarcode(products, code) {
  const normalized = String(code || '').trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return (
    products.find((product) => {
      const sku = typeof product.sku === 'string' ? product.sku.trim().toLowerCase() : '';
      return sku.length > 0 && sku === normalized;
    }) || null
  );
}

function ResultState({
  icon: Icon,
  iconClassName = 'bg-paper text-ink-soft',
  title,
  description,
  children,
}) {
  return (
    <div className="flex flex-1 flex-col justify-center py-3">
      <span className={`flex h-14 w-14 items-center justify-center rounded-[20px] ${iconClassName}`}>
        <Icon aria-hidden="true" className="h-6 w-6" strokeWidth={1.9} />
      </span>
      <h3 className="mt-5 font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-ink">
        {title}
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">{description}</p>
      {children && <div className="mt-5">{children}</div>}
    </div>
  );
}

function SolidButton({ children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[13px] font-semibold text-paper transition hover:bg-forest-soft disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export default function LiveScanner({
  products,
  productsLoading,
  modelState,
  onRetryModel,
  onProductsChanged,
  onOpenCatalog,
  notify,
}) {
  const {
    videoRef,
    bindVideo,
    status: cameraStatus,
    error: cameraError,
    devices,
    activeDeviceId,
    start: startCamera,
    refreshDevices,
  } = useCamera({ autoStart: true });

  const [threshold, setThreshold] = useState(DEFAULT_THRESHOLD);
  const [paused, setPaused] = useState(false);
  const [barcodeEnabled, setBarcodeEnabled] = useState(true);
  const [activeMatch, setActiveMatch] = useState(null);
  const [scanPhase, setScanPhase] = useState('idle');
  const [pendingCount, setPendingCount] = useState(0);
  const [scanIssue, setScanIssue] = useState(null);
  const [addingAngle, setAddingAngle] = useState(false);
  const [angleFeedback, setAngleFeedback] = useState(null);

  const captureCanvasRef = useRef(null);
  const stabilizerRef = useRef(null);
  const epochRef = useRef(0);
  const addingRef = useRef(false);
  const mountedRef = useRef(true);

  if (!stabilizerRef.current) {
    stabilizerRef.current = new MatchStabilizer({
      requiredMatches: REQUIRED_STABLE_FRAMES,
      clearAfterMisses: MISSED_FRAMES_TO_CLEAR,
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const cameraActive = cameraStatus === 'active';
  const cameraRequesting = cameraStatus === 'requesting';
  const modelReady = modelState.status === 'ready';

  const hasTrainableProducts = useMemo(
    () =>
      products.some(
        (product) => Array.isArray(product.embeddings) && product.embeddings.length > 0,
      ),
    [products],
  );
  const hasSkuProducts = useMemo(
    () =>
      products.some(
        (product) => typeof product.sku === 'string' && product.sku.trim().length > 0,
      ),
    [products],
  );

  const activeProductId = activeMatch?.product?.id ?? null;
  const activeProduct = activeMatch?.product ?? null;
  const activeAngleCount = Array.isArray(activeProduct?.embeddings)
    ? activeProduct.embeddings.length
    : 0;
  const activeAtPhotoLimit = activeAngleCount >= MAX_PRODUCT_PHOTOS;

  const canScan =
    cameraActive &&
    !paused &&
    products.length > 0 &&
    (hasTrainableProducts || (barcodeEnabled && hasSkuProducts)) &&
    (modelReady || (barcodeEnabled && hasSkuProducts));

  useEffect(() => {
    if (cameraStatus !== 'active') {
      epochRef.current += 1;
      stabilizerRef.current.reset();
      setActiveMatch(null);
      setScanPhase('idle');
      setPendingCount(0);
      setScanIssue(null);
      setAngleFeedback(null);
      setPaused(false);
      setAddingAngle(false);
      addingRef.current = false;
    }
  }, [cameraStatus]);

  useEffect(() => {
    if (modelState.status !== 'ready') {
      epochRef.current += 1;
      stabilizerRef.current.reset();
      setActiveMatch(null);
      setPendingCount(0);
      setScanIssue(null);
      setAngleFeedback(null);
      setAddingAngle(false);
      addingRef.current = false;
      setScanPhase((current) => (current === 'paused' ? 'paused' : 'idle'));
    }
  }, [modelState.status]);

  useEffect(() => {
    setActiveMatch((current) => {
      if (!current) {
        return current;
      }
      const latest = products.find((product) => product.id === current.product.id);
      if (!latest) {
        return null;
      }
      const embeddings = Array.isArray(latest.embeddings) ? latest.embeddings : [];
      if (embeddings.length === 0) {
        return null;
      }
      if (latest === current.product) {
        return current;
      }

      const angleStillExists =
        current.embeddingId !== null &&
        current.embeddingId !== undefined &&
        embeddings.some((angle) => angle.id === current.embeddingId);
      const fallbackAngle = embeddings[0];

      return {
        ...current,
        product: latest,
        embeddingId: angleStillExists ? current.embeddingId : fallbackAngle?.id ?? null,
        imagePath: angleStillExists ? current.imagePath : fallbackAngle?.imagePath || '',
      };
    });
  }, [products]);

  useEffect(() => {
    setAngleFeedback(null);
  }, [activeProductId]);

  useEffect(() => {
    if (!canScan) {
      return undefined;
    }

    let cancelled = false;
    let timerId = null;
    const epoch = epochRef.current + 1;
    epochRef.current = epoch;

    setScanPhase((current) => (current === 'locked' || current === 'pending' ? current : 'scanning'));

    const runScan = async () => {
      if (cancelled || epoch !== epochRef.current) {
        return;
      }

      const video = videoRef.current;
      if (
        !video ||
        video.readyState < 2 ||
        !video.videoWidth ||
        !video.videoHeight
      ) {
        timerId = window.setTimeout(runScan, SCAN_INTERVAL_MS);
        return;
      }

      try {
        const canvas = drawVideoFrame(video, captureCanvasRef.current, 640);
        let candidate = null;

        if (barcodeEnabled) {
          const code = decodeBarcodeFromCanvas(canvas);
          if (code) {
            const product = findProductByBarcode(products, code);
            if (product) {
              const angle = Array.isArray(product.embeddings) ? product.embeddings[0] : null;
              candidate = {
                product,
                embeddingId: angle?.id ?? null,
                imagePath: angle?.imagePath || '',
                similarity: 1,
                confidence: 1,
                source: 'barcode',
              };
            }
          }
        }

        if (!candidate && modelReady && hasTrainableProducts) {
          const embedding = await extractEmbedding(canvas);
          if (cancelled || epoch !== epochRef.current) {
            return;
          }
          const match = findBestMatch(embedding, products, threshold);
          if (match) {
            candidate = { ...match, source: 'visual' };
          }
        }

        if (cancelled || epoch !== epochRef.current) {
          return;
        }

        const outcome = stabilizerRef.current.update(candidate);
        if (cancelled || epoch !== epochRef.current) {
          return;
        }

        setScanIssue(null);

        if (outcome.changed) {
          if (outcome.active) {
            setActiveMatch(outcome.active);
            setScanPhase('locked');
            setPendingCount(0);
          } else {
            setActiveMatch(null);
            setScanPhase('scanning');
            setPendingCount(0);
            setAngleFeedback(null);
          }
        } else if (outcome.status === 'pending' || outcome.status === 'confirming') {
          setPendingCount(outcome.pendingCount);
          setScanPhase('pending');
        } else if (outcome.status === 'holding') {
          setPendingCount(0);
          setScanPhase('holding');
        } else {
          setPendingCount(0);
          setScanPhase(outcome.active ? 'locked' : 'scanning');
        }
      } catch (error) {
        if (!cancelled && epoch === epochRef.current) {
          console.error('[scanner] Frame analysis failed:', error);
          setScanIssue(
            getErrorMessage(
              error,
              'This frame could not be analyzed. Keep the product steady and try again.',
            ),
          );
          setPendingCount(0);
          setScanPhase('scanning');
        }
      } finally {
        if (!cancelled && epoch === epochRef.current) {
          timerId = window.setTimeout(runScan, SCAN_INTERVAL_MS);
        }
      }
    };

    timerId = window.setTimeout(runScan, 80);

    return () => {
      cancelled = true;
      if (timerId) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    canScan,
    cameraActive,
    barcodeEnabled,
    hasTrainableProducts,
    modelReady,
    products,
    threshold,
    videoRef,
  ]);

  const handleTogglePause = useCallback(() => {
    if (!cameraActive) {
      return;
    }
    if (paused) {
      setPaused(false);
      setScanPhase(activeMatch ? 'locked' : 'scanning');
      return;
    }
    stabilizerRef.current.clearPending();
    setPendingCount(0);
    setScanIssue(null);
    setPaused(true);
    setScanPhase('paused');
  }, [activeMatch, cameraActive, paused]);

  const resumeScanning = useCallback(() => {
    setPaused(false);
    setScanPhase(activeMatch ? 'locked' : 'scanning');
  }, [activeMatch]);

  const handleRetryCamera = useCallback(() => {
    setPaused(false);
    void startCamera(activeDeviceId || undefined);
  }, [activeDeviceId, startCamera]);

  const handleCameraChange = useCallback(
    (event) => {
      const nextDeviceId = event.target.value;
      setPaused(false);
      void startCamera(nextDeviceId || undefined);
    },
    [startCamera],
  );

  const handleThresholdChange = useCallback(
    (event) => {
      const next = Number(event.target.value);
      if (!Number.isFinite(next)) {
        return;
      }
      stabilizerRef.current.clearPending();
      setPendingCount(0);
      setThreshold(next);
      if (cameraActive && !paused) {
        setScanPhase(activeMatch ? 'locked' : 'scanning');
      }
    },
    [activeMatch, cameraActive, paused],
  );

  const handleBarcodeToggle = useCallback(() => {
    stabilizerRef.current.clearPending();
    setPendingCount(0);
    setBarcodeEnabled((current) => !current);
    if (cameraActive && !paused) {
      setScanPhase(activeMatch ? 'locked' : 'scanning');
    }
  }, [activeMatch, cameraActive, paused]);

  const handleAddAngle = useCallback(async () => {
    const current = activeMatch;
    if (!current || addingRef.current || !current.product) {
      return;
    }

    if (activeAtPhotoLimit) {
      setAngleFeedback({
        productId: current.product.id,
        tone: 'error',
        message: `This product already has the maximum of ${MAX_PRODUCT_PHOTOS} angles. Remove one before adding another.`,
      });
      return;
    }

    const video = videoRef.current;
    if (cameraStatus !== 'active' || !video || video.readyState < 2) {
      setAngleFeedback({
        productId: current.product.id,
        tone: 'error',
        message: 'The camera needs to be live to capture a new angle.',
      });
      return;
    }

    addingRef.current = true;
    setAddingAngle(true);
    setAngleFeedback(null);

    try {
      const canvas = drawVideoFrame(video, null, 960);
      const dataUrl = canvasToJpegDataUrl(canvas, 0.9);
      const embedding = await extractEmbedding(canvas);
      const product = current.product;

      await window.api.updateProduct(
        product.id,
        {
          name: product.name,
          price: product.price,
          currency: product.currency,
          sku: product.sku || '',
          description: product.description || '',
        },
        [{ dataUrl, embedding }],
        [],
      );

      const refreshed = await onProductsChanged();
      const nextProduct = Array.isArray(refreshed)
        ? refreshed.find((entry) => entry.id === product.id)
        : null;

      if (!mountedRef.current) {
        return;
      }

      if (nextProduct) {
        setActiveMatch((previous) => {
          if (!previous || previous.product.id !== nextProduct.id) {
            return previous;
          }
          const embeddings = Array.isArray(nextProduct.embeddings) ? nextProduct.embeddings : [];
          const newest = embeddings[embeddings.length - 1];
          return {
            ...previous,
            product: nextProduct,
            embeddingId: newest?.id ?? previous.embeddingId,
            imagePath: newest?.imagePath || previous.imagePath,
          };
        });
      }

      const newCount = Array.isArray(nextProduct?.embeddings)
        ? nextProduct.embeddings.length
        : activeAngleCount + 1;

      setAngleFeedback({
        productId: product.id,
        tone: 'success',
        message: `New angle saved · ${pluralize(newCount, 'angle')} trained`,
      });
      notify?.({
        tone: 'success',
        title: 'New angle saved',
        message: `${nextProduct?.name || product.name} can now be recognized from this side.`,
      });
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      const message = getErrorMessage(error, 'The new angle could not be saved. Please try again.');
      setAngleFeedback({
        productId: current.product.id,
        tone: 'error',
        message,
      });
      notify?.({
        tone: 'error',
        title: 'Could not add angle',
        message,
      });
    } finally {
      addingRef.current = false;
      if (mountedRef.current) {
        setAddingAngle(false);
      }
    }
  }, [
    activeAngleCount,
    activeAtPhotoLimit,
    activeMatch,
    cameraStatus,
    notify,
    onProductsChanged,
    videoRef,
  ]);

  const thresholdFill = Math.max(
    0,
    Math.min(100, ((threshold - MIN_THRESHOLD) / (MAX_THRESHOLD - MIN_THRESHOLD)) * 100),
  );
  const selectedDeviceId = devices.some((device) => device.id === activeDeviceId)
    ? activeDeviceId
    : devices[0]?.id || '';

  const cameraStatusLabel = cameraActive
    ? 'Camera live'
    : cameraRequesting
      ? 'Starting camera'
      : cameraStatus === 'error'
        ? 'Camera offline'
        : 'Camera idle';

  const cameraStatusDot = cameraActive
    ? 'bg-lime shadow-[0_0_0_4px_rgba(208,245,99,0.16)]'
    : cameraRequesting
      ? 'animate-pulse bg-amber shadow-[0_0_0_4px_rgba(245,183,59,0.16)]'
      : cameraStatus === 'error'
        ? 'bg-coral shadow-[0_0_0_4px_rgba(255,116,85,0.16)]'
        : 'bg-paper/35';

  const resultBadge = activeMatch
    ? {
        label: activeMatch.source === 'barcode' ? 'Barcode match' : 'Match locked',
        icon: activeMatch.source === 'barcode' ? Barcode : Check,
        className: 'border-lime-deep/40 bg-lime-soft text-forest',
      }
    : cameraStatus === 'error'
      ? {
          label: 'Camera offline',
          icon: CameraOff,
          className: 'border-coral/30 bg-coral-soft text-[#9a321c]',
        }
      : modelState.status === 'error'
        ? {
            label: 'Model error',
            icon: AlertCircle,
            className: 'border-coral/30 bg-coral-soft text-[#9a321c]',
          }
        : paused
          ? {
              label: 'Paused',
              icon: Pause,
              className: 'border-ink/10 bg-paper text-ink-soft',
            }
          : productsLoading
            ? {
                label: 'Loading',
                icon: LoaderCircle,
                className: 'border-ink/10 bg-paper text-ink-soft',
              }
            : modelState.status === 'loading'
              ? {
                  label: 'Warming up',
                  icon: LoaderCircle,
                  className: 'border-ink/10 bg-paper text-ink-soft',
                }
              : scanPhase === 'pending'
                ? {
                    label: 'Confirming',
                    icon: LoaderCircle,
                    className: 'border-lime-deep/40 bg-lime-soft text-forest',
                  }
                : cameraActive
                  ? {
                      label: 'Searching',
                      icon: ScanLine,
                      className: 'border-ink/10 bg-paper text-ink-soft',
                    }
                  : {
                      label: 'Idle',
                      icon: Camera,
                      className: 'border-ink/10 bg-paper text-ink-soft',
                    };
  const ResultBadgeIcon = resultBadge.icon;
  const badgeIconSpins =
    resultBadge.icon === LoaderCircle || (scanPhase === 'pending' && !activeMatch);

  const isConfirming = scanPhase === 'pending' && !activeMatch;
  const isScanningQuietly = cameraActive && !paused && !activeMatch && !isConfirming;

  const cameraTopChip = activeMatch
    ? {
        text: activeMatch.source === 'barcode' ? 'Barcode locked' : 'Match locked',
        icon: CheckCircle2,
        className: 'border-lime/25 bg-lime text-ink',
      }
    : isConfirming
      ? {
          text: 'Hold still — confirming',
          icon: LoaderCircle,
          className: 'border-lime/30 bg-forest/85 text-lime',
        }
      : isScanningQuietly
        ? {
            text: 'Looking for a match',
            icon: ScanLine,
            className: 'border-white/10 bg-forest/75 text-paper/80',
          }
        : null;
  const CameraTopChipIcon = cameraTopChip?.icon;

  const renderResultBody = () => {
    if (productsLoading && products.length === 0) {
      return (
        <ResultState
          icon={LoaderCircle}
          iconClassName="bg-paper text-ink-soft"
          title="Opening your catalog…"
          description="Reading the products and saved angles stored on this computer."
        >
          <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
            <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            Local data only
          </span>
        </ResultState>
      );
    }

    if (activeMatch && activeProduct) {
      const price = formatPriceParts(activeProduct.price, activeProduct.currency);
      const confidencePercent = Math.round(activeMatch.confidence * 100);
      const feedbackVisible =
        angleFeedback && angleFeedback.productId === activeProduct.id ? angleFeedback : null;

      return (
        <div key={activeProduct.id} className="result-enter flex flex-1 flex-col">
          <div className="relative overflow-hidden rounded-[24px] bg-paper-deep">
            <ProductImage
              imagePath={activeMatch.imagePath}
              alt={activeProduct.name}
              className="aspect-[16/10] w-full object-cover"
              fallbackClassName="aspect-[16/10] w-full"
              fallbackLabel="No photo yet"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-forest via-forest/55 to-transparent"
            />
            <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4 text-paper">
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-paper/55">
                  Confidence
                </p>
                <p className="mt-1 font-display text-[30px] font-semibold leading-none tracking-[-0.04em] text-paper">
                  {formatPercent(activeMatch.confidence)}
                </p>
              </div>
              <span
                className={`mb-0.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[10.5px] font-semibold ${
                  activeMatch.source === 'barcode'
                    ? 'bg-paper text-ink'
                    : 'bg-lime text-ink'
                }`}
              >
                {activeMatch.source === 'barcode' ? (
                  <Barcode aria-hidden="true" className="h-3.5 w-3.5" />
                ) : (
                  <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                )}
                {activeMatch.source === 'barcode' ? 'Barcode match' : 'Visual match'}
              </span>
            </div>
          </div>

          <div className="mt-3.5 h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-lime-deep to-lime transition-[width] duration-500"
              style={{ width: `${Math.max(4, Math.min(100, confidencePercent))}%` }}
            />
          </div>

          <div className="mt-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="break-words font-display text-[24px] font-semibold leading-[1.08] tracking-[-0.035em] text-ink">
                {activeProduct.name}
              </h3>
              {activeProduct.sku ? (
                <p className="mt-1.5 truncate font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  SKU · {activeProduct.sku}
                </p>
              ) : (
                <p className="mt-1.5 text-[11px] text-ink-muted">No barcode assigned</p>
              )}
            </div>
            <div className="shrink-0 text-right">
              <p className="font-display text-[25px] font-semibold leading-none tracking-[-0.045em] text-ink">
                {price.symbol} {price.amount}
              </p>
              <p className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.16em] text-ink-muted">
                {price.code}
              </p>
            </div>
          </div>

          {activeProduct.description && (
            <p className="mt-3 line-clamp-2 text-[13px] leading-relaxed text-ink-soft">
              {activeProduct.description}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper px-2.5 py-1.5 text-[11px] font-medium text-ink-soft">
              <Layers aria-hidden="true" className="h-3.5 w-3.5" />
              {pluralize(activeAngleCount, 'angle')}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper px-2.5 py-1.5 text-[11px] font-medium text-ink-soft">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
              {activeMatch.source === 'barcode'
                ? 'Matched by SKU'
                : `${REQUIRED_STABLE_FRAMES} steady frames`}
            </span>
          </div>

          <div className="mt-auto pt-5">
            <div className="rounded-[22px] border border-ink/10 bg-paper p-3.5">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] bg-ink text-lime">
                  <ImagePlus aria-hidden="true" className="h-[17px] w-[17px]" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold leading-tight text-ink">
                    Seen this from a new side?
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">
                    Save this frame as another angle so the next scan is even faster.
                  </p>
                </div>
              </div>

              <div
                aria-live="polite"
                className={feedbackVisible ? 'mt-3' : 'invisible mt-3'}
              >
                {feedbackVisible && (
                  <p
                    role={feedbackVisible.tone === 'error' ? 'alert' : 'status'}
                    className={`flex items-start gap-2 rounded-[14px] px-3 py-2 text-[12px] font-medium leading-snug ${
                      feedbackVisible.tone === 'success'
                        ? 'bg-lime-soft text-forest'
                        : 'bg-coral-soft text-[#8f2e1b]'
                    }`}
                  >
                    {feedbackVisible.tone === 'success' ? (
                      <CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{feedbackVisible.message}</span>
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleAddAngle()}
                disabled={
                  addingAngle || !cameraActive || paused || activeAtPhotoLimit || !modelReady
                }
                className="mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-ink px-4 text-[13px] font-semibold text-paper transition hover:bg-forest-soft disabled:cursor-not-allowed disabled:opacity-45"
              >
                {addingAngle ? (
                  <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus aria-hidden="true" className="h-4 w-4" />
                )}
                {addingAngle
                  ? 'Saving angle…'
                  : activeAtPhotoLimit
                    ? `Angle limit reached (${MAX_PRODUCT_PHOTOS})`
                    : 'Add this view as a new angle'}
              </button>
              {!activeAtPhotoLimit && !paused && (
                <p className="mt-2 text-center text-[10.5px] leading-snug text-ink-muted">
                  The current camera frame is saved with the product.
                </p>
              )}
            </div>
          </div>
        </div>
      );
    }

    if (cameraStatus === 'error') {
      return (
        <ResultState
          icon={CameraOff}
          iconClassName="bg-coral-soft text-[#b43d25]"
          title={cameraError?.title || 'Camera unavailable'}
          description={
            cameraError?.message ||
            'Check that your webcam is connected and not in use by another app, then try again.'
          }
        >
          <SolidButton onClick={handleRetryCamera}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Retry camera
          </SolidButton>
        </ResultState>
      );
    }

    if (modelState.status === 'error') {
      return (
        <ResultState
          icon={Cpu}
          iconClassName="bg-coral-soft text-[#b43d25]"
          title="The vision engine didn't start"
          description="The local recognition model could not load. Your catalog is safe. Retry to restart the model on this computer."
        >
          {modelState.message && (
            <p className="mb-4 break-words rounded-[16px] border border-ink/10 bg-paper px-3.5 py-3 font-mono text-[10.5px] leading-relaxed text-ink-soft">
              {modelState.message}
            </p>
          )}
          <SolidButton onClick={onRetryModel}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Retry model
          </SolidButton>
        </ResultState>
      );
    }

    if (products.length === 0) {
      return (
        <ResultState
          icon={PackagePlus}
          iconClassName="bg-forest text-lime"
          title="Teach it your first product"
          description="Add a name, a price, and a few camera angles. Recognition starts working straight away — no internet needed."
        >
          <SolidButton onClick={() => onOpenCatalog?.(true)}>
            Add first product
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </SolidButton>
          <p className="mt-3 text-[11px] text-ink-muted">
            Photos and catalog data stay on this computer.
          </p>
        </ResultState>
      );
    }

    if (!hasTrainableProducts) {
      if (hasSkuProducts && barcodeEnabled) {
        return (
          <ResultState
            icon={Barcode}
            iconClassName="bg-lime-soft text-forest"
            title="Barcodes are ready to scan"
            description="Hold a product barcode up to the camera. Add at least one reference photo to any product when you also want recognition by sight."
          >
            <SolidButton onClick={() => onOpenCatalog?.(false)}>
              Open catalog
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </SolidButton>
          </ResultState>
        );
      }

      return (
        <ResultState
          icon={ImagePlus}
          iconClassName="bg-lime-soft text-forest"
          title="Add a reference photo"
          description="Your catalog has products, but the scanner needs at least one trained photo before it can recognize them by sight."
        >
          <SolidButton onClick={() => onOpenCatalog?.(false)}>
            Open catalog
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </SolidButton>
        </ResultState>
      );
    }

    if (paused) {
      return (
        <ResultState
          icon={Pause}
          iconClassName="bg-paper text-ink-soft"
          title="Scanning is paused"
          description="The camera stays on, but frames are not being analyzed. Resume whenever you are ready to scan again."
        >
          <SolidButton onClick={resumeScanning}>
            <Play aria-hidden="true" className="h-4 w-4" />
            Resume scanning
          </SolidButton>
        </ResultState>
      );
    }

    if (modelState.status === 'loading') {
      return (
        <ResultState
          icon={LoaderCircle}
          iconClassName="bg-lime-soft text-forest"
          title="Warming up the engine"
          description="Loading the MobileNet V2 vision model from this computer. The first start can take a few seconds."
        >
          <span className="inline-flex items-center gap-2 text-xs text-ink-muted">
            <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            Everything stays offline
          </span>
        </ResultState>
      );
    }

    const guideCopy = isConfirming
      ? {
          title: 'Hold it steady…',
          description:
            'A possible match is taking shape. Keep the product inside the frame for one more look.',
        }
      : scanPhase === 'scanning' || cameraActive
        ? {
            title: 'Show me a product',
            description:
              'Point the camera at any trained product. We compare it with every saved angle and lock on after two steady frames.',
          }
        : {
            title: 'Waiting for the camera',
            description:
              'Start the camera below to begin scanning. Recognition works entirely on this computer.',
          };

    return (
      <div className="flex flex-1 flex-col">
        <div className="relative flex h-40 items-center justify-center overflow-hidden rounded-[24px] border border-ink/[0.07] bg-paper">
          <div aria-hidden="true" className="dot-grid absolute inset-0 opacity-45" />
          <div
            aria-hidden="true"
            className="absolute h-32 w-32 rounded-full border border-ink/[0.07]"
          />
          <div
            aria-hidden="true"
            className="absolute h-24 w-24 rounded-full bg-lime/55 blur-xl"
          />
          <div className="relative flex h-16 w-16 items-center justify-center rounded-[22px] bg-forest text-lime shadow-[0_18px_30px_-18px_rgba(18,32,25,0.8)]">
            {isConfirming ? (
              <LoaderCircle aria-hidden="true" className="h-7 w-7 animate-spin" />
            ) : (
              <ScanEye aria-hidden="true" className="h-7 w-7" strokeWidth={1.9} />
            )}
          </div>
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper-light/90 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-soft">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                cameraActive ? 'bg-lime-deep' : 'bg-ink/20'
              }`}
            />
            {cameraActive ? 'Camera on' : 'Camera off'}
          </span>
          <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper-light/90 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-ink-soft">
            {pluralize(products.length, 'product')}
          </span>
        </div>

        <div className="mt-5">
          <h3 className="font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-ink">
            {guideCopy.title}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">{guideCopy.description}</p>
        </div>

        <ol className="mt-4 space-y-2.5">
          {GUIDE_STEPS.map((step) => (
            <li key={step.number} className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink font-mono text-[8.5px] text-lime">
                {step.number}
              </span>
              <p className="text-[12.5px] leading-snug text-ink-soft">
                <span className="font-semibold text-ink">{step.title}.</span> {step.detail}
              </p>
            </li>
          ))}
        </ol>

        {products.length > 0 && (
          <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-ink/[0.08] pt-4">
            <button
              type="button"
              onClick={() => onOpenCatalog?.(false)}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-ink/12 px-4 text-[12.5px] font-semibold text-ink transition hover:border-ink/25 hover:bg-ink/[0.04]"
            >
              Open catalog
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
            <span className="text-[11px] leading-snug text-ink-muted">
              {isConfirming
                ? `Confirming ${Math.max(1, pendingCount)} of ${REQUIRED_STABLE_FRAMES} frames`
                : hasSkuProducts && barcodeEnabled
                  ? 'Barcode assist is on'
                  : `${pluralize(
                      products.reduce(
                        (total, product) => total + (product.embeddings?.length || 0),
                        0,
                      ),
                      'trained angle',
                    )} ready`}
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <section className="flex flex-col" aria-labelledby="scanner-heading">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.2em] text-ink-soft">
            Live scanner
          </p>
          <h1
            id="scanner-heading"
            className="mt-2 font-display text-[36px] font-semibold leading-[1.02] tracking-[-0.045em] text-ink sm:text-[42px]"
          >
            Hold it up.{' '}
            <span className="relative inline-block">
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-[0.1em] -z-0 h-[0.32em] -rotate-1 rounded-full bg-lime"
              />
              <span className="relative">We&apos;ll find it.</span>
            </span>
          </h1>
          <p className="mt-3 max-w-xl text-[14.5px] leading-relaxed text-ink-soft">
            Point your webcam at any trained product. Recognition runs entirely on this computer
            and locks on in under a second.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:pb-1">
          <span className="inline-flex h-9 items-center gap-2 rounded-full border border-ink/10 bg-paper-light/70 px-3 text-[11.5px] font-medium text-ink-soft">
            <span className={`h-2 w-2 rounded-full ${cameraStatusDot}`} />
            {cameraStatusLabel}
          </span>
          <span className="inline-flex h-9 items-center gap-2 rounded-full border border-ink/10 bg-paper-light/70 px-3 text-[11.5px] font-medium text-ink-soft">
            <Layers aria-hidden="true" className="h-3.5 w-3.5 text-ink-muted" />
            {pluralize(products.length, 'product')}
          </span>
        </div>
      </header>

      <div className="mt-6 grid items-stretch gap-5 min-[1180px]:grid-cols-[minmax(0,1.62fr)_minmax(320px,0.88fr)]">
        <div className="flex min-w-0 flex-col overflow-hidden rounded-[32px] border border-forest/10 bg-forest p-3.5 text-paper shadow-card sm:p-4">
          <div className="flex items-center justify-between gap-3 px-1.5 pb-3 pt-1">
            <div className="flex min-w-0 items-center gap-2">
              <span className="relative flex h-2 w-2 shrink-0">
                {cameraActive && !paused && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-lime opacity-50" />
                )}
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    cameraActive && !paused ? 'bg-lime' : cameraActive ? 'bg-amber' : 'bg-paper/30'
                  }`}
                />
              </span>
              <span className="truncate font-mono text-[9.5px] uppercase tracking-[0.18em] text-paper/55">
                {cameraActive
                  ? paused
                    ? 'Preview paused'
                    : 'Live preview'
                  : cameraRequesting
                    ? 'Connecting camera'
                    : 'Preview offline'}
              </span>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-paper/45">
              <Cpu aria-hidden="true" className="h-3 w-3" />
              On-device
            </span>
          </div>

          <div className="relative aspect-[16/10] overflow-hidden rounded-[24px] bg-[#09120e] ring-1 ring-white/10">
            <video
              ref={bindVideo}
              autoPlay
              playsInline
              muted
              aria-label="Live camera preview"
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
                cameraActive ? 'opacity-100' : 'opacity-0'
              }`}
            />

            {cameraActive && (
              <>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_42%,rgba(5,12,8,0.52)_100%)]"
                />

                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-[12%] inset-y-[13%] sm:inset-x-[14%]"
                >
                  <span className="absolute left-0 top-0 h-7 w-7 rounded-tl-[10px] border-l-2 border-t-2 border-lime/85" />
                  <span className="absolute right-0 top-0 h-7 w-7 rounded-tr-[10px] border-r-2 border-t-2 border-lime/85" />
                  <span className="absolute bottom-0 left-0 h-7 w-7 rounded-bl-[10px] border-b-2 border-l-2 border-lime/85" />
                  <span className="absolute bottom-0 right-0 h-7 w-7 rounded-br-[10px] border-b-2 border-r-2 border-lime/85" />
                  <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime/80 shadow-[0_0_0_5px_rgba(208,245,99,0.14)]" />
                </div>

                {!paused && !activeMatch && <span aria-hidden="true" className="scan-line" />}

                {paused && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-forest/65 px-5 text-center backdrop-blur-[2px]">
                    <span className="flex h-12 w-12 items-center justify-center rounded-[18px] border border-white/10 bg-white/[0.08] text-lime">
                      <Pause aria-hidden="true" className="h-5 w-5" />
                    </span>
                    <div>
                      <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-paper">
                        Scanning paused
                      </p>
                      <p className="mt-1 text-[12px] text-paper/60">
                        The camera stays on. Resume when you&apos;re ready.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={resumeScanning}
                      className="mt-1 inline-flex h-10 items-center justify-center gap-1.5 rounded-full bg-lime px-4 text-[12.5px] font-semibold text-ink transition hover:bg-lime-deep"
                    >
                      <Play aria-hidden="true" className="h-3.5 w-3.5" />
                      Resume
                    </button>
                  </div>
                )}

                {!paused && (
                  <>
                    <div className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-forest/75 px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-paper/70 backdrop-blur-sm">
                      <span className="h-1.5 w-1.5 rounded-full bg-coral" />
                      Live
                    </div>

                    {cameraTopChip && (
                      <div
                        className={`pointer-events-none absolute right-3 top-3 inline-flex max-w-[62%] items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[10.5px] font-semibold backdrop-blur-sm ${cameraTopChip.className}`}
                      >
                        {CameraTopChipIcon && (
                          <CameraTopChipIcon
                            aria-hidden="true"
                            className={`h-3.5 w-3.5 shrink-0 ${
                              CameraTopChipIcon === LoaderCircle ? 'animate-spin' : ''
                            }`}
                          />
                        )}
                        <span className="truncate">{cameraTopChip.text}</span>
                      </div>
                    )}

                    <div className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center">
                      <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-forest/65 px-3.5 py-2 text-center text-[11.5px] leading-snug text-paper/75 backdrop-blur-sm">
                        {activeMatch ? (
                          <>
                            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-lime" />
                            <span className="truncate">
                              Locked on {activeMatch.product.name}
                            </span>
                          </>
                        ) : isConfirming ? (
                          <>
                            <span className="flex shrink-0 items-center gap-1">
                              {[0, 1].map((dot) => (
                                <span
                                  key={dot}
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    dot < pendingCount ? 'bg-lime' : 'bg-white/20'
                                  }`}
                                />
                              ))}
                            </span>
                            <span>Keep holding steady — confirming the match</span>
                          </>
                        ) : (
                          <>
                            <ScanLine aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-lime" />
                            <span className="truncate">Center the product inside the frame</span>
                          </>
                        )}
                      </p>
                    </div>
                  </>
                )}
              </>
            )}

            {cameraRequesting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0c1712] px-5 text-center">
                <LoaderCircle aria-hidden="true" className="h-7 w-7 animate-spin text-lime" />
                <div>
                  <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-paper">
                    Starting your camera…
                  </p>
                  <p className="mt-1 max-w-xs text-[12.5px] leading-relaxed text-paper/55">
                    Allow access if Windows asks. Video never leaves this computer.
                  </p>
                </div>
              </div>
            )}

            {cameraStatus === 'idle' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0c1712] px-5 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-[18px] border border-white/10 bg-white/[0.05] text-paper/60">
                  <CameraOff aria-hidden="true" className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-paper">
                    Camera is off
                  </p>
                  <p className="mt-1 text-[12.5px] text-paper/55">
                    Start the camera to begin scanning.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRetryCamera}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-lime px-4 text-[12.5px] font-semibold text-ink transition hover:bg-lime-deep"
                >
                  <Video aria-hidden="true" className="h-4 w-4" />
                  Start camera
                </button>
              </div>
            )}

            {cameraStatus === 'error' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0c1712]/95 px-5 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-[18px] bg-coral/15 text-coral">
                  <CameraOff aria-hidden="true" className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-display text-[19px] font-semibold tracking-[-0.02em] text-paper">
                    {cameraError?.title || 'Camera unavailable'}
                  </p>
                  <p className="mx-auto mt-1 max-w-sm text-[12.5px] leading-relaxed text-paper/55">
                    {cameraError?.message ||
                      'Check that your webcam is connected and not in use by another app.'}
                  </p>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetryCamera}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-lime px-4 text-[12.5px] font-semibold text-ink transition hover:bg-lime-deep"
                  >
                    <RefreshCw aria-hidden="true" className="h-4 w-4" />
                    Try again
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshDevices()}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-white/15 px-4 text-[12.5px] font-semibold text-paper transition hover:bg-white/10"
                  >
                    Find cameras
                  </button>
                </div>
              </div>
            )}

            <canvas ref={captureCanvasRef} className="hidden" aria-hidden="true" />
          </div>

          <div className="mt-3 rounded-[22px] border border-white/[0.07] bg-white/[0.035] p-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative flex h-11 min-w-[190px] flex-1 items-center gap-2.5 rounded-[15px] border border-white/10 bg-white/[0.05] pl-3 pr-7 text-paper transition focus-within:border-lime/50 focus-within:ring-2 focus-within:ring-lime/15">
                <Video aria-hidden="true" className="h-4 w-4 shrink-0 text-paper/45" />
                <span className="sr-only">Camera device</span>
                <select
                  value={selectedDeviceId}
                  onChange={handleCameraChange}
                  disabled={devices.length === 0 || cameraRequesting}
                  style={{ colorScheme: 'dark' }}
                  title={
                    devices.length === 0
                      ? 'No camera list available yet. Grant camera access to see device names.'
                      : 'Choose a camera'
                  }
                  className="h-full min-w-0 flex-1 appearance-none truncate bg-transparent pr-1 text-[12.5px] font-medium text-paper outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {devices.length === 0 ? (
                    <option value="">Default camera</option>
                  ) : (
                    devices.map((device, index) => (
                      <option key={device.id || `camera-${index}`} value={device.id}>
                        {device.label || `Camera ${index + 1}`}
                      </option>
                    ))
                  )}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 h-4 w-4 text-paper/40"
                />
              </label>

              <button
                type="button"
                onClick={handleTogglePause}
                disabled={!cameraActive}
                className={`inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-[15px] px-4 text-[12.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  paused
                    ? 'bg-lime text-ink shadow-[0_14px_26px_-18px_rgba(208,245,99,0.9)] hover:bg-lime-deep'
                    : 'border border-white/10 bg-white/[0.05] text-paper hover:bg-white/[0.09]'
                }`}
              >
                {paused ? (
                  <Play aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <Pause aria-hidden="true" className="h-4 w-4" />
                )}
                {paused ? 'Resume' : 'Pause'}
              </button>
            </div>

            <div className="mt-3 grid gap-3 border-t border-white/[0.07] pt-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="scanner-threshold"
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-paper/60"
                  >
                    <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
                    Match threshold
                  </label>
                  <span className="font-mono text-[10.5px] font-medium text-lime">
                    {Math.round(threshold * 100)}%
                  </span>
                </div>
                <input
                  id="scanner-threshold"
                  type="range"
                  min={MIN_THRESHOLD}
                  max={MAX_THRESHOLD}
                  step="0.01"
                  value={threshold}
                  onChange={handleThresholdChange}
                  aria-valuetext={`${Math.round(threshold * 100)} percent. Higher values are stricter.`}
                  className="pv-range mt-1"
                  style={{ '--fill': `${thresholdFill}%` }}
                />
                <p className="flex items-center justify-between text-[10px] leading-none text-paper/35">
                  <span>Broad</span>
                  <span>Stricter</span>
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={barcodeEnabled}
                onClick={handleBarcodeToggle}
                className="inline-flex h-11 items-center justify-between gap-2.5 self-end rounded-[15px] border border-white/10 bg-white/[0.05] px-3 text-left text-[12px] font-medium text-paper transition hover:bg-white/[0.08] sm:self-center"
              >
                <Barcode aria-hidden="true" className="h-4 w-4 shrink-0 text-paper/45" />
                <span className="whitespace-nowrap">Barcode assist</span>
                <span
                  aria-hidden="true"
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${
                    barcodeEnabled ? 'bg-lime' : 'bg-white/15'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full transition-all duration-200 ${
                      barcodeEnabled
                        ? 'left-[18px] bg-ink'
                        : 'left-0.5 bg-paper/70'
                    }`}
                  />
                </span>
              </button>
            </div>
          </div>
        </div>

        <aside className="flex min-w-0 flex-col rounded-[32px] border border-ink/10 bg-paper-light p-5 shadow-card sm:p-6 min-[1180px]:min-h-[590px]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[9.5px] font-medium uppercase tracking-[0.18em] text-ink-muted">
                Match result
              </p>
              <h2 className="mt-1.5 font-display text-[23px] font-semibold leading-none tracking-[-0.035em] text-ink">
                Your match
              </h2>
            </div>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[10.5px] font-semibold ${resultBadge.className}`}
            >
              <ResultBadgeIcon
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${badgeIconSpins ? 'animate-spin' : ''}`}
              />
              {resultBadge.label}
            </span>
          </div>

          {scanIssue && (
            <p
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-[16px] bg-coral-soft px-3.5 py-3 text-[12px] leading-snug text-[#8f2e1b]"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{scanIssue}</span>
            </p>
          )}

          <div className="mt-5 flex min-h-0 flex-1 flex-col">{renderResultBody()}</div>
        </aside>
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {activeMatch
          ? `Match found: ${activeMatch.product.name}, ${formatPercent(activeMatch.confidence)} confidence.`
          : isConfirming
            ? 'Confirming a possible match. Hold the product steady.'
            : ''}
      </div>
    </section>
  );
}
