'use strict';

/**
 * Single Unified Prepaid Wallet Helper
 * All user funds, topups, recharge debits, and refunds operate on a single balance (wallets.balance_minor).
 */

function formatRupees(minorValue) {
  const minor = BigInt(minorValue || 0);
  const sign = minor < 0n ? '-' : '';
  const abs = minor < 0n ? -minor : minor;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

async function getWalletMode() {
  return 'single';
}

async function getWalletPolicySettings() {
  return {
    walletMode: 'single',
  };
}

/**
 * Get single unified wallet balance for a user
 * @param {import('pg').Pool|import('pg').PoolClient} db
 * @param {string} userId
 */
async function getUserWalletData(db, userId) {
  const walletRes = await db.query(
    "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR'",
    [userId]
  );
  const wallet = walletRes.rows[0] || {};
  const balanceMinor = BigInt(wallet.balance_minor || 0);

  return {
    mode: 'single',
    walletMode: 'single',
    walletId: wallet.id || null,
    balanceMinor,
    formatted: {
      balance: formatRupees(balanceMinor),
      totalBalance: formatRupees(balanceMinor),
    },
  };
}

function clearPolicyCache() {
  // No-op in single wallet mode; kept for compatibility with callers.
}

module.exports = {
  getWalletMode,
  getWalletPolicySettings,
  getUserWalletData,
  formatRupees,
  clearPolicyCache,
};
