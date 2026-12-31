import "server-only";
import { checkBotId } from "botid/server";
import { getEnv } from "./env";

/** The check only works on Vercel. It is left out only where this app can't be public: at localhost, away from Vercel. */
export const needsBotCheck = () => Boolean(process.env.VERCEL || process.env.VERCEL_ENV) || new URL(getEnv().BETTER_AUTH_URL).hostname !== "localhost";

/** Whether the browser passed Vercel's check. If the check itself fails, nobody passes. */
export async function looksHuman(): Promise<boolean> {
  if (!needsBotCheck()) return true;
  try {
    const { isBot } = await checkBotId({ developmentOptions: { isDevelopment: false }, advancedOptions: { checkLevel: "basic" } });
    return !isBot;
  } catch (error) {
    console.error("[demo] the bot check failed:", error instanceof Error ? error.message : "unknown error");
    return false;
  }
}
