import BudgetCategory from '../models/BudgetCategory.js';
import NoteCategory from '../models/NoteCategory.js';

/**
 * Drop legacy full unique indexes and sync partial unique indexes
 * so soft-deleted category names can be reused.
 */
export async function syncCategoryIndexes() {
  const budgetCollection = BudgetCategory.collection;
  const noteCollection = NoteCategory.collection;

  const budgetIndexes = await budgetCollection.indexes();
  for (const idx of budgetIndexes) {
    const key = idx.key || {};
    const isLegacyUnique =
      idx.unique &&
      key.userId === 1 &&
      key.name === 1 &&
      key.type === 1 &&
      !idx.partialFilterExpression;
    if (isLegacyUnique && idx.name) {
      await budgetCollection.dropIndex(idx.name);
      console.log(`[indexes] Dropped legacy BudgetCategory index: ${idx.name}`);
    }
  }

  const noteIndexes = await noteCollection.indexes();
  for (const idx of noteIndexes) {
    const key = idx.key || {};
    const isLegacyUnique =
      idx.unique &&
      key.userId === 1 &&
      key.name === 1 &&
      !key.type &&
      !idx.partialFilterExpression;
    if (isLegacyUnique && idx.name) {
      await noteCollection.dropIndex(idx.name);
      console.log(`[indexes] Dropped legacy NoteCategory index: ${idx.name}`);
    }
  }

  await BudgetCategory.syncIndexes();
  await NoteCategory.syncIndexes();
  console.log('[indexes] BudgetCategory and NoteCategory indexes synced');
}
