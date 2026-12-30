'use strict';

function formatAmountWithDecimals(minorUnits, decimals = 2) {
  const d = [2, 3, 4].includes(Number(decimals)) ? Number(decimals) : 2;
  return (Number(minorUnits || 0) / 100).toFixed(d);
}

async function appendRechargeLog(db, {
  orderId,
  rechargeId,
  clientId,
  logType,
  url,
  requestData,
  responseData,
  status,
  attemptNum = 1,
}) {
  if (!orderId || !db) return;
  await db.query(
    `INSERT INTO recharge_order_logs (
       order_id, recharge_id, client_id, log_type, url, request_data, response_data,
       request_time, response_time, status, attempt_num
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), $8, $9)`,
    [
      orderId,
      String(rechargeId || ''),
      String(clientId || ''),
      String(logType || 'SystemEvent'),
      String(url || ''),
      typeof requestData === 'string' ? requestData : JSON.stringify(requestData || {}),
      typeof responseData === 'string' ? responseData : JSON.stringify(responseData || {}),
      String(status || ''),
      attemptNum,
    ],
  ).catch(() => {});
}

/**
 * Background / on-demand processor for Auto Success:
 * When `autoSuccessEnabled` is ON, any `pending` order older than `autoSuccessMinutes`
 * is updated to `successful` with `provider_reference = 'AUTO SUCCESS'`, user's commission
 * is credited atomically, callback is sent to the user, and full logs are saved.
 */
