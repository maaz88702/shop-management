import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CameraOff,
  Check,
  ChevronDown,
  ImagePlus,
  Images,
  Info,
  LoaderCircle,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useCamera } from '../hooks/useCamera.js';
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  MAX_PRODUCT_PHOTOS,
  SUGGESTED_PHOTO_COUNT,
} from '../lib/constants.js';
import { getErrorMessage, pluralize } from '../lib/format.js';
import {
  canvasToJpegDataUrl,
  drawVideoFrame,
  prepareImageFile,
  waitForVideoFrame,
} from '../lib/images.js';
import { extractEmbedding } from '../vision/embeddings.js';
import ProductImage from './ProductImage.jsx';

const EMPTY_FORM = {
  name: '',
  price: '',
  currency: DEFAULT_CURRENCY,
  sku: '',
  description: '',
};

const PHOTO_NOTICE_STYLES = {
  error: { icon: AlertCircle, shell: 'bg-coral-soft text-[#8f2e1b]' },
  warning: { icon: AlertTriangle, shell: 'bg-[#fff4df] text-[#7a5411]' },
  info: { icon: Info, shell: 'bg-paper-deep/70 text-ink-soft' },
};

function makePhotoId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function inputClass(hasError) {
  return `h-12 w-full rounded-[16px] border bg-paper px-3.5 text-[14px] text-ink outline-none transition placeholder:text-ink-muted/55 focus:ring-4 ${
    hasError
      ? 'border-coral/70 focus:border-coral focus:ring-coral/15'
      : 'border-ink/10 focus:border-ink/30 focus:ring-ink/[0.07]'
  }`;
}

