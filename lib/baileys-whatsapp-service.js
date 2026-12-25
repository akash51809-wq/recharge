'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('node:crypto');
const qrcode = require('qrcode');
const pino = require('pino');

let createSupabaseDbPool;
try {
  ({ createSupabaseDbPool } = require('./supabase'));
} catch (_) {}

let makeWASocket;
let useMultiFileAuthState;
let DisconnectReason;
let Browsers;
let fetchLatestBaileysVersion;
let jidNormalizedUser;

try {
  const baileys = require('@whiskeysockets/baileys');
  makeWASocket = baileys.default || baileys.makeWASocket || baileys;
  useMultiFileAuthState = baileys.useMultiFileAuthState;
  DisconnectReason = baileys.DisconnectReason;
  Browsers = baileys.Browsers;
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion;
  jidNormalizedUser = baileys.jidNormalizedUser;
} catch (err) {
  console.warn('[Baileys] Warning: Failed to load @whiskeysockets/baileys:', err.message);
}

class BaileysWhatsappService {
  constructor() {
    this.sock = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr_ready' | 'connected'
    this.qrCode = null;
    this.qrCodeDataUrl = null;
    this.connectedNumber = null;
    this.connectedName = null;
    this.profilePicUrl = null;
    this.lastConnectedAt = null;
    this.lastError = null;
    this.authDir = path.join(__dirname, '../baileys_auth');
    this.isConnecting = false;
    this.reconnectTimer = null;
    this.db = null;
    this._syncDebounceTimer = null;
    this._syncedFileHashes = new Map();
    this._syncedFileStats = new Map();
    this._isSyncingDb = false;
    this._pendingDbResync = false;
    this._sessionTableEnsured = false;
    this._conflictCount = 0;
  }

  setDb(db) {
    if (this.db !== db) {
      this._syncedFileHashes.clear();
      this._syncedFileStats.clear();
      this._sessionTableEnsured = false;
    }
    this.db = db;
  }

  getDb() {
    if (this.db) return this.db;
    if (createSupabaseDbPool) {
      try {
        this.db = createSupabaseDbPool();
      } catch (err) {
        console.warn('[WhatsApp] DB pool initialization warning:', err.message);
      }
    }
    return this.db;
  }

