/**
 * Парсит GitLab URL и возвращает проект и IID MR
 * @param {string} url - ссылка на Merge Request
 * @returns {{ project: string, mrIid: number } | null}
 */
function parseGitlabMrUrl(url) {
    if (!url) {
        return null;
    }

    const regex = /\/([^/]+)\/-\/merge_requests\/(\d+)$/;
    const match = url.match(regex);

    if (!match) {
        return null;
    }

    return {
        project: match[1],
        mrIid: parseInt(match[2], 10),
    };
}

/**
 * Приводит ссылку на MR к каноничному виду: отрезает хвосты вроде /diffs, #note_1, ?tab=...
 * Не-GitLab ссылки возвращаются как есть (без завершающих знаков препинания).
 */
function canonicalizeMergeRequestUrl(url) {
    const value = String(url || '').trim().replace(/[)>\].,;]+$/, '');
    if (!value) {
        return null;
    }
    const match = value.match(/^(https?:\/\/\S+?\/-\/merge_requests\/\d+)(?=$|[/?#])/i);
    return match ? match[1] : value;
}

/**
 * Короткая подпись для MR: «project!iid» или сама ссылка.
 */
function formatMergeRequestLabel(url) {
    const parsed = parseGitlabMrUrl(canonicalizeMergeRequestUrl(url));
    return parsed ? `${parsed.project}!${parsed.mrIid}` : String(url || '');
}

/**
 * Markdown-ссылка вида [project!iid](url) для сообщений в треде.
 */
function formatMergeRequestReference(url) {
    return url ? `[${formatMergeRequestLabel(url)}](${url})` : '';
}

module.exports = {
    parseGitlabMrUrl,
    formatMergeRequestReference,
    canonicalizeMergeRequestUrl,
    formatMergeRequestLabel,
};