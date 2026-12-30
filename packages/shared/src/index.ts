// Public entry point for @fabxpert/shared — DTOs, enums, types, Zod schemas,
// utility functions, and the API client layer.
// See docs/architecture.md — packages/shared section — for what goes here.

export {
  ApiError,
  configureApiClient,
  getApiClientBaseUrl,
  setUnauthorizedHandler,
} from './api/client';
export { resolveApiBaseUrl } from './api/resolve-api-base-url';
export { getMe, login, logout } from './api/auth';
export type { MeResponse } from './api/auth';
export {
  getActiveProjectsReport,
  getActivityNorms,
  getNoProjectHoursReport,
  getProductivityReport,
  getProjectReport,
} from './api/reports';
export {
  DEFAULT_REPORT_PERIOD,
  reportPeriodToQuery,
  isReportPeriodReady,
  reportPeriodsEqual,
} from './reportPeriod';
export type { ReportPeriod, ReportPeriodQueryParams } from './reportPeriod';
export { REPORT_PERIOD_KINDS } from './dto/report.dto';
export type {
  ReportPeriodKind,
  ProductivityKpis,
  ProjectHoursComparisonRow,
  OnTimeBreakdown,
  ClientHoursRow,
  ActivityHoursRow,
  ProductivityReportResponse,
  AssemblyStepProgress,
  ProjectReportActivityRow,
  ProjectReportPersonRow,
  ProjectReportTotals,
  ProjectReportResponse,
  ActiveProjectStepRow,
  ActiveProjectRow,
  ActiveProjectsReportResponse,
  ActivityNormRow,
  ActivityNormsResponse,
  NoProjectActivityRow,
  NoProjectProjectRow,
  NoProjectHoursResponse,
} from './dto/report.dto';
export {
  listCompanies,
  getCompany,
  createCompany,
  updateCompany,
  deleteCompany,
  importCompanies,
} from './api/companies';
export type { ListCompaniesParams } from './api/companies';
export {
  createCompanySchema,
  updateCompanySchema,
  importCompaniesSchema,
  importCompanyRowSchema,
} from './dto/company.dto';
export type {
  CompanyDto,
  CompanyListSortBy,
  CompanyImportRejectedRow,
  CompanyImportResult,
  CreateCompanyInput,
  ImportCompanyRow,
  ImportCompaniesInput,
  UpdateCompanyInput,
} from './dto/company.dto';
export {
  COMPANY_IMPORT_FIELD_KEYS,
  normalizeCompanyImportCell,
  parseCompanyImportRows,
  parseCompanyImportTsv,
} from './companyImport';
export type { CompanyImportFieldKey } from './companyImport';
export type { PaginatedResponse, PaginationMeta } from './dto/pagination.dto';
export {
  listActivities,
  getActivity,
  createActivity,
  updateActivity,
  deleteActivity,
} from './api/activity';
export {
  createActivitySchema,
  updateActivitySchema,
} from './dto/activity.dto';
export type {
  ActivityDto,
  CreateActivityInput,
  UpdateActivityInput,
} from './dto/activity.dto';
export {
  listEmployeeRoles,
  getEmployeeRole,
  createEmployeeRole,
  updateEmployeeRole,
  deleteEmployeeRole,
} from './api/employee-role';
export {
  createEmployeeRoleSchema,
  updateEmployeeRoleSchema,
} from './dto/employee-role.dto';
export type {
  EmployeeRoleDto,
  CreateEmployeeRoleInput,
  UpdateEmployeeRoleInput,
} from './dto/employee-role.dto';
export {
  listPersons,
  getPerson,
  createPerson,
  updatePerson,
  deletePerson,
} from './api/person';
export type { ListPersonsParams } from './api/person';
export {
  createPersonSchema,
  updatePersonSchema,
} from './dto/person.dto';
export type {
  PersonDto,
  PersonEmployeeRoleDto,
  PersonListSortBy,
  PersonAccountFilter,
  CreatePersonInput,
  UpdatePersonInput,
} from './dto/person.dto';
export type { ListProjectsParams } from './api/project';
export {
  listProjects,
  listAvailableProjects,
  getProject,
  createProject,
  updateProject,
  deleteProject,
  reorderPinnedProjects,
  subscribeToAvailableProjects,
} from './api/project';
export type { ProjectAvailabilityEvent } from './api/project';
export {
  reorderPinnedProjectsSchema,
} from './dto/project-reorder.dto';
export type { ReorderPinnedProjectsInput } from './dto/project-reorder.dto';
export {
  createProjectSchema,
  updateProjectSchema,
  PROJECT_STATUS_VALUES,
  PROJECT_LIST_SORT_BY_VALUES,
  SORT_ORDER_VALUES,
  DELETED_PROJECT_CODE_MESSAGE,
} from './dto/project.dto';
export type {
  ProjectDto,
  ProjectCompanyDto,
  ProjectOptionDto,
  ProjectVisibleRoleDto,
  ProjectStatus,
  ProjectStatusGroup,
  ProjectListSortBy,
  SortOrder,
  CreateProjectInput,
  UpdateProjectInput,
} from './dto/project.dto';
export {
  PROJECT_STATUS_META,
  PROJECT_TERMINAL_STATUSES,
  PROJECT_COMPLETED_STATUSES,
  PROJECT_ACTIVE_STATUSES,
  PROJECT_IN_PROGRESS_EXCLUDED_STATUSES,
  isProjectCompletedStatus,
  isProjectAutoReadyForExecution,
  formatProjectDueDate,
  getProjectStatusBadgeClassName,
  getProjectStatusLabel,
  isProjectDueDateOverdue,
} from './projectStatus';
export type { ProjectStatusMeta } from './projectStatus';
export {
  PROJECT_COLOR_PRESETS,
  isProjectColorPreset,
  pickRandomProjectColor,
} from './projectColor';
export type { ProjectColorPreset } from './projectColor';
export {
  formatFinisajLabel,
  parseFinisaj,
  splitFinisaj,
  joinFinisaj,
  takeCompletedFinisaj,
  splitTextByRal,
  finisajBadgeColors,
  relativeLuminance,
} from './finisaj';
export { formatTimesheetNotesCell } from './timesheetNotes';
export type { FinisajParts, FinisajBadgeColors, RalTextPart } from './finisaj';
export { RAL_CLASSIC_COLORS } from './ralClassic';
export type { RalClassicColor } from './ralClassic';
export {
  type Period,
  type PeriodQueryParams,
  periodToQuery,
  isPeriodQueryReady,
  periodsEqual,
} from './period';
export {
  formatRomanianDayMonth,
  formatRomanianMonthName,
  formatRomanianDayMonthRange,
  formatCustomPeriodSubLabel,
  formatPeriodCardSubLabel,
  formatPeriodLabel,
} from './periodDisplay';
export { formatDayRange, periodDayRange, periodFromDayRange, shiftPeriod } from './periodRange';
export type { DayRange } from './periodRange';
export {
  listUsers,
  getUser,
  createUser,
  updateUser,
  deleteUser,
} from './api/user';
export type { ListUsersParams } from './api/user';
export {
  createUserSchema,
  updateUserSchema,
  USER_ROLE_VALUES,
} from './dto/user.dto';
export type {
  UserDto,
  UserRole,
  UserPersonDto,
  UserListSortBy,
  CreateUserInput,
  UpdateUserInput,
} from './dto/user.dto';
export {
  createTimesheet,
  listTimesheets,
  listTimesheetDayGroups,
  getTimesheetDailyTotals,
  getTimesheetCalendarDays,
  listMyTimesheets,
  getTimesheet,
  updateTimesheet,
  deleteTimesheet,
  getProjectSummary,
  getPinnedProjectsSummary,
  getProjectBreakdown,
  getPersonSummary,
  getNotLogged,
  getDashboardMetrics,
  exportTimesheetsXlsx,
  subscribeToTimesheets,
} from './api/timesheet';
export type {
  ListTimesheetsParams,
  ListTimesheetDayGroupsParams,
  ExportTimesheetsParams,
  TimesheetEvent,
  TimesheetEventType,
} from './api/timesheet';
export {
  createTimesheetSchema,
  updateTimesheetSchema,
  TIMESHEET_GROUP_SORT_BY_VALUES,
} from './dto/timesheet.dto';
export type {
  TimesheetDto,
  TimesheetPersonDto,
  TimesheetProjectDto,
  TimesheetActivityDto,
  TimesheetListSortBy,
  TimesheetDayGroupDto,
  TimesheetDayGroupActivityDto,
  TimesheetDailyTotalDto,
  TimesheetDailyTotalsResponse,
  TimesheetCalendarDayDto,
  TimesheetCalendarDaysResponse,
  TimesheetGroupSortBy,
  TimesheetSummaryPeriod,
  TimesheetSummaryParams,
  ProjectSummaryPeriod,
  ProjectSummaryActivityRow,
  ProjectSummaryAssemblyProgress,
  ProjectSummaryProjectRow,
  ProjectSummaryResponse,
  PinnedProjectSummaryRow,
  PinnedProjectsSummaryResponse,
  ProjectBreakdownResponse,
  PersonSummaryActivityRow,
  PersonSummaryPersonRow,
  PersonSummaryResponse,
  PersonAccountGroup,
  NotLoggedPersonRow,
  NotLoggedResponse,
  DashboardMetricsResponse,
  CreateTimesheetInput,
  UpdateTimesheetInput,
} from './dto/timesheet.dto';
export {
  normalizeWorkDate,
  parseWorkDateString,
  todayWorkDate,
  todayDateInputValue,
  workDateToDayKey,
  isWorkingDate,
  isPublicHoliday,
  isSameWorkDate,
} from './workDate';
export {
  formatDateDisplay,
  formatDateDisplayDraft,
  isoToDateDisplay,
  isCompleteDateDisplay,
  parseDateDisplay,
  todayDateDisplayValue,
} from './dateFormat';
export {
  countInclusiveLeaveDays,
  leaveRequestYear,
} from './leaveDays';
export {
  LEAVE_TYPE_OPTIONS,
  COMMON_LEAVE_TYPE_VALUES,
  getLeaveTypeLabel,
  getLeaveStatusLabel,
  formatLeaveDayCount,
  formatLeaveDuration,
  formatLeaveDateRange,
} from './leaveLabels';
export {
  createLeaveRequest,
  listMyLeaveRequests,
  getMyLeaveBalance,
  updateLeaveRequest,
  cancelLeaveRequest,
  deleteLeaveRequest,
  listLeaveRequests,
  getPendingLeaveCount,
  getOnLeave,
  getOnLeaveToday,
  getLeaveRequest,
  reviewLeaveRequest,
  getLeaveBalance,
  listLeaveBalances,
  exportLeaveRequestDocx,
} from './api/leave';
export type { ListLeaveRequestsParams } from './api/leave';
export {
  createLeaveRequestSchema,
  updateLeaveRequestSchema,
  reviewLeaveRequestSchema,
  LEAVE_TYPE_VALUES,
  LEAVE_STATUS_VALUES,
} from './dto/leave.dto';
export type {
  LeaveType,
  LeaveStatus,
  LeaveRequestDto,
  LeaveRequestPersonDto,
  LeaveRequestReviewerDto,
  LeaveBalanceDto,
  LeaveBalanceRowDto,
  LeaveBalancesResponse,
  EmployeeLeaveRequestResponse,
  ReviewLeaveRequestResponse,
  OnLeaveResponse,
  OnLeaveTodayResponse,
  CreateLeaveRequestInput,
  UpdateLeaveRequestInput,
  ReviewLeaveRequestInput,
} from './dto/leave.dto';
export {
  DAILY_WORK_MINUTES,
  MAX_DAILY_WORK_MINUTES,
  dailyWorkMinutesOf,
  overtimeBalanceMinutes,
  overtimeDaysAvailable,
  settleOvertimeBalance,
  approvedMonthCarry,
  isOvertimeLineAwaitingApproval,
  formatOvertimeHours,
  formatOvertimeBalance,
  accountingHours,
  SATURDAY_WORK_MINUTES,
  SETTLEMENT_WINDOW_DAYS,
  countSaturdaysWorked,
  countSaturdaysAndHolidaysWorked,
  weekendMinutes,
  isMonthSettleable,
  latestSettleableMonth,
  settlementOpensOn,
} from './overtime';
export {
  ACCOUNTING_DAY_CODES,
  PRESENT_DAY_CODE,
  accountingDocumentLines,
  leaveTypeDayCode,
} from './accountingDocument';
export type {
  OvertimeDay,
  OvertimeBalanceOptions,
  WeekendMinutes,
  OvertimeSettlementSplit,
  AccountingHoursInput,
  AccountingHoursSplit,
} from './overtime';
export {
  getMyOvertimeBalance,
  getOvertimeBalance,
  listOvertimeBalances,
  previewOvertimeSettlement,
  settleOvertimeMonth,
  getOvertimeApprovalsPendingCount,
  getAccountingTimesheet,
  exportAccountingTimesheetXlsx,
  reopenAccountingMonth,
  resolveAccountingDays,
  createOvertimeCorrection,
  setOvertimeWeekendHours,
  deleteOvertimeCorrection,
} from './api/overtime';
export {
  ACCOUNTING_DAY_RESOLUTIONS,
  MAX_OVERTIME_CORRECTION_MINUTES,
  createOvertimeCorrectionSchema,
  MAX_WEEKEND_HOURS_MINUTES,
  setWeekendHoursSchema,
  resolveAccountingDaysSchema,
} from './dto/overtime.dto';
export type {
  AccountingDayResolution,
  ResolveAccountingDaysInput,
  ResolveAccountingDaysResponse,
  AccountingExportDto,
  AccountingTimesheetLineDto,
  ReopenAccountingMonthResponse,
  AccountingTimesheetResponse,
  AccountingTimesheetStatus,
  AccountingTimesheetTotals,
  OvertimeApprovalsPendingResponse,
  OvertimeBalanceDto,
  OvertimeBalancePersonDto,
  OvertimeBalanceRowDto,
  OvertimeBalancesResponse,
  OvertimeCorrectionDto,
  OvertimeWeekendCorrectionDto,
  SetWeekendHoursInput,
  CreateOvertimeCorrectionInput,
  OvertimeSettlementLineDto,
  OvertimeSettlementPreviewResponse,
  SettleOvertimeMonthResponse,
} from './dto/overtime.dto';
export {
  listMyNotifications,
  dismissNotification,
  getNotificationInbox,
  markNotificationRead,
  markAllNotificationsRead,
  getPushPublicKey,
  subscribeToPush,
  unsubscribeFromPush,
  sendTimesheetReminder,
} from './api/notifications';
export {
  pushSubscriptionSchema,
  unsubscribePushSchema,
  sendTimesheetReminderSchema,
  NOTIFICATION_KIND_VALUES,
  NOTIFICATION_SOURCE_VALUES,
} from './dto/notification.dto';
export type {
  NotificationDto,
  NotificationInboxResponse,
  NotificationKind,
  NotificationSource,
  PushPublicKeyResponse,
  PushSubscriptionInput,
  UnsubscribePushInput,
  SendTimesheetReminderInput,
  SendTimesheetReminderResponse,
} from './dto/notification.dto';
export {
  listPolls,
  listActivePolls,
  getPoll,
  createPoll,
  updatePoll,
  publishPoll,
  closePoll,
  reopenPoll,
  deletePoll,
  votePoll,
  getPollLeaveCalendar,
  answerLeaveCalendarPoll,
  previewLeaveCalendar,
} from './api/poll';
export {
  createPollSchema,
  updatePollSchema,
  votePollSchema,
  answerLeaveCalendarSchema,
  leaveCalendarPreviewQuerySchema,
  POLL_STATUS_VALUES,
  POLL_KIND_VALUES,
  POLL_MIN_OPTIONS,
  POLL_MAX_OPTIONS,
  POLL_TITLE_MAX_LENGTH,
  POLL_DESCRIPTION_MAX_LENGTH,
  POLL_OPTION_MAX_LENGTH,
} from './dto/poll.dto';
export type {
  PollDto,
  PollOptionDto,
  PollVoterDto,
  PollStatus,
  PollKind,
  PollLeaveAnswerDto,
  PollLeaveRequestDto,
  LeaveCalendarDto,
  LeaveCalendarBalanceDto,
  LeaveCalendarRequestDto,
  AnswerLeaveCalendarInput,
  AnswerLeaveCalendarResponse,
  CreatePollInput,
  UpdatePollInput,
  VotePollInput,
  PublishPollResponse,
} from './dto/poll.dto';
export {
  getPollStatusLabel,
  formatPollAnswerCount,
  formatPollDeadline,
} from './pollLabels';
export {
  LEAVE_CALENDAR_MAX_DAYS,
  listDayKeys,
  groupLeaveDays,
  buildLeaveCalendarMonths,
  formatLeaveDayRange,
} from './leaveCalendar';
export type { LeaveDayRun, LeaveCalendarMonth } from './leaveCalendar';

