'use strict';

const crypto = require('crypto');

const PRODUCT_CATEGORIES = [
  'Electronics',
  'Audio',
  'Wearables',
  'Mobile Accessories',
  'Fashion & Travel',
  'Home & Kitchen',
  'Appliances',
  'Beauty & Personal Care',
  'Sports & Fitness',
  'Grocery',
  'Other',
];

function slugifyProductName(name) {
  const base = String(name || 'product')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || 'product';
}

function formatMinor(minorVal) {
  const minor = BigInt(minorVal || 0);
  const abs = minor < 0n ? -minor : minor;
  return `${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function parseImageDataUrl(dataUrl) {
  const raw = String(dataUrl || '').trim();
  if (!raw) return null;
  const m = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) {
    throw Object.assign(new Error('Product image must be a valid PNG, JPEG, or WEBP file.'), { statusCode: 400 });
  }
  let mime = m[1].toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > 2 * 1024 * 1024) {
    throw Object.assign(new Error('Product image size must be under 2 MB.'), { statusCode: 400 });
  }
  // Verify magic bytes strictly
  const isPng = buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
  const isJpg = buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
  const isWebp = buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if ((mime === 'image/png' && !isPng) || (mime === 'image/jpeg' && !isJpg) || (mime === 'image/webp' && !isWebp)) {
    throw Object.assign(new Error('Uploaded image file signature does not match its format.'), { statusCode: 400 });
  }
  return { buffer: buf, mime };
}

function sanitizeImageUrl(urlStr) {
  const clean = String(urlStr || '').trim();
  if (!clean) return '';
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(clean)) {
    throw Object.assign(new Error('Image URL must start with http:// or https://'), { statusCode: 400 });
  }
  return clean.slice(0, 600);
}

async function ensureShoppingProductsSchema(db) {
  if (!db || typeof db.query !== 'function') return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS shopping_products (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      sku TEXT,
      brand TEXT DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Electronics',
      sub_category TEXT DEFAULT '',
      mrp_minor BIGINT NOT NULL CHECK (mrp_minor > 0),
      sale_price_minor BIGINT NOT NULL CHECK (sale_price_minor > 0),
      discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
      cashback_flat_minor BIGINT NOT NULL DEFAULT 0 CHECK (cashback_flat_minor >= 0),
      cashback_percent NUMERIC(6,2) NOT NULL DEFAULT 0 CHECK (cashback_percent >= 0 AND cashback_percent <= 100),
      gst_percent NUMERIC(5,2) NOT NULL DEFAULT 18 CHECK (gst_percent >= 0 AND gst_percent <= 100),
      hsn_code TEXT DEFAULT '',
      stock_qty INT NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
      min_order_qty INT NOT NULL DEFAULT 1 CHECK (min_order_qty >= 1),
      max_order_qty INT NOT NULL DEFAULT 10 CHECK (max_order_qty >= 1),
      unit TEXT DEFAULT 'Piece',
      weight_grams INT NOT NULL DEFAULT 0 CHECK (weight_grams >= 0),
      dimensions TEXT DEFAULT '',
      color TEXT DEFAULT '',
      size_variant TEXT DEFAULT '',
      delivery_charge_minor BIGINT NOT NULL DEFAULT 0 CHECK (delivery_charge_minor >= 0),
      estimated_delivery_days INT NOT NULL DEFAULT 3 CHECK (estimated_delivery_days >= 0),
      cod_available BOOLEAN NOT NULL DEFAULT true,
      wallet_pay_allowed BOOLEAN NOT NULL DEFAULT true,
      return_policy TEXT DEFAULT '7 Days Replacement',
      warranty_info TEXT DEFAULT '',
      rating NUMERIC(3,2) NOT NULL DEFAULT 4.5 CHECK (rating >= 0 AND rating <= 5),
      review_count INT NOT NULL DEFAULT 0 CHECK (review_count >= 0),
      badge_text TEXT DEFAULT '',
      short_description TEXT DEFAULT '',
      full_description TEXT DEFAULT '',
      highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
      specifications JSONB NOT NULL DEFAULT '[]'::jsonb,
      primary_image_data BYTEA,
      primary_image_mime TEXT,
      primary_image_url TEXT DEFAULT '',
      gallery_images JSONB NOT NULL DEFAULT '[]'::jsonb,
      is_featured BOOLEAN NOT NULL DEFAULT false,
      is_active BOOLEAN NOT NULL DEFAULT true,
      sort_order INT NOT NULL DEFAULT 100,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      deleted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS shopping_products_active_idx ON shopping_products (is_active, is_featured DESC, sort_order ASC, created_at DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS shopping_products_cat_idx ON shopping_products (lower(category)) WHERE deleted_at IS NULL;
  `).catch(() => {});
}

