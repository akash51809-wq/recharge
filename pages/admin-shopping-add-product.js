'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const {
  PRODUCT_CATEGORIES,
  slugifyProductName,
  parseImageDataUrl,
  sanitizeImageUrl,
  ensureShoppingProductsSchema,
  serializeProductForStorefront,
  normalizeHighlightsInput,
  normalizeSpecsInput,
  normalizeGalleryInput,
  generateSkuSuffix,
} = require('../lib/shopping-product-service');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

module.exports = function createAdminShoppingAddProductPage({ db, sendJson, httpError }) {
  async function sendAdminAddProductPage(admin, response, searchParams = new URLSearchParams()) {
    await ensureShoppingProductsSchema(db);

    const editId = String(searchParams.get('edit') || '').trim();
    let editProduct = null;
    if (UUID_REGEX.test(editId)) {
      const editRes = await db.query(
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
         WHERE id = $1 AND deleted_at IS NULL
         LIMIT 1`,
        [editId],
      ).catch(() => ({ rowCount: 0, rows: [] }));
      if (editRes && Array.isArray(editRes.rows) && editRes.rows.length > 0) {
        editProduct = serializeProductForStorefront(editRes.rows[0]);
      }
    }

    const ep = editProduct;
    const epHighlights = ep ? (ep.highlights || []).join('\n') : '';
    const epSpecs = ep ? (ep.specifications || []).map((s) => `${s.key}: ${s.value}`).join('\n') : '';
    const epGallery = ep ? (ep.galleryImages || []).join('\n') : '';
    const epImgUrl = ep && ep.imageSrc && ep.imageSrc.startsWith('http') ? ep.imageSrc : '';

    const categoryOpts = PRODUCT_CATEGORIES.map((c) => (
      `<option value="${escapeHtml(c)}"${ep && ep.category === c ? ' selected' : ''}>${escapeHtml(c)}</option>`
    )).join('');

    const extraCss = `
      .sp-wrap { width: 100%; }
      .sp-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; }
      @media (max-width: 900px) { .sp-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .sp-kpi { padding: 10px 14px; border-left: 4px solid #2563eb; }
      .sp-kpi-lbl { font-size: 11px; font-weight: 800; color: #64748b; text-transform: uppercase; }
      .sp-kpi-val { font-size: 18px; font-weight: 900; color: #0f2942; }
      .sp-card { padding: 14px 16px; margin-bottom: 12px; }
      .sp-sec-hd { font-size: 13.5px; font-weight: 800; color: #0f2942; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1px solid #e2e8f0; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
      .sp-form-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 9px; }
      @media (max-width: 1100px) { .sp-form-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 600px) { .sp-form-grid { grid-template-columns: 1fr; } }
      .sp-fg-2 { grid-column: span 2; }
      .sp-fg-4 { grid-column: span 4; }
      @media (max-width: 1100px) { .sp-fg-4 { grid-column: span 2; } }
      @media (max-width: 600px) { .sp-fg-2, .sp-fg-4 { grid-column: span 1; } }
      .sp-lbl { display: block; font-size: 11px; font-weight: 800; color: #334155; margin-bottom: 3px; }
      .sp-ctrl { width: 100%; height: 32px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 0 9px; font-size: 12px; font-weight: 600; background: #fff; }
      .sp-area { width: 100%; min-height: 58px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 6px 9px; font-size: 12px; font-weight: 600; }
      .sp-img-preview { width: 58px; height: 58px; border-radius: 10px; border: 1px solid #cbd5e1; object-fit: cover; background: #f8fafc; }
      .sp-prod-cell { display: flex; align-items: center; gap: 8px; }
      .sp-thumb { width: 38px; height: 38px; border-radius: 8px; object-fit: cover; border: 1px solid #cbd5e1; background: #fff; }
      .sp-thumb-empty { display: inline-flex; align-items: center; justify-content: center; color: #94a3b8; background: #f1f5f9; }
      .sp-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .sp-table th { background: #0f2942; color: #fff; padding: 7px 8px; font-size: 11px; text-transform: uppercase; white-space: nowrap; }
      .sp-table td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
      .sp-checks { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; padding: 6px 0; font-size: 12px; font-weight: 700; }
    `;

    const bodyHtml = `
      <div class="sp-wrap">
        <div class="card-3d sp-card">
          <div class="sp-sec-hd">
            <span id="spFormHeading"><i class="fa ${ep ? 'fa-pencil' : 'fa-plus-circle'} text-primary mr-1"></i> ${ep ? `Edit Product: ${escapeHtml(ep.name)}` : 'Add New Product (Appears Directly on Website Storefront)'}</span>
            <div style="display:flex;gap:8px;align-items:center;">
              <a href="/admin/shopping/show-products" class="btn btn-outline-primary btn-xs font-weight-bold"><i class="fa fa-cubes mr-1"></i> Show Products</a>
              <button type="button" id="spResetBtn" class="btn btn-outline-secondary btn-xs font-weight-bold"><i class="fa fa-refresh"></i> Reset</button>
            </div>
          </div>

          <form id="spProductForm" autocomplete="off">
            <input type="hidden" id="spId" value="${ep ? escapeHtml(ep.id) : ''}">
            <input type="hidden" id="spImageBase64">
            <div class="sp-form-grid">
              <div class="sp-fg-2">
                <label class="sp-lbl" for="spName">Product Name / Title *</label>
                <input id="spName" type="text" class="sp-ctrl" required value="${ep ? escapeHtml(ep.name) : ''}" placeholder="e.g. Studio ANC Wireless Headphones">
              </div>
              <div>
                <label class="sp-lbl" for="spBrand">Brand Name</label>
                <input id="spBrand" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.brand) : ''}" placeholder="e.g. Sony, Boat, Samsung">
              </div>
              <div>
                <label class="sp-lbl" for="spSku">SKU / Product Code</label>
                <input id="spSku" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.sku) : ''}" placeholder="Auto-generated if blank">
              </div>

              <div>
                <label class="sp-lbl" for="spCategory">Category *</label>
                <select id="spCategory" class="sp-ctrl">${categoryOpts}</select>
              </div>
              <div>
                <label class="sp-lbl" for="spSubCategory">Sub-Category</label>
                <input id="spSubCategory" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.subCategory) : ''}" placeholder="e.g. Headphones, Smart Watches">
              </div>
              <div>
                <label class="sp-lbl" for="spMrp">MRP (&#8377;) *</label>
                <input id="spMrp" type="number" step="0.01" min="1" class="sp-ctrl" required value="${ep ? escapeHtml(ep.mrpFormatted) : ''}" placeholder="e.g. 2999">
              </div>
              <div>
                <label class="sp-lbl" for="spSalePrice">Selling Price (&#8377;) * <span id="spOffBadge" class="text-success"></span></label>
                <input id="spSalePrice" type="number" step="0.01" min="1" class="sp-ctrl" required value="${ep ? escapeHtml(ep.salePriceFormatted) : ''}" placeholder="e.g. 1299">
              </div>

              <div>
                <label class="sp-lbl" for="spCbFlat">Cashback Flat (&#8377;)</label>
                <input id="spCbFlat" type="number" step="0.01" min="0" class="sp-ctrl" value="${ep ? escapeHtml(ep.cashbackFlatFormatted) : '0'}">
              </div>
              <div>
                <label class="sp-lbl" for="spCbPct">Cashback (%)</label>
                <input id="spCbPct" type="number" step="0.01" min="0" max="100" class="sp-ctrl" value="${ep ? escapeHtml(String(ep.cashbackPercent)) : '0'}">
              </div>
              <div>
                <label class="sp-lbl" for="spGst">GST Tax (%)</label>
                <select id="spGst" class="sp-ctrl">
                  <option value="0"${ep && Number(ep.gstPercent) === 0 ? ' selected' : ''}>0% (Exempt)</option>
                  <option value="5"${ep && Number(ep.gstPercent) === 5 ? ' selected' : ''}>5%</option>
                  <option value="12"${ep && Number(ep.gstPercent) === 12 ? ' selected' : ''}>12%</option>
                  <option value="18"${!ep || Number(ep.gstPercent) === 18 ? ' selected' : ''}>18%</option>
                  <option value="28"${ep && Number(ep.gstPercent) === 28 ? ' selected' : ''}>28%</option>
                </select>
              </div>
              <div>
                <label class="sp-lbl" for="spHsn">HSN Code</label>
                <input id="spHsn" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.hsnCode) : ''}" placeholder="e.g. 85183000">
              </div>

              <div>
                <label class="sp-lbl" for="spStock">Stock Quantity *</label>
                <input id="spStock" type="number" min="0" class="sp-ctrl" value="${ep ? String(ep.stockQty) : '50'}">
              </div>
              <div>
                <label class="sp-lbl" for="spMinQty">Min Order Qty</label>
                <input id="spMinQty" type="number" min="1" class="sp-ctrl" value="${ep ? String(ep.minOrderQty) : '1'}">
              </div>
              <div>
                <label class="sp-lbl" for="spMaxQty">Max Order Qty</label>
                <input id="spMaxQty" type="number" min="1" class="sp-ctrl" value="${ep ? String(ep.maxOrderQty) : '5'}">
              </div>
              <div>
                <label class="sp-lbl" for="spUnit">Unit (Piece / Pack / Kg)</label>
                <input id="spUnit" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.unit) : 'Piece'}">
              </div>

              <div>
                <label class="sp-lbl" for="spColor">Colors (comma separated)</label>
                <input id="spColor" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.color) : ''}" placeholder="e.g. Black, Midnight Blue">
              </div>
              <div>
                <label class="sp-lbl" for="spSize">Size / Variants</label>
                <input id="spSize" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.sizeVariant) : ''}" placeholder="e.g. Standard, M, L, XL">
              </div>
              <div>
                <label class="sp-lbl" for="spWeight">Weight (grams)</label>
                <input id="spWeight" type="number" min="0" class="sp-ctrl" value="${ep ? String(ep.weightGrams) : '250'}">
              </div>
              <div>
                <label class="sp-lbl" for="spDimensions">Dimensions (L x W x H)</label>
                <input id="spDimensions" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.dimensions) : ''}" placeholder="e.g. 18 x 15 x 8 cm">
              </div>

              <div>
                <label class="sp-lbl" for="spDeliveryCharge">Delivery Charge (&#8377;, 0 = Free)</label>
                <input id="spDeliveryCharge" type="number" step="0.01" min="0" class="sp-ctrl" value="${ep ? escapeHtml(ep.deliveryChargeFormatted) : '0'}">
              </div>
              <div>
                <label class="sp-lbl" for="spDeliveryDays">Est. Delivery (Days)</label>
                <input id="spDeliveryDays" type="number" min="0" class="sp-ctrl" value="${ep ? String(ep.estimatedDeliveryDays) : '3'}">
              </div>
              <div>
                <label class="sp-lbl" for="spReturnPolicy">Return / Replacement Policy</label>
                <input id="spReturnPolicy" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.returnPolicy) : '7 Days Easy Replacement'}">
              </div>
              <div>
                <label class="sp-lbl" for="spWarranty">Warranty Info</label>
                <input id="spWarranty" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.warrantyInfo) : ''}" placeholder="e.g. 1 Year Brand Warranty">
              </div>

              <div>
                <label class="sp-lbl" for="spRating">Display Rating (0 - 5)</label>
                <input id="spRating" type="number" step="0.1" min="0" max="5" class="sp-ctrl" value="${ep ? escapeHtml(ep.rating) : '4.8'}">
              </div>
              <div>
                <label class="sp-lbl" for="spReviews">Review Count</label>
                <input id="spReviews" type="number" min="0" class="sp-ctrl" value="${ep ? String(ep.reviewCount) : '120'}">
              </div>
              <div>
                <label class="sp-lbl" for="spBadge">Promo Badge Label</label>
                <input id="spBadge" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.badgeText) : ''}" placeholder="e.g. Best Seller / Hot Deal">
              </div>
              <div>
                <label class="sp-lbl" for="spSortOrder">Sort Priority (Lower First)</label>
                <input id="spSortOrder" type="number" min="0" class="sp-ctrl" value="${ep ? String(ep.sortOrder) : '100'}">
              </div>

              <div class="sp-fg-2">
                <label class="sp-lbl" for="spImageFile">Upload Primary Product Image (PNG/JPG/WEBP, max 2MB)</label>
                <div style="display:flex;gap:8px;align-items:center;">
                  <img id="spImgPreview" src="${ep && ep.imageSrc ? escapeHtml(ep.imageSrc) : ''}" class="sp-img-preview" style="${ep && ep.imageSrc ? 'display:inline-block;' : 'display:none;'}" alt="">
                  <input id="spImageFile" type="file" accept="image/png,image/jpeg,image/webp" class="sp-ctrl" style="padding:4px 8px;">
                </div>
              </div>
              <div class="sp-fg-2">
                <label class="sp-lbl" for="spImageUrl">Or Image URL (https://...)</label>
                <input id="spImageUrl" type="url" class="sp-ctrl" value="${escapeHtml(epImgUrl)}" placeholder="https://example.com/product.jpg">
              </div>

              <div class="sp-fg-2">
                <label class="sp-lbl" for="spShortDesc">Short Description</label>
                <input id="spShortDesc" type="text" class="sp-ctrl" value="${ep ? escapeHtml(ep.shortDescription) : ''}" placeholder="Quick 1-line summary shown in product modal">
              </div>
              <div class="sp-fg-2">
                <label class="sp-lbl" for="spGallery">Extra Gallery Image URLs (one per line)</label>
                <input id="spGallery" type="text" class="sp-ctrl" value="${escapeHtml(epGallery)}" placeholder="https://.../img2.jpg, https://.../img3.jpg">
              </div>

              <div class="sp-fg-2">
                <label class="sp-lbl" for="spHighlights">Key Highlights (one bullet per line)</label>
                <textarea id="spHighlights" class="sp-area" placeholder="Active Noise Cancellation 40dB&#10;40 Hours Battery Playback&#10;Type-C Fast Charging">${escapeHtml(epHighlights)}</textarea>
              </div>
              <div class="sp-fg-2">
                <label class="sp-lbl" for="spSpecs">Technical Specifications (Key: Value per line)</label>
                <textarea id="spSpecs" class="sp-area" placeholder="Bluetooth: v5.3&#10;Driver Size: 40mm&#10;Charging Time: 1.5 Hours">${escapeHtml(epSpecs)}</textarea>
              </div>

              <div class="sp-fg-4">
                <label class="sp-lbl" for="spFullDesc">Full Product Description</label>
                <textarea id="spFullDesc" class="sp-area" placeholder="Complete product description visible to buyers...">${ep ? escapeHtml(ep.fullDescription) : ''}</textarea>
              </div>
            </div>

            <div class="sp-checks">
              <label class="mb-0"><input id="spActive" type="checkbox"${!ep || ep.isActive ? ' checked' : ''}> Live on Website</label>
              <label class="mb-0"><input id="spFeatured" type="checkbox"${ep && ep.isFeatured ? ' checked' : ''}> Featured Deal</label>
              <label class="mb-0"><input id="spCod" type="checkbox"${!ep || ep.codAvailable ? ' checked' : ''}> Cash on Delivery (COD)</label>
              <label class="mb-0"><input id="spWalletPay" type="checkbox"${!ep || ep.walletPayAllowed ? ' checked' : ''}> Allow Wallet Payment</label>
            </div>

            <div class="d-flex justify-content-between align-items-center mt-2">
              <span id="spSaveMsg" class="small font-weight-bold"></span>
              <button type="submit" id="spSubmitBtn" class="btn btn-primary btn-sm px-4 font-weight-bold">
                <i class="fa fa-save mr-1"></i> ${ep ? 'Update Product' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <script>
        (function () {
          var form = document.getElementById('spProductForm');
          var msgEl = document.getElementById('spSaveMsg');
          var mrpIn = document.getElementById('spMrp');
          var saleIn = document.getElementById('spSalePrice');
          var offBadge = document.getElementById('spOffBadge');
          var fileIn = document.getElementById('spImageFile');
          var b64In = document.getElementById('spImageBase64');
          var urlIn = document.getElementById('spImageUrl');
          var prevImg = document.getElementById('spImgPreview');

          function updateDiscountPreview() {
            var m = Number(mrpIn.value || 0);
            var s = Number(saleIn.value || 0);
            if (m > 0 && s > 0 && m >= s) {
              offBadge.textContent = '(' + Math.round(((m - s) / m) * 100) + '% OFF)';
            } else {
              offBadge.textContent = '';
            }
          }
          mrpIn.addEventListener('input', updateDiscountPreview);
          saleIn.addEventListener('input', updateDiscountPreview);

          fileIn.addEventListener('change', function () {
            var file = fileIn.files && fileIn.files[0];
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
              alert('Image size must be under 2 MB.');
              fileIn.value = '';
              return;
            }
            var reader = new FileReader();
            reader.onload = function () {
              b64In.value = String(reader.result || '');
              prevImg.src = b64In.value;
              prevImg.style.display = 'inline-block';
            };
            reader.readAsDataURL(file);
          });

          urlIn.addEventListener('input', function () {
            if (urlIn.value && !b64In.value) {
              prevImg.src = urlIn.value;
              prevImg.style.display = 'inline-block';
            }
          });

          document.getElementById('spResetBtn').addEventListener('click', function () {
            form.reset();
            document.getElementById('spId').value = '';
            b64In.value = '';
            prevImg.style.display = 'none';
            document.getElementById('spFormHeading').innerHTML = '<i class="fa fa-plus-circle text-primary mr-1"></i> Add Product (Appears Directly on Website Storefront)';
            document.getElementById('spSubmitBtn').innerHTML = '<i class="fa fa-save mr-1"></i> Save Product';
            msgEl.textContent = '';
            updateDiscountPreview();
          });

          document.querySelectorAll('[data-edit-prod]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var p = JSON.parse(btn.getAttribute('data-edit-prod'));
              document.getElementById('spId').value = p.id || '';
              document.getElementById('spName').value = p.name || '';
              document.getElementById('spBrand').value = p.brand || '';
              document.getElementById('spSku').value = p.sku || '';
              document.getElementById('spCategory').value = p.category || 'Electronics';
              document.getElementById('spSubCategory').value = p.subCategory || '';
              mrpIn.value = p.mrp || '';
              saleIn.value = p.salePrice || '';
              document.getElementById('spCbFlat').value = p.cashbackFlat || '0';
              document.getElementById('spCbPct').value = p.cashbackPercent || '0';
              document.getElementById('spGst').value = String(p.gstPercent ?? 18);
              document.getElementById('spHsn').value = p.hsnCode || '';
              document.getElementById('spStock').value = String(p.stockQty ?? 0);
              document.getElementById('spMinQty').value = String(p.minOrderQty ?? 1);
              document.getElementById('spMaxQty').value = String(p.maxOrderQty ?? 10);
              document.getElementById('spUnit').value = p.unit || 'Piece';
              document.getElementById('spColor').value = p.color || '';
              document.getElementById('spSize').value = p.sizeVariant || '';
              document.getElementById('spWeight').value = String(p.weightGrams ?? 0);
              document.getElementById('spDimensions').value = p.dimensions || '';
              document.getElementById('spDeliveryCharge').value = p.deliveryCharge || '0';
              document.getElementById('spDeliveryDays').value = String(p.estimatedDeliveryDays ?? 3);
              document.getElementById('spReturnPolicy').value = p.returnPolicy || '';
              document.getElementById('spWarranty').value = p.warrantyInfo || '';
              document.getElementById('spRating').value = p.rating || '4.5';
              document.getElementById('spReviews').value = String(p.reviewCount ?? 0);
              document.getElementById('spBadge').value = p.badgeText || '';
              document.getElementById('spSortOrder').value = String(p.sortOrder ?? 100);
              urlIn.value = p.imageUrl || '';
              b64In.value = '';
              if (p.currentImagePreview) {
                prevImg.src = p.currentImagePreview;
                prevImg.style.display = 'inline-block';
              } else {
                prevImg.style.display = 'none';
              }
              document.getElementById('spShortDesc').value = p.shortDescription || '';
              document.getElementById('spGallery').value = p.galleryText || '';
              document.getElementById('spHighlights').value = p.highlightsText || '';
              document.getElementById('spSpecs').value = p.specsText || '';
              document.getElementById('spFullDesc').value = p.fullDescription || '';
              document.getElementById('spActive').checked = p.isActive !== false;
              document.getElementById('spFeatured').checked = Boolean(p.isFeatured);
              document.getElementById('spCod').checked = p.codAvailable !== false;
              document.getElementById('spWalletPay').checked = p.walletPayAllowed !== false;
              document.getElementById('spFormHeading').innerHTML = '<i class="fa fa-pencil text-primary mr-1"></i> Edit Product: ' + (p.name || '');
              document.getElementById('spSubmitBtn').innerHTML = '<i class="fa fa-save mr-1"></i> Update Product';
              updateDiscountPreview();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            });
          });

          form.addEventListener('submit', async function (ev) {
            ev.preventDefault();
            var btn = document.getElementById('spSubmitBtn');
            var payload = {
              id: document.getElementById('spId').value || '',
              name: document.getElementById('spName').value,
              brand: document.getElementById('spBrand').value,
              sku: document.getElementById('spSku').value,
              category: document.getElementById('spCategory').value,
              subCategory: document.getElementById('spSubCategory').value,
              mrp: mrpIn.value,
              salePrice: saleIn.value,
              cashbackFlat: document.getElementById('spCbFlat').value,
              cashbackPercent: document.getElementById('spCbPct').value,
              gstPercent: document.getElementById('spGst').value,
              hsnCode: document.getElementById('spHsn').value,
              stockQty: document.getElementById('spStock').value,
              minOrderQty: document.getElementById('spMinQty').value,
              maxOrderQty: document.getElementById('spMaxQty').value,
              unit: document.getElementById('spUnit').value,
              color: document.getElementById('spColor').value,
              sizeVariant: document.getElementById('spSize').value,
              weightGrams: document.getElementById('spWeight').value,
              dimensions: document.getElementById('spDimensions').value,
              deliveryCharge: document.getElementById('spDeliveryCharge').value,
              estimatedDeliveryDays: document.getElementById('spDeliveryDays').value,
              returnPolicy: document.getElementById('spReturnPolicy').value,
              warrantyInfo: document.getElementById('spWarranty').value,
              rating: document.getElementById('spRating').value,
              reviewCount: document.getElementById('spReviews').value,
              badgeText: document.getElementById('spBadge').value,
              sortOrder: document.getElementById('spSortOrder').value,
              primaryImageBase64: b64In.value,
              primaryImageUrl: urlIn.value,
              shortDescription: document.getElementById('spShortDesc').value,
              galleryImages: document.getElementById('spGallery').value,
              highlights: document.getElementById('spHighlights').value,
              specifications: document.getElementById('spSpecs').value,
              fullDescription: document.getElementById('spFullDesc').value,
              isActive: document.getElementById('spActive').checked,
              isFeatured: document.getElementById('spFeatured').checked,
              codAvailable: document.getElementById('spCod').checked,
              walletPayAllowed: document.getElementById('spWalletPay').checked,
            };
            btn.disabled = true;
            msgEl.style.color = '#0284c7';
            msgEl.textContent = 'Saving product...';
            try {
              var res = await fetch('/api/admin/shopping/products/save', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              });
              var data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Could not save product.');
              msgEl.style.color = '#059669';
              msgEl.textContent = data.message || 'Product saved!';
              setTimeout(function () { window.location.assign('/admin/shopping/show-products'); }, 450);
            } catch (err) {
              msgEl.style.color = '#dc2626';
              msgEl.textContent = err.message;
              btn.disabled = false;
            }
          });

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
              if (!window.confirm('Remove this product from Admin & Website store?')) return;
              var id = btn.getAttribute('data-del-prod');
              var res = await fetch('/api/admin/shopping/products/' + encodeURIComponent(id) + '/delete', {
                method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
              });
              if (res.ok) window.location.reload();
            });
          });

          var searchEl = document.getElementById('spSearch');
          if (searchEl) {
            searchEl.addEventListener('input', function () {
              var q = String(searchEl.value || '').trim().toLowerCase();
              document.querySelectorAll('#spCatalogTable tbody tr.sp-row').forEach(function (tr) {
                tr.style.display = (!q || tr.textContent.toLowerCase().indexOf(q) !== -1) ? '' : 'none';
              });
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Add Product - Shopping Admin',
      activePath: '/admin/shopping/add-product',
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

  async function handleSaveShoppingProduct(request, response, admin, input = {}) {
    await ensureShoppingProductsSchema(db);
    const id = String(input.id || '').trim();
    const name = String(input.name || '').trim();
    if (!name || name.length < 2 || name.length > 180) {
      throw httpError('Product Name must be between 2 and 180 characters.', 400);
    }

    const mrpNum = Number(input.mrp || 0);
    const saleNum = Number(input.salePrice || 0);
    if (!Number.isFinite(mrpNum) || mrpNum <= 0) throw httpError('Valid positive MRP is required.', 400);
    if (!Number.isFinite(saleNum) || saleNum <= 0) throw httpError('Valid positive Selling Price is required.', 400);
    if (saleNum > mrpNum) throw httpError('Selling Price cannot be greater than MRP.', 400);

    const mrpMinor = Math.round(mrpNum * 100);
    const saleMinor = Math.round(saleNum * 100);
    const discountPercent = Number((((mrpMinor - saleMinor) / mrpMinor) * 100).toFixed(2));

    const cbFlatNum = Number(input.cashbackFlat || 0);
    if (!Number.isFinite(cbFlatNum) || cbFlatNum < 0) throw httpError('Cashback Flat must be 0 or greater.', 400);
    const cashbackFlatMinor = Math.round(cbFlatNum * 100);

    const cbPctNum = Number(input.cashbackPercent || 0);
    if (!Number.isFinite(cbPctNum) || cbPctNum < 0 || cbPctNum > 100) throw httpError('Cashback % must be 0 to 100.', 400);

    const gstNum = Number(input.gstPercent ?? 18);
    if (!Number.isFinite(gstNum) || gstNum < 0 || gstNum > 100) throw httpError('GST % must be 0 to 100.', 400);

    const stockQty = Math.max(0, Math.floor(Number(input.stockQty || 0)));
    const minOrderQty = Math.max(1, Math.floor(Number(input.minOrderQty || 1)));
    const maxOrderQty = Math.max(minOrderQty, Math.floor(Number(input.maxOrderQty || 10)));
    const weightGrams = Math.max(0, Math.floor(Number(input.weightGrams || 0)));
    const deliveryChargeNum = Math.max(0, Number(input.deliveryCharge || 0));
    const deliveryChargeMinor = Math.round(deliveryChargeNum * 100);
    const estDays = Math.max(0, Math.floor(Number(input.estimatedDeliveryDays || 3)));
    const ratingNum = Math.min(5, Math.max(0, Number(input.rating ?? 4.5)));
    const reviewCount = Math.max(0, Math.floor(Number(input.reviewCount || 0)));
    const sortOrder = Math.max(0, Math.floor(Number(input.sortOrder ?? 100)));

    const category = PRODUCT_CATEGORIES.includes(input.category) ? input.category : (String(input.category || 'Electronics').trim() || 'Electronics');
    const slug = `${slugifyProductName(name)}-${generateSkuSuffix().toLowerCase()}`;
    const sku = String(input.sku || '').trim() || `SKU-${generateSkuSuffix()}`;
    const imgParsed = parseImageDataUrl(input.primaryImageBase64);
    const imgUrl = sanitizeImageUrl(input.primaryImageUrl);
    const highlights = normalizeHighlightsInput(input.highlights);
    const specifications = normalizeSpecsInput(input.specifications);
    const galleryImages = normalizeGalleryInput(input.galleryImages);

    const baseParams = [
      name,
      sku,
      String(input.brand || '').trim(),
      category,
      String(input.subCategory || '').trim(),
      String(mrpMinor),
      String(saleMinor),
      discountPercent,
      String(cashbackFlatMinor),
      Number(cbPctNum.toFixed(2)),
      Number(gstNum.toFixed(2)),
      String(input.hsnCode || '').trim(),
      stockQty,
      minOrderQty,
      maxOrderQty,
      String(input.unit || 'Piece').trim() || 'Piece',
      weightGrams,
      String(input.dimensions || '').trim(),
      String(input.color || '').trim(),
      String(input.sizeVariant || '').trim(),
      String(deliveryChargeMinor),
      estDays,
      input.codAvailable !== false,
      input.walletPayAllowed !== false,
      String(input.returnPolicy || '').trim(),
      String(input.warrantyInfo || '').trim(),
      Number(ratingNum.toFixed(2)),
      reviewCount,
      String(input.badgeText || '').trim(),
      String(input.shortDescription || '').trim(),
      String(input.fullDescription || '').trim(),
      JSON.stringify(highlights),
      JSON.stringify(specifications),
      imgUrl,
      JSON.stringify(galleryImages),
      Boolean(input.isFeatured),
      input.isActive !== false,
      sortOrder,
    ];

    if (id && UUID_REGEX.test(id)) {
      if (imgParsed) {
        await db.query(
          `UPDATE shopping_products
           SET name=$1, sku=$2, brand=$3, category=$4, sub_category=$5, mrp_minor=$6, sale_price_minor=$7,
               discount_percent=$8, cashback_flat_minor=$9, cashback_percent=$10, gst_percent=$11, hsn_code=$12,
               stock_qty=$13, min_order_qty=$14, max_order_qty=$15, unit=$16, weight_grams=$17, dimensions=$18,
               color=$19, size_variant=$20, delivery_charge_minor=$21, estimated_delivery_days=$22,
               cod_available=$23, wallet_pay_allowed=$24, return_policy=$25, warranty_info=$26,
               rating=$27, review_count=$28, badge_text=$29, short_description=$30, full_description=$31,
               highlights=$32::jsonb, specifications=$33::jsonb, primary_image_url=$34, gallery_images=$35::jsonb,
               is_featured=$36, is_active=$37, sort_order=$38,
               primary_image_data=$39, primary_image_mime=$40, updated_at=now()
           WHERE id=$41 AND deleted_at IS NULL`,
          [...baseParams, imgParsed.buffer, imgParsed.mime, id],
        );
      } else {
        await db.query(
          `UPDATE shopping_products
           SET name=$1, sku=$2, brand=$3, category=$4, sub_category=$5, mrp_minor=$6, sale_price_minor=$7,
               discount_percent=$8, cashback_flat_minor=$9, cashback_percent=$10, gst_percent=$11, hsn_code=$12,
               stock_qty=$13, min_order_qty=$14, max_order_qty=$15, unit=$16, weight_grams=$17, dimensions=$18,
               color=$19, size_variant=$20, delivery_charge_minor=$21, estimated_delivery_days=$22,
               cod_available=$23, wallet_pay_allowed=$24, return_policy=$25, warranty_info=$26,
               rating=$27, review_count=$28, badge_text=$29, short_description=$30, full_description=$31,
               highlights=$32::jsonb, specifications=$33::jsonb, primary_image_url=$34, gallery_images=$35::jsonb,
               is_featured=$36, is_active=$37, sort_order=$38, updated_at=now()
           WHERE id=$39 AND deleted_at IS NULL`,
          [...baseParams, id],
        );
      }
      sendJson(response, 200, { ok: true, id, message: 'Product updated successfully.' });
      return;
    }

    const ins = await db.query(
      `INSERT INTO shopping_products (
         name, sku, brand, category, sub_category, mrp_minor, sale_price_minor,
         discount_percent, cashback_flat_minor, cashback_percent, gst_percent, hsn_code,
         stock_qty, min_order_qty, max_order_qty, unit, weight_grams, dimensions,
         color, size_variant, delivery_charge_minor, estimated_delivery_days,
         cod_available, wallet_pay_allowed, return_policy, warranty_info,
         rating, review_count, badge_text, short_description, full_description,
         highlights, specifications, primary_image_url, gallery_images,
         is_featured, is_active, sort_order, slug, primary_image_data, primary_image_mime, created_by
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8, $9, $10, $11, $12,
         $13, $14, $15, $16, $17, $18,
         $19, $20, $21, $22,
         $23, $24, $25, $26,
         $27, $28, $29, $30, $31,
         $32::jsonb, $33::jsonb, $34, $35::jsonb,
         $36, $37, $38, $39, $40, $41, $42
       ) RETURNING id`,
      [
        ...baseParams,
        slug,
        imgParsed ? imgParsed.buffer : null,
        imgParsed ? imgParsed.mime : null,
        admin?.id || null,
      ],
    );
    sendJson(response, 201, { ok: true, id: ins.rows[0].id, message: 'Product published to Website Storefront!' });
  }

  async function handleToggleShoppingProduct(request, response, productId) {
    if (!UUID_REGEX.test(String(productId || ''))) throw httpError('Invalid product ID.', 400);
    await ensureShoppingProductsSchema(db);
    const upd = await db.query(
      'UPDATE shopping_products SET is_active = NOT is_active, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id, is_active',
      [productId],
    );
    if (!upd.rowCount) throw httpError('Product not found.', 404);
    sendJson(response, 200, { ok: true, product: upd.rows[0] });
  }

  async function handleDeleteShoppingProduct(request, response, productId) {
    if (!UUID_REGEX.test(String(productId || ''))) throw httpError('Invalid product ID.', 400);
    await ensureShoppingProductsSchema(db);
    const del = await db.query(
      'UPDATE shopping_products SET deleted_at = now(), is_active = false, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
      [productId],
    );
    if (!del.rowCount) throw httpError('Product not found.', 404);
    sendJson(response, 200, { ok: true, deletedId: productId });
  }

  return {
    sendAdminAddProductPage,
    handleSaveShoppingProduct,
    handleToggleShoppingProduct,
    handleDeleteShoppingProduct,
  };
};
