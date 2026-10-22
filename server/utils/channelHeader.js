// Deliberately small inline Markdown subset. All source text is escaped;
// only our own strong/link tags are emitted, and links must be HTTP(S).
function escape(value) {
    return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function safeUrl(value) {
    if (!/^https?:\/\//i.test(value) || /[\s\x00-\x1f\x7f]/.test(value)) return false;
    try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch (_) { return false; }
}
function link(label, url) {
    return safeUrl(url) ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>` : escape(label + ' (' + url + ')');
}
module.exports = function renderChannelHeader(value) {
    if (typeof value !== 'string') return '';
    // Support balanced parentheses commonly used in Jira links, without rendering raw HTML.
    const token = /\[([^\]\n]+)\]\(([^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)|https?:\/\/[^\s<>]+|\*\*([^*\n]+)\*\*/gi;
    let output = '', end = 0;
    for (const match of value.matchAll(token)) {
        output += escape(value.slice(end, match.index));
        if (match[1] !== undefined) output += link(match[1], match[2]);
        else if (match[3] !== undefined) output += `<strong>${escape(match[3])}</strong>`;
        else {
            let url = match[0], trailing = '';
            while (/[.,!?;:]$/.test(url) || (url.endsWith(')') && (url.match(/\)/g) || []).length > (url.match(/\(/g) || []).length)) {
                trailing = url.slice(-1) + trailing; url = url.slice(0, -1);
            }
            output += link(url, url) + escape(trailing);
        }
        end = match.index + match[0].length;
    }
    return output + escape(value.slice(end));
};
