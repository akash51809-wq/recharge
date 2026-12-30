'use strict';

/**
 * ezytm plan API & Operator Lookup Service
 * Fetches live Mobile Operator and Circle using ezytm plan API:
 * https://planapi.in/api/Mobile/OperatorFetchNew?ApiUserID=[USER_ID]&ApiPassword=[PASSWORD]&Mobileno=12XXXXXX90
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_EZYTM_API_URL = process.env.EZYTM_PLAN_API_URL || 'https://planapi.in/api/Mobile/OperatorFetchNew';
const DEFAULT_EZYTM_ROFFER_URL = process.env.EZYTM_ROFFER_API_URL || 'https://planapi.in/api/Mobile/RofferCheck';
const DEFAULT_EZYTM_API_USER_ID = process.env.EZYTM_PLAN_API_USER_ID || process.env.PLAN_API_USER_ID || '';
const DEFAULT_EZYTM_API_PASSWORD = process.env.EZYTM_PLAN_API_PASSWORD || process.env.PLAN_API_PASSWORD || '';
const MOBILE_PLANS_FILE = path.join(__dirname, '..', 'data', 'mobile_plans.json');
const { assertSafePublicUrl } = require('./ssrf-filter');

// In-memory active session cookie jar with TTL
let cachedWebSession = {
  cookies: '',
  expiresAt: 0,
  username: '',
};

/**
 * Normalize circle name to standard system circles
 */
function normalizeCircleName(rawCircle) {
  if (!rawCircle) return 'All';
  const c = String(rawCircle).trim();
  const lower = c.toLowerCase();

  if ((lower.includes('up') || lower.includes('u.p') || lower.includes('uttar pradesh')) && lower.includes('east')) return 'UP East';
  if ((lower.includes('up') || lower.includes('u.p') || lower.includes('uttar pradesh')) && lower.includes('west')) return 'UP West';
  if (lower.includes('delhi')) return 'Delhi';
  if (lower.includes('mumbai')) return 'Mumbai';
  if (lower.includes('kolkata') || lower.includes('calcutta')) return 'Kolkata';
  if (lower.includes('maharashtra') || lower.includes('goa')) return 'Maharashtra & Goa';
  if (lower.includes('bihar') || lower.includes('jharkhand')) return 'Bihar & Jharkhand';
  if (lower.includes('gujarat')) return 'Gujarat';
  if (lower.includes('haryana')) return 'Haryana';
  if (lower.includes('punjab')) return 'Punjab';
  if (lower.includes('rajasthan')) return 'Rajasthan';
  if (lower.includes('karnataka')) return 'Karnataka';
  if (lower.includes('kerala')) return 'Kerala';
  if (lower.includes('chennai')) return 'Chennai';
  if (lower.includes('tamil')) return 'Tamil Nadu';
  if (lower.includes('andhra') || lower.includes('telangana')) return 'Andhra Pradesh';
  if (lower.includes('bengal')) return 'West Bengal';
  if (lower.includes('assam')) return 'Assam';
  if (lower.includes('north east') || lower.includes('northeast')) return 'North East';
  if (lower.includes('orissa') || lower.includes('odisha')) return 'Orissa';
  if (lower.includes('himachal')) return 'Himachal Pradesh';
  if (lower.includes('jammu') || lower.includes('kashmir')) return 'Jammu Kashmir';

  return c;
}

/**
 * Fetch live Operator & Circle from ezytm plan API
 * Endpoint: https://planapi.in/api/Mobile/OperatorFetchNew?ApiUserID=[USER_ID]&ApiPassword=[PASSWORD]&Mobileno=12XXXXXX90
 * Type: GET
 * Parameters:
 *   - ApiUserID (string, required): 4-digit MemberID credentials
 *   - ApiPassword (string, required): ApiPassword credentials
 *   - Mobileno (string, required): Customer 10-digit Mobile number
 */