function FieldError({ id, message }) {
  if (!message) {
    return null;
  }
  return (
    <p
      id={id}
      role="alert"
      className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-[#a23821]"
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

export default function ProductFormModal({
  open,
  product = null,
  modelState,
  onRetryModel,
  onClose,
  onSaved,
  notify,
}) {
  const baseId = useId().replace(/:/g, '');
  const titleId = `${baseId}-title`;
  const formId = `${baseId}-form`;
  const discardNoticeId = `${baseId}-discard-notice`;

  const dialogRef = useRef(null);
  const nameInputRef = useRef(null);
  const priceInputRef = useRef(null);
  const currencySelectRef = useRef(null);
  const skuInputRef = useRef(null);
  const descriptionRef = useRef(null);
  const fileInputRef = useRef(null);
  const keepEditingRef = useRef(null);
  const cancelButtonRef = useRef(null);

  const sessionRef = useRef(0);
  const mountedRef = useRef(true);
  const submittingRef = useRef(false);
  const processingRef = useRef(false);
  const capturingRef = useRef(false);

  const {
    videoRef,
    bindVideo,
    status: cameraStatus,
    error: cameraError,
    start: startCamera,
    stop: stopCamera,
  } = useCamera({ autoStart: false });

  const [form, setForm] = useState(EMPTY_FORM);
  const [initialForm, setInitialForm] = useState(EMPTY_FORM);
  const [existingImages, setExistingImages] = useState([]);
  const [removedIds, setRemovedIds] = useState([]);
  const [newPhotos, setNewPhotos] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [photoNotice, setPhotoNotice] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cameraPanelOpen, setCameraPanelOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [flashToken, setFlashToken] = useState(0);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const editing = Boolean(product);
  const modelReady = modelState?.status === 'ready';
  const modelLoading = modelState?.status === 'loading';
  const modelError = modelState?.status === 'error';
  const processingFiles = uploadProgress !== null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    sessionRef.current += 1;

    if (!open) {
      return undefined;
    }

    const nextForm = product
      ? {
          name: product.name || '',
          price:
            product.price !== null && product.price !== undefined ? String(product.price) : '',
          currency: product.currency || DEFAULT_CURRENCY,
          sku: product.sku || '',
          description: product.description || '',
        }
      : { ...EMPTY_FORM };

    const nextImages =
      product && Array.isArray(product.embeddings)
        ? product.embeddings.map((embedding) => ({
            id: embedding.id,
            imagePath: embedding.imagePath,
          }))
        : [];

    setForm(nextForm);
    setInitialForm(nextForm);
    setExistingImages(nextImages);
    setRemovedIds([]);
    setNewPhotos([]);
    setFieldErrors({});
    setSubmitError(null);
    setPhotoNotice(null);
    setUploadProgress(null);
    setIsDragging(false);
    setCameraPanelOpen(false);
    setCapturing(false);
    setFlashToken(0);
    setDiscardConfirm(false);
    setBusy(false);

    submittingRef.current = false;
    processingRef.current = false;
    capturingRef.current = false;

    return () => {
      sessionRef.current += 1;
      stopCamera();
    };
  }, [open, product?.id, stopCamera]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      nameInputRef.current?.focus({ preventScroll: true });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (discardConfirm) {
      keepEditingRef.current?.focus();
    }
  }, [discardConfirm]);

  useEffect(() => {
    if (!open || !cameraPanelOpen) {
      return undefined;
    }
    if (!modelReady) {
      setCameraPanelOpen(false);
      return undefined;
    }

    void startCamera();
    return () => {
      stopCamera();
    };
  }, [cameraPanelOpen, modelReady, open, startCamera, stopCamera]);

  const keptExisting = useMemo(
    () => existingImages.filter((image) => !removedIds.includes(image.id)),
    [existingImages, removedIds],
  );

  const photoCount = keptExisting.length + newPhotos.length;
  const limitReached = photoCount >= MAX_PRODUCT_PHOTOS;
  const canAddPhotos = modelReady && !processingFiles && !limitReached;

  const isDirty = useMemo(() => {
    if (!open) {
      return false;
    }
    const fieldsChanged = ['name', 'price', 'currency', 'sku', 'description'].some(
      (field) => form[field] !== initialForm[field],
    );
    return fieldsChanged || removedIds.length > 0 || newPhotos.length > 0;
  }, [form, initialForm, newPhotos.length, open, removedIds.length]);

  const updateField = useCallback((field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFieldErrors((current) => {
      if (!current[field]) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
    setSubmitError(null);
  }, []);

  const requestClose = useCallback(() => {
    if (busy) {
      return;
    }
    if (isDirty) {
      setDiscardConfirm(true);
      return;
    }
    onClose?.();
  }, [busy, isDirty, onClose]);

  const cancelDiscard = useCallback(() => {
    setDiscardConfirm(false);
    window.requestAnimationFrame(() => {
      cancelButtonRef.current?.focus();
    });
  }, []);

  const confirmDiscard = useCallback(() => {
    setDiscardConfirm(false);
    onClose?.();
  }, [onClose]);

  const handleDialogCancel = useCallback(
    (event) => {
      event.preventDefault();
      if (busy) {
        return;
      }
      if (discardConfirm) {
        cancelDiscard();
        return;
      }
      requestClose();
    },
    [busy, cancelDiscard, discardConfirm, requestClose],
  );

  const processFiles = useCallback(
    async (fileList) => {
      const files = Array.from(fileList || []);
      if (files.length === 0 || processingRef.current) {
        return;
      }
      if (!modelReady) {
        setPhotoNotice({
          tone: 'error',
          text: 'The vision model is not ready yet. Retry it before adding photos.',
        });
        return;
      }

      const available = MAX_PRODUCT_PHOTOS - photoCount;
      if (available <= 0) {
        setPhotoNotice({
          tone: 'warning',
          text: `A product can have up to ${MAX_PRODUCT_PHOTOS} angles. Remove one before adding more.`,
        });
        return;
      }

      const accepted = files.slice(0, available);
      const skippedByLimit = files.length - accepted.length;
      const session = sessionRef.current;

      processingRef.current = true;
      setPhotoNotice(null);
      setUploadProgress({ done: 0, total: accepted.length });
      let added = 0;
      let firstError = null;

      try {
        for (let index = 0; index < accepted.length; index += 1) {
          const file = accepted[index];
          try {
            const prepared = await prepareImageFile(file);
            if (session !== sessionRef.current) {
              return;
            }
            const embedding = await extractEmbedding(prepared.canvas);
            if (session !== sessionRef.current) {
              return;
            }
            const item = {
              id: makePhotoId(),
              dataUrl: prepared.dataUrl,
              embedding,
              source: 'upload',
              name: file.name || `Photo ${index + 1}`,
            };
            setNewPhotos((current) => {
              if (current.length + keptExisting.length >= MAX_PRODUCT_PHOTOS) {
                return current;
              }
              return [...current, item];
            });
            added += 1;
          } catch (error) {
            if (!firstError) {
              firstError = getErrorMessage(
                error,
                `"${file.name || 'One photo'}" could not be processed. Try a JPG, PNG, or WebP image.`,
              );
            }
          }

          if (session !== sessionRef.current) {
            return;
          }
          setUploadProgress({ done: index + 1, total: accepted.length });
        }

        if (firstError) {
          const limitNote =
            skippedByLimit > 0
              ? ` ${pluralize(skippedByLimit, 'more photo')} ${
                  skippedByLimit === 1 ? 'was' : 'were'
                } skipped because of the ${MAX_PRODUCT_PHOTOS}-angle limit.`
              : '';
          setPhotoNotice({ tone: 'error', text: `${firstError}${limitNote}` });
        } else if (skippedByLimit > 0) {
          setPhotoNotice({
            tone: 'warning',
            text: `Added ${pluralize(added, 'photo')}. ${pluralize(
              skippedByLimit,
              'more photo',
            )} ${
              skippedByLimit === 1 ? 'was' : 'were'
            } skipped because a product can have up to ${MAX_PRODUCT_PHOTOS} angles.`,
          });
        }
      } finally {
        if (session === sessionRef.current) {
          processingRef.current = false;
          if (mountedRef.current) {
            setUploadProgress(null);
          }
        }
      }
    },
    [keptExisting.length, modelReady, photoCount],
  );

  const handleChoosePhotos = useCallback(() => {
    if (!canAddPhotos) {
      return;
    }
    setPhotoNotice(null);
    fileInputRef.current?.click();
  }, [canAddPhotos]);

  const handleFileInputChange = useCallback(
    (event) => {
      const files = Array.from(event.target.files || []);
      event.target.value = '';
      void processFiles(files);
    },
    [processFiles],
  );

  const handleRemoveExisting = useCallback(
    (id) => {
      if (busy || processingFiles) {
        return;
      }
      setRemovedIds((current) => (current.includes(id) ? current : [...current, id]));
      setPhotoNotice(null);
      setSubmitError(null);
    },
    [busy, processingFiles],
  );

  const handleRemoveNew = useCallback(
    (id) => {
      if (busy || processingFiles) {
        return;
      }
      setNewPhotos((current) => current.filter((photo) => photo.id !== id));
      setPhotoNotice(null);
      setSubmitError(null);
    },
    [busy, processingFiles],
  );

  const handleDragOver = useCallback(
    (event) => {
      event.preventDefault();
      if (canAddPhotos) {
        event.dataTransfer.dropEffect = 'copy';
        setIsDragging(true);
      } else {
        event.dataTransfer.dropEffect = 'none';
      }
    },
    [canAddPhotos],
  );

  const handleDragLeave = useCallback((event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event) => {
      event.preventDefault();
      setIsDragging(false);
      if (event.dataTransfer?.files?.length) {
        void processFiles(event.dataTransfer.files);
      }
    },
    [processFiles],
  );

  const handleOpenOrCloseWebcam = useCallback(() => {
    if (cameraPanelOpen) {
      if (capturingRef.current) {
        return;
      }
      stopCamera();
      setCameraPanelOpen(false);
      return;
    }
    if (!modelReady) {
      setPhotoNotice({
        tone: 'error',
        text: 'The vision model is not ready yet. Retry it before using the webcam.',
      });
      return;
    }
    if (limitReached) {
      setPhotoNotice({
        tone: 'warning',
        text: `A product can have up to ${MAX_PRODUCT_PHOTOS} angles. Remove one before adding more.`,
      });
      return;
    }
    setPhotoNotice(null);
    setCameraPanelOpen(true);
  }, [cameraPanelOpen, limitReached, modelReady, stopCamera]);

  const handleCloseWebcam = useCallback(() => {
    if (capturingRef.current) {
      return;
    }
    stopCamera();
    setCameraPanelOpen(false);
  }, [stopCamera]);

  const handleCapture = useCallback(async () => {
    if (capturingRef.current || processingRef.current || busy) {
      return;
    }
    if (!modelReady) {
      setPhotoNotice({
        tone: 'error',
        text: 'The vision model is not ready yet. Retry it before capturing an angle.',
      });
      return;
    }
    if (photoCount >= MAX_PRODUCT_PHOTOS) {
      setPhotoNotice({
        tone: 'warning',
        text: `A product can have up to ${MAX_PRODUCT_PHOTOS} angles. Remove one before adding more.`,
      });
      return;
    }

    const video = videoRef.current;
    if (cameraStatus !== 'active' || !video) {
      setPhotoNotice({
        tone: 'warning',
        text: 'The camera is still starting. Wait a moment and try capturing again.',
      });
      return;
    }

    const session = sessionRef.current;
    capturingRef.current = true;
    setCapturing(true);
    setPhotoNotice(null);

    try {
      const ready = await waitForVideoFrame(video);
      if (session !== sessionRef.current) {
        return;
      }
      if (!ready) {
        setPhotoNotice({
          tone: 'warning',
          text: 'The camera is still starting. Wait a moment and try capturing again.',
        });
        return;
      }

      setFlashToken((token) => token + 1);
      const canvas = drawVideoFrame(video, null, 960);
      const dataUrl = canvasToJpegDataUrl(canvas, 0.9);
      const embedding = await extractEmbedding(canvas);
      if (session !== sessionRef.current) {
        return;
      }
      const item = {
        id: makePhotoId(),
        dataUrl,
        embedding,
        source: 'webcam',
        name: 'Webcam angle',
      };
      setNewPhotos((current) => {
        if (current.length + keptExisting.length >= MAX_PRODUCT_PHOTOS) {
          return current;
        }
        return [...current, item];
      });
    } catch (error) {
      if (session === sessionRef.current) {
        setPhotoNotice({
          tone: 'error',
          text: getErrorMessage(
            error,
            'The camera frame could not be captured. Hold the product steady and try again.',
          ),
        });
      }
    } finally {
      if (session === sessionRef.current) {
        capturingRef.current = false;
        if (mountedRef.current) {
          setCapturing(false);
        }
      }
    }
  }, [busy, cameraStatus, keptExisting.length, modelReady, photoCount, videoRef]);

  const focusFirstInvalid = useCallback((errors) => {
    const order = ['name', 'price', 'currency', 'sku', 'description'];
    const first = order.find((field) => errors[field]);
    const refs = {
      name: nameInputRef,
      price: priceInputRef,
      currency: currencySelectRef,
      sku: skuInputRef,
      description: descriptionRef,
    };
    if (first) {
      window.requestAnimationFrame(() => {
        refs[first]?.current?.focus();
      });
    }
  }, []);

  const handleSubmit = useCallback(
    async (event) => {
      event.preventDefault();
      if (submittingRef.current || processingRef.current || discardConfirm) {
        return;
      }

      const errors = {};
      const trimmedName = form.name.trim();
      if (!trimmedName) {
        errors.name = 'Enter a product name.';
      } else if (trimmedName.length > 120) {
        errors.name = 'Keep the product name under 120 characters.';
      }

      const trimmedPrice = String(form.price).trim();
      if (trimmedPrice === '') {
        errors.price = 'Enter a price.';
      } else {
        const numericPrice = Number(trimmedPrice);
        if (!Number.isFinite(numericPrice) || numericPrice < 0) {
          errors.price = 'Enter a valid price of zero or more.';
        } else if (numericPrice > 1000000000) {
          errors.price = 'Price must be 1,000,000,000 or less.';
        }
      }

      if (!CURRENCIES.some((currency) => currency.code === form.currency)) {
        errors.currency = 'Choose a currency.';
      }

      const trimmedSku = form.sku.trim();
      if (trimmedSku.length > 80) {
        errors.sku = 'Keep the SKU or barcode under 80 characters.';
      }

      const trimmedDescription = form.description.trim();
      if (trimmedDescription.length > 2000) {
        errors.description = 'Keep the description under 2,000 characters.';
      }

      if (Object.keys(errors).length > 0) {
        setFieldErrors(errors);
        setSubmitError(null);
        focusFirstInvalid(errors);
        return;
      }

      submittingRef.current = true;
      setBusy(true);
      setSubmitError(null);
      setDiscardConfirm(false);
      const session = sessionRef.current;

      const productData = {
        name: trimmedName,
        price: trimmedPrice,
        currency: form.currency,
        sku: trimmedSku,
        description: trimmedDescription,
      };
      const imageItems = newPhotos.map((photo) => ({
        dataUrl: photo.dataUrl,
        embedding: photo.embedding,
      }));

      try {
        if (!window.api?.createProduct || !window.api?.updateProduct) {
          throw new Error(
            'The desktop bridge is unavailable. Open ProductVision POS through the desktop app.',
          );
        }

        const saved = editing
          ? await window.api.updateProduct(product.id, productData, imageItems, removedIds)
          : await window.api.createProduct(productData, imageItems);

        if (session !== sessionRef.current) {
          return;
        }

        const angleCount = Array.isArray(saved?.embeddings) ? saved.embeddings.length : 0;
        const savedName = saved?.name || trimmedName;
        notify?.({
          tone: 'success',
          title: editing ? 'Product updated' : 'Product added',
          message:
            angleCount > 0
              ? `${savedName} now has ${pluralize(angleCount, 'trained angle')} ready for scanning.`
              : saved?.sku
                ? `${savedName} is ready for barcode scanning. Add a photo when you can.`
                : `${savedName} is saved. Add a photo or SKU whenever you are ready to scan it.`,
        });

        try {
          await onSaved?.(saved, editing ? 'edit' : 'create');
        } catch (error) {
          console.error('[ProductFormModal] Post-save refresh failed:', error);
        }
      } catch (error) {
        if (session === sessionRef.current) {
          setSubmitError(
            getErrorMessage(error, 'The product could not be saved. Please try again.'),
          );
        }
      } finally {
        if (session === sessionRef.current) {
          submittingRef.current = false;
          if (mountedRef.current) {
            setBusy(false);
          }
        }
      }
    },
    [
      discardConfirm,
      editing,
      focusFirstInvalid,
      form,
      newPhotos,
      notify,
      onSaved,
      product,
      removedIds,
    ],
  );

  const selectedCurrency = useMemo(
    () => CURRENCIES.find((currency) => currency.code === form.currency) || CURRENCIES[0],
    [form.currency],
  );
  const uploadLabel = uploadProgress
    ? `Analyzing photo ${Math.min(uploadProgress.done + 1, uploadProgress.total)} of ${
        uploadProgress.total
      }…`
    : null;
  const photoNoticeStyle = photoNotice
    ? PHOTO_NOTICE_STYLES[photoNotice.tone] || PHOTO_NOTICE_STYLES.info
    : null;
  const NoticeIcon = photoNoticeStyle?.icon || Info;

  return (
    <dialog
      ref={dialogRef}
      className="pv-dialog w-[min(94vw,980px)]"
      aria-labelledby={titleId}
      onCancel={handleDialogCancel}
    >
      {open && (
        <div className="relative flex h-[min(92dvh,780px)] flex-col overflow-hidden rounded-[30px] border border-white/70 bg-paper-light shadow-float">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-lime/35 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-24 top-20 h-48 w-48 rounded-full bg-coral/[0.07] blur-2xl"
          />

          <div className="relative flex shrink-0 items-start justify-between gap-4 border-b border-ink/[0.08] px-5 pb-4 pt-5 sm:px-7 sm:pb-5 sm:pt-6">
            <div className="min-w-0">
              <p className="font-mono text-[9.5px] font-medium uppercase tracking-[0.18em] text-ink-muted">
                {editing ? 'Edit catalog entry' : 'New catalog entry'}
              </p>
              <h1
                id={titleId}
                className="mt-1.5 font-display text-[26px] font-semibold leading-[1.05] tracking-[-0.04em] text-ink sm:text-[29px]"
              >
                {editing ? 'Edit product' : 'Add a product'}
              </h1>
              <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-ink-soft">
                {editing
                  ? 'Update the details or teach it another angle. Changes apply the moment you save.'
                  : 'Give it a name, price, and a few clear angles. It will be ready to scan right away — offline.'}
              </p>
            </div>
            <button
              type="button"
              onClick={requestClose}
              disabled={busy}
              aria-label="Close dialog"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-ink/5 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <X aria-hidden="true" className="h-[18px] w-[18px]" />
            </button>
          </div>

          {(discardConfirm || submitError) && (
            <div className="relative shrink-0 px-5 pt-3 sm:px-7">
              {discardConfirm ? (
                <div
                  id={discardNoticeId}
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[18px] border border-amber/30 bg-[#fff4df] px-3.5 py-3 text-[#6f4a0d]"
                >
                  <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="text-[12.5px] leading-relaxed">
                    <span className="font-semibold">Discard unsaved changes?</span> Your edits
                    to this product haven&apos;t been saved.
                  </p>
                </div>
              ) : (
                <p
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[18px] bg-coral-soft px-3.5 py-3 text-[12.5px] leading-relaxed text-[#8f2e1b]"
                >
                  <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </p>
              )}
            </div>
          )}

          <form
            id={formId}
            noValidate
            onSubmit={handleSubmit}
            className="relative flex min-h-0 flex-1 flex-col"
          >
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7">
              <div
                inert={discardConfirm}
                className="grid gap-5 lg:grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)]"
              >
                <section
                  aria-labelledby={`${baseId}-details-title`}
                  className="min-w-0 rounded-[24px] border border-ink/10 bg-paper p-4 sm:p-5"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] bg-ink text-lime">
                      <Package aria-hidden="true" className="h-[17px] w-[17px]" />
                    </span>
                    <div className="min-w-0">
                      <h2
                        id={`${baseId}-details-title`}
                        className="font-display text-[17px] font-semibold leading-tight tracking-[-0.025em] text-ink"
                      >
                        Product details
                      </h2>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">
                        Shown on the scanner match card.
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-4">
                    <div>
                      <label
                        htmlFor={`${baseId}-name`}
                        className="mb-1.5 flex items-center gap-1 text-[12px] font-semibold text-ink"
                      >
                        Product name
                        <span aria-hidden="true" className="text-coral">
                          *
                        </span>
                        <span className="sr-only"> (required)</span>
                      </label>
                      <input
                        ref={nameInputRef}
                        id={`${baseId}-name`}
                        name="name"
                        type="text"
                        value={form.name}
                        onChange={(event) => updateField('name', event.target.value)}
                        placeholder="e.g. Classic Cola 500 ml"
                        maxLength={120}
                        autoComplete="off"
                        autoFocus
                        aria-required="true"
                        aria-invalid={fieldErrors.name ? 'true' : undefined}
                        aria-describedby={
                          fieldErrors.name ? `${baseId}-name-error` : undefined
                        }
                        className={inputClass(Boolean(fieldErrors.name))}
                      />
                      <FieldError
                        id={`${baseId}-name-error`}
                        message={fieldErrors.name}
                      />
                    </div>

                    <div className="grid grid-cols-[minmax(0,1fr)_128px] gap-2.5">
                      <div className="min-w-0">
                        <label
                          htmlFor={`${baseId}-price`}
                          className="mb-1.5 flex items-center gap-1 text-[12px] font-semibold text-ink"
                        >
                          Price
                          <span aria-hidden="true" className="text-coral">
                            *
                          </span>
                          <span className="sr-only"> (required)</span>
                        </label>
                        <div
                          className={`flex h-12 overflow-hidden rounded-[16px] border bg-paper transition focus-within:ring-4 ${
                            fieldErrors.price
                              ? 'border-coral/70 focus-within:border-coral focus-within:ring-coral/15'
                              : 'border-ink/10 focus-within:border-ink/30 focus-within:ring-ink/[0.07]'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="flex w-10 shrink-0 items-center justify-center border-r border-ink/[0.08] font-display text-[14px] font-semibold text-ink-soft"
                          >
                            {selectedCurrency?.symbol || form.currency}
                          </span>
                          <input
                            ref={priceInputRef}
                            id={`${baseId}-price`}
                            name="price"
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            value={form.price}
                            onChange={(event) => updateField('price', event.target.value)}
                            onWheel={(event) => event.currentTarget.blur()}
                            placeholder="0.00"
                            autoComplete="off"
                            aria-required="true"
                            aria-invalid={fieldErrors.price ? 'true' : undefined}
                            aria-describedby={
                              fieldErrors.price ? `${baseId}-price-error` : undefined
                            }
                            className="price-input h-full min-w-0 flex-1 bg-transparent px-3 text-[14px] font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-muted/55"
                          />
                        </div>
                        <FieldError
                          id={`${baseId}-price-error`}
                          message={fieldErrors.price}
                        />
                      </div>

                      <div className="min-w-0">
                        <label
                          htmlFor={`${baseId}-currency`}
                          className="mb-1.5 block text-[12px] font-semibold text-ink"
                        >
                          Currency
                        </label>
                        <div className="relative">
                          <select
                            ref={currencySelectRef}
                            id={`${baseId}-currency`}
                            name="currency"
                            value={form.currency}
                            onChange={(event) => updateField('currency', event.target.value)}
                            aria-invalid={fieldErrors.currency ? 'true' : undefined}
                            aria-describedby={
                              fieldErrors.currency ? `${baseId}-currency-error` : undefined
                            }
                            className={`${inputClass(
                              Boolean(fieldErrors.currency),
                            )} appearance-none pr-8`}
                          >
                            {CURRENCIES.map((currency) => (
                              <option key={currency.code} value={currency.code}>
                                {currency.code}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            aria-hidden="true"
                            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                          />
                        </div>
                        <FieldError
                          id={`${baseId}-currency-error`}
                          message={fieldErrors.currency}
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={`${baseId}-sku`}
                        className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-ink"
                      >
                        SKU or barcode
                        <span className="font-normal text-ink-muted">Optional</span>
                      </label>
                      <input
                        ref={skuInputRef}
                        id={`${baseId}-sku`}
                        name="sku"
                        type="text"
                        value={form.sku}
                        onChange={(event) => updateField('sku', event.target.value)}
                        placeholder="e.g. 8901234567890"
                        maxLength={80}
                        autoComplete="off"
                        spellCheck={false}
                        aria-invalid={fieldErrors.sku ? 'true' : undefined}
                        aria-describedby={
                          fieldErrors.sku ? `${baseId}-sku-error` : `${baseId}-sku-help`
                        }
                        className={inputClass(Boolean(fieldErrors.sku))}
                      />
                      {fieldErrors.sku ? (
                        <FieldError id={`${baseId}-sku-error`} message={fieldErrors.sku} />
                      ) : (
                        <p
                          id={`${baseId}-sku-help`}
                          className="mt-1.5 text-[11px] leading-snug text-ink-muted"
                        >
                          Typed or scanned barcodes match this product instantly.
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor={`${baseId}-description`}
                        className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-ink"
                      >
                        Description
                        <span className="font-normal text-ink-muted">Optional</span>
                      </label>
                      <textarea
                        ref={descriptionRef}
                        id={`${baseId}-description`}
                        name="description"
                        rows={3}
                        value={form.description}
                        onChange={(event) => updateField('description', event.target.value)}
                        placeholder="Color, size, variant — anything that helps staff identify it."
                        maxLength={2000}
                        aria-invalid={fieldErrors.description ? 'true' : undefined}
                        aria-describedby={
                          fieldErrors.description ? `${baseId}-description-error` : undefined
                        }
                        className={`min-h-[96px] w-full resize-y rounded-[16px] border bg-paper px-3.5 py-3 text-[14px] text-ink outline-none transition placeholder:text-ink-muted/55 focus:ring-4 ${
                          fieldErrors.description
                            ? 'border-coral/70 focus:border-coral focus:ring-coral/15'
                            : 'border-ink/10 focus:border-ink/30 focus:ring-ink/[0.07]'
                        }`}
                      />
                      <div className="mt-1.5 flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <FieldError
                            id={`${baseId}-description-error`}
                            message={fieldErrors.description}
                          />
                        </div>
                        <p className="shrink-0 font-mono text-[10px] leading-none text-ink-muted">
                          {form.description.length}/2000
                        </p>
                      </div>
                    </div>
                  </div>
                </section>

                <section aria-labelledby={`${baseId}-photos-title`} className="min-w-0">
                  <div
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    className={`relative flex h-full flex-col rounded-[24px] border bg-paper p-4 transition sm:p-5 ${
                      isDragging
                        ? 'border-lime-deep ring-4 ring-lime/35'
                        : 'border-ink/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] bg-forest text-lime">
                          <Images aria-hidden="true" className="h-[17px] w-[17px]" />
                        </span>
                        <div className="min-w-0">
                          <h2
                            id={`${baseId}-photos-title`}
                            className="font-display text-[17px] font-semibold leading-tight tracking-[-0.025em] text-ink"
                          >
                            Reference angles
                          </h2>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-ink-muted">
                            Train it from every side you sell it from.
                          </p>
                        </div>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium ${
                          limitReached
                            ? 'border-amber/40 bg-[#fff4df] text-[#7a5411]'
                            : 'border-ink/10 bg-paper-light text-ink-soft'
                        }`}
                      >
                        {photoCount} / {MAX_PRODUCT_PHOTOS}
                      </span>
                    </div>

                    {photoCount > 0 ? (
                      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
                        {keptExisting.map((image, index) => (
                          <div
                            key={`existing-${image.id}`}
                            className="group relative aspect-square overflow-hidden rounded-[16px] bg-paper-deep ring-1 ring-ink/[0.06]"
                          >
                            <ProductImage
                              imagePath={image.imagePath}
                              alt={`${form.name.trim() || 'Product'} reference angle ${index + 1}`}
                              className="h-full w-full object-cover"
                              fallbackClassName="h-full w-full"
                            />
                            {index === 0 && (
                              <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-ink/80 px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.08em] text-paper backdrop-blur-sm">
                                Cover
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => handleRemoveExisting(image.id)}
                              disabled={busy || processingFiles}
                              aria-label={`Remove reference angle ${index + 1}`}
                              className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-forest/75 text-paper shadow-sm backdrop-blur-sm transition hover:bg-coral focus-visible:bg-coral disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <X aria-hidden="true" className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}

                        {newPhotos.map((photo, index) => {
                          const isCover = keptExisting.length === 0 && index === 0;
                          return (
                            <div
                              key={`new-${photo.id}`}
                              className="group relative aspect-square overflow-hidden rounded-[16px] bg-paper-deep ring-1 ring-ink/[0.06]"
                            >
                              <img
                                src={photo.dataUrl}
                                alt={
                                  photo.source === 'webcam'
                                    ? `New webcam angle ${index + 1}`
                                    : `New reference angle ${index + 1}`
                                }
                                className="h-full w-full object-cover"
                                draggable={false}
                              />
                              {isCover && (
                                <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-ink/80 px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.08em] text-paper backdrop-blur-sm">
                                  Cover
                                </span>
                              )}
                              <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-full bg-lime px-2 py-0.5 text-[8.5px] font-semibold uppercase tracking-[0.08em] text-ink">
                                New
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRemoveNew(photo.id)}
                                disabled={busy || processingFiles}
                                aria-label={`Remove new reference angle ${index + 1}`}
                                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-forest/75 text-paper shadow-sm backdrop-blur-sm transition hover:bg-coral focus-visible:bg-coral disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <X aria-hidden="true" className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="mt-3 flex min-h-[146px] flex-col items-center justify-center rounded-[18px] border border-dashed border-ink/15 bg-paper-light px-4 py-5 text-center">
                        <span className="flex h-11 w-11 items-center justify-center rounded-[16px] bg-paper-deep text-ink-muted">
                          <ImagePlus aria-hidden="true" className="h-5 w-5" />
                        </span>
                        <p className="mt-2.5 text-[13px] font-semibold text-ink">
                          No reference angles yet
                        </p>
                        <p className="mt-1 max-w-[270px] text-[11.5px] leading-relaxed text-ink-muted">
                          Add up to {MAX_PRODUCT_PHOTOS} photos. {SUGGESTED_PHOTO_COUNT} clear
                          angles from different sides usually work best.
                        </p>
                      </div>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={handleChoosePhotos}
                        disabled={!canAddPhotos}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-[15px] bg-ink px-3 text-[12.5px] font-semibold text-paper transition hover:bg-forest-soft disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {processingFiles ? (
                          <LoaderCircle
                            aria-hidden="true"
                            className="h-4 w-4 animate-spin"
                          />
                        ) : (
                          <Upload aria-hidden="true" className="h-4 w-4" />
                        )}
                        {processingFiles ? 'Analyzing…' : 'Add photos'}
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenOrCloseWebcam}
                        disabled={cameraPanelOpen ? capturing : !canAddPhotos}
                        className={`inline-flex h-11 items-center justify-center gap-2 rounded-[15px] px-3 text-[12.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                          cameraPanelOpen
                            ? 'bg-ink text-paper hover:bg-forest-soft'
                            : 'border border-ink/12 text-ink hover:border-ink/25 hover:bg-ink/[0.04]'
                        }`}
                      >
                        {cameraPanelOpen ? (
                          <VideoOff aria-hidden="true" className="h-4 w-4" />
                        ) : (
                          <Camera aria-hidden="true" className="h-4 w-4" />
                        )}
                        {cameraPanelOpen ? 'Close webcam' : 'Use webcam'}
                      </button>
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={handleFileInputChange}
                      disabled={!canAddPhotos}
                    />
                    <p className="mt-2 text-[10.5px] leading-snug text-ink-muted">
                      JPG, PNG or WebP · up to 25 MB each · drag &amp; drop onto this panel
                    </p>

                    {cameraPanelOpen && (
                      <div className="mt-3 overflow-hidden rounded-[20px] border border-white/10 bg-forest text-paper shadow-[0_20px_40px_-28px_rgba(9,17,13,0.8)]">
                        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                          <p className="inline-flex items-center gap-2 text-[12px] font-semibold text-paper">
                            <Video aria-hidden="true" className="h-4 w-4 text-lime" />
                            Webcam angle
                          </p>
                          <button
                            type="button"
                            onClick={handleCloseWebcam}
                            disabled={capturing}
                            aria-label="Close webcam"
                            className="flex h-8 w-8 items-center justify-center rounded-full text-paper/60 transition hover:bg-white/10 hover:text-paper disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <X aria-hidden="true" className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="relative mx-3.5 aspect-video overflow-hidden rounded-[16px] bg-black ring-1 ring-white/10">
                          <video
                            ref={bindVideo}
                            autoPlay
                            playsInline
                            muted
                            aria-label="Webcam preview for a new product angle"
                            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
                              cameraStatus === 'active' ? 'opacity-100' : 'opacity-0'
                            }`}
                          />

                          {cameraStatus === 'active' && (
                            <>
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_48%,rgba(5,12,8,0.45)_100%)]"
                              />
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-x-[12%] inset-y-[14%]"
                              >
                                <span className="absolute left-0 top-0 h-5 w-5 rounded-tl-[8px] border-l-2 border-t-2 border-lime/85" />
                                <span className="absolute right-0 top-0 h-5 w-5 rounded-tr-[8px] border-r-2 border-t-2 border-lime/85" />
                                <span className="absolute bottom-0 left-0 h-5 w-5 rounded-bl-[8px] border-b-2 border-l-2 border-lime/85" />
                                <span className="absolute bottom-0 right-0 h-5 w-5 rounded-br-[8px] border-b-2 border-r-2 border-lime/85" />
                              </div>
                              <span className="pointer-events-none absolute left-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-forest/75 px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.14em] text-paper/70 backdrop-blur-sm">
                                <span className="h-1.5 w-1.5 rounded-full bg-coral" />
                                Live
                              </span>
                              <span className="pointer-events-none absolute inset-x-3 bottom-2.5 text-center text-[10.5px] leading-snug text-paper/65">
                                Hold the product inside the corners
                              </span>
                            </>
                          )}

                          {cameraStatus !== 'active' && cameraStatus !== 'error' && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-4 text-center">
                              <LoaderCircle
                                aria-hidden="true"
                                className="h-6 w-6 animate-spin text-lime"
                              />
                              <p className="text-[12.5px] leading-relaxed text-paper/70">
                                Starting camera… Allow access if Windows asks.
                              </p>
                            </div>
                          )}

                          {cameraStatus === 'error' && (
                            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0c1712]/95 px-4 text-center">
                              <CameraOff
                                aria-hidden="true"
                                className="h-6 w-6 text-coral"
                              />
                              <p className="font-display text-[16px] font-semibold tracking-[-0.02em] text-paper">
                                {cameraError?.title || 'Camera unavailable'}
                              </p>
                              <p className="max-w-[280px] text-[11px] leading-relaxed text-paper/55">
                                {cameraError?.message ||
                                  'Check that your webcam is connected and not in use by another app.'}
                              </p>
                              <button
                                type="button"
                                onClick={() => void startCamera()}
                                className="mt-1 inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-lime px-3.5 text-[12px] font-semibold text-ink transition hover:bg-lime-deep"
                              >
                                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                                Try again
                              </button>
                            </div>
                          )}

                          {flashToken > 0 && (
                            <div
                              key={flashToken}
                              aria-hidden="true"
                              className="snap-flash pointer-events-none absolute inset-0 bg-white"
                            />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                          <p className="min-w-0 flex-1 text-[11px] leading-snug text-paper/50">
                            Fill the frame with the product, then capture a new angle.
                          </p>
                          <button
                            type="button"
                            onClick={() => void handleCapture()}
                            disabled={
                              cameraStatus !== 'active' ||
                              capturing ||
                              processingFiles ||
                              limitReached
                            }
                            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-lime px-4 text-[12.5px] font-semibold text-ink transition hover:bg-lime-deep disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {capturing ? (
                              <LoaderCircle
                                aria-hidden="true"
                                className="h-4 w-4 animate-spin"
                              />
                            ) : (
                              <Camera aria-hidden="true" className="h-4 w-4" />
                            )}
                            {capturing
                              ? 'Saving…'
                              : limitReached
                                ? 'Angle limit reached'
                                : 'Capture angle'}
                          </button>
                        </div>
                      </div>
                    )}

                    {uploadProgress && (
                      <p
                        role="status"
                        aria-live="polite"
                        className="mt-3 flex items-center gap-2 rounded-[14px] bg-paper-deep/70 px-3 py-2.5 text-[11.5px] font-medium text-ink-soft"
                      >
                        <LoaderCircle
                          aria-hidden="true"
                          className="h-3.5 w-3.5 shrink-0 animate-spin"
                        />
                        {uploadLabel}
                      </p>
                    )}

                    {photoNotice && (
                      <p
                        role={photoNotice.tone === 'error' ? 'alert' : 'status'}
                        className={`mt-3 flex items-start gap-2 rounded-[14px] px-3 py-2.5 text-[11.5px] leading-snug ${photoNoticeStyle.shell}`}
                      >
                        <NoticeIcon
                          aria-hidden="true"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        />
                        <span>{photoNotice.text}</span>
                      </p>
                    )}

                    {modelLoading && !photoNotice && (
                      <p
                        role="status"
                        className="mt-3 flex items-start gap-2 rounded-[14px] bg-paper-deep/70 px-3 py-2.5 text-[11.5px] leading-snug text-ink-soft"
                      >
                        <LoaderCircle
                          aria-hidden="true"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin"
                        />
                        <span>
                          The vision model is loading. Photo uploads and webcam capture unlock
                          in a moment.
                        </span>
                      </p>
                    )}

                    {modelError && (
                      <div
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-[14px] bg-coral-soft px-3 py-2.5 text-[11.5px] leading-snug text-[#8f2e1b]"
                      >
                        <AlertCircle
                          aria-hidden="true"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold">The vision model isn&apos;t ready.</p>
                          <p className="mt-0.5">
                            Retry it to add photos by upload or webcam.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRetryModel?.()}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-[#8f2e1b] px-3 text-[11.5px] font-semibold text-white transition hover:bg-[#742514]"
                        >
                          <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                          Retry
                        </button>
                      </div>
                    )}

                    {limitReached ? (
                      <p className="mt-3 rounded-[14px] bg-[#fff4df] px-3 py-2.5 text-[11.5px] leading-snug text-[#6f4a0d]">
                        Angle limit reached ({MAX_PRODUCT_PHOTOS}). Remove one to add another.
                      </p>
                    ) : (
                      <div className="mt-auto flex items-start gap-2 border-t border-ink/[0.08] pt-3 text-[11px] leading-snug text-ink-muted">
                        <Info
                          aria-hidden="true"
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        />
                        <span>
                          Capture each side in similar light. A product without photos can still
                          be saved and matched by barcode.
                        </span>
                      </div>
                    )}

                    {isDragging && (
                      <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 rounded-[24px] border-2 border-dashed border-lime-deep bg-lime-soft/95 px-4 text-center">
                        <span className="flex h-12 w-12 items-center justify-center rounded-[18px] bg-ink text-lime">
                          <Upload aria-hidden="true" className="h-5 w-5" />
                        </span>
                        <p className="font-display text-[17px] font-semibold tracking-[-0.02em] text-ink">
                          Drop photos to train this product
                        </p>
                        <p className="text-[11.5px] text-ink-soft">
                          They are analyzed locally and added as new angles.
                        </p>
                      </div>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </form>

          <div className="relative flex shrink-0 flex-col gap-3 border-t border-ink/[0.08] bg-paper-light/95 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
            {discardConfirm ? (
              <>
                <p className="text-[11.5px] leading-snug text-ink-muted">
                  Your changes haven&apos;t been saved.
                </p>
                <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                  <button
                    ref={keepEditingRef}
                    type="button"
                    onClick={cancelDiscard}
                    aria-describedby={discardNoticeId}
                    className="inline-flex h-11 items-center justify-center rounded-full border border-ink/15 px-5 text-[13px] font-semibold text-ink transition hover:border-ink/30 hover:bg-ink/[0.04]"
                  >
                    Keep editing
                  </button>
                  <button
                    type="button"
                    onClick={confirmDiscard}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-coral px-5 text-[13px] font-semibold text-white shadow-[0_10px_24px_-12px_rgba(255,116,85,0.9)] transition hover:bg-[#f26345]"
                  >
                    <AlertTriangle aria-hidden="true" className="h-4 w-4" />
                    Discard changes
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="hidden items-center gap-1.5 text-[11.5px] leading-snug text-ink-muted sm:flex">
                  <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                  Stored on this computer only.
                </p>
                <div className="flex flex-col-reverse gap-2.5 sm:flex-row">
                  <button
                    ref={cancelButtonRef}
                    type="button"
                    onClick={requestClose}
                    disabled={busy}
                    className="inline-flex h-11 items-center justify-center rounded-full border border-ink/12 px-5 text-[13px] font-semibold text-ink transition hover:border-ink/25 hover:bg-ink/[0.04] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    form={formId}
                    disabled={busy || processingFiles}
                    className="inline-flex h-11 min-w-[150px] items-center justify-center gap-2 rounded-full bg-ink px-5 text-[13px] font-semibold text-paper transition hover:bg-forest-soft disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {busy ? (
                      <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
                    ) : editing ? (
                      <Check aria-hidden="true" className="h-4 w-4" />
                    ) : (
                      <Plus aria-hidden="true" className="h-4 w-4" />
                    )}
                    {busy
                      ? editing
                        ? 'Saving changes…'
                        : 'Adding product…'
                      : processingFiles
                        ? 'Analyzing photos…'
                        : editing
                          ? 'Save changes'
                          : 'Add product'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
