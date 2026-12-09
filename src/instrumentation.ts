export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ startCronScheduler }, { startDbBackupCronScheduler }] =
      await Promise.all([
        import("@/services/cronScheduler"),
        import("@/services/dbBackupCron"),
      ]);
    startCronScheduler();
    startDbBackupCronScheduler();

    try {
      const { ensureInitialAdmin } = await import("@/lib/auth");
      await ensureInitialAdmin();
    } catch (err) {
      console.warn(
        "[Auth] Initial admin check skipped during startup:",
        err instanceof Error ? err.message : err
      );
    }
  }
}
