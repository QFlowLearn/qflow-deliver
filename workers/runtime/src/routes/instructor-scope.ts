/** Bindings needed to establish staff identity and explicit grants. */
export interface InstructorTenantEnv {
  QFLOW_AUTHOR_ORIGIN?: string;
  QFLOW_HANDOFF_SECRET?: string;
  HARBOR_DB: D1Database;
  BOOTSTRAP_SIGNING_SECRET?: string;
  ALLOW_UNSAFE_LOCAL_INSTRUCTOR_AUTH?: string;
  ALLOW_UNSAFE_LOCAL_INSTRUCTOR_TENANT_ID?: string;
}
