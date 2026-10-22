const express = require('express');
const axios = require('axios');
const router = express.Router();

// Jira destination belongs to the proxy, never to the caller.
router.post('/', async (req, res) => {
    const { path, method = 'GET', params, data } = req.body;
    if (typeof path !== 'string' || !/^\/issue\/[A-Za-z0-9_-]+(?:\/(?:comment|transitions))?$/.test(path)
        || !['GET', 'POST'].includes(method)
        || (method === 'POST' && !/\/(comment|transitions)$/.test(path))) {
        return res.status(400).json({ error: 'Некорректная операция Jira' });
    }
    if (!process.env.JIRA_HOST) return res.status(503).json({ error: 'JIRA_HOST не настроен на прокси' });
    try {
        const host = process.env.JIRA_HOST;
        const base = (host.startsWith('http') ? host : `https://${host}`).replace(/\/$/, '');
        const response = await axios({
            url: base + '/rest/api/2' + path,
            method, params, data,
            headers: { Authorization: req.headers.authorization, 'Content-Type': 'application/json' },
            timeout: 30000, maxRedirects: 0
        });
        res.status(response.status).json(response.data);
    } catch (error) {
        res.status(error.response?.status || 502).json({ error: 'Не удалось выполнить запрос к Jira' });
    }
});

module.exports = router;
