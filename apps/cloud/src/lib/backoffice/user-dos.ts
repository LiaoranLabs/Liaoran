import { errorMessage } from "../log";

export async function getUserDataObjectStatus(
  userData: Env["UserData"],
  doIdHex: string,
): Promise<unknown> {
  try {
    const stub = userData.get(userData.idFromString(doIdHex));
    const res = await stub.fetch("http://user-data/debug/status");
    if (!res.ok) {
      return { ok: false, error: `debug status ${res.status}` };
    }
    return await res.json();
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}
