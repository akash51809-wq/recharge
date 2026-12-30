'use strict';

const crypto = require('node:crypto');
const { escapeHtml } = require('../lib/page-utils');
const { renderAdminShellPage } = require('../lib/admin-dashboard-ui');
const { hashApiToken, maskApiToken, generateRawApiToken } = require('../lib/api-token-utils');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PIN_REGEX = /^\d{6}$/;
const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PAN_REGEX = /^[A-Z]{5}\d{4}[A-Z]$/;
const DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_SINGLE_IMAGE_LEN = 380_000;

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

function generateStrongPassword(length = 10) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '@#$&!';
  const all = upper + lower + digits + symbols;
  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    symbols[crypto.randomInt(0, symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  return chars.sort(() => crypto.randomInt(-1, 2)).join('');
}

function sanitizeImageDataUrl(raw, label) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (!DATA_IMAGE_REGEX.test(value)) {
    throw Object.assign(new Error(`${label} must be a valid PNG, JPG, or WEBP image.`), { statusCode: 400 });
  }
  if (value.length > MAX_SINGLE_IMAGE_LEN) {
    throw Object.assign(new Error(`${label} is too large. Please upload a smaller image.`), { statusCode: 400 });
  }
  return value;
}

module.exports = function createAdminUserAddPage({
  db,
  encryptMobile,
  normalizeIndianMobile,
  lookupMobile,
  argon2,
  sendNotificationEvent,
  decryptServiceConfig,
  sendJson,
  httpError,
}) {
  async function ensureUserMetadataColumns() {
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
    `);
  }

  async function sendAdminUserAddPage(admin, response) {
    await ensureUserMetadataColumns();

    const parentsRes = await db.query(
      `SELECT id, username, name, COALESCE(business_name, '') AS business_name
       FROM users
       WHERE role = 'user' AND deleted_at IS NULL
       ORDER BY name ASC
       LIMIT 500`,
    ).catch(() => ({ rows: [] }));

    const parentOptions = (parentsRes.rows || []).map((u) => {
      const label = u.business_name && u.business_name !== u.name
        ? `${u.business_name} - ${u.name} (${u.username})`
        : `${u.name} (${u.username})`;
      return `<option value="${escapeHtml(u.id)}">${escapeHtml(label)}</option>`;
    }).join('');

    const stateOptions = INDIAN_STATES.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    const bankOptions = COMMON_BANKS.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');

    const extraCss = `
      .ua-wrap { width: 100%; padding: 0; }
      .ua-card {
        background: var(--card-surface);
        border: 1px solid rgba(255, 255, 255, 0.95);
        border-top: 2.5px solid #0284c7;
        border-radius: 13px;
        box-shadow: var(--card-shadow);
        padding: 7px 11px 9px;
        margin-bottom: 8px;
      }
      .ua-sec-title {
        font-size: 11.5px;
        font-weight: 800;
        color: #0284c7;
        text-transform: uppercase;
        letter-spacing: 0.35px;
        margin: 0 0 6px;
        padding-bottom: 4px;
        border-bottom: 1px solid #d8e5f3;
        display: flex;
        align-items: center;
        gap: 6px;
      }
      .ua-sec-title::before {
        content: "";
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: linear-gradient(145deg, #38bdf8, #0284c7);
        box-shadow: 0 0 0 2.5px rgba(14, 165, 233, 0.16);
        flex-shrink: 0;
      }
      .ua-lbl {
        display: block;
        font-size: 10.5px;
        font-weight: 700;
        color: #51657a;
        margin-bottom: 1px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ua-lbl .req { color: #e11d48; margin-left: 1px; }
      .ua-lbl .hint { color: #e11d48; font-style: italic; font-weight: 600; font-size: 9.5px; }
      .ua-input, .ua-select, .ua-textarea {
        width: 100%;
        height: 26px;
        padding: 2px 8px;
        font-size: 11px;
        font-weight: 600;
        color: #0f2942;
        background: linear-gradient(180deg, #ffffff 0%, #f4f9ff 100%);
        border: 1px solid #d4e3f3;
        border-radius: 7px;
        box-shadow: inset 0 1px 2px rgba(24, 58, 102, 0.05);
        outline: none;
      }
      .ua-textarea {
        height: 44px;
        padding: 4px 8px;
        resize: vertical;
        line-height: 1.25;
      }
      .ua-input:focus, .ua-select:focus, .ua-textarea:focus {
        border-color: #0ea5e9;
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.18);
      }
      .ua-row-top {
        display: grid;
        grid-template-columns: 0.95fr 1.4fr 0.65fr 0.65fr 0.65fr 1.35fr;
        gap: 7px;
        align-items: end;
      }
      .ua-row-cols3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 8px;
      }
      .ua-row-cols3 .ua-card { margin-bottom: 0; }
      .ua-stack { display: flex; flex-direction: column; gap: 5px; }
      .ua-subgrid-city {
        display: grid;
        grid-template-columns: 1fr 1.15fr 0.62fr;
        gap: 6px;
      }
      .ua-subgrid-wa {
        display: grid;
        grid-template-columns: 0.85fr 1.25fr;
        gap: 6px;
      }
      .ua-subgrid-mob {
        display: grid;
        grid-template-columns: 0.85fr 0.9fr 1fr;
        gap: 6px;
      }
      .ua-subgrid-acc {
        display: grid;
        grid-template-columns: 1.25fr 0.78fr;
        gap: 6px;
      }
      .ua-subgrid-bank {
        display: grid;
        grid-template-columns: 1.05fr 0.95fr;
        gap: 6px;
      }
      .ua-kyc-row1 {
        display: grid;
        grid-template-columns: 1fr 0.78fr 1fr 0.85fr 1fr 1fr;
        gap: 6px;
        margin-bottom: 6px;
      }
      .ua-kyc-row2 {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 7px;
      }
      .ua-bottom-grid {
        display: grid;
        grid-template-columns: 1fr 1fr 1fr 1.25fr auto;
        gap: 8px;
        align-items: end;
      }
      .ua-upload-box {
        display: flex;
        align-items: center;
        gap: 6px;
        background: rgba(244, 249, 255, 0.85);
        border: 1px dashed #b9d3ee;
        border-radius: 8px;
        padding: 4px 6px;
      }
      .ua-thumb {
        width: 34px;
        height: 34px;
        border-radius: 6px;
        background: #e2edf8;
        color: #64748b;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 9px;
        font-weight: 700;
        text-align: center;
        overflow: hidden;
        flex-shrink: 0;
        border: 1px solid rgba(255,255,255,0.95);
      }
      .ua-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .ua-file-ctrl { min-width: 0; flex: 1; }
      .ua-file-name {
        font-size: 10px;
        font-weight: 600;
        color: #475569;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-bottom: 2px;
      }
      .ua-browse-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 6px;
        background: linear-gradient(145deg, #ffffff, #e9f2fc);
        border: 1px solid #cbdcf0;
        color: #0f2942;
        font-size: 10px;
        font-weight: 700;
        cursor: pointer;
        margin: 0;
      }
      .ua-browse-btn:hover { background: #e0f2fe; color: #0284c7; }
      .ua-actions {
        display: flex;
        align-items: center;
        gap: 7px;
        padding-bottom: 0;
      }
      .ua-btn-save {
        height: 30px;
        padding: 0 18px;
        border: 1px solid rgba(5, 150, 105, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #34d399 0%, #059669 100%);
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 14px -3px rgba(5, 150, 105, 0.4), inset 0 1px 1px rgba(255,255,255,0.55);
      }
      .ua-btn-save:hover:not(:disabled) { transform: translateY(-1px); }
      .ua-btn-save:disabled { opacity: 0.6; cursor: not-allowed; }
      .ua-btn-reset {
        height: 30px;
        padding: 0 16px;
        border: 1px solid rgba(225, 29, 72, 0.25);
        border-radius: 9px;
        background: linear-gradient(145deg, #fb7185 0%, #e11d48 100%);
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 14px -3px rgba(225, 29, 72, 0.35), inset 0 1px 1px rgba(255,255,255,0.5);
      }
      .ua-btn-reset:hover { transform: translateY(-1px); }
      .ua-alert {
        display: none;
        padding: 7px 11px;
        border-radius: 10px;
        font-size: 12px;
        font-weight: 700;
        margin-bottom: 8px;
      }
      .ua-alert.show { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .ua-alert.err { background: #ffe4e6; border: 1px solid #fda4af; color: #be123c; }
      .ua-alert.ok { background: #dcfce7; border: 1px solid #86efac; color: #065f46; }
      @media (max-width: 1120px) {
        .ua-row-top, .ua-row-cols3, .ua-kyc-row1, .ua-kyc-row2, .ua-bottom-grid {
          grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
        }
      }
    `;

    const uploadWidget = (id, label) => `
      <div>
        <span class="ua-lbl">${escapeHtml(label)}</span>
        <div class="ua-upload-box">
          <div class="ua-thumb" id="thumb_${id}">No Img</div>
          <div class="ua-file-ctrl">
            <div class="ua-file-name" id="fname_${id}">No file chosen</div>
            <label class="ua-browse-btn">
              <i class="fa fa-upload"></i> Browse
              <input type="file" accept="image/png,image/jpeg,image/webp" class="d-none ua-file-input" data-target="${id}">
            </label>
          </div>
          <input type="hidden" name="${id}" id="val_${id}" value="">
        </div>
      </div>`;

    const bodyHtml = `
      <div class="ua-wrap" id="adminAddUserPage">
        <div class="ua-alert" id="uaFeedback" role="alert"></div>

        <form id="addUserForm" autocomplete="off">
          <!-- Account Configuration Strip -->
          <section class="ua-card" aria-label="Account Settings">
            <div class="ua-row-top">
              <div>
                <label class="ua-lbl" for="uaUserType">Usertype <span class="req">*</span></label>
                <select id="uaUserType" name="userType" class="ua-select" required>
                  <option value="API">API User</option>
                  <option value="USER">USER</option>
                  <option value="Retailer">Retailer</option>
                  <option value="Distributor">Distributor</option>
                  <option value="Master Distributor">Master Distributor</option>
                </select>
              </div>
              <div>
                <label class="ua-lbl" for="uaParentUserId">Parent</label>
                <select id="uaParentUserId" name="parentUserId" class="ua-select">
                  <option value="">Select New Parent (None)</option>
                  ${parentOptions}
                </select>
              </div>
              <div>
                <label class="ua-lbl" for="uaCapping">Capping Balance <span class="req">*</span></label>
                <input id="uaCapping" name="cappingBalance" type="number" min="0" step="any" class="ua-input" value="0" required>
              </div>
              <div>
                <label class="ua-lbl" for="uaAccountType">Account Type <span class="req">*</span></label>
                <select id="uaAccountType" name="accountType" class="ua-select" required>
                  <option value="P2P">P2P</option>
                  <option value="P2A">P2A</option>
                </select>
              </div>
              <div>
                <label class="ua-lbl" for="uaStatus">Status</label>
                <select id="uaStatus" name="status" class="ua-select">
                  <option value="active">Active</option>
                  <option value="pending">Pending</option>
                  <option value="blocked">Inactive</option>
                </select>
              </div>
              <div>
                <label class="ua-lbl" for="uaRemark">Remark</label>
                <input id="uaRemark" name="remark" type="text" class="ua-input" maxlength="200" placeholder="Remark">
              </div>
            </div>
          </section>

          <!-- 3-Column Core Details -->
          <div class="ua-row-cols3">
            <!-- Company Details -->
            <section class="ua-card" aria-label="Company Details">
              <h6 class="ua-sec-title">Company Details</h6>
              <div class="ua-stack">
                <div>
                  <label class="ua-lbl" for="uaFirmName">Firm/Shop Name <span class="req">*</span></label>
                  <input id="uaFirmName" name="firmName" type="text" class="ua-input" maxlength="100" required placeholder="Firm/Shop Name">
                </div>
                <div>
                  <label class="ua-lbl" for="uaAddress">Address <span class="req">*</span></label>
                  <textarea id="uaAddress" name="address" class="ua-textarea" maxlength="300" required placeholder="Full Shop / Office Address"></textarea>
                </div>
                <div class="ua-subgrid-city">
                  <div>
                    <label class="ua-lbl" for="uaCity">City <span class="req">*</span></label>
                    <input id="uaCity" name="city" type="text" class="ua-input" maxlength="60" required placeholder="City">
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaState">State <span class="req">*</span></label>
                    <select id="uaState" name="state" class="ua-select" required>
                      <option value="">Select State</option>
                      ${stateOptions}
                    </select>
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaPincode">Pincode <span class="req">*</span></label>
                    <input id="uaPincode" name="pincode" type="text" inputmode="numeric" maxlength="6" class="ua-input" required placeholder="6-digit">
                  </div>
                </div>
                <div class="ua-subgrid-wa">
                  <div>
                    <label class="ua-lbl" for="uaWhatsapp">WhatsApp No</label>
                    <input id="uaWhatsapp" name="whatsappNumber" type="text" inputmode="numeric" maxlength="12" class="ua-input" placeholder="10-digit">
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaWaGroup">WhatsApp Group Name</label>
                    <input id="uaWaGroup" name="whatsappGroupName" type="text" maxlength="100" class="ua-input" placeholder="WhatsApp Group">
                  </div>
                </div>
                ${uploadWidget('shopImage', 'Shop Image')}
              </div>
            </section>

            <!-- Personal Details -->
            <section class="ua-card" aria-label="Personal Details">
              <h6 class="ua-sec-title">Personal Details</h6>
              <div class="ua-stack">
                <div>
                  <label class="ua-lbl" for="uaPersonName">Person Name <span class="req">*</span></label>
                  <input id="uaPersonName" name="personName" type="text" class="ua-input" maxlength="80" required placeholder="Person Full Name">
                </div>
                <div>
                  <label class="ua-lbl" for="uaEmail">Email <span class="req">*</span></label>
                  <input id="uaEmail" name="email" type="email" class="ua-input" maxlength="254" required placeholder="Email Address">
                </div>
                <div class="ua-subgrid-mob">
                  <div>
                    <label class="ua-lbl" for="uaMobile">Mobile <span class="req">*</span></label>
                    <input id="uaMobile" name="mobile" type="text" inputmode="numeric" maxlength="10" class="ua-input" required placeholder="10-digit">
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaBirthDate">Birth Date</label>
                    <input id="uaBirthDate" name="birthDate" type="date" class="ua-input">
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaPassword">Password (Opt.)</label>
                    <input id="uaPassword" name="password" type="text" minlength="6" maxlength="128" class="ua-input" placeholder="Auto if blank">
                  </div>
                </div>
                ${uploadWidget('profileImage', 'Profile Picture')}
              </div>
            </section>

            <!-- Bank Details -->
            <section class="ua-card" aria-label="Bank Details">
              <h6 class="ua-sec-title">Bank Details</h6>
              <div class="ua-stack">
                <div>
                  <label class="ua-lbl" for="uaAccHolder">Account Holder Name</label>
                  <input id="uaAccHolder" name="accountHolderName" type="text" class="ua-input" maxlength="100" placeholder="Account Holder Name">
                </div>
                <div class="ua-subgrid-acc">
                  <div>
                    <label class="ua-lbl" for="uaAccNo">Bank Account No</label>
                    <input id="uaAccNo" name="bankAccountNo" type="text" class="ua-input" maxlength="30" placeholder="Bank Account No">
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaIfsc">IFSC Code</label>
                    <input id="uaIfsc" name="ifscCode" type="text" class="ua-input" maxlength="11" style="text-transform:uppercase;" placeholder="IFSC">
                  </div>
                </div>
                <div class="ua-subgrid-bank">
                  <div>
                    <label class="ua-lbl" for="uaBankName">Bank Name</label>
                    <select id="uaBankName" name="bankName" class="ua-select">
                      <option value="">Select Bank</option>
                      ${bankOptions}
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label class="ua-lbl" for="uaBranchName">Branch Name</label>
                    <input id="uaBranchName" name="branchName" type="text" class="ua-input" maxlength="80" placeholder="Branch Name">
                  </div>
                </div>
                ${uploadWidget('chequeImage', 'Cheque/Passbook Picture')}
              </div>
            </section>
          </div>

          <!-- KYC Details -->
          <section class="ua-card" aria-label="KYC Details">
            <h6 class="ua-sec-title">KYC Details</h6>
            <div class="ua-kyc-row1">
              <div>
                <label class="ua-lbl" for="uaFirstName">First Name</label>
                <input id="uaFirstName" name="kycFirstName" type="text" class="ua-input" maxlength="60" placeholder="First Name">
              </div>
              <div>
                <label class="ua-lbl" for="uaMiddleName">Middle Name</label>
                <input id="uaMiddleName" name="kycMiddleName" type="text" class="ua-input" maxlength="60" placeholder="Middle">
              </div>
              <div>
                <label class="ua-lbl" for="uaLastName">Last Name</label>
                <input id="uaLastName" name="kycLastName" type="text" class="ua-input" maxlength="60" placeholder="Last Name">
              </div>
              <div>
                <label class="ua-lbl" for="uaPanNo">PAN No</label>
                <input id="uaPanNo" name="panNumber" type="text" class="ua-input" maxlength="10" style="text-transform:uppercase;" placeholder="ABCDE1234F">
              </div>
              <div>
                <label class="ua-lbl" for="uaAadhaarNo">Aadhaar No</label>
                <input id="uaAadhaarNo" name="aadharNumber" type="text" inputmode="numeric" class="ua-input" maxlength="12" placeholder="12 digits">
              </div>
              <div>
                <label class="ua-lbl" for="uaGstNo">GST No</label>
                <input id="uaGstNo" name="gstNumber" type="text" class="ua-input" maxlength="15" style="text-transform:uppercase;" placeholder="15-char GST">
              </div>
            </div>
            <div class="ua-kyc-row2">
              ${uploadWidget('panCardImage', 'PAN Image')}
              ${uploadWidget('aadharFrontImage', 'Aadhaar Image (Front Side)')}
              ${uploadWidget('aadharBackImage', 'Aadhaar Image (Back Side)')}
              ${uploadWidget('gstImage', 'GST Certificate Image')}
            </div>
          </section>

          <!-- Low Balance Alert Settings + Save / Reset -->
          <section class="ua-card" aria-label="Low Balance Alert Settings">
            <h6 class="ua-sec-title">Low Balance Alert Settings</h6>
            <div class="ua-bottom-grid">
              <div>
                <label class="ua-lbl" for="uaAlert1">First Low Balance Alert <span class="hint">Eg: 1,00,000</span></label>
                <input id="uaAlert1" name="firstAlert" type="number" min="0" step="any" class="ua-input" placeholder="First Low Balance Alert">
              </div>
              <div>
                <label class="ua-lbl" for="uaAlert2">Second Low Balance Alert <span class="hint">Eg: 50,000</span></label>
                <input id="uaAlert2" name="secondAlert" type="number" min="0" step="any" class="ua-input" placeholder="Second Low Balance Alert">
              </div>
              <div>
                <label class="ua-lbl" for="uaAlert3">Third Low Balance Alert <span class="hint">Eg: 10,000</span></label>
                <input id="uaAlert3" name="thirdAlert" type="number" min="0" step="any" class="ua-input" placeholder="Third Low Balance Alert">
              </div>
              <div>
                <span class="ua-lbl">Send Welcome Message (With Password)</span>
                <div class="d-flex align-items-center flex-wrap" style="gap:10px;padding-top:3px;">
                  <label class="small font-weight-bold mb-0 d-inline-flex align-items-center" style="gap:4px;cursor:pointer;">
                    <input type="checkbox" id="uaWelcomeEmail" name="sendWelcomeEmail" value="1" checked> Email
                  </label>
                  <label class="small font-weight-bold mb-0 d-inline-flex align-items-center" style="gap:4px;cursor:pointer;">
                    <input type="checkbox" id="uaWelcomeWa" name="sendWelcomeWhatsapp" value="1" checked> WhatsApp
                  </label>
                  <label class="small font-weight-bold mb-0 d-inline-flex align-items-center" style="gap:4px;cursor:pointer;">
                    <input type="checkbox" id="uaWelcomeSms" name="sendWelcomeSms" value="1"> SMS
                  </label>
                </div>
              </div>
              <div class="ua-actions">
                <button type="submit" id="btnSaveUser" class="ua-btn-save"><i class="fa fa-check mr-1"></i> Save</button>
                <button type="reset" id="btnResetUser" class="ua-btn-reset"><i class="fa fa-refresh mr-1"></i> Reset</button>
              </div>
            </div>
          </section>
        </form>
      </div>
    `;

    const extraScripts = `
      <script>
        (function () {
          var form = document.getElementById('addUserForm');
          var feedback = document.getElementById('uaFeedback');
          var saveBtn = document.getElementById('btnSaveUser');

          function setFeedback(type, htmlMsg) {
            if (!feedback) return;
            feedback.className = 'ua-alert show ' + type;
            feedback.innerHTML = htmlMsg;
            feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }

          function compressImageFile(file, cb) {
            var reader = new FileReader();
            reader.onload = function (ev) {
              var img = new Image();
              img.onload = function () {
                var maxDim = 900;
                var w = img.width;
                var h = img.height;
                if (w > maxDim || h > maxDim) {
                  if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
                  else { w = Math.round((w * maxDim) / h); h = maxDim; }
                }
                var canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                var ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                cb(canvas.toDataURL('image/jpeg', 0.78));
              };
              img.onerror = function () { cb(''); };
              img.src = ev.target.result;
            };
            reader.readAsDataURL(file);
          }

          document.querySelectorAll('.ua-file-input').forEach(function (input) {
            input.addEventListener('change', function () {
              var target = input.dataset.target;
              var file = input.files && input.files[0];
              var fname = document.getElementById('fname_' + target);
              var thumb = document.getElementById('thumb_' + target);
              var hidden = document.getElementById('val_' + target);
              if (!file) {
                if (fname) fname.textContent = 'No file chosen';
                if (thumb) thumb.textContent = 'No Img';
                if (hidden) hidden.value = '';
                return;
              }
              if (fname) fname.textContent = file.name;
              compressImageFile(file, function (dataUrl) {
                if (!dataUrl) return;
                if (hidden) hidden.value = dataUrl;
                if (thumb) {
                  thumb.innerHTML = '';
                  var im = document.createElement('img');
                  im.src = dataUrl;
                  im.alt = target;
                  thumb.appendChild(im);
                }
              });
            });
          });

          if (form) {
            form.addEventListener('reset', function () {
              setTimeout(function () {
                if (feedback) { feedback.className = 'ua-alert'; feedback.innerHTML = ''; }
                document.querySelectorAll('.ua-file-input').forEach(function (inp) {
                  var t = inp.dataset.target;
                  var fn = document.getElementById('fname_' + t);
                  var th = document.getElementById('thumb_' + t);
                  var hd = document.getElementById('val_' + t);
                  if (fn) fn.textContent = 'No file chosen';
                  if (th) th.textContent = 'No Img';
                  if (hd) hd.value = '';
                });
              }, 0);
            });

            form.addEventListener('submit', async function (e) {
              e.preventDefault();
              if (feedback) { feedback.className = 'ua-alert'; feedback.innerHTML = ''; }
              if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; }

              try {
                var fd = new FormData(form);
                var payload = {};
                fd.forEach(function (v, k) {
                  if (typeof v === 'string') payload[k] = v;
                });
                payload.sendWelcomeEmail = Boolean(document.getElementById('uaWelcomeEmail')?.checked);
                payload.sendWelcomeWhatsapp = Boolean(document.getElementById('uaWelcomeWa')?.checked);
                payload.sendWelcomeSms = Boolean(document.getElementById('uaWelcomeSms')?.checked);

                var res = await fetch('/api/admin/users/add', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                var data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Could not create user.');

                var esc = function (s) {
                  return String(s || '').replace(/[&<>"']/g, function (c) {
                    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
                  });
                };

                setFeedback(
                  'ok',
                  '<span><i class="fa fa-check-circle mr-1"></i> User created: <strong>' + esc(data.user.businessName) +
                  '</strong> &bull; User ID: <code>' + esc(data.user.username) + '</code>' +
                  (data.generatedPassword ? ' &bull; Password: <code>' + esc(data.generatedPassword) + '</code>' : '') +
                  '</span><a href="/admin/users/list" style="color:#0284c7;text-decoration:underline;">View in Users List &rarr;</a>'
                );
                form.reset();
              } catch (err) {
                setFeedback('err', '<span><i class="fa fa-exclamation-triangle mr-1"></i> ' + String(err.message || 'Failed to save user').replace(/</g, '&lt;') + '</span>');
              } finally {
                if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = '<i class="fa fa-check mr-1"></i> Save'; }
              }
            });
          }
        })();
      </script>
    `;

    const html = renderAdminShellPage({
      title: 'Add Users - Admin Panel',
      activePath: '/admin/users/add',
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

  async function handleAdminCreateUser(request, response, input) {
    await ensureUserMetadataColumns();

    const firmName = String(input.firmName || '').trim().slice(0, 100);
    const personName = String(input.personName || '').trim().slice(0, 80);
    const emailRaw = String(input.email || '').trim().toLowerCase().slice(0, 254);
    const mobileRaw = String(input.mobile || '').trim();
    const address = String(input.address || '').trim().slice(0, 300);
    const city = String(input.city || '').trim().slice(0, 60);
    const state = String(input.state || '').trim().slice(0, 60);
    const pincode = String(input.pincode || '').trim();
    const rawUserType = String(input.userType || '').trim();
    const userType = ['API', 'USER', 'Retailer', 'Distributor', 'Master Distributor'].includes(rawUserType)
      ? rawUserType
      : 'API';
    const accountType = ['P2P', 'P2A'].includes(String(input.accountType || '').trim().toUpperCase())
      ? String(input.accountType).trim().toUpperCase()
      : 'P2P';
    const status = ['active', 'pending', 'blocked'].includes(String(input.status || '').trim())
      ? String(input.status).trim()
      : 'active';
    const cappingVal = Number(input.cappingBalance || 0);
    const cappingMinor = Number.isFinite(cappingVal) && cappingVal >= 0 ? BigInt(Math.round(cappingVal * 100)) : 0n;
    const remark = String(input.remark || '').trim().slice(0, 200);
    const parentUserIdRaw = String(input.parentUserId || '').trim();

    if (!firmName) throw httpError('Firm/Shop Name is required.', 400);
    if (!personName) throw httpError('Person Name is required.', 400);
    if (!emailRaw || !EMAIL_REGEX.test(emailRaw)) throw httpError('Valid Email address is required.', 400);
    if (!address) throw httpError('Address is required.', 400);
    if (!city) throw httpError('City is required.', 400);
    if (!state) throw httpError('State is required.', 400);
    if (!PIN_REGEX.test(pincode)) throw httpError('Pincode must be a valid 6-digit number.', 400);

    let mobile;
    try {
      mobile = normalizeIndianMobile(mobileRaw);
    } catch {
      throw httpError('Mobile must be a valid 10-digit Indian mobile number.', 400);
    }
    const phoneHash = lookupMobile(mobile);

    let parentUserId = null;
    if (parentUserIdRaw) {
      if (!UUID_REGEX.test(parentUserIdRaw)) throw httpError('Invalid Parent user selected.', 400);
      const pRes = await db.query(
        'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL',
        [parentUserIdRaw],
      );
      if (!pRes.rowCount) throw httpError('Selected Parent user does not exist.', 400);
      parentUserId = pRes.rows[0].id;
    }

    const customPassword = String(input.password || '').trim();
    if (customPassword && (customPassword.length < 6 || customPassword.length > 128)) {
      throw httpError('Password must be between 6 and 128 characters.', 400);
    }
    const plainPassword = customPassword || generateStrongPassword(10);
    const passwordHash = await argon2.hash(plainPassword, {
      type: argon2.argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });

    const whatsappNumber = String(input.whatsappNumber || '').trim().replace(/\D/g, '').slice(0, 12);
    const whatsappGroupName = String(input.whatsappGroupName || '').trim().slice(0, 100);
    const birthDate = String(input.birthDate || '').trim().slice(0, 20);

    const ifscCode = String(input.ifscCode || '').trim().toUpperCase();
    if (ifscCode && !IFSC_REGEX.test(ifscCode)) {
      throw httpError('IFSC Code must follow standard 11-character format (e.g. SBIN0001234).', 400);
    }

    const bankDetails = {
      accountHolderName: String(input.accountHolderName || '').trim().slice(0, 100),
      accountNo: String(input.bankAccountNo || '').trim().slice(0, 30),
      bankName: String(input.bankName || '').trim().slice(0, 80),
      branchName: String(input.branchName || '').trim().slice(0, 80),
      ifscCode,
    };

    const lowBalanceAlerts = {
      firstAlert: String(input.firstAlert || '').trim(),
      secondAlert: String(input.secondAlert || '').trim(),
      thirdAlert: String(input.thirdAlert || '').trim(),
    };

    const profileDocuments = {
      shopImage: sanitizeImageDataUrl(input.shopImage, 'Shop Image'),
      profileImage: sanitizeImageDataUrl(input.profileImage, 'Profile Picture'),
      chequeImage: sanitizeImageDataUrl(input.chequeImage, 'Cheque/Passbook Picture'),
      gstImage: sanitizeImageDataUrl(input.gstImage, 'GST Certificate Image'),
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
    const panCardData = sanitizeImageDataUrl(input.panCardImage, 'PAN Image');
    const aadharFrontData = sanitizeImageDataUrl(input.aadharFrontImage, 'Aadhaar Front Image');
    const aadharBackData = sanitizeImageDataUrl(input.aadharBackImage, 'Aadhaar Back Image');

    const hasKycInput = Boolean(panNumber || aadharNumber || gstNumber || panCardData || aadharFrontData || aadharBackData);
    const kycStatus = hasKycInput && panNumber && aadharNumber ? 'approved' : (hasKycInput ? 'pending' : 'not_submitted');
    const isEndUserCategory = userType === 'USER';
    const rawApiToken = isEndUserCategory ? '' : generateRawApiToken();
    const apiTokenHash = rawApiToken ? hashApiToken(rawApiToken) : null;
    const apiTokenPreview = rawApiToken ? maskApiToken(rawApiToken) : '';

    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const dupCheck = await client.query(
        `SELECT id FROM users
         WHERE deleted_at IS NULL
           AND (lower(username) = lower($1) OR phone_lookup_hash = $2 OR lower(email) = lower($3))
         LIMIT 1`,
        [mobile, phoneHash, emailRaw],
      );
      if (dupCheck.rowCount > 0) {
        throw httpError('A user with this mobile number or email address already exists.', 409);
      }

      const inserted = await client.query(
        `INSERT INTO users (
           username, name, business_name, email, phone_ciphertext, phone_lookup_hash,
           parent_user_id, address, city, state, pincode, password_hash, role, status,
           api_token, api_token_hash, api_token_preview, user_type, account_type, capping_balance_minor, remark,
           whatsapp_number, whatsapp_group_name, birth_date,
           bank_details, low_balance_alerts, profile_documents, kyc_status
         ) VALUES (
           $1, $2, $3, $4, $5, $6,
           $7, $8, $9, $10, $11, $12, 'user', $13,
           NULL, $14, $15, $16, $17, $18, $19,
           $20, $21, $22,
           $23::jsonb, $24::jsonb, $25::jsonb, $26
         ) RETURNING id, username, name, business_name, status, email`,
        [
          mobile, personName, firmName, emailRaw, encryptMobile(mobile), phoneHash,
          parentUserId, address, city, state, pincode, passwordHash, status,
          apiTokenHash, apiTokenPreview, userType, accountType, cappingMinor, remark,
          whatsappNumber, whatsappGroupName, birthDate,
          JSON.stringify(bankDetails), JSON.stringify(lowBalanceAlerts), JSON.stringify(profileDocuments), kycStatus,
        ],
      );

      const createdUser = inserted.rows[0];
      await client.query(
        "INSERT INTO wallets (user_id, currency) VALUES ($1, 'INR') ON CONFLICT DO NOTHING",
        [createdUser.id],
      );

      if (hasKycInput && panNumber && aadharNumber) {
        await client.query(
          `INSERT INTO user_kyc (
             user_id, gst_number, aadhar_number, aadhar_front_data, aadhar_back_data,
             pan_number, pan_card_data, status, reviewed_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
           ON CONFLICT (user_id) DO UPDATE SET
             gst_number = EXCLUDED.gst_number,
             aadhar_number = EXCLUDED.aadhar_number,
             aadhar_front_data = EXCLUDED.aadhar_front_data,
             aadhar_back_data = EXCLUDED.aadhar_back_data,
             pan_number = EXCLUDED.pan_number,
             pan_card_data = EXCLUDED.pan_card_data,
             status = EXCLUDED.status,
             updated_at = now()`,
          [
            createdUser.id,
            gstNumber || null,
            aadharNumber,
            aadharFrontData || '',
            aadharBackData || '',
            panNumber,
            panCardData || '',
            kycStatus === 'approved' ? 'approved' : 'pending',
          ],
        );
      }

      await client.query('COMMIT');

      const sendWelcomeEmail = input.sendWelcomeEmail !== undefined ? Boolean(input.sendWelcomeEmail) : true;
      const sendWelcomeWhatsapp = input.sendWelcomeWhatsapp !== undefined ? Boolean(input.sendWelcomeWhatsapp) : true;
      const sendWelcomeSms = input.sendWelcomeSms !== undefined ? Boolean(input.sendWelcomeSms) : false;

      if (typeof sendNotificationEvent === 'function' && (sendWelcomeEmail || sendWelcomeWhatsapp || sendWelcomeSms)) {
        const reqProto = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
          ? 'https'
          : 'http';
        const reqHost = String(request?.headers?.['x-forwarded-host'] || request?.headers?.host || '127.0.0.1:3000')
          .split(',')[0]
          .trim();
        sendNotificationEvent({
          db,
          decryptServiceConfig,
          eventKey: 'new_user_creation',
          userId: createdUser.id,
          userName: createdUser.name,
          recipientMobile: whatsappGroupName || whatsappNumber || mobile,
          recipientEmail: emailRaw,
          channels: {
            email: sendWelcomeEmail,
            whatsapp: sendWelcomeWhatsapp,
            sms: sendWelcomeSms,
            mobile: true,
          },
          params: {
            name: personName,
            firm_name: firmName,
            username: mobile,
            mobile,
            email: emailRaw,
            password: plainPassword,
            user_type: userType,
            login_url: `${reqProto}://${reqHost}/user/login`,
          },
        }).catch(() => {});
      }

      sendJson(response, 201, {
        ok: true,
        message: 'User created successfully.',
        generatedPassword: plainPassword,
        user: {
          id: createdUser.id,
          username: createdUser.username,
          name: createdUser.name,
          businessName: createdUser.business_name,
          status: createdUser.status,
          email: createdUser.email,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err && err.code === '23505') {
        throw httpError('A user with this mobile number or email already exists.', 409);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  return { sendAdminUserAddPage, handleAdminCreateUser };
};