async function processPendingAutoSuccess({
  db,
  getGeneralSettings,
  dispatchBuyerCallback,
}) {
  const genSettings = typeof getGeneralSettings === 'function' ? await getGeneralSettings() : {};
  if (!genSettings?.autoSuccessEnabled) {
    return { processed: 0, skipped: true };
  }

  const afterMin = Math.max(1, Number(genSettings.autoSuccessMinutes || 2));
  const decimals = [2, 3, 4].includes(Number(genSettings.decimalPoints)) ? Number(genSettings.decimalPoints) : 2;
  const includeMargin = Boolean(genSettings.returnMarginApiResponseEnabled);

  const dueRes = await db.query(
    `SELECT ro.id, ro.user_id, ro.amount_minor, ro.margin_minor, ro.idempotency_key,
            ro.provider_reference, ro.operator_code, ro.mobile_number, ro.buyer_margin_percent,
            ro.response_payload, u.callback_url
     FROM recharge_orders ro
     JOIN users u ON u.id = ro.user_id
     WHERE ro.status = 'pending'
       AND COALESCE(ro.response_payload->>'auto_success_applied', 'false') <> 'true'
       AND COALESCE(ro.response_payload->>'is_manual', 'false') <> 'true'
       AND ro.created_at <= now() - ($1 || ' minutes')::interval
     ORDER BY ro.created_at ASC
     LIMIT 50`,
    [String(afterMin)],
  );

  let processed = 0;
  for (const row of dueRes.rows || []) {
    const client = await db.connect();
    let updatedBalanceMinor = 0n;
    let applied = false;
    try {
      await client.query('BEGIN');
      const lockOrd = await client.query(
        `SELECT id, status, margin_minor, amount_minor, provider_reference, response_payload
         FROM recharge_orders
         WHERE id = $1 AND status = 'pending'
         FOR UPDATE SKIP LOCKED`,
        [row.id],
      );
      if (!lockOrd.rowCount) {
        await client.query('ROLLBACK');
        continue;
      }

      const ord = lockOrd.rows[0];
      const prevPayload = ord.response_payload && typeof ord.response_payload === 'object'
        ? ord.response_payload
        : {};
      if (prevPayload.auto_success_applied) {
        await client.query('ROLLBACK');
        continue;
      }

      const nextPayload = {
        ...prevPayload,
        auto_success_applied: true,
        auto_success_at: new Date().toISOString(),
        auto_success_previous_ref: ord.provider_reference || '',
        operatorTxnId: 'AUTO SUCCESS',
      };

      await client.query(
        `UPDATE recharge_orders
         SET status = 'successful',
             provider_reference = 'AUTO SUCCESS',
             response_payload = $2::jsonb,
             updated_at = now()
         WHERE id = $1`,
        [ord.id, JSON.stringify(nextPayload)],
      );

      const walletRes = await client.query(
        "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
        [row.user_id],
      );
      if (walletRes.rowCount > 0) {
        const w = walletRes.rows[0];
        updatedBalanceMinor = BigInt(w.balance_minor || 0);
        const b2cPayload = prevPayload && typeof prevPayload.b2c === 'object' ? prevPayload.b2c : null;
        const creditMinor = b2cPayload
          ? BigInt(b2cPayload.cashbackMinor || 0)
          : BigInt(ord.margin_minor || 0);
        const creditRefType = b2cPayload ? 'b2c_cashback' : 'buyer_margin';
        const creditIdemKey = b2cPayload ? `rech_b2c_cb_${row.idempotency_key}` : `rech_comm_${row.idempotency_key}`;
        const creditDesc = b2cPayload ? 'B2C Cashback (auto success)' : 'buyer margin (auto success)';
        if (creditMinor > 0n) {
          const insEntry = await client.query(
            `INSERT INTO wallet_entries (
               wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
             ) VALUES ($1, $2, $3, 'credit', $4, $5, $6)
             ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
             RETURNING id`,
            [w.id, row.user_id, creditMinor, creditRefType, creditIdemKey, creditDesc],
          );
          if (insEntry.rowCount > 0) {
            const balUpd = await client.query(
              'UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
              [creditMinor, w.id],
            );
            if (balUpd.rowCount > 0) updatedBalanceMinor = BigInt(balUpd.rows[0].balance_minor || 0);
          }
        }
      }

      await client.query('COMMIT');
      applied = true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
    } finally {
      client.release();
    }

    if (!applied) continue;
    processed += 1;

    const cbPayload = {
      status: 'SUCCESS',
      recharge_id: row.id,
      txnId: row.id,
      ref_id: row.idempotency_key,
      refId: row.idempotency_key,
      operator: row.operator_code,
      operatorCode: row.operator_code,
      operatorId: 'AUTO SUCCESS',
      opt_id: 'AUTO SUCCESS',
      number: row.mobile_number || '',
      amount: formatAmountWithDecimals(row.amount_minor, decimals),
      balance: formatAmountWithDecimals(updatedBalanceMinor, decimals),
      statuscode: '0',
      message: 'AUTO SUCCESS',
    };
    if (includeMargin) {
      cbPayload.buyer_margin = Number(row.buyer_margin_percent || 0).toFixed(decimals);
    }

    await appendRechargeLog(db, {
      orderId: row.id,
      rechargeId: 'AUTO SUCCESS',
      clientId: row.idempotency_key,
      logType: 'AutoSuccess',
      url: 'System Auto Success Engine',
      requestData: { previousRef: row.provider_reference || '', waitMinutes: afterMin },
      responseData: { status: 'SUCCESS', opt_id: 'AUTO SUCCESS', balance: cbPayload.balance },
      status: 'successful',
      attemptNum: 1,
    });

    if (row.callback_url && typeof dispatchBuyerCallback === 'function') {
      const cbRes = await dispatchBuyerCallback({
        callbackUrl: row.callback_url,
        orderId: row.id,
        payload: cbPayload,
      }).catch((e) => ({ ok: false, error: e.message }));

      await appendRechargeLog(db, {
        orderId: row.id,
        rechargeId: 'AUTO SUCCESS',
        clientId: row.idempotency_key,
        logType: 'UserCallback (AutoSuccess)',
        url: row.callback_url,
        requestData: cbPayload,
        responseData: cbRes || {},
        status: cbRes?.ok ? 'delivered' : 'failed',
        attemptNum: 2,
      });
    }
  }

  return { processed, skipped: false };
}

