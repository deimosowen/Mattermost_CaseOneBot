const { getUser, getAllUsers, updateUser, updateUserInfo, removeUser, removeUserInfo, removeUserSettings } = require('../../db/models/calendars');
const { getMe, getUser: getUserInMattermost, createDirectChannel } = require('../../mattermost/utils');
const { HOST, YANDEX_CLIENT_ID, YANDEX_CLIENT_SECRET, YANDEX_REDIRECT_URI } = require('../../config');
const logger = require('../../logger');

class YandexService {
    getCredentials() {
        return {
            origin: HOST,
            client_id: YANDEX_CLIENT_ID,
            client_secret: YANDEX_CLIENT_SECRET,
            redirect_uri: YANDEX_REDIRECT_URI
        };
    };

    async isAuthenticated(userId) {
        const user = await getUser(userId);
        if (user && user.access_token) {
            return true;
        }
        return false;
    };

    async createAuthUser(userId, tokens) {
        if (!tokens || typeof tokens.access_token !== 'string' || !tokens.access_token.trim()) {
            throw Object.assign(new Error('Calendar token missing'), {code:'CALENDAR_TOKEN_MISSING'});
        }
        const userInfo = await this.getUserInfo(tokens);
        // Verify the newly submitted credentials, never an existing cached client.
        const api = new (require('./api'))(userInfo.login, tokens.access_token);
        try {
            await api.init();
            const calendars = await api.client.fetchCalendars();
            if (!calendars?.length) throw new Error('Календари не найдены.');
        } catch (cause) {
            const error = new Error('Calendar access verification failed', {cause});
            const reason = require('./diagnostics')(cause).reason;
            error.publicMessage = reason === 'AUTH_REJECTED'
                ? 'Вход в Яндекс ID выполнен, но Яндекс Календарь отклонил доступ (401). Подключение не сохранено. Проверьте права OAuth-приложения на календарь и выбранный аккаунт.'
                : reason === 'NO_CALENDARS' ? 'Яндекс ID доступен, но календари не найдены. Подключение не сохранено.'
                : 'Не удалось проверить доступ к Яндекс Календарю. Подключение не сохранено. Повторите попытку позже.';
            throw error;
        }
        const userBot = await getMe();
        const user = await getUserInMattermost(userId);
        const channel = await createDirectChannel([user.id, userBot.id]);
        await updateUser(userId, channel.id, tokens);
        await updateUserInfo(userId, userInfo);
        require('../cacheService').delete('yandex_api_user_' + userId);
    };

    async removeAuthUser(userId) {
        require('../cacheService').delete('yandex_api_user_' + userId);
        const user = await getUser(userId);
        if (user) {
            await removeUser(userId);
            await removeUserInfo(userId);
            await removeUserSettings(userId);
            require('../cacheService').delete('yandex_api_user_' + userId);
        }
    };

    async getUserInfo(tokens) {
        const response = await fetch('https://login.yandex.ru/info?format=json', {
            method: 'GET',
            headers: {
                'Authorization': `OAuth ${tokens.access_token}`
            }
        });

        if (!response.ok) {
            throw Object.assign(new Error('Yandex ID request failed'), {status:response.status});
        }

        const userInfo = await response.json();
        return userInfo;
    }


    async getUserTokens(userId) {
        const user = await getUser(userId);

        if (!user || !user.access_token) {
            throw Object.assign(new Error('Calendar token missing'), {code:'CALENDAR_TOKEN_MISSING'});
        }

        return user;
    };

    async getAllUsersTokens() {
        return getAllUsers();
    }
}

module.exports = new YandexService();
