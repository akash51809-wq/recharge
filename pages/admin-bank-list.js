'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');

/**
 * Manage Bank Detail page (`/admin/payments/manage-bank-detail`) for Admin Panel.
 * Allows Admin to add, edit, toggle, and delete multiple company bank accounts
 * along with Bank Logo and QR Logo uploads. Active banks automatically populate
 * User Panel `accounts/list-payment-request` -> Select Bank *.
 */
module.exports = function createPageModule({ db }) {
  async function sendAdminBankListPage(admin, response, requestPath = '/admin/payments/manage-bank-detail') {
    const result = await db.query(
      `SELECT id, bank_name, branch_name, account_holder, account_number, ifsc_code,
              billing_info, cash_deposit_charges, upi_id, qr_image_url, bank_logo_url,
              (logo_data IS NOT NULL) AS has_logo_data,
              (qr_data IS NOT NULL) AS has_qr_data,
              is_active, created_at, updated_at
       FROM admin_bank_accounts
       ORDER BY created_at ASC`,
    );

    const banks = result.rows || [];
    const activeCount = banks.filter((b) => Boolean(b.is_active)).length;

    const rowsHtml = banks.map((row, index) => {
      const charges = row.cash_deposit_charges ? `₹${Number(row.cash_deposit_charges).toFixed(2)}` : '₹0.00';
      const hasLogoFile = Boolean(row.has_logo_data);
      const ver = row.updated_at ? new Date(row.updated_at).getTime() : 1;
      const logoSrc = hasLogoFile
        ? `/api/bank-logo/${encodeURIComponent(row.id)}?v=${ver}`
        : (row.bank_logo_url ? String(row.bank_logo_url).trim() : '');
      const hasQrFile = Boolean(row.has_qr_data);
      const qrSrc = hasQrFile
        ? `/api/bank-qr/${encodeURIComponent(row.id)}?v=${ver}`
        : (row.qr_image_url ? String(row.qr_image_url).trim() : '');

      const qrCellHtml = qrSrc
        ? `<div class="mb-qr-wrap">
             <a href="${escapeHtml(qrSrc)}" target="_blank" rel="noopener" title="View QR Code">
               <img src="${escapeHtml(qrSrc)}" alt="QR" class="mb-qr-img" onerror="this.style.display='none'">
             </a>
             ${row.upi_id ? `<div class="mb-upi-txt" title="${escapeHtml(row.upi_id)}">${escapeHtml(row.upi_id)}</div>` : ''}
           </div>`
        : (row.upi_id
          ? `<code class="mb-upi-code" title="${escapeHtml(row.upi_id)}">${escapeHtml(row.upi_id)}</code>`
          : '<span class="text-muted">—</span>');

      const editData = escapeHtml(JSON.stringify({
        id: row.id,
        bank_name: row.bank_name,
        branch_name: row.branch_name,
        account_holder: row.account_holder,
        account_number: row.account_number,
        ifsc_code: row.ifsc_code,
        billing_info: row.billing_info,
        cash_deposit_charges: row.cash_deposit_charges,
        upi_id: row.upi_id,
        qr_image_url: row.qr_image_url,
        bank_logo_url: row.bank_logo_url,
        has_logo_data: Boolean(row.has_logo_data),
        has_qr_data: hasQrFile,
        is_active: Boolean(row.is_active),
      }));

      const logoCellHtml = logoSrc
        ? `<img src="${escapeHtml(logoSrc)}" alt="${escapeHtml(row.bank_name)}" class="mb-logo-img" onerror="this.style.display='none'">`
        : '<span class="text-muted small">No Logo</span>';

      return `<tr>
        <td class="text-center font-weight-bold text-muted">${index + 1}</td>
        <td>
          <div class="mb-bank-name">${escapeHtml(row.bank_name)}</div>
          ${row.billing_info ? `<div class="mb-bill-info" title="${escapeHtml(row.billing_info)}">${escapeHtml(row.billing_info)}</div>` : ''}
        </td>
        <td class="text-center">${logoCellHtml}</td>
        <td>${escapeHtml(row.branch_name || 'Main Branch')}</td>
        <td class="font-weight-bold text-dark">${escapeHtml(row.account_holder)}</td>
        <td>
          <div class="mb-ac-wrap">
            <code class="mb-ac-code">${escapeHtml(row.account_number)}</code>
            <button type="button" class="mb-copy-btn" data-copy-text="${escapeHtml(row.account_number)}" title="Copy Account Number"><i class="fa fa-copy"></i></button>
          </div>
        </td>
        <td><span class="mb-ifsc-badge">${escapeHtml(row.ifsc_code)}</span></td>
        <td class="text-right font-weight-bold text-danger text-nowrap">${escapeHtml(charges)}</td>
        <td class="text-center">${qrCellHtml}</td>
        <td class="text-center">
          <label class="mb-switch" title="${row.is_active ? 'Active for Users' : 'Inactive'}">
            <input type="checkbox" data-toggle-bank="${escapeHtml(row.id)}" ${row.is_active ? 'checked' : ''}>
            <span class="mb-slider"></span>
          </label>
        </td>
        <td class="text-center">
          <div class="mb-actions">
            <button type="button" class="mb-act-btn edit" data-edit-bank="${editData}" title="Edit Bank"><i class="fa fa-pencil"></i></button>
            <button type="button" class="mb-act-btn del" data-delete-bank="${escapeHtml(row.id)}" data-bank-name="${escapeHtml(row.bank_name)}" title="Delete Bank"><i class="fa fa-trash"></i></button>
          </div>
        </td>
      </tr>`;
    }).join('');

    const extraCss = `
      .mb-wrap { width: 100%; padding: 0; }
      .mb-top-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .mb-title-group { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .mb-title-group h4 { margin: 0; font-size: 16px; font-weight: 800; color: #0f2942; }
      .mb-pill {
        background: #e0f2fe;
        color: #0369a1;
        border: 1px solid #bae6fd;
        border-radius: 99px;
        padding: 3px 11px;
        font-size: 11px;
        font-weight: 700;
      }
      .mb-top-actions { display: flex; gap: 7px; align-items: center; }
      .mb-btn {
        height: 30px;
        padding: 0 14px;
        border: none;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 800;
        color: #fff !important;
        text-decoration: none !important;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .mb-btn-cyan { background: linear-gradient(145deg, #38bdf8, #0284c7); box-shadow: 0 5px 12px -3px rgba(2, 132, 199, 0.35); }
      .mb-btn-slate { background: linear-gradient(145deg, #64748b, #475569); }
      .mb-btn-muted { background: #e2e8f0; color: #334155 !important; }

      .mb-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        overflow: hidden;
        margin-bottom: 8px;
      }
      .mb-alert-slot { margin-bottom: 8px; }

      .mb-table { margin: 0; font-size: 11.5px; }
      .mb-table thead th {
        background: #1e293b;
        color: #f8fafc;
        font-size: 10.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.3px;
        padding: 8px 9px;
        border: none;
        white-space: nowrap;
      }
      .mb-table tbody td {
        padding: 7px 9px;
        vertical-align: middle;
        border-color: #e2e8f0;
      }
      .mb-table tbody tr:hover { background: rgba(224, 242, 254, 0.35); }

      .mb-bank-name { font-weight: 800; color: #0369a1; font-size: 12px; }
      .mb-bill-info { font-size: 10px; color: #64748b; max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .mb-logo-img {
        width: 30px;
        height: 30px;
        object-fit: contain;
        border-radius: 6px;
        border: 1px solid #dbe5f0;
        background: #ffffff;
        padding: 2px;
      }
      .mb-ac-wrap { display: inline-flex; align-items: center; gap: 5px; }
      .mb-ac-code {
        background: #f1f5f9;
        color: #0f172a;
        padding: 2px 7px;
        border-radius: 5px;
        font-size: 11.5px;
        font-weight: 800;
        font-family: SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
      .mb-copy-btn { border: none; background: none; color: #0284c7; cursor: pointer; padding: 0 2px; font-size: 11px; }
      .mb-ifsc-badge {
        display: inline-block;
        padding: 2px 7px;
        border-radius: 5px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        color: #0f2942;
        font-size: 11px;
        font-weight: 800;
        font-family: SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      }
      .mb-qr-wrap { display: inline-flex; flex-direction: column; align-items: center; gap: 2px; }
      .mb-qr-img {
        width: 32px;
        height: 32px;
        object-fit: contain;
        border-radius: 5px;
        border: 1px solid #bae6fd;
        background: #ffffff;
        padding: 1px;
      }
      .mb-upi-txt, .mb-upi-code {
        font-size: 9.5px;
        color: #0369a1;
        max-width: 115px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* Toggle Switch */
      .mb-switch { position: relative; display: inline-block; width: 34px; height: 19px; margin: 0; }
      .mb-switch input { opacity: 0; width: 0; height: 0; }
      .mb-slider {
        position: absolute; cursor: pointer; inset: 0; background: #cbd5e1; border-radius: 99px; transition: .2s;
      }
      .mb-slider::before {
        content: ""; position: absolute; height: 13px; width: 13px; left: 3px; bottom: 3px;
        background: #fff; border-radius: 50%; transition: .2s;
      }
      .mb-switch input:checked + .mb-slider { background: #10b981; }
      .mb-switch input:checked + .mb-slider::before { transform: translateX(15px); }

      .mb-actions { display: inline-flex; gap: 5px; align-items: center; }
      .mb-act-btn {
        width: 26px; height: 26px; border: none; border-radius: 7px; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 11px;
      }
      .mb-act-btn.edit { background: #0284c7; }
      .mb-act-btn.del { background: #dc2626; }

      /* Modal */
      .mb-modal {
        display: none; position: fixed; inset: 0; z-index: 1200;
        background: rgba(15, 23, 42, 0.48); backdrop-filter: blur(2px);
        align-items: center; justify-content: center; padding: 14px;
      }
      .mb-modal.open { display: flex; }
      .mb-modal-card {
        width: 100%; max-width: 720px; max-height: 92vh; overflow-y: auto;
        background: #ffffff; border-radius: 14px;
        box-shadow: 0 24px 54px rgba(15, 23, 42, 0.35);
      }
      .mb-modal-head {
        padding: 10px 15px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        display: flex; align-items: center; justify-content: space-between;
      }
      .mb-modal-head h5 { margin: 0; font-size: 14px; font-weight: 800; color: #fff; }
      .mb-modal-head button { border: none; background: none; color: #fff; font-size: 20px; line-height: 1; cursor: pointer; }
      .mb-modal-body { padding: 13px 15px; }
      .mb-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px 12px; }
      @media (max-width: 600px) { .mb-grid { grid-template-columns: 1fr; } }
      .mb-span-2 { grid-column: 1 / -1; }
      .mb-lbl { display: block; margin: 0 0 3px; font-size: 11px; font-weight: 800; color: #1e3a5f; }
      .mb-lbl .req { color: #dc2626; }
      .mb-input {
        width: 100%; height: 31px; padding: 4px 9px; font-size: 12px; font-weight: 600;
        color: #0f2942; border: 1px solid #cbd5e1; border-radius: 7px; outline: none;
      }
      .mb-input:focus { border-color: #0284c7; box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14); }
      .mb-preview-row { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
      .mb-preview-img {
        display: none; height: 36px; width: 36px; object-fit: contain;
        border: 1px solid #cbd5e1; border-radius: 6px; padding: 2px; background: #fff;
      }
      .mb-modal-err {
        display: none; margin-bottom: 8px; padding: 7px 10px;
        background: #fee2e2; color: #991b1b; border-radius: 7px; font-size: 11.5px; font-weight: 700;
      }
      .mb-modal-err.show { display: block; }
      .mb-modal-foot {
        padding: 9px 15px; background: #f8fafc; border-top: 1px solid #e2e8f0;
        display: flex; align-items: center; justify-content: flex-end; gap: 8px;
      }
    `;

    const bodyHtml = `
      <div class="mb-wrap">
        <div class="mb-top-bar">
          <div class="mb-title-group">
            <h4>Manage Bank Detail</h4>
            <span class="mb-pill">${banks.length} Total &bull; ${activeCount} Active for Users</span>
          </div>
          <div class="mb-top-actions">
            <a href="/admin/payments/pending-fund-request" class="mb-btn mb-btn-slate"><i class="fa fa-clock-o"></i> Pending Fund Requests</a>
            <button type="button" id="btnAddBank" class="mb-btn mb-btn-cyan"><i class="fa fa-plus-circle"></i> Add Bank</button>
          </div>
        </div>

        <div id="bankAlertSlot" class="mb-alert-slot"></div>

        <section class="mb-card" aria-label="Configured Bank Accounts">
          <div class="table-responsive">
            <table class="table table-hover mb-table">
              <thead>
                <tr>
                  <th class="text-center">Sl No</th>
                  <th>Bank Name</th>
                  <th class="text-center">Logo</th>
                  <th>Branch Name</th>
                  <th>Account Holder Name</th>
                  <th>Account Number</th>
                  <th>IFSC Code</th>
                  <th class="text-right">Cash Deposit Charges</th>
                  <th class="text-center">QR Logo</th>
                  <th class="text-center">Status</th>
                  <th class="text-center">Action</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml || '<tr><td colspan="11" class="text-center py-4 text-muted font-weight-bold">No bank account added yet. Click "+ Add Bank" to configure your company bank details.</td></tr>'}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- Add / Edit Bank Modal -->
      <div class="mb-modal" id="bankModal" role="dialog" aria-modal="true" aria-labelledby="bankModalTitle">
        <div class="mb-modal-card">
          <div class="mb-modal-head">
            <h5 id="bankModalTitle">Add Bank Account</h5>
            <button type="button" id="btnCloseBankModal" aria-label="Close">&times;</button>
          </div>
          <form id="bankForm" autocomplete="off">
            <div class="mb-modal-body">
              <div id="bankModalErr" class="mb-modal-err"></div>
              <input type="hidden" id="bankId" value="">
              <div class="mb-grid">
                <div>
                  <label class="mb-lbl" for="bankName">Bank Name <span class="req">*</span></label>
                  <input type="text" id="bankName" class="mb-input" placeholder="e.g. HDFC Bank, ICICI Bank, SBI" required>
                </div>
                <div>
                  <label class="mb-lbl" for="branchName">Branch Name</label>
                  <input type="text" id="branchName" class="mb-input" placeholder="e.g. Main Branch">
                </div>
                <div>
                  <label class="mb-lbl" for="accountHolder">Account Holder Name <span class="req">*</span></label>
                  <input type="text" id="accountHolder" class="mb-input" placeholder="Enter account holder name" required>
                </div>
                <div>
                  <label class="mb-lbl" for="accountNumber">Account Number <span class="req">*</span></label>
                  <input type="text" id="accountNumber" class="mb-input font-monospace" placeholder="Enter bank account number" required>
                </div>
                <div>
                  <label class="mb-lbl" for="ifscCode">IFSC Code <span class="req">*</span></label>
                  <input type="text" id="ifscCode" class="mb-input text-uppercase font-monospace" maxlength="20" placeholder="Enter 11-char IFSC code" required>
                </div>
                <div>
                  <label class="mb-lbl" for="cashDepositCharges">Cash Deposit Charges (₹)</label>
                  <input type="number" step="0.01" min="0" id="cashDepositCharges" class="mb-input" value="0.00">
                </div>
                <div>
                  <label class="mb-lbl" for="upiId">UPI ID (Optional)</label>
                  <input type="text" id="upiId" class="mb-input font-monospace" placeholder="e.g. company@upi">
                </div>
                <div>
                  <label class="mb-lbl" for="billingInfo">Billing Info / Note</label>
                  <input type="text" id="billingInfo" class="mb-input" placeholder="e.g. 24x7 Auto Verification">
                </div>
                <div>
                  <label class="mb-lbl" for="bankLogoFile">Bank Logo (PNG/JPG/SVG)</label>
                  <input type="file" id="bankLogoFile" class="form-control-file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" style="font-size:11px;">
                  <div class="mb-preview-row">
                    <img id="bankLogoPreviewImg" class="mb-preview-img" alt="Bank Logo Preview">
                  </div>
                </div>
                <div>
                  <label class="mb-lbl" for="qrLogoFile">QR Logo Upload (PNG/JPG/SVG)</label>
                  <input type="file" id="qrLogoFile" class="form-control-file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif" style="font-size:11px;">
                  <div class="mb-preview-row">
                    <img id="qrLogoPreviewImg" class="mb-preview-img" alt="QR Logo Preview">
                  </div>
                </div>
                <div class="mb-span-2">
                  <label class="mb-lbl" for="qrImageUrl">Or QR Image URL (Optional)</label>
                  <input type="url" id="qrImageUrl" class="mb-input" placeholder="https://...">
                </div>
                <div class="mb-span-2 d-flex align-items-center" style="gap:8px;padding-top:3px;">
                  <label class="mb-switch">
                    <input type="checkbox" id="isActive" checked>
                    <span class="mb-slider"></span>
                  </label>
                  <span style="font-size:11.5px;font-weight:700;color:#0f2942;">Active (Show in User Payment Request Select Bank list)</span>
                </div>
              </div>
            </div>
            <div class="mb-modal-foot">
              <button type="button" id="btnCancelBankModal" class="mb-btn mb-btn-muted">Cancel</button>
              <button type="submit" id="saveBankBtn" class="mb-btn mb-btn-cyan"><i class="fa fa-save"></i> Save Bank Account</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var modal = document.getElementById('bankModal');
          var errBox = document.getElementById('bankModalErr');
          var form = document.getElementById('bankForm');
          var logoInput = document.getElementById('bankLogoFile');
          var qrInput = document.getElementById('qrLogoFile');
          var logoPreview = document.getElementById('bankLogoPreviewImg');
          var qrPreview = document.getElementById('qrLogoPreviewImg');
          var compressedLogo = null;
          var compressedQr = null;

          function showErr(msg) {
            errBox.textContent = msg;
            errBox.classList.add('show');
          }
          function clearErr() {
            errBox.textContent = '';
            errBox.classList.remove('show');
          }
          function closeModal() {
            modal.classList.remove('open');
          }

          function compressImage(file, maxDim) {
            return new Promise(function (resolve) {
              if (!file) return resolve(null);
              if (file.type === 'image/svg+xml' || (file.name && file.name.toLowerCase().endsWith('.svg'))) {
                var r = new FileReader();
                r.onload = function () {
                  resolve({ base64: String(r.result || '').split(',')[1] || '', mime: 'image/svg+xml', dataUrl: r.result });
                };
                r.readAsDataURL(file);
                return;
              }
              var rd = new FileReader();
              rd.onload = function (e) {
                var img = new Image();
                img.onerror = function () {
                  resolve({ base64: String(e.target.result || '').split(',')[1] || '', mime: file.type || 'image/png', dataUrl: e.target.result });
                };
                img.onload = function () {
                  var w = img.width, h = img.height;
                  if (w > maxDim || h > maxDim) {
                    var ratio = Math.min(maxDim / w, maxDim / h);
                    w = Math.round(w * ratio);
                    h = Math.round(h * ratio);
                  }
                  var canvas = document.createElement('canvas');
                  canvas.width = w;
                  canvas.height = h;
                  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                  var dataUrl = canvas.toDataURL('image/png', 0.92);
                  resolve({ base64: dataUrl.split(',')[1] || '', mime: 'image/png', dataUrl: dataUrl });
                };
                img.src = e.target.result;
              };
              rd.readAsDataURL(file);
            });
          }

          logoInput.addEventListener('change', async function () {
            var f = logoInput.files && logoInput.files[0];
            if (!f) { compressedLogo = null; logoPreview.style.display = 'none'; return; }
            compressedLogo = await compressImage(f, 320);
            if (compressedLogo) { logoPreview.src = compressedLogo.dataUrl; logoPreview.style.display = 'block'; }
          });

          qrInput.addEventListener('change', async function () {
            var f = qrInput.files && qrInput.files[0];
            if (!f) { compressedQr = null; qrPreview.style.display = 'none'; return; }
            compressedQr = await compressImage(f, 520);
            if (compressedQr) { qrPreview.src = compressedQr.dataUrl; qrPreview.style.display = 'block'; }
          });

          document.getElementById('btnAddBank').addEventListener('click', function () {
            clearErr();
            form.reset();
            compressedLogo = null;
            compressedQr = null;
            document.getElementById('bankId').value = '';
            document.getElementById('bankModalTitle').textContent = 'Add Bank Account';
            document.getElementById('cashDepositCharges').value = '0.00';
            document.getElementById('billingInfo').value = '24x7 Auto Verification';
            document.getElementById('isActive').checked = true;
            logoPreview.style.display = 'none';
            qrPreview.style.display = 'none';
            modal.classList.add('open');
          });

          document.getElementById('btnCloseBankModal').addEventListener('click', closeModal);
          document.getElementById('btnCancelBankModal').addEventListener('click', closeModal);
          modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });

          document.querySelectorAll('[data-edit-bank]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              try {
                var d = JSON.parse(btn.dataset.editBank);
                clearErr();
                form.reset();
                compressedLogo = null;
                compressedQr = null;
                document.getElementById('bankModalTitle').textContent = 'Edit Bank Account';
                document.getElementById('bankId').value = d.id;
                document.getElementById('bankName').value = d.bank_name || '';
                document.getElementById('branchName').value = d.branch_name || '';
                document.getElementById('accountHolder').value = d.account_holder || '';
                document.getElementById('accountNumber').value = d.account_number || '';
                document.getElementById('ifscCode').value = d.ifsc_code || '';
                document.getElementById('cashDepositCharges').value = d.cash_deposit_charges || '0.00';
                document.getElementById('upiId').value = d.upi_id || '';
                document.getElementById('billingInfo').value = d.billing_info || '';
                document.getElementById('qrImageUrl').value = d.qr_image_url || '';
                document.getElementById('isActive').checked = Boolean(d.is_active);
                if (d.has_logo_data) {
                  logoPreview.src = '/api/bank-logo/' + d.id + '?v=' + Date.now();
                  logoPreview.style.display = 'block';
                } else if (d.bank_logo_url) {
                  logoPreview.src = d.bank_logo_url;
                  logoPreview.style.display = 'block';
                } else {
                  logoPreview.style.display = 'none';
                }
                if (d.has_qr_data) {
                  qrPreview.src = '/api/bank-qr/' + d.id;
                  qrPreview.style.display = 'block';
                } else if (d.qr_image_url) {
                  qrPreview.src = d.qr_image_url;
                  qrPreview.style.display = 'block';
                } else {
                  qrPreview.style.display = 'none';
                }
                modal.classList.add('open');
              } catch (_) {}
            });
          });

          document.querySelectorAll('[data-copy-text]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var txt = btn.dataset.copyText || '';
              if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(txt).catch(function () {});
              }
              var ico = btn.querySelector('i');
              if (ico) {
                ico.className = 'fa fa-check text-success';
                setTimeout(function () { ico.className = 'fa fa-copy'; }, 1000);
              }
            });
          });

          document.querySelectorAll('[data-toggle-bank]').forEach(function (chk) {
            chk.addEventListener('change', async function () {
              var id = chk.dataset.toggleBank;
              var next = chk.checked;
              chk.disabled = true;
              try {
                var res = await fetch('/api/admin/payment/banks/' + id + '/toggle', {
                  method: 'PATCH',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ is_active: next }),
                });
                var data = await res.json().catch(function () { return {}; });
                if (!res.ok) throw new Error(data.error || 'Failed to update status.');
              } catch (err) {
                chk.checked = !next;
                window.alert(err.message);
              } finally {
                chk.disabled = false;
              }
            });
          });

          document.querySelectorAll('[data-delete-bank]').forEach(function (btn) {
            btn.addEventListener('click', async function () {
              var id = btn.dataset.deleteBank;
              var name = btn.dataset.bankName || 'this bank';
              if (!window.confirm('Delete bank account "' + name + '"? Users will no longer see it.')) return;
              btn.disabled = true;
              try {
                var res = await fetch('/api/admin/payment/banks/' + id, {
                  method: 'DELETE',
                  credentials: 'same-origin',
                });
                var data = await res.json().catch(function () { return {}; });
                if (!res.ok) throw new Error(data.error || 'Failed to delete bank.');
                location.reload();
              } catch (err) {
                window.alert(err.message);
                btn.disabled = false;
              }
            });
          });

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            clearErr();
            var saveBtn = document.getElementById('saveBankBtn');
            saveBtn.disabled = true;
            var id = document.getElementById('bankId').value;
            var payload = {
              bank_name: document.getElementById('bankName').value.trim(),
              branch_name: document.getElementById('branchName').value.trim(),
              account_holder: document.getElementById('accountHolder').value.trim(),
              account_number: document.getElementById('accountNumber').value.trim(),
              ifsc_code: document.getElementById('ifscCode').value.trim().toUpperCase(),
              cash_deposit_charges: parseFloat(document.getElementById('cashDepositCharges').value) || 0,
              upi_id: document.getElementById('upiId').value.trim(),
              billing_info: document.getElementById('billingInfo').value.trim(),
              qr_image_url: document.getElementById('qrImageUrl').value.trim(),
              is_active: document.getElementById('isActive').checked,
            };
            if (logoInput.files && logoInput.files[0]) {
              var compL = compressedLogo || await compressImage(logoInput.files[0], 320);
              if (compL) { payload.logo_mime = compL.mime; payload.logo_data_b64 = compL.base64; }
            }
            if (qrInput.files && qrInput.files[0]) {
              var compQ = compressedQr || await compressImage(qrInput.files[0], 520);
              if (compQ) { payload.qr_mime = compQ.mime; payload.qr_data_b64 = compQ.base64; }
            }

            try {
              var res = await fetch(id ? '/api/admin/payment/banks/' + id : '/api/admin/payment/banks', {
                method: id ? 'PUT' : 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(payload),
              });
              var data = await res.json().catch(function () { return {}; });
              if (!res.ok) throw new Error(data.error || 'Failed to save bank account.');
              location.reload();
            } catch (err) {
              showErr(err.message);
              saveBtn.disabled = false;
            }
          });
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Manage Bank Detail - Admin Panel',
      activePath: requestPath === '/admin/payment/bank-list' ? '/admin/payments/manage-bank-detail' : requestPath,
      adminName: admin?.name || admin?.username || 'Admin',
      extraCss,
      bodyHtml,
      extraScripts,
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

  return { sendAdminBankListPage };
};
