// Only fixed categories are logged; upstream messages can contain URLs or credentials.
module.exports = function diagnostics(error) {
    const chain = [], seen = new Set();
    for (let current = error; current && !seen.has(current) && chain.length < 8; current = current.cause) {
        seen.add(current); chain.push(current);
    }
    const messages = chain.map(item => String(item.message || '')).join('\n');
    const codes = ['ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED','ETIMEDOUT','ECONNABORTED','UND_ERR_CONNECT_TIMEOUT','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','SQLITE_ERROR','SQLITE_BUSY','CALENDAR_LOGIN_MISSING','CALENDAR_TOKEN_MISSING'];
    const code = chain.map(item => item.code).find(value => codes.includes(value)) || null;
    const httpStatus = chain.map(item => item.response?.status || item.status || item.statusCode).find(value => Number.isInteger(value) && value >= 400 && value <= 599)
        || Number(messages.match(/\b(401|403|404|429|500|502|503|504)\b/)?.[1]) || null;
    let reason = code || 'UNKNOWN';
    if (!code) {
        if (httpStatus === 401 || /Invalid credentials/i.test(messages)) reason = 'AUTH_REJECTED';
        else if (httpStatus === 403) reason = 'ACCESS_DENIED';
        else if (/Календари не найдены/.test(messages)) reason = 'NO_CALENDARS';
        else if (/principal.*not found|cannot find.*principal/i.test(messages)) reason = 'PRINCIPAL_NOT_FOUND';
        else if (/cannot find.*homeUrl|homeUrl.*not found/i.test(messages)) reason = 'CALENDAR_HOME_NOT_FOUND';
        else if (/account must have|no account for/i.test(messages)) reason = 'DAV_ACCOUNT_INCOMPLETE';
        else if (/Invalid URL/i.test(messages)) reason = 'INVALID_URL';
        else if (/fetch failed/i.test(messages)) reason = 'NETWORK_FETCH_FAILED';
        else if (/timeout|timed out/i.test(messages)) reason = 'TIMEOUT';
        else if (httpStatus) reason = 'HTTP_ERROR';
    }
    const root = chain[chain.length - 1];
    const errorType = ['Error','TypeError','SyntaxError','RangeError','AggregateError','FetchError','AbortError'].includes(root?.name) ? root.name : 'Error';
    // File and line only, never the original message or request configuration.
    const source = String(root?.stack || '').split('\n').slice(1).map(line => line.match(/([A-Za-z0-9_.-]+\.(?:js|cjs|mjs)):(\d+):(\d+)\)?$/)?.[0]).find(Boolean) || null;
    return { reason, code, httpStatus: httpStatus || (reason === 'AUTH_REJECTED' ? 401 : null), errorType, source };
};
