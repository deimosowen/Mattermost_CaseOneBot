module.exports = function listView(pulls, query = {}, project) {
    const str = key => typeof query[key] === 'string' ? query[key].slice(0, 200) : '';
    const filters = { q: str('q').trim(), status: str('status'), tracking: ['on','off'].includes(str('tracking')) ? str('tracking') : '', branch: str('branch'), label: str('label'), sort: str('sort') === 'oldest' ? 'oldest' : 'newest' };
    const size = [20,50,100].includes(Number(query.size)) ? Number(query.size) : 20;
    const branches = [...new Set(pulls.map(p => p.base).filter(Boolean))].sort();
    const labelOptions = [...new Set(pulls.flatMap(p => p.labels || []))].sort();
    const matching = pulls.filter(p => {
        const status = p.trackingEnabled === false ? 'paused' : p.status;
        const text = [String(p.number), '!' + p.number, p.title, p.head, p.base, p.info?.author?.name, p.info?.author?.username, ...(p.labels || [])].join(' ').toLocaleLowerCase('ru');
        return (!filters.q || text.includes(filters.q.toLocaleLowerCase('ru')))
            && (!filters.status || status === filters.status)
            && (!filters.tracking || (p.trackingEnabled !== false) === (filters.tracking === 'on'))
            && (!filters.branch || p.base === filters.branch)
            && (!filters.label || (p.labels || []).includes(filters.label));
    }).sort((a,b) => filters.sort === 'oldest' ? a.number - b.number : b.number - a.number);
    const pages = Math.max(1, Math.ceil(matching.length / size));
    const requested = Number(query.page);
    const page = Math.min(pages, Number.isSafeInteger(requested) && requested > 0 ? requested : 1);
    const url = (overrides = {}) => {
        const params = new URLSearchParams();
        for (const [key,value] of Object.entries({ project, ...filters, size, page, ...overrides })) if (value !== '' && value != null) params.set(key, String(value));
        return '/merge-bot?' + params.toString();
    };
    return { pulls: matching.slice((page-1)*size,page*size), filters, size, page, pages, total: pulls.length, matched: matching.length, branches, labelOptions, url };
};
