const CacheService = require('../cacheService');
const YandexApi = require('./api');
const YandexService = require('./index');

class YandexApiManager {
    constructor() {
        this.cacheKeyPrefix = 'yandex_api_user_';
    }

    /**
     * Получение или создание инстанса YandexApi для пользователя
     * @param {String} userId - Идентификатор пользователя
     * @returns {YandexApi} Инстанс API
     */
    async getApiInstance(userId) {
        const cacheKey = this.getCacheKey(userId);

        const tokens = await YandexService.getUserTokens(userId);
        if (!tokens.login) throw Object.assign(new Error('Calendar login missing'), {code:'CALENDAR_LOGIN_MISSING'});
        if (!tokens.access_token) throw Object.assign(new Error('Calendar token missing'), {code:'CALENDAR_TOKEN_MISSING'});
        // Reuse only a client for the currently saved credentials.
        if (CacheService.has(cacheKey)) {
            const cached = CacheService.get(cacheKey);
            if (cached.username === tokens.login && cached.password === tokens.access_token) return cached;
            CacheService.delete(cacheKey);
        }

        // Получаем токены пользователя
        // Создаём новый инстанс API и сохраняем в кэш
        const apiInstance = new YandexApi(tokens.login, tokens.access_token);
        await apiInstance.init();

        CacheService.set(cacheKey, apiInstance);
        return apiInstance;
    }

    /**
     * Обновление токенов пользователя
     * @param {String} userId - Идентификатор пользователя
     */
    async updateTokens(userId) {
        const cacheKey = this.getCacheKey(userId);

        // Удаляем старый инстанс из кэша
        if (CacheService.has(cacheKey)) {
            CacheService.delete(cacheKey);
        }

        // Создаём новый инстанс API с обновлёнными токенами
        return this.getApiInstance(userId);
    }

    /**
     * Генерация ключа для кэша
     * @param {String} userId - Идентификатор пользователя
     * @returns {String} Ключ кэша
     */
    getCacheKey(userId) {
        return `${this.cacheKeyPrefix}${userId}`;
    }
}

module.exports = new YandexApiManager();
