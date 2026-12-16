/** Ports for the e2e servers (see playwright.config.ts). */
export const PORT = Number(process.env.E2E_PORT ?? 3100);
/** A second app server with ORCID sign-in turned on. */
export const ORCID_PORT = PORT + 1;
/** The stand-in ORCID server it talks to (e2e/fake-orcid.mjs). */
export const FAKE_ORCID_PORT = PORT + 99;
