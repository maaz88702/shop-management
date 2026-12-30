import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Download,
  Layers,
  LoaderCircle,
  PackagePlus,
  PackageSearch,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { fileNameFromPath, formatPriceParts, getErrorMessage, pluralize } from '../lib/format.js';
import ConfirmDialog from './ConfirmDialog.jsx';
import ProductFormModal from './ProductFormModal.jsx';
import ProductImage from './ProductImage.jsx';

const SKELETON_CARDS = [0, 1, 2, 3, 4, 5];

export default function ProductManager({
  products,
  loading,
  modelState,
  onRetryModel,
  onProductsChanged,
  notify,
  autoOpenCreate,
  onAutoOpenCreateHandled,
}) {
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState(null);
  const [actionState, setActionState] = useState(null);
  const actionRef = useRef(false);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const actionBusy = actionState !== null;

  const openCreate = useCallback(() => {
    setEditingProduct(null);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((product) => {
    setEditingProduct(product);
    setFormOpen(true);
  }, []);

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setEditingProduct(null);
  }, []);

  useEffect(() => {
    if (!autoOpenCreate) {
      return;
    }
    setEditingProduct(null);
    setFormOpen(true);
    onAutoOpenCreateHandled?.();
  }, [autoOpenCreate, onAutoOpenCreateHandled]);

  const handleSaved = useCallback(async () => {
    closeForm();
    await onProductsChanged?.();
  }, [closeForm, onProductsChanged]);

  const filteredProducts = useMemo(() => {
    if (!normalizedQuery) {
      return products;
    }
    return products.filter((product) => {
      const haystack = [product.name, product.sku, product.description]
        .filter((value) => typeof value === 'string')
        .map((value) => value.toLowerCase());
      return haystack.some((value) => value.includes(normalizedQuery));
    });
  }, [normalizedQuery, products]);

  const catalogStats = useMemo(() => {
    let angles = 0;
    let withoutPhotos = 0;
    for (const product of products) {
      const count = Array.isArray(product.embeddings) ? product.embeddings.length : 0;
      angles += count;
      if (count === 0) {
        withoutPhotos += 1;
      }
    }
    return { angles, withoutPhotos };
  }, [products]);

  const handleExport = useCallback(async () => {
    if (actionRef.current) {
      return;
    }
    actionRef.current = true;
    setActionState('export');

    try {
      const result = await window.api.exportBackup();
      if (!result?.canceled) {
        const count = Number(result?.productCount) || 0;
        notify?.({
          tone: count > 0 ? 'success' : 'info',
          title: count > 0 ? 'Catalog backup exported' : 'Empty backup exported',
          message:
            count > 0
              ? `Saved ${pluralize(count, 'product')} to ${fileNameFromPath(result?.filePath)}.`
              : 'The backup file was saved, but your catalog does not contain any products yet.',
        });
      }
    } catch (error) {
      notify?.({
        tone: 'error',
        title: 'Export failed',
        message: getErrorMessage(error, 'The catalog backup could not be saved. Please try again.'),
      });
    } finally {
      actionRef.current = false;
      setActionState(null);
    }
  }, [notify]);

  const handleImport = useCallback(async () => {
    if (actionRef.current) {
      return;
    }
    actionRef.current = true;
    setActionState('import');

    try {
      const result = await window.api.importBackup();
      if (!result?.canceled) {
        const imported = Number(result?.imported) || 0;
        const skipped = Number(result?.skipped) || 0;

        if (imported > 0) {
          await onProductsChanged?.();
          setQuery('');
          notify?.({
            tone: 'success',
            title: `Imported ${pluralize(imported, 'product')}`,
            message:
              skipped > 0
                ? `${pluralize(skipped, 'entry', 'entries')} ${
                    skipped === 1 ? 'was' : 'were'
                  } skipped because the SKU already exists or the entry was unreadable.`
                : `Added from ${fileNameFromPath(result?.filePath)}. Existing products were kept.`,
          });
        } else if (skipped > 0) {
          notify?.({
            tone: 'info',
            title: 'Nothing new to import',
            message: `${pluralize(skipped, 'product')} ${
              skipped === 1 ? 'was' : 'were'
            } skipped because the SKU already exists or the product data was unreadable.`,
          });
        } else {
          notify?.({
            tone: 'info',
            title: 'Nothing to import',
            message: 'That backup did not contain any products.',
          });
        }
      }
    } catch (error) {
      notify?.({
        tone: 'error',
        title: 'Import failed',
        message: getErrorMessage(
          error,
          'That backup could not be imported. Check the file and try again.',
        ),
      });
    } finally {
      actionRef.current = false;
      setActionState(null);
    }
  }, [notify, onProductsChanged]);

  const requestDelete = useCallback((product) => {
    setDeleteError(null);
    setPendingDelete(product);
  }, []);

  const cancelDelete = useCallback(() => {
    if (deleteBusy) {
      return;
    }
    setPendingDelete(null);
    setDeleteError(null);
  }, [deleteBusy]);

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete || deleteBusy) {
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);

    try {
      const removed = await window.api.deleteProduct(pendingDelete.id);
      await onProductsChanged?.();
      notify?.({
        tone: 'success',
        title: 'Product deleted',
        message: `${removed?.name || pendingDelete.name} and its trained angles were removed.`,
      });
      setPendingDelete(null);
    } catch (error) {
      setDeleteError(
        getErrorMessage(error, 'The product could not be deleted. Please try again.'),
      );
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteBusy, notify, onProductsChanged, pendingDelete]);

  const showInitialSkeleton = loading && products.length === 0;
  const showEmptyCatalog = !loading && products.length === 0;
  const showNoResults =
    !loading && products.length > 0 && filteredProducts.length === 0 && normalizedQuery.length > 0;

  return (
    <section className="flex flex-col" aria-labelledby="catalog-heading">
      <header className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div className="max-w-2xl">
          <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.2em] text-ink-soft">
            Product catalog
          </p>
          <h1
            id="catalog-heading"
            className="mt-2 font-display text-[36px] font-semibold leading-[1.02] tracking-[-0.045em] text-ink sm:text-[42px]"
          >
            Teach it once.{' '}
            <span className="relative inline-block">
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-[0.1em] -z-0 h-[0.32em] -rotate-1 rounded-full bg-lime"
              />
              <span className="relative">Find it every time.</span>
            </span>
          </h1>
          <p className="mt-3 max-w-xl text-[14.5px] leading-relaxed text-ink-soft">
            Add products, attach clear photo angles, and keep barcode details accurate. The scanner
            learns from whatever you save here.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 xl:pb-1">
          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={actionBusy}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ink/12 bg-paper-light/70 px-4 text-[12.5px] font-semibold text-ink transition hover:border-ink/25 hover:bg-paper-light disabled:cursor-not-allowed disabled:opacity-45"
          >
            {actionState === 'import' ? (
              <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Upload aria-hidden="true" className="h-4 w-4" />
            )}
            {actionState === 'import' ? 'Importing…' : 'Import backup'}
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={actionBusy}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ink/12 bg-paper-light/70 px-4 text-[12.5px] font-semibold text-ink transition hover:border-ink/25 hover:bg-paper-light disabled:cursor-not-allowed disabled:opacity-45"
          >
            {actionState === 'export' ? (
              <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Download aria-hidden="true" className="h-4 w-4" />
            )}
            {actionState === 'export' ? 'Exporting…' : 'Export backup'}
          </button>
          <button
            type="button"
            onClick={openCreate}
            disabled={actionBusy}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[12.5px] font-semibold text-paper shadow-[0_16px_30px_-20px_rgba(16,22,18,0.9)] transition hover:bg-forest-soft disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            Add product
          </button>
        </div>
      </header>

      {modelState.status === 'error' && (
        <div
          role="alert"
          className="mt-6 flex flex-col gap-3 rounded-[24px] border border-coral/25 bg-coral-soft/75 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
        >
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[13px] bg-coral/15 text-[#b43d25]">
              <AlertCircle aria-hidden="true" className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-semibold leading-tight text-[#8f2e1b]">
                The vision engine needs attention
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-[#8f2e1b]/75">
                You can still edit product details and barcodes. Retry the local model before
                adding new photos.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetryModel}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 self-start rounded-full bg-[#8f2e1b] px-4 text-[12px] font-semibold text-white transition hover:bg-[#742514] sm:self-auto"
          >
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            Retry model
          </button>
        </div>
      )}

      {!showInitialSkeleton && !showEmptyCatalog && (
        <div className="mt-6 flex flex-col gap-3 rounded-[24px] border border-ink/10 bg-paper-light/80 p-3 shadow-[0_18px_40px_-34px_rgba(16,22,18,0.45)] sm:flex-row sm:items-center">
          <div role="search" className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            />
            <label htmlFor="catalog-search" className="sr-only">
              Search products
            </label>
            <input
              id="catalog-search"
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  setQuery('');
                }
              }}
              placeholder="Search by name, SKU or description…"
              autoComplete="off"
              spellCheck={false}
              className="h-12 w-full rounded-full border border-ink/10 bg-paper pl-11 pr-11 text-[14px] text-ink outline-none transition placeholder:text-ink-muted/65 focus:border-ink/25 focus:ring-4 focus:ring-ink/[0.06]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-ink-muted transition hover:bg-ink/5 hover:text-ink"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-2 sm:justify-end sm:pr-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-soft">
              <Layers aria-hidden="true" className="h-3.5 w-3.5 text-ink-muted" />
              {normalizedQuery
                ? `${filteredProducts.length} of ${pluralize(products.length, 'product')}`
                : `${pluralize(products.length, 'product')} · ${pluralize(
                    catalogStats.angles,
                    'angle',
                  )}`}
            </span>
            {catalogStats.withoutPhotos > 0 && !normalizedQuery && (
              <span className="inline-flex items-center rounded-full bg-[#fff4df] px-2.5 py-1 text-[10.5px] font-semibold text-[#7a5411]">
                {catalogStats.withoutPhotos} waiting for photos
              </span>
            )}
          </div>
        </div>
      )}

      {showInitialSkeleton && (
        <div className="mt-6">
          <p role="status" className="sr-only">
            Loading your product catalog…
          </p>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {SKELETON_CARDS.map((item) => (
              <div
                key={item}
                aria-hidden="true"
                className="animate-pulse overflow-hidden rounded-[26px] border border-ink/[0.07] bg-paper-light p-3"
              >
                <div className="aspect-[4/3] rounded-[20px] bg-paper-deep" />
                <div className="px-1 pb-1 pt-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="h-5 w-1/2 rounded-full bg-paper-deep" />
                    <div className="h-5 w-16 rounded-full bg-paper-deep" />
                  </div>
                  <div className="mt-3 h-3 w-1/3 rounded-full bg-paper-deep" />
                  <div className="mt-4 h-3 w-full rounded-full bg-paper-deep/80" />
                  <div className="mt-2 h-3 w-2/3 rounded-full bg-paper-deep/80" />
                  <div className="mt-5 h-10 w-full rounded-full bg-paper-deep" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showEmptyCatalog && (
        <div className="relative mt-6 overflow-hidden rounded-[32px] border border-dashed border-ink/15 bg-paper-light px-6 py-14 text-center shadow-card sm:px-10 sm:py-16">
          <div
            aria-hidden="true"
            className="dot-grid pointer-events-none absolute inset-0 opacity-35 [mask-image:radial-gradient(ellipse_at_center,black,transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-8 h-44 w-44 -translate-x-1/2 rounded-full bg-lime/45 blur-3xl"
          />
          <div className="relative mx-auto flex max-w-lg flex-col items-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-forest text-lime shadow-[0_22px_38px_-22px_rgba(18,32,25,0.85)]">
              <PackagePlus aria-hidden="true" className="h-7 w-7" strokeWidth={1.9} />
            </span>
            <h2 className="mt-6 font-display text-[27px] font-semibold leading-tight tracking-[-0.035em] text-ink sm:text-[31px]">
              Your catalog is a blank canvas
            </h2>
            <p className="mt-3 max-w-md text-[14px] leading-relaxed text-ink-soft">
              Add your first product with a name, price, and a few clear angles. The scanner will
              recognize it in under a second — no internet needed.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ink px-6 text-[13.5px] font-semibold text-paper shadow-[0_16px_30px_-20px_rgba(16,22,18,0.9)] transition hover:bg-forest-soft"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Add your first product
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>
            <p className="mt-4 inline-flex items-center gap-1.5 text-[11.5px] text-ink-muted">
              <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />
              Photos and details stay on this computer.
            </p>
          </div>
        </div>
      )}

      {showNoResults && (
        <div className="mt-6 flex flex-col items-center justify-center rounded-[28px] border border-ink/10 bg-paper-light px-6 py-12 text-center shadow-card">
          <span className="flex h-14 w-14 items-center justify-center rounded-[20px] bg-paper-deep text-ink-soft">
            <PackageSearch aria-hidden="true" className="h-6 w-6" strokeWidth={1.9} />
          </span>
          <h2 className="mt-5 font-display text-[23px] font-semibold leading-tight tracking-[-0.03em] text-ink">
            No products match “{trimmedQuery}”
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-soft">
            Try a different product name, SKU, or description. Search checks all three.
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-full border border-ink/15 px-5 text-[12.5px] font-semibold text-ink transition hover:border-ink/30 hover:bg-ink/[0.04]"
          >
            <X aria-hidden="true" className="h-4 w-4" />
            Clear search
          </button>
        </div>
      )}

      {!showInitialSkeleton && !showEmptyCatalog && !showNoResults && (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filteredProducts.map((product) => {
            const angles = Array.isArray(product.embeddings) ? product.embeddings.length : 0;
            const coverPath = angles > 0 ? product.embeddings[0]?.imagePath : '';
            const price = formatPriceParts(product.price, product.currency);

            return (
              <article
                key={product.id}
                className="group flex h-full min-w-0 flex-col overflow-hidden rounded-[26px] border border-ink/10 bg-paper-light shadow-[0_1px_0_rgba(16,22,18,0.03),0_16px_36px_-32px_rgba(16,22,18,0.4)] transition duration-300 hover:-translate-y-0.5 hover:border-ink/15 hover:shadow-card"
              >
                <div className="relative overflow-hidden bg-paper-deep">
                  <ProductImage
                    imagePath={coverPath}
                    alt={angles > 0 ? `${product.name} reference photo` : product.name}
                    className="aspect-[4/3] w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                    fallbackClassName="aspect-[4/3] w-full"
                    fallbackLabel={angles > 0 ? 'Image unavailable' : 'No photos yet'}
                  />
                  <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-3">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[10.5px] font-semibold shadow-sm backdrop-blur-sm ${
                        angles > 0
                          ? 'bg-paper-light/92 text-ink'
                          : 'bg-[#fff4df]/95 text-[#7a5411]'
                      }`}
                    >
                      <Layers aria-hidden="true" className="h-3.5 w-3.5" />
                      {angles > 0 ? pluralize(angles, 'angle') : 'No photos'}
                    </span>
                    {product.sku && (
                      <span className="max-w-[45%] truncate rounded-full bg-forest/75 px-2.5 py-1.5 font-mono text-[9.5px] font-medium uppercase tracking-[0.08em] text-paper shadow-sm backdrop-blur-sm">
                        {product.sku}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="line-clamp-2 min-w-0 font-display text-[19px] font-semibold leading-[1.12] tracking-[-0.03em] text-ink">
                      {product.name}
                    </h2>
                    <p
                      className="shrink-0 font-display text-[20px] font-semibold leading-none tracking-[-0.04em] text-ink"
                      title={`${price.symbol} ${price.amount} ${price.code}`}
                    >
                      {price.symbol} {price.amount}
                    </p>
                  </div>

                  <p className="mt-1.5 font-mono text-[9.5px] uppercase tracking-[0.14em] text-ink-muted">
                    {product.sku ? `SKU · ${product.sku}` : 'No SKU assigned'}
                  </p>

                  <p
                    className={`mt-3 line-clamp-2 min-h-[2.5rem] text-[12.5px] leading-relaxed ${
                      product.description ? 'text-ink-soft' : 'text-ink-muted/65'
                    }`}
                    title={product.description || undefined}
                  >
                    {product.description || 'No description added for this product.'}
                  </p>

                  <div className="mt-auto flex items-center gap-2 border-t border-ink/[0.08] pt-3.5">
                    <button
                      type="button"
                      onClick={() => openEdit(product)}
                      className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full border border-ink/12 text-[12.5px] font-semibold text-ink transition hover:border-ink/25 hover:bg-ink/[0.04]"
                    >
                      <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
                      Edit product
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDelete(product)}
                      aria-label={`Delete ${product.name}`}
                      title="Delete product"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-ink/12 text-ink-muted transition hover:border-coral/40 hover:bg-coral-soft hover:text-[#b43d25]"
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ProductFormModal
        open={formOpen}
        product={editingProduct}
        modelState={modelState}
        onRetryModel={onRetryModel}
        onClose={closeForm}
        onSaved={handleSaved}
        notify={notify}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete ? `Delete “${pendingDelete.name}”?` : 'Delete product?'}
        description={
          pendingDelete
            ? `This removes ${pendingDelete.name} and all of its trained angles from this computer. This can't be undone.`
            : ''
        }
        confirmLabel="Delete product"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={cancelDelete}
      />
    </section>
  );
}
