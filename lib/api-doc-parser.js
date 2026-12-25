'use strict';

const zlib = require('node:zlib');

/**
 * Pure-Node text extractor for TXT, JSON, HTML, DOCX (OOXML ZIP), DOC, and PDF documents.
 */
function extractTextFromDocumentBuffer(buffer, fileName = '', mimeType = '') {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded API document is empty.');
  }
  const ext = String(fileName || '').split('.').pop().toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  // 1. Plain text / Markdown / JSON / CSV / HTML
  if (['txt', 'md', 'json', 'csv', 'log', 'xml', 'htm', 'html'].includes(ext) || mime.startsWith('text/') || mime.includes('json')) {
    let text = buffer.toString('utf8');
    if (ext === 'html' || ext === 'htm' || mime.includes('html')) {
      text = text.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
    }
    return normalizeExtractedText(text);
  }

  // 2. DOCX (OOXML ZIP archive -> word/document.xml)
  if (ext === 'docx' || mime.includes('wordprocessingml') || (buffer[0] === 0x50 && buffer[1] === 0x4b)) {
    const docxText = extractDocxXmlText(buffer);
    if (docxText && docxText.trim().length > 10) {
      return normalizeExtractedText(docxText);
    }
  }

  // 3. PDF (FlateDecode stream decompression + PDF text operators + ASCII URL fallback)
  if (ext === 'pdf' || mime.includes('pdf') || buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    const pdfText = extractPdfText(buffer);
    if (pdfText && pdfText.trim().length > 10) {
      return normalizeExtractedText(pdfText);
    }
  }

  // 4. Legacy .doc binary or generic UTF-8/UTF-16LE fallback
  const asciiChunks = extractPrintableSequences(buffer);
  if (asciiChunks && asciiChunks.trim().length > 10) {
    return normalizeExtractedText(asciiChunks);
  }

  throw new Error('Could not extract readable text from this file. Please upload a text-based PDF, DOCX, or Notepad (.txt) file.');
}

function normalizeExtractedText(text) {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function extractDocxXmlText(zipBuffer) {
  const chunks = [];
  let offset = 0;
  while (offset + 30 < zipBuffer.length) {
    const sig = zipBuffer.readUInt32LE(offset);
    if (sig !== 0x04034b50) {
      offset++;
      continue;
    }
    const flags = zipBuffer.readUInt16LE(offset + 6);
    const compression = zipBuffer.readUInt16LE(offset + 8);
    let compSize = zipBuffer.readUInt32LE(offset + 18);
    const nameLen = zipBuffer.readUInt16LE(offset + 26);
    const extraLen = zipBuffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart > zipBuffer.length) break;

    const entryName = zipBuffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
    if ((flags & 0x08) && compSize === 0) {
      const nextSig = zipBuffer.indexOf('PK', dataStart);
      if (nextSig > dataStart) compSize = nextSig - dataStart;
    }
    const dataEnd = Math.min(zipBuffer.length, dataStart + compSize);
    if (/^word\/(document|header\d+|footer\d+)\.xml$/i.test(entryName) && dataEnd > dataStart) {
      const compressed = zipBuffer.subarray(dataStart, dataEnd);
      try {
        const xmlBuf = compression === 8 ? zlib.inflateRawSync(compressed) : compressed;
        const xmlStr = xmlBuf.toString('utf8')
          .replace(/<\/w:p>/gi, '\n')
          .replace(/<\/w:tr>/gi, '\n')
          .replace(/<\/w:tc>/gi, ' | ')
          .replace(/<w:tab\/>/gi, ' ')
          .replace(/<[^>]+>/g, '');
        chunks.push(decodeXmlEntities(xmlStr));
      } catch (_) {}
    }
    offset = Math.max(dataEnd, offset + 4);
  }
  return chunks.join('\n');
}

