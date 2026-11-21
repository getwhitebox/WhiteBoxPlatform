-- The reminder log is add-only for the app. New tables automatically get
-- UPDATE for app_user (default privileges), so remove it explicitly here.
REVOKE UPDATE, DELETE ON "notifications" FROM app_user;
