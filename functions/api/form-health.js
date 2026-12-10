// Read-only counts for the hourly request-form watch (scripts/ops/request_form_watch.mjs):
// GET /api/form-health?from=<ISO>&to=<ISO> with `Authorization: Bearer <FORM_HEALTH_TOKEN>`.
// Everything lives in functions/_lib/form-health.mjs; validate:request-form-watch holds it.
import { handleFormHealth } from '../_lib/form-health.mjs';

export const onRequest = (context) => handleFormHealth(context);
