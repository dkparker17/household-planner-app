// Vercel reads this at the start of every build. The household app and the public demo are two
// projects with the same code, and only the demo has the last two settings.
const demo = process.env.DEMO_MODE === "on";

export const config = {
  buildCommand: "npm run db:migrate && npm run build",
  ...(demo && {
    crons: [{ path: "/api/demo/cleanup", schedule: "0 9 * * *" }],
    // The demo is built only from main. Exit code 0 means "skip this build".
    ignoreCommand: '[ "$VERCEL_ENV" != production ]',
  }),
};
