export const PROTOCOL_VERSION = 11 as const;
export const SCHEMA_VERSION = 16 as const;
export const APP_ID = "com.xueer.pai";
export const APP_NAME = "雪儿";
export const APP_VERSION = "1.6.5";

export const APP_MENU_COMMANDS = [
  "newTask",
  "openProject",
  "openSettings",
  "openSearch",
  "openCommandPalette",
  "toggleSidebar",
  "openHelp",
  "openLogs",
  "checkForUpdates",
  /** Brings the main window forward on the plugin market page (launcher empty
   * state, and any other surface that wants to send the user shopping). */
  "openPluginMarket",
] as const;

export type AppMenuCommand = (typeof APP_MENU_COMMANDS)[number];

export const NATIVE_MENU_ACTIONS = [
  "undo",
  "redo",
  "cut",
  "copy",
  "paste",
  "selectAll",
  "reload",
  "zoomIn",
  "zoomOut",
  "resetZoom",
  "toggleFullScreen",
  "minimize",
  "toggleMaximize",
  "close",
  "restoreMainWindow",
  "toggleMainWindow",
] as const;

export type NativeMenuAction = (typeof NATIVE_MENU_ACTIONS)[number];

export type WorkPanelTabMenuAction = "closeTab" | "closeOtherTabs" | "closeAllTabs";
export type WorkPanelTabMenuRequest = {
  closeTabLabel: string;
  closeOtherTabsLabel: string;
  closeAllTabsLabel: string;
  canCloseOthers: boolean;
  x: number;
  y: number;
};

export const WINDOW_CONTROL_ACTIONS = [
  "getState",
  "minimize",
  "toggleMaximize",
  "close",
] as const;

export type WindowControlAction = (typeof WINDOW_CONTROL_ACTIONS)[number];