  isSafeSessionFileName(fileName) {
    if (typeof fileName !== 'string') return false;
    const clean = fileName.trim();
    if (!clean || clean.length > 220) return false;
    if (clean.includes('..') || clean.includes('/') || clean.includes('\\') || clean.includes('\0') || path.basename(clean) !== clean) return false;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._@+=-]*\.json$/.test(clean)) return false;
    const rootDir = path.resolve(this.authDir);
    const resolved = path.resolve(rootDir, clean);
    return resolved.startsWith(rootDir + path.sep);
  }

  deriveSessionEncryptionKey() {
    const rawSecret = String(process.env.APP_SECRET || '').trim();
    if (/^[a-f0-9]{64}$/i.test(rawSecret)) {
      return Buffer.from(
        crypto.hkdfSync(
          'sha256',
          Buffer.from(rawSecret, 'hex'),
          Buffer.alloc(0),
          Buffer.from('recharge:whatsapp-session'),
          32,
        ),
      );
    }
    if (process.env.NODE_ENV === 'production') {
      throw new Error('APP_SECRET must be a valid 64-char hex secret in production to encrypt WhatsApp sessions.');
    }
    return crypto.createHash('sha256').update('recharge-whatsapp-session-dev-key').digest();
  }

  encryptSessionPayload(plaintext) {
    const key = this.deriveSessionEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(String(plaintext || ''), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `enc:v1:${Buffer.concat([iv, tag, ciphertext]).toString('base64')}`;
  }

  decryptSessionPayload(storedData) {
    const raw = String(storedData || '');
    if (raw.startsWith('enc:v1:')) {
      const payloadBuf = Buffer.from(raw.slice(7), 'base64');
      if (payloadBuf.length < 29) {
        throw new Error('Corrupted encrypted WhatsApp session payload.');
      }
      const key = this.deriveSessionEncryptionKey();
      const iv = payloadBuf.subarray(0, 12);
      const tag = payloadBuf.subarray(12, 28);
      const ciphertext = payloadBuf.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      return { plaintext, wasLegacyPlaintext: false };
    }
    // Legacy plaintext JSON fallback: verify valid JSON and mark for automatic re-encryption
    JSON.parse(raw);
    return { plaintext: raw, wasLegacyPlaintext: true };
  }

  async restoreSessionFromDb() {
    const db = this.getDb();
    if (!db) return false;
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS whatsapp_session_store (
          file_name VARCHAR(255) PRIMARY KEY,
          file_data TEXT NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT now()
        );
        ALTER TABLE whatsapp_session_store ENABLE ROW LEVEL SECURITY;
      `).catch(() => {});

      const res = await db.query('SELECT file_name, file_data FROM whatsapp_session_store').catch(() => null);
      if (res && res.rowCount > 0) {
        this.ensureAuthDir();
        let writtenCount = 0;
        let legacyEncryptedNeeded = false;
        for (let i = 0; i < res.rows.length; i++) {
          const row = res.rows[i];
          if (!this.isSafeSessionFileName(row.file_name)) {
            console.warn('[WhatsApp Security] Skipped invalid session filename during restore:', String(row.file_name || '').slice(0, 60));
            continue;
          }
          let decrypted;
          try {
            decrypted = this.decryptSessionPayload(row.file_data);
          } catch (decErr) {
            console.warn(`[WhatsApp Security] Skipped invalid/corrupted session entry "${row.file_name}":`, decErr.message);
            continue;
          }
          const destPath = path.resolve(this.authDir, row.file_name);
          const dataStr = decrypted.plaintext;
          const hash = crypto.createHash('sha256').update(dataStr).digest('hex');
          if (!decrypted.wasLegacyPlaintext) {
            this._syncedFileHashes.set(row.file_name, hash);
          } else {
            legacyEncryptedNeeded = true;
          }
          try {
            let needsWrite = true;
            try {
              const existing = await fs.promises.readFile(destPath, 'utf8');
              if (existing === dataStr) needsWrite = false;
            } catch (_) {}
            if (needsWrite) {
              await fs.promises.writeFile(destPath, dataStr, 'utf8');
              writtenCount += 1;
            }
            const st = await fs.promises.stat(destPath);
            if (!decrypted.wasLegacyPlaintext) {
              this._syncedFileStats.set(row.file_name, `${st.mtimeMs}:${st.size}`);
            }
          } catch (_) {}
        }
        if (legacyEncryptedNeeded) {
          this.scheduleSyncToDb(400);
        }
        console.log(`[WhatsApp] Restored ${res.rowCount} auth session files from database (${writtenCount} updated on disk).`);
        return true;
      }
    } catch (err) {
      console.warn('[WhatsApp] Error restoring session files from DB:', err.message);
    }
    return false;
  }

  async syncSessionToDb() {
    const db = this.getDb();
    if (!db) return;
    if (this._isSyncingDb) {
      this._pendingDbResync = true;
      return;
    }
    this._isSyncingDb = true;
    try {
      if (!fs.existsSync(this.authDir)) return;
      const files = await fs.promises.readdir(this.authDir);
      const jsonFiles = files.filter((f) => this.isSafeSessionFileName(f));
      if (jsonFiles.length === 0) return;

      const changed = [];
      for (let i = 0; i < jsonFiles.length; i++) {
        const f = jsonFiles[i];
        const fullPath = path.resolve(this.authDir, f);
        try {
          const st = await fs.promises.stat(fullPath);
          const statSig = `${st.mtimeMs}:${st.size}`;
          if (this._syncedFileStats.get(f) === statSig && this._syncedFileHashes.has(f)) {
            continue;
          }
          const fileData = await fs.promises.readFile(fullPath, 'utf8');
          const hash = crypto.createHash('sha256').update(fileData).digest('hex');
          const encryptedData = this.encryptSessionPayload(fileData);
          this._syncedFileStats.set(f, statSig);
          if (this._syncedFileHashes.get(f) !== hash) {
            changed.push({ fileName: f, fileData: encryptedData, hash, statSig });
          }
        } catch (_) {}
      }
      if (changed.length === 0) return;

      if (!this._sessionTableEnsured) {
        await db.query(`
          CREATE TABLE IF NOT EXISTS whatsapp_session_store (
            file_name VARCHAR(255) PRIMARY KEY,
            file_data TEXT NOT NULL,
            updated_at TIMESTAMPTZ DEFAULT now()
          );
        `).catch(() => {});
        this._sessionTableEnsured = true;
      }

      // Limit concurrent DB upserts to 2 connections so the shared pool is never starved.
      let cursor = 0;
      const workerCount = Math.min(2, changed.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < changed.length) {
          const item = changed[cursor++];
          try {
            await db.query(
              `INSERT INTO whatsapp_session_store (file_name, file_data, updated_at)
               VALUES ($1, $2, now())
               ON CONFLICT (file_name) DO UPDATE SET file_data = EXCLUDED.file_data, updated_at = now()`,
              [item.fileName, item.fileData]
            );
            this._syncedFileHashes.set(item.fileName, item.hash);
            this._syncedFileStats.set(item.fileName, item.statSig);
          } catch (_) {}
        }
      });
      await Promise.all(workers);
      console.log(`[WhatsApp] Synced ${changed.length} changed auth session file(s) to database (skipped ${jsonFiles.length - changed.length} unchanged).`);
    } catch (err) {
      console.warn('[WhatsApp] Session sync to DB warning:', err.message);
    } finally {
      this._isSyncingDb = false;
      if (this._pendingDbResync) {
        this._pendingDbResync = false;
        this.scheduleSyncToDb(1200);
      }
    }
  }

  scheduleSyncToDb(delayMs = 1500) {
    if (this._syncDebounceTimer) clearTimeout(this._syncDebounceTimer);
    this._syncDebounceTimer = setTimeout(() => {
      this._syncDebounceTimer = null;
      void this.syncSessionToDb();
    }, delayMs);
    if (typeof this._syncDebounceTimer.unref === 'function') {
      this._syncDebounceTimer.unref();
    }
  }

  async clearDbSession() {
    this._syncedFileHashes.clear();
    this._syncedFileStats.clear();
    const db = this.getDb();
    if (!db) return;
    try {
      await db.query('DELETE FROM whatsapp_session_store').catch(() => {});
      console.log('[WhatsApp] Cleared auth session store from database.');
    } catch (err) {
      console.warn('[WhatsApp] Error clearing session from DB:', err.message);
    }
  }

  ensureAuthDir() {
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
  }

  async migratePlaintextDbSessions() {
    const db = this.getDb();
    if (!db) return 0;
    let totalMigrated = 0;
    try {
      while (true) {
        const res = await db.query(
          "SELECT file_name, file_data FROM whatsapp_session_store WHERE file_data NOT LIKE 'enc:v1:%' LIMIT 500",
        ).catch(() => null);
        if (!res || !res.rowCount) break;
        const names = [];
        const encrypted = [];
        for (const row of res.rows) {
          if (!this.isSafeSessionFileName(row.file_name)) continue;
          names.push(row.file_name);
          encrypted.push(this.encryptSessionPayload(String(row.file_data || '')));
        }
        if (names.length === 0) break;
        await db.query(
          `UPDATE whatsapp_session_store AS s
           SET file_data = v.file_data, updated_at = now()
           FROM UNNEST($1::varchar[], $2::text[]) AS v(file_name, file_data)
           WHERE s.file_name = v.file_name`,
          [names, encrypted],
        );
        totalMigrated += names.length;
        if (res.rowCount < 500) break;
      }
      if (totalMigrated > 0) {
        console.log(`[WhatsApp Security] Encrypted ${totalMigrated} legacy plaintext session file(s) in database.`);
      }
    } catch (err) {
      console.warn('[WhatsApp Security] Legacy session migration warning:', err.message);
    }
    return totalMigrated;
  }

  async init(db) {
    if (db) this.setDb(db);
    if (!makeWASocket || !useMultiFileAuthState) {
      console.warn('[Baileys] Cannot initialize: @whiskeysockets/baileys not available.');
      return;
    }

    await this.migratePlaintextDbSessions();

    this.ensureAuthDir();
    const credsPath = path.join(this.authDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      // Seed file stat cache from local disk so startup avoids pulling 6,000+ unchanged rows from remote DB
      try {
        const files = await fs.promises.readdir(this.authDir);
        for (const f of files) {
          if (!f.endsWith('.json')) continue;
          try {
            const fullPath = path.join(this.authDir, f);
            const st = await fs.promises.stat(fullPath);
            this._syncedFileStats.set(f, `${st.mtimeMs}:${st.size}`);
            this._syncedFileHashes.set(f, 'local_seeded');
          } catch (_) {}
        }
      } catch (_) {}
    } else {
      // Restore auth state files from PostgreSQL when container filesystem is fresh
      await this.restoreSessionFromDb();
    }

    if (process.env.DISABLE_WHATSAPP_AUTO_CONNECT === 'true') {
      console.log('[Baileys] Auto-connect disabled via DISABLE_WHATSAPP_AUTO_CONNECT.');
      return;
    }
    if (fs.existsSync(credsPath)) {
      console.log('[Baileys] Existing credentials found. Auto-connecting WhatsApp session...');
      try {
        await this.connect({ force: true });
      } catch (err) {
        console.error('[Baileys] Auto-connect on init failed:', err.message);
      }
    }
  }

  async connect({ force = false, fresh = false } = {}) {
    if (!makeWASocket || !useMultiFileAuthState) {
      throw new Error('Baileys library is not available.');
    }

    // If already connected and not forcing reconnect, return current status
    if (this.sock && this.status === 'connected' && !force && !fresh) {
      return this.getStatus();
    }

    if (fresh) {
      this.clearAuthFiles();
      await this.clearDbSession();
    }

    this.ensureAuthDir();

    // Prevent concurrent connect executions
    if (this.isConnecting && !force) {
      return this.getStatus();
    }
    this.isConnecting = true;
    this.status = 'connecting';
    this.lastError = null;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    try {
      // 1. Get latest WhatsApp Web version to avoid protocol handshake mismatch
      let waVersion = [2, 3000, 1043857760];
      if (typeof fetchLatestBaileysVersion === 'function') {
        try {
          const vInfo = await fetchLatestBaileysVersion();
          if (vInfo && vInfo.version) waVersion = vInfo.version;
        } catch (_) {}
      }

      // 2. Load auth state from disk
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      // Clean up previous socket listeners if existing
      if (this.sock) {
        try {
          this.sock.ev.removeAllListeners('connection.update');
          this.sock.ev.removeAllListeners('creds.update');
          this.sock.end(undefined);
        } catch (_) {}
        this.sock = null;
      }

      const logger = pino({ level: 'silent' });

      // 3. Create WhatsApp Web socket
      // Critical: Browsers.ubuntu('Chrome'), syncFullHistory: false, shouldSyncHistoryMessage: () => false
      const sock = makeWASocket({
        version: waVersion,
        auth: state,
        logger,
        printQRInTerminal: false,
        browser: Browsers ? Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '22.04.4'],
        // DO NOT sync full history or background past messages
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        getMessage: async () => undefined,
        markOnlineOnConnect: true,
        generateHighQualityLinkPreview: false,
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
      });

      this.sock = sock;

      // 4. Save credentials whenever updated during QR scan pairing handshake
      sock.ev.on('creds.update', async () => {
        try {
          await saveCreds();
          this.scheduleSyncToDb(1500);
        } catch (saveErr) {
          console.error('[Baileys] Error saving credentials:', saveErr.message);
        }
      });

      // 5. Connection lifecycle handling
      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        // QR Code generated
        if (qr) {
          this.qrCode = qr;
          try {
            this.qrCodeDataUrl = await qrcode.toDataURL(qr, { margin: 2, scale: 6 });
          } catch (qrErr) {
            console.error('[Baileys] QR DataURL conversion error:', qrErr.message);
          }
          this.status = 'qr_ready';
          console.log('[Baileys] QR code ready for scanning.');
        }

        // Connecting
        if (connection === 'connecting') {
          if (this.status !== 'qr_ready') {
            this.status = 'connecting';
          }
        }

        // Successfully Connected
        if (connection === 'open') {
          this.status = 'connected';
          this.qrCode = null;
          this.qrCodeDataUrl = null;
          this.lastError = null;
          this._conflictCount = 0;
          this.lastConnectedAt = new Date().toISOString();

          const rawId = sock.user?.id || '';
          this.connectedNumber = rawId ? rawId.split(':')[0].replace(/@.*/, '') : '';
          this.connectedName = sock.user?.name || sock.user?.notify || '';
          console.log(`[Baileys] WhatsApp connected successfully as: ${this.connectedNumber} (${this.connectedName || 'No Name'})`);

          // Fetch WhatsApp Profile Picture (DP) asynchronously after socket stabilizes
          setTimeout(() => {
            void this.fetchProfilePicture();
          }, 1200);

          // Debounced sync of changed credentials to database
          this.scheduleSyncToDb(1000);
        }

        // Connection Closed
        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error)?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason?.loggedOut;

          console.log(`[Baileys] Connection closed. StatusCode: ${statusCode}, isLoggedOut: ${isLoggedOut}`);

          if (isLoggedOut) {
            this.status = 'disconnected';
            this.connectedNumber = null;
            this.connectedName = null;
            this.profilePicUrl = null;
            this.qrCode = null;
            this.qrCodeDataUrl = null;
            this.lastError = 'Logged out by user or server.';
            this.clearAuthFiles();
            await this.clearDbSession();
          } else if (statusCode === DisconnectReason?.connectionReplaced || statusCode === 440) {
            this._conflictCount += 1;
            if (this._conflictCount >= 3) {
              this.status = 'disconnected';
              this.lastError = 'WhatsApp session is active on another instance (440 conflict). Reconnect manually when ready.';
              console.warn('[Baileys] Pausing auto-reconnect after repeated 440 session conflicts (another server holds this session).');
            } else {
              const delay = 15000 * this._conflictCount;
              this.status = 'connecting';
              console.log(`[Baileys] Session conflict (440); backing off reconnect for ${delay}ms...`);
              if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
              this.reconnectTimer = setTimeout(() => {
                this.connect({ force: true }).catch((rErr) => {
                  console.error('[Baileys] Reconnect error:', rErr.message);
                });
              }, delay);
            }
          } else {
            // When user scans the QR code, WhatsApp sends restartRequired (code 515)
            // to finalize noise authentication. Auto-reconnecting immediately completes the pairing!
            const isRestart = statusCode === DisconnectReason?.restartRequired || statusCode === 515;
            const delay = isRestart ? 300 : 2500;
            this.status = 'connecting';
            console.log(`[Baileys] Auto-reconnecting session in ${delay}ms (reason: ${statusCode})...`);

            if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
              this.connect({ force: true }).catch((rErr) => {
                console.error('[Baileys] Reconnect error:', rErr.message);
              });
            }, delay);
          }
        }
      });

      // Active wait: poll until QR code or connection is ready (up to 7.5 seconds)
      // This ensures that when connect() finishes, the QR code is ALREADY generated and returned in the HTTP response!
      const startWait = Date.now();
      const maxWait = 7500;
      while (Date.now() - startWait < maxWait) {
        if ((this.status === 'qr_ready' && this.qrCodeDataUrl) || this.status === 'connected') {
          break;
        }
        await new Promise(r => setTimeout(r, 200));
      }

    } catch (err) {
      console.error('[Baileys] Connect error:', err.message);
      this.status = 'disconnected';
      this.lastError = err.message;
    } finally {
      this.isConnecting = false;
    }

    return this.getStatus();
  }

  async logout() {
    this.status = 'disconnected';
    this.connectedNumber = null;
    this.connectedName = null;
    this.profilePicUrl = null;
    this.qrCode = null;
    this.qrCodeDataUrl = null;
    this.lastError = null;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.sock) {
      try {
        await this.sock.logout();
      } catch (_) {}
      try {
        this.sock.end(undefined);
      } catch (_) {}
      this.sock = null;
    }

    this.clearAuthFiles();
    await this.clearDbSession();
    console.log('[Baileys] WhatsApp logged out and session cleared.');
    return this.getStatus();
  }

  clearAuthFiles() {
    this._syncedFileHashes.clear();
    this._syncedFileStats.clear();
    try {
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        fs.mkdirSync(this.authDir, { recursive: true });
      }
    } catch (err) {
      console.error('[Baileys] Error clearing auth files:', err.message);
    }
  }

  async fetchProfilePicture() {
    if (!this.sock || this.status !== 'connected') {
      return null;
    }
    if (this._isFetchingPic) {
      return this.profilePicUrl;
    }
    this._isFetchingPic = true;
    try {
      const candidates = [];
      if (this.sock.user?.id) candidates.push(this.sock.user.id);
      if (this.sock.user?.lid) candidates.push(this.sock.user.lid);
      if (this.connectedNumber) {
        const clean = String(this.connectedNumber).replace(/\D/g, '');
        if (clean) candidates.push(`${clean}@s.whatsapp.net`);
      }

      for (const rawJid of candidates) {
        if (!rawJid) continue;
        const userJid = typeof jidNormalizedUser === 'function'
          ? jidNormalizedUser(rawJid)
          : (rawJid.split(':')[0].replace(/@.*/, '') + '@s.whatsapp.net');

        if (typeof this.sock.profilePictureUrl === 'function') {
          // 1. Try 'preview' first (fast and reliable thumbnail, less restricted by privacy)
          let dp = await this.sock.profilePictureUrl(userJid, 'preview', 7000).catch(() => null);

          // 2. If no preview returned, try 'image'
          if (!dp) {
            dp = await this.sock.profilePictureUrl(userJid, 'image', 7000).catch(() => null);
          }

          if (dp) {
            this.profilePicUrl = dp;
            console.log('[Baileys] WhatsApp Profile Picture fetched successfully for', userJid);

            // Asynchronously attempt to upgrade to high-resolution image if currently using preview
            this.sock.profilePictureUrl(userJid, 'image', 7000)
              .then((highRes) => {
                if (highRes) {
                  this.profilePicUrl = highRes;
                }
              })
              .catch(() => {});

            return dp;
          }
        }
      }
      console.log('[Baileys] No WhatsApp Profile Picture found or restricted by user privacy settings.');
    } catch (err) {
      console.warn('[Baileys] Could not fetch profile picture:', err.message);
    } finally {
      this._isFetchingPic = false;
    }
    return null;
  }

  getStatus() {
    // If connected and profile picture hasn't been resolved yet, trigger a background fetch attempt
    if (this.status === 'connected' && !this.profilePicUrl && !this._isFetchingPic) {
      void this.fetchProfilePicture();
    }

    return {
      status: this.status, // 'connected' | 'qr_ready' | 'connecting' | 'disconnected'
      isConnected: this.status === 'connected',
      connectedNumber: this.connectedNumber,
      connectedName: this.connectedName,
      profilePicUrl: this.profilePicUrl,
      connectedAt: this.lastConnectedAt,
      // If not connected and a QR code data url exists, keep returning it so UI never blanks out
      qrCodeDataUrl: this.status !== 'connected' ? (this.qrCodeDataUrl || null) : null,
      lastError: this.lastError,
    };
  }

  async resolveTargetJid(toTarget) {
    const raw = String(toTarget || '').trim();
    if (!raw) {
      throw new Error('Invalid recipient mobile number. Target cannot be empty.');
    }
    if (raw.endsWith('@g.us') || raw.endsWith('@s.whatsapp.net')) {
      return { jid: raw, isGroup: raw.endsWith('@g.us'), label: raw };
    }

    const compact = raw.replace(/[\s+\-()]/g, '');
    // Purely phone-like input (digits / phone punctuation)
    if (/^\d+$/.test(compact)) {
      if (compact.length < 10) {
        throw new Error('Invalid recipient mobile number. Must have at least 10 digits.');
      }
      const mobile10 = compact.slice(-10);
      const cleanNumber = `91${mobile10}`;
      return { jid: `${cleanNumber}@s.whatsapp.net`, isGroup: false, label: cleanNumber };
    }

    // Non-numeric text -> treat as WhatsApp Group Name
    if (this.sock && typeof this.sock.groupFetchAllParticipating === 'function') {
      const groupsMap = await this.sock.groupFetchAllParticipating();
      const targetLower = raw.toLowerCase();
      for (const [jid, meta] of Object.entries(groupsMap || {})) {
        const subj = String(meta?.subject || '').trim().toLowerCase();
        if (subj && (subj === targetLower || subj.includes(targetLower))) {
          return { jid, isGroup: true, label: meta.subject || raw };
        }
      }
      throw new Error(`WhatsApp Group "${raw}" was not found in participating groups.`);
    }

    throw new Error('WhatsApp client cannot resolve group because session is disconnected.');
  }

  async sendMessage(toNumber, message) {
    const raw = String(toNumber || '').trim();
    if (!raw) {
      return { sent: false, error: 'Invalid recipient mobile number. Must have at least 10 digits.' };
    }
    const compact = raw.replace(/[\s+\-()]/g, '');
    if (/^\d+$/.test(compact) && compact.length < 10) {
      return { sent: false, error: 'Invalid recipient mobile number. Must have at least 10 digits.' };
    }

    if (!this.sock || this.status !== 'connected') {
      return {
        sent: false,
        error: 'WhatsApp is not connected. Please scan the QR code in Admin Service Settings to link your WhatsApp account.',
        status: this.status,
      };
    }

    let resolved;
    try {
      resolved = await this.resolveTargetJid(raw);
    } catch (resolveErr) {
      return { sent: false, error: resolveErr.message };
    }

    try {
      const result = await this.sock.sendMessage(resolved.jid, { text: String(message || '') });
      return {
        sent: true,
        messageId: result?.key?.id,
        timestamp: result?.messageTimestamp,
        toNumber: resolved.label,
        isGroup: resolved.isGroup,
        status: 'sent',
      };
    } catch (err) {
      console.error(`[Baileys] Failed to send message to ${resolved.label}:`, err.message);
      return {
        sent: false,
        error: `WhatsApp Send Error: ${err.message}`,
      };
    }
  }

  async sendMediaMessage(toTarget, { mediaBuffer, mimeType = 'image/png', fileName = 'attachment', caption = '' } = {}) {
    if (!this.sock || this.status !== 'connected') {
      return {
        sent: false,
        error: 'WhatsApp is not connected. Please scan the QR code in Admin Service Settings to link your WhatsApp account.',
        status: this.status,
      };
    }
    if (!Buffer.isBuffer(mediaBuffer) || mediaBuffer.length === 0) {
      return this.sendMessage(toTarget, caption);
    }

    let resolved;
    try {
      resolved = await this.resolveTargetJid(toTarget);
    } catch (resolveErr) {
      return { sent: false, error: resolveErr.message };
    }

    const cleanMime = String(mimeType || 'image/png').toLowerCase();
    const msgPayload = cleanMime.startsWith('image/')
      ? { image: mediaBuffer, caption: String(caption || ''), mimetype: cleanMime }
      : { document: mediaBuffer, mimetype: cleanMime, fileName: String(fileName || 'document.pdf'), caption: String(caption || '') };

    try {
      const result = await this.sock.sendMessage(resolved.jid, msgPayload);
      return {
        sent: true,
        messageId: result?.key?.id,
        timestamp: result?.messageTimestamp,
        toNumber: resolved.label,
        isGroup: resolved.isGroup,
        status: 'sent',
      };
    } catch (err) {
      console.error(`[Baileys] Failed to send media to ${resolved.label}:`, err.message);
      return {
        sent: false,
        error: `WhatsApp Media Send Error: ${err.message}`,
      };
    }
  }
}

const instance = new BaileysWhatsappService();
module.exports = instance;
