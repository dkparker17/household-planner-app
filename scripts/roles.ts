import { type Client, escapeIdentifier, escapeLiteral } from "pg";

export async function letSignIn(owner: Client, role: string, password: string) {
  await owner.query(`alter role ${escapeIdentifier(role)} with login password ${escapeLiteral(password)}`);
}

export function asRole(url: string, role: string, password: string): string {
  return Object.assign(new URL(url), { username: role, password }).toString();
}

/** Neon's pooler is the same address with "-pooler" after the first part. */
export function pooled(direct: string): string {
  const url = new URL(direct);
  const [endpoint, ...rest] = url.hostname.split(".");
  if (!endpoint.endsWith("-pooler")) url.hostname = [`${endpoint}-pooler`, ...rest].join(".");
  return url.toString();
}

/** Changes one setting of an env file and leaves every other line as it is. */
export function withSetting(file: string, name: string, value: string): string {
  const line = new RegExp(`^${name}=.*$`, "gm");
  if (file.match(line)?.length !== 1) throw new Error(`Expected exactly one ${name} line.`);
  return file.replace(line, () => `${name}="${value}"`);
}

/** Neon may copy a whole psql command, with the connection string in quotes. */
export function connectionStringIn(pasted: string): string {
  const found = /postgres(?:ql)?:\/\/[^\s'"]+/.exec(pasted)?.[0];
  if (!found || !URL.canParse(found)) throw new Error("That isn't a connection string. It starts with postgresql://");
  return found;
}
