'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const createUserWalletTopupPage = require('../pages/user-wallet-topup');
const { getUserPanelMenu } = require('../config/user-panel-menu');
const { ADMIN_PANEL_MENU } = require('../config/admin-panel-menu');

test('User Panel Menu Configuration Tests', async (t) => {
  await t.test('User menu includes Dashboard, Reports, Accounts, Khata, Extra and omits Payments/Seller/Redeem/Available Stock items', () => {
    const singleMenu = getUserPanelMenu('single');
    assert.deepStrictEqual(
      singleMenu.map((m) => m.label),
      ['Dashboard', 'Reports', 'Accounts', 'Khata', 'Extra'],
    );

    assert.equal(singleMenu.some((m) => m.label === 'Seller'), false, 'Seller menu must be removed');
    assert.equal(singleMenu.some((m) => m.label === 'Available Stock'), false, 'Available Stock must be removed');
    assert.equal(singleMenu.some((m) => m.label === 'Payments'), false, 'Payments menu must be removed');
  });

  await t.test('Admin Panel Menu omits Seller API Requests and contains all 11 new menus', () => {
    const sellerApiReq = ADMIN_PANEL_MENU.find((m) => m.label === 'Seller API Requests');
    assert.equal(sellerApiReq, undefined, 'Seller API Requests menu must be removed from Admin menu');
    assert.deepStrictEqual(
      ADMIN_PANEL_MENU.map((m) => m.label),
      ['Dashboard', 'Reports', 'Routings', 'Users', 'Payments', 'Accounts', 'Credit', 'APIS', 'Operator', 'Extra', 'Settings'],
    );
  });
});

test('Wallet Topup Request - UTR Validation & Form Attributes', async (t) => {
  await t.test('wallet topup page enforces mandatory UTR and removes optional depositor account field', async () => {
    const mockDb = {
      query: async (sql) => {
        if (sql.includes('admin_bank_accounts')) {
          return {
            rows: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                bank_name: 'AXIS BANK',
                branch_name: 'MAIN',
                account_holder: 'S3 SOLUTION',
                account_number: '918239129312',
                ifsc_code: 'UTIB0001234',
                billing_info: '24x7 Auto',
                cash_deposit_charges: 0,
                is_active: true,
                has_logo: false,
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const { sendWalletTopupRequestPage } = createUserWalletTopupPage({
      db: mockDb,
      formatMinorUnits: (m) => (Number(m) / 100).toFixed(2),
    });

    let renderedHtml = '';
    const mockRes = {
      writeHead: () => {},
      end: (content) => { renderedHtml = content; },
    };

    await sendWalletTopupRequestPage({ id: 'user-1' }, mockRes);

    // Verify UTR is required
    assert.ok(renderedHtml.includes('UTR / Transaction Reference ID'), 'Form must have UTR / Transaction Reference ID label');
    assert.ok(renderedHtml.includes('id="topup-transaction-id"'), 'Form must have topup-transaction-id input');
    assert.ok(renderedHtml.includes('required'), 'topup-transaction-id input must be marked required');
    assert.ok(renderedHtml.includes('1 UTR can only be submitted once lifetime across the entire system'), 'Help text should explain lifetime global UTR uniqueness');

    // Verify depositor account is removed
    assert.ok(!renderedHtml.includes('Your Depositor Account No. (Optional)'), 'Depositor Account No (Optional) must be removed');

    // Verify spin buttons are removed via CSS
    assert.ok(renderedHtml.includes('input[type=number]::-webkit-inner-spin-button'), 'CSS should hide spin buttons on number inputs');
  });
});