async function fetchEzytmOperatorLookup({
  apiUserId = DEFAULT_EZYTM_API_USER_ID,
  apiPassword = DEFAULT_EZYTM_API_PASSWORD,
  mobile,
  apiUrl = DEFAULT_EZYTM_API_URL,
}) {
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  if (!cleanMobile || cleanMobile.length < 10) {
    throw new Error('Valid 10-digit mobile number is required.');
  }

  const cleanUser = String(apiUserId || DEFAULT_EZYTM_API_USER_ID).trim();
  const cleanPass = String(apiPassword || DEFAULT_EZYTM_API_PASSWORD).trim();
  if (!cleanUser || !cleanPass) {
    throw new Error('ezytm plan API credentials are not configured. Please configure ApiUserID and ApiPassword in Admin Service Settings.');
  }

  const endpoint = String(apiUrl || DEFAULT_EZYTM_API_URL).trim();
  const urlObj = new URL(endpoint.startsWith('http') ? endpoint : `https://${endpoint}`);
  await assertSafePublicUrl(urlObj.toString());
  urlObj.searchParams.set('ApiUserID', cleanUser);
  urlObj.searchParams.set('ApiPassword', cleanPass);
  urlObj.searchParams.set('Mobileno', cleanMobile);

  const startTime = Date.now();
  const res = await fetch(urlObj.toString(), {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
      'Accept': 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(12000),
  });

  const rawText = await res.text();
  const latencyMs = Date.now() - startTime;
  let rawJson = null;
  try {
    rawJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON response from ezytm plan API: ${rawText.slice(0, 150)}`);
  }

  // Normalize response keys to eliminate trailing spaces (e.g. 'Operator ')
  const data = {};
  for (const [k, v] of Object.entries(rawJson)) {
    data[k.trim()] = v;
  }

  const operator = String(data.Operator || data.operator || data.OpName || '').trim();
  const circle = String(data.Circle || data.circle || data.circle_name || '').trim();
  const opcode = String(data.OpCode || data.opcode || data.OpId || '').trim();
  const circlecode = String(data.CircleCode || data.circlecode || '').trim();
  const message = String(data.Message || data.message || data.msg || '').trim();
  const errorVal = String(data.ERROR !== undefined ? data.ERROR : (data.error !== undefined ? data.error : '')).trim();

  const isSuccess = Boolean(
    operator &&
    operator.toLowerCase() !== 'null' &&
    operator.toLowerCase() !== 'undefined' &&
    (errorVal === '0' || errorVal === '' || data.STATUS === '1' || data.STATUS === 'SUCCESS')
  );

  if (!isSuccess) {
    const errMsg = message || `ezytm plan API lookup failed (Error: ${data.ERROR || data.STATUS || 'Unknown'})`;
    return {
      ok: false,
      status: 'FAILED',
      message: errMsg,
      operator: '',
      circle: '',
      opcode: '',
      circlecode: '',
      latencyMs,
      raw: rawText,
      rawJson,
    };
  }

  return {
    ok: true,
    status: 'SUCCESS',
    operator,
    circle,
    opcode,
    circlecode,
    message: message || 'Operator details fetched successfully from ezytm plan API.',
    latencyMs,
    raw: rawText,
    rawJson,
  };
}

/**
 * Fetch live R-Offer from Plan API (EZYTM)
 * Endpoint: https://planapi.in/api/Mobile/RofferCheck?apimember_id=[USER_ID]&api_password=[PASSWORD]&operator_code=[OpCode]&mobile_no=12XXXXXXX0
 * Type: GET
 * Parameters:
 *   - apimember_id (string, required): Member ID credentials
 *   - api_password (string, required): API Password credentials
 *   - operator_code (string, required): Operator code (e.g. OpCode from OperatorFetchNew)
 *   - mobile_no (string, required): Customer 10-digit mobile number
 */
async function fetchEzytmRoffer({
  apiUserId = DEFAULT_EZYTM_API_USER_ID,
  apiPassword = DEFAULT_EZYTM_API_PASSWORD,
  mobile,
  operatorCode = '1',
  apiUrl = DEFAULT_EZYTM_ROFFER_URL,
}) {
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  if (!cleanMobile || cleanMobile.length < 10) {
    throw new Error('Valid 10-digit mobile number is required for R-Offer lookup.');
  }

  const cleanUser = String(apiUserId || DEFAULT_EZYTM_API_USER_ID).trim();
  const cleanPass = String(apiPassword || DEFAULT_EZYTM_API_PASSWORD).trim();
  if (!cleanUser || !cleanPass) {
    throw new Error('PLAN API credentials are not configured. Please configure User ID and Password in Admin Service Settings.');
  }

  const cleanOpCode = String(operatorCode || '1').trim();

  const endpoint = String(apiUrl || DEFAULT_EZYTM_ROFFER_URL).trim();
  const urlObj = new URL(endpoint.startsWith('http') ? endpoint : `https://${endpoint}`);
  await assertSafePublicUrl(urlObj.toString());
  urlObj.searchParams.set('apimember_id', cleanUser);
  urlObj.searchParams.set('api_password', cleanPass);
  urlObj.searchParams.set('operator_code', cleanOpCode);
  urlObj.searchParams.set('mobile_no', cleanMobile);

  const startTime = Date.now();
  const res = await fetch(urlObj.toString(), {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
      'Accept': 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(12000),
  });

  const rawText = await res.text();
  const latencyMs = Date.now() - startTime;
  let rawJson = null;
  try {
    rawJson = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid JSON response from R-Offer API: ${rawText.slice(0, 150)}`);
  }

  // Normalize response keys
  const data = {};
  for (const [k, v] of Object.entries(rawJson)) {
    data[k.trim()] = v;
  }

  const status = String(data.STATUS || data.status || '');
  const errCode = String(data.ERROR || data.error || '');
  const message = data.MESSAGE || data.message || '';
  const rdata = data.RDATA || data.rdata || data.data || null;

  const isSuccess = (status === '1' || status === 'SUCCESS' || errCode === '0') && Boolean(rdata);

  return {
    ok: isSuccess,
    status: isSuccess ? 'SUCCESS' : (status || 'FAILED'),
    errorCode: errCode,
    message: message || (isSuccess ? 'R-Offer fetched successfully.' : 'No R-Offer data returned.'),
    mobile: cleanMobile,
    operatorCode: cleanOpCode,
    offers: Array.isArray(rdata) ? rdata : (rdata ? [rdata] : []),
    raw: rawText,
    latencyMs,
  };
}

/**
 * Helper to match an operator name with system operator_definitions in database
 */
async function matchSystemOperator(db, detectedName, detectedCode) {
  if (!db || (!detectedName && !detectedCode)) return null;

  try {
    const cleanName = String(detectedName || '').trim();
    const cleanCode = String(detectedCode || '').trim();

    // 1. Direct code match
    if (cleanCode) {
      const byCode = await db.query(
        `SELECT id, operator_name, operator_code, service_type, status
         FROM operator_definitions
         WHERE deleted_at IS NULL AND lower(operator_code) = lower($1)
         LIMIT 1`,
        [cleanCode],
      );
      if (byCode.rowCount > 0) return byCode.rows[0];
    }

    // 2. Direct exact name match
    if (cleanName) {
      const byExact = await db.query(
        `SELECT id, operator_name, operator_code, service_type, status
         FROM operator_definitions
         WHERE deleted_at IS NULL AND lower(operator_name) = lower($1)
         LIMIT 1`,
        [cleanName],
      );
      if (byExact.rowCount > 0) return byExact.rows[0];

      // 3. Normalized alias matching
      let normalized = cleanName.toLowerCase();
      if (normalized.includes('airtel')) normalized = 'airtel';
      else if (normalized.includes('jio') || normalized.includes('reliance')) normalized = 'jio';
      else if (normalized.includes('vodafone') || normalized.includes('idea') || normalized === 'vi') normalized = 'vi';
      else if (normalized.includes('bsnl')) normalized = 'bsnl';

      const byIlike = await db.query(
        `SELECT id, operator_name, operator_code, service_type, status
         FROM operator_definitions
         WHERE deleted_at IS NULL AND (
           lower(operator_name) ILIKE $1 OR
           lower(operator_code) ILIKE $1 OR
           $2 ILIKE '%' || lower(operator_name) || '%'
         )
         ORDER BY (lower(operator_name) = lower($3)) DESC, created_at ASC
         LIMIT 1`,
        [`%${normalized}%`, cleanName.toLowerCase(), normalized],
      );
      if (byIlike.rowCount > 0) return byIlike.rows[0];
    }
  } catch (err) {
    console.warn('[PlanAPI Operator Match Warning]:', err.message);
  }
  return null;
}

/**
 * Merge new set-cookie headers into a cookie string
 */
function mergeCookies(existingCookieStr, setCookieHeaders) {
  if (!setCookieHeaders) return existingCookieStr || '';
  const headers = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
  const cookieMap = new Map();

  // Parse existing cookies
  if (existingCookieStr) {
    existingCookieStr.split(';').forEach((part) => {
      const trimmed = part.trim();
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        if (k && v) cookieMap.set(k, v);
      }
    });
  }

  // Parse new cookies
  headers.forEach((hdr) => {
    const firstPart = hdr.split(';')[0].trim();
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx > 0) {
      const k = firstPart.slice(0, eqIdx).trim();
      const v = firstPart.slice(eqIdx + 1).trim();
      if (k && v) cookieMap.set(k, v);
    }
  });

  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/**
 * Extract ASP.NET Hidden Fields (__VIEWSTATE, __EVENTVALIDATION, __VIEWSTATEGENERATOR)
 */
function extractAspNetTokens(html) {
  const viewStateMatch = html.match(/id="__VIEWSTATE"\s+value="([^"]+)"/i) || html.match(/name="__VIEWSTATE"\s+value="([^"]+)"/i);
  const generatorMatch = html.match(/id="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/i) || html.match(/name="__VIEWSTATEGENERATOR"\s+value="([^"]+)"/i);
  const validationMatch = html.match(/id="__EVENTVALIDATION"\s+value="([^"]+)"/i) || html.match(/name="__EVENTVALIDATION"\s+value="([^"]+)"/i);

  return {
    viewState: viewStateMatch ? viewStateMatch[1] : '',
    viewStateGenerator: generatorMatch ? generatorMatch[1] : 'C2EE9ABB',
    eventValidation: validationMatch ? validationMatch[1] : '',
  };
}

/**
 * Step 1: Login to planapi.in and establish authenticated session
 */
async function loginToPlanApiWeb(username, password) {
  const loginUrl = 'https://planapi.in/Login.aspx';
  let sessionCookies = '';

  // 1. Initial GET request to obtain tokens and session ID
  const initialRes = await fetch(loginUrl, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(15000),
  });

  const initialHtml = await initialRes.text();
  const rawSetCookie = initialRes.headers.getSetCookie ? initialRes.headers.getSetCookie() : [initialRes.headers.get('set-cookie')].filter(Boolean);
  sessionCookies = mergeCookies('', rawSetCookie);

  const tokens = extractAspNetTokens(initialHtml);

  // 2. Submit Login POST request
  const bodyParams = new URLSearchParams();
  bodyParams.set('__EVENTTARGET', '');
  bodyParams.set('__EVENTARGUMENT', '');
  bodyParams.set('__VIEWSTATE', tokens.viewState);
  bodyParams.set('__VIEWSTATEGENERATOR', tokens.viewStateGenerator);
  if (tokens.eventValidation) {
    bodyParams.set('__EVENTVALIDATION', tokens.eventValidation);
  }
  bodyParams.set('ctl00$ContentPlaceHolder1$txtUsername', username);
  bodyParams.set('ctl00$ContentPlaceHolder1$Password', password);
  bodyParams.set('ctl00$ContentPlaceHolder1$chkRememberMe', 'on');

  const postRes = await fetch(loginUrl, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Content-Type': 'application/x-www-form-urlencoded',
      'Referer': loginUrl,
      'Origin': 'https://planapi.in',
      'Cookie': sessionCookies,
    },
    body: bodyParams.toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });

  const postCookies = postRes.headers.getSetCookie ? postRes.headers.getSetCookie() : [postRes.headers.get('set-cookie')].filter(Boolean);
  sessionCookies = mergeCookies(sessionCookies, postCookies);

  // Check login response (redirect 302 or dashboard HTML)
  const isRedirect = postRes.status === 302 || postRes.status === 301;
  const locationHeader = postRes.headers.get('location') || '';

  // Cache valid session for 25 minutes
  cachedWebSession = {
    cookies: sessionCookies,
    expiresAt: Date.now() + 25 * 60 * 1000,
    username,
  };

  return {
    cookies: sessionCookies,
    isRedirect,
    redirectLocation: locationHeader,
    status: postRes.status,
  };
}

/**
 * Step 2: Scrape Operator & Circle from OperatorLook.aspx using authenticated session
 */
async function scrapeOperatorLookFromWeb({ mobile, username, password, forceRelogin = false }) {
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  if (!cleanMobile || cleanMobile.length < 10) {
    throw new Error('Valid 10-digit mobile number is required.');
  }

  // Ensure active session
  let cookies = cachedWebSession.cookies;
  const isExpired = Date.now() >= cachedWebSession.expiresAt || cachedWebSession.username !== username;

  if (!cookies || isExpired || forceRelogin) {
    const loginRes = await loginToPlanApiWeb(username, password);
    cookies = loginRes.cookies;
  }

  const operatorLookUrl = `https://planapi.in/OperatorLook.aspx?mobile=${encodeURIComponent(cleanMobile)}`;
  const baseOperatorLookUrl = 'https://planapi.in/OperatorLook.aspx';

  // 1. Fetch OperatorLook.aspx with session cookies
  let lookRes = await fetch(operatorLookUrl, {
    method: 'GET',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Referer': 'https://planapi.in/Default.aspx',
      'Cookie': cookies,
    },
    signal: AbortSignal.timeout(15000),
  });

  let lookHtml = await lookRes.text();

  // If redirected back to Login.aspx, re-login once and retry
  if (lookHtml.includes('id="ContentPlaceHolder1_Password"') && !forceRelogin) {
    const loginRes = await loginToPlanApiWeb(username, password);
    cookies = loginRes.cookies;

    lookRes = await fetch(operatorLookUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://planapi.in/Default.aspx',
        'Cookie': cookies,
      },
      signal: AbortSignal.timeout(15000),
    });
    lookHtml = await lookRes.text();
  }

  // 2. Parse HTML / DOM data
  let parsed = parseScrapedHtml(lookHtml, cleanMobile);

  // If initial GET didn't have data, try submitting form/postback on OperatorLook.aspx with mobile number
  if (!parsed.operator && lookHtml.includes('__VIEWSTATE')) {
    const tokens = extractAspNetTokens(lookHtml);
    const postBody = new URLSearchParams();
    postBody.set('__EVENTTARGET', '');
    postBody.set('__EVENTARGUMENT', '');
    postBody.set('__VIEWSTATE', tokens.viewState);
    postBody.set('__VIEWSTATEGENERATOR', tokens.viewStateGenerator);
    if (tokens.eventValidation) postBody.set('__EVENTVALIDATION', tokens.eventValidation);
    postBody.set('ctl00$ContentPlaceHolder1$txtMobile', cleanMobile);
    postBody.set('ctl00$ContentPlaceHolder1$txtNumber', cleanMobile);
    postBody.set('ctl00$ContentPlaceHolder1$Mobileno', cleanMobile);
    postBody.set('ctl00$ContentPlaceHolder1$btnSearch', 'Search');
    postBody.set('ctl00$ContentPlaceHolder1$btnSubmit', 'Submit');

    const formPostRes = await fetch(baseOperatorLookUrl, {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Referer': baseOperatorLookUrl,
        'Origin': 'https://planapi.in',
        'Cookie': cookies,
      },
      body: postBody.toString(),
      signal: AbortSignal.timeout(15000),
    });

    const formHtml = await formPostRes.text();
    const secondParsed = parseScrapedHtml(formHtml, cleanMobile);
    if (secondParsed.operator) {
      parsed = secondParsed;
      lookHtml = formHtml;
    }
  }

  // 3. Fallback: also try internal API endpoint if page uses AJAX
  if (!parsed.operator) {
    try {
      const ajaxUrl = `https://planapi.in/api/mobile/OperatorLook?mobile=${cleanMobile}&number=${cleanMobile}`;
      const ajaxRes = await fetch(ajaxUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Cookie': cookies,
        },
        signal: AbortSignal.timeout(8000),
      });
      if (ajaxRes.ok) {
        const ajaxText = await ajaxRes.text();
        const jsonParsed = parsePlanApiResponse(ajaxText);
        if (jsonParsed.operator) {
          parsed = jsonParsed;
          lookHtml = ajaxText;
        }
      }
    } catch (_) {}
  }

  return {
    ...parsed,
    rawHtml: lookHtml.slice(0, 3000),
    cookiesAcquired: Boolean(cookies),
  };
}

