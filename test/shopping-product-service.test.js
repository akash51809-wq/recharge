'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  parseImageDataUrl,
  sanitizeImageUrl,
  serializeProductForStorefront,
  normalizeHighlightsInput,
  normalizeSpecsInput,
} = require('../lib/shopping-product-service');
const createAdminShoppingAddProductPage = require('../pages/admin-shopping-add-product');
const createAdminShoppingShowProductsPage = require('../pages/admin-shopping-show-products');
const createFrontLandingPage = require('../pages/front-landing-page');
const { ADMIN_PANEL_MENU } = require('../config/admin-panel-menu');

function createMockResponse() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = '';
  res.writeHead = (status, headers = {}) => { res.statusCode = status; res.headers = headers; };
  res.end = (chunk = '') => { res.body += chunk; res.emit('finish'); };
  return res;
}

test('shopping-product-service validates image signatures, URLs, highlights & specs cleanly', () => {
  // Rejects non-image SVG / HTML payload
  assert.throws(() => parseImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), /PNG, JPEG, or WEBP/i);

  // Validates real PNG magic bytes
  const validPng = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00]).toString('base64');
  const parsed = parseImageDataUrl(`data:image/png;base64,${validPng}`);
  assert.equal(parsed.mime, 'image/png');
  assert.equal(parsed.buffer.length, 9);

  // Spoofed mime vs magic bytes rejected
  assert.throws(() => parseImageDataUrl(`data:image/jpeg;base64,${validPng}`), /signature/i);

  assert.equal(sanitizeImageUrl('https://cdn.example.com/item.webp'), 'https://cdn.example.com/item.webp');
  assert.throws(() => sanitizeImageUrl('javascript:alert(1)'), /http/i);

  assert.deepEqual(normalizeHighlightsInput('ANC 40dB\n40H Battery'), ['ANC 40dB', '40H Battery']);
  assert.deepEqual(normalizeSpecsInput('Bluetooth: v5.3\nDriver: 40mm'), [
    { key: 'Bluetooth', value: 'v5.3' },
    { key: 'Driver', value: '40mm' },
  ]);
});

