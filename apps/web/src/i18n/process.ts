import { defineMessages } from "./define";

/**
 * The compile-job ledger. Job ids, kinds, `detail` and refs are server data and stay
 * untranslated; everything here is the page's own account of them.
 *
 * `process.status.*` is keyed by the job status the API returns. An unknown status renders as
 * its raw machine name (see ProcessView's `statusText`), so a new pipeline state shows up
 * rather than vanishing.
 */
export const process = defineMessages({
  zh: {
    "process.description": "查看知识库写入与派生处理的任务，了解失败原因和重试状态。",

    "process.status.compiled": "已编译",
    "process.status.completed": "已完成",
    "process.ledger": "任务记录",
    "process.lane.canonical": "知识库写入队列",
    "process.lane.derived": "派生处理队列",
    "process.row.steward": "等待 Steward",
    "process.job.sources": "来源",
    "process.job.retry": "重试详情",
    "process.job.detail": "运行详情",
    "process.job.ref": "提交版本",
    "process.job.executor": "执行器",
    "process.job.technical": "执行元数据",
    "process.attentionOnPage": "此页有 {count} 个暂停或失败的任务，已列在前面。",
    "process.job.usage": "用量",
    "process.job.openEdition": "查看版次",
    "process.paused.resumed": "{count} 个任务已重新入队。",
    "process.paused.alreadyResumed": "没有匹配的任务仍处于暂停状态。",
    "process.status.failed": "失败",
    "process.status.running": "运行中",
    "process.status.queued": "排队中",
    "process.status.paused": "已暂停",

    "process.noUser.title": "未选择用户",
    "process.noUser.description": "在右上角选择一个 user_id，再查看它的编译任务账页。",

    "process.compile.action": "触发编译",
    "process.compile.hint": "把未消化的 source 入 compile 队列",
    "process.compile.readOnlyHint": "历史快照为只读",
    "process.compile.failed": "触发编译失败",

    "process.readOnly.body": "当前为历史快照。切回 HEAD 后可触发编译或恢复暂停的任务。",

    "process.locate.searching": "正在向后翻页定位 job {job}…",
    "process.locate.notFound":
      "job {job} 不在最近 {count} 条里。它可能更早，或已不在本用户的账页上。",
    "process.job.openSource": "打开这条来源的校样",
    "process.job.sourceUntitled": "（标题加载中）",

    "process.patch.prefix": "此版次",
    "process.patch.suffix": "在「版次 History」查看。",
    "process.patch.goHistory": "去版次 History",

    "process.enqueued.title": "已入队",
    "process.enqueued.none": "没有待编译的 source（全部已消化）。",

    "process.loadFailed": "加载 job 账页失败",

    "process.empty.title": "尚无编译任务",
    "process.empty.description": "先在「导入 Ingest」添加来源，再回到这里触发编译。",
    "process.empty.action": "去导入",

    "process.row.created": "创建",
    "process.row.completed": "完成",
    "process.jobNoun": "个 job",

    "process.steward.waiting":
      "有 {count} 个 compile job 在等 Steward——在项目目录里打开你的编码代理。",

    // The queue's parked jobs. The reason text is the server's own word for what is
    // unavailable and is printed as it comes; only the frame around it is translated.
    "process.waiting.line": "{count} 个作业在等待",
    "process.waiting.reason": "{reason} ×{count}",
    "process.waiting.reasonNext": "{reason} ×{count}（下次 {time}）",
    "process.row.waiting": "等待重试",

    // Retries exhausted: the job stopped trying and is waiting for a person. Its own line
    // and its own act — nothing failed, and putting it back is reversible, so no confirm.
    "process.paused.line": "{count} 个作业已暂停",
    "process.paused.reason": "{reason} ×{count}",
    "process.paused.reasonSince": "{reason} ×{count}（自 {time}）",
    "process.paused.resumeAll": "全部恢复",
    "process.paused.resume": "恢复",
    "process.paused.resumeFailed": "恢复失败",
  },
  en: {
    "process.description":
      "Track canonical and derived jobs, inspect failures, and resume paused work.",

    "process.status.compiled": "Compiled",
    "process.status.completed": "Completed",
    "process.ledger": "Job ledger",
    "process.lane.canonical": "Canonical lane",
    "process.lane.derived": "Derived lane",
    "process.row.steward": "Waiting for Steward",
    "process.job.sources": "Sources",
    "process.job.retry": "Retry details",
    "process.job.detail": "Run details",
    "process.job.ref": "Commit ref",
    "process.job.executor": "Executor",
    "process.job.technical": "Execution metadata",
    "process.attentionOnPage": "{count} paused or failed job{count||s} on this page, shown first.",
    "process.job.usage": "Usage",
    "process.job.openEdition": "View edition",
    "process.paused.resumed": "Requeued {count} job{count||s}.",
    "process.paused.alreadyResumed": "No matching jobs were still paused.",
    "process.status.failed": "Failed",
    "process.status.running": "Running",
    "process.status.queued": "Queued",
    "process.status.paused": "Paused",

    "process.noUser.title": "No user selected",
    "process.noUser.description":
      "Choose a user_id in the top right to see its compile-job ledger.",

    "process.compile.action": "Run a compile",
    "process.compile.hint": "Queue every undigested source for compilation",
    "process.compile.readOnlyHint": "A historical snapshot is read-only",
    "process.compile.failed": "Could not start the compile",

    "process.readOnly.body":
      "Switch to HEAD to run a compile or resume paused jobs.",

    "process.locate.searching": "Paging forward to find job {job}…",
    "process.locate.notFound":
      "Job {job} is not among the most recent {count}. It may be older, or no longer on this user's ledger.",
    "process.job.openSource": "Open this source's galley",
    "process.job.sourceUntitled": "(title loading)",

    "process.patch.prefix": "This edition",
    "process.patch.suffix": "is shown under History.",
    "process.patch.goHistory": "Go to History",

    "process.enqueued.title": "Queued",
    "process.enqueued.none": "No source is waiting to be compiled (all digested).",

    "process.loadFailed": "Could not load the job ledger",

    "process.empty.title": "No compile jobs yet",
    "process.empty.description":
      "Add a source under Ingest first, then come back here and run a compile.",
    "process.empty.action": "Go to Ingest",

    "process.row.created": "created",
    "process.row.completed": "completed",
    "process.jobNoun": "jobs",

    "process.steward.waiting":
      "{count} compile jobs are waiting for the Steward — open your coding agent in the project directory.",

    "process.waiting.line": "{count} job{count||s} waiting",
    "process.waiting.reason": "{reason} ×{count}",
    "process.waiting.reasonNext": "{reason} ×{count} (next {time})",
    "process.row.waiting": "Waiting to retry",

    "process.paused.line": "{count} job{count||s} paused",
    "process.paused.reason": "{reason} ×{count}",
    "process.paused.reasonSince": "{reason} ×{count} (since {time})",
    "process.paused.resumeAll": "Resume all",
    "process.paused.resume": "Resume",
    "process.paused.resumeFailed": "Could not resume",
  },
});