/**
 * Parse Scraped HTML from OperatorLook.aspx for Operator, Circle, and Plans
 */
function parseScrapedHtml(html, mobile) {
  let operator = '';
  let circle = '';
  let opcode = '';
  let circlecode = '';
  let plans = [];

  if (!html || typeof html !== 'string') {
    return { operator: '', circle: '', opcode: '', circlecode: '', plans: [] };
  }

  // 1. Try finding JSON inside response
  if (html.trim().startsWith('{') || html.trim().startsWith('[')) {
    return parsePlanApiResponse(html);
  }

  // 2. Scrape from table rows <tr><td>...</td></tr>
  const tableRows = html.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi) || [];
  for (const tr of tableRows) {
    const tds = tr.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
    const cellTexts = tds.map((td) => td.replace(/<[^>]+>/g, '').trim());

    for (let i = 0; i < cellTexts.length; i++) {
      const text = cellTexts[i];
      const lower = text.toLowerCase();

      // Check for known operators
      if (lower.includes('airtel') || lower === 'jio' || lower.includes('reliance jio') || lower.includes('vodafone') || lower.includes('idea') || lower === 'vi' || lower.includes('bsnl')) {
        if (!operator) operator = text;
      }
      // Check for common circles
      if (lower.includes('delhi') || lower.includes('mumbai') || lower.includes('up') || lower.includes('bihar') || lower.includes('punjab') || lower.includes('rajasthan') || lower.includes('gujarat') || lower.includes('maharashtra') || lower.includes('bengal') || lower.includes('karnataka') || lower.includes('tamil nadu') || lower.includes('kerala') || lower.includes('andhra')) {
        if (!circle) circle = text;
      }
    }
  }

  // 3. Scrape from specific ASP.NET label/span IDs or classes
  const opSpan = html.match(/id="[^"]*(?:lblOperator|lblOpName|OperatorName|OpName|lblCircle|circle)[^"]*"[^>]*>([^<]+)<\/span>/i);
  if (opSpan && !operator) {
    operator = opSpan[1].trim();
  }

  const cirSpan = html.match(/id="[^"]*(?:lblCircle|CircleName|lblState)[^"]*"[^>]*>([^<]+)<\/span>/i);
  if (cirSpan && !circle) {
    circle = cirSpan[1].trim();
  }

  // 4. Regex pattern search for Operator: ..., Circle: ...
  if (!operator) {
    const opRegex = /(?:Operator|OPNAME|Network)\s*[:=]\s*([A-Za-z0-9\s&]+?)(?:<|,|\n|;|\t|Circle|State)/i;
    const opM = html.match(opRegex);
    if (opM) operator = opM[1].trim();
  }

  if (!circle) {
    const cirRegex = /(?:Circle|State|Region)\s*[:=]\s*([A-Za-z0-9\s()&]+?)(?:<|,|\n|;|\t|Plan|Type)/i;
    const cirM = html.match(cirRegex);
    if (cirM) circle = cirM[1].trim();
  }

  // Clean values
  operator = operator.replace(/&amp;/g, '&').replace(/[\r\n\t]+/g, ' ').trim();
  circle = circle.replace(/&amp;/g, '&').replace(/[\r\n\t]+/g, ' ').trim();

  return {
    status: operator ? 'SUCCESS' : 'LOOKUP_COMPLETE',
    operator: operator || '',
    circle: circle || '',
    opcode: opcode || '',
    circlecode: circlecode || '',
    plans,
  };
}

