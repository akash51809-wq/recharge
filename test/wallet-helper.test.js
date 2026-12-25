'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { formatRupees, getWalletMode, getWalletPolicySettings, getUserWalletData, clearPolicyCache } = require('../lib/wallet-helper');

describe('Wallet Helper Tests (Single Unified Wallet)', () => {
  it('formats minor units to rupees correctly', () => {
    assert.strictEqual(formatRupees(0n), '0.00');
    assert.strictEqual(formatRupees(100n), '1.00');
    assert.strictEqual(formatRupees(10050n), '100.50');
    assert.strictEqual(formatRupees(5n), '0.05');
  });

  it('always returns single wallet mode', async () => {
    clearPolicyCache();
    const mode = await getWalletMode({});
    assert.strictEqual(mode, 'single');
    const settings = await getWalletPolicySettings({});
    assert.deepStrictEqual(settings, { walletMode: 'single' });
  });

  it('getUserWalletData reads unified balance_minor safely', async () => {
    const mockDb = {
      query: async (sql) => {
        assert.ok(!/buyer_balance_minor|seller_balance_minor|lien_balance_minor/i.test(sql));
        return { rows: [{ id: 'w-1', balance_minor: '12345' }], rowCount: 1 };
      },
    };

    const wallet = await getUserWalletData(mockDb, 'user-1');
    assert.strictEqual(wallet.walletMode, 'single');
    assert.strictEqual(wallet.walletId, 'w-1');
    assert.strictEqual(wallet.balanceMinor, 12345n);
    assert.strictEqual(wallet.formatted.balance, '123.45');
  });

  it('getUserWalletData returns 0n when wallet row is missing or null', async () => {
    const emptyDb = { query: async () => ({ rows: [], rowCount: 0 }) };
    const missing = await getUserWalletData(emptyDb, 'user-2');
    assert.strictEqual(missing.balanceMinor, 0n);
    assert.strictEqual(missing.formatted.balance, '0.00');

    const nullDb = { query: async () => ({ rows: [{ id: null, balance_minor: null }], rowCount: 1 }) };
    const nulled = await getUserWalletData(nullDb, 'user-3');
    assert.strictEqual(nulled.balanceMinor, 0n);
    assert.strictEqual(nulled.walletMode, 'single');
  });
});
