import { useState, type FormEvent } from 'react';
import { formatPeso, type AdminProduct, type AdminVariant } from '@wonwoo/shared';
import {
  ErrorLine,
  Panel,
  centavosToPesoInput,
  pesoInputToCentavos,
  useAction,
} from '../../components/admin/kit';
import { Badge, Button, Checkbox, TextField, useToast } from '../../components/ui';
import { createVariant, setVariantStock, updateVariant } from '../../lib/adminShop';

// Versions of a product: name, SKU, price (typed in pesos, stored in centavos) and stock. Stock is
// changed only through set_stock, which refuses a total below what orders already hold.

const AVAILABILITY = {
  in_stock: { tone: 'green', label: 'In stock' },
  low_stock: { tone: 'amber', label: 'Low stock' },
  sold_out: { tone: 'grey', label: 'Sold out' },
} as const;

interface Props {
  product: AdminProduct;
  onChange: (product: AdminProduct) => void;
}

function VariantRow({ variant, onChange }: { variant: AdminVariant; onChange: Props['onChange'] }) {
  const toast = useToast();
  const edit = useAction();
  const stock = useAction();
  const [name, setName] = useState(variant.name);
  const [sku, setSku] = useState(variant.sku);
  const [price, setPrice] = useState(centavosToPesoInput(variant.priceCentavos));
  const [active, setActive] = useState(variant.isActive);
  const [total, setTotal] = useState(variant.stockTotal === null ? '' : String(variant.stockTotal));
  const [threshold, setThreshold] = useState(String(variant.lowStockThreshold));
  const [priceError, setPriceError] = useState<string | undefined>();
  const [stockError, setStockError] = useState<string | undefined>();
  const badge = AVAILABILITY[variant.availability];

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = pesoInputToCentavos(price);
    if (centavos === null) return setPriceError('Enter a price like 1299 or 1299.50');
    setPriceError(undefined);
    const saved = await edit.run(() =>
      updateVariant(variant.id, {
        name: name.trim(),
        sku: sku.trim().toUpperCase(),
        price_centavos: centavos,
        is_active: active,
      }),
    );
    if (saved) {
      onChange(saved);
      toast('Version saved');
    }
  };

  const saveStock = async (e: FormEvent) => {
    e.preventDefault();
    const totalNumber = total.trim() === '' ? null : Number(total);
    const thresholdNumber = Number(threshold);
    if (totalNumber !== null && (!Number.isInteger(totalNumber) || totalNumber < 0))
      return setStockError('Stock must be a whole number, 0 or more. Leave empty for no cap.');
    if (!Number.isInteger(thresholdNumber) || thresholdNumber < 0)
      return setStockError('The low-stock alert must be a whole number, 0 or more.');
    setStockError(undefined);
    const saved = await stock.run(() =>
      setVariantStock(variant.id, {
        stock_total: totalNumber,
        low_stock_threshold: thresholdNumber,
      }),
    );
    if (saved) {
      onChange(saved);
      toast('Stock updated');
    }
  };

  return (
    <li className="rounded-lg border border-line p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold">
          {variant.name}{' '}
          <span className="font-normal text-muted">· {formatPeso(variant.priceCentavos)}</span>
        </span>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={saveDetails} className="space-y-3">
          <TextField
            id={`v-name-${variant.id}`}
            label="Version name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              id={`v-sku-${variant.id}`}
              label="SKU"
              required
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            />
            <TextField
              id={`v-price-${variant.id}`}
              label="Price (₱)"
              required
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              error={priceError}
            />
          </div>
          <Checkbox
            label="Sold in the shop"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
          />
          <Button type="submit" size="sm" busy={edit.busy}>
            Save version
          </Button>
          <ErrorLine message={edit.error} />
        </form>
        <form onSubmit={saveStock} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <TextField
              id={`v-stock-${variant.id}`}
              label="Stock"
              inputMode="numeric"
              placeholder="No cap"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              hint="Empty = no cap (pre-orders)."
            />
            <TextField
              id={`v-low-${variant.id}`}
              label="Low-stock alert"
              inputMode="numeric"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </div>
          <p className="text-sm text-muted">
            {variant.stockReserved} held by orders
            {variant.stockTotal !== null &&
              ` · ${Math.max(variant.stockTotal - variant.stockReserved, 0)} left to sell`}
          </p>
          <Button type="submit" size="sm" variant="secondary" busy={stock.busy}>
            Set stock
          </Button>
          <ErrorLine message={stockError ?? stock.error} />
        </form>
      </div>
    </li>
  );
}

function AddVariant({ product, onChange }: Props) {
  const { busy, error, run } = useAction();
  const toast = useToast();
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState(product.type === 'preorder' ? '' : '0');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const centavos = pesoInputToCentavos(price);
    if (centavos === null) return setLocalError('Enter a price like 1299 or 1299.50');
    const stockNumber = stock.trim() === '' ? null : Number(stock);
    if (stockNumber !== null && (!Number.isInteger(stockNumber) || stockNumber < 0))
      return setLocalError('Stock must be a whole number, 0 or more.');
    setLocalError(null);
    const saved = await run(() =>
      createVariant(product.id, {
        name: name.trim(),
        sku: sku.trim().toUpperCase(),
        price_centavos: centavos,
        stock_total: stockNumber,
      }),
    );
    if (saved) {
      onChange(saved);
      setName('');
      setSku('');
      setPrice('');
      toast('Version added');
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 rounded-lg bg-page p-3 sm:p-4">
      <h3 className="mb-3 font-extrabold">Add a version</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          id="nv-name"
          label="Name"
          required
          placeholder="Ver. A"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <TextField
          id="nv-sku"
          label="SKU"
          required
          placeholder="ALBUM-A"
          value={sku}
          onChange={(e) => setSku(e.target.value)}
        />
        <TextField
          id="nv-price"
          label="Price (₱)"
          required
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
        <TextField
          id="nv-stock"
          label="Starting stock"
          inputMode="numeric"
          placeholder="No cap"
          value={stock}
          onChange={(e) => setStock(e.target.value)}
        />
      </div>
      <div className="mt-3 space-y-3">
        <ErrorLine message={localError ?? error} />
        <Button type="submit" size="sm" busy={busy}>
          Add version
        </Button>
      </div>
    </form>
  );
}

export function VariantsPanel({ product, onChange }: Props) {
  return (
    <Panel title="Versions and stock">
      {product.variants.length === 0 ? (
        <p className="text-sm text-muted">
          No versions yet. A product needs at least one version before it can be bought.
        </p>
      ) : (
        <ul className="space-y-3">
          {product.variants.map((v) => (
            <VariantRow
              key={`${v.id}-${v.stockTotal}-${v.priceCentavos}`}
              variant={v}
              onChange={onChange}
            />
          ))}
        </ul>
      )}
      <AddVariant product={product} onChange={onChange} />
    </Panel>
  );
}