/**
 * Helper to parse JSON response from PlanAPI
 */
function parsePlanApiResponse(rawText) {
  let operator = '';
  let circle = '';
  let opcode = '';
  let circlecode = '';
  let status = 'SUCCESS';
  let message = '';
  let parsedJson = null;

  if (!rawText || typeof rawText !== 'string') {
    return { status: 'FAILED', message: 'Empty response from Plan API.', raw: '' };
  }

  const trimmed = rawText.trim();

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      parsedJson = JSON.parse(trimmed);
      const data = Array.isArray(parsedJson) ? parsedJson[0] : parsedJson;
      const resp = data.RESPONSE || data.response || data.Data || data.data || data;

      operator = resp.OPERATOR || resp.operator || resp.Operator || resp.OpName || resp.op || resp.operator_name || '';
      circle = resp.CIRCLE || resp.circle || resp.Circle || resp.circle_name || resp.CircleName || resp.State || '';
      opcode = resp.OPCODE || resp.opcode || resp.OpCode || resp.operator_code || resp.OpId || '';
      circlecode = resp.CIRCLECODE || resp.circlecode || resp.CircleCode || resp.circle_code || '';

      const st = data.STATUS || data.status || data.Status || data.msg || data.Message;
      if (st) status = String(st);
      message = data.MESSAGE || data.message || data.msg || data.Error || '';
    } catch (_) {}
  }

  return {
    status: status || (operator ? 'SUCCESS' : 'UNKNOWN'),
    operator: operator || '',
    circle: circle || '',
    opcode: opcode || '',
    circlecode: circlecode || '',
    message: message || (operator ? 'Operator details fetched successfully.' : 'No operator info parsed.'),
    parsedJson,
    raw: trimmed,
  };
}

/**
 * Main Entry Point: Fetch Operator & Circle Lookup (ezytm plan API)
 * Automatically fetches live Operator and Circle before routing recharge to highest seller margin.
 */
