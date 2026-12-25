'use strict';

const { escapeHtml } = require('../lib/page-utils');
const { addPanelChrome } = require('../lib/panel-chrome');

const PIN_REGEX = /^\d{6}$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PAN_REGEX = /^[A-Z]{5}\d{4}[A-Z]$/;

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Delhi', 'Goa',
  'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu & Kashmir', 'Jharkhand', 'Karnataka',
  'Kerala', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu',
  'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
];

const COMMON_BANKS = [
  'State Bank of India', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank',
  'Punjab National Bank', 'Bank of Baroda', 'Canara Bank', 'Union Bank of India',
  'IndusInd Bank', 'Yes Bank', 'IDFC First Bank', 'Federal Bank', 'Indian Bank',
  'Central Bank of India', 'Bank of India', 'UCO Bank', 'Bank of Maharashtra',
];

/**
 * User Panel Profile Page (`/extra/profile`).
 * Displays full account details filled at creation time.
 * Allows editing Name, Firm/Shop Name, Address, City, State, Pincode, Birth Date,
 * WhatsApp details, Bank Details, Remark, and optional KYC IDs — while keeping
 * Email ID and Mobile Number strictly immutable on both UI and backend.
 */
module.exports = function createUserProfilePage({
  db,
  decryptMobile,
  sendJson,
  httpError,
}) {
  async function ensureProfileColumns() {
    await db.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type TEXT DEFAULT 'API';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS account_type TEXT DEFAULT 'P2P';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS capping_balance_minor BIGINT DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS remark TEXT DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS whatsapp_group_name TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS bank_details JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS low_balance_alerts JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_documents JSONB DEFAULT '{}'::jsonb;
    `).catch(() => {});
  }

  function resolveUserMobile(row) {
    let mobile = '';
    if (row.phone_ciphertext && typeof decryptMobile === 'function') {
      try {
        mobile = String(decryptMobile(row.phone_ciphertext) || '').trim();
      } catch (_) {}
    }
    return mobile || String(row.username || '').trim();
  }

  async function fetchFullUserProfile(userId) {
    await ensureProfileColumns();

    const userRes = await db.query(
      `SELECT u.id, u.username, u.name, u.business_name, u.email, u.phone_ciphertext,
              u.parent_user_id, u.address, u.city, u.state, u.pincode, u.status,
              u.user_type, u.account_type, u.capping_balance_minor, u.remark,
              u.whatsapp_number, u.whatsapp_group_name, u.birth_date,
              u.bank_details, u.profile_documents, u.kyc_status, u.created_at,
              p.name AS parent_name, p.business_name AS parent_business_name, p.username AS parent_username,
              k.gst_number, k.aadhar_number, k.pan_number,
              k.pan_card_data, k.aadhar_front_data, k.aadhar_back_data
       FROM users u
       LEFT JOIN users p ON p.id = u.parent_user_id
       LEFT JOIN user_kyc k ON k.user_id = u.id
       WHERE u.id = $1 AND u.deleted_at IS NULL
       LIMIT 1`,
      [userId],
    );

    if (!userRes.rowCount) {
      throw httpError('User profile not found.', 404);
    }

    const row = userRes.rows[0];
    const bankDetails = row.bank_details && typeof row.bank_details === 'object' ? row.bank_details : {};
    const profileDocs = row.profile_documents && typeof row.profile_documents === 'object' ? row.profile_documents : {};

    return {
      id: row.id,
      username: row.username || '',
      personName: row.name || '',
      firmName: row.business_name || '',
      email: row.email || '',
      mobile: resolveUserMobile(row),
      address: row.address || '',
      city: row.city || '',
      state: row.state || '',
      pincode: row.pincode || '',
      status: row.status || 'active',
      userType: row.user_type || 'API',
      accountType: row.account_type || 'P2P',
      cappingBalance: (Number(row.capping_balance_minor || 0) / 100).toFixed(2),
      remark: row.remark || '',
      whatsappNumber: row.whatsapp_number || '',
      whatsappGroupName: row.whatsapp_group_name || '',
      birthDate: row.birth_date || '',
      kycStatus: row.kyc_status || 'not_submitted',
      parentLabel: row.parent_business_name || row.parent_name
        ? `${row.parent_business_name || row.parent_name} (${row.parent_username || ''})`
        : 'Direct / Root Admin',
      bankDetails: {
        accountHolderName: bankDetails.accountHolderName || '',
        accountNo: bankDetails.accountNo || '',
        bankName: bankDetails.bankName || '',
        branchName: bankDetails.branchName || '',
        ifscCode: bankDetails.ifscCode || '',
      },
      kyc: {
        panNumber: row.pan_number || '',
        aadharNumber: row.aadhar_number || '',
        gstNumber: row.gst_number || '',
      },
      documents: {
        shopImage: profileDocs.shopImage || '',
        profileImage: profileDocs.profileImage || '',
        chequeImage: profileDocs.chequeImage || '',
        gstImage: profileDocs.gstImage || '',
        panCardData: row.pan_card_data || '',
        aadharFrontData: row.aadhar_front_data || '',
        aadharBackData: row.aadhar_back_data || '',
      },
      createdAt: row.created_at,
    };
  }

  async function sendUserProfilePage(user, response) {
    const profile = await fetchFullUserProfile(user.id);

    const stateOptions = [
      '<option value="">Select State</option>',
      ...INDIAN_STATES.map((s) => {
        const selected = s.toLowerCase() === String(profile.state || '').trim().toLowerCase() ? ' selected' : '';
        return `<option value="${escapeHtml(s)}"${selected}>${escapeHtml(s)}</option>`;
      }),
    ].join('');

    const existingBank = String(profile.bankDetails.bankName || '').trim();
    const hasCommonBank = COMMON_BANKS.some((b) => b.toLowerCase() === existingBank.toLowerCase());
    const bankOptions = [
      '<option value="">Select Bank</option>',
      ...COMMON_BANKS.map((b) => {
        const selected = b.toLowerCase() === existingBank.toLowerCase() ? ' selected' : '';
        return `<option value="${escapeHtml(b)}"${selected}>${escapeHtml(b)}</option>`;
      }),
      ...(existingBank && !hasCommonBank
        ? [`<option value="${escapeHtml(existingBank)}" selected>${escapeHtml(existingBank)}</option>`]
        : []),
    ].join('');

    const docItems = [
      { label: 'Profile Photo', src: profile.documents.profileImage },
      { label: 'Shop / Office', src: profile.documents.shopImage },
      { label: 'Cancelled Cheque', src: profile.documents.chequeImage },
      { label: 'GST Certificate', src: profile.documents.gstImage },
      { label: 'PAN Card', src: profile.documents.panCardData },
      { label: 'Aadhaar Front', src: profile.documents.aadharFrontData },
      { label: 'Aadhaar Back', src: profile.documents.aadharBackData },
    ].filter((d) => Boolean(d.src));

    const docsMarkup = docItems.length
      ? docItems.map((d) => `
          <div class="pf-doc-thumb">
            <img src="${escapeHtml(d.src)}" alt="${escapeHtml(d.label)}" />
            <span>${escapeHtml(d.label)}</span>
          </div>`).join('')
      : '<div class="pf-doc-empty">No document images uploaded during account creation.</div>';

    const extraCss = `
      .pf-wrap { width: 100%; padding: 0; }
      .pf-banner {
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 10px;
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 10px 24px -10px rgba(24, 58, 102, 0.14));
        padding: 10px 14px;
        margin-bottom: 10px;
      }
      .pf-meta-row {
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 8px;
        width: 100%;
      }
      @media (max-width: 1100px) { .pf-meta-row { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
      @media (max-width: 640px) { .pf-meta-row { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      .pf-meta-chip {
        background: linear-gradient(180deg, #f8fbff, #eef5fc);
        border: 1px solid #d5e5f5;
        border-radius: 9px;
        padding: 6px 10px;
      }
      .pf-meta-k {
        display: block; font-size: 9.5px; font-weight: 800; color: #5b7896;
        text-transform: uppercase; letter-spacing: 0.04em;
      }
      .pf-meta-v {
        display: block; font-size: 12.5px; font-weight: 800; color: #0f2942;
        margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }

      .pf-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        align-items: start;
      }
      @media (max-width: 1100px) { .pf-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 760px) { .pf-grid { grid-template-columns: 1fr; } }

      .pf-card {
        background: var(--card-surface, linear-gradient(155deg, rgba(255,255,255,0.96), rgba(242,248,254,0.94)));
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow, 0 12px 26px -10px rgba(24, 58, 102, 0.16));
        overflow: hidden;
      }
      .pf-card-head {
        padding: 7px 13px;
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff;
        font-size: 12.5px;
        font-weight: 800;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .pf-card-body { padding: 11px 13px; display: grid; grid-template-columns: 1fr 1fr; gap: 8px 10px; }
      .pf-full { grid-column: 1 / -1; }
      .pf-label {
        display: flex; align-items: center; justify-content: space-between;
        font-size: 10.5px; font-weight: 800; color: #365270;
        text-transform: uppercase; letter-spacing: 0.03em; margin-bottom: 3px;
      }
      .pf-lock {
        font-size: 9.5px; font-weight: 800; color: #92400e;
        background: #fef3c7; border: 1px solid #fde68a;
        padding: 1px 6px; border-radius: 99px; text-transform: none;
      }
      .pf-input, .pf-select, .pf-textarea {
        width: 100%; border-radius: 8px; border: 1px solid #cbd9e8;
        background: #fff; color: #0f2942; font-size: 12.5px; font-weight: 600;
        padding: 6px 9px; outline: none; transition: border-color 0.15s, box-shadow 0.15s;
      }
      .pf-input:focus, .pf-select:focus, .pf-textarea:focus {
        border-color: #0284c7;
        box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.14);
      }
      .pf-input[readonly], .pf-input:disabled {
        background: #edf3f9;
        color: #4b6584;
        cursor: not-allowed;
        border-style: dashed;
      }
      .pf-textarea { min-height: 54px; resize: vertical; }

      .pf-bottom-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr);
        gap: 10px;
        margin-top: 10px;
      }
      @media (max-width: 991px) { .pf-bottom-row { grid-template-columns: 1fr; } }

      .pf-docs-grid {
        display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 13px;
      }
      .pf-doc-thumb {
        width: 88px; text-align: center;
        background: #f8fbff; border: 1px solid #d5e5f5; border-radius: 8px; padding: 4px;
      }
      .pf-doc-thumb img {
        width: 100%; height: 52px; object-fit: cover; border-radius: 5px; display: block;
      }
      .pf-doc-thumb span {
        display: block; font-size: 9.5px; font-weight: 700; color: #47627e;
        margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .pf-doc-empty { font-size: 12px; font-weight: 600; color: #64748b; padding: 4px 0; }

      .pf-actions {
        margin-top: 10px;
        display: flex; align-items: center; justify-content: space-between;
        flex-wrap: wrap; gap: 10px;
        background: var(--card-surface, rgba(255,255,255,0.95));
        border: 1px solid #d5e5f5;
        border-radius: 12px;
        padding: 9px 14px;
        box-shadow: 0 8px 18px -10px rgba(24, 58, 102, 0.14);
      }
      .pf-note { font-size: 12px; font-weight: 700; color: #47627e; }
      .pf-btn-row { display: flex; gap: 8px; align-items: center; }
      .pf-btn {
        border: none; border-radius: 9px; padding: 8px 18px;
        font-size: 12.5px; font-weight: 800; cursor: pointer; transition: transform 0.12s;
      }
      .pf-btn:hover { transform: translateY(-1px); }
      .pf-btn-save {
        background: linear-gradient(135deg, #0284c7, #0369a1);
        color: #fff; box-shadow: 0 6px 14px -6px rgba(2, 132, 199, 0.55);
      }
      .pf-btn-reset {
        background: #eef5fc; color: #1e3a5f; border: 1px solid #cbd9e8;
      }
      .pf-status {
        margin-bottom: 10px; padding: 9px 13px; border-radius: 10px;
        font-size: 12.5px; font-weight: 800; display: none;
      }
      .pf-status.ok { display: block; background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
      .pf-status.err { display: block; background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
    `;

    const bodyHtml = `
      <div class="pf-wrap">
        <div id="pfStatus" class="pf-status"></div>

        <div class="pf-banner">
          <div class="pf-meta-row">
            <div class="pf-meta-chip">
              <span class="pf-meta-k">Username / Login ID</span>
              <span class="pf-meta-v">${escapeHtml(profile.username)}</span>
            </div>
            <div class="pf-meta-chip">
              <span class="pf-meta-k">User Type</span>
              <span class="pf-meta-v">${escapeHtml(profile.userType)} (${escapeHtml(profile.accountType)})</span>
            </div>
            <div class="pf-meta-chip">
              <span class="pf-meta-k">Parent Account</span>
              <span class="pf-meta-v" title="${escapeHtml(profile.parentLabel)}">${escapeHtml(profile.parentLabel)}</span>
            </div>
            <div class="pf-meta-chip">
              <span class="pf-meta-k">Capping Balance</span>
              <span class="pf-meta-v">₹${escapeHtml(profile.cappingBalance)}</span>
            </div>
            <div class="pf-meta-chip">
              <span class="pf-meta-k">KYC Status</span>
              <span class="pf-meta-v">${escapeHtml(String(profile.kycStatus || '').toUpperCase())}</span>
            </div>
            <div class="pf-meta-chip">
              <span class="pf-meta-k">Account Status</span>
              <span class="pf-meta-v">${escapeHtml(String(profile.status || '').toUpperCase())}</span>
            </div>
          </div>
        </div>

        <form id="pfForm" autocomplete="off">
          <div class="pf-grid">
            <div class="pf-card">
              <div class="pf-card-head"><span>Company / Firm Details</span></div>
              <div class="pf-card-body">
                <div class="pf-full">
                  <label class="pf-label" for="pfFirmName">Firm / Shop Name *</label>
                  <input id="pfFirmName" name="firmName" class="pf-input" required maxlength="140" value="${escapeHtml(profile.firmName)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfAddress">Address *</label>
                  <textarea id="pfAddress" name="address" class="pf-textarea" required maxlength="300">${escapeHtml(profile.address)}</textarea>
                </div>
                <div>
                  <label class="pf-label" for="pfCity">City *</label>
                  <input id="pfCity" name="city" class="pf-input" required maxlength="80" value="${escapeHtml(profile.city)}" />
                </div>
                <div>
                  <label class="pf-label" for="pfPincode">Pincode *</label>
                  <input id="pfPincode" name="pincode" class="pf-input" required maxlength="6" pattern="\\d{6}" value="${escapeHtml(profile.pincode)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfState">State *</label>
                  <select id="pfState" name="state" class="pf-select" required>${stateOptions}</select>
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfRemark">Remark</label>
                  <input id="pfRemark" name="remark" class="pf-input" maxlength="200" value="${escapeHtml(profile.remark)}" />
                </div>
              </div>
            </div>

            <div class="pf-card">
              <div class="pf-card-head"><span>Personal Details</span></div>
              <div class="pf-card-body">
                <div class="pf-full">
                  <label class="pf-label" for="pfPersonName">Person Name *</label>
                  <input id="pfPersonName" name="personName" class="pf-input" required maxlength="120" value="${escapeHtml(profile.personName)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfEmail">
                    <span>Email ID</span>
                    <span class="pf-lock">Read-Only</span>
                  </label>
                  <input id="pfEmail" class="pf-input" value="${escapeHtml(profile.email)}" readonly disabled />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfMobile">
                    <span>Mobile Number</span>
                    <span class="pf-lock">Read-Only</span>
                  </label>
                  <input id="pfMobile" class="pf-input" value="${escapeHtml(profile.mobile)}" readonly disabled />
                </div>
                <div>
                  <label class="pf-label" for="pfBirthDate">Birth Date</label>
                  <input id="pfBirthDate" name="birthDate" class="pf-input" placeholder="DD-MM-YYYY" maxlength="20" value="${escapeHtml(profile.birthDate)}" />
                </div>
                <div>
                  <label class="pf-label" for="pfWhatsappNumber">WhatsApp Number</label>
                  <input id="pfWhatsappNumber" name="whatsappNumber" class="pf-input" maxlength="12" value="${escapeHtml(profile.whatsappNumber)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfWhatsappGroup">WhatsApp Group Name</label>
                  <input id="pfWhatsappGroup" name="whatsappGroupName" class="pf-input" maxlength="100" value="${escapeHtml(profile.whatsappGroupName)}" />
                </div>
              </div>
            </div>

            <div class="pf-card">
              <div class="pf-card-head"><span>Bank Details</span></div>
              <div class="pf-card-body">
                <div class="pf-full">
                  <label class="pf-label" for="pfAccHolder">Account Holder Name</label>
                  <input id="pfAccHolder" name="accountHolderName" class="pf-input" maxlength="100" value="${escapeHtml(profile.bankDetails.accountHolderName)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfBankAccNo">Bank Account Number</label>
                  <input id="pfBankAccNo" name="bankAccountNo" class="pf-input" maxlength="30" value="${escapeHtml(profile.bankDetails.accountNo)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfBankName">Bank Name</label>
                  <select id="pfBankName" name="bankName" class="pf-select">${bankOptions}</select>
                </div>
                <div>
                  <label class="pf-label" for="pfBranchName">Branch Name</label>
                  <input id="pfBranchName" name="branchName" class="pf-input" maxlength="80" value="${escapeHtml(profile.bankDetails.branchName)}" />
                </div>
                <div>
                  <label class="pf-label" for="pfIfscCode">IFSC Code</label>
                  <input id="pfIfscCode" name="ifscCode" class="pf-input" maxlength="11" style="text-transform:uppercase" value="${escapeHtml(profile.bankDetails.ifscCode)}" />
                </div>
              </div>
            </div>
          </div>

          <div class="pf-bottom-row">
            <div class="pf-card">
              <div class="pf-card-head"><span>KYC Identification</span></div>
              <div class="pf-card-body">
                <div>
                  <label class="pf-label" for="pfPanNumber">PAN Number</label>
                  <input id="pfPanNumber" name="panNumber" class="pf-input" maxlength="10" style="text-transform:uppercase" value="${escapeHtml(profile.kyc.panNumber)}" />
                </div>
                <div>
                  <label class="pf-label" for="pfAadharNumber">Aadhaar Number</label>
                  <input id="pfAadharNumber" name="aadharNumber" class="pf-input" maxlength="12" value="${escapeHtml(profile.kyc.aadharNumber)}" />
                </div>
                <div class="pf-full">
                  <label class="pf-label" for="pfGstNumber">GST Number</label>
                  <input id="pfGstNumber" name="gstNumber" class="pf-input" maxlength="15" style="text-transform:uppercase" value="${escapeHtml(profile.kyc.gstNumber)}" />
                </div>
              </div>
            </div>

            <div class="pf-card">
              <div class="pf-card-head"><span>Uploaded Documents (Account Creation)</span></div>
              <div class="pf-docs-grid">${docsMarkup}</div>
            </div>
          </div>

          <div class="pf-actions">
            <span class="pf-note">Changes saved here reflect immediately on both your Profile and the Admin User Directory. Email ID & Mobile Number are locked for security.</span>
            <div class="pf-btn-row">
              <button type="reset" class="pf-btn pf-btn-reset">Reset</button>
              <button type="submit" id="pfSaveBtn" class="pf-btn pf-btn-save">Save Profile Changes</button>
            </div>
          </div>
        </form>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var form = document.getElementById('pfForm');
          var statusEl = document.getElementById('pfStatus');
          var saveBtn = document.getElementById('pfSaveBtn');

          function showStatus(msg, isOk) {
            statusEl.textContent = msg;
            statusEl.className = 'pf-status ' + (isOk ? 'ok' : 'err');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }

          form.addEventListener('submit', async function (e) {
            e.preventDefault();
            statusEl.className = 'pf-status';
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving...';

            var payload = {
              firmName: document.getElementById('pfFirmName').value.trim(),
              personName: document.getElementById('pfPersonName').value.trim(),
              address: document.getElementById('pfAddress').value.trim(),
              city: document.getElementById('pfCity').value.trim(),
              state: document.getElementById('pfState').value.trim(),
              pincode: document.getElementById('pfPincode').value.trim(),
              remark: document.getElementById('pfRemark').value.trim(),
              birthDate: document.getElementById('pfBirthDate').value.trim(),
              whatsappNumber: document.getElementById('pfWhatsappNumber').value.trim(),
              whatsappGroupName: document.getElementById('pfWhatsappGroup').value.trim(),
              accountHolderName: document.getElementById('pfAccHolder').value.trim(),
              bankAccountNo: document.getElementById('pfBankAccNo').value.trim(),
              bankName: document.getElementById('pfBankName').value.trim(),
              branchName: document.getElementById('pfBranchName').value.trim(),
              ifscCode: document.getElementById('pfIfscCode').value.trim().toUpperCase(),
              panNumber: document.getElementById('pfPanNumber').value.trim().toUpperCase(),
              aadharNumber: document.getElementById('pfAadharNumber').value.trim(),
              gstNumber: document.getElementById('pfGstNumber').value.trim().toUpperCase()
            };

            try {
              var res = await fetch('/api/user/profile', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
              });
              var data = await res.json();
              if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Failed to update profile.');
              }
              showStatus(data.message || 'Profile updated successfully.', true);
            } catch (err) {
              showStatus(err.message || 'Error updating profile.', false);
            } finally {
              saveBtn.disabled = false;
              saveBtn.textContent = 'Save Profile Changes';
            }
          });
        })();
      </script>
    `;

    const rawHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My Profile - API User Panel</title>
  <link rel="icon" type="image/x-icon" href="/api/favicon">
  <link rel="stylesheet" href="/assets/plugins/bootstrap/css/bootstrap.css">
  <link rel="stylesheet" href="/assets/iconfonts/font-awesome/css/font-awesome.min.css">
  <style>
    :root{--bg-canvas:radial-gradient(circle at 12% 10%,#f4f9ff 0%,#e4eff9 48%,#dce9f5 100%);--card-surface:linear-gradient(155deg,rgba(255,255,255,.96),rgba(242,248,254,.94));--card-shadow:0 12px 26px -10px rgba(24,58,102,.16),0 3px 8px -2px rgba(24,58,102,.08),inset 0 1.5px 1px rgba(255,255,255,.98)}
    body{background:var(--bg-canvas)!important;color:#0f2942;font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,Arial,sans-serif;overflow-x:hidden}
    ${extraCss}
  </style>
</head>
<body>
<div class="page">
  <div class="page-main">
    <main class="main-content">
      <div class="container-fluid px-2 pt-2">
        ${bodyHtml}
      </div>
    </main>
  </div>
</div>
${extraScripts}
</body>
</html>`;

    const html = await addPanelChrome(rawHtml, {
      role: 'user',
      userId: user.id,
      db,
      currentPath: '/extra/profile',
    });

    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(html);
  }

  async function handleSaveUserProfile(request, response, session, input = {}) {
    await ensureProfileColumns();

    const currentRes = await db.query(
      'SELECT id, username, email, phone_ciphertext FROM users WHERE id = $1 AND role = \'user\' AND deleted_at IS NULL LIMIT 1',
      [session.id],
    );
    if (!currentRes.rowCount) {
      throw httpError('User account not found.', 404);
    }
    const currentRow = currentRes.rows[0];
    const currentMobile = resolveUserMobile(currentRow);

    if (
      input.email !== undefined &&
      String(input.email || '').trim().toLowerCase() !== String(currentRow.email || '').trim().toLowerCase()
    ) {
      throw httpError('Email ID cannot be modified from user profile.', 400);
    }
    const incomingMobileRaw = input.mobile !== undefined ? String(input.mobile || '').replace(/\D/g, '').slice(-10) : '';
    const currentMobileDigits = String(currentMobile || '').replace(/\D/g, '').slice(-10);
    if (incomingMobileRaw && incomingMobileRaw !== currentMobileDigits) {
      throw httpError('Mobile Number cannot be modified from user profile.', 400);
    }

    const firmName = String(input.firmName || '').trim().slice(0, 140);
    const personName = String(input.personName || '').trim().slice(0, 120);
    const address = String(input.address || '').trim().slice(0, 300);
    const city = String(input.city || '').trim().slice(0, 80);
    const state = String(input.state || '').trim().slice(0, 80);
    const pincode = String(input.pincode || '').trim();
    const remark = String(input.remark || '').trim().slice(0, 200);
    const birthDate = String(input.birthDate || '').trim().slice(0, 20);
    const whatsappNumber = String(input.whatsappNumber || '').trim().replace(/\D/g, '').slice(0, 12);
    const whatsappGroupName = String(input.whatsappGroupName || '').trim().slice(0, 100);

    if (!firmName) throw httpError('Firm / Shop Name is required.', 400);
    if (!personName) throw httpError('Person Name is required.', 400);
    if (!address) throw httpError('Address is required.', 400);
    if (!city) throw httpError('City is required.', 400);
    if (!state) throw httpError('State is required.', 400);
    if (!PIN_REGEX.test(pincode)) throw httpError('Pincode must be a valid 6-digit number.', 400);
    if (whatsappNumber && whatsappNumber.length < 10) {
      throw httpError('WhatsApp Number must contain 10 to 12 digits.', 400);
    }

    const ifscCode = String(input.ifscCode || '').trim().toUpperCase();
    if (ifscCode && !IFSC_REGEX.test(ifscCode)) {
      throw httpError('IFSC Code must follow 11-character format (e.g. SBIN0001234).', 400);
    }

    const bankDetails = {
      accountHolderName: String(input.accountHolderName || '').trim().slice(0, 100),
      accountNo: String(input.bankAccountNo || '').trim().slice(0, 30),
      bankName: String(input.bankName || '').trim().slice(0, 80),
      branchName: String(input.branchName || '').trim().slice(0, 80),
      ifscCode,
    };

    const panNumber = String(input.panNumber || '').trim().toUpperCase();
    if (panNumber && !PAN_REGEX.test(panNumber)) {
      throw httpError('PAN Number must match 10-character format (e.g. ABCDE1234F).', 400);
    }
    const aadharNumber = String(input.aadharNumber || '').trim().replace(/\D/g, '');
    if (aadharNumber && aadharNumber.length !== 12) {
      throw httpError('Aadhaar Number must be 12 digits.', 400);
    }
    const gstNumber = String(input.gstNumber || '').trim().toUpperCase().slice(0, 15);

    const client = await db.connect();
    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE users
         SET business_name = $1,
             name = $2,
             address = $3,
             city = $4,
             state = $5,
             pincode = $6,
             whatsapp_number = $7,
             whatsapp_group_name = $8,
             birth_date = $9,
             remark = $10,
             bank_details = $11::jsonb,
             updated_at = now()
         WHERE id = $12 AND role = 'user' AND deleted_at IS NULL`,
        [
          firmName,
          personName,
          address,
          city,
          state,
          pincode,
          whatsappNumber,
          whatsappGroupName,
          birthDate,
          remark,
          JSON.stringify(bankDetails),
          session.id,
        ],
      );

      if (panNumber || aadharNumber || gstNumber) {
        const existingKyc = await client.query(
          'SELECT aadhar_number, pan_number, gst_number FROM user_kyc WHERE user_id = $1 LIMIT 1',
          [session.id],
        );
        if (existingKyc.rowCount > 0) {
          const prev = existingKyc.rows[0];
          await client.query(
            `UPDATE user_kyc
             SET pan_number = $1,
                 aadhar_number = $2,
                 gst_number = $3,
                 updated_at = now()
             WHERE user_id = $4`,
            [
              panNumber || prev.pan_number,
              aadharNumber || prev.aadhar_number,
              gstNumber || prev.gst_number || null,
              session.id,
            ],
          );
        } else if (panNumber && aadharNumber) {
          await client.query(
            `INSERT INTO user_kyc (
               user_id, gst_number, aadhar_number, aadhar_front_data, aadhar_back_data,
               pan_number, pan_card_data, status, reviewed_at
             ) VALUES ($1, $2, $3, '', '', $4, '', 'pending', now())`,
            [session.id, gstNumber || null, aadharNumber, panNumber],
          );
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    sendJson(response, 200, {
      ok: true,
      message: 'Profile details updated successfully.',
    });
  }

  return {
    sendUserProfilePage,
    handleSaveUserProfile,
  };
};
