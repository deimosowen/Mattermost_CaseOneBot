// Централизованные моки для команды review
jest.mock('../../../mattermost/utils');
jest.mock('../../../db/models/reviewTask');
jest.mock('../../../db/models/reviewChannels');
jest.mock('../../../services/reviewChannelAvailabilityService');
jest.mock('../../../services/jiraService');
jest.mock('../../../services/gitlabService', () => ({
    getProjectByName: jest.fn(),
    addMergeRequest: jest.fn(),
    STATUSES: {
        NEW: 'new',
    },
}));
jest.mock('../../../services/jiraService/jiraHelper', () => ({
    isToDoStatus: jest.fn(),
    isInProgressStatus: jest.fn(),
    extractTaskNumber: jest.fn(),
}));
jest.mock('../../../services/gitlabService/gitlabHelper', () => ({
    ...jest.requireActual('../../../services/gitlabService/gitlabHelper'),
    parseGitlabMrUrl: jest.fn(),
}));
jest.mock('../../../config', () => ({
    INREVIEW_CHANNEL_IDS: ['test-channel-1'], // фиксированное значение для тестов
}));
jest.mock('../../../logger', () => {
    const mock = {
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    };
    mock.child = jest.fn(() => ({ ...mock }));
    return mock;
});

// Импорт после jest.mock(...)
const {
    getPost,
    postMessage,
    postMessageInTreed,
    getChannelMembers,
    getUserByUsername,
    getUserByEmail,
} = require('../../../mattermost/utils');

const {
    getReviewTaskByKey,
    getReviewTaskByPostId,
    addReviewTask,
    updateReviewTaskStatus,
    updateReviewTaskReviewer,
    updateReviewTaskMetadata,
    addTaskNotification,
    getReviewTaskMergeRequests,
    addReviewTaskMergeRequest,
} = require('../../../db/models/reviewTask');

const { getEnabledReviewChannelIdsForUser } = require('../../../services/reviewChannelAvailabilityService');

const JiraService = require('../../../services/jiraService');
const GitlabService = require('../../../services/gitlabService');
const { isToDoStatus, isInProgressStatus, extractTaskNumber } = require('../../../services/jiraService/jiraHelper');
const { parseGitlabMrUrl } = require('../../../services/gitlabService/gitlabHelper');
const logger = require('../../../logger');

beforeEach(() => {
    jest.clearAllMocks();

    // Разумные дефолты для всех тестов
    getPost.mockResolvedValue({ root_id: 'root-1' });
    postMessage.mockResolvedValue({ id: 'new-post-123' });
    getChannelMembers.mockResolvedValue([{ user_id: 'user-1' }]);
    getReviewTaskByKey.mockResolvedValue(null);
    getReviewTaskByPostId.mockResolvedValue(null);
    getEnabledReviewChannelIdsForUser.mockResolvedValue(['test-channel-1']);

    // Хелперы статусов: по умолчанию соответствуют строковым статусам
    isToDoStatus.mockImplementation(s => s === 'To Do');
    isInProgressStatus.mockImplementation(s => s === 'In Progress');
    extractTaskNumber.mockReturnValue(null);

    // Заглушки Jira
    JiraService.fetchTask.mockResolvedValue({
        key: 'CASEM-1',
        summary: 'Sample task',
        status: 'To Do',
        pullRequests: [],
        reviewers: [],
    });
    JiraService.changeTaskStatus.mockResolvedValue(true);
    parseGitlabMrUrl.mockReturnValue(null);
    GitlabService.getProjectByName.mockResolvedValue(null);
    GitlabService.addMergeRequest.mockResolvedValue(null);
    getReviewTaskMergeRequests.mockReset();
    getReviewTaskMergeRequests.mockResolvedValue([]);
    addReviewTaskMergeRequest.mockReset();
    addReviewTaskMergeRequest.mockResolvedValue({ id: 1, created: true });
});

module.exports = {
    // utils
    getPost,
    postMessage,
    postMessageInTreed,
    getChannelMembers,
    getUserByUsername,
    getUserByEmail,

    // db
    getReviewTaskByKey,
    getReviewTaskByPostId,
    addReviewTask,
    updateReviewTaskStatus,
    updateReviewTaskReviewer,
    updateReviewTaskMetadata,
    addTaskNotification,
    getReviewTaskMergeRequests,
    addReviewTaskMergeRequest,
    getEnabledReviewChannelIdsForUser,

    // jira
    JiraService,
    GitlabService,
    isToDoStatus,
    isInProgressStatus,
    extractTaskNumber,
    parseGitlabMrUrl,

    // logger
    logger,
};
