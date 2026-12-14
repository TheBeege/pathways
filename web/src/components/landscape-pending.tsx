import { Container } from "./ui";

/** Shown when the database hasn't been migrated for the landscape view yet. */
export function LandscapePending() {
  return (
    <Container className="py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Where human metabolism is still unknown</h1>
      <p className="mt-4 max-w-2xl text-muted">
        This view needs a database update that hasn&apos;t run here yet. It is applied by the next data sync (the
        &ldquo;Sync data&rdquo; workflow on GitHub), after which this page fills in.
      </p>
    </Container>
  );
}
