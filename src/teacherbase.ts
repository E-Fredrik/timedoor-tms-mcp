import { logAction } from "./automation.js";
import { ApiError, TmsSession } from "./session.js";
import { ValidationError } from "./validate.js";

// Teacher-visible routes found in the portal's front-end code (Dec 2026). Each view is a GET,
// except notification mark-read, which is a PATCH with preview and confirm. Routes that need a
// body we have not confirmed (daily journal page events, internal student notes) are NOT here.

type Q = Record<string, string | number | undefined>;

const VIEWS: Record<string, { path: (id?: number) => string; needsId?: boolean; query?: string[] }> = {
  notifications: { path: () => "/api/common/notification", query: ["page", "limit", "is_read", "search"] },
  notification_export_progress: { path: (id) => `/api/common/notification/export-progress/${id}`, needsId: true },
  attendance_approval_badge: { path: () => "/api/cms/notification-badge/attendance-approval" },
  report_approval_badge: { path: () => "/api/cms/student-report/approval-report-notification" },
  config_teacher_dashboard: { path: () => "/api/common/config/teacher-dashboard" },
  config_teacher_dashboard_quests: { path: () => "/api/common/config/teacher-dashboard/quests" },
  config_teacher_report: { path: () => "/api/common/config/teacher-report" },
  config_teacher_schedule_urgency: { path: () => "/api/common/config/teacher-schedule-urgency" },
  config_attendance_tnc: { path: () => "/api/common/config/attendance-tnc" },
  maintenance_status: { path: () => "/api/common/maintenance/status" },
  user_profile: { path: () => "/api/user/profile" },
  countries: { path: () => "/api/location/country" },
  states: { path: () => "/api/location/state", query: ["country_id"] },
  cities: { path: () => "/api/location/city", query: ["state_id"] },
  student_notes: { path: (id) => `/api/cms/student/${id}/note`, needsId: true },
  // Dev tools, read-only. Writes (quest save, attendance and student edits, package settings) are not built.
  dev_quests: { path: () => "/api/tms/dashboard/dev-tool/quests" },
  dev_attendance_status: { path: () => "/api/cms/dev-tool/attendance/status" },
  dev_student_status: { path: () => "/api/cms/dev-tool/student/status" },
};

export const TEACHER_BASE_VIEWS = Object.keys(VIEWS) as Array<keyof typeof VIEWS>;

const ALLOWED_QUERY = new Set(["page", "limit", "is_read", "search", "country_id", "state_id"]);

export async function readTeacherBase(s: TmsSession, view: string, id: unknown, query: Q) {
  const spec = VIEWS[view];
  if (!spec) throw new ValidationError("Unknown view");
  let numId: number | undefined;
  if (spec.needsId) {
    if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) throw new ValidationError(`${view} needs a positive id`);
    numId = id;
  }
  const allowed = new Set(spec.query ?? []);
  const clean: Q = {};
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "") continue;
    if (!ALLOWED_QUERY.has(k) || !allowed.has(k)) throw new ValidationError(`${k} is not a parameter of ${view}`);
    clean[k] = v;
  }
  const r = await s.api(spec.path(numId), clean);
  if (r.status === 403) throw new ApiError("Your portal login is not allowed to read this.", 403);
  if (r.status >= 400) throw new ApiError(`${view} failed with status ${r.status}`, r.status);
  return { view, query: clean, body: r.body };
}

/** Marks notifications read (PATCH). Preview first; ids or all. */
export async function markNotificationsRead(s: TmsSession, ids: number[] | "all", confirm: boolean) {
  if (ids !== "all") {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) throw new ValidationError("Give 1 to 100 notification ids, or 'all'");
  }
  const what = ids === "all" ? "all unread notifications" : `${ids.length} notification(s)`;
  if (confirm !== true) return { changed: false, message: `Preview only. Would mark ${what} as read. Run again with confirm=true.` };
  const r = ids === "all"
    ? await s.apiSend("PATCH", "/api/common/notification/read-all", { json: {} })
    : await s.apiSend("PATCH", "/api/common/notification/read", { json: { ids } });
  if (r.status >= 400) throw new ApiError(`The portal refused (status ${r.status}): ${JSON.stringify(r.body).slice(0, 200)}`, r.status);
  await logAction({ action: "notifications_marked_read", via: "manual", ok: true, scope: ids === "all" ? "all" : ids.length });
  return { changed: true, marked: what };
}