async function fetchOperatorLookup({
  db,
  decryptServiceConfig,
  mobile,
  overrideConfig = null,
}) {
  const cleanMobile = String(mobile || '').replace(/\D/g, '');
  if (!cleanMobile || cleanMobile.length < 10) {
    throw new Error('Valid 10-digit mobile number is required for Operator Lookup.');
  }
  const mobile10 = cleanMobile.slice(-10);

  // Determine configuration: check switched Plan API first unless explicit override provided
  let config = overrideConfig;
  let isEnabled = true;

  if (!config) {
    try {
      const switched = await resolveSwitchedPlanApi({ db, decryptServiceConfig, serviceKey: 'operator_circle_fetch' });
      if (switched && switched.endpointUrl) {
        const execResult = await executeSwitchedPlanApi({
          db,
          decryptServiceConfig,
          serviceKey: 'operator_circle_fetch',
          params: { mobile: mobile10 },
        });
        if (execResult) {
          const rawJson = execResult.rawJson || {};
          const norm = {};
          for (const [k, v] of Object.entries(rawJson)) {
            norm[String(k).trim()] = v;
          }
          const rawOperatorName = String(norm.Operator || norm.operator || norm.OpName || norm.operator_name || '').trim();
          const rawCircleName = String(norm.Circle || norm.circle || norm.circle_name || 'All').trim() || 'All';
          const normalizedCircle = normalizeCircleName(rawCircleName);
          const opcode = String(norm.OpCode || norm.opcode || norm.OpId || '').trim();
          const circlecode = String(norm.CircleCode || norm.circlecode || '').trim();
          const matchedOperator = await matchSystemOperator(db, rawOperatorName, opcode);
          const finalOperatorName = (matchedOperator ? matchedOperator.operator_name : '') || rawOperatorName || 'Unknown';
          const finalOperatorCode = (matchedOperator ? matchedOperator.operator_code : '') || opcode;
          return {
            ok: Boolean(rawOperatorName && execResult.ok !== false),
            source: switched.name || 'Plan API',
            brand: switched.name || 'Plan API',
            mobile: mobile10,
            operator: finalOperatorName,
            circle: normalizedCircle,
            operatorCode: finalOperatorCode,
            circleCode: circlecode,
            rawOperator: rawOperatorName,
            rawCircle: rawCircleName,
            status: rawOperatorName ? 'SUCCESS' : 'FAILED',
            message: String(norm.Message || norm.message || (rawOperatorName ? 'Operator details fetched successfully.' : 'No operator info parsed.')),
            matchedOperator: matchedOperator ? {
              id: matchedOperator.id,
              name: matchedOperator.operator_name,
              code: matchedOperator.operator_code,
              serviceType: matchedOperator.service_type,
              status: matchedOperator.status,
            } : null,
            latencyMs: execResult.latencyMs || 0,
            rawResponse: String(execResult.rawText || '').slice(0, 3000),
          };
        }
      }
    } catch (swErr) {
      // Continue to service_key = 'plan_api' fallback below if switching lookup isn't active
    }

    const row = await db.query(
      "SELECT config_ciphertext, is_enabled FROM admin_service_settings WHERE service_key = 'plan_api'",
    );
    if (!row.rowCount) {
      config = {
        brandName: 'ezytm plan API',
        activeBrand: 'ezytm plan API',
        apiUserId: DEFAULT_EZYTM_API_USER_ID,
        apiPassword: DEFAULT_EZYTM_API_PASSWORD,
        apiUrl: DEFAULT_EZYTM_API_URL,
        requestType: 'GET',
      };
      isEnabled = Boolean(config.apiUserId && config.apiPassword);
      if (!isEnabled) {
        return {
          ok: false,
          operator: '',
          circle: '',
          message: 'Operator Lookup credentials are not configured in Admin Settings.',
          matchedOperator: null,
        };
      }
    } else {
      isEnabled = Boolean(row.rows[0].is_enabled);
      if (!isEnabled) {
        throw new Error('Plan API / Operator Lookup service is currently disabled in Admin Settings.');
      }
      try {
        config = decryptServiceConfig(row.rows[0].config_ciphertext);
      } catch (err) {
        throw new Error('Failed to decrypt Plan API configuration.');
      }
    }
  }

  const startTime = Date.now();
  let result = null;
  let rawResponseText = '';

  const ezytmUserId = String(
    config.apiUserId ||
    config.ApiUserID ||
    config.userId ||
    config.memberId ||
    DEFAULT_EZYTM_API_USER_ID
  ).trim();

  const ezytmPassword = String(
    config.apiPassword ||
    config.ApiPassword ||
    config.password ||
    config.token ||
    DEFAULT_EZYTM_API_PASSWORD
  ).trim();

  const ezytmApiUrl = String(
    config.apiUrl ||
    DEFAULT_EZYTM_API_URL
  ).trim();

  try {
    result = await fetchEzytmOperatorLookup({
      apiUserId: ezytmUserId,
      apiPassword: ezytmPassword,
      mobile: mobile10,
      apiUrl: ezytmApiUrl,
    });
    rawResponseText = result.raw || JSON.stringify(result.rawJson || {});
  } catch (err) {
    result = {
      ok: false,
      status: 'FAILED',
      message: err.message,
      operator: '',
      circle: '',
      opcode: '',
      circlecode: '',
      raw: err.message,
    };
    rawResponseText = err.message;
  }

  const latencyMs = result?.latencyMs || (Date.now() - startTime);
  const rawOperatorName = result ? (result.operator || '') : '';
  const rawCircleName = result ? (result.circle || 'All') : 'All';
  const normalizedCircle = normalizeCircleName(rawCircleName);
  const opcode = result ? (result.opcode || '') : '';
  const circlecode = result ? (result.circlecode || '') : '';

  // Match with internal database operator definitions
  const matchedOperator = await matchSystemOperator(db, rawOperatorName, opcode);

  const finalOperatorName = (matchedOperator ? matchedOperator.operator_name : '') || rawOperatorName || 'Unknown';
  const finalOperatorCode = (matchedOperator ? matchedOperator.operator_code : '') || opcode;

  return {
    ok: Boolean(rawOperatorName && result && result.ok !== false),
    source: 'ezytm plan API',
    brand: 'ezytm plan API',
    mobile: mobile10,
    operator: finalOperatorName,
    circle: normalizedCircle,
    operatorCode: finalOperatorCode,
    circleCode: circlecode,
    rawOperator: rawOperatorName,
    rawCircle: rawCircleName,
    status: result?.status || (rawOperatorName ? 'SUCCESS' : 'FAILED'),
    message: result?.message || (rawOperatorName ? 'Operator details fetched successfully.' : 'No operator info parsed.'),
    matchedOperator: matchedOperator ? {
      id: matchedOperator.id,
      name: matchedOperator.operator_name,
      code: matchedOperator.operator_code,
      serviceType: matchedOperator.service_type,
      status: matchedOperator.status,
    } : null,
    latencyMs,
    rawResponse: rawResponseText.slice(0, 3000),
  };
}

