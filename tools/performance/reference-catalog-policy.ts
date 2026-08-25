export interface ReferenceIdentity {
  interpretationId: string;
  score: { scoreId: string };
  performerId: string;
}

function performerKey(reference: ReferenceIdentity): string {
  return `${reference.score.scoreId}:${reference.performerId}`;
}

export function assertUniqueScorePerformers(references: ReferenceIdentity[]): void {
  const referenceByPerformer = new Map<string, ReferenceIdentity>();
  for (const reference of references) {
    const key = performerKey(reference);
    const existing = referenceByPerformer.get(key);
    if (existing) {
      throw new Error(
        `${reference.score.scoreId} contains multiple recordings for performer ${reference.performerId}: `
        + `${existing.interpretationId}, ${reference.interpretationId}`,
      );
    }
    referenceByPerformer.set(key, reference);
  }
}

export function assertReferenceCollectionAllowed(
  existingReferences: ReferenceIdentity[],
  additions: ReferenceIdentity[],
  replace: boolean,
): void {
  assertUniqueScorePerformers(existingReferences);
  assertUniqueScorePerformers(additions);
  const existingById = new Map(existingReferences.map((reference) => [
    reference.interpretationId,
    reference,
  ]));
  const existingByPerformer = new Map(existingReferences.map((reference) => [
    performerKey(reference),
    reference,
  ]));

  for (const addition of additions) {
    const sameId = existingById.get(addition.interpretationId);
    if (sameId && performerKey(sameId) !== performerKey(addition)) {
      throw new Error(
        `Interpretation identity cannot move between score or performer: ${addition.interpretationId}`,
      );
    }
    const conflict = existingByPerformer.get(performerKey(addition));
    if (conflict && conflict.interpretationId !== addition.interpretationId && !replace) {
      throw new Error(
        `${addition.score.scoreId} already uses ${conflict.interpretationId} for performer `
        + `${addition.performerId}; pass --replace to replace it explicitly`,
      );
    }
  }
}

export function mergeSinglePerformerReferences<T extends ReferenceIdentity>(
  existingReferences: T[],
  additions: T[],
  replace: boolean,
): T[] {
  assertReferenceCollectionAllowed(existingReferences, additions, replace);
  const additionsById = new Map(additions.map((reference) => [
    reference.interpretationId,
    reference,
  ]));
  const replacementKeys = new Set(additions.map(performerKey));
  const merged = existingReferences
    .filter((reference) => (
      additionsById.has(reference.interpretationId)
      || !replace
      || !replacementKeys.has(performerKey(reference))
    ))
    .map((reference) => additionsById.get(reference.interpretationId) ?? reference);
  const mergedIds = new Set(merged.map((reference) => reference.interpretationId));
  for (const addition of additions) {
    if (!mergedIds.has(addition.interpretationId)) {
      merged.push(addition);
      mergedIds.add(addition.interpretationId);
    }
  }
  assertUniqueScorePerformers(merged);
  return merged;
}