test('handleSaveShoppingProduct rejects salePrice > MRP and saves full product payload cleanly', async () => {
  const insertedCalls = [];
  const mockDb = {
    async query(sql, params = []) {
      if (sql.includes('INSERT INTO shopping_products')) {
        insertedCalls.push(params);
        return { rows: [{ id: '99999999-9999-4999-8999-999999999999' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const sent = [];
  const { handleSaveShoppingProduct } = createAdminShoppingAddProductPage({
    db: mockDb,
    sendJson: (res, status, data) => sent.push({ status, data }),
    httpError: (m, c) => Object.assign(new Error(m), { statusCode: c }),
  });

  await assert.rejects(
    () => handleSaveShoppingProduct({}, {}, { id: 'admin-1' }, { name: 'Bad Price Item', mrp: '500', salePrice: '900' }),
    /Selling Price cannot be greater than MRP/i,
  );

  await handleSaveShoppingProduct({}, {}, { id: 'admin-1' }, {
    name: 'Pro Smart Watch',
    brand: 'TitanX',
    category: 'Wearables',
    mrp: '4000',
    salePrice: '2000',
    cashbackFlat: '50',
    cashbackPercent: '1',
    gstPercent: '18',
    hsnCode: '85176290',
    stockQty: '25',
    color: 'Black, Silver',
    sizeVariant: '44mm',
    highlights: 'AMOLED Display\nBT Calling',
    specifications: 'Battery: 7 Days',
    primaryImageUrl: 'https://cdn.example.com/watch.jpg',
    isActive: true,
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].status, 201);
  assert.equal(insertedCalls[0][0], 'Pro Smart Watch');
  assert.equal(insertedCalls[0][7], 50); // 50% discount auto-computed!
});

test('Homepage Storefront renders ONLY Admin-added active products (no hardcoded demo products)', async () => {
  const mockDbEmpty = {
    async query() { return { rowCount: 0, rows: [] }; },
  };
  const pageEmpty = createFrontLandingPage({ db: mockDbEmpty, sendJson: () => {} });
  const resEmpty = createMockResponse();
  await pageEmpty.sendFrontLandingPage({}, resEmpty, 'home', null, new URLSearchParams());
  assert.doesNotMatch(resEmpty.body, /Studio ANC Wireless Headphones/);
  assert.match(resEmpty.body, /Store Products Coming Soon/);

  const mockDbWithProducts = {
    async query(sql) {
      if (sql.includes('FROM shopping_products')) {
        return {
          rows: [{
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            name: 'Custom Admin Router 5G',
            slug: 'custom-admin-router-5g',
            sku: 'RTR-5G',
            brand: 'NetPro',
            category: 'Electronics',
            sub_category: 'Routers',
            mrp_minor: '300000',
            sale_price_minor: '150000',
            discount_percent: 50,
            cashback_flat_minor: '5000',
            cashback_percent: 0,
            gst_percent: 18,
            hsn_code: '8517',
            stock_qty: 15,
            min_order_qty: 1,
            max_order_qty: 5,
            unit: 'Piece',
            weight_grams: 400,
            dimensions: '20x15x5 cm',
            color: 'White',
            size_variant: 'Dual Band',
            delivery_charge_minor: '0',
            estimated_delivery_days: 2,
            cod_available: true,
            wallet_pay_allowed: true,
            return_policy: '7 Days',
            warranty_info: '1 Year',
            rating: '4.9',
            review_count: 85,
            badge_text: 'New Arrival',
            short_description: 'Ultra fast dual-band WiFi router',
            full_description: 'Full detail here',
            highlights: ['WiFi 6 Ready'],
            specifications: [{ key: 'Speed', value: '1800 Mbps' }],
            primary_image_url: 'https://cdn.example.com/router.png',
            gallery_images: [],
            has_image_data: false,
            is_featured: true,
            is_active: true,
            sort_order: 1,
            updated_at: new Date(),
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const pageWith = createFrontLandingPage({ db: mockDbWithProducts, sendJson: () => {} });
  const resWith = createMockResponse();
  await pageWith.sendFrontLandingPage({}, resWith, 'home', null, new URLSearchParams());
  assert.match(resWith.body, /Custom Admin Router 5G/);
  assert.match(resWith.body, /50% OFF/);
  assert.match(resWith.body, /Cashback/);
  assert.match(resWith.body, /NetPro/);
  assert.doesNotMatch(resWith.body, /B2C Storefront/);
  assert.doesNotMatch(resWith.body, /Shop Top Deals/);
  assert.match(resWith.body, /id="ecomFilterBar"/);
  assert.match(resWith.body, /id="ecomFilterType"/);
  assert.match(resWith.body, /id="ecomFilterPrice"/);
  assert.match(resWith.body, /id="ecomFilterSort"/);
  assert.doesNotMatch(resWith.body, /Studio ANC Wireless Headphones/);
});

test('Shopping menu splits Add product form and Show products complete catalog cleanly', async () => {
  const shoppingMenu = ADMIN_PANEL_MENU.find((m) => m.label === 'Shopping');
  assert.ok(shoppingMenu);
  assert.ok(shoppingMenu.items.some((s) => s.label === 'Add product' && s.path === '/admin/shopping/add-product'));
  assert.ok(shoppingMenu.items.some((s) => s.label === 'Show products' && s.path === '/admin/shopping/show-products'));

  const sampleRow = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Custom Admin Router 5G',
    slug: 'custom-admin-router-5g',
    sku: 'RTR-5G',
    brand: 'NetPro',
    category: 'Electronics',
    sub_category: 'Routers',
    mrp_minor: '300000',
    sale_price_minor: '150000',
    discount_percent: 50,
    cashback_flat_minor: '5000',
    cashback_percent: 0,
    gst_percent: 18,
    hsn_code: '8517',
    stock_qty: 15,
    min_order_qty: 1,
    max_order_qty: 5,
    unit: 'Piece',
    weight_grams: 400,
    dimensions: '20x15x5 cm',
    color: 'White',
    size_variant: 'Dual Band',
    delivery_charge_minor: '0',
    estimated_delivery_days: 2,
    cod_available: true,
    wallet_pay_allowed: true,
    return_policy: '7 Days Replacement',
    warranty_info: '1 Year Warranty',
    rating: '4.9',
    review_count: 85,
    badge_text: 'New Arrival',
    short_description: 'Ultra fast dual-band WiFi router',
    full_description: 'Full detail here',
    highlights: ['Dual Band Wi-Fi 6', 'Gigabit Ports'],
    specifications: [{ key: 'Ports', value: '4x LAN' }, { key: 'Speed', value: '1800 Mbps' }],
    primary_image_url: '',
    gallery_images: [],
    has_image_data: false,
    is_featured: true,
    is_active: true,
    sort_order: 1,
    updated_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };

  const mockDb = {
    async query(sql) {
      if (sql.includes('WHERE id = $1')) {
        return { rowCount: 1, rows: [sampleRow] };
      }
      if (sql.includes('FROM shopping_products')) {
        return { rowCount: 1, rows: [sampleRow] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const { sendAdminShowProductsPage } = createAdminShoppingShowProductsPage({ db: mockDb });
  const showRes = createMockResponse();
  await sendAdminShowProductsPage({ id: 'adm-1', name: 'Admin' }, showRes, new URLSearchParams());
  assert.equal(showRes.statusCode, 200);
  assert.match(showRes.body, /Custom Admin Router 5G/);
  assert.match(showRes.body, /RTR-5G/);
  assert.match(showRes.body, /8517/);
  assert.match(showRes.body, /18%/);
  assert.match(showRes.body, /1 Year Warranty/);
  assert.match(showRes.body, /7 Days Replacement/);
  assert.match(showRes.body, /id="spDetailModal"/);
  assert.match(showRes.body, /\/admin\/shopping\/add-product\?edit=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/);

  const { sendAdminAddProductPage } = createAdminShoppingAddProductPage({ db: mockDb, sendJson: () => {} });
  const addRes = createMockResponse();
  await sendAdminAddProductPage({ id: 'adm-1', name: 'Admin' }, addRes, new URLSearchParams());
  assert.equal(addRes.statusCode, 200);
  assert.doesNotMatch(addRes.body, /id="spCatalogTable"/);
  assert.match(addRes.body, /\/admin\/shopping\/show-products/);

  const editRes = createMockResponse();
  await sendAdminAddProductPage(
    { id: 'adm-1', name: 'Admin' },
    editRes,
    new URLSearchParams('edit=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  );
  assert.equal(editRes.statusCode, 200);
  assert.match(editRes.body, /value="Custom Admin Router 5G"/);
  assert.match(editRes.body, /value="RTR-5G"/);
});