const PLAN_SERVICE_DEFINITIONS = [
  { key: 'operator_circle_fetch', label: 'Operator / Circle Fetch' },
  { key: 'mobile_plan', label: 'Mobile Plan' },
  { key: 'dth_customer_fetch', label: 'DTH Customer Fetch' },
  { key: 'dth_plan_list', label: 'DTH Plan List' },
  { key: 'dth_heavy_refresh', label: 'DTH Heavy Refresh' },
];

function buildPlanServiceFallbackUrl(baseDomain, pathSuffix) {
  if (!baseDomain) return '';
  const cleanBase = String(baseDomain).trim().replace(/\/+$/, '');
  const cleanPath = String(pathSuffix || '').trim().replace(/^\/+/, '');
  return cleanPath ? `${cleanBase}/${cleanPath}` : cleanBase;
}

/**
 * Resolve which Plan API from `admin_plan_apis` handles a specific Plan service key.
 */
async function resolveSwitchedPlanApi({ db, decryptServiceConfig, serviceKey }) {
  if (!db || !serviceKey) return null;
  let switchingMap = {};
  try {
    const swRes = await db.query(
      "SELECT config_ciphertext FROM admin_service_settings WHERE service_key = 'plan_api_switching' LIMIT 1",
    );
    if (swRes.rowCount > 0 && swRes.rows[0].config_ciphertext && typeof decryptServiceConfig === 'function') {
      switchingMap = decryptServiceConfig(swRes.rows[0].config_ciphertext) || {};
    }
  } catch (_) {}

  const assignedApiId = String(switchingMap[serviceKey] || '').trim();
  if (!assignedApiId) return null;

  const apiRes = await db.query(
    `SELECT id, name, base_domain, request_type, auth_fields, credentials_ciphertext, endpoints, is_active
     FROM admin_plan_apis
     WHERE id::text = $1 AND is_active = true
     LIMIT 1`,
    [assignedApiId],
  ).catch(() => ({ rowCount: 0, rows: [] }));

  if (!apiRes.rowCount) return null;
  const row = apiRes.rows[0];
  let creds = {};
  if (row.credentials_ciphertext && typeof decryptServiceConfig === 'function') {
    try { creds = decryptServiceConfig(row.credentials_ciphertext) || {}; } catch (_) {}
  }
  const endpoints = typeof row.endpoints === 'object' && row.endpoints !== null ? row.endpoints : {};
  const ep = endpoints[serviceKey] || {};
  const rawEndpoint = typeof ep === 'string' ? ep : (ep.url || '');
  const endpointUrl = rawEndpoint.startsWith('http')
    ? rawEndpoint
    : buildPlanServiceFallbackUrl(creds.domain || row.base_domain, rawEndpoint);

  return {
    id: row.id,
    name: row.name,
    baseDomain: creds.domain || row.base_domain || '',
    requestType: String((typeof ep === 'object' && ep.method) || row.request_type || 'GET').toUpperCase(),
    authFields: Array.isArray(row.auth_fields) ? row.auth_fields : [],
    credentials: creds,
    endpointUrl,
    paramTemplate: typeof ep === 'object' ? (ep.params || {}) : {},
  };
}

/**
 * Execute any of the 5 Plan API services using the switched API in `admin_plan_apis`.
 */
async function executeSwitchedPlanApi({ db, decryptServiceConfig, serviceKey, params = {} }) {
  const switched = await resolveSwitchedPlanApi({ db, decryptServiceConfig, serviceKey });
  if (!switched || !switched.endpointUrl) {
    throw new Error(`No active Plan API is assigned for "${serviceKey}". Please configure it under Admin -> APIS -> Plan API.`);
  }

  let targetUrl = switched.endpointUrl;
  const creds = switched.credentials || {};
  const authFields = switched.authFields || [];

  const placeholderValues = {
    domain: creds.domain || switched.baseDomain || '',
    userId: creds.userId || '',
    apiUserId: creds.userId || '',
    ApiUserID: creds.userId || '',
    apimember_id: creds.userId || '',
    password: creds.password || '',
    apiPassword: creds.password || '',
    ApiPassword: creds.password || '',
    api_password: creds.password || '',
    token: creds.token || '',
    api_token: creds.token || '',
    apikey: creds.token || '',
    mobile: params.mobile || '',
    mobileno: params.mobile || '',
    Mobileno: params.mobile || '',
    mobile_no: params.mobile || '',
    operator: params.operatorCode || params.operator || '',
    operator_code: params.operatorCode || params.operator || '',
    opcode: params.operatorCode || '',
    dth_number: params.dthNumber || params.vcNumber || params.mobile || '',
    vcno: params.dthNumber || params.vcNumber || params.mobile || '',
  };

  targetUrl = targetUrl.replace(/\{([A-Za-z0-9_]+)\}|\[([A-Za-z0-9_]+)\]/g, (m, k1, k2) => {
    const key = k1 || k2;
    return placeholderValues[key] !== undefined ? encodeURIComponent(String(placeholderValues[key])) : m;
  });

  const urlObj = new URL(targetUrl.startsWith('http') ? targetUrl : `https://${targetUrl}`);
  await assertSafePublicUrl(urlObj.toString());

  // Inject configured credential query parameters if not already present in URL
  const findParamName = (type, fallback) => {
    const found = authFields.find((f) => f && f.key === type && f.paramName);
    return found ? found.paramName : fallback;
  };
  if (creds.userId) {
    const pName = findParamName('userId', 'ApiUserID');
    if (!urlObj.searchParams.has(pName)) urlObj.searchParams.set(pName, creds.userId);
  }
  if (creds.password) {
    const pName = findParamName('password', 'ApiPassword');
    if (!urlObj.searchParams.has(pName)) urlObj.searchParams.set(pName, creds.password);
  }
  if (creds.token) {
    const pName = findParamName('token', 'token');
    if (!urlObj.searchParams.has(pName)) urlObj.searchParams.set(pName, creds.token);
  }
  if (params.mobile && !urlObj.searchParams.has('Mobileno') && !urlObj.searchParams.has('mobile_no')) {
    urlObj.searchParams.set('Mobileno', params.mobile);
  }
  if (params.operatorCode && !urlObj.searchParams.has('operator_code') && !urlObj.searchParams.has('opcode')) {
    urlObj.searchParams.set('operator_code', params.operatorCode);
  }
  if (params.dthNumber && !urlObj.searchParams.has('dth_number')) {
    urlObj.searchParams.set('dth_number', params.dthNumber);
  }

  const start = Date.now();
  const res = await fetch(urlObj.toString(), {
    method: switched.requestType === 'POST' ? 'POST' : 'GET',
    headers: { Accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(12000),
  });
  const rawText = await res.text();
  const latencyMs = Date.now() - start;
  let rawJson = null;
  try { rawJson = JSON.parse(rawText); } catch (_) {}

  return {
    ok: res.ok,
    status: res.status,
    source: switched.name,
    latencyMs,
    rawText,
    rawJson,
  };
}

/**
 * Normalize parsed plan array/object from common Plan API formats (EZYTM, PlanAPI, MPlan).
 */
function normalizeExternalPlansList(rawJson) {
  const out = [];
  if (!rawJson || typeof rawJson !== 'object') return out;
  const root = rawJson.RDATA && typeof rawJson.RDATA === 'object'
    ? rawJson.RDATA
    : (rawJson.data && typeof rawJson.data === 'object' ? rawJson.data : (rawJson.plans || rawJson.records || rawJson));

  const pushPlan = (item, fallbackCat = 'Popular') => {
    if (!item || typeof item !== 'object') return;
    const rawAmt = Number(item.rs ?? item.amount ?? item.Amount ?? item.price ?? 0);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) return;
    out.push({
      amount: Math.round(rawAmt),
      validity: String(item.validity || item.Validity || item.days || '').trim(),
      description: String(item.desc || item.Desc || item.description || item.benefit || item.detail || '').trim(),
      category: String(item.category || item.type || item.Type || fallbackCat || 'Popular').trim(),
      dataBenefit: String(item.data || item.Data || '').trim(),
    });
  };

  if (Array.isArray(root)) {
    for (const item of root) pushPlan(item, 'Popular');
    return out;
  }

  for (const [catKey, catVal] of Object.entries(root)) {
    if (!Array.isArray(catVal)) continue;
    const label = String(catKey).trim() || 'Popular';
    for (const item of catVal) pushPlan(item, label);
  }
  return out;
}

