const moment = require('moment-timezone');
const { getUser: getMattermostUser, postMessage, setStatus } = require('../../mattermost/utils');
const { markEventAsNotified, checkIfEventWasNotified, markStatusAsSet,
    checkIfStatusWasSet, removeNotifiedEvents,
    removeUser, removeUserInfo, removeUserSettings } = require('../../db/models/calendars');
const CacheService = require('../cacheService');
const YandexService = require('./index');
const YandexApiManager = require('./apiManager');
const logger = require('../../logger').child('calendar');
const diagnostics = require('./diagnostics');

class CalendarManager {
    constructor() {
        this.notificationCronSchedule = '* * * * *'; // Каждый 1 минуту
        this.cleanupCronSchedule = '0 22 * * 0'; // Каждое воскресенье в 22:00
    }

    /**
     * Инициализация задач на уведомления и очистку
     */
    init() {
        logger.warn('CalendarManager.init() is deprecated. Calendar cron jobs are managed by CronManager.');
    }

    async cleanupNotifiedEvents() {
        await removeNotifiedEvents();
        logger.info('Очистка уведомлений выполнена.');
    }

    /**
     * Уведомление всех пользователей
     */
    async notifyAllUsers() {
        const users = await YandexService.getAllUsersTokens();
        const enabled = users.filter(u => u.is_notification);
        const CONCURRENCY = 10;
        const TIMEOUT_MS = 15000;

        const withTimeout = (promise, ms) => {
            let timer;
            return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), {code:'CALENDAR_TIMEOUT'})), ms); })])
                .finally(() => clearTimeout(timer));
        };

        for (let i = 0; i < enabled.length; i += CONCURRENCY) {
            const batch = enabled.slice(i, i + CONCURRENCY);
            const results = await Promise.allSettled(batch.map(user => withTimeout(this.notifyUser(user), TIMEOUT_MS)));
            results.forEach((result, index) => { if (result.status === 'rejected') logger.error('calendar.poll.failed', { userId: batch[index].user_id, code: result.reason?.code === 'CALENDAR_TIMEOUT' ? 'CALENDAR_TIMEOUT' : 'CALENDAR_ERROR' }); });
        }
    }

    /**
     * Уведомление конкретного пользователя
     * @param {Object} user 
     */
    async notifyUser(user) {
        if (user.is_notification) {
            await this.listAndNotifyEvents(user);
        }
    }

    /**
     * Получение событий и отправка уведомлений
     * @param {Object} user 
     */
    async listAndNotifyEvents(user) {
        let stage = 'mattermost_user';
        try {
            const mattermostUser = await this.getUserFromCache(user.user_id);
            if (mattermostUser.delete_at > 0) {
                await this.removeUserById(mattermostUser.id);
                return;
            }

            const timezone = mattermostUser.timezone.useAutomaticTimezone === 'true'
                ? mattermostUser.timezone.automaticTimezone
                : mattermostUser.timezone.manualTimezone;

            stage = 'caldav_connect';
            const api = await YandexApiManager.getApiInstance(user.user_id);

            const now = moment().utc();

            const formattedStartTime = now.clone().format('YYYYMMDDTHHmmss[Z]');
            const formattedEndTime = now.clone().add(user.notification_interval, 'minutes').format('YYYYMMDDTHHmmss[Z]');

            stage = 'caldav_events';
            const events = await api.listEvents(formattedStartTime, formattedEndTime);

            logger.debug('calendar.events.loaded', { userId: user.user_id, count: events.length, intervalMinutes: user.notification_interval });
            if (events.length === 0) return;

            for (const event of events) {
                stage = 'notification';
                await this.processEvent(user, event, now, timezone);
            }
        } catch (error) {
            logger.error('calendar.user.failed', { userId: user.user_id, stage, ...diagnostics(error) });
        }
    }

    /**
     * Обработка события: отправка уведомлений, установка статусов
     * @param {Object} user 
     * @param {Object} event 
     * @param {Object} now 
     * @param {String} timezone 
     */
    async processEvent(user, event, now, timezone) {
        const eventStartTime = event.start;
        const eventTime = eventStartTime.clone();

        if (eventTime.isAfter(now) && !(await checkIfEventWasNotified(user.user_id, event.id))) {
            const message = this.createEventMessage(event, timezone);
            if (!message) throw new Error('Empty calendar notification');
            const sent = await postMessage(user.channel_id, message);
            if (!sent?.id) {
                logger.error('calendar.delivery.failed', {userId:user.user_id});
                return;
            }
            await markEventAsNotified(user.user_id, event);
        }
        /*  if (user.mattermost_token && eventStartTime.isSameOrBefore(now) && !(await checkIfStatusWasSet(user.user_id, event.id))) {
              const statusText = user.event_summary || event.summary;
              const status = await setStatus(user.user_id, user.mattermost_token, statusText, event.end, user.dnd_mode);
              if (status) {
                  await markStatusAsSet(user.user_id, event.id);
              }
          }*/
    }

    /**
     * Получает пользователя из кэша или загружает его
     * @param {String} userId - Идентификатор пользователя
     * @returns {Object} Данные пользователя
     */
    async getUserFromCache(userId) {
        const cacheKey = `mattermost_user_${userId}`;

        if (CacheService.has(cacheKey)) {
            return CacheService.get(cacheKey);
        }

        const mattermostUser = await getMattermostUser(userId);

        CacheService.set(cacheKey, mattermostUser);
        return mattermostUser;
    }

    /**
     * Создание сообщения для события
     * @param {Object} event 
     * @param {String} timezone 
     * @returns {String}
     */
    createEventMessage(event, timezone) {
        try {
            const eventStart = event.start.tz(timezone);
            const description = event.description
                ? `${this.formatDescription(event.description)}`
                : '';
            return `**${event.summary}**\n*${eventStart.format('LLL')}*\n${description}`;
        } catch (error) {
            logger.error('Ошибка при создании сообщения:', error);
            return '';
        }
    }

    /**
     * Парсинг описания события для замены ссылок на формат [url](url)
     * @param {String} description - Описание события
     * @returns {String} Описание с замененными ссылками
     */
    formatDescription = (description) => {
        if (!description) return '';

        const urlRegex = /(https?:\/\/[^\s]+)/g;
        const formattedDescription = description.replace(urlRegex, (url) => `[${url}](${url})`);
        return formattedDescription;
    };

    /**
     * Получение события по ID
     * @param {String} userId 
     * @param {String} eventId 
     */
    async getEventById(userId, eventId) {
        try {
            const api = await YandexApiManager.getApiInstance(userId);
            return await api.getEventById(eventId);
        } catch (error) {
            logger.error(error);
        }
    }

    /**
     * Удаления юзера по ID
     * @param {String} userId 
     */
    async removeUserById(userId) {
        try {
            await removeUser(userId);
            await removeUserInfo(userId);
            await removeUserSettings(userId);
        } catch (error) {
            logger.error(error);
        }
    }
}

module.exports = new CalendarManager();
