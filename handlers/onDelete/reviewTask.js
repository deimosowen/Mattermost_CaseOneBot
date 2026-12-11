const { deleteTaskReview, getReviewTaskByPostId, getReviewTaskMergeRequests } = require('../../db/models/reviewTask');
const { deleteMergeRequestIfUnused } = require('../../db/models/gitlab');

module.exports = async function handleReviewTaskDeletion(post) {
    const reviewTask = await getReviewTaskByPostId(post.id);
    if (!reviewTask) return;

    const links = (await getReviewTaskMergeRequests(reviewTask.id)) || [];
    const gitlabIds = new Set(links.map(link => link.gitlab_merge_request_id).filter(Boolean));
    if (reviewTask.gitlab_merge_request_id) gitlabIds.add(reviewTask.gitlab_merge_request_id);

    await deleteTaskReview(reviewTask.id);
    // Строки MR могут разделять другие задачи ревью и Feature Ready — удаляем только «осиротевшие»
    for (const id of gitlabIds) {
        await deleteMergeRequestIfUnused(id);
    }
};
