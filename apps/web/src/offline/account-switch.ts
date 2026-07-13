export async function switchAccountAfterUnload(input: {
  unload: () => Promise<void>;
  switchAccount: () => void;
  openAccount: () => Promise<void>;
}): Promise<void> {
  await input.unload();
  input.switchAccount();
  await input.openAccount();
}
