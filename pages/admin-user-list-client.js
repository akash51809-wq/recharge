'use strict';

(() => {
  const modal = document.getElementById('userModal');
  const title = document.getElementById('modalTitle');
  const body = document.getElementById('modalBody');
  let selectedId = '';

  function open(label, content) {
    title.textContent = label;
    body.innerHTML = content;
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    body.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close));
  }
  function close() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }
  function escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  }
  async function post(url, payload) {
    const response = await fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request could not be completed.');
    return result;
  }
  async function get(url) {
    const response = await fetch(url, { method: 'GET', credentials: 'same-origin', cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Failed to fetch data.');
    return result;
  }
  function showError(error, targetId = 'userModalError') {
    const target = document.getElementById(targetId);
    if (target) { target.textContent = error; target.classList.add('show'); }
    else window.alert(error);
  }
  function showSuccess(msg, targetId = 'userModalSuccess') {
    const target = document.getElementById(targetId);
    if (target) { target.textContent = msg; target.classList.add('show'); }
  }
  function hideMessages(errId, succId) {
    const err = document.getElementById(errId);
    const succ = document.getElementById(succId);
    if (err) { err.textContent = ''; err.classList.remove('show'); }
    if (succ) { succ.textContent = ''; succ.classList.remove('show'); }
  }

  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', close));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });

  document.querySelectorAll('[data-edit]').forEach((button) => button.addEventListener('click', () => {
    const user = JSON.parse(button.dataset.edit);
    selectedId = user.id;
    open('Edit User', `<form id="editUserForm"><div class="user-modal-error" id="userModalError"></div><div class="user-modal-grid"><div><label>Name *</label><input name="name" class="form-control" required maxlength="80" value="${escape(user.name)}"></div><div><label>Mobile Number *</label><input name="mobile" class="form-control" required maxlength="14" value="${escape(user.mobile)}"></div><div><label>Email (optional)</label><input name="email" type="email" class="form-control" maxlength="254" value="${escape(user.email)}"></div><div><label>Parent User ID</label><input name="parentUser" class="form-control" maxlength="80" value="${escape(user.parentUser)}" placeholder="Username or ID; blank to remove"><small class="text-muted">Parent must be an active user. Current: ${escape(user.parentName || 'None')}</small></div><div class="wide"><label>Address</label><textarea name="address" class="form-control" maxlength="300" rows="3" placeholder="User address">${escape(user.address)}</textarea></div><div class="user-modal-actions wide"><button type="button" class="btn btn-outline-secondary" data-close>Cancel</button><button class="user-save">Save Changes</button></div></div></form>`);
    body.querySelector('#editUserForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await post(`/api/admin/users/${selectedId}/update`, {
          name: form.elements.namedItem('name').value,
          mobile: form.elements.namedItem('mobile').value,
          email: form.elements.namedItem('email').value,
          parentUser: form.elements.namedItem('parentUser').value,
          address: form.elements.namedItem('address').value,
        });
        window.location.reload();
      } catch (error) { showError(error.message); }
    });
  }));

  document.querySelectorAll('[data-password]').forEach((button) => button.addEventListener('click', () => {
    selectedId = button.dataset.password;
    open(`Change Password · ${button.dataset.user}`, `<form id="passwordForm"><div class="user-modal-error" id="userModalError"></div><p class="text-muted">New password must be between 6 and 128 characters (letters, numbers, and special characters allowed).</p><label>New Password</label><input name="password" type="password" minlength="6" maxlength="128" placeholder="New password (letters, numbers, special characters)" class="form-control" required autocomplete="new-password"><div class="user-modal-actions"><button type="button" class="btn btn-outline-secondary" data-close>Cancel</button><button class="user-save">Set Password</button></div></form>`);
    body.querySelector('#passwordForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        await post(`/api/admin/users/${selectedId}/password`, { password: event.currentTarget.elements.namedItem('password').value });
        window.alert('Password has been updated successfully.'); close();
      } catch (error) { showError(error.message); }
    });
  }));

  async function loadAndRenderConfigure(user, activeTab = 'tab-api') {
    selectedId = user.id;
    open(`Configure · ${escape(user.name)} (${escape(user.userId)})`, '<div class="text-center py-4"><i class="fa fa-spinner fa-spin fa-2x text-primary"></i><p class="mt-2 text-muted">Loading configuration...</p></div>');

    try {
      const data = await get(`/api/admin/users/${selectedId}/configure`);
      const apiTokenPreview = data.user?.apiTokenPreview || user.apiTokenPreview || '';
      const callbackUrl = data.user?.callbackUrl || user.callbackUrl || '';
      const ips = Array.isArray(data.ips) ? data.ips.join('\n') : '';

      const content = `
        <div class="config-nav">
          <button type="button" class="config-nav-btn active" data-target-tab="tab-api">
            <i class="fa fa-key mr-1"></i> API, Webhook & IP Whitelist
          </button>
        </div>

        <div class="config-tab active" id="tab-api">
          <form id="configureApiForm">
            <div class="user-modal-error" id="configApiError"></div>
            <div class="user-modal-success" id="configApiSuccess"></div>

            <div class="form-group mb-3">
              <label class="font-weight-bold">API Token ${apiTokenPreview ? `<span class="badge badge-info ml-1">${escape(apiTokenPreview)}</span>` : ''}</label>
              <div class="input-group">
                <input id="configApiTokenInput" name="apiToken" class="form-control font-monospace" value="" placeholder="${escape(apiTokenPreview ? `Stored Hash (${apiTokenPreview}) - click Generate to issue new` : 'Click Generate or enter new API token')}">
                <div class="input-group-append">
                  <button class="btn btn-outline-secondary" type="button" id="btnCopyToken" title="Copy Token"><i class="fa fa-copy"></i> Copy</button>
                  <button class="btn btn-outline-primary" type="button" id="btnGenToken" title="Generate New Token"><i class="fa fa-refresh"></i> Generate</button>
                </div>
              </div>
              <small class="text-muted">Tokens are one-way hashed (HMAC-SHA-256). Leave blank to keep existing token, or click Generate to show and issue a new token once.</small>
            </div>

            <div class="form-group mb-3">
              <label class="font-weight-bold">Whitelisted IP Address(es)</label>
              <textarea id="configIpsInput" name="ips" class="form-control font-monospace" rows="3" placeholder="Enter allowed IP addresses (one per line or comma separated, e.g. 116.202.172.205)">${escape(ips)}</textarea>
              <small class="text-muted">Requests with buyer API token from any IP not listed here will be rejected.</small>
            </div>

            <div class="form-group mb-3">
              <label class="font-weight-bold">Callback Webhook URL</label>
              <input id="configCallbackUrlInput" name="callbackUrl" type="url" class="form-control" value="${escape(callbackUrl)}" placeholder="https://example.com/api/callback">
              <small class="text-muted">System will POST instant transaction status callbacks to this URL.</small>
            </div>

            <div class="user-modal-actions">
              <button type="button" class="btn btn-outline-secondary" data-close>Cancel</button>
              <button type="submit" class="user-save" id="btnSaveApiConfig"><i class="fa fa-check mr-1"></i> Save Configuration</button>
            </div>
          </form>
        </div>
      `;

      open(`Configure · ${escape(user.name)} (${escape(user.userId)})`, content);

      // Tab switching
      body.querySelectorAll('[data-target-tab]').forEach((tabBtn) => {
        tabBtn.addEventListener('click', () => {
          body.querySelectorAll('.config-nav-btn').forEach((b) => b.classList.remove('active'));
          body.querySelectorAll('.config-tab').forEach((t) => t.classList.remove('active'));
          tabBtn.classList.add('active');
          const target = body.querySelector(`#${tabBtn.dataset.targetTab}`);
          if (target) target.classList.add('active');
        });
      });

      // Copy Token
      const btnCopy = body.querySelector('#btnCopyToken');
      if (btnCopy) {
        btnCopy.addEventListener('click', () => {
          const input = body.querySelector('#configApiTokenInput');
          if (!input) return;
          input.select();
          navigator.clipboard.writeText(input.value).then(() => {
            btnCopy.innerHTML = '<i class="fa fa-check text-success"></i> Copied!';
            setTimeout(() => { btnCopy.innerHTML = '<i class="fa fa-copy"></i> Copy'; }, 2000);
          }).catch(() => {
            window.alert('Token copied: ' + input.value);
          });
        });
      }

      // Generate New Token
      const btnGen = body.querySelector('#btnGenToken');
      if (btnGen) {
        btnGen.addEventListener('click', () => {
          const tokenInput = body.querySelector('#configApiTokenInput');
          if (!tokenInput) return;
          const randomBytes = new Uint8Array(16);
          crypto.getRandomValues(randomBytes);
          const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
          tokenInput.value = 'tok_' + hex;
        });
      }

      // API Config Form Submission
      const apiForm = body.querySelector('#configureApiForm');
      if (apiForm) {
        apiForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          hideMessages('configApiError', 'configApiSuccess');
          const btn = body.querySelector('#btnSaveApiConfig');
          if (btn) btn.disabled = true;

          try {
            const result = await post(`/api/admin/users/${selectedId}/configure`, {
              apiToken: body.querySelector('#configApiTokenInput').value,
              ips: body.querySelector('#configIpsInput').value,
              callbackUrl: body.querySelector('#configCallbackUrlInput').value,
            });
            showSuccess(result.message || 'Configuration saved successfully.', 'configApiSuccess');
          } catch (error) {
            showError(error.message, 'configApiError');
          } finally {
            if (btn) btn.disabled = false;
          }
        });
      }

    } catch (error) {
      showError(error.message);
    }
  }

  document.querySelectorAll('[data-configure]').forEach((button) => button.addEventListener('click', () => {
    const user = JSON.parse(button.dataset.configure);
    loadAndRenderConfigure(user, 'tab-api');
  }));

  document.querySelectorAll('[data-delete]').forEach((button) => button.addEventListener('click', async () => {
    if (!window.confirm(`Are you sure you want to remove user ${button.dataset.user} and block the account?`)) return;
    button.disabled = true;
    try {
      await post(`/api/admin/users/${button.dataset.delete}/delete`, {});
      window.location.reload();
    } catch (error) { window.alert(error.message); button.disabled = false; }
  }));

  document.querySelectorAll('[data-status-user]').forEach((select) => {
    let current = select.value;
    select.addEventListener('change', async () => {
      const next = select.value;
      select.disabled = true;
      try {
        await post(`/api/admin/users/${select.dataset.statusUser}/status`, { status: next });
        current = next;
      } catch (error) {
        select.value = current;
        window.alert(error.message);
      } finally { select.disabled = false; }
    });
  });

  let balanceRefreshRunning = false;
  async function refreshVisibleBalances() {
    const balanceElements = [...document.querySelectorAll('[data-balance-user]')];
    if (!balanceElements.length || balanceRefreshRunning) return;
    balanceRefreshRunning = true;
    try {
      const query = new URLSearchParams();
      balanceElements.forEach((element) => query.append('id', element.dataset.balanceUser));
      const response = await fetch(`/api/admin/users/list-balances?${query}`, { credentials: 'same-origin', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Balance refresh failed.');
      result.balances.forEach((item) => {
        const target = document.querySelector(`[data-balance-user="${CSS.escape(item.userId)}"]`);
        if (target) target.textContent = `₹${item.balance}`;
      });
    } catch (error) {
      console.warn('Live wallet balance refresh failed:', error.message);
    } finally { balanceRefreshRunning = false; }
  }
  const refreshButton = document.querySelector('.user-card-head button');
  if (refreshButton) {
    refreshButton.removeAttribute('onclick');
    refreshButton.addEventListener('click', refreshVisibleBalances);
  }
  refreshVisibleBalances();
  window.setInterval(refreshVisibleBalances, 5000);
})();
