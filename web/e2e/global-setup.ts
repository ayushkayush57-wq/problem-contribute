import { ensureStaff, STAFF, STAFF2, STAFF3 } from './helpers';
/** Runs once, before any worker starts (create-admin is not safe to run concurrently). Three super_admins allow 3-person (author/reviewer/publisher) flows. */
export default function globalSetup() { ensureStaff(STAFF); ensureStaff(STAFF2); ensureStaff(STAFF3); }
