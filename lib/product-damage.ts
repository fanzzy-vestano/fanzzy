export type DamageField = "quantity" | "reason" | "variant";

export function validateDamageFields(quantityText: string, reason: string) {
  const quantity = Number(quantityText);
  const errors: Partial<Record<DamageField, string>> = {};
  if (!quantityText.trim() || !Number.isSafeInteger(quantity) || quantity < 1) {
    errors.quantity = "Enter a whole number of damaged units, at least 1.";
  }
  if (!reason.trim()) errors.reason = "Enter a reason for the damaged stock.";
  return { quantity, reason: reason.trim(), errors };
}

type DamageWrite = { label: string; save: () => Promise<unknown> };

/** Keep completed writes and share in-flight work so retrying cannot repeat them. */
export function createDamageSaveTask(writes: DamageWrite[]) {
  let completed = 0;
  let inFlight: Promise<void> | null = null;
  const run = async () => {
    while (completed < writes.length) {
      const write = writes[completed];
      try {
        const error = await write.save();
        if (error) {
          const message = typeof error === "object" && "message" in error ? String(error.message) : String(error);
          throw new Error(message);
        }
        completed += 1;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Could not save ${write.label}. ${detail} Retry Save damage to finish this same adjustment.`);
      }
    }
  };
  return {
    save(): Promise<void> {
      if (!inFlight) inFlight = run().finally(() => { inFlight = null; });
      return inFlight;
    },
  };
}
