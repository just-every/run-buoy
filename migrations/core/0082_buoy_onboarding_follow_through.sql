-- Draft dates are separate from the task schedule until staff approve.
CREATE TABLE buoy_onboarding_reschedules (
 plan_id TEXT PRIMARY KEY REFERENCES buoy_success_plans(id) ON DELETE CASCADE,
 id TEXT NOT NULL UNIQUE,
 plan_revision TEXT NOT NULL,
 task_snapshot TEXT NOT NULL CHECK(json_valid(task_snapshot)),
 changes TEXT NOT NULL CHECK(json_valid(changes)),
 prepared_at TEXT NOT NULL
);
-- Portal delivery is installation-local, like its grants.
CREATE TABLE buoy_onboarding_portal_reminders (
 task_id TEXT NOT NULL REFERENCES buoy_tasks(id) ON DELETE CASCADE,
 plan_id TEXT NOT NULL REFERENCES buoy_success_plans(id) ON DELETE CASCADE,
 person_id TEXT NOT NULL REFERENCES buoy_customer_people(id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 PRIMARY KEY (task_id,plan_id,person_id,operator_id)
);