export type LifecycleDialogKind = "quit-confirmation" | "close-behavior";
export type LifecycleDialogChoice = "cancel" | "confirm" | "tray" | "quit";
export type LifecycleDialogRequest = {
  requestId: string;
  kind: LifecycleDialogKind;
};
export type LifecycleDialogDismiss = { requestId: string };
export const IPC = {
  invoke: {
    storageGet: "xueer/storage/get",
    storageChoose: "xueer/storage/choose",
    storageMigrate: "xueer/storage/migrate",
    storageClearCache: "xueer/storage/clearCache",
    storageRemoveBackup: "xueer/storage/removeBackup",
    appGetVersion: "xueer/app/getVersion",
    appOpenFeedback: "xueer/app/openFeedback",
    appHealth: "xueer/app/health",
    appGetOnboarding: "xueer/app/getOnboarding",
    appDismissOnboarding: "xueer/app/dismissOnboarding",
    /**
     * Quit the whole application through the ordered shutdown. Exposed for the
     * surfaces that own the window while the shell has no data yet — a stuck
     * startup must always be able to exit the app (issue #831).
     */
    appQuit: "xueer/app/quit",
    /** Installed system font families, resolved by Electron main. */
    systemFontsList: "xueer/app/systemFonts",
    /** 读取自定义背景目录里最新的一张图，返回 data URL。 */
    backdropCurrent: "xueer/backdrop/current",
    /** 打开背景图目录，用户把图丢进去就换背景。 */
    backdropOpenFolder: "xueer/backdrop/openFolder",
    /** 读取模型价格表（userDataDir 里的 override，没有就返回默认值）。 */
    priceBookList: "xueer/priceBook/list",
    /** 保存模型价格表到 userDataDir。 */
    priceBookSave: "xueer/priceBook/save",
    /** 重置模型价格表为默认值（删除 userDataDir 里的 override）。 */
    priceBookReset: "xueer/priceBook/reset",
    /** 读取节假日/调休表（默认国务院 2026 全年 + owner override 合并）。 */
    holidayBookList: "xueer/holidayBook/list",
    /** 保存节假日/调休 override 到 userDataDir。 */
    holidayBookSave: "xueer/holidayBook/save",
    /** 重置节假日/调休为默认值（删除 override）。 */
    holidayBookReset: "xueer/holidayBook/reset",
    updatesGetState: "xueer/updates/getState",
    updatesCheck: "xueer/updates/check",
    updatesDownload: "xueer/updates/download",
    updatesInstall: "xueer/updates/install",
    updatesOpenReleases: "xueer/updates/openReleases",
    /** Persist the user's decision to stop nudging about one version (#1317). */
    updatesDismiss: "xueer/updates/dismiss",
    notificationList: "xueer/notification/list",
    notificationMarkRead: "xueer/notification/markRead",
    notificationMarkAllRead: "xueer/notification/markAllRead",
    notificationClear: "xueer/notification/clear",
    notificationShowNative: "xueer/notification/showNative",
    notificationSetViewingSession: "xueer/notification/setViewingSession",
    agentPrompt: "xueer/agent/prompt",
    agentSteer: "xueer/agent/steer",
    speechTranscribe: "xueer/speech/transcribe",
    speechSynthesize: "xueer/speech/synthesize",
    speechGetStatus: "xueer/speech/getStatus",
    voiceStart: "xueer/voice/start",
    voiceStop: "xueer/voice/stop",
    voiceCancel: "xueer/voice/cancel",
    voiceGetState: "xueer/voice/getState",
    voiceGetDevices: "xueer/voice/getDevices",
    voiceGetModels: "xueer/voice/getModels",
    voiceDownloadModel: "xueer/voice/downloadModel",
    voiceDeleteModel: "xueer/voice/deleteModel",
    voiceUpdateSettings: "xueer/voice/updateSettings",
    voiceCheckPermission: "xueer/voice/checkPermission",
    voiceRequestPermission: "xueer/voice/requestPermission",
    liveVoiceStatus: "xueer/voice/live/status",
    liveVoicePrepare: "xueer/voice/live/prepare",
    liveVoiceConnect: "xueer/voice/live/connect",
    liveVoiceSetMuted: "xueer/voice/live/setMuted",
    liveVoiceReportMedia: "xueer/voice/live/reportMedia",
    liveVoiceReportPlayback: "xueer/voice/live/reportPlayback",
    liveVoiceReportDelegation: "xueer/voice/live/reportDelegation",
    liveVoiceReportControlApplied: "xueer/voice/live/reportControlApplied",
    liveVoiceEnd: "xueer/voice/live/end",
    liveVoiceHeartbeat: "xueer/voice/live/heartbeat",
    liveVoiceResolveWorkSelection: "xueer/voice/live/work/resolveSelection",
    liveVoiceStopWorkOperation: "xueer/voice/live/work/stopOperation",
    liveVoiceCancelQueuedOperation: "xueer/voice/live/work/cancelQueuedOperation",
    liveVoiceWidgetAction: "xueer/voice/live/widget/action",
    liveVoiceWidgetOwnerState: "xueer/voice/live/widget/ownerState",
    liveVoiceWidgetVisibility: "xueer/voice/live/widget/visibility",
    /**
     * Computer use (ADR 0342, ADR 0344). The renderer may read capabilities,
     * read the live grant, and revoke it. It can neither mint nor act: the
     * grant is minted by main's tool handler against the host's own rules, and
     * `computer.act` is reachable only from that handler. Enumerating windows
     * is not a renderer channel either — nothing in the UI picks a target.
     */
    computerCapabilities: "xueer/computer/capabilities",
    /** Ask the OS for the grant the platform needs; the user's click starts it. */
    computerRequestPermission: "xueer/computer/permission/request",
    computerGrantRevoke: "xueer/computer/grant/revoke",
    computerGrantDescribe: "xueer/computer/grant/describe",
    agentCompact: "xueer/agent/compact",
    agentAbort: "xueer/agent/abort",
    agentStopSubagents: "xueer/agent/stop-subagents",
    agentStop: "xueer/agent/stop",
    agentQueuePush: "xueer/agent/queue/push",
    agentQueueList: "xueer/agent/queue/list",
    agentQueueRemove: "xueer/agent/queue/remove",
    agentQueuePrioritize: "xueer/agent/queue/prioritize",
    agentQueueReorder: "xueer/agent/queue/reorder",
    agentGetStatus: "xueer/agent/getStatus",
    /**
     * Read-only view of the payload the next model request would carry:
     * ordered prompt sections, tool declarations, and transcript rows.
     * A snapshot is memory-only and released by the runtime on dispose.
     */
    agentContextView: "xueer/agent/contextView",
    agentContextSegment: "xueer/agent/contextSegment",
    /** The capability switches the user flipped, in click order. */
    agentContextEvents: "xueer/agent/contextEvents",
    agentInstructionsGet: "xueer/agent/instructions/get",
    agentInstructionsSave: "xueer/agent/instructions/save",
    sessionList: "xueer/session/list",
    sessionCreate: "xueer/session/create",
    sessionFork: "xueer/session/fork",
    sessionMoveProject: "xueer/session/moveProject",
    sessionSearch: "xueer/session/search",
    sessionSearchContext: "xueer/session/searchContext",
    sessionGet: "xueer/session/get",
    sessionCollaboration: "xueer/session/collaboration",
    sessionUsageCost: "xueer/session/usageCost",
    /** Read the account balance of the configured DeepSeek provider. */
    walletDeepSeekBalance: "xueer/wallet/deepseekBalance",
    /** Validate and select a durable session from a reviewed host operation. */
    sessionOpen: "xueer/session/open",
    sessionDelete: "xueer/session/delete",
    /** Isolated sessions in git worktrees (ADR 0329). */
    worktreeProbe: "xueer/worktree/probe",
    worktreePreview: "xueer/worktree/preview",
    worktreeMerge: "xueer/worktree/merge",
    worktreePendingWork: "xueer/worktree/pendingWork",
    /** "Sync from project": project commits the session lacks, and the sync. */
    worktreeBehind: "xueer/worktree/behind",
    worktreeSync: "xueer/worktree/sync",
    /** Behind counts of every isolated session, for the sidebar marker. */
    worktreeBehindAll: "xueer/worktree/behindAll",
    worktreeSetupLog: "xueer/worktree/setupLog",
    /** Opens the worktree folder in the OS file manager; no path is returned. */
    worktreeReveal: "xueer/worktree/reveal",
    worktreeSetupCommandGet: "xueer/worktree/setupCommand/get",
    worktreeSetupCommandSet: "xueer/worktree/setupCommand/set",
    /** Git state badge for the composer toolbar (ADR 0017 follow-up). */
    gitBadge: "xueer/git/badge",
    /** Recent saved versions for the composer's version-history panel. */
    gitHistory: "xueer/git/history",
    /** Restore the project to one saved version; the UI asks for confirmation. */
    gitRollback: "xueer/git/rollback",
    /** Read-only backup plan: where it would go and how many versions are new. */
    gitPushPreview: "xueer/git/pushPreview",
    /** Send the confirmed versions to the remote; the UI asks for confirmation. */
    gitPush: "xueer/git/push",
    sessionRename: "xueer/session/rename",
    /** Deterministic first-prompt title for a session that is still untitled. */
    sessionDeriveTitle: "xueer/session/deriveTitle",
    sessionConfigure: "xueer/session/configure",
    sessionImportScan: "xueer/session/importScan",
    sessionImportRun: "xueer/session/importRun",
    modelConfigImportScan: "xueer/modelConfig/importScan",
    modelConfigImportRun: "xueer/modelConfig/importRun",
    sessionDeleteMessage: "xueer/session/deleteMessage",
    sessionAppendSystemNote: "xueer/session/appendSystemNote",
    sessionRetractPendingPrompt: "xueer/session/retractPendingPrompt",
    sessionReplaceMessages: "xueer/session/replaceMessages",
    sessionSaveRevision: "xueer/session/saveRevision",
    sessionListRevisions: "xueer/session/listRevisions",
    sessionActivateRevision: "xueer/session/activateRevision",
    sessionGetScratchPath: "xueer/session/getScratchPath",
    sessionOpenScratchPath: "xueer/session/openScratchPath",
    projectOpenFolder: "xueer/project/openFolder",
    settingsGet: "xueer/settings/get",
    settingsSet: "xueer/settings/set",
    sidebarPreferencesGet: "xueer/sidebar/preferences/get",
    sidebarPreferencesSet: "xueer/sidebar/preferences/set",
    configSyncGetState: "xueer/configSync/getState",
    backgroundTasksList: "xueer/backgroundTasks/list",
    backgroundTasksOutput: "xueer/backgroundTasks/output",
    backgroundTasksStop: "xueer/backgroundTasks/stop",
    backgroundTasksCancelContinuation: "xueer/backgroundTasks/cancelContinuation",
    configSyncConfigure: "xueer/configSync/configure",
    configSyncTest: "xueer/configSync/test",
    configSyncSyncNow: "xueer/configSync/syncNow",
    configSyncPause: "xueer/configSync/pause",
    configSyncUnlock: "xueer/configSync/unlock",
    configSyncApprove: "xueer/configSync/approve",
    configSyncReject: "xueer/configSync/reject",
    configSyncMapProject: "xueer/configSync/mapProject",
    configSyncListHistory: "xueer/configSync/listHistory",
    configSyncRestore: "xueer/configSync/restore",
    configSyncChangePassword: "xueer/configSync/changePassword",
    configSyncDisconnect: "xueer/configSync/disconnect",
    networkProxyTest: "xueer/network/testProxy",
    commandShellList: "xueer/commandShell/list",
    secretsSet: "xueer/secrets/set",
    secretsDelete: "xueer/secrets/delete",
    secretsHas: "xueer/secrets/has",
    projectOpen: "xueer/project/open",
    projectPickFolders: "xueer/project/pickFolders",
    projectMemoryGet: "xueer/project/memory/get",
    projectMemorySave: "xueer/project/memory/save",
    /** Durable agent memories: global, per project, or per session. */
    memoryList: "xueer/memory/list",
    memorySave: "xueer/memory/save",
    memoryDelete: "xueer/memory/delete",
    memorySetEnabled: "xueer/memory/setEnabled",
    memorySearch: "xueer/memory/search",
    projectGroupList: "xueer/project-group/list",
    projectGroupCreateRemote: "xueer/project-group/createRemote",
    projectGroupCreate: "xueer/project-group/create",
    projectGroupRename: "xueer/project-group/rename",
    projectGroupUpdate: "xueer/project-group/update",
    projectGroupMemoryGet: "xueer/project-group/memory/get",
    projectGroupMemorySave: "xueer/project-group/memory/save",
    projectGroupInstructionsGet: "xueer/project-group/instructions/get",
    projectGroupInstructionsSave: "xueer/project-group/instructions/save",
    projectClone: "xueer/project/clone",
    projectCloneCheckout: "xueer/project/cloneCheckout",
    projectGet: "xueer/project/get",
    projectList: "xueer/project/list",
    projectSet: "xueer/project/set",
    projectClear: "xueer/project/clear",
    projectRemove: "xueer/project/remove",
    scheduledList: "xueer/scheduled/list",
    scheduledCreate: "xueer/scheduled/create",
    scheduledUpdate: "xueer/scheduled/update",
    scheduledDelete: "xueer/scheduled/delete",
    scheduledRun: "xueer/scheduled/run",
    scheduledExecute: "xueer/scheduled/execute",
    scheduledListRuns: "xueer/scheduled/listRuns",
    toolResolvePermission: "xueer/tool/resolvePermission",
    todosGet: "xueer/todos/get",
    askToolResolve: "xueer/agent/askTool/resolve",
    plansPending: "xueer/plans/pending",
    pendingInteractive: "xueer/agent/pendingInteractive",
    plansResolve: "xueer/plans/resolve",
    modesCatalog: "xueer/modes/catalog",
    modesRead: "xueer/modes/read",
    modesValidate: "xueer/modes/validate",
    modesWrite: "xueer/modes/write",
    modesDelete: "xueer/modes/delete",
    modesRunGet: "xueer/modes/run/get",
    modesRunControl: "xueer/modes/run/control",
    modesRunUpdate: "xueer/modes/run/update",
    modesRunResolve: "xueer/modes/run/resolve",
    /**
     * List every paired remote `pi-host` this desktop knows, redacted so no
     * device token reaches the renderer. See ADR 0286 (R2b pairing UX).
     */
    remoteHostList: "xueer/remoteHost/list",
    /**
     * Pair with a `pi-host` at `url` using a single-use `pairingToken`, mint
     * a device token, persist it encrypted, and open the live connection.
     */
    remoteHostPair: "xueer/remoteHost/pair",
    /** Close the live connection for `hostKey` and drop its persisted record. */
    remoteHostRemove: "xueer/remoteHost/remove",
    /**
     * Install and pair a `pi-host` on a machine the user reaches over SSH:
     * upload the bootstrap script, download and verify the published bundle
     * there, start the host, forward its loopback port, and exchange the
     * pairing token (spec §5.2). Uses the user's own SSH keys; no credential
     * crosses this channel.
     */
    remoteHostBootstrap: "xueer/remoteHost/bootstrap",
    remoteHostReconnect: "xueer/remoteHost/reconnect",
    remoteHostProjects: "xueer/remoteHost/projects",
    remoteHostBrowseProjects: "xueer/remoteHost/browseProjects",
    remoteHostRegisterProject: "xueer/remoteHost/registerProject",
    remoteHostSessions: "xueer/remoteHost/sessions",
    remoteHostCreateSession: "xueer/remoteHost/createSession",
    remoteHostSyncProviders: "xueer/remoteHost/syncProviders",
    providersList: "xueer/providers/list",
    providersReorder: "xueer/providers/reorder",
    providersCreate: "xueer/providers/create",
    providersUpdate: "xueer/providers/update",
    providersDelete: "xueer/providers/delete",
    /**
     * Set or clear one provider's API key. Separate from `providersUpdate`
     * because a plugin-declared row refuses a generic update while still
     * needing the credential its declaration asks for.
     */
    providersSetSecret: "xueer/providers/setSecret",
    providersTest: "xueer/providers/testConnection",
    /**
     * Check a TypeSafe key before the Jev settings row keeps it.
     *
     * Jev is not a provider row, so `providersTest` cannot answer this: the
     * key is checked by the same System One round trip the Agent's
     * `JevClassify` tool makes, and only a key that answered is stored.
     */
    jevTest: "xueer/jev/test",
    providersListModels: "xueer/providers/listModels",
    /**
     * Look one model id up in the local models.dev snapshot.
     *
     * `providersListModels` cannot answer this: it describes a saved or
     * reached provider's catalogue, and a hand-typed custom id exists nowhere
     * yet when the settings picker needs its published limits. This is a
     * snapshot read — no provider network access and no host call — so the
     * picker can seed a custom row without probing an endpoint that does not
     * know the id.
     */
    providersLookupModel: "xueer/providers/lookupModel",
    providersRefreshModelCatalog: "xueer/providers/refreshModelCatalog",
    providersModelCatalogStatus: "xueer/providers/modelCatalogStatus",
    providersOauthVendors: "xueer/providers/oauth/vendors",
    providersOauthStart: "xueer/providers/oauth/start",
    providersOauthRespond: "xueer/providers/oauth/respond",
    providersOauthCancel: "xueer/providers/oauth/cancel",
    providersOauthDelete: "xueer/providers/oauth/delete",
    pluginList: "xueer/plugin/list",
    /** A renderer slot component asking its own plugin for one JSON answer. */
    pluginRendererCall: "xueer/plugin/rendererCall",
    /** Invoke a declared, user-facing Composer transform action. */
    pluginComposerTransform: "xueer/plugin/composerTransform",
    /** Plugin-contributed agent extensions (D387/D388, ADR 0214). */
    pluginImportExtension: "xueer/plugin/importExtension",
    extensionsCommandRun: "xueer/extensions/commands/run",
    extensionsUiRespond: "xueer/extensions/ui/respond",
    pluginLoadDev: "xueer/plugin/loadDev",
    /**
     * The answer to a development plugin's permission review. Loading a folder
     * is a two-step: `pluginLoadDev` returns the declaration, and this commits
     * the permissions the user accepted.
     */
    pluginLoadDevConfirm: "xueer/plugin/loadDevConfirm",
    pluginReload: "xueer/plugin/reload",
    /** Commits a reviewed widening for an already-loaded development plugin. */
    pluginReloadConfirm: "xueer/plugin/reloadConfirm",
    pluginCreateFromTemplate: "xueer/plugin/createFromTemplate",
    pluginInstallFromPath: "xueer/plugin/installFromPath",
    pluginInstallFromPackage: "xueer/plugin/installFromPackage",
    pluginEnable: "xueer/plugin/enable",
    pluginDisable: "xueer/plugin/disable",
    pluginSetScope: "xueer/plugin/setScope",
    pluginUninstall: "xueer/plugin/uninstall",
    pluginSetAutoUpdate: "xueer/plugin/setAutoUpdate",
    pluginSettingsGet: "xueer/plugin/settings/get",
    pluginSettingsSet: "xueer/plugin/settings/set",
    pluginOpenPanel: "xueer/plugin/openPanel",
    pluginLauncherToggle: "xueer/pluginLauncher/toggle",
    pluginLauncherDismiss: "xueer/pluginLauncher/dismiss",
    pluginLauncherCatalog: "xueer/pluginLauncher/catalog",
    pluginLauncherOpenApp: "xueer/pluginLauncher/openApp",
    /** Content-driven window height, measured by the panel itself. */
    pluginLauncherContentHeight: "xueer/pluginLauncher/contentHeight",
    /** Close the panel, focus the main window, and open the plugin market. */
    pluginLauncherOpenMarket: "xueer/pluginLauncher/openMarket",
    pluginThemes: "xueer/plugin/themes",
    pluginProviderCatalog: "xueer/plugin/providerCatalog",
    pluginScenicThemesDestinations: "xueer/plugin/scenicThemes/destinations",
    pluginScenicThemesSetBlur: "xueer/plugin/scenicThemes/setBlur",
    pluginServices: "xueer/plugin/services",
    pluginViews: "xueer/plugin/views",
    pluginViewOpen: "xueer/plugin/view/open",
    pluginViewClose: "xueer/plugin/view/close",
    pluginViewSetBounds: "xueer/plugin/view/setBounds",
    pluginViewSetVisible: "xueer/plugin/view/setVisible",
    /**
     * The session the user is looking at, pushed by the renderer. The shell owns
     * the selection; the main process owns turn identity, so the plugin
     * `session:activated` snapshot is assembled from both (spec 07-plugins/03).
     */
    pluginSessionActive: "xueer/plugin/session/active",
    /**
     * The renderer's answer to a composer suggestion offer or target probe.
     * A target probe returns an opaque renderer revision, never draft data.
     * The main process waits on this invoke to resolve the plugin's call.
     */
    pluginComposerSuggestionResult: "xueer/plugin/composer/suggestionResult",
    mcpList: "xueer/mcp/list",
    mcpUpsert: "xueer/mcp/upsert",
    mcpRemove: "xueer/mcp/remove",
    mcpSetEnabled: "xueer/mcp/setEnabled",
    mcpSetScope: "xueer/mcp/setScope",
    mcpTransfer: "xueer/mcp/transfer",
    mcpTest: "xueer/mcp/test",
    mcpOauthStart: "xueer/mcp/oauth/start",
    mcpOauthCancel: "xueer/mcp/oauth/cancel",
    mcpImport: "xueer/mcp/import",
    mcpImportScan: "xueer/mcp/importScan",
    mcpImportRun: "xueer/mcp/importRun",
    mcpMarketSearch: "xueer/mcp/market/search",
    skillList: "xueer/skill/list",
    skillBuiltinList: "xueer/skill/builtin/list",
    skillBuiltinSetEnabled: "xueer/skill/builtin/setEnabled",
    skillCreate: "xueer/skill/create",
    skillImport: "xueer/skill/import",
    skillImportScan: "xueer/skill/importScan",
    skillImportRun: "xueer/skill/importRun",
    skillMarketSearch: "xueer/skill/market/search",
    skillMarketFetch: "xueer/skill/market/fetch",
    skillUpdate: "xueer/skill/update",
    skillRemove: "xueer/skill/remove",
    skillSetEnabled: "xueer/skill/setEnabled",
    skillSetScope: "xueer/skill/setScope",
    skillTransfer: "xueer/skill/transfer",
    skillRead: "xueer/skill/read",
    skillReveal: "xueer/skill/reveal",
    subagentList: "xueer/subagent/list",
    subagentCatalog: "xueer/subagent/catalog",
    subagentCreate: "xueer/subagent/create",
    subagentUpdate: "xueer/subagent/update",
    subagentRead: "xueer/subagent/read",
    subagentRemove: "xueer/subagent/remove",
    subagentSetEnabled: "xueer/subagent/setEnabled",
    subagentSetScope: "xueer/subagent/setScope",
    subagentSetBuiltinEnabled: "xueer/subagent/setBuiltinEnabled",
    subagentReveal: "xueer/subagent/reveal",
    marketRefresh: "xueer/market/refresh",
    marketSearch: "xueer/market/search",
    marketBrowse: "xueer/market/browse",
    marketGetDetail: "xueer/market/getDetail",
    marketInstall: "xueer/market/install",
    marketCheckUpdates: "xueer/market/checkUpdates",
    marketApplyUpdates: "xueer/market/applyUpdates",
    marketCancelInstall: "xueer/market/cancelInstall",
    marketReviewSummaries: "xueer/market/reviewSummaries",
    marketReviewTickers: "xueer/market/reviewTickers",
    marketReviews: "xueer/market/reviews",
    commandPaletteSearch: "xueer/commandPalette/search",
    commandPaletteExecute: "xueer/commandPalette/execute",
    logOpenFolder: "xueer/log/openFolder",
    startupAnimationStatus: "xueer/startupAnimation/status",
    startupAnimationOpenFolder: "xueer/startupAnimation/openFolder",
    devtoolsToggle: "xueer/devtools/toggle",
    composerPickFiles: "xueer/composer/pickFiles",
    composerPickPhotos: "xueer/composer/pickPhotos",
    composerImportFiles: "xueer/composer/importFiles",
    composerPasteFiles: "xueer/composer/pasteFiles",
    composerReadClipboardDirectories: "xueer/composer/readClipboardDirectories",
    clipboardRecordPaste: "xueer/clipboard/recordPaste",
    composerCommands: "xueer/composer/commands",
    workspaceDiff: "xueer/workspace/diff",
    workspaceReviewRollback: "xueer/workspace/review/rollback",
    workspaceReviewTurns: "xueer/workspace/review/turns",
    workspaceReviewChanges: "xueer/workspace/review/changes",
    workspaceReviewContext: "xueer/workspace/review/context",
    workspaceReviewOpenFile: "xueer/workspace/review/openFile",
    workspaceReviewRollbackFile: "xueer/workspace/review/rollbackFile",
    workspaceReviewRollbackTurn: "xueer/workspace/review/rollbackTurn",
    browserNavigate: "xueer/browser/navigate",
    browserAction: "xueer/browser/action",
    browserSetBounds: "xueer/browser/setBounds",
    browserSetVisible: "xueer/browser/setVisible",
    browserOpenExternal: "xueer/browser/openExternal",
    browserGetState: "xueer/browser/getState",
    browserGetPages: "xueer/browser/getPages",
    fsList: "xueer/fs/list",
    fsRead: "xueer/fs/read",
    fsReadImageDataUrl: "xueer/fs/readImageDataUrl",
    statsGetTokenUsageHistory: "xueer/stats/getTokenUsageHistory",
    fsReveal: "xueer/fs/reveal",
    fsOpen: "xueer/fs/open",
    fsIndex: "xueer/fs/index",
    fsSearch: "xueer/fs/search",
    fsResolveRef: "xueer/fs/resolveRef",
    windowSetWorkPanelReservation:
      "xueer/window/setWorkPanelReservation",
    windowSetWorkPanelChatWidth: "xueer/window/setWorkPanelChatWidth",
    windowSetBackgroundColor: "xueer/window/setBackgroundColor",
    windowControl: "xueer/window/control",
    closeBehaviorGet: "xueer/window/closeBehavior/get",
    closeBehaviorSet: "xueer/window/closeBehavior/set",
    lifecycleDialogReady: "xueer/window/lifecycleDialog/ready",
    lifecycleDialogRespond: "xueer/window/lifecycleDialog/respond",
    menuRendererReady: "xueer/menu/rendererReady",
    workPanelTabMenu: "xueer/workPanel/tabMenu",
    traySetSessionPreferences: "xueer/tray/setSessionPreferences",
    nativeMenuAction: "xueer/menu/nativeAction",
  },
  event: {
    pluginChanged: "xueer/event/pluginChanged",
    /** Progress of an install or update, while it is still running. */
    pluginInstallProgress: "xueer/plugin/event/installProgress",
    /** Host-originated app settings mutation (e.g. plugin `app.setTheme`). */
    settingsChanged: "xueer/app/event/settingsChanged",
    configSyncChanged: "xueer/configSync/event/changed",
    /** A chat-started background task started, exited, or was stopped. */
    backgroundTasksChanged: "xueer/backgroundTasks/event/changed",
    /** What a running sync is doing, while it is still running. */
    configSyncProgress: "xueer/configSync/event/progress",
    extensionsUiPrompt: "xueer/extensions/event/uiPrompt",
    extensionsStatus: "xueer/extensions/event/status",
    pluginLauncherShown: "xueer/pluginLauncher/event/shown",
    agentMessage: "xueer/agent/event/message",
    agentQueueChanged: "xueer/agent/event/queueChanged",
    hostStatus: "xueer/app/event/hostStatus",
    toast: "xueer/app/event/toast",
    /**
     * The first plaintext hop to an endpoint the user typed, sent once and only
     * until the shell records `networkPolicy.insecureNoticeAcknowledged`. The
     * shell owns the wording, because the address is not a secret and the copy
     * is localized.
     */
    insecureEndpointNotice: "xueer/network/event/insecureEndpointNotice",
    browserState: "xueer/browser/event/state",
    browserPreview: "xueer/browser/event/preview",
    browserOpenFile: "xueer/browser/event/openFile",
    /**
     * A plugin asked the shell to show one of its own work-panel views
     * (`pi.ui.revealView`). The shell owns tabs, so it — not the plugin — decides
     * which session's panel takes the view.
     */
    pluginViewReveal: "xueer/plugin/view/event/reveal",
    /**
     * Ask the renderer to probe an empty composer, show a suggestion group,
     * or clear what it shows. The renderer answers probes and offers over
     * `pluginComposerSuggestionResult`.
     */
    pluginComposerSuggestion: "xueer/plugin/composer/event/suggestion",
    windowMaximized: "xueer/window/event/maximized",
    windowFullScreen: "xueer/window/event/fullscreen",
    windowWorkPanelResize: "xueer/window/event/workPanelResize",
    lifecycleDialogRequest: "xueer/window/event/lifecycleDialogRequest",
    lifecycleDialogDismiss: "xueer/window/event/lifecycleDialogDismiss",
    menuCommand: "xueer/menu/event/command",
    traySessionActivated: "xueer/tray/event/sessionActivated",
    notificationChanged: "xueer/notification/event/changed",
    sessionsChanged: "xueer/session/event/changed",
    remoteInteractions: "xueer/remote/event/interactions",
    notificationActivated: "xueer/notification/event/activated",
    notificationSound: "xueer/notification/event/sound",
    plansChanged: "xueer/plans/event/changed",
    modesChanged: "xueer/modes/event/changed",
    modesCatalogChanged: "xueer/modes/event/catalogChanged",
    todosChanged: "xueer/todos/event/changed",
    providersOauth: "xueer/providers/oauth/event",
    mcpOauth: "xueer/mcp/oauth/event",
    updatesState: "xueer/updates/event/state",
    voiceStateChanged: "xueer/voice/event/stateChanged",
    voiceModelProgress: "xueer/voice/event/modelProgress",
    liveVoiceChanged: "xueer/voice/live/event/changed",
    liveVoicePort: "xueer/voice/live/event/port",
    liveVoiceControl: "xueer/voice/live/event/control",
    liveVoiceTranscript: "xueer/voice/live/event/transcript",
    liveVoiceWidgetState: "xueer/voice/live/event/widgetState",
    liveVoiceWidgetAction: "xueer/voice/live/event/widgetAction",
    /** Active grant view for the indicator; `null` once the grant closes. */
    computerGrantChanged: "xueer/computer/event/grantChanged",
    /** Draw commands for the click-through cursor overlay. Visualization only. */
    computerCursor: "xueer/computer/event/cursor",
    /** One completed loop step, for the indicator's progress line. */
    computerStep: "xueer/computer/event/step",
  },
} as const;

export const IPC_WHITELIST = new Set<string>([
  ...Object.values(IPC.invoke),
  ...Object.values(IPC.event),
]);