export {
  listTasks,
  getTask,
  createTask,
  createTasks,
  updateTask,
  deleteTask,
  listTaskAssignees,
  getTaskAttentionCount,
  listProjectTaskCounts,
  addTaskChecklistItem,
  updateTaskChecklistItem,
  deleteTaskChecklistItem,
  addTaskComment,
  subscribeToTasks,
} from './api/tasks';
export {
  TASK_STATUS_VALUES,
  TASK_PRIORITY_VALUES,
  TASK_EVENT_TYPE_VALUES,
  TASK_LIST_SCOPE_VALUES,
  TASK_TITLE_MAX_LENGTH,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_CHECKLIST_TEXT_MAX_LENGTH,
  TASK_CHECKLIST_MAX_ITEMS,
  TASK_COMMENT_MAX_LENGTH,
  TASK_MAX_RECIPIENTS,
  TASK_DONE_LIST_LIMIT,
  createTaskSchema,
  createTasksSchema,
  updateTaskSchema,
  createTaskChecklistItemSchema,
  updateTaskChecklistItemSchema,
  createTaskCommentSchema,
} from './dto/task.dto';
export type {
  TaskStatus,
  TaskPriority,
  TaskEventType,
  TaskListScope,
  CreateTaskInput,
  CreateTasksInput,
  UpdateTaskInput,
  CreateTaskChecklistItemInput,
  UpdateTaskChecklistItemInput,
  CreateTaskCommentInput,
  TaskUserDto,
  TaskProjectDto,
  TaskDto,
  TaskChecklistItemDto,
  TaskCommentDto,
  TaskEventDto,
  TaskDetailDto,
  ListTasksParams,
  TaskAttentionCountResponse,
  ProjectTaskCountsDto,
  TaskStreamEvent,
} from './dto/task.dto';
export {
  getTaskStatusLabel,
  getTaskPriorityLabel,
  taskDueState,
  isTaskOverdue,
  taskNeedsAttention,
  formatTaskDueDate,
  compareTasksByUrgency,
  formatTaskCount,
} from './tasks';
export type { TaskDueState } from './tasks';