function unescapePdfString(str) {
  return String(str || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractPdfOperators(contentStr) {
  const out = [];
  const arrayTjRegex = /\[([^\]]+)\]\s*TJ/g;
  let m;
  while ((m = arrayTjRegex.exec(contentStr)) !== null) {
    const inner = m[1];
    const parts = [];
    const strRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let sm;
    while ((sm = strRe.exec(inner)) !== null) {
      parts.push(unescapePdfString(sm[1]));
    }
    if (parts.length) out.push(parts.join(''));
  }

  const singleTjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  while ((m = singleTjRegex.exec(contentStr)) !== null) {
    out.push(unescapePdfString(m[1]));
  }
  return out.join(' ');
}

function extractPdfText(pdfBuffer) {
  const latin1 = pdfBuffer.toString('latin1');
  const pieces = [];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  let match;
  let count = 0;
  while ((match = streamRegex.exec(latin1)) !== null && count < 400) {
    count++;
    const rawStream = Buffer.from(match[1], 'latin1');
    let decoded = null;
    try {
      decoded = zlib.inflateSync(rawStream).toString('utf8');
    } catch (_) {
      try {
        decoded = zlib.inflateRawSync(rawStream).toString('utf8');
      } catch (_) {
        decoded = rawStream.toString('utf8');
      }
    }
    if (decoded) {
      const opText = extractPdfOperators(decoded);
      if (opText && opText.trim()) pieces.push(opText);
      const urls = decoded.match(/https?:\/\/[^\s"'<>)\]]+/gi);
      if (urls) pieces.push(urls.join('\n'));
    }
  }

  const directOps = extractPdfOperators(latin1);
  if (directOps && directOps.trim()) pieces.push(directOps);
  const rawUrls = latin1.match(/https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+/gi);
  if (rawUrls) pieces.push(rawUrls.join('\n'));

  return pieces.join('\n');
}

function extractPrintableSequences(buffer) {
  const ascii = buffer.toString('latin1').match(/[A-Za-z0-9:/?&=._\-{}[\]"',;\s]{8,}/g) || [];
  const utf16 = buffer.toString('utf16le').match(/[A-Za-z0-9:/?&=._\-{}[\]"',;\s]{8,}/g) || [];
  return [...ascii, ...utf16].join('\n');
}

const RUNTIME_PARAM_KEYS = /^(mobile|number|mob|mobile_no|msisdn|cust_no|consumer|account|op|opcode|operator|operator_code|company_id|service|amt|amount|price|txnid|txn_id|ref|ref_id|reqid|member_request_txnid|order_id|client_id|circle|circle_code|state|reason|remark|complaintreason|is_stv|format)$/i;

function normalizePlaceholder(paramKey, paramVal) {
  const k = String(paramKey || '').toLowerCase();
  const v = String(paramVal || '').trim();
  if (!v || /^[\[<]?[a-z_ ]+[\]>]?$/i.test(v)) {
    if (/mobile|number|msisdn|cust_no|consumer|account/i.test(k)) return '{NUMBER}';
    if (/opcode|operator|op_code|company_id|service|provider/i.test(k)) return '{OPCODE}';
    if (/amount|amt|price/i.test(k)) return '{AMOUNT}';
    if (/txnid|ref|reqid|order|client|member_req|unique/i.test(k)) return '{TXNID}';
    if (/circle|state|region/i.test(k)) return '{CIRCLE}';
    if (/reason|remark|msg|comment/i.test(k)) return '{REASON}';
  }
  return v;
}

/**
 * Extract required supplier credentials & URL fields dynamically from parsed endpoints and document text.
 */
function extractDynamicRequiredFields(parsedConfig, rawText = '') {
  const fields = [];
  const seen = new Set();

  const addField = (key, label, fieldType, defaultValue = '', placeholder = '', paramKey = '') => {
    const normKey = String(key || '').trim();
    if (!normKey || seen.has(normKey.toLowerCase())) return;
    seen.add(normKey.toLowerCase());
    fields.push({
      key: normKey,
      paramKey: paramKey || normKey,
      label,
      fieldType,
      defaultValue: String(defaultValue || '').trim(),
      placeholder,
      required: true,
    });
  };

  // Detect base URL / domain cleanly
  const endpoints = [parsedConfig.balance, parsedConfig.recharge, parsedConfig.statusCheck, parsedConfig.dispute].filter(Boolean);
  let detectedOrigin = '';
  for (const ep of endpoints) {
    if (ep.url) {
      try {
        const u = new URL(ep.url);
        detectedOrigin = u.origin;
        break;
      } catch (_) {}
    }
  }
  if (detectedOrigin) {
    addField('baseUrl', 'API Domain / Base URL', 'text', detectedOrigin, 'https://api.provider.com');
  }

  // Scan parameters across all endpoints to detect credentials (User ID, Username, Password, Token, PIN, Key)
  const labelAndTypeForParam = (pKey) => {
    const l = pKey.toLowerCase();
    if (/pass|pwd|secret/i.test(l)) return { label: `API Password (${pKey})`, type: 'password' };
    if (/token|apikey|api_key|key|auth/i.test(l)) return { label: `API Token / Key (${pKey})`, type: 'text' };
    if (/pin|mpin/i.test(l)) return { label: `API PIN (${pKey})`, type: 'password' };
    if (/user|member|agent|uid|login|id$/i.test(l)) return { label: `User ID / Username (${pKey})`, type: 'text' };
    return { label: `${pKey}`, type: 'text' };
  };

  for (const ep of endpoints) {
    const params = Array.isArray(ep.parameters) ? ep.parameters : [];
    for (const p of params) {
      const k = String(p.key || '').trim();
      const v = String(p.value || '').trim();
      if (!k || RUNTIME_PARAM_KEYS.test(k)) continue;
      if (/^\{(?:NUMBER|OPCODE|AMOUNT|TXNID|CIRCLE|REASON|ORDERID|DATE)\}$/i.test(v)) continue;
      const meta = labelAndTypeForParam(k);
      const isPlaceholderVal = !v || /^(\{|\[|<)/.test(v) || /^(your_|enter_|demo|test|xxxx|12345)/i.test(v);
      addField(k, meta.label, meta.type, isPlaceholderVal ? '' : v, `Enter ${k}`, k);
    }
  }

  // Fallback check if text explicitly mentions Token / API Password / User ID when URL had stripped creds
  if (fields.length <= 1 && rawText) {
    if (/\b(api_?token|bearer|token)\b/i.test(rawText)) {
      addField('api_token', 'API Token', 'text', '', 'Enter API Token', 'api_token');
    }
    if (/\b(userid|user_id|member_id|username)\b/i.test(rawText)) {
      addField('userid', 'User ID / Username', 'text', '', 'Enter User ID', 'userid');
    }
    if (/\b(password|api_password|pwd)\b/i.test(rawText)) {
      addField('password', 'API Password', 'password', '', 'Enter API Password', 'password');
    }
  }

  return fields;
}

/**
 * Check whether an uploaded API document matches an existing preconfigured template.
 * Returns { id, name, developer_name, reason } or null.
 */
function matchDocumentAgainstTemplates(rawText, parsedConfig, templates = []) {
  const lowerText = String(rawText || '').toLowerCase();
  const detectedUrls = Array.isArray(parsedConfig?.detectedUrls) ? parsedConfig.detectedUrls : [];
  const urlsLower = detectedUrls.map((u) => String(u).toLowerCase());
  const paramKeysLower = new Set();
  for (const ep of [parsedConfig?.balance, parsedConfig?.recharge, parsedConfig?.statusCheck, parsedConfig?.dispute]) {
    for (const p of ep?.parameters || []) {
      if (p && p.key) paramKeysLower.add(String(p.key).toLowerCase());
    }
  }

  let bestMatch = null;
  let bestScore = 0;

  for (const tpl of templates) {
    if (!tpl || !tpl.config) continue;
    const cfg = typeof tpl.config === 'string' ? JSON.parse(tpl.config || '{}') : tpl.config;
    const tplUrls = [cfg.balance?.url, cfg.recharge?.url, cfg.statusCheck?.url, cfg.dispute?.url].filter(Boolean);
    let score = 0;
    const reasons = [];

    // 1. Check real non-placeholder hostname + exact endpoint paths from template config
    for (const tUrl of tplUrls) {
      const clean = String(tUrl).toLowerCase();
      try {
        const fakeFixed = clean.replace(/\{domain\}/g, 'placeholder.local');
        const u = new URL(fakeFixed);
        if (u.hostname !== 'placeholder.local' && urlsLower.some((du) => du.includes(u.hostname))) {
          score += 5;
          reasons.push(`domain (${u.hostname})`);
        }
        const pathOnly = u.pathname;
        if (pathOnly && pathOnly.length > 6 && urlsLower.some((du) => du.includes(pathOnly))) {
          score += 3;
          reasons.push(`endpoint (${pathOnly})`);
        }
      } catch (_) {}
    }

    // 2. Check required parameter signature match (e.g. Apimember_id + Api_password)
    const reqs = Array.isArray(tpl.required_parameters) ? tpl.required_parameters : [];
    const credKeys = reqs.map((r) => String(r.key || '').toLowerCase()).filter((k) => k && k !== 'domain');
    if (credKeys.length > 0) {
      const matchedCreds = credKeys.filter((k) => paramKeysLower.has(k) || lowerText.includes(k));
      if (matchedCreds.length === credKeys.length && credKeys.length >= 2) {
        score += 3;
        reasons.push(`parameters (${matchedCreds.join(', ')})`);
      }
    }

    // 3. Brand/developer keyword match inside doc header/text when combined with at least 1 URL/path match
    const tName = String(tpl.name || '').trim().toLowerCase();
    const devName = String(tpl.developer_name || '').trim().toLowerCase();
    if (score >= 3 && ((tName.length >= 4 && lowerText.includes(tName)) || (devName.length >= 4 && lowerText.includes(devName)))) {
      score += 2;
    }

    if (score >= 5 && score > bestScore) {
      bestScore = score;
      bestMatch = {
        id: tpl.id,
        name: tpl.name,
        developer_name: tpl.developer_name || '',
        reason: reasons.slice(0, 2).join(', '),
      };
    }
  }

  return bestMatch;
}

/**
 * Parse extracted API documentation text into structured Balance, Recharge, Status Check & Dispute configs.
 */
function parseApiDocumentationText(rawText, fileName = '') {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('Document contains no readable text to parse.');
  }

  const lines = text.split(/\r?\n/);
  const urlRegex = /https?:\/\/[^\s"'<>|\]`]+/gi;
  const urlEntries = [];
  const seenUrls = new Set();

  lines.forEach((line, idx) => {
    const matches = line.match(urlRegex);
    if (!matches) return;
    const prevLine = idx > 0 ? lines[idx - 1] : '';
    const context = `${prevLine} ${line}`.toLowerCase();
    matches.forEach((rawUrl) => {
      const cleaned = rawUrl.replace(/[.,;)]+$/, '');
      if (seenUrls.has(cleaned)) return;
      seenUrls.add(cleaned);
      urlEntries.push({ url: cleaned, context });
    });
  });

  if (urlEntries.length === 0) {
    throw new Error('No API endpoint URLs (http:// or https://) were detected in the uploaded document.');
  }

  const splitEndpoint = (fullUrl) => {
    try {
      const u = new URL(fullUrl);
      const baseUrl = `${u.origin}${u.pathname}`;
      const params = [];
      u.searchParams.forEach((val, key) => {
        params.push({ key: String(key).trim(), value: normalizePlaceholder(key, val) });
      });
      return { baseUrl, params, host: u.hostname };
    } catch {
      const qIdx = fullUrl.indexOf('?');
      if (qIdx === -1) return { baseUrl: fullUrl, params: [], host: '' };
      const baseUrl = fullUrl.slice(0, qIdx);
      const sp = new URLSearchParams(fullUrl.slice(qIdx + 1));
      const params = [];
      sp.forEach((val, key) => {
        params.push({ key: String(key).trim(), value: normalizePlaceholder(key, val) });
      });
      return { baseUrl, params, host: '' };
    }
  };

  let balanceEntry = null;
  let rechargeEntry = null;
  let statusEntry = null;
  let disputeEntry = null;

  for (const entry of urlEntries) {
    const combined = `${entry.url.toLowerCase()} ${entry.context}`;
    if (!balanceEntry && /(balance|walletbal|getbal|balcheck|\bbal\b)/i.test(combined)) {
      balanceEntry = entry;
      continue;
    }
    if (!disputeEntry && /(complaint|dispute|complain|ticket|raise_?dispute|refundrequest)/i.test(combined)) {
      disputeEntry = entry;
      continue;
    }
    if (!statusEntry && /(status|checkstatus|getstatus|txnstatus|recheck)/i.test(combined)) {
      statusEntry = entry;
      continue;
    }
    if (!rechargeEntry && /(recharge|transact|dorecharge|transaction|paybill|topup|amount=)/i.test(combined)) {
      rechargeEntry = entry;
      continue;
    }
  }

  if (!rechargeEntry && urlEntries.length > 0) {
    rechargeEntry = urlEntries.find((e) => e !== balanceEntry && e !== statusEntry && e !== disputeEntry) || urlEntries[0];
  }
  if (!balanceEntry && urlEntries.length > 1) {
    balanceEntry = urlEntries.find((e) => e !== rechargeEntry && e !== statusEntry && e !== disputeEntry) || urlEntries[0];
  }
  if (!balanceEntry) balanceEntry = urlEntries[0];

  const responseType = /<\?xml|<[a-zA-Z0-9_]+>[^<]+<\/[a-zA-Z0-9_]+>/i.test(text) && !/"[a-zA-Z0-9_]+"\s*:/.test(text)
    ? 'XML'
    : 'JSON';

  const requestType = /\bPOST\b/i.test(text) && !/\bGET\b/i.test(text) ? 'POST' : 'GET';

  const detectKey = (patterns, fallback) => {
    for (const pat of patterns) {
      const m = text.match(new RegExp(`["'<](${pat})["'>]\\s*(?::|=|>)`, 'i'));
      if (m && m[1]) return m[1];
    }
    return fallback;
  };

  const balanceKey = detectKey(['SellerWalletBalance', 'walletBalance', 'balance', 'mainBalance', 'rem_bal', 'bal', 'amount'], 'balance');
  const statusKey = detectKey(['STATUS', 'status', 'Status', 'res_code', 'statusCode'], 'status');
  const supplierIdKey = detectKey(['ORDERID', 'orderid', 'order_id', 'txnid', 'txn_id', 'rpid'], 'txnid');
  const operatorIdKey = detectKey(['OPTRANSID', 'optransid', 'opt_id', 'opid', 'operator_id', 'op_ref'], 'opid');

  const balParts = splitEndpoint(balanceEntry.url);
  const rechParts = rechargeEntry ? splitEndpoint(rechargeEntry.url) : { baseUrl: '', params: [] };
  const stParts = statusEntry ? splitEndpoint(statusEntry.url) : { baseUrl: '', params: [] };
  const dispParts = disputeEntry ? splitEndpoint(disputeEntry.url) : { baseUrl: '', params: [] };

  const baseFileName = String(fileName || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const hostDomain = balParts.host ? balParts.host.replace(/^(api|www)\./i, '').split('.')[0] : '';
  const detectedName = baseFileName || (hostDomain ? `${hostDomain.charAt(0).toUpperCase()}${hostDomain.slice(1)} API` : 'Custom Supplier API');

  const parsedConfig = {
    detectedName,
    extractedUrlsCount: urlEntries.length,
    detectedUrls: urlEntries.map((u) => u.url),
    balance: {
      url: balParts.baseUrl,
      requestType,
      responseType,
      parameters: balParts.params,
      balanceKey,
    },
    recharge: {
      url: rechParts.baseUrl,
      requestType,
      responseType,
      parameters: rechParts.params,
      statusKey,
      successCodes: 'SUCCESS,1',
      pendingCodes: 'PENDING,2',
      failedCodes: 'FAILED,FAILURE,3,0',
      supplierIdKey,
      operatorIdKey,
    },
    statusCheck: {
      url: stParts.baseUrl,
      requestType,
      responseType,
      parameters: stParts.params,
      statusKey,
      successCodes: 'SUCCESS,1',
      pendingCodes: 'PENDING,2',
      failedCodes: 'FAILED,FAILURE,3,0',
      supplierIdKey,
      operatorIdKey,
    },
    dispute: {
      url: dispParts.baseUrl,
      requestType,
      responseType,
      parameters: dispParts.params,
      statusKey,
    },
  };

  parsedConfig.requiredFields = extractDynamicRequiredFields(parsedConfig, text);
  return parsedConfig;
}

module.exports = {
  extractTextFromDocumentBuffer,
  parseApiDocumentationText,
  matchDocumentAgainstTemplates,
  extractDynamicRequiredFields,
};
