/**
 * Hands a name held by a deleted row to the live row being renamed. The deleted
 * row becomes "<name> (<label>)", numbered if that is taken too, and keeps its
 * id, so the hours and pieces recorded against it stay where they are.
 *
 * Call it inside the same transaction as the rename.
 */
export async function moveDeletedNameAside(options: {
  name: string;
  /** "șters" or "ștearsă", to agree with the noun. */
  label: string;
  findDeletedHolder: (name: string) => Promise<{ id: string } | null>;
  isNameTaken: (name: string) => Promise<boolean>;
  rename: (id: string, name: string) => Promise<unknown>;
}): Promise<void> {
  const holder = await options.findDeletedHolder(options.name);
  if (!holder) {
    return;
  }

  let candidate = `${options.name} (${options.label})`;
  for (let attempt = 2; await options.isNameTaken(candidate); attempt += 1) {
    candidate = `${options.name} (${options.label} ${attempt})`;
  }
  await options.rename(holder.id, candidate);
}