export {
  listProjectAssemblies,
  createProjectAssembly,
  importProjectAssemblies,
  setAssemblyManualProgress,
  exportProjectAssembliesXlsx,
  updateProjectAssembly,
  deleteProjectAssembly,
  previewAssembliesFromText,
  previewAssembliesFromFile,
} from './api/assembly';
export type { ListProjectAssembliesParams } from './api/assembly';
export {
  createProjectAssemblySchema,
  updateProjectAssemblySchema,
  importProjectAssembliesSchema,
  setAssemblyManualProgressSchema,
  ASSEMBLY_LIST_STATUS_VALUES,
  ASSEMBLY_IMPORT_ISSUE_CODES,
} from './dto/assembly.dto';
export {
  assemblyImportRowSchema,
} from './dto/assembly.dto';
export type {
  ProjectAssemblyDto,
  AssemblyProgressDto,
  AssemblyImportRowDto,
  AssemblyPartsDto,
  AssemblyPreviewDto,

  AssemblyListStatus,
  AssemblyImportIssue,
  AssemblyImportIssueCode,
  AssemblyImportResult,
  CreateProjectAssemblyInput,
  UpdateProjectAssemblyInput,
  ImportProjectAssembliesInput,
  SetAssemblyManualProgressInput,
} from './dto/assembly.dto';
export {
  parseAssemblyImport,
  parseAssemblyRows,
  parseAssemblyNumber,
  parseAssemblyQuantity,
} from './assemblyImport';
export type {
  ParsedAssemblyRow,
  ParseAssemblyImportResult,
  AssemblyImportColumnMap,
} from './assemblyImport';
export {
  activityTracksAssembliesOnProject,
  assemblyDoneForActivity,
  assemblyRemainingForActivity,
  isAssemblyOverDone,
  assemblyHasOverDoneActivity,
  assemblyListWeight,
  assemblyEquivalentWeight,
  assemblyExcludedActivityIds,
  assemblyTrackedActivities,
  isAssemblyComplete,
  projectProgressPercent,
  formatProjectProgress,
} from './assemblyProgress';
export type {
  AssemblyListWeight,
  AssemblyTrackedActivity,
  ProjectProgressInput,
} from './assemblyProgress';
export {
  PROGRESS_CALIBRATION_BOUNDS,
  computeProgressCalibration,
  sharesForActivities,
} from './progressCalibration';
export type {
  ProgressCalibrationSample,
  ProgressCalibrationResult,
} from './progressCalibration';
export {
  PROJECT_COMPLEXITY_LEVELS,
  projectComplexityLevel,
  formatProjectComplexity,
} from './projectComplexity';
export type { ProjectComplexityLevel } from './projectComplexity';
export { normalizeProfileKey, toProfileKey } from './steelProfile';
export {
  OTHER_SITE_LABEL,
  WORK_PLACES,
  WORK_PLACE_LABELS,
  availableWorkPlaces,
  isActivityShownAt,
  isProjectOfferedAt,
} from './workPlace';
export {
  listHoursCategories,
  createHoursCategory,
  updateHoursCategory,
  reorderHoursCategories,
  deleteHoursCategory,
} from './api/hours-category';
export {
  createHoursCategorySchema,
  updateHoursCategorySchema,
  reorderHoursCategoriesSchema,
} from './dto/hours-category.dto';
export type {
  HoursCategoryDto,
  CreateHoursCategoryInput,
  UpdateHoursCategoryInput,
  ReorderHoursCategoriesInput,
} from './dto/hours-category.dto';
export { hoursCategoryColumns } from './hoursCategoryColumns';
export type {
  HoursCategoryColumn,
  HoursCategoryColumnSource,
  HoursCategoryTotals,
} from './hoursCategoryColumns';
export { splitDayByHoursCategory } from './hoursCategoryDay';
export type {
  HoursCategoryDay,
  HoursCategoryDaySplit,
  HoursCategoryMinutes,
} from './hoursCategoryDay';
export type { WorkPlace } from './workPlace';
export { parseTsvRows } from './tsv';
export type { TimesheetAssemblyDto, TimesheetAssemblyInput } from './dto/timesheet.dto';
export { timesheetAssemblyInputSchema } from './dto/timesheet.dto';
export { THEME_COLORS } from './themeColors';
export { formatPersonName } from './personName';
export type { PersonNameParts } from './personName';
export {
  MCP_CALL_OUTCOMES,
  oauthAuthorizationDecisionSchema,
  oauthAuthorizationRequestSchema,
} from './dto/mcp.dto';
export type {
  McpCallSessionDto,
  McpCallLogDto,
  McpCallOutcome,
  McpConnectionDto,
  McpSetupDto,
  OauthAuthorizationDecision,
  OauthAuthorizationRedirect,
  OauthAuthorizationRequest,
} from './dto/mcp.dto';
export {
  checkOauthAuthorization,
  decideOauthAuthorization,
  getMcpSetup,
  listMcpConnections,
  revokeMcpConnection,
  listMcpCalls,
  listMcpCallSessions,
  deleteMcpCall,
} from './api/mcp';
