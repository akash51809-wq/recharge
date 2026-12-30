'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const {
  PRODUCT_CATEGORIES,
  ensureShoppingProductsSchema,
  serializeProductForStorefront,
} = require('../lib/shopping-product-service');

module.exports = function createAdminShoppingShowProductsPage({ db }) {
  async function sendAdminShowProductsPage(admin, response, searchParams = new URLSearchParams()) {
    await ensureShoppingProductsSchema(db);

    const filterCat = String(searchParams.get('category') || '').trim();
    const res = await db.query(
      `SELECT id, name, slug, sku, brand, category, sub_category, mrp_minor, sale_price_minor,
              discount_percent, cashback_flat_minor, cashback_percent, gst_percent, hsn_code,
              stock_qty, min_order_qty, max_order_qty, unit, weight_grams, dimensions,
              color, size_variant, delivery_charge_minor, estimated_delivery_days,
              cod_available, wallet_pay_allowed, return_policy, warranty_info,
              rating, review_count, badge_text, short_description, full_description,
              highlights, specifications, primary_image_url, gallery_images,
              (primary_image_data IS NOT NULL) AS has_image_data,
              is_featured, is_active, sort_order, updated_at, created_at
       FROM shopping_products
       WHERE deleted_at IS NULL
       ORDER BY sort_order ASC, created_at DESC`,
    ).catch(() => ({ rows: [] }));

    const products = (res.rows || []).map(serializeProductForStorefront);
    const activeCount = products.filter((p) => p.isActive).length;
    const featuredCount = products.filter((p) => p.isFeatured && p.isActive).length;
    const outOfStockCount = products.filter((p) => p.stockQty <= 0).length;

    const catOptions = PRODUCT_CATEGORIES.map((c) => (
      `<option value="${escapeHtml(c.toLowerCase())}"${filterCat.toLowerCase() === c.toLowerCase() ? ' selected' : ''}>${escapeHtml(c)}</option>`
    )).join('');

    const rowsHtml = products.map((p, idx) => {
      const fullJson = escapeHtml(JSON.stringify(p));
      return `
        <tr class="sp-list-row"
            data-cat="${escapeHtml(p.category.toLowerCase())}"
            data-status="${p.isActive ? 'live' : 'hidden'}"
            data-stock="${p.stockQty > 0 ? 'in' : 'out'}">
          <td class="text-center font-weight-bold">${idx + 1}</td>
          <td>
            <div class="sp-prod-cell">
              ${p.imageSrc
                ? `<img src="${escapeHtml(p.imageSrc)}" class="sp-thumb" alt="${escapeHtml(p.name)}">`
                : '<div class="sp-thumb sp-thumb-empty"><i class="fa fa-image"></i></div>'}
              <div style="min-width:190px;max-width:260px;">
                <div class="font-weight-bold text-dark">${escapeHtml(p.name)}</div>
                <div class="small text-muted">
                  ${p.brand ? `<strong>${escapeHtml(p.brand)}</strong> &bull; ` : ''}<code>${escapeHtml(p.sku || '-')}</code>
                  ${p.badgeText ? ` &bull; <span class="badge badge-info">${escapeHtml(p.badgeText)}</span>` : ''}
                  ${p.isFeatured ? ' &bull; <span class="badge badge-warning">Featured</span>' : ''}
                </div>
                ${p.shortDescription ? `<div class="small text-muted text-truncate" style="max-width:250px;" title="${escapeHtml(p.shortDescription)}">${escapeHtml(p.shortDescription)}</div>` : ''}
              </div>
            </div>
          </td>
          <td>
            <span class="badge badge-light border">${escapeHtml(p.category)}</span>
            ${p.subCategory ? `<div class="small text-muted mt-1">${escapeHtml(p.subCategory)}</div>` : ''}
            <div class="small text-muted mt-1">HSN: <code>${escapeHtml(p.hsnCode || '-')}</code> &bull; GST: <strong>${p.gstPercent}%</strong></div>
          </td>
          <td>
            <div class="font-weight-bold text-primary" style="font-size:13px;">&#8377;${escapeHtml(p.salePriceFormatted)}</div>
            <div class="small text-muted"><del>&#8377;${escapeHtml(p.mrpFormatted)}</del> <span class="text-success font-weight-bold">(${p.discountPercent}% OFF)</span></div>
            <div class="small text-success font-weight-bold mt-1">Cashback: &#8377;${escapeHtml(p.cashbackFormatted)} <span class="text-muted font-weight-normal">(₹${escapeHtml(p.cashbackFlatFormatted)} + ${p.cashbackPercent}%)</span></div>
          </td>
          <td>
            <div><span class="badge ${p.stockQty > 0 ? 'badge-success' : 'badge-danger'} px-2">${p.stockQty} ${escapeHtml(p.unit)}</span> <span class="small text-muted">(Qty ${p.minOrderQty}-${p.maxOrderQty})</span></div>
            ${p.color ? `<div class="small text-dark mt-1"><strong>Color:</strong> ${escapeHtml(p.color)}</div>` : ''}
            ${p.sizeVariant ? `<div class="small text-muted"><strong>Variant:</strong> ${escapeHtml(p.sizeVariant)}</div>` : ''}
            <div class="small text-muted">${p.weightGrams > 0 ? `${p.weightGrams}g` : ''}${p.dimensions ? ` &bull; ${escapeHtml(p.dimensions)}` : ''}</div>
          </td>
          <td>
            <div class="small"><strong>Delivery:</strong> ${p.isFreeDelivery ? '<span class="text-success font-weight-bold">Free</span>' : `&#8377;${escapeHtml(p.deliveryChargeFormatted)}`} (${p.estimatedDeliveryDays}d)</div>
            ${p.warrantyInfo ? `<div class="small text-muted"><strong>Warranty:</strong> ${escapeHtml(p.warrantyInfo)}</div>` : ''}
            ${p.returnPolicy ? `<div class="small text-muted"><strong>Return:</strong> ${escapeHtml(p.returnPolicy)}</div>` : ''}
            <div class="small mt-1">
              <span class="badge badge-light border">${p.codAvailable ? 'COD' : 'Prepaid Only'}</span>
              <span class="badge badge-light border">${p.walletPayAllowed ? 'Wallet OK' : 'No Wallet'}</span>
              <span class="text-warning font-weight-bold ml-1">&#9733; ${escapeHtml(p.rating)} (${p.reviewCount})</span>
            </div>
          </td>
          <td class="text-center">
            <button type="button" class="btn btn-xs ${p.isActive ? 'btn-success' : 'btn-secondary'}" data-toggle-prod="${escapeHtml(p.id)}">${p.isActive ? 'Live' : 'Hidden'}</button>
            <div class="small text-muted mt-1">Order #${p.sortOrder}</div>
          </td>
          <td class="text-center" style="white-space:nowrap;">
            <button type="button" class="btn btn-xs btn-primary" data-view-prod="${fullJson}" title="View Complete Details"><i class="fa fa-eye"></i></button>
            <a href="/admin/shopping/add-product?edit=${escapeHtml(p.id)}" class="btn btn-xs btn-info" title="Edit Product"><i class="fa fa-pencil"></i></a>
            <button type="button" class="btn btn-xs btn-danger" data-del-prod="${escapeHtml(p.id)}" title="Delete Product"><i class="fa fa-trash"></i></button>
          </td>
        </tr>`;
    }).join('');

    const extraCss = `
      .sp-wrap { width: 100%; }
      .sp-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
      @media (max-width: 900px) { .sp-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .sp-kpi { padding: 10px 14px; border-left: 4px solid #2563eb; }
      .sp-kpi-lbl { font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase; }
      .sp-kpi-val { font-size: 18px; font-weight: 900; color: #0f2942; }
      .sp-toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; padding: 10px 12px; margin-bottom: 10px; }
      .sp-ctrl { height: 31px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0 9px; font-size: 12px; font-weight: 600; background: #fff; }
      .sp-prod-cell { display: flex; align-items: flex-start; gap: 9px; }
      .sp-thumb { width: 48px; height: 48px; border-radius: 9px; object-fit: cover; border: 1px solid #cbd5e1; background: #fff; flex-shrink: 0; }
      .sp-thumb-empty { display: inline-flex; align-items: center; justify-content: center; color: #94a3b8; background: #f1f5f9; }
      .sp-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .sp-table th { background: #0f2942; color: #fff; padding: 8px 9px; font-size: 11px; text-transform: uppercase; white-space: nowrap; }
      .sp-table td { padding: 7px 9px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
      .sp-list-row:hover { background: #f8fafc; }
      .sp-modal-bg { display: none; position: fixed; inset: 0; z-index: 9999; background: rgba(15,23,42,0.58); backdrop-filter: blur(4px); align-items: center; justify-content: center; padding: 14px; }
      .sp-modal-card { width: 100%; max-width: 720px; max-height: 90vh; overflow: auto; background: #fff; border-radius: 14px; box-shadow: 0 24px 50px rgba(15,23,42,0.32); }
    `;

    const bodyHtml = `
      <div class="sp-wrap">
        <div class="sp-kpis">
          <div class="card-3d sp-kpi"><div class="sp-kpi-lbl">Total Products</div><div class="sp-kpi-val">${products.length}</div></div>
          <div class="card-3d sp-kpi" style="border-left-color:#10b981;"><div class="sp-kpi-lbl">Live on Website</div><div class="sp-kpi-val">${activeCount}</div></div>
          <div class="card-3d sp-kpi" style="border-left-color:#f59e0b;"><div class="sp-kpi-lbl">Featured Deals</div><div class="sp-kpi-val">${featuredCount}</div></div>
          <div class="card-3d sp-kpi" style="border-left-color:#ef4444;"><div class="sp-kpi-lbl">Out of Stock</div><div class="sp-kpi-val">${outOfStockCount}</div></div>
        </div>

        <div class="card-3d sp-toolbar">
          <h5 class="mb-0 font-weight-bold mr-2" style="color:#0f2942;"><i class="fa fa-cubes text-primary mr-1"></i> Website Products Catalog (<span id="spVisibleCnt">${products.length}</span>)</h5>
          <input type="search" id="spSearch" class="sp-ctrl" style="min-width:210px;flex:1 1 210px;" placeholder="Search product, brand, SKU, HSN...">
          <select id="spCatFilter" class="sp-ctrl">
            <option value="">All Categories</option>
            ${catOptions}
          </select>
          <select id="spStatusFilter" class="sp-ctrl">
            <option value="">All Status</option>
            <option value="live">Live Only</option>
            <option value="hidden">Hidden Only</option>
          </select>
          <select id="spStockFilter" class="sp-ctrl">
            <option value="">All Stock</option>
            <option value="in">In Stock</option>
            <option value="out">Out of Stock</option>
          </select>
          <a href="/admin/shopping/add-product" class="btn btn-primary btn-sm font-weight-bold"><i class="fa fa-plus mr-1"></i> Add Product</a>
        </div>

        <div class="card-3d" style="overflow-x:auto;padding:0;">
          <table class="sp-table" id="spShowTable">
            <thead>
              <tr>
                <th style="width:40px;text-align:center;">#</th>
                <th>Product, Brand &amp; Summary</th>
                <th>Category &amp; Tax</th>
                <th>Price, MRP &amp; Cashback</th>
                <th>Stock &amp; Variants</th>
                <th>Delivery, Policy &amp; Rating</th>
                <th class="text-center">Status</th>
                <th class="text-center">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml || '<tr><td colspan="8" class="text-center py-4 text-muted">No products added yet. Click <strong>+ Add Product</strong> to publish products to the website.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="sp-modal-bg" id="spDetailModal">
        <div class="sp-modal-card">
          <div style="background:#0f2942;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;position:sticky;top:0;">
            <strong id="spMdTitle"><i class="fa fa-cube mr-1"></i> Product Full Details</strong>
            <button type="button" id="spMdClose" style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;line-height:1;">&times;</button>
          </div>
          <div id="spMdBody" style="padding:16px;"></div>
        </div>
      </div>

      <script>
        (function () {
          var searchEl = document.getElementById('spSearch');
          var catEl = document.getElementById('spCatFilter');
          var statusEl = document.getElementById('spStatusFilter');
          var stockEl = document.getElementById('spStockFilter');
          var cntEl = document.getElementById('spVisibleCnt');

          function applyFilter() {
            var q = String((searchEl && searchEl.value) || '').trim().toLowerCase();
            var cat = String((catEl && catEl.value) || '').trim().toLowerCase();
            var st = String((statusEl && statusEl.value) || '').trim().toLowerCase();
            var sk = String((stockEl && stockEl.value) || '').trim().toLowerCase();
            var shown = 0;
            document.querySelectorAll('#spShowTable tbody tr.sp-list-row').forEach(function (tr) {
              var okQ = !q || tr.textContent.toLowerCase().indexOf(q) !== -1;
              var okC = !cat || tr.getAttribute('data-cat') === cat;
              var okSt = !st || tr.getAttribute('data-status') === st;
              var okSk = !sk || tr.getAttribute('data-stock') === sk;
              var vis = okQ && okC && okSt && okSk;
              tr.style.display = vis ? '' : 'none';
              if (vis) shown += 1;
            });
            if (cntEl) cntEl.textContent = String(shown);
          }

          if (searchEl) searchEl.addEventListener('input', applyFilter);
          if (catEl) catEl.addEventListener('change', applyFilter);
          if (statusEl) statusEl.addEventListener('change', applyFilter);
          if (stockEl) stockEl.addEventListener('change', applyFilter);
          applyFilter();

          document.querySelectorAll('[data-toggle-prod]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.getAttribute('data-toggle-prod');
              var res = await fetch('/api/admin/shopping/products/' + encodeURIComponent(id) + '/toggle', {
                method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
              });
              if (res.ok) window.location.reload();
            });
          });

          document.querySelectorAll('[data-del-prod]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              if (!window.confirm('Delete this product from Admin & Website storefront?')) return;
              var id = btn.getAttribute('data-del-prod');
              var res = await fetch('/api/admin/shopping/products/' + encodeURIComponent(id) + '/delete', {
                method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
              });
              if (res.ok) window.location.reload();
            });
          });

          var md = document.getElementById('spDetailModal');
          var mdTitle = document.getElementById('spMdTitle');
          var mdBody = document.getElementById('spMdBody');
          document.getElementById('spMdClose')?.addEventListener('click', function () { md.style.display = 'none'; });
          md?.addEventListener('click', function (ev) { if (ev.target === md) md.style.display = 'none'; });

          document.querySelectorAll('[data-view-prod]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                var p = JSON.parse(btn.getAttribute('data-view-prod'));
                mdTitle.textContent = p.name || 'Product Details';
                var hl = (p.highlights || []).map(function (h) { return '<li>' + String(h).replace(/</g, '&lt;') + '</li>'; }).join('');
                var sp = (p.specifications || []).map(function (s) { return '<tr><td class="text-muted" style="width:38%;padding:4px 6px;border-bottom:1px solid #e2e8f0;">' + String(s.key).replace(/</g, '&lt;') + '</td><td style="padding:4px 6px;border-bottom:1px solid #e2e8f0;font-weight:700;">' + String(s.value).replace(/</g, '&lt;') + '</td></tr>'; }).join('');
                mdBody.innerHTML =
                  '<div style="display:grid;grid-template-columns:160px 1fr;gap:14px;align-items:start;">' +
                    (p.imageSrc ? '<img src="' + p.imageSrc.replace(/"/g, '&quot;') + '" style="width:160px;height:160px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;">' : '<div style="width:160px;height:160px;background:#f1f5f9;border-radius:10px;"></div>') +
                    '<div style="font-size:12.5px;line-height:1.65;">' +
                      '<div><strong>Brand:</strong> ' + (p.brand || '-') + ' | <strong>SKU:</strong> <code>' + (p.sku || '-') + '</code> | <strong>HSN:</strong> <code>' + (p.hsnCode || '-') + '</code></div>' +
                      '<div><strong>Category:</strong> ' + p.category + (p.subCategory ? (' &rarr; ' + p.subCategory) : '') + '</div>' +
                      '<div><strong>Price:</strong> <strong class="text-primary">&#8377;' + p.salePriceFormatted + '</strong> <del>&#8377;' + p.mrpFormatted + '</del> (' + p.discountPercent + '% OFF) | <strong>GST:</strong> ' + p.gstPercent + '%</div>' +
                      '<div><strong>Cashback:</strong> &#8377;' + p.cashbackFormatted + ' (Flat ₹' + p.cashbackFlatFormatted + ' + ' + p.cashbackPercent + '%)</div>' +
                      '<div><strong>Stock:</strong> ' + p.stockQty + ' ' + p.unit + ' (Min ' + p.minOrderQty + ', Max ' + p.maxOrderQty + ')</div>' +
                      '<div><strong>Colors:</strong> ' + (p.color || '-') + ' | <strong>Variant:</strong> ' + (p.sizeVariant || '-') + '</div>' +
                      '<div><strong>Weight/Dims:</strong> ' + p.weightGrams + 'g | ' + (p.dimensions || '-') + '</div>' +
                      '<div><strong>Delivery:</strong> ' + (p.isFreeDelivery ? 'Free' : ('₹' + p.deliveryChargeFormatted)) + ' (' + p.estimatedDeliveryDays + 'd) | <strong>Return:</strong> ' + (p.returnPolicy || '-') + ' | <strong>Warranty:</strong> ' + (p.warrantyInfo || '-') + '</div>' +
                    '</div>' +
                  '</div>' +
                  (p.shortDescription ? '<div class="mt-3"><strong>Short Description:</strong><div class="small text-dark">' + String(p.shortDescription).replace(/</g, '&lt;') + '</div></div>' : '') +
                  (p.fullDescription ? '<div class="mt-2"><strong>Full Description:</strong><div class="small text-muted">' + String(p.fullDescription).replace(/</g, '&lt;') + '</div></div>' : '') +
                  (hl ? '<div class="mt-2"><strong>Highlights:</strong><ul class="small mb-0 pl-3">' + hl + '</ul></div>' : '') +
                  (sp ? '<div class="mt-2"><strong>Specifications:</strong><table style="width:100%;font-size:12px;border-collapse:collapse;">' + sp + '</table></div>' : '') +
                  '<div class="mt-3 text-right"><a href="/admin/shopping/add-product?edit=' + encodeURIComponent(p.id) + '" class="btn btn-info btn-sm font-weight-bold"><i class="fa fa-pencil mr-1"></i> Edit This Product</a></div>';
                md.style.display = 'flex';
              } catch (_) {}
            });
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Show Products - Shopping Admin',
      activePath: '/admin/shopping/show-products',
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
    });

    response.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    response.end(html);
  }

  return { sendAdminShowProductsPage };
};