let cachedCopiedMobilePlans = null;

function canonicalizeMobileOperator(opInput) {
  const raw = String(opInput || '').trim();
  const up = raw.toUpperCase();
  if (!up) return { name: '', code: '' };
  if (up === 'AT' || up === '02' || up === '2' || up.includes('AIRTEL')) {
    return { name: 'Airtel', code: 'AT' };
  }
  if (up === 'JIO' || up === '01' || up === '1' || up === '11' || up === '18' || up.includes('JIO')) {
    return { name: 'Jio', code: 'JIO' };
  }
  if (up === 'VI' || up === '06' || up === '6' || up === '03' || up === '3' || up.includes('VODAFONE') || up.includes('IDEA')) {
    return { name: 'VI', code: 'VI' };
  }
  if (up === 'BSNL' || up === '04' || up === '4' || up === '05' || up === '5' || up.includes('BSNL')) {
    return { name: 'BSNL', code: 'BSNL' };
  }
  return { name: raw, code: up };
}

function normalizePlanCategoryLabel(cat) {
  const c = String(cat || 'Popular').trim();
  if (!c) return 'Popular';
  if (c.toLowerCase() === 'romaing' || c.toLowerCase() === 'roaming') return 'Roaming';
  return c;
}

function loadCopiedMobilePlansDataset() {
  if (cachedCopiedMobilePlans) return cachedCopiedMobilePlans;
  const rows = [];
  try {
    if (!fs.existsSync(MOBILE_PLANS_FILE)) return rows;
    const json = JSON.parse(fs.readFileSync(MOBILE_PLANS_FILE, 'utf8'));
    if (!json || typeof json !== 'object') return rows;
    for (const [opKey, catsObj] of Object.entries(json)) {
      if (!catsObj || typeof catsObj !== 'object') continue;
      const canon = canonicalizeMobileOperator(opKey);
      for (const [catKey, list] of Object.entries(catsObj)) {
        if (!Array.isArray(list)) continue;
        const catLabel = normalizePlanCategoryLabel(catKey);
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const amountRupees = Math.round(Number(item.rs ?? item.amount ?? 0));
          if (!Number.isFinite(amountRupees) || amountRupees <= 0) continue;
          rows.push({
            operatorName: canon.name || opKey,
            operatorCode: canon.code || opKey.toUpperCase(),
            circleName: 'All',
            category: catLabel,
            amount: amountRupees,
            amountMinor: amountRupees * 100,
            validity: String(item.validity || '').trim(),
            dataBenefit: String(item.Type || item.dataBenefit || '').trim(),
            description: String(item.desc || item.description || '').trim(),
          });
        }
      }
    }
    cachedCopiedMobilePlans = rows;
  } catch (err) {
    console.warn('[Plan Seed Load Warning]', err.message);
  }
  return rows;
}