/**
 * Reconciles an incoming supplier webhook callback against a pending OR auto-succeeded order:
 *  - If supplier returns SUCCESS -> replaces 'AUTO SUCCESS' with real backend `incomingOpId` (without double-crediting margin),
 *    or credits margin if order was still pending, and re-sends updated SUCCESS callback to user + logs to recharge-log.
 *  - If supplier returns FAILED/REFUND -> reverses order to `failed`, refunds wallet net amount
 *    (amount_minor minus any already-credited commission, or full amount_minor if pending),
 *    and sends FAILURE callback to user + logs to recharge-log.
 */
async function reconcileSupplierOrderCallback({
  db,
  getGeneralSettings,
  dispatchBuyerCallback,
  orderLookupKey,
  mappedStatus,
  incomingOpId = '',
  incomingPayload = {},
  apiName = 'Supplier Callback',
}) {
  if (!orderLookupKey || !db) return { orderUpdated: false };

  const genSettings = typeof getGeneralSettings === 'function' ? await getGeneralSettings() : {};
  const decimals = [2, 3, 4].includes(Number(genSettings?.decimalPoints)) ? Number(genSettings.decimalPoints) : 2;
  const includeMargin = Boolean(genSettings?.returnMarginApiResponseEnabled);

  const client = await db.connect();
  let orderRow = null;
  let updatedBalanceMinor = 0n;
  let finalStatus = null;
  let effectiveOpId = String(incomingOpId || '').trim();
  let wasAutoSuccess = false;
  let changed = false;

  try {
    await client.query('BEGIN');
    const findRes = await client.query(
      `SELECT ro.id, ro.user_id, ro.status, ro.amount_minor, ro.margin_minor,
              ro.idempotency_key, ro.provider_reference, ro.operator_code,
              ro.mobile_number, ro.buyer_margin_percent, ro.response_payload,
              u.callback_url
       FROM recharge_orders ro
       JOIN users u ON u.id = ro.user_id
       WHERE ro.idempotency_key = $1
          OR ro.provider_reference = $1
          OR ro.response_payload->>'supplierTxnId' = $1
          OR ro.response_payload->>'auto_success_previous_ref' = $1
       LIMIT 1
       FOR UPDATE`,
      [String(orderLookupKey).trim()],
    );

    if (!findRes.rowCount) {
      await client.query('ROLLBACK');
      return { orderUpdated: false };
    }

    orderRow = findRes.rows[0];
    const prevPayload = orderRow.response_payload && typeof orderRow.response_payload === 'object'
      ? orderRow.response_payload
      : {};
    wasAutoSuccess = Boolean(prevPayload.auto_success_applied);

    if (!effectiveOpId) {
      effectiveOpId = orderRow.provider_reference || orderRow.idempotency_key;
    }

    const walletRes = await client.query(
      "SELECT id, balance_minor FROM wallets WHERE user_id = $1 AND currency = 'INR' FOR UPDATE",
      [orderRow.user_id],
    );
    const wallet = walletRes.rowCount > 0 ? walletRes.rows[0] : null;
    if (wallet) updatedBalanceMinor = BigInt(wallet.balance_minor || 0);

    if (mappedStatus === 'successful') {
      finalStatus = 'successful';
      const nextPayload = {
        ...prevPayload,
        operatorTxnId: effectiveOpId,
        auto_success_finalized: wasAutoSuccess ? 'successful' : undefined,
        callback_payload: incomingPayload,
      };

      await client.query(
        `UPDATE recharge_orders
         SET status = 'successful',
             provider_reference = COALESCE(NULLIF($2, ''), provider_reference),
             callback_status = 'received',
             callback_response = $3,
             callback_last_sent_at = now(),
             response_payload = $4::jsonb,
             updated_at = now()
         WHERE id = $1`,
        [orderRow.id, incomingOpId, JSON.stringify(incomingPayload).slice(0, 1000), JSON.stringify(nextPayload)],
      );

      // Credit commission or B2C cashback ONLY if not already credited
      const b2cCbData = prevPayload && typeof prevPayload.b2c === 'object' ? prevPayload.b2c : null;
      const creditMinor = b2cCbData
        ? BigInt(b2cCbData.cashbackMinor || 0)
        : BigInt(orderRow.margin_minor || 0);
      const creditRefType = b2cCbData ? 'b2c_cashback' : 'buyer_margin';
      const creditIdemKey = b2cCbData ? `rech_b2c_cb_${orderRow.idempotency_key}` : `rech_comm_${orderRow.idempotency_key}`;
      const creditDesc = b2cCbData ? 'B2C Cashback Earned' : 'buyer margin';
      if (wallet && creditMinor > 0n) {
        const insComm = await client.query(
          `INSERT INTO wallet_entries (
             wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
           ) VALUES ($1, $2, $3, 'credit', $4, $5, $6)
           ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
           RETURNING id`,
          [wallet.id, orderRow.user_id, creditMinor, creditRefType, creditIdemKey, creditDesc],
        );
        if (insComm.rowCount > 0) {
          const balRes = await client.query(
            'UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
            [creditMinor, wallet.id],
          );
          if (balRes.rowCount > 0) updatedBalanceMinor = BigInt(balRes.rows[0].balance_minor || 0);
        }
      }
      changed = true;
    } else if (mappedStatus === 'failed' && (orderRow.status === 'pending' || (orderRow.status === 'successful' && wasAutoSuccess))) {
      finalStatus = 'failed';
      const nextPayload = {
        ...prevPayload,
        auto_success_finalized: wasAutoSuccess ? 'failed' : undefined,
        callback_payload: incomingPayload,
      };

      await client.query(
        `UPDATE recharge_orders
         SET status = 'failed',
             provider_reference = COALESCE(NULLIF($2, ''), provider_reference),
             callback_status = 'received',
             callback_response = $3,
             callback_last_sent_at = now(),
             response_payload = $4::jsonb,
             updated_at = now()
         WHERE id = $1`,
        [orderRow.id, incomingOpId, JSON.stringify(incomingPayload).slice(0, 1000), JSON.stringify(nextPayload)],
      );

      if (wallet) {
        const b2cFailData = prevPayload && typeof prevPayload.b2c === 'object' ? prevPayload.b2c : null;
        const amountMinor = b2cFailData
          ? BigInt(orderRow.cost_minor || orderRow.amount_minor || 0)
          : BigInt(orderRow.amount_minor || 0);
        const commMinor = b2cFailData
          ? BigInt(b2cFailData.cashbackMinor || 0)
          : BigInt(orderRow.margin_minor || 0);
        const commKey = b2cFailData ? `rech_b2c_cb_${orderRow.idempotency_key}` : `rech_comm_${orderRow.idempotency_key}`;
        const commAlreadyCredited = await client.query(
          'SELECT id FROM wallet_entries WHERE wallet_id = $1 AND idempotency_key = $2 LIMIT 1',
          [wallet.id, commKey],
        );

        let deltaMinor = 0n;
        const insRef = await client.query(
          `INSERT INTO wallet_entries (
             wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
           ) VALUES ($1, $2, $3, 'credit', 'recharge_refund', $4, $5)
           ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
           RETURNING id`,
          [
            wallet.id,
            orderRow.user_id,
            amountMinor,
            `rech_cb_refund_${orderRow.idempotency_key}`,
            wasAutoSuccess ? 'Auto-Success reversed by supplier failure callback' : 'Recharge failed via supplier callback',
          ],
        );
        if (insRef.rowCount > 0) {
          deltaMinor += amountMinor;
        }

        if (commAlreadyCredited.rowCount > 0 && commMinor > 0n) {
          const insRevComm = await client.query(
            `INSERT INTO wallet_entries (
               wallet_id, user_id, amount_minor, entry_type, reference_type, idempotency_key, description
             ) VALUES ($1, $2, $3, 'debit', 'buyer_margin_reversal', $4, 'Buyer margin reversed after supplier failure')
             ON CONFLICT (wallet_id, idempotency_key) DO NOTHING
             RETURNING id`,
            [wallet.id, orderRow.user_id, commMinor, `rech_cb_comm_rev_${orderRow.idempotency_key}`],
          );
          if (insRevComm.rowCount > 0) {
            deltaMinor -= commMinor;
          }
        }

        if (deltaMinor !== 0n) {
          const balRes = await client.query(
            'UPDATE wallets SET balance_minor = balance_minor + $1, updated_at = now() WHERE id = $2 RETURNING balance_minor',
            [deltaMinor, wallet.id],
          );
          if (balRes.rowCount > 0) updatedBalanceMinor = BigInt(balRes.rows[0].balance_minor || 0);
        }
      }
      changed = true;
    } else if (incomingOpId) {
      await client.query(
        `UPDATE recharge_orders
         SET provider_reference = $2,
             callback_status = 'received',
             callback_response = $3,
             callback_last_sent_at = now(),
             updated_at = now()
         WHERE id = $1`,
        [orderRow.id, incomingOpId, JSON.stringify(incomingPayload).slice(0, 1000)],
      );
      changed = true;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (!orderRow || !changed) {
    return { orderUpdated: false };
  }

  await appendRechargeLog(db, {
    orderId: orderRow.id,
    rechargeId: effectiveOpId,
    clientId: orderRow.idempotency_key,
    logType: wasAutoSuccess ? `SupplierCallback (Reconcile ${finalStatus || 'update'})` : 'SupplierCallback',
    url: apiName,
    requestData: incomingPayload,
    responseData: {
      status: finalStatus || orderRow.status,
      opt_id: effectiveOpId,
      balance: formatAmountWithDecimals(updatedBalanceMinor, decimals),
    },
    status: finalStatus || orderRow.status,
    attemptNum: 3,
  });

  if (finalStatus && orderRow.callback_url && typeof dispatchBuyerCallback === 'function') {
    const isSuccess = finalStatus === 'successful';
    const cbPayload = {
      status: isSuccess ? 'SUCCESS' : 'FAILURE',
      recharge_id: orderRow.id,
      txnId: orderRow.id,
      ref_id: orderRow.idempotency_key,
      refId: orderRow.idempotency_key,
      operator: orderRow.operator_code,
      operatorCode: orderRow.operator_code,
      operatorId: effectiveOpId,
      opt_id: effectiveOpId,
      number: orderRow.mobile_number || '',
      amount: formatAmountWithDecimals(orderRow.amount_minor, decimals),
      balance: formatAmountWithDecimals(updatedBalanceMinor, decimals),
      statuscode: isSuccess ? '0' : '2',
      message: isSuccess ? 'SUCCESS' : 'FAILED (Supplier Callback)',
    };
    if (includeMargin) {
      cbPayload.buyer_margin = isSuccess ? Number(orderRow.buyer_margin_percent || 0).toFixed(decimals) : '0.00';
    }

    const cbRes = await dispatchBuyerCallback({
      callbackUrl: orderRow.callback_url,
      orderId: orderRow.id,
      payload: cbPayload,
    }).catch((e) => ({ ok: false, error: e.message }));

    await appendRechargeLog(db, {
      orderId: orderRow.id,
      rechargeId: effectiveOpId,
      clientId: orderRow.idempotency_key,
      logType: 'UserCallback (SupplierReconcile)',
      url: orderRow.callback_url,
      requestData: cbPayload,
      responseData: cbRes || {},
      status: cbRes?.ok ? 'delivered' : 'failed',
      attemptNum: 4,
    });
  }

  return {
    orderUpdated: true,
    finalStatus: finalStatus || orderRow.status,
    wasAutoSuccess,
    effectiveOpId,
    balance: formatAmountWithDecimals(updatedBalanceMinor, decimals),
  };
}

module.exports = {
  processPendingAutoSuccess,
  reconcileSupplierOrderCallback,
};
