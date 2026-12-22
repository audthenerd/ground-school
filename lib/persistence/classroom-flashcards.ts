import type { Queryable } from '@openmaic/storage/document/pg';
import type { FlashcardDeck } from '@/lib/classroom/flashcards';

export async function ensureClassroomFlashcardSchema(db: Queryable): Promise<void> {
  await db.query(
    'CREATE TABLE IF NOT EXISTS classroom_flashcard_decks (' +
      'stage_id TEXT PRIMARY KEY REFERENCES document_stages(id) ON DELETE CASCADE, ' +
      'data JSONB NOT NULL)',
  );
}

/** Read on the same transaction that holds the course's access lock. */
export async function readClassroomFlashcardDeckIn(
  tx: Queryable,
  stageId: string,
): Promise<FlashcardDeck | undefined> {
  const result = await tx.query<{ data: FlashcardDeck }>(
    'SELECT data FROM classroom_flashcard_decks WHERE stage_id = $1',
    [stageId],
  );
  return result.rows[0]?.data;
}

/** The generation run's fenced completion transaction is the only writer. */
export async function storeClassroomFlashcardDeckIn(
  tx: Queryable,
  stageId: string,
  deck: FlashcardDeck,
): Promise<void> {
  await tx.query(
    'INSERT INTO classroom_flashcard_decks (stage_id, data) VALUES ($1, $2::jsonb) ' +
      'ON CONFLICT (stage_id) DO NOTHING',
    [stageId, JSON.stringify(deck)],
  );
}

/** Replace a stored deck after an explicit rebuild. */
export async function replaceClassroomFlashcardDeckIn(
  tx: Queryable,
  stageId: string,
  deck: FlashcardDeck,
): Promise<void> {
  await tx.query(
    'INSERT INTO classroom_flashcard_decks (stage_id, data) VALUES ($1, $2::jsonb) ' +
      'ON CONFLICT (stage_id) DO UPDATE SET data = EXCLUDED.data',
    [stageId, JSON.stringify(deck)],
  );
}