async function seedDefaultRechargePlans(db) {
  if (!db) return { inserted: 0, total: 0 };
  const dataset = loadCopiedMobilePlansDataset();
  if (!dataset.length) return { inserted: 0, total: 0 };

  await db.query(`
    CREATE TABLE IF NOT EXISTS recharge_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operator_name TEXT NOT NULL,
      operator_code TEXT,
      circle_name TEXT NOT NULL DEFAULT 'All',
      category TEXT NOT NULL DEFAULT 'Popular',
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      validity TEXT DEFAULT '',
      data_benefit TEXT DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS recharge_plans_lookup_idx ON recharge_plans (lower(operator_name), lower(circle_name), is_active);
  `).catch(() => {});

  const existingRes = await db.query(
    "SELECT lower(operator_name) AS op, lower(circle_name) AS cir, lower(category) AS cat, amount_minor::text AS amt FROM recharge_plans",
  ).catch(() => ({ rows: [] }));
  const existingKeys = new Set(
    (existingRes.rows || []).map((r) => `${r.op}:${r.cir}:${r.cat}:${r.amt}`),
  );

  let inserted = 0;
  for (const p of dataset) {
    const key = `${p.operatorName.toLowerCase()}:${p.circleName.toLowerCase()}:${p.category.toLowerCase()}:${p.amountMinor}`;
    if (existingKeys.has(key)) continue;
    await db.query(
      `INSERT INTO recharge_plans (operator_name, operator_code, circle_name, category, amount_minor, validity, data_benefit, description, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
      [p.operatorName, p.operatorCode, p.circleName, p.category, String(p.amountMinor), p.validity, p.dataBenefit, p.description],
    );
    existingKeys.add(key);
    inserted += 1;
  }
  return { inserted, total: dataset.length };
}

/**
 * Fetch plans for a given operator & circle from Admin's active Plan API (`mobile_plan`)
 * combined with plans saved in PostgreSQL `recharge_plans` table (seeded from mobile_plans.json).
 */
async function fetchBrowsePlans({
  db,
  decryptServiceConfig,
  operatorName = '',
  operatorCode = '',
  circleName = 'All',
}) {
  const cleanOp = String(operatorName || '').trim();
  const cleanCode = String(operatorCode || '').trim();
  const cleanCircle = normalizeCircleName(circleName || 'All');
  const canon = canonicalizeMobileOperator(cleanOp || cleanCode);

  await db.query(`
    CREATE TABLE IF NOT EXISTS recharge_plans (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      operator_name TEXT NOT NULL,
      operator_code TEXT,
      circle_name TEXT NOT NULL DEFAULT 'All',
      category TEXT NOT NULL DEFAULT 'Popular',
      amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
      validity TEXT DEFAULT '',
      data_benefit TEXT DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      is_active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS recharge_plans_lookup_idx ON recharge_plans (lower(operator_name), lower(circle_name), is_active);
  `).catch(() => {});

  const collected = [];
  let source = 'database';
  let apiMessage = '';

  // 1. Query Admin's switched live Plan API (`mobile_plan`) if configured
  try {
    const switched = await resolveSwitchedPlanApi({ db, decryptServiceConfig, serviceKey: 'mobile_plan' });
    if (switched && switched.endpointUrl) {
      let resolvedOpCode = cleanCode;
      if (!resolvedOpCode && cleanOp) {
        const opRow = await db.query(
          `SELECT operator_code FROM operator_definitions
           WHERE deleted_at IS NULL AND (lower(operator_name) = lower($1) OR lower(operator_code) = lower($1))
           LIMIT 1`,
          [cleanOp],
        ).catch(() => ({ rowCount: 0, rows: [] }));
        if (opRow.rowCount > 0) resolvedOpCode = opRow.rows[0].operator_code;
      }
      const apiRes = await executeSwitchedPlanApi({
        db,
        decryptServiceConfig,
        serviceKey: 'mobile_plan',
        params: { operator: cleanOp, operatorCode: resolvedOpCode || cleanOp, circle: cleanCircle },
      });
      if (apiRes && apiRes.rawJson) {
        const apiPlans = normalizeExternalPlansList(apiRes.rawJson);
        if (apiPlans.length > 0) {
          source = switched.name || 'Plan API';
          for (const p of apiPlans) {
            collected.push({ ...p, operatorName: cleanOp || canon.name || 'Plan API', source });
          }
        }
      }
    }
  } catch (err) {
    apiMessage = err.message || '';
  }

  // 2. Query plans saved in PostgreSQL `recharge_plans` (matches selected operator + all circles / exact circle)
  try {
    const queryPlansSql = `
      SELECT operator_name, category, amount_minor, validity, data_benefit, description, circle_name
      FROM recharge_plans
      WHERE is_active = true
        AND (
          $1 = ''
          OR lower(operator_name) IN (lower($1), lower($4))
          OR lower(COALESCE(operator_code, '')) IN (lower($2), lower($5))
        )
        AND (lower(circle_name) IN (lower($3), 'all', 'all circle', 'all circles', 'all india'))
      ORDER BY amount_minor ASC
      LIMIT 250`;
    const queryParams = [
      cleanOp,
      cleanCode || cleanOp,
      cleanCircle || 'All',
      canon.name || cleanOp,
      canon.code || cleanCode || cleanOp,
    ];
    let dbRes = await db.query(queryPlansSql, queryParams);

    if ((!dbRes || !dbRes.rows || dbRes.rows.length === 0)) {
      await seedDefaultRechargePlans(db).catch(() => {});
      dbRes = await db.query(queryPlansSql, queryParams).catch(() => ({ rows: [] }));
    }

    for (const r of dbRes.rows || []) {
      const rupeeAmt = Math.round(Number(r.amount_minor || 0) / 100);
      if (rupeeAmt <= 0) continue;
      collected.push({
        amount: rupeeAmt,
        operatorName: r.operator_name || cleanOp || canon.name || '',
        validity: r.validity || '',
        description: r.description || '',
        category: normalizePlanCategoryLabel(r.category || 'Popular'),
        dataBenefit: r.data_benefit || '',
        source: 'Admin Database',
      });
    }
  } catch (_) {}

  // 3. Fallback directly to copied dataset in memory if DB query returned empty
  if (collected.length === 0) {
    const localRows = loadCopiedMobilePlansDataset().filter((p) => {
      if (!cleanOp && !cleanCode) return true;
      return (
        p.operatorName.toLowerCase() === cleanOp.toLowerCase() ||
        p.operatorName.toLowerCase() === canon.name.toLowerCase() ||
        p.operatorCode.toLowerCase() === (cleanCode || cleanOp).toLowerCase() ||
        p.operatorCode.toLowerCase() === canon.code.toLowerCase()
      );
    });
    for (const p of localRows) {
      collected.push({
        amount: p.amount,
        operatorName: p.operatorName,
        validity: p.validity,
        description: p.description,
        category: p.category,
        dataBenefit: p.dataBenefit,
        source: 'Plan Catalog',
      });
    }
  }

  // Deduplicate by operator + amount + category
  const seen = new Set();
  const plans = [];
  for (const item of collected) {
    const key = `${String(item.operatorName || '').toLowerCase()}:${item.amount}:${String(item.category).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    plans.push(item);
  }
  plans.sort((a, b) => a.amount - b.amount);

  const categories = [...new Set(plans.map((p) => p.category || 'Popular'))];
  return {
    ok: true,
    source,
    operator: canon.name || cleanOp || cleanCode || 'All',
    circle: cleanCircle,
    categories,
    plans,
    message: plans.length > 0
      ? `Loaded ${plans.length} plan(s) for ${canon.name || cleanOp || 'All Operators'} (${cleanCircle}).`
      : (apiMessage || 'No saved plans found for this operator & circle yet. You can enter recharge amount manually.'),
  };
}

module.exports = {
  PLAN_SERVICE_DEFINITIONS,
  resolveSwitchedPlanApi,
  executeSwitchedPlanApi,
  fetchBrowsePlans,
  seedDefaultRechargePlans,
  loadCopiedMobilePlansDataset,
  canonicalizeMobileOperator,
  DEFAULT_EZYTM_API_URL,
  DEFAULT_EZYTM_ROFFER_URL,
  DEFAULT_EZYTM_API_USER_ID,
  DEFAULT_EZYTM_API_PASSWORD,
  fetchEzytmOperatorLookup,
  fetchEzytmRoffer,
  normalizeCircleName,
  fetchOperatorLookup,
  loginToPlanApiWeb,
  scrapeOperatorLookFromWeb,
  parseScrapedHtml,
  parsePlanApiResponse,
  matchSystemOperator,
  // Backward compatibility aliases
  DEFAULT_ERS_API_URL: DEFAULT_EZYTM_API_URL,
  DEFAULT_ERS_API_USER_ID: DEFAULT_EZYTM_API_USER_ID,
  DEFAULT_ERS_TOKEN: DEFAULT_EZYTM_API_PASSWORD,
  fetchErsOperatorLookup: fetchEzytmOperatorLookup,
};