function serializeProductForStorefront(row) {
  const mrpMinor = BigInt(row.mrp_minor || 0);
  const saleMinor = BigInt(row.sale_price_minor || 0);
  const cbFlatMinor = BigInt(row.cashback_flat_minor || 0);
  const cbPct = Number(row.cashback_percent || 0);
  const totalCbMinor = cbFlatMinor + BigInt(Math.round((Number(saleMinor) * cbPct) / 100));
  const discountPct = Number(row.discount_percent || 0);
  const hasUploadedImage = Boolean(row.has_image_data);
  const imageSrc = hasUploadedImage
    ? `/api/shopping/product-image/${row.id}?v=${new Date(row.updated_at || Date.now()).getTime()}`
    : String(row.primary_image_url || '').trim();

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    sku: row.sku || '',
    brand: row.brand || '',
    category: row.category || 'Electronics',
    categoryKey: String(row.category || 'other').toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    subCategory: row.sub_category || '',
    mrpFormatted: formatMinor(mrpMinor),
    mrpRupees: Math.round(Number(mrpMinor) / 100),
    salePriceFormatted: formatMinor(saleMinor),
    salePriceRupees: Math.round(Number(saleMinor) / 100),
    discountPercent: Math.round(discountPct),
    cashbackFlatFormatted: formatMinor(cbFlatMinor),
    cashbackPercent: cbPct,
    cashbackFormatted: formatMinor(totalCbMinor),
    gstPercent: Number(row.gst_percent || 0),
    hsnCode: row.hsn_code || '',
    stockQty: Number(row.stock_qty || 0),
    minOrderQty: Number(row.min_order_qty || 1),
    maxOrderQty: Number(row.max_order_qty || 10),
    unit: row.unit || 'Piece',
    weightGrams: Number(row.weight_grams || 0),
    dimensions: row.dimensions || '',
    color: row.color || '',
    sizeVariant: row.size_variant || '',
    deliveryChargeFormatted: formatMinor(row.delivery_charge_minor || 0),
    isFreeDelivery: Number(row.delivery_charge_minor || 0) <= 0,
    estimatedDeliveryDays: Number(row.estimated_delivery_days || 3),
    codAvailable: Boolean(row.cod_available),
    walletPayAllowed: Boolean(row.wallet_pay_allowed),
    returnPolicy: row.return_policy || '',
    warrantyInfo: row.warranty_info || '',
    rating: Number(row.rating || 4.5).toFixed(1),
    reviewCount: Number(row.review_count || 0),
    badgeText: row.badge_text || '',
    shortDescription: row.short_description || '',
    fullDescription: row.full_description || '',
    highlights: Array.isArray(row.highlights) ? row.highlights : [],
    specifications: Array.isArray(row.specifications) ? row.specifications : [],
    galleryImages: Array.isArray(row.gallery_images) ? row.gallery_images : [],
    imageSrc,
    isFeatured: Boolean(row.is_featured),
    isActive: Boolean(row.is_active),
    sortOrder: Number(row.sort_order || 100),
  };
}

async function listPublicShoppingProducts(db) {
  await ensureShoppingProductsSchema(db);
  const res = await db.query(
    `SELECT id, name, slug, sku, brand, category, sub_category, mrp_minor, sale_price_minor,
            discount_percent, cashback_flat_minor, cashback_percent, gst_percent, hsn_code,
            stock_qty, min_order_qty, max_order_qty, unit, weight_grams, dimensions,
            color, size_variant, delivery_charge_minor, estimated_delivery_days,
            cod_available, wallet_pay_allowed, return_policy, warranty_info,
            rating, review_count, badge_text, short_description, full_description,
            highlights, specifications, primary_image_url, gallery_images,
            (primary_image_data IS NOT NULL) AS has_image_data,
            is_featured, is_active, sort_order, updated_at
     FROM shopping_products
     WHERE deleted_at IS NULL AND is_active = true
     ORDER BY is_featured DESC, sort_order ASC, created_at DESC
     LIMIT 120`,
  ).catch(() => ({ rows: [] }));

  return (res.rows || []).map(serializeProductForStorefront);
}

function normalizeHighlightsInput(val) {
  if (Array.isArray(val)) {
    return val.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20);
  }
  return String(val || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function normalizeSpecsInput(val) {
  if (Array.isArray(val)) {
    return val
      .filter((x) => x && (x.key || x.value))
      .map((x) => ({ key: String(x.key || '').trim(), value: String(x.value || '').trim() }))
      .filter((x) => x.key && x.value)
      .slice(0, 30);
  }
  return String(val || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(':');
      if (idx <= 0) return null;
      return { key: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() };
    })
    .filter((x) => x && x.key && x.value)
    .slice(0, 30);
}

function normalizeGalleryInput(val) {
  const arr = Array.isArray(val) ? val : String(val || '').split(/[\r\n,]+/);
  const clean = [];
  for (const item of arr) {
    const s = String(item || '').trim();
    if (!s) continue;
    clean.push(sanitizeImageUrl(s));
    if (clean.length >= 6) break;
  }
  return clean;
}

module.exports = {
  PRODUCT_CATEGORIES,
  slugifyProductName,
  parseImageDataUrl,
  sanitizeImageUrl,
  ensureShoppingProductsSchema,
  serializeProductForStorefront,
  listPublicShoppingProducts,
  normalizeHighlightsInput,
  normalizeSpecsInput,
  normalizeGalleryInput,
  formatMinor,
  generateSkuSuffix: () => crypto.randomBytes(3).toString('hex').toUpperCase(),
};
